import { useBybitClient } from '~/server/utils/bybit'
import { invalidateTradeHistoryCache } from '~/server/utils/bybitExecutions'
import {
  flushServerTriggersStore,
  getActiveServerTrigger,
  listActiveServerTriggers,
  onServerTriggersMutated,
  saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import { getErrorMessage } from '~/server/utils/error'
import { getSpotInstrumentRules, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import {
  evaluateTriggerRule,
  isTransientExecutionError,
  type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { encodeBlockOrderLinkId } from '~/utils/tradeMatchingEngine'

const MAINNET_WS_URL = 'wss://stream.bybit.com/v5/public/spot'
const TESTNET_WS_URL = 'wss://stream-testnet.bybit.com/v5/public/spot'

const WS_HEARTBEAT_MS = 15_000
const WS_STALE_TIMEOUT_MS = 22_000
const WS_RECONNECT_BASE_MS = 1_000
const WS_RECONNECT_MAX_MS = 15_000
const REST_FALLBACK_DISCONNECTED_MS = 2_000
const REST_SAFETY_CHECK_CONNECTED_MS = 20_000
const RULES_PREWARM_INTERVAL_MS = 8 * 60_000
const HIGH_WATER_PERSIST_DEBOUNCE_MS = 1_500
const EXECUTION_RETRY_DELAYS_MS = [250, 600, 1_200] as const

const executingIds = new Set<string>()

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const executeTriggeredSell = async (
  client: ReturnType<typeof useBybitClient>,
  rule: ServerAutoTriggerRule,
  livePrice: number
) => {
  if (executingIds.has(rule.id)) return
  executingIds.add(rule.id)

  try {
    let lastErrorMessage = 'Failed to execute trigger sell'
    const maxAttempts = EXECUTION_RETRY_DELAYS_MS.length + 1
    // Reuse the same orderLinkId across transient retries so Bybit deduplicates if attempt 1 succeeded before a timeout
    const idempotentOrderLinkId = encodeBlockOrderLinkId(rule.sourceOrderIds)

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // Guard against cancellation or modification before each attempt
      const latestRule = getActiveServerTrigger(rule.id)
      if (!latestRule || latestRule.updatedAt !== rule.updatedAt) return

      try {
        const rules = await getSpotInstrumentRules(client, latestRule.symbol)
        const normalized = normalizeSpotMarketOrder(
          {
            symbol: latestRule.symbol,
            side: 'Sell',
            orderType: 'Market',
            qty: latestRule.qty,
            price: livePrice,
          },
          rules
        )

        // Re-verify right before hitting exchange
        const preSubmitRule = getActiveServerTrigger(rule.id)
        if (!preSubmitRule || preSubmitRule.updatedAt !== rule.updatedAt) return

        const response = await client.submitOrder({
          category: 'spot',
          symbol: normalized.symbol,
          side: 'Sell',
          orderType: 'Market',
          qty: normalized.qty,
          marketUnit: 'baseCoin',
          orderLinkId: idempotentOrderLinkId,
        })

        if (response.retCode !== 0) {
          throw new Error(`${response.retCode}: ${response.retMsg || 'Bybit rejected market sell'}`)
        }

        invalidateTradeHistoryCache(preSubmitRule.symbol)

        saveServerTrigger({
          ...preSubmitRule,
          status: 'triggered',
          triggeredPrice: livePrice,
          triggeredAt: Date.now(),
          orderId: response.result.orderId,
          updatedAt: Date.now(),
        })

        console.info(
          `[auto-trigger] Executed ${preSubmitRule.mode} sell for ${preSubmitRule.pair}: ${normalized.qty} @ ${livePrice}${attempt > 1 ? ` (attempt ${attempt})` : ''}`
        )
        return
      } catch (error) {
        lastErrorMessage = getErrorMessage(error, 'Failed to execute trigger sell')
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
  let ws: WebSocket | null = null
  let wsConnecting = false
  let lastWsMessageAt = 0
  let reconnectAttempt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined
  let fallbackTimer: ReturnType<typeof setInterval> | undefined
  let restPolling = false
  let lastRestFallbackAt = 0

  const subscribedSymbols = new Set<string>()
  const prewarmedAtBySymbol = new Map<string, number>()

  const getActiveSymbols = (): Set<string> => {
    const active = listActiveServerTriggers()
    const symbols = new Set<string>()
    for (const rule of active) {
      if (rule.symbol) symbols.add(rule.symbol.toUpperCase())
    }
    return symbols
  }

  const hasApiKeys = () => {
    const config = useRuntimeConfig()
    return Boolean(config.bybitApiKey && config.bybitApiSecret)
  }

  const prewarmSymbols = (symbols: Iterable<string>) => {
    if (!hasApiKeys()) return
    const now = Date.now()
    let client: ReturnType<typeof useBybitClient> | null = null
    for (const symbol of symbols) {
      const lastWarm = prewarmedAtBySymbol.get(symbol) ?? 0
      if (now - lastWarm < RULES_PREWARM_INTERVAL_MS) continue
      prewarmedAtBySymbol.set(symbol, now)
      if (!client) client = useBybitClient()
      void getSpotInstrumentRules(client, symbol).catch(() => {
        prewarmedAtBySymbol.delete(symbol)
      })
    }
  }

  const processSymbolPrice = (symbol: string, livePrice: number) => {
    if (closed || !Number.isFinite(livePrice) || livePrice <= 0 || !hasApiKeys()) return
    const activeRules = listActiveServerTriggers()
    let client: ReturnType<typeof useBybitClient> | null = null

    for (const rule of activeRules) {
      if (rule.symbol.toUpperCase() !== symbol) continue
      if (executingIds.has(rule.id)) continue

      const freshRule = getActiveServerTrigger(rule.id)
      if (!freshRule) continue

      const evaluation = evaluateTriggerRule(freshRule, livePrice)
      if (evaluation.changed) {
        const justArmed = !freshRule.armed && evaluation.rule.armed
        // Persist immediately on armed state transition; debounce rapid highWater ratchets
        saveServerTrigger(evaluation.rule, {
          deferPersistMs: justArmed ? 0 : HIGH_WATER_PERSIST_DEBOUNCE_MS,
        })
        if (justArmed) {
          console.info(
            `[auto-trigger] Armed trailing for ${freshRule.pair} (${freshRule.qty}) @ ${livePrice}, stop=${evaluation.rule.trailStopPrice.toFixed(6)}`
          )
        }
      }

      if (evaluation.shouldExecute) {
        if (!client) client = useBybitClient()
        void executeTriggeredSell(client, evaluation.rule, livePrice)
      }
    }
  }

  const clearReconnectTimer = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = undefined
    }
  }

  const stopHeartbeat = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = undefined
    }
  }

  const teardownWs = () => {
    clearReconnectTimer()
    stopHeartbeat()
    wsConnecting = false
    subscribedSymbols.clear()
    if (ws) {
      const sock = ws
      ws = null
      try {
        sock.onopen = null
        sock.onmessage = null
        sock.onerror = null
        sock.onclose = null
        sock.close()
      } catch {
        // Ignore close errors
      }
    }
  }

  const sendWsJson = (payload: Record<string, unknown>) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    try {
      ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  const syncWsSubscriptions = () => {
    if (closed) return
    const desired = getActiveSymbols()
    for (const sym of prewarmedAtBySymbol.keys()) {
      if (!desired.has(sym)) prewarmedAtBySymbol.delete(sym)
    }
    if (desired.size === 0 || !hasApiKeys()) {
      teardownWs()
      return
    }

    prewarmSymbols(desired)

    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      if (!wsConnecting && !reconnectTimer) {
        connectWs()
      }
      return
    }

    if (ws.readyState !== WebSocket.OPEN) return

    const toSubscribeSyms: string[] = []
    for (const sym of desired) {
      if (!subscribedSymbols.has(sym)) {
        toSubscribeSyms.push(sym)
      }
    }

    const toUnsubscribeSyms: string[] = []
    for (const sym of [...subscribedSymbols]) {
      if (!desired.has(sym)) {
        toUnsubscribeSyms.push(sym)
      }
    }

    if (toSubscribeSyms.length > 0) {
      if (sendWsJson({ op: 'subscribe', args: toSubscribeSyms.map(s => `tickers.${s}`) })) {
        for (const sym of toSubscribeSyms) subscribedSymbols.add(sym)
      } else {
        teardownWs()
        scheduleReconnect()
        return
      }
    }
    if (toUnsubscribeSyms.length > 0) {
      if (sendWsJson({ op: 'unsubscribe', args: toUnsubscribeSyms.map(s => `tickers.${s}`) })) {
        for (const sym of toUnsubscribeSyms) subscribedSymbols.delete(sym)
      } else {
        teardownWs()
        scheduleReconnect()
      }
    }
  }

  const scheduleReconnect = () => {
    if (closed || reconnectTimer || getActiveSymbols().size === 0) return
    const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_BASE_MS * (2 ** reconnectAttempt))
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      if (!closed && getActiveSymbols().size > 0) {
        connectWs()
      }
    }, delay)
    reconnectTimer.unref?.()
  }

  const connectWs = () => {
    if (closed || wsConnecting || typeof WebSocket === 'undefined') return
    if (getActiveSymbols().size === 0 || !hasApiKeys()) return

    clearReconnectTimer()
    wsConnecting = true
    const config = useRuntimeConfig()
    const wsUrl = config.bybitTestnet ? TESTNET_WS_URL : MAINNET_WS_URL

    try {
      const sock = new WebSocket(wsUrl)
      ws = sock

      sock.onopen = () => {
        if (ws !== sock || closed) return
        wsConnecting = false
        reconnectAttempt = 0
        lastWsMessageAt = Date.now()
        subscribedSymbols.clear()
        syncWsSubscriptions()

        stopHeartbeat()
        heartbeatTimer = setInterval(() => {
          if (closed || ws !== sock) return
          if (Date.now() - lastWsMessageAt > WS_STALE_TIMEOUT_MS) {
            console.warn('[auto-trigger] Public WS stale (>30s without frames), reconnecting...')
            teardownWs()
            scheduleReconnect()
            return
          }
          sendWsJson({ op: 'ping' })
        }, WS_HEARTBEAT_MS)
        heartbeatTimer.unref?.()

        console.info(`[auto-trigger] Real-time Bybit Spot WS connected (${[...subscribedSymbols].join(', ') || 'idle'})`)
      }

      sock.onmessage = (event) => {
        if (ws !== sock || closed) return
        lastWsMessageAt = Date.now()
        if (typeof event.data !== 'string' || !event.data) return
        try {
          const msg = JSON.parse(event.data) as {
            topic?: string
            data?: { symbol?: string; lastPrice?: string }
          }
          if (!msg.topic?.startsWith('tickers.') || !msg.data?.lastPrice) return
          const symbol = (msg.data.symbol || msg.topic.slice('tickers.'.length)).toUpperCase()
          const livePrice = Number(msg.data.lastPrice)
          if (Number.isFinite(livePrice) && livePrice > 0) {
            processSymbolPrice(symbol, livePrice)
          }
        } catch {
          // Ignore malformed WS frames
        }
      }

      sock.onerror = () => {
        // Close event will handle cleanup + exponential backoff reconnect
      }

      sock.onclose = () => {
        if (ws !== sock) return
        ws = null
        wsConnecting = false
        stopHeartbeat()
        subscribedSymbols.clear()
        if (!closed && getActiveSymbols().size > 0) {
          scheduleReconnect()
        }
      }
    } catch (error) {
      wsConnecting = false
      ws = null
      console.error('[auto-trigger] Failed to open Bybit WS:', getErrorMessage(error, 'WS error'))
      scheduleReconnect()
    }
  }

  const isWsHealthy = (desired: Set<string>) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    if (Date.now() - lastWsMessageAt > WS_STALE_TIMEOUT_MS) return false
    for (const sym of desired) {
      if (!subscribedSymbols.has(sym)) return false
    }
    return true
  }

  const pollRestFallbackOnce = async () => {
    if (closed || restPolling || !hasApiKeys()) return
    const desired = getActiveSymbols()
    if (desired.size === 0) {
      teardownWs()
      return
    }

    syncWsSubscriptions()
    prewarmSymbols(desired)

    const now = Date.now()
    const minInterval = isWsHealthy(desired)
      ? REST_SAFETY_CHECK_CONNECTED_MS
      : REST_FALLBACK_DISCONNECTED_MS
    if (now - lastRestFallbackAt < minInterval) return

    restPolling = true
    lastRestFallbackAt = now
    try {
      const client = useBybitClient()
      if (desired.size === 1) {
        const [onlySymbol] = desired
        if (onlySymbol) {
          const tickerRes = await client.getTickers({ category: 'spot', symbol: onlySymbol })
          const livePrice = Number(tickerRes.result?.list?.[0]?.lastPrice)
          if (Number.isFinite(livePrice) && livePrice > 0) {
            processSymbolPrice(onlySymbol, livePrice)
          }
        }
      } else {
        const tickerRes = await client.getTickers({ category: 'spot' })
        for (const item of tickerRes.result?.list ?? []) {
          const sym = item.symbol?.toUpperCase()
          if (!sym || !desired.has(sym)) continue
          const livePrice = Number(item.lastPrice)
          if (Number.isFinite(livePrice) && livePrice > 0) {
            processSymbolPrice(sym, livePrice)
          }
        }
      }
    } catch (err) {
      console.error('[auto-trigger] REST fallback poll failed:', getErrorMessage(err, 'Ticker poll error'))
    } finally {
      restPolling = false
    }
  }

  const unsubscribeMutations = onServerTriggersMutated(() => {
    syncWsSubscriptions()
  })

  // Start immediately if persisted active triggers already exist on disk
  syncWsSubscriptions()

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
    teardownWs()
    flushServerTriggersStore()
  })
})
