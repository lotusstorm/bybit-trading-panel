import { useServerExchange, type IExchangeTickerStream, type IServerExchange } from '~/server/exchanges'
import {
  flushServerTriggersStore, getActiveServerTrigger, getRecentTriggerLivePrice, isTriggerExecuting,
  listActiveServerTriggers, onServerTriggersMutated, recordTriggerLivePrice, saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import { blockBusy, executeMarket, recoverPendingOrders } from '~/server/utils/marketExecution'
import { getTriggerChecks } from '~/server/utils/triggerValidation'
import { getSpotInstrumentRules } from '~/server/utils/instrumentRules'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  applyAtrRefreshToTriggerRule, evaluateTriggerRule, isAtrTrailRule,
  type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { getStatusMessage } from '~/utils/httpErrors'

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
  const pendingTicks = new Map<string, ServerAutoTriggerRule>()
  const priceVersions = new Map<string, number>()
  let tickSequence = 0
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
    if (!exchangeId) return new Set()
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
      const livePrice = getRecentTriggerLivePrice(symbol, exchange.storageId, liveMaxAge)
      const latestRules = listActiveServerTriggers(exchange.storageId)
      for (const rule of latestRules) {
        if (rule.symbol.toUpperCase() !== symbol || !isAtrTrailRule(rule)) continue
        if (isTriggerExecuting(rule.id)) continue
        const refreshed = applyAtrRefreshToTriggerRule(rule, snapshot, livePrice)
        if (refreshed.changed) {
          saveServerTrigger(refreshed.rule, {
            deferPersistMs: HIGH_WATER_PERSIST_DEBOUNCE_MS,
            exchangeId: exchange.storageId,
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
    const activeAtrRules = listActiveServerTriggers(exchange.storageId).filter(rule => isAtrTrailRule(rule))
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

  // Keep recording peaks and dips during another leg's submission. Only orders serialize.
  const activeDrainIds = new Set<string>()
  const drainTicks = async (exchange: IServerExchange) => {
    for (const [id, hit] of pendingTicks) {
      if (closed) return
      if (activeDrainIds.has(id)) continue
      const rule = getActiveServerTrigger(id, exchange.storageId)
      if (!rule || rule.symbol !== hit.symbol || rule.targetPrice !== hit.targetPrice
        || rule.trailStopPrice !== hit.trailStopPrice || rule.mode !== hit.mode) {
        pendingTicks.delete(id)
        continue
      }
      if (blockBusy(exchange.storageId, rule)) continue
      activeDrainIds.add(id)
      try {
        const { livePrice } = await getTriggerChecks(exchange, rule.symbol)
        if (closed || pendingTicks.get(id) !== hit || getActiveServerTrigger(id, exchange.storageId) !== rule) continue
        if (blockBusy(exchange.storageId, rule)) continue
        pendingTicks.delete(id)
        // Keep a confirmed trailing breach, but a queued take-profit still needs its target.
        if (rule.mode === 'auto' && livePrice < rule.targetPrice) continue
        await executeMarket(exchange, rule, livePrice, () => closed)
      } catch {
        console.error('[auto-trigger] Не удалось обработать заявку. Требуется сверка состояния.')
      } finally {
        activeDrainIds.delete(id)
      }
      if (!closed && pendingTicks.size > 0) void drainTicks(exchange)
    }
  }

  const processSymbolPrice = (symbol: string, livePrice: number, options?: { recordPrice?: boolean }) => {
    if (closed || !Number.isFinite(livePrice) || livePrice <= 0) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    if (options?.recordPrice !== false) {
      priceVersions.set(symbol, ++tickSequence)
      recordTriggerLivePrice(symbol, livePrice, exchange.storageId)
    }

    const activeRules = listActiveServerTriggers(exchange.storageId)
    for (const rule of activeRules) {
      if (rule.symbol.toUpperCase() !== symbol) continue
      if (isTriggerExecuting(rule.id)) continue
      if (pendingTicks.has(rule.id)) continue

      const evaluation = evaluateTriggerRule(rule, livePrice)
      if (evaluation.changed) {
        const justArmed = !rule.armed && evaluation.rule.armed
        // Persist immediately on armed state transition; debounce rapid highWater/lowWater ratchets
        saveServerTrigger(evaluation.rule, {
          deferPersistMs: justArmed ? 0 : HIGH_WATER_PERSIST_DEBOUNCE_MS,
          exchangeId: exchange.storageId,
        })
      }

      if (evaluation.shouldExecute) {
        pendingTicks.set(rule.id, evaluation.rule)
      }
    }
    void drainTicks(exchange)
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
    if (closed || reconnectTimer || getActiveSymbols(exchange?.storageId).size === 0) return
    const delay = Math.min(WS_RECONNECT_MAX_MS, WS_RECONNECT_BASE_MS * (2 ** reconnectAttempt))
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      const currentExchange = getExchange()
      if (!closed && getActiveSymbols(currentExchange?.storageId).size > 0) {
        connectStream()
      }
    }, delay)
    reconnectTimer.unref?.()
  }

  const connectStream = () => {
    if (closed || streamConnecting) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    const desired = getActiveSymbols(exchange.storageId)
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
          const currentDesired = getActiveSymbols(exchange.storageId)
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
          if (!closed && getActiveSymbols(exchange.storageId).size > 0) {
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
    const desired = getActiveSymbols(exchange?.storageId)
    for (const sym of priceVersions.keys()) {
      if (!desired.has(sym)) priceVersions.delete(sym)
    }
    for (const id of pendingTicks.keys()) {
      if (!exchange || !getActiveServerTrigger(id, exchange.storageId)) pendingTicks.delete(id)
    }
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

    const desired = getActiveSymbols(exchange.storageId)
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
      const versions = new Map(priceVersions)
      const snapshot = new Set(listActiveServerTriggers(exchange.storageId))
      const tickers = await exchange.fetchSpotTickers([...desired])
      if (closed || getExchange()?.storageId !== exchange.storageId) return
      for (const sym of desired) {
        if (priceVersions.get(sym) !== versions.get(sym)) continue
        if (listActiveServerTriggers(exchange.storageId).some(r => r.symbol === sym && !snapshot.has(r))) continue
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

  let recovering = false
  const recover = async () => {
    const exchange = getExchange()
    if (closed || recovering || !exchange?.isConfigured()) return
    recovering = true
    try {
      await recoverPendingOrders(exchange)
      if (pendingTicks.size) await drainTicks(exchange)
    } finally {
      recovering = false
    }
  }
  void recover()
  const recoveryTimer = setInterval(() => { void recover() }, 5000)
  recoveryTimer.unref?.()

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
    for (const rule of listActiveServerTriggers(exchange.storageId)) {
      if (rule.breachStartedAt && rule.breachStartedAt > 0 && !isTriggerExecuting(rule.id)) {
        pendingSymbols.add(rule.symbol.toUpperCase())
      }
    }
    for (const symbol of pendingSymbols) {
      // Only confirm breach from cached price when WS is live & subscribed (otherwise 2s REST fallback fetches fresh price)
      if (!isStreamHealthy(new Set([symbol]))) continue
      const livePrice = getRecentTriggerLivePrice(symbol, exchange.storageId, BREACH_CACHE_MAX_AGE_MS)
      if (livePrice > 0) {
        processSymbolPrice(symbol, livePrice, { recordPrice: false })
      }
    }
  }, BREACH_CHECK_INTERVAL_MS)
  breachCheckTimer.unref?.()

  nitroApp.hooks.hook('close', () => {
    closed = true
    unsubscribeMutations()
    clearInterval(recoveryTimer)
    pendingTicks.clear()
    activeDrainIds.clear()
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
