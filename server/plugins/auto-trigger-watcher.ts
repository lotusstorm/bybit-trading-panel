import { useServerExchange, type IExchangeTickerStream, type IServerExchange } from '~/server/exchanges'
import {
  applySiblingTriggerReconciliation,
  flushServerTriggersStore,
  getActiveServerTrigger,
  getRecentTriggerLivePrice,
  isTriggerExecuting,
  listActiveServerTriggers,
  markTriggerExecuting,
  onServerTriggersMutated,
  recordTriggerLivePrice,
  saveServerTrigger,
  unmarkTriggerExecuting,
} from '~/server/utils/autoTriggerStore'
import { getSpotInstrumentRules, normalizeSpotMarketBuyQuote, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  applyAtrRefreshToTriggerRule,
  evaluateTriggerRule,
  isAtrTrailRule,
  isBuyTriggerRule,
  isDuplicateOrderLinkError,
  isQuoteBuyTrigger,
  isTransientExecutionError,
  reconcileSiblingSellTriggersAfterExecution,
  type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { getStatusMessage } from '~/utils/httpErrors'
import { encodeBlockOrderLinkId } from '~/utils/tradeMatchingEngine'

const WS_STALE_TIMEOUT_MS = 30_000
const WS_STALE_CHECK_MS = 10_000
const WS_RECONNECT_BASE_MS = 1_500
const WS_RECONNECT_MAX_MS = 30_000
const REST_FALLBACK_DISCONNECTED_MS = 2_000
const REST_SAFETY_CHECK_CONNECTED_MS = 30_000
const RULES_PREWARM_INTERVAL_MS = 8 * 60_000
const ATR_REFRESH_INTERVAL_MS = 3 * 60_000
const ATR_HYDRATION_RETRY_MS = 15_000
const BREACH_CHECK_INTERVAL_MS = 1_000
const BREACH_CACHE_MAX_AGE_MS = 15_000
const HIGH_WATER_PERSIST_DEBOUNCE_MS = 1_500
const EXECUTION_RETRY_DELAYS_MS = [250, 600, 1_200] as const

const executingBlockKeys = new Set<string>()
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

const getSellBlockLockKey = (exchangeId: string, rule: Pick<ServerAutoTriggerRule, 'pair' | 'blockId'>) => {
  return `${exchangeId}:${rule.pair.trim().toUpperCase()}:${rule.blockId}`
}

const buildTriggerOrderLinkId = (rule: ServerAutoTriggerRule, isBuy: boolean) => {
  if (!isBuy) {
    const encoded = encodeBlockOrderLinkId(rule.sourceOrderIds)
    if (encoded) return encoded
  }
  const safe = rule.id.replace(/[^A-Za-z0-9_-]/g, '').slice(-24)
  return `${isBuy ? 'tbuy' : 'tsell'}_${safe || Date.now().toString(36)}`.slice(0, 36)
}

const executeTriggeredOrder = async (
  exchange: IServerExchange,
  rule: ServerAutoTriggerRule,
  livePrice: number,
  options?: { isAborted?: () => boolean }
) => {
  const isBuy = isBuyTriggerRule(rule)
  const blockLockKey = isBuy ? '' : getSellBlockLockKey(exchange.id, rule)
  if (isTriggerExecuting(rule.id)) return
  if (blockLockKey && executingBlockKeys.has(blockLockKey)) return
  markTriggerExecuting(rule.id)
  if (blockLockKey) executingBlockKeys.add(blockLockKey)

  try {
    // Reuse one idempotent orderLinkId across transient retries so timeouts can never double-execute
    const orderLinkId = buildTriggerOrderLinkId(rule, isBuy)
    const maxAttempts = EXECUTION_RETRY_DELAYS_MS.length + 1
    let submitAttempts = 0
    let lastError = isBuy ? 'Failed to execute trailing buy' : 'Failed to execute trigger sell'

    const finalizeTriggered = (
      targetRule: ServerAutoTriggerRule,
      execPrice: number,
      isQuoteBuy: boolean,
      executedQty: number,
      executedQuote: number | undefined,
      instrumentRules?: Awaited<ReturnType<typeof getSpotInstrumentRules>>,
      orderId?: string
    ) => {
      invalidateTradeHistoryCache(targetRule.symbol, exchange.id)
      const now = Date.now()
      const executedRule: ServerAutoTriggerRule = {
        ...targetRule,
        qty: isQuoteBuy ? targetRule.qty : executedQty,
        quoteAmount: isQuoteBuy ? executedQuote : undefined,
        status: 'triggered',
        triggeredPrice: execPrice,
        triggeredAt: now,
        orderId,
        updatedAt: now,
      }
      saveServerTrigger(executedRule, { exchangeId: exchange.id })

      if (!isBuy && instrumentRules) {
        const reconciliation = reconcileSiblingSellTriggersAfterExecution(
          executedRule,
          listActiveServerTriggers(exchange.id),
          {
            livePrice: execPrice,
            qtyStep: instrumentRules.qtyStep,
            minOrderQty: instrumentRules.minOrderQty,
            minOrderAmt: instrumentRules.minOrderAmt,
            now,
          }
        )
        if (applySiblingTriggerReconciliation(reconciliation.toCancelIds, reconciliation.toUpdate, exchange.id)) {
          console.info(
            `[auto-trigger] Reconciled siblings for ${targetRule.pair} (${targetRule.blockId}): cancelled ${reconciliation.toCancelIds.length}, trimmed ${reconciliation.toUpdate.length}`
          )
        }
      }

      const sizeText = isQuoteBuy ? `$${(executedQuote ?? 0).toFixed(2)}` : String(executedQty)
      console.info(
        `[auto-trigger] Executed ${targetRule.mode} ${isBuy ? 'buy' : 'sell'} on ${exchange.displayName} for ${targetRule.pair}: ${sizeText} @ ${execPrice}`
      )
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (options?.isAborted?.()) return
      const latest = getActiveServerTrigger(rule.id, exchange.id)
      if (!latest || latest.updatedAt !== rule.updatedAt) return

      const execPrice = getRecentTriggerLivePrice(latest.symbol, exchange.id) || livePrice
      const isQuoteBuy = isQuoteBuyTrigger(latest)
      let hadPriorSubmit = false
      let executedQty = latest.qty
      let executedQuote = latest.quoteAmount
      let instrumentRules: Awaited<ReturnType<typeof getSpotInstrumentRules>> | undefined
      let preSubmitRule = latest

      try {
        instrumentRules = await getSpotInstrumentRules(exchange, latest.symbol)
        const normalized = isQuoteBuy
          ? normalizeSpotMarketBuyQuote({ symbol: latest.symbol, quoteAmount: latest.quoteAmount! }, instrumentRules)
          : normalizeSpotMarketOrder(
              { symbol: latest.symbol, side: isBuy ? 'Buy' : 'Sell', orderType: 'Market', qty: latest.qty, price: execPrice },
              instrumentRules
            )
        if (isQuoteBuy) executedQuote = Number(normalized.qty) || latest.quoteAmount
        else executedQty = Number(normalized.qty) || latest.qty

        if (options?.isAborted?.()) return
        const verified = getActiveServerTrigger(rule.id, exchange.id)
        if (!verified || verified.updatedAt !== rule.updatedAt) return
        preSubmitRule = verified

        hadPriorSubmit = submitAttempts > 0
        submitAttempts += 1

        const { orderId } = await exchange.createMarketOrder({
          symbol: normalized.symbol,
          side: isBuy ? 'Buy' : 'Sell',
          qty: normalized.qty,
          marketUnit: isQuoteBuy ? 'quoteCoin' : 'baseCoin',
          orderLinkId,
        })

        finalizeTriggered(preSubmitRule, execPrice, isQuoteBuy, executedQty, executedQuote, instrumentRules, orderId)
        return
      } catch (error) {
        lastError = getStatusMessage(error, lastError)
        if (hadPriorSubmit && isDuplicateOrderLinkError(lastError)) {
          finalizeTriggered(preSubmitRule, execPrice, isQuoteBuy, executedQty, executedQuote, instrumentRules)
          return
        }

        const canRetry = attempt < maxAttempts && !options?.isAborted?.() && isTransientExecutionError(lastError)
        if (!canRetry) break
        await sleep(EXECUTION_RETRY_DELAYS_MS[attempt - 1] ?? 1_000)
      }
    }

    if (options?.isAborted?.()) return
    const stillActive = getActiveServerTrigger(rule.id, exchange.id)
    if (!stillActive) return

    saveServerTrigger({
      ...stillActive,
      status: 'failed',
      lastError,
      triggeredPrice: livePrice,
      triggeredAt: Date.now(),
      updatedAt: Date.now(),
    }, { exchangeId: exchange.id })
    console.error(`[auto-trigger] Failed ${rule.pair} (${rule.blockId}):`, lastError)
  } finally {
    unmarkTriggerExecuting(rule.id)
    if (blockLockKey) executingBlockKeys.delete(blockLockKey)
  }
}

export default defineNitroPlugin((nitroApp) => {
  // Never start background sockets/polling during static prerender builds (nuxt generate)
  if (import.meta.prerender) return

  let closed = false
  let stream: IExchangeTickerStream | null = null
  let streamConnecting = false
  let lastFrameAt = 0
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let staleCheckTimer: ReturnType<typeof setInterval> | undefined
  let fallbackTimer: ReturnType<typeof setInterval> | undefined
  let breachCheckTimer: ReturnType<typeof setInterval> | undefined
  let restPolling = false
  let lastRestFallbackAt = 0

  const prewarmedAtBySymbol = new Map<string, number>()
  const atrRefreshedAtBySymbol = new Map<string, number>()

  const getExchange = (): IServerExchange | null => {
    try {
      return useServerExchange()
    } catch {
      return null
    }
  }

  const getActiveSymbols = (exchangeId?: string): Set<string> => {
    const active = listActiveServerTriggers(exchangeId)
    const symbols = new Set<string>()
    for (const rule of active) {
      if (rule.symbol) symbols.add(rule.symbol.toUpperCase())
    }
    return symbols
  }

  const isStreamHealthy = (desired: Set<string>) => {
    if (!stream || !stream.isOpen()) return false
    if (Date.now() - lastFrameAt > WS_STALE_TIMEOUT_MS) return false
    return stream.isSubscribed(desired)
  }

  const prewarmSymbols = (exchange: IServerExchange, symbols: Iterable<string>) => {
    if (!exchange.isConfigured()) return
    const now = Date.now()
    for (const symbol of symbols) {
      const lastWarm = prewarmedAtBySymbol.get(symbol) ?? 0
      if (now - lastWarm < RULES_PREWARM_INTERVAL_MS) continue
      prewarmedAtBySymbol.set(symbol, now)
      void getSpotInstrumentRules(exchange, symbol).catch(() => {
        prewarmedAtBySymbol.delete(symbol)
      })
    }
  }

  const refreshAtrSymbol = async (exchange: IServerExchange, symbol: string, force = false) => {
    try {
      const snapshot = await getSpotVolatility(exchange, symbol, { force })
      if (closed || !snapshot) return
      const liveMaxAge = isStreamHealthy(new Set([symbol])) ? WS_STALE_TIMEOUT_MS : 5_000
      const livePrice = getRecentTriggerLivePrice(symbol, exchange.id, liveMaxAge)
      const latestRules = listActiveServerTriggers(exchange.id)
      for (const rule of latestRules) {
        if (rule.symbol.toUpperCase() !== symbol || !isAtrTrailRule(rule)) continue
        if (isTriggerExecuting(rule.id)) continue
        const freshRule = getActiveServerTrigger(rule.id, exchange.id)
        if (!freshRule) continue
        const refreshed = applyAtrRefreshToTriggerRule(freshRule, snapshot, livePrice)
        if (refreshed.changed) {
          saveServerTrigger(refreshed.rule, {
            deferPersistMs: HIGH_WATER_PERSIST_DEBOUNCE_MS,
            exchangeId: exchange.id,
          })
        }
      }
    } catch {
      atrRefreshedAtBySymbol.delete(symbol)
    }
  }

  const refreshAtrForActiveRules = (exchange: IServerExchange) => {
    if (closed || !exchange.isConfigured() || typeof exchange.fetchSpotKlines !== 'function') return
    const now = Date.now()
    const activeAtrRules = listActiveServerTriggers(exchange.id).filter(rule => isAtrTrailRule(rule))
    const activeAtrSymbols = new Set(activeAtrRules.map(rule => rule.symbol.toUpperCase()).filter(Boolean))

    for (const sym of atrRefreshedAtBySymbol.keys()) {
      if (!activeAtrSymbols.has(sym)) atrRefreshedAtBySymbol.delete(sym)
    }

    for (const symbol of activeAtrSymbols) {
      const needsImmediateHydration = activeAtrRules.some(
        rule => rule.symbol.toUpperCase() === symbol && !(rule.atrPct && rule.atrPct > 0)
      )
      const lastRefresh = atrRefreshedAtBySymbol.get(symbol) ?? 0
      const minInterval = needsImmediateHydration ? ATR_HYDRATION_RETRY_MS : ATR_REFRESH_INTERVAL_MS
      if (now - lastRefresh < minInterval) continue

      atrRefreshedAtBySymbol.set(symbol, now)
      void refreshAtrSymbol(exchange, symbol, !needsImmediateHydration)
    }
  }

  const processSymbolPrice = (symbol: string, livePrice: number, options?: { recordPrice?: boolean }) => {
    if (closed || !Number.isFinite(livePrice) || livePrice <= 0) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    if (options?.recordPrice !== false) {
      recordTriggerLivePrice(symbol, livePrice, exchange.id)
    }

    const activeRules = listActiveServerTriggers(exchange.id)
    for (const rule of activeRules) {
      if (rule.symbol.toUpperCase() !== symbol) continue
      if (isTriggerExecuting(rule.id)) continue
      if (!isBuyTriggerRule(rule) && executingBlockKeys.has(getSellBlockLockKey(exchange.id, rule))) continue

      const freshRule = getActiveServerTrigger(rule.id, exchange.id)
      if (!freshRule) continue

      const evaluation = evaluateTriggerRule(freshRule, livePrice)
      if (evaluation.changed) {
        const justArmed = !freshRule.armed && evaluation.rule.armed
        // Persist immediately on armed state transition; debounce rapid highWater/lowWater ratchets
        saveServerTrigger(evaluation.rule, {
          deferPersistMs: justArmed ? 0 : HIGH_WATER_PERSIST_DEBOUNCE_MS,
          exchangeId: exchange.id,
        })
        if (justArmed) {
          const isBuy = isBuyTriggerRule(freshRule)
          const sizeText = isQuoteBuyTrigger(freshRule)
            ? `$${freshRule.quoteAmount}`
            : String(freshRule.qty)
          console.info(
            `[auto-trigger] Armed ${isBuy ? 'trailing buy' : 'trailing sell'} for ${freshRule.pair} (${sizeText}) @ ${livePrice}, stop=${evaluation.rule.trailStopPrice.toFixed(6)}`
          )
        }
      }

      if (evaluation.shouldExecute) {
        void executeTriggeredOrder(exchange, evaluation.rule, livePrice, {
          isAborted: () => closed,
        })
      }
    }
  }

  const clearReconnectTimer = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = undefined
    }
  }

  const stopStaleCheck = () => {
    if (staleCheckTimer) {
      clearInterval(staleCheckTimer)
      staleCheckTimer = undefined
    }
  }

  const teardownStream = () => {
    clearReconnectTimer()
    stopStaleCheck()
    streamConnecting = false
    if (stream) {
      const activeStream = stream
      stream = null
      activeStream.close()
    }
  }

  const scheduleReconnect = () => {
    const exchange = getExchange()
    if (closed || reconnectTimer || getActiveSymbols(exchange?.id).size === 0) return
    const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_BASE_MS * (2 ** reconnectAttempt))
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      const currentExchange = getExchange()
      if (!closed && getActiveSymbols(currentExchange?.id).size > 0) {
        connectStream()
      }
    }, delay)
    reconnectTimer.unref?.()
  }

  const connectStream = () => {
    if (closed || streamConnecting) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    const desired = getActiveSymbols(exchange.id)
    if (desired.size === 0) return

    clearReconnectTimer()
    streamConnecting = true

    try {
      const nextStream = exchange.openPublicTickerStream({
        onOpen: () => {
          if (stream !== nextStream || closed) return
          streamConnecting = false
          reconnectAttempt = 0
          lastFrameAt = Date.now()
          const currentDesired = getActiveSymbols(exchange.id)
          nextStream.setSymbols(currentDesired)

          stopStaleCheck()
          staleCheckTimer = setInterval(() => {
            if (closed || stream !== nextStream) return
            if (Date.now() - lastFrameAt > WS_STALE_TIMEOUT_MS) {
              console.warn(`[auto-trigger] ${exchange.displayName} ticker stream stale (>30s without frames), reconnecting...`)
              teardownStream()
              scheduleReconnect()
            }
          }, WS_STALE_CHECK_MS)
          staleCheckTimer.unref?.()

          console.info(`[auto-trigger] Real-time ${exchange.displayName} Spot stream connected (${[...currentDesired].join(', ') || 'idle'})`)
        },
        onFrame: () => {
          if (stream === nextStream && !closed) {
            lastFrameAt = Date.now()
          }
        },
        onTick: (symbol, livePrice) => {
          if (stream === nextStream && !closed) {
            lastFrameAt = Date.now()
            processSymbolPrice(symbol, livePrice)
          }
        },
        onClose: () => {
          if (stream !== nextStream) return
          stream = null
          streamConnecting = false
          stopStaleCheck()
          if (!closed && getActiveSymbols(exchange.id).size > 0) {
            scheduleReconnect()
          }
        },
      })

      stream = nextStream
      nextStream.setSymbols(desired)
    } catch (error) {
      streamConnecting = false
      stream = null
      console.error(`[auto-trigger] Failed to open ${exchange.displayName} stream:`, getStatusMessage(error, 'Stream error'))
      scheduleReconnect()
    }
  }

  const syncSubscriptions = () => {
    if (closed) return
    const exchange = getExchange()
    const desired = getActiveSymbols(exchange?.id)
    for (const sym of prewarmedAtBySymbol.keys()) {
      if (!desired.has(sym)) prewarmedAtBySymbol.delete(sym)
    }
    if (desired.size === 0 || !exchange || !exchange.isConfigured()) {
      teardownStream()
      return
    }

    prewarmSymbols(exchange, desired)
    refreshAtrForActiveRules(exchange)

    if (!stream) {
      if (!streamConnecting && !reconnectTimer) {
        connectStream()
      }
      return
    }

    stream.setSymbols(desired)
  }

  const pollRestFallbackOnce = async () => {
    if (closed || restPolling) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return

    const desired = getActiveSymbols(exchange.id)
    if (desired.size === 0) {
      teardownStream()
      return
    }

    syncSubscriptions()
    prewarmSymbols(exchange, desired)

    const now = Date.now()
    const minInterval = isStreamHealthy(desired)
      ? REST_SAFETY_CHECK_CONNECTED_MS
      : REST_FALLBACK_DISCONNECTED_MS
    if (now - lastRestFallbackAt < minInterval) return

    restPolling = true
    lastRestFallbackAt = now
    try {
      const tickers = await exchange.fetchSpotTickers([...desired])
      for (const sym of desired) {
        const livePrice = tickers[sym]?.price ?? 0
        if (Number.isFinite(livePrice) && livePrice > 0) {
          processSymbolPrice(sym, livePrice)
        }
      }
    } catch (err) {
      console.error('[auto-trigger] REST fallback poll failed:', getStatusMessage(err, 'Ticker poll error'))
    } finally {
      restPolling = false
    }
  }

  const unsubscribeMutations = onServerTriggersMutated(() => {
    syncSubscriptions()
  })

  // Start immediately if persisted active triggers already exist on disk
  syncSubscriptions()

  fallbackTimer = setInterval(() => {
    void pollRestFallbackOnce()
  }, REST_FALLBACK_DISCONNECTED_MS)
  fallbackTimer.unref?.()

  // Lightweight 1s anti-wick confirmation check so low-volume coins confirm breach right on time even with 0 new WS ticks
  breachCheckTimer = setInterval(() => {
    if (closed) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    const pendingSymbols = new Set<string>()
    for (const rule of listActiveServerTriggers(exchange.id)) {
      if (rule.breachStartedAt && rule.breachStartedAt > 0 && !isTriggerExecuting(rule.id)) {
        pendingSymbols.add(rule.symbol.toUpperCase())
      }
    }
    for (const symbol of pendingSymbols) {
      // Only confirm breach from cached price when WS is live & subscribed (otherwise 2s REST fallback fetches fresh price)
      if (!isStreamHealthy(new Set([symbol]))) continue
      const livePrice = getRecentTriggerLivePrice(symbol, exchange.id, BREACH_CACHE_MAX_AGE_MS)
      if (livePrice > 0) {
        processSymbolPrice(symbol, livePrice, { recordPrice: false })
      }
    }
  }, BREACH_CHECK_INTERVAL_MS)
  breachCheckTimer.unref?.()

  nitroApp.hooks.hook('close', () => {
    closed = true
    unsubscribeMutations()
    if (fallbackTimer) {
      clearInterval(fallbackTimer)
      fallbackTimer = undefined
    }
    if (breachCheckTimer) {
      clearInterval(breachCheckTimer)
      breachCheckTimer = undefined
    }
    teardownStream()
    flushServerTriggersStore()
  })
})
