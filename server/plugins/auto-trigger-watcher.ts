import { useServerExchange, type IExchangeTickerStream, type IServerExchange } from '~/server/exchanges'
import {
  flushServerTriggersStore,
  getActiveServerTrigger,
  listActiveServerTriggers,
  onServerTriggersMutated,
  saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import { getErrorMessage } from '~/server/utils/error'
import { getSpotInstrumentRules, normalizeSpotMarketBuyQuote, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import {
  evaluateTriggerRule,
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  isTransientExecutionError,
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

const executingIds = new Set<string>()

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const buildBuyTriggerOrderLinkId = (ruleId: string) => {
  const safe = ruleId.replace(/[^A-Za-z0-9_-]/g, '').slice(-28)
  return `tbuy_${safe || Date.now().toString(36)}`
}

const executeTriggeredOrder = async (
  exchange: IServerExchange,
  rule: ServerAutoTriggerRule,
  livePrice: number
) => {
  if (executingIds.has(rule.id)) return
  executingIds.add(rule.id)

  const isBuy = isBuyTriggerRule(rule)

  try {
    let lastErrorMessage = isBuy ? 'Failed to execute trailing buy' : 'Failed to execute trigger sell'
    const maxAttempts = EXECUTION_RETRY_DELAYS_MS.length + 1
    // Reuse the same orderLinkId across transient retries so the exchange deduplicates if attempt 1 succeeded before a timeout
    const idempotentOrderLinkId = isBuy
      ? buildBuyTriggerOrderLinkId(rule.id)
      : encodeBlockOrderLinkId(rule.sourceOrderIds)

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Guard against cancellation or modification before each attempt
      const latestRule = getActiveServerTrigger(rule.id)
      if (!latestRule || latestRule.updatedAt !== rule.updatedAt) return

      try {
        const rules = await getSpotInstrumentRules(exchange, latestRule.symbol)
        const isQuoteBuy = isQuoteBuyTrigger(latestRule)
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

        // Re-verify right before hitting exchange
        const preSubmitRule = getActiveServerTrigger(rule.id)
        if (!preSubmitRule || preSubmitRule.updatedAt !== rule.updatedAt) return

        const { orderId } = await exchange.createMarketOrder({
          symbol: normalized.symbol,
          side: isBuy ? 'Buy' : 'Sell',
          qty: normalized.qty,
          marketUnit: isQuoteBuy ? 'quoteCoin' : 'baseCoin',
          orderLinkId: idempotentOrderLinkId,
        })

        invalidateTradeHistoryCache(preSubmitRule.symbol, exchange.id)

        saveServerTrigger({
          ...preSubmitRule,
          status: 'triggered',
          triggeredPrice: livePrice,
          triggeredAt: Date.now(),
          orderId,
          updatedAt: Date.now(),
        })

        console.info(
          `[auto-trigger] Executed ${preSubmitRule.mode} ${isBuy ? 'buy' : 'sell'} on ${exchange.displayName} for ${preSubmitRule.pair}: ${isQuoteBuy ? `$${normalized.qty}` : normalized.qty} @ ${livePrice}${attempt > 1 ? ` (attempt ${attempt})` : ''}`
        )
        return
      } catch (error) {
        lastErrorMessage = getErrorMessage(error, isBuy ? 'Failed to execute trailing buy' : 'Failed to execute trigger sell')
        const canRetry = attempt < maxAttempts && isTransientExecutionError(lastErrorMessage)
        if (!canRetry) break

        const delayMs = EXECUTION_RETRY_DELAYS_MS[attempt - 1] ?? 1_000
        console.warn(
          `[auto-trigger] Transient failure on ${rule.pair} (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms: ${lastErrorMessage}`
        )
        await sleep(delayMs)
      }
    }

    const stillActive = getActiveServerTrigger(rule.id)
    if (!stillActive) return

    saveServerTrigger({
      ...stillActive,
      status: 'failed',
      lastError: lastErrorMessage,
      triggeredPrice: livePrice,
      triggeredAt: Date.now(),
      updatedAt: Date.now(),
    })
    console.error(`[auto-trigger] Failed ${rule.pair} (${rule.blockId}):`, lastErrorMessage)
  } finally {
    executingIds.delete(rule.id)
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

  const getActiveSymbols = (): Set<string> => {
    const active = listActiveServerTriggers()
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

    const activeRules = listActiveServerTriggers()
    for (const rule of activeRules) {
      if (rule.symbol.toUpperCase() !== symbol) continue
      if (executingIds.has(rule.id)) continue

      const freshRule = getActiveServerTrigger(rule.id)
      if (!freshRule) continue

      const evaluation = evaluateTriggerRule(freshRule, livePrice)
      if (evaluation.changed) {
        const justArmed = !freshRule.armed && evaluation.rule.armed
        // Persist immediately on armed state transition; debounce rapid highWater/lowWater ratchets
        saveServerTrigger(evaluation.rule, {
          deferPersistMs: justArmed ? 0 : HIGH_WATER_PERSIST_DEBOUNCE_MS,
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
    if (closed || reconnectTimer || getActiveSymbols().size === 0) return
    const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_BASE_MS * (2 ** reconnectAttempt))
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      if (!closed && getActiveSymbols().size > 0) {
        connectStream()
      }
    }, delay)
    reconnectTimer.unref?.()
  }

  const connectStream = () => {
    if (closed || streamConnecting) return
    const desired = getActiveSymbols()
    const exchange = getExchange()
    if (desired.size === 0 || !exchange || !exchange.isConfigured()) return

    clearReconnectTimer()
    streamConnecting = true

    try {
      const nextStream = exchange.openPublicTickerStream({
        onOpen: () => {
          if (stream !== nextStream || closed) return
          streamConnecting = false
          reconnectAttempt = 0
          lastFrameAt = Date.now()
          const currentDesired = getActiveSymbols()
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
          if (!closed && getActiveSymbols().size > 0) {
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
    const desired = getActiveSymbols()
    for (const sym of prewarmedAtBySymbol.keys()) {
      if (!desired.has(sym)) prewarmedAtBySymbol.delete(sym)
    }
    const exchange = getExchange()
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

    const desired = getActiveSymbols()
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
