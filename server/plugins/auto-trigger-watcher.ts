import { useServerExchange, type IExchangeTickerStream, type IServerExchange } from '~/server/exchanges'
import {
  applySiblingTriggerReconciliation,
  flushServerTriggersStore,
  getActiveServerTrigger,
  isTriggerExecuting,
  listActiveServerTriggers,
  markTriggerExecuting,
  onServerTriggersMutated,
  recordTriggerLivePrice,
  saveServerTrigger,
  unmarkTriggerExecuting,
} from '~/server/utils/autoTriggerStore'
import { getErrorMessage } from '~/server/utils/error'
import { getSpotInstrumentRules, normalizeSpotMarketBuyQuote, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import {
  evaluateTriggerRule,
  isBuyTriggerRule,
  isDuplicateOrderLinkError,
  isQuoteBuyTrigger,
  isTransientExecutionError,
  reconcileSiblingSellTriggersAfterExecution,
  type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { encodeBlockOrderLinkId } from '~/utils/tradeMatchingEngine'

const WS_STALE_TIMEOUT_MS = 30_000
const WS_STALE_CHECK_MS = 10_000
const WS_RECONNECT_BASE_MS = 1_500
const WS_RECONNECT_MAX_MS = 30_000
const REST_FALLBACK_DISCONNECTED_MS = 2_000
const REST_SAFETY_CHECK_CONNECTED_MS = 30_000
const RULES_PREWARM_INTERVAL_MS = 8 * 60_000
const HIGH_WATER_PERSIST_DEBOUNCE_MS = 1_500
const EXECUTION_RETRY_DELAYS_MS = [250, 600, 1_200] as const

const executingBlockKeys = new Set<string>()

const getSellBlockLockKey = (exchangeId: string, rule: Pick<ServerAutoTriggerRule, 'pair' | 'blockId'>) => {
  return `${exchangeId}:${rule.pair.trim().toUpperCase()}:${rule.blockId}`
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const buildFallbackTriggerOrderLinkId = (prefix: 'tbuy' | 'tsell', ruleId: string) => {
  const safe = ruleId.replace(/[^A-Za-z0-9_-]/g, '').slice(-26)
  return `${prefix}_${safe || Date.now().toString(36)}`
}

const executeTriggeredOrder = async (
  exchange: IServerExchange,
  rule: ServerAutoTriggerRule,
  livePrice: number
) => {
  const isBuy = isBuyTriggerRule(rule)
  const blockLockKey = isBuy ? '' : getSellBlockLockKey(exchange.id, rule)
  if (isTriggerExecuting(rule.id)) return
  if (blockLockKey && executingBlockKeys.has(blockLockKey)) return
  markTriggerExecuting(rule.id)
  if (blockLockKey) executingBlockKeys.add(blockLockKey)

  try {
    let lastErrorMessage = isBuy ? 'Failed to execute trailing buy' : 'Failed to execute trigger sell'
    const maxAttempts = EXECUTION_RETRY_DELAYS_MS.length + 1
    // Always guarantee a non-empty orderLinkId reused across retries so exchanges deduplicate if attempt 1 succeeded before a timeout
    const idempotentOrderLinkId = isBuy
      ? buildFallbackTriggerOrderLinkId('tbuy', rule.id)
      : (encodeBlockOrderLinkId(rule.sourceOrderIds) ?? buildFallbackTriggerOrderLinkId('tsell', rule.id))

    const finalizeExecutedTrigger = (
      preSubmitRule: ServerAutoTriggerRule,
      executedQty: number,
      rules: { qtyStep: string; minOrderQty: number; minOrderAmt: number },
      orderId?: string
    ) => {
      invalidateTradeHistoryCache(preSubmitRule.symbol, exchange.id)

      const now = Date.now()
      const executedRule: ServerAutoTriggerRule = {
        ...preSubmitRule,
        qty: isQuoteBuyTrigger(preSubmitRule) ? preSubmitRule.qty : executedQty,
        status: 'triggered',
        triggeredPrice: livePrice,
        triggeredAt: now,
        orderId,
        updatedAt: now,
      }
      saveServerTrigger(executedRule, { exchangeId: exchange.id })

      if (!isBuy) {
        const reconciliation = reconcileSiblingSellTriggersAfterExecution(
          executedRule,
          listActiveServerTriggers(exchange.id),
          {
            livePrice,
            qtyStep: rules.qtyStep,
            minOrderQty: rules.minOrderQty,
            minOrderAmt: rules.minOrderAmt,
            now,
          }
        )
        if (applySiblingTriggerReconciliation(reconciliation.toCancelIds, reconciliation.toUpdate, exchange.id)) {
          console.info(
            `[auto-trigger] Reconciled siblings for ${preSubmitRule.pair} (${preSubmitRule.blockId}): cancelled ${reconciliation.toCancelIds.length}, trimmed ${reconciliation.toUpdate.length}`
          )
        }
      }
    }

    let submitAttempts = 0

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Guard against cancellation or modification before each attempt
      const latestRule = getActiveServerTrigger(rule.id, exchange.id)
      if (!latestRule || latestRule.updatedAt !== rule.updatedAt) return

      let preSubmitRule: ServerAutoTriggerRule | null = null
      let currentRules: { qtyStep: string; minOrderQty: number; minOrderAmt: number } | null = null
      let normalizedQtyStr = ''
      let isQuoteBuy = false
      let hadPriorSubmit = false

      try {
        const rules = await getSpotInstrumentRules(exchange, latestRule.symbol)
        currentRules = rules
        isQuoteBuy = isQuoteBuyTrigger(latestRule)
        const normalized = isQuoteBuy
          ? normalizeSpotMarketBuyQuote(
              { symbol: latestRule.symbol, quoteAmount: latestRule.quoteAmount ?? 0 },
              rules
            )
          : normalizeSpotMarketOrder(
              {
                symbol: latestRule.symbol,
                side: isBuy ? 'Buy' : 'Sell',
                orderType: 'Market',
                qty: latestRule.qty,
                price: livePrice,
              },
              rules
            )
        normalizedQtyStr = normalized.qty

        // Re-verify right before hitting exchange
        preSubmitRule = getActiveServerTrigger(rule.id, exchange.id)
        if (!preSubmitRule || preSubmitRule.updatedAt !== rule.updatedAt) return

        hadPriorSubmit = submitAttempts > 0
        submitAttempts += 1

        const { orderId } = await exchange.createMarketOrder({
          symbol: normalized.symbol,
          side: isBuy ? 'Buy' : 'Sell',
          qty: normalized.qty,
          marketUnit: isQuoteBuy ? 'quoteCoin' : 'baseCoin',
          orderLinkId: idempotentOrderLinkId,
        })

        const executedQty = Number(normalized.qty) || preSubmitRule.qty
        finalizeExecutedTrigger(preSubmitRule, executedQty, rules, orderId)

        console.info(
          `[auto-trigger] Executed ${preSubmitRule.mode} ${isBuy ? 'buy' : 'sell'} on ${exchange.displayName} for ${preSubmitRule.pair}: ${isQuoteBuy ? `$${normalized.qty}` : normalized.qty} @ ${livePrice}${attempt > 1 ? ` (attempt ${attempt})` : ''}`
        )
        return
      } catch (error) {
        lastErrorMessage = getErrorMessage(error, isBuy ? 'Failed to execute trailing buy' : 'Failed to execute trigger sell')

        // If an earlier submit attempt timed out after landing on the exchange, a duplicate orderLinkId error
        // confirms that attempt 1 already succeeded — finalize & reconcile siblings so we never double-sell!
        if (hadPriorSubmit && preSubmitRule && currentRules && isDuplicateOrderLinkError(lastErrorMessage)) {
          const executedQty = Number(normalizedQtyStr) || preSubmitRule.qty
          finalizeExecutedTrigger(preSubmitRule, executedQty, currentRules)
          console.info(
            `[auto-trigger] Confirmed duplicate orderLinkId on retry for ${preSubmitRule.pair} (${preSubmitRule.blockId}) — marked executed & reconciled siblings`
          )
          return
        }

        const canRetry = attempt < maxAttempts && isTransientExecutionError(lastErrorMessage)
        if (!canRetry) break

        const delayMs = EXECUTION_RETRY_DELAYS_MS[attempt - 1] ?? 1_000
        console.warn(
          `[auto-trigger] Transient failure on ${rule.pair} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms: ${lastErrorMessage}`
        )
        await sleep(delayMs)
      }
    }

    const stillActive = getActiveServerTrigger(rule.id, exchange.id)
    if (!stillActive) return

    saveServerTrigger({
      ...stillActive,
      status: 'failed',
      lastError: lastErrorMessage,
      triggeredPrice: livePrice,
      triggeredAt: Date.now(),
      updatedAt: Date.now(),
    }, { exchangeId: exchange.id })
    console.error(`[auto-trigger] Failed ${rule.pair} (${rule.blockId}):`, lastErrorMessage)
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
  let restPolling = false
  let lastRestFallbackAt = 0

  const prewarmedAtBySymbol = new Map<string, number>()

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

  const processSymbolPrice = (symbol: string, livePrice: number) => {
    if (closed || !Number.isFinite(livePrice) || livePrice <= 0) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    recordTriggerLivePrice(symbol, livePrice, exchange.id)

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
        void executeTriggeredOrder(exchange, evaluation.rule, livePrice)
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
      console.error(`[auto-trigger] Failed to open ${exchange.displayName} stream:`, getErrorMessage(error, 'Stream error'))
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

    if (!stream) {
      if (!streamConnecting && !reconnectTimer) {
        connectStream()
      }
      return
    }

    stream.setSymbols(desired)
  }

  const isStreamHealthy = (desired: Set<string>) => {
    if (!stream || !stream.isOpen()) return false
    if (Date.now() - lastFrameAt > WS_STALE_TIMEOUT_MS) return false
    return stream.isSubscribed(desired)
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
      console.error('[auto-trigger] REST fallback poll failed:', getErrorMessage(err, 'Ticker poll error'))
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

  nitroApp.hooks.hook('close', () => {
    closed = true
    unsubscribeMutations()
    if (fallbackTimer) {
      clearInterval(fallbackTimer)
      fallbackTimer = undefined
    }
    teardownStream()
    flushServerTriggersStore()
  })
})
