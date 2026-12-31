import { useServerExchange, type IServerExchange } from '~/server/exchanges'
import {
  getServerTriggerById,
  isTriggerExecuting,
  listServerTriggers,
  upsertServerTrigger,
} from '~/server/utils/autoTriggerStore'
import {
  getSpotInstrumentRules,
  normalizeSpotLimitOrder,
  normalizeSpotMarketBuyQuote,
  normalizeTriggerTarget,
  validateTriggerQty,
} from '~/server/utils/instrumentRules'
import { runWithBlockSellLock } from '~/server/utils/marketExecution'
import {
  getNightBotState,
  onNightBotMutated,
  recordNightBotCycle,
  setNightBotEnabled,
} from '~/server/utils/nightBotStore'
import { attachSellSources, rememberSellSources } from '~/server/utils/sellSources'
import { notifyTelegram } from '~/server/utils/telegramNotify'
import { getCachedTradeHistory, invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  blocksSale,
  computeAdaptiveTrailPct,
  getTriggerEditConflict,
  isBuyTriggerRule,
  type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { getStatusMessage } from '~/utils/httpErrors'
import {
  hasSellOrderReducedOrGone,
  isNightModeExpired,
  NIGHT_BOT_BUY_ADD_COOLDOWN_MS,
  NIGHT_BOT_BUY_LIFT_COOLDOWN_MS,
  NIGHT_BOT_BUY_NEW_SLOT_COOLDOWN_MS,
  NIGHT_BOT_SELL_COOLDOWN_MS,
  NIGHT_BOT_UNCOVERED_MIN_CYCLES,
  planAutoCoverForBlock,
  planSlidingBuyAction,
  type NightBotEvent,
} from '~/utils/nightBotModel'
import {
  buildPriceLadderBlocks,
  computeBlockOrderCoverage,
  type LadderAutoSellRule,
  type LadderMergedGroup,
} from '~/utils/priceLadderModel'
import { encodeBlockOrderLinkId, matchTradeHistory } from '~/utils/tradeMatchingEngine'

const MAX_RUNTIME_TRACKED_KEYS = 100

export default defineNitroPlugin((nitroApp) => {
  if (import.meta.prerender) return

  let closed = false
  let cycleTimer: ReturnType<typeof setTimeout> | undefined
  let scheduledKey: string | null = null
  let cycleRunning = false
  let activeSessionStartedAt: number | null = null
  let sessionInitialFreeUsdt: number | null = null

  const mutationTimestamps: number[] = []
  const prevTriggerSnapshot = new Map<string, { pair: string; mode: string; status: string }>()
  const prevSellOrderQtyByPair = new Map<string, Map<string, number>>()
  const recentSellFillByPair = new Map<string, number>()
  const uncoveredSinceByBlock = new Map<string, { qty: number; firstSeenAt: number; seenCount: number }>()
  const lastBuyAddAt = new Map<string, number>()
  const lastNewBuySlotAt = new Map<string, number>()
  const addedTopBuyIdByPair = new Map<string, string>()
  const lastBuyLiftAt = new Map<string, number>()

  const getExchange = (): IServerExchange | null => {
    try {
      return useServerExchange()
    } catch {
      return null
    }
  }

  const clearCycleTimer = () => {
    if (cycleTimer) {
      clearTimeout(cycleTimer)
      cycleTimer = undefined
    }
    scheduledKey = null
  }

  const resetRuntimeTrackers = () => {
    activeSessionStartedAt = null
    sessionInitialFreeUsdt = null
    mutationTimestamps.length = 0
    prevTriggerSnapshot.clear()
    prevSellOrderQtyByPair.clear()
    recentSellFillByPair.clear()
    uncoveredSinceByBlock.clear()
    lastBuyAddAt.clear()
    lastNewBuySlotAt.clear()
    addedTopBuyIdByPair.clear()
    lastBuyLiftAt.clear()
  }

  const canMutate = (maxPerHour: number, needed = 1) => {
    const cutoff = Date.now() - 3_600_000
    while (mutationTimestamps.length && mutationTimestamps[0]! < cutoff) mutationTimestamps.shift()
    return mutationTimestamps.length + needed <= maxPerHour
  }

  const recordMutation = () => {
    mutationTimestamps.push(Date.now())
  }

  const pruneUncoveredForPair = (pair: string, keepKeys: Set<string> | null = null) => {
    const prefix = `${pair}:`
    for (const key of uncoveredSinceByBlock.keys()) {
      if (key.startsWith(prefix) && (!keepKeys || !keepKeys.has(key))) {
        uncoveredSinceByBlock.delete(key)
      }
    }
  }

  const scheduleNextCycle = (intervalMs: number, endsAt?: number | null) => {
    if (closed) return
    clearCycleTimer()
    scheduledKey = `${intervalMs}:${endsAt ?? 0}`
    let delayMs = Math.max(500, intervalMs)
    if (endsAt && endsAt > 0) {
      delayMs = Math.min(delayMs, Math.max(250, endsAt - Date.now() + 200))
    }
    cycleTimer = setTimeout(() => {
      cycleTimer = undefined
      scheduledKey = null
      void runCycle()
    }, delayMs)
    cycleTimer.unref?.()
  }

  const hasSellTriggerConflict = (
    pair: string,
    scope: string,
    block: { id: string; sourceOrderIds: string[] }
  ) => listServerTriggers(pair, scope).some(item =>
    !isBuyTriggerRule(item)
    && (item.status === 'active' || item.status === 'pending')
    && (item.blockId === block.id || blocksSale(item, { blockId: block.id, sourceOrderIds: block.sourceOrderIds }))
  )

  const isStillEnabled = (scope: string): boolean => {
    if (closed) return false
    const latest = getNightBotState(scope)
    return latest.enabled && !isNightModeExpired(latest)
  }

  const runCycle = async () => {
    if (closed || cycleRunning) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) return
    const scope = exchange.storageId
    const initialState = getNightBotState(scope)

    if (!initialState.enabled) {
      resetRuntimeTrackers()
      clearCycleTimer()
      return
    }

    if (isNightModeExpired(initialState)) {
      resetRuntimeTrackers()
      clearCycleTimer()
      setNightBotEnabled(false, scope, 'Ночной режим завершён по таймеру')
      void notifyTelegram('🌙 Ночной режим завершён по таймеру.')
      return
    }

    if (activeSessionStartedAt !== initialState.startedAt) {
      resetRuntimeTrackers()
      activeSessionStartedAt = initialState.startedAt
    }

    cycleRunning = true
    const cycleEvents: NightBotEvent[] = []
    let cycleError: string | null = null

    try {
      const cfg = initialState.config
      const enabledPairs = Object.entries(cfg.pairs)
        .filter(([, pCfg]) => pCfg.enabled)
        .map(([pair, pCfg]) => ({ pair, symbol: pair.replace('/', '').toUpperCase(), cfg: pCfg }))

      const nowMs = Date.now()
      const allTriggers = listServerTriggers(undefined, scope)

      // Detect recently triggered or vanished sell triggers to arm 3-minute post-sell cooldown
      const nextTriggerIds = new Set<string>()
      for (const r of allTriggers) {
        nextTriggerIds.add(r.id)
        if (!isBuyTriggerRule(r) && r.status === 'triggered') {
          const trigTs = Number(r.triggeredAt ?? r.updatedAt ?? 0)
          if (trigTs > 0 && nowMs - trigTs < NIGHT_BOT_SELL_COOLDOWN_MS) {
            recentSellFillByPair.set(r.pair, Math.max(recentSellFillByPair.get(r.pair) ?? 0, trigTs))
          }
        }
        prevTriggerSnapshot.set(r.id, { pair: r.pair, mode: r.mode, status: r.status })
      }
      for (const [prevId, prev] of prevTriggerSnapshot.entries()) {
        if (nextTriggerIds.has(prevId)) continue
        if (prev.mode !== 'trailing_buy' && (prev.status === 'active' || prev.status === 'pending')) {
          recentSellFillByPair.set(prev.pair, nowMs)
        }
        prevTriggerSnapshot.delete(prevId)
      }

      if (enabledPairs.length === 0) {
        return
      }

      const [tickers, freeUsdt] = await Promise.all([
        exchange.fetchSpotTickers(enabledPairs.map(p => p.symbol)),
        exchange.getBalance('USDT', 'available'),
      ])
      if (!isStillEnabled(scope)) return

      if (sessionInitialFreeUsdt === null) {
        sessionInitialFreeUsdt = freeUsdt
      }

      let activeTrlBuyCommitment = allTriggers
        .filter(r => r.status === 'active' && isBuyTriggerRule(r))
        .reduce(
          (sum, r) => sum + (Number(r.quoteAmount) > 0 ? Number(r.quoteAmount) : (Number(r.qty) || 0) * (Number(r.targetPrice) || 0)),
          0
        )

      const stableMinMs = Math.floor(cfg.intervalSec * 1000 * 0.8)

      for (const entry of enabledPairs) {
        if (!isStillEnabled(scope)) break
        const { pair, symbol, cfg: pairCfg } = entry
        const livePrice = Number(tickers[symbol]?.price ?? 0)
        if (!(livePrice > 0)) continue

        try {
          const [inst, rawOrders, rawHistory, volatility] = await Promise.all([
            getSpotInstrumentRules(exchange, symbol),
            exchange.getActiveOrders(symbol),
            getCachedTradeHistory(exchange, symbol, 180, true),
            typeof exchange.fetchSpotKlines === 'function'
              ? getSpotVolatility(exchange, symbol).catch(() => null)
              : Promise.resolve(null),
          ])
          if (!isStillEnabled(scope)) break

          const orders = attachSellSources(scope, rawOrders)
          const history = attachSellSources(scope, rawHistory)
          const pairTriggers = listServerTriggers(pair, scope)
          const activeSellTriggers = pairTriggers.filter(r => r.status === 'active' && !isBuyTriggerRule(r))
          const activeBuyTriggers = pairTriggers.filter(r => r.status === 'active' && isBuyTriggerRule(r))
          const pendingBlockIds = new Set(pairTriggers.filter(r => r.status === 'pending').map(r => r.blockId))

          // Detect recent Sell executions (even on cold cycle #1) and disappearing/shrinking Sell Limit orders
          for (const trade of history) {
            if (trade.type === 'SELL' && trade.timestamp > 0 && nowMs - trade.timestamp < NIGHT_BOT_SELL_COOLDOWN_MS) {
              recentSellFillByPair.set(pair, Math.max(recentSellFillByPair.get(pair) ?? 0, trade.timestamp))
            }
          }
          const curSellOrders = new Map<string, number>()
          for (const o of orders) {
            if (o.type === 'SELL' && o.id) curSellOrders.set(o.id, Number(o.qty) || 0)
          }
          const prevSellOrders = prevSellOrderQtyByPair.get(pair)
          if (prevSellOrders && hasSellOrderReducedOrGone(prevSellOrders, curSellOrders)) {
            recentSellFillByPair.set(pair, nowMs)
            cycleEvents.push({ at: Date.now(), pair, kind: 'info', text: `${pair}: Sell-ордер изменился/исполнился — пауза авто-покрытия 3м` })
          }
          prevSellOrderQtyByPair.set(pair, curSellOrders)

          const autoSellByBlock: Record<string, LadderAutoSellRule[]> = {}
          for (const r of activeSellTriggers) {
            const list = autoSellByBlock[r.blockId] ?? []
            list.push({
              id: r.id,
              blockId: r.blockId,
              mode: r.mode === 'trailing' ? 'trailing' : 'auto',
              profitPct: r.profitPct,
              trailPct: r.trailPct,
              trailStrategy: r.trailStrategy,
              atrPreset: r.atrPreset,
              atrPct: r.atrPct,
              qty: r.qty,
              targetPrice: r.targetPrice,
              armed: r.armed,
              highWater: r.highWater,
              trailStopPrice: r.trailStopPrice,
              status: r.status,
              enabled: true,
              createdAt: r.createdAt,
            })
            autoSellByBlock[r.blockId] = list
          }

          const mergedGroups: LadderMergedGroup[] = []
          const seenMergeIds = new Set<string>()
          for (const r of pairTriggers) {
            if (
              (r.status === 'active' || r.status === 'pending')
              && r.blockId.startsWith('merge-')
              && r.sourceOrderIds.length > 0
              && !seenMergeIds.has(r.blockId)
            ) {
              seenMergeIds.add(r.blockId)
              mergedGroups.push({ id: r.blockId, sourceOrderIds: r.sourceOrderIds, createdAt: r.createdAt || 0 })
            }
          }

          const matched = matchTradeHistory({ trades: history, method: 'grid' })
          const blocks = buildPriceLadderBlocks({
            trades: history,
            currentPrice: livePrice,
            mergedGroups,
            prematchedOpenLots: matched.openLots,
            qtyStep: inst.qtyStep,
          })
          const coverage = computeBlockOrderCoverage({ blocks, orders, autoSellRules: autoSellByBlock })

          // === ACTION 1: Auto-cover newly filled completely uncovered buy blocks ===
          const pairInSellCooldown = nowMs - (recentSellFillByPair.get(pair) ?? 0) < NIGHT_BOT_SELL_COOLDOWN_MS
          const activeUncoveredKeys = new Set<string>()
          if (cfg.autoCoverEnabled && !pairInSellCooldown) {
            const coverTrailPct = computeAdaptiveTrailPct({
              atrPct: volatility?.atrPct,
              preset: cfg.autoCoverAtrPreset,
              progressPct: 0,
              fallbackPct: 1.5,
            })
            for (const block of blocks) {
              if (!isStillEnabled(scope)) break
              if (pendingBlockIds.has(block.id)) continue
              const cov = coverage[block.id]
              if (!cov || cov.isOverAllocated) continue
              const plan = planAutoCoverForBlock({
                entryPrice: block.entryPrice,
                freeQty: cov.freeQty,
                hasLimit: cov.limitOrderQty > 1e-9,
                hasTrl: cov.rawTriggerQty > 1e-9,
                livePrice,
                limitPct: pairCfg.limitPct,
                trlPct: pairCfg.trlPct,
                limitSharePct: cfg.autoCoverLimitSharePct,
                tickSize: inst.tickSize,
                qtyStep: inst.qtyStep,
                minOrderQty: inst.minOrderQty,
                minOrderAmt: inst.minOrderAmt,
                estimatedTrailPct: coverTrailPct,
              })
              if (!plan) continue

              const blockKey = `${pair}:${block.id}`
              activeUncoveredKeys.add(blockKey)
              const prevSeen = uncoveredSinceByBlock.get(blockKey)
              const qtyStable = prevSeen && Math.abs(prevSeen.qty - block.qty) <= Math.max(1e-12, block.qty * 1e-9)
              const tracker = qtyStable
                ? { qty: block.qty, firstSeenAt: prevSeen.firstSeenAt, seenCount: prevSeen.seenCount + 1 }
                : { qty: block.qty, firstSeenAt: nowMs, seenCount: 1 }
              uncoveredSinceByBlock.set(blockKey, tracker)
              while (uncoveredSinceByBlock.size > MAX_RUNTIME_TRACKED_KEYS) {
                const oldest = uncoveredSinceByBlock.keys().next().value
                if (oldest === undefined) break
                uncoveredSinceByBlock.delete(oldest)
              }

              if (tracker.seenCount < NIGHT_BOT_UNCOVERED_MIN_CYCLES || nowMs - tracker.firstSeenAt < stableMinMs) {
                continue
              }
              if (!canMutate(cfg.maxMutationsPerHour, plan.neededMutations)) continue
              if (hasSellTriggerConflict(pair, scope, block)) continue

              const sellBlock = { blockId: block.id, sourceOrderIds: block.sourceOrderIds, blockQty: block.qty }
              let placedAny = false

              if (plan.limitQty > 0 && isStillEnabled(scope)) {
                const normalized = normalizeSpotLimitOrder(
                  { symbol, side: 'Sell', qty: plan.limitQty, price: plan.limitPrice },
                  inst
                )
                const orderLinkId = encodeBlockOrderLinkId(block.sourceOrderIds)
                await runWithBlockSellLock(scope, symbol, pair, sellBlock, async () => {
                  if (orderLinkId) rememberSellSources(scope, orderLinkId, block.sourceOrderIds)
                  return exchange.createLimitOrder({
                    symbol,
                    side: 'Sell',
                    qty: normalized.qty,
                    price: normalized.price,
                    orderLinkId,
                  })
                })
                invalidateTradeHistoryCache(symbol, scope)
                recordMutation()
                placedAny = true
                const text = `COVER-LIMIT ${pair} ${normalized.qty} @ ${normalized.price} (+${pairCfg.limitPct}%)`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
                void notifyTelegram(`🌙 ${text}`)
              }

              if (plan.trlQty > 0 && isStillEnabled(scope) && !hasSellTriggerConflict(pair, scope, block)) {
                const targetPrice = normalizeTriggerTarget(plan.trlTarget, 'Sell', inst, livePrice, false)
                const validQty = validateTriggerQty(symbol, 'Sell', plan.trlQty, inst, livePrice, targetPrice, targetPrice * (1 - coverTrailPct / 100))
                const profitPct = Number((((targetPrice - block.entryPrice) / block.entryPrice) * 100).toFixed(2))
                upsertServerTrigger({
                  exchangeId: scope,
                  pair,
                  blockId: block.id,
                  sourceOrderIds: block.sourceOrderIds,
                  mode: 'trailing',
                  entryPrice: block.entryPrice,
                  qty: validQty,
                  blockQty: block.qty,
                  targetPrice,
                  profitPct,
                  trailPct: coverTrailPct,
                  trailStrategy: 'atr',
                  atrPreset: cfg.autoCoverAtrPreset,
                  atrValue: volatility?.atr,
                  atrPct: volatility?.atrPct,
                })
                recordMutation()
                placedAny = true
                const text = `COVER-TRL ${pair} ${validQty} @ ${targetPrice} (+${profitPct}% ATR)`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
                void notifyTelegram(`🌙 ${text}`)
              }

              if (placedAny) activeUncoveredKeys.delete(blockKey)
            }
          }
          pruneUncoveredForPair(pair, cfg.autoCoverEnabled && !pairInSellCooldown ? activeUncoveredKeys : null)

          // === ACTION 2: Sliding TRL BUY ladder on rallies ===
          if (cfg.slidingBuyEnabled && canMutate(cfg.maxMutationsPerHour, 1) && isStillEnabled(scope)) {
            const recentTopBuyId = addedTopBuyIdByPair.get(pair)
            if (recentTopBuyId && !activeBuyTriggers.some(r => r.id === recentTopBuyId)) {
              addedTopBuyIdByPair.delete(pair)
            }
            const effectiveReserveFloor = Math.max(
              cfg.minReserveUsd,
              (sessionInitialFreeUsdt ?? freeUsdt) * (cfg.reserveRatioPct / 100)
            )
            const availableToDeploy = freeUsdt - activeTrlBuyCommitment - effectiveReserveFloor

            const action = planSlidingBuyAction({
              livePrice,
              tickSize: inst.tickSize,
              fallingKnife: Boolean(volatility?.fallingKnife),
              openBuyLimitPrices: orders.filter(o => o.type === 'BUY').map(o => o.price),
              activeBuyTriggers,
              availableToDeploy,
              pairConfig: pairCfg,
              config: cfg,
              addCooldownOk: nowMs - (lastBuyAddAt.get(pair) ?? 0) >= NIGHT_BOT_BUY_ADD_COOLDOWN_MS,
              newSlotCooldownOk: nowMs - (lastNewBuySlotAt.get(pair) ?? 0) >= NIGHT_BOT_BUY_NEW_SLOT_COOLDOWN_MS,
              liftCooldownOk: nowMs - (lastBuyLiftAt.get(pair) ?? 0) >= NIGHT_BOT_BUY_LIFT_COOLDOWN_MS,
              recentTopBuyId: addedTopBuyIdByPair.get(pair),
            })

            if (action && isStillEnabled(scope)) {
              const targetPrice = normalizeTriggerTarget(action.targetPrice, 'Buy', inst, livePrice, action.kind !== 'add')
              const normalizedQuote = Number(normalizeSpotMarketBuyQuote({ symbol, quoteAmount: action.quoteAmount }, inst).qty)
              const existingRule = action.kind === 'add' ? undefined : action.rule as ServerAutoTriggerRule

              // Re-verify existing rule right before mutating so an armed/executing/edited/deleted trigger is never overwritten
              if (existingRule) {
                const latestRule = getServerTriggerById(existingRule.id, scope)
                if (
                  isTriggerExecuting(existingRule.id)
                  || latestRule !== existingRule
                  || Boolean(getTriggerEditConflict(latestRule))
                ) {
                  continue
                }
              }

              const strategy = existingRule?.trailStrategy ?? 'atr'
              const preset = existingRule?.atrPreset ?? cfg.autoCoverAtrPreset
              const trailPct = strategy === 'atr'
                ? computeAdaptiveTrailPct({
                    atrPct: volatility?.atrPct ?? existingRule?.atrPct,
                    preset,
                    progressPct: 0,
                    fallbackPct: existingRule?.trailPct ?? 1.5,
                  })
                : (existingRule?.trailPct ?? 1.5)

              const defaultAutoCover = cfg.autoCoverEnabled
                ? {
                    limitPct: pairCfg.limitPct,
                    limitSharePct: cfg.autoCoverLimitSharePct,
                    trlPct: pairCfg.trlPct,
                    atrPreset: cfg.autoCoverAtrPreset,
                  }
                : undefined

              const saved = upsertServerTrigger({
                id: existingRule?.id,
                exchangeId: scope,
                pair,
                blockId: existingRule?.blockId ?? 'buy_trailing',
                sourceOrderIds: [],
                mode: 'trailing_buy',
                entryPrice: targetPrice,
                targetPrice,
                qty: 0,
                quoteAmount: normalizedQuote,
                profitPct: 0,
                trailPct,
                trailStrategy: strategy,
                atrPreset: strategy === 'atr' ? preset : undefined,
                atrValue: volatility?.atr,
                atrPct: volatility?.atrPct,
                antiKnifeActive: strategy === 'atr' ? false : undefined,
                autoCover: existingRule?.autoCover ?? defaultAutoCover,
              })

              recordMutation()
              if (action.kind === 'walk') {
                lastBuyAddAt.set(pair, nowMs)
                const text = `WALK-TRL-BUY ${pair} ${action.rule.targetPrice} → ${targetPrice} ($${normalizedQuote})`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
              } else if (action.kind === 'slide') {
                activeTrlBuyCommitment += (normalizedQuote - (Number(action.rule.quoteAmount) || 0))
                addedTopBuyIdByPair.set(pair, saved.id)
                lastBuyAddAt.set(pair, nowMs)
                lastNewBuySlotAt.set(pair, nowMs)
                const text = `SLIDE-TRL-BUY ${pair} ${action.rule.targetPrice} (−${action.tailDepthPct.toFixed(1)}%) → ${targetPrice} ($${normalizedQuote})`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
                void notifyTelegram(`🌙 ${text}`)
              } else if (action.kind === 'add') {
                activeTrlBuyCommitment += normalizedQuote
                addedTopBuyIdByPair.set(pair, saved.id)
                lastBuyAddAt.set(pair, nowMs)
                lastNewBuySlotAt.set(pair, nowMs)
                const text = `ADD-TRL-BUY ${pair} @ ${targetPrice} ($${normalizedQuote})`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
                void notifyTelegram(`🌙 ${text}`)
              } else if (action.kind === 'lift') {
                lastBuyLiftAt.set(pair, nowMs)
                const text = `LIFT-TRL-BUY ${pair} ${action.rule.targetPrice} → ${targetPrice}`
                cycleEvents.push({ at: Date.now(), pair, kind: 'action', text })
              }
            }
          }
        } catch (err) {
          const msg = getStatusMessage(err, 'Ошибка цикла бота')
          cycleError = `${pair}: ${msg}`
          cycleEvents.push({ at: Date.now(), pair, kind: 'error', text: `${pair}: ${msg}` })
        }
      }
    } catch (err) {
      cycleError = getStatusMessage(err, 'Ошибка ночного режима')
      cycleEvents.push({ at: Date.now(), kind: 'error', text: cycleError })
    } finally {
      cycleRunning = false
      const afterState = getNightBotState(scope)
      const sameSession = afterState.enabled && afterState.startedAt === initialState.startedAt
      if (sameSession) {
        recordNightBotCycle(scope, {
          lastCycleAt: Date.now(),
          lastError: cycleError,
          appendEvents: cycleEvents,
        })
      } else if (cycleEvents.length > 0) {
        recordNightBotCycle(scope, { appendEvents: cycleEvents })
      }
      if (!closed && afterState.enabled) {
        if (isNightModeExpired(afterState)) {
          resetRuntimeTrackers()
          setNightBotEnabled(false, scope, 'Ночной режим завершён по таймеру')
          void notifyTelegram('🌙 Ночной режим завершён по таймеру.')
        } else {
          const delayMs = sameSession ? afterState.config.intervalSec * 1000 : 800
          scheduleNextCycle(delayMs, afterState.endsAt)
        }
      }
    }
  }

  const syncRunner = () => {
    if (closed) return
    const exchange = getExchange()
    if (!exchange || !exchange.isConfigured()) {
      clearCycleTimer()
      return
    }
    const state = getNightBotState(exchange.storageId)
    if (!state.enabled) {
      clearCycleTimer()
      resetRuntimeTrackers()
      return
    }
    if (isNightModeExpired(state)) {
      clearCycleTimer()
      resetRuntimeTrackers()
      setNightBotEnabled(false, exchange.storageId, 'Ночной режим завершён по таймеру')
      return
    }
    if (!cycleRunning) {
      const targetIntervalMs = activeSessionStartedAt === state.startedAt ? state.config.intervalSec * 1000 : 800
      const targetKey = `${targetIntervalMs}:${state.endsAt ?? 0}`
      if (!cycleTimer || scheduledKey !== targetKey) {
        scheduleNextCycle(targetIntervalMs, state.endsAt)
      }
    }
  }

  const unsubscribe = onNightBotMutated(syncRunner)
  // Resume cleanly if Night Mode was left enabled across a server restart
  syncRunner()

  nitroApp.hooks.hook('close', () => {
    closed = true
    unsubscribe()
    clearCycleTimer()
    resetRuntimeTrackers()
  })
})
