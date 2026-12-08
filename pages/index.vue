<template>
  <div class="ui-density-stack terminal-page">
    <!-- Unified Mode Switch: Price Ladder (Стакан) | Trading Statistics (Статистика) -->
    <UICard :padding="false">
      <div class="ui-mode-switch">
        <UIButton
          :variant="activeView === 'ladder' ? UI_VARIANT.SUCCESS : UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="activeView = 'ladder'">
          Стакан
        </UIButton>
        <UIButton
          :variant="activeView === 'stats' ? UI_VARIANT.PRIMARY : UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="activeView = 'stats'">
          Статистика
        </UIButton>
      </div>
    </UICard>

    <!-- Compact Header: Pair Selector + Live Price + Sound Toggle + Refresh -->
    <header class="terminal-header">
      <div class="ui-topbar">
        <PairSelector
          :active-pair="activePair"
          :pinned-pairs="market.pinnedPairs"
          @update:active-pair="activePair = $event"
          @update:pinned-pairs="market.setPinnedPairs" />

        <div class="topbar-right">
          <span
            class="conn-status-dot"
            :class="connectionStatusClass"
            :title="connectionStatusTooltip"
            aria-label="Статус соединения" />
          <span class="live-header-price" :class="market.currentTicker.change24h >= 0 ? 'text-brand-green' : 'text-brand-red'">
            {{ livePrice > 0 ? formatPrice(livePrice) : '—' }}
          </span>
          <UIButton
            :size="UI_SIZE.XS"
            :variant="UI_VARIANT.SECONDARY"
            :title="soundEnabled ? 'Отключить звук уведомлений' : 'Включить звук уведомлений'"
            class="ui-icon-control"
            @click="toggleSound">
            <template #icon>
              <LucideVolume2 v-if="soundEnabled" class="text-brand-green" />
              <LucideVolumeX v-else class="text-text-dim" />
            </template>
          </UIButton>
          <UIButton
            :size="UI_SIZE.XS"
            :variant="UI_VARIANT.SECONDARY"
            title="Обновить историю, ордера и триггеры"
            class="ui-icon-control"
            :disabled="loading"
            @click="refreshData({ blocking: true, force: true })">
            <template #icon>
              <LucideRefreshCw :class="{ 'animate-spin': loading }" />
            </template>
          </UIButton>
        </div>
      </div>

      <TabsPinned
        :pinned="market.pinnedPairs"
        :active-pair="activePair"
        @update:active-pair="activePair = $event"
        @unpin="market.unpinPair" />
    </header>

    <!-- Shared Day Range Filters (7d / 30d / 60d / 90d / 180d) + Fixed-Height Summary -->
    <div class="terminal-controls-row">
      <div class="day-filters" role="group" aria-label="Диапазон дней">
        <button
          v-for="dayFilter in CUP_DAY_FILTERS"
          :key="dayFilter"
          type="button"
          class="day-btn"
          :class="{ 'is-active': cupDayFilter === dayFilter }"
          @click="cupDayFilter = dayFilter">
          {{ dayFilter }}
        </button>
      </div>

      <div class="mini-summary">
        <button
          v-if="hiddenOlderBlocksCount > 0 && activeView === 'ladder'"
          type="button"
          class="older-blocks-pill"
          :title="`Есть ещё ${hiddenOlderBlocksCount} открытых блоков старше ${cupDayFilter}. Нажми, чтобы показать все (180d).`"
          @click="cupDayFilter = '180d'">
          +{{ hiddenOlderBlocksCount }} стар.
        </button>
        <span :title="`Баланс ${baseCoin} (свободно: ${formatQty(availableBaseBalance ?? baseBalance ?? 0)} ${baseCoin})`">{{ formatQty(baseBalance ?? 0) }} {{ baseCoin }}</span>
        <span class="sep">·</span>
        <span
          class="summary-pnl"
          :class="tradingStats.totalPnl >= 0 ? 'text-brand-green' : 'text-brand-red'"
          title="Общий PnL (реализованный за период + открытые блоки)">
          {{ formatSignedCurrency(tradingStats.totalPnl) }}$
        </span>
      </div>
    </div>

    <!-- Fixed Stage: v-show keeps canvas zoom/pan preserved; notifications & QuickBuy are floating overlays -->
    <div
      class="terminal-stage"
      @wheel="onStageWheel"
      @touchstart.passive="onStageTouchStart"
      @touchend.passive="onStageTouchEnd"
      @touchcancel.passive="touchStartState = null">
      <PriceLadderCanvas
        v-show="activeView === 'ladder'"
        ref="ladderCanvasRef"
        :pair="activePair"
        :day-filter="cupDayFilter"
        :base-coin="baseCoin"
        :current-price="livePrice"
        :break-even-price="tradingStats.breakEvenPrice"
        :simulated-be-price="showQuickBuy ? simulatedBePrice : 0"
        :available-base-balance="availableBaseBalance"
        :blocks="ladderBlocks"
        :block-coverage="blockOrderCoverage"
        :order-link-estimates="orderLinkEstimates"
        :orders="ordersStore.activeOrders"
        :grid-preview-levels="gridPreviewLevels"
        :auto-sell-rules="effectiveAutoSellRules"
        :instrument-rules="market.activePairRules"
        :loading="loading"
        :busy-block-id="busyBlockId"
        :busy-block-action="busyBlockAction"
        :batch-busy="batchBusy"
        :cancelling-order-id="cancellingOrderId"
        @open-buy="openQuickBuyAt"
        @merge="handleMergeBlocks"
        @unmerge="handleUnmergeBlock"
        @market-sell="handleMarketSell"
        @apply-auto-sell="handleApplyAutoSell"
        @edit-auto-rule="handleEditAutoRule"
        @cancel-auto-rule="handleCancelAutoRule"
        @cancel-order="handleCancelOrder"
        @edit-order="handleEditOrder"
        @batch-take-profit="handleBatchTakeProfit"
        @batch-cancel="handleBatchCancel"
        @batch-market-sell="handleBatchMarketSell" />

      <TradingStatsPanel
        v-if="activeView === 'stats'"
        :active-pair="activePair"
        :stats="tradingStats"
        :base-coin="baseCoin"
        :day-filter="cupDayFilter"
        :matching-method="matchingMethod"
        :usdt-balance="usdtBalance ?? 0"
        :portfolio-rows="portfolioRows"
        :portfolio-loading="portfolioLoading"
        :instrument-rules="market.activePairRules"
        :loading="loading"
        @update:matching-method="matchingMethod = $event"
        @load-portfolio="loadPortfolioStats"
        @select-pair="activePair = $event" />

      <!-- Floating Notifications Overlay (ZERO layout shift) -->
      <TransitionGroup name="toast-pop" tag="div" class="toast-stack" aria-live="polite">
        <div
          v-for="item in notifications"
          :key="item.id"
          class="toast-card"
          :class="item.tone === 'error' ? 'is-error' : 'is-success'">
          <span class="toast-msg">{{ item.message }}</span>
          <button type="button" class="toast-close" @click="dismissNotification(item.id)">
            <LucideX class="w-3 h-3" />
          </button>
        </div>
      </TransitionGroup>

      <!-- Floating Quick Buy Limit / Grid Sheet (ZERO layout shift) -->
      <Transition name="sheet-pop">
        <div v-if="showQuickBuy && activeView === 'ladder'" class="quick-buy-overlay">
          <QuickBuyBar
            :initial-price="quickBuyPrice"
            :current-price="livePrice"
            :current-open-qty="tradingStats.openQty"
            :current-break-even-price="tradingStats.breakEvenPrice"
            :usdt-balance="usdtBalance"
            :base-coin="baseCoin"
            :quote-coin="quoteCoin"
            :instrument-rules="market.activePairRules"
            :busy="submittingBuy"
            @close="closeQuickBuy"
            @submit="handlePlaceBuyOrder"
            @submit-grid="handlePlaceGridBuyOrders"
            @preview-levels="gridPreviewLevels = $event"
            @preview-be="simulatedBePrice = $event" />
        </div>
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import PriceLadderCanvas from '~/components/Cup/PriceLadderCanvas.vue'
import QuickBuyBar from '~/components/Cup/QuickBuyBar.vue'
import TradingStatsPanel, { type PortfolioPairRow } from '~/components/Cup/TradingStatsPanel.vue'
import { useBybitWS } from '~/composables/useBybitWS'
import { useTradeAlerts } from '~/composables/useTradeAlerts'
import { useTradingProvider } from '~/services/api'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { usePriceLadderStore } from '~/stores/priceLadder'
import type { TradeData } from '~/types'
import { UI_SIZE, UI_VARIANT } from '~/types/ui'
import type { ServerAutoTriggerRule } from '~/utils/autoTriggerMath'
import {
  CUP_DAY_FILTERS,
  CUP_HISTORY_FILTER,
  MS_PER_DAY,
  OrderSide,
  POST_EXECUTION_REFRESH_DELAY_MS,
  type CupDayFilter,
} from '~/utils/constants'
import { getStatusMessage, isHttpStatusCode } from '~/utils/httpErrors'
import { formatAdaptivePrice, formatAdaptiveQty, formatSignedCurrency } from '~/utils/numberFormat'
import {
  applyLivePriceToBlocks,
  buildPriceLadderBlocks,
  calculateAutoSellTargetPrice,
  computeBlockOrderCoverage,
  computeOrderLinkEstimates,
  type AutoSellMode,
  type GridBuyLevel,
  type LadderAutoSellRule,
  type LadderBuyBlock,
} from '~/utils/priceLadderModel'
import { encodeBlockOrderLinkId, matchTradeHistory, type TradeMatchingMethod } from '~/utils/tradeMatchingEngine'
import { getCachedPairTradesSync, loadCachedPairTrades, saveCachedPairTrades } from '~/utils/tradeHistoryCache'
import { applyLivePriceToStats, buildTradingStats } from '~/utils/tradingStatsModel'

interface TerminalNotification {
  id: string
  tone: 'success' | 'error'
  message: string
}

const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const ladderStore = usePriceLadderStore()
const provider = useTradingProvider()
const { publicStatus, balanceUpdates, orderUpdates } = useBybitWS()
const { soundEnabled, toggleSound, notifyTradeEvent } = useTradeAlerts()

const ladderCanvasRef = ref<InstanceType<typeof PriceLadderCanvas> | null>(null)
const serverOnline = ref(true)

const connectionStatusClass = computed(() => {
  if (!serverOnline.value) return 'is-offline'
  if (publicStatus.value === 'OPEN') return 'is-online'
  return 'is-reconnecting'
})

const connectionStatusTooltip = computed(() => {
  const wsText = publicStatus.value === 'OPEN' ? 'подключён' : 'переподключение...'
  const srvText = serverOnline.value ? 'онлайн (24/7 триггеры активны)' : 'недоступен'
  return `Bybit WS: ${wsText} · Локальный сервер: ${srvText}`
})

const activeView = useLocalStorage<'ladder' | 'stats'>('trading_terminal_view', 'ladder')
const cupDayFilter = useLocalStorage<CupDayFilter>('cup_day_filter', '30d')
const matchingMethod = useLocalStorage<TradeMatchingMethod>('trading_matching_method', 'grid')

const loading = ref(false)
const hasLoadedData = ref(false)
const loadedPair = ref('')
const trades = ref<TradeData[]>([])
const baseBalance = ref<number | null>(null)
const usdtBalance = ref<number | null>(null)
const serverTriggers = ref<ServerAutoTriggerRule[]>([])

const showQuickBuy = ref(false)
const quickBuyPrice = ref(0)
const gridPreviewLevels = ref<GridBuyLevel[]>([])
const simulatedBePrice = ref(0)
const submittingBuy = ref(false)
const busyBlockId = ref('')
const busyBlockAction = ref<'' | 'market' | 'auto'>('')
const batchBusy = ref(false)
const cancellingOrderId = ref('')
const notifications = ref<TerminalNotification[]>([])

const portfolioRows = ref<PortfolioPairRow[]>([])
const portfolioLoading = ref(false)
const portfolioLoadedKey = ref('')

const seenFinishedTriggerIds = new Set<string>()
const notificationTimers = new Map<string, ReturnType<typeof setTimeout>>()
let postExecutionRefreshTimer: ReturnType<typeof setTimeout> | undefined
let triggerPollTimer: ReturnType<typeof setInterval> | undefined
let refreshRequestId = 0

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val),
})

const baseCoin = computed(() => market.activePairRules?.baseCoin ?? activePair.value.split('/')[0] ?? '')
const quoteCoin = computed(() => market.activePairRules?.quoteCoin ?? activePair.value.split('/')[1] ?? 'USDT')

const livePrice = computed(() => {
  if (market.currentTicker.price > 0) return market.currentTicker.price
  if (loadedPair.value !== activePair.value) return 0
  return [...trades.value].sort((a, b) => b.timestamp - a.timestamp)[0]?.price ?? 0
})

const lockedRealSellQty = computed(() => {
  return ordersStore.activeOrders
    .filter(order => order.type === OrderSide.SELL)
    .reduce((sum, order) => sum + order.qty, 0)
})

const availableBaseBalance = computed(() => {
  if (baseBalance.value === null) return null
  return Math.max(0, baseBalance.value - lockedRealSellQty.value)
})

const pairMergedGroups = computed(() => ladderStore.getMergedGroups(activePair.value))
const pairAutoSellRules = computed(() => ladderStore.getAutoSellRules(activePair.value))
const pairSellAttributions = computed(() => ladderStore.getSellAttributions(activePair.value))

// Combine real Bybit Limit badges (synced to open sell orders) + live 24/7 Server Auto/Trailing triggers (multi-leg per block)
const effectiveAutoSellRules = computed<Record<string, LadderAutoSellRule[]>>(() => {
  const result: Record<string, LadderAutoSellRule[]> = {}
  const activeSellPrices = ordersStore.activeOrders
    .filter(order => order.type === OrderSide.SELL)
    .map(order => order.price)

  const pushRule = (blockId: string, rule: LadderAutoSellRule) => {
    const list = result[blockId] ?? []
    list.push(rule)
    result[blockId] = list
  }

  // 1. Local limit-mode badges verified against real open Bybit SELL orders
  for (const [blockId, rules] of Object.entries(pairAutoSellRules.value)) {
    for (const rule of rules ?? []) {
      if (!rule.enabled || rule.mode !== 'limit') continue
      const hasMatchingOrder = activeSellPrices.some(
        price => Math.abs(price - rule.targetPrice) / Math.max(rule.targetPrice, 1e-8) <= 0.015
      )
      if (hasMatchingOrder) pushRule(blockId, rule)
    }
  }

  // 2. Active server-side 24/7 Auto & Trailing rules for this pair (multiple legs per block allowed)
  const pairUpper = activePair.value.toUpperCase()
  for (const srv of serverTriggers.value) {
    if (srv.status !== 'active' || srv.pair.toUpperCase() !== pairUpper) continue
    pushRule(srv.blockId, {
      id: srv.id,
      blockId: srv.blockId,
      mode: srv.mode,
      profitPct: srv.profitPct,
      trailPct: srv.trailPct,
      qty: srv.qty,
      targetPrice: srv.targetPrice,
      armed: srv.armed,
      highWater: srv.highWater,
      trailStopPrice: srv.trailStopPrice,
      status: srv.status,
      lastError: srv.lastError,
      enabled: true,
      createdAt: srv.createdAt,
    })
  }

  return result
})

const selectedWindowDays = computed(() => {
  const parsed = Number.parseInt(cupDayFilter.value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30
})

const activePairTrades = computed(() => {
  return loadedPair.value === activePair.value ? trades.value : []
})

// Runs full 180d trade matching ONLY when trades, matching method, or attributions change (never on live price ticks!)
const matchedHistory = computed(() => {
  return matchTradeHistory({
    trades: activePairTrades.value,
    method: matchingMethod.value,
    sellAttributions: pairSellAttributions.value,
  })
})

const baseMatchedBlocks = computed(() => {
  return buildPriceLadderBlocks({
    trades: activePairTrades.value,
    currentPrice: 0,
    mergedGroups: pairMergedGroups.value,
    prematchedOpenLots: matchedHistory.value.openLots,
  })
})

// Lightweight O(K) PnL overlay on live WS price ticks
const allMatchedBlocks = computed(() => {
  return applyLivePriceToBlocks(baseMatchedBlocks.value, livePrice.value)
})

const ladderBlocks = computed(() => {
  if (selectedWindowDays.value >= 180) return allMatchedBlocks.value
  const cutoffMs = Date.now() - selectedWindowDays.value * MS_PER_DAY
  return allMatchedBlocks.value.filter(block => block.timestamp >= cutoffMs)
})

const hiddenOlderBlocksCount = computed(() => {
  return Math.max(0, allMatchedBlocks.value.length - ladderBlocks.value.length)
})

// Price-independent: recomputes only when open lots, active orders, or trigger rules change
const blockOrderCoverage = computed(() => {
  return computeBlockOrderCoverage({
    blocks: baseMatchedBlocks.value,
    orders: ordersStore.activeOrders,
    autoSellRules: effectiveAutoSellRules.value,
  })
})

const orderLinkEstimates = computed(() => {
  return computeOrderLinkEstimates({
    blocks: baseMatchedBlocks.value,
    orders: ordersStore.activeOrders,
    coverage: blockOrderCoverage.value,
  })
})

// Price-independent historical stats (closed deals, equity curve, daily bars, volumes, BE)
const historicalTradingStats = computed(() => {
  return buildTradingStats({
    trades: activePairTrades.value,
    blocks: baseMatchedBlocks.value,
    currentPrice: 0,
    matchingMethod: matchingMethod.value,
    windowDays: selectedWindowDays.value,
    walletBaseBalance: baseBalance.value,
    prematched: matchedHistory.value,
  })
})

// Lightweight O(K) live PnL & BE distance overlay preserving chart array identities
const tradingStats = computed(() => {
  return applyLivePriceToStats(historicalTradingStats.value, allMatchedBlocks.value, livePrice.value)
})

const formatPrice = (value: number) => formatAdaptivePrice(value, market.activePairRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, market.activePairRules?.qtyStep)

const dismissNotification = (id: string) => {
  const timer = notificationTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    notificationTimers.delete(id)
  }
  notifications.value = notifications.value.filter(item => item.id !== id)
}

const showToast = (tone: 'success' | 'error', message: string) => {
  const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  notifications.value = [{ id, tone, message }, ...notifications.value].slice(0, 3)
  const timer = setTimeout(() => dismissNotification(id), 4000)
  notificationTimers.set(id, timer)
}

const openQuickBuyAt = (price: number) => {
  quickBuyPrice.value = price > 0 ? price : livePrice.value
  showQuickBuy.value = true
}

const closeQuickBuy = () => {
  showQuickBuy.value = false
  gridPreviewLevels.value = []
  simulatedBePrice.value = 0
}

const fetchServerTriggers = async () => {
  if (!auth.isAuthenticated || !auth.token) return
  try {
    const list = await useApiFetch<ServerAutoTriggerRule[]>('/api/triggers', {
      headers: { Authorization: `Bearer ${auth.token}` },
    })
    serverOnline.value = true
    serverTriggers.value = list

    let hasNewFinished = false
    for (const rule of list) {
      if (rule.status === 'active') continue
      const key = `${rule.id}:${rule.triggeredAt ?? rule.updatedAt}`
      if (seenFinishedTriggerIds.has(key)) continue
      seenFinishedTriggerIds.add(key)
      hasNewFinished = true

      if (rule.status === 'triggered') {
        if (rule.sourceOrderIds.length > 1) {
          ladderStore.recordBlockSellAttribution(rule.pair, rule.sourceOrderIds, rule.qty)
        }
        const msg = `${rule.mode === 'trailing' ? 'Трейлинг' : 'Автопродажа'} ${rule.pair}: ${rule.qty} @ ${rule.triggeredPrice ?? rule.targetPrice}`
        showToast('success', msg)
        notifyTradeEvent('Bybit: автопродажа сработала', msg, 'success')
      } else if (rule.status === 'failed') {
        const msg = `Ошибка триггера ${rule.pair}: ${rule.lastError || 'отклонён биржей'}`
        showToast('error', msg)
        notifyTradeEvent('Bybit: ошибка триггера', msg, 'error')
      }
    }

    if (hasNewFinished) {
      void useApiFetch('/api/triggers?clearFinished=true', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${auth.token}` },
      }).catch(() => undefined)
      schedulePostExecutionRefresh()
    }
  } catch (error) {
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
    } else {
      serverOnline.value = false
    }
  }
}

const fetchBalances = async (pair: string) => {
  const coin = market.availablePairRules[pair]?.baseCoin ?? pair.split('/')[0] ?? ''
  const [coinBal, quoteBal] = await Promise.all([
    coin ? provider.getBalance(coin).catch(() => null) : Promise.resolve(null),
    provider.getBalance('USDT', 'available').catch(() => null),
  ])
  return { coinBal, quoteBal }
}

const hydratePairFromCache = async (pair: string): Promise<boolean> => {
  const syncHit = getCachedPairTradesSync(pair)
  if (syncHit) {
    if (pair !== activePair.value) return false
    trades.value = syncHit
    loadedPair.value = pair
    hasLoadedData.value = true
    return true
  }
  const diskHit = await loadCachedPairTrades(pair)
  if (!diskHit || pair !== activePair.value) return false
  // Only apply cached snapshot if a live network refresh for this pair hasn't already populated it
  if (loadedPair.value !== pair) {
    trades.value = diskHit
    loadedPair.value = pair
    hasLoadedData.value = true
  }
  return true
}

const refreshData = async ({ blocking = !hasLoadedData.value, force = false } = {}) => {
  if (!auth.isAuthenticated) return
  const pair = activePair.value
  const requestId = ++refreshRequestId
  const orderSeq = ++ordersRefreshSeq
  if (blocking) loading.value = true

  try {
    const [rawTrades, activeOrders, balances] = await Promise.all([
      provider.getTradeHistory(pair, CUP_HISTORY_FILTER, force),
      provider.getOrders(pair),
      fetchBalances(pair),
      fetchServerTriggers(),
    ])

    void saveCachedPairTrades(pair, rawTrades)

    if (requestId !== refreshRequestId || pair !== activePair.value) return

    trades.value = rawTrades
    loadedPair.value = pair
    if (orderSeq === ordersRefreshSeq) {
      ordersStore.setOrders(activeOrders)
      baseBalance.value = balances.coinBal
      usdtBalance.value = balances.quoteBal
    }
    hasLoadedData.value = true
  } catch (error) {
    if (requestId !== refreshRequestId) return
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
      return
    }
    console.error('Failed to load trading data:', error)
    showToast('error', getStatusMessage(error, 'Не удалось загрузить историю сделок'))
  } finally {
    if (blocking && requestId === refreshRequestId) loading.value = false
  }
}

const loadPortfolioStats = async (force = false) => {
  if (!auth.isAuthenticated) return
  const key = `${cupDayFilter.value}:${matchingMethod.value}:${market.pinnedPairs.join(',')}`
  if (!force && portfolioLoadedKey.value === key && portfolioRows.value.length > 0) return

  portfolioLoading.value = true
  try {
    const rowsByPair = new Map<string, PortfolioPairRow>()
    const pairs = [...market.pinnedPairs]
    const BATCH_SIZE = 2
    const symbolsQuery = pairs.map(p => p.replace('/', '')).join(',')
    const liveTickers = symbolsQuery
      ? await useApiFetch<Record<string, { price: number; change24h: number }>>(
          `/api/bybit/tickers?symbols=${encodeURIComponent(symbolsQuery)}`
        ).catch(() => ({} as Record<string, { price: number; change24h: number }>))
      : {}

    const computePairRow = async (pair: string): Promise<PortfolioPairRow> => {
      let pairTrades: TradeData[]
      if (pair === activePair.value && loadedPair.value === pair && !force) {
        pairTrades = trades.value
      } else {
        pairTrades = await provider.getTradeHistory(pair, CUP_HISTORY_FILTER, force)
        void saveCachedPairTrades(pair, pairTrades)
      }
      const latestTradePrice = [...pairTrades].sort((a, b) => b.timestamp - a.timestamp)[0]?.price ?? 0
      const tickerPrice = liveTickers[pair.replace('/', '').toUpperCase()]?.price ?? 0
      const refPrice = pair === activePair.value && livePrice.value > 0
        ? livePrice.value
        : tickerPrice > 0
          ? tickerPrice
          : latestTradePrice
      const pairAttributions = ladderStore.getSellAttributions(pair)
      const pairMatched = matchTradeHistory({
        trades: pairTrades,
        method: matchingMethod.value,
        sellAttributions: pairAttributions,
      })
      const pairBlocks = buildPriceLadderBlocks({
        trades: pairTrades,
        currentPrice: refPrice,
        mergedGroups: ladderStore.getMergedGroups(pair),
        prematchedOpenLots: pairMatched.openLots,
      })
      const st = buildTradingStats({
        trades: pairTrades,
        blocks: pairBlocks,
        currentPrice: refPrice,
        matchingMethod: matchingMethod.value,
        windowDays: selectedWindowDays.value,
        prematched: pairMatched,
      })
      return {
        pair,
        totalPnl: st.totalPnl,
        realizedPnl: st.realizedPnl,
        unrealizedPnl: st.unrealizedPnl,
        openCost: st.openCost,
        openBlockCount: st.openBlockCount,
        winratePct: st.winratePct,
        closedSellCount: st.closedSellCount,
      }
    }

    for (let i = 0; i < pairs.length; i += BATCH_SIZE) {
      const batch = pairs.slice(i, i + BATCH_SIZE)
      const batchRows = await Promise.all(batch.map(computePairRow))
      for (const row of batchRows) rowsByPair.set(row.pair, row)
      portfolioRows.value = pairs.map(p => rowsByPair.get(p)).filter((r): r is PortfolioPairRow => Boolean(r))
    }

    portfolioLoadedKey.value = key
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось собрать статистику портфеля'))
  } finally {
    portfolioLoading.value = false
  }
}

let ordersRefreshSeq = 0
let ordersRefreshTimer: ReturnType<typeof setTimeout> | undefined

const refreshOrdersAndBalances = async () => {
  if (!auth.isAuthenticated) return
  const pair = activePair.value
  const seq = ++ordersRefreshSeq
  try {
    const [activeOrders, balances] = await Promise.all([
      provider.getOrders(pair),
      fetchBalances(pair),
      fetchServerTriggers(),
    ])
    if (seq !== ordersRefreshSeq || pair !== activePair.value) return
    ordersStore.setOrders(activeOrders)
    baseBalance.value = balances.coinBal
    usdtBalance.value = balances.quoteBal
  } catch (error) {
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
    }
  }
}

const scheduleOrdersRefresh = (delayMs = 350) => {
  if (!auth.isAuthenticated) return
  // Bump seq immediately so any earlier in-flight snapshot cannot overwrite fresh optimistic orders
  ordersRefreshSeq += 1
  if (ordersRefreshTimer) clearTimeout(ordersRefreshTimer)
  ordersRefreshTimer = setTimeout(() => {
    ordersRefreshTimer = undefined
    void refreshOrdersAndBalances()
  }, delayMs)
}

const schedulePostExecutionRefresh = () => {
  if (!auth.isAuthenticated) return
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)
  postExecutionRefreshTimer = setTimeout(() => {
    postExecutionRefreshTimer = undefined
    refreshData({ blocking: false, force: true })
  }, POST_EXECUTION_REFRESH_DELAY_MS)
}

const handleMarketSell = async ({ block, qty }: { block: LadderBuyBlock; qty: number }) => {
  const pair = activePair.value
  if (qty <= 0 || livePrice.value <= 0) return

  busyBlockId.value = block.id
  busyBlockAction.value = 'market'

  try {
    const ok = await provider.createOrder(
      pair,
      OrderSide.SELL,
      qty,
      livePrice.value,
      undefined,
      undefined,
      'Market',
      encodeBlockOrderLinkId(block.sourceOrderIds)
    )

    if (!ok) {
      showToast('error', provider.lastError || 'Bybit отклонил рыночную продажу')
      return
    }

    if (block.sourceOrderIds.length > 1) {
      ladderStore.recordBlockSellAttribution(pair, block.sourceOrderIds, qty)
    }
    if (qty >= block.qty * 0.995) {
      ladderStore.removeAutoSellRule(pair, block.id)
      void deleteServerTriggerSilent(pair, block.id).catch(() => undefined)
    }

    showToast('success', `Продано по рынку: ${formatQty(qty)} ${baseCoin.value}`)
    schedulePostExecutionRefresh()
  } finally {
    busyBlockId.value = ''
    busyBlockAction.value = ''
  }
}

const handleApplyAutoSell = async ({
  block,
  mode,
  profitPct,
  trailPct,
  qty,
  targetPrice,
}: {
  block: LadderBuyBlock
  mode: AutoSellMode
  profitPct: number
  trailPct?: number
  qty: number
  targetPrice: number
}) => {
  const pair = activePair.value
  if (qty <= 0 || targetPrice <= 0) return

  busyBlockId.value = block.id
  busyBlockAction.value = 'auto'

  try {
    if (mode === 'limit') {
      const linkId = encodeBlockOrderLinkId(block.sourceOrderIds)
      const ok = await provider.createOrder(
        pair,
        OrderSide.SELL,
        qty,
        targetPrice,
        undefined,
        undefined,
        'Limit',
        linkId
      )

      if (!ok) {
        showToast('error', provider.lastError || 'Не удалось выставить лимитку Sell на Bybit')
        return
      }

      if (provider.lastCreatedOrderId) {
        ordersStore.upsertOrder({
          id: provider.lastCreatedOrderId,
          type: OrderSide.SELL,
          price: targetPrice,
          qty,
          estProfit: 0,
          status: 'New',
          orderLinkId: linkId,
        })
      }

      ladderStore.setAutoSellRule(pair, {
        blockId: block.id,
        mode: 'limit',
        entryPrice: block.entryPrice,
        profitPct,
        qty,
        enabled: true,
      })

      showToast('success', `Лимитка Sell @ ${formatPrice(targetPrice)} (+${profitPct}%) выставлена`)
      scheduleOrdersRefresh()
      return
    }

    // Server-side 24/7 Auto or Trailing trigger
    await useApiFetch('/api/triggers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: {
        pair,
        blockId: block.id,
        sourceOrderIds: block.sourceOrderIds,
        mode,
        entryPrice: block.entryPrice,
        qty,
        profitPct,
        trailPct: mode === 'trailing' ? (trailPct ?? 1.5) : 0,
      },
    })

    await fetchServerTriggers()
    showToast(
      'success',
      mode === 'trailing'
        ? `Серверный трейлинг @ ${formatPrice(targetPrice)} (−${trailPct ?? 1.5}%) включён`
        : `Серверный авто-триггер @ ${formatPrice(targetPrice)} (+${profitPct}%) включён`
    )
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось сохранить серверный триггер'))
  } finally {
    busyBlockId.value = ''
    busyBlockAction.value = ''
  }
}

const handleEditAutoRule = async ({
  ruleId,
  blockId,
  newTargetPrice,
}: {
  ruleId?: string
  blockId: string
  newTargetPrice: number
}) => {
  const pair = activePair.value
  const pairUpper = pair.toUpperCase()
  const existing = serverTriggers.value.find(
    srv => srv.status === 'active'
      && srv.pair.toUpperCase() === pairUpper
      && (ruleId ? srv.id === ruleId : srv.blockId === blockId)
  )
  if (!existing || existing.entryPrice <= 0) return

  if (newTargetPrice <= existing.entryPrice) {
    showToast('error', 'Цель триггера должна быть выше цены входа блока')
    return
  }

  const nextProfitPct = Number((((newTargetPrice - existing.entryPrice) / existing.entryPrice) * 100).toFixed(2))
  if (existing.mode === 'auto' && livePrice.value > 0 && newTargetPrice <= livePrice.value) {
    showToast('error', 'Цель автопродажи ниже текущей цены')
    return
  }

  try {
    await useApiFetch('/api/triggers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: {
        id: existing.id,
        pair,
        blockId: existing.blockId,
        sourceOrderIds: existing.sourceOrderIds,
        mode: existing.mode,
        entryPrice: existing.entryPrice,
        qty: existing.qty,
        profitPct: Math.max(0.1, nextProfitPct),
        trailPct: existing.mode === 'trailing' ? (existing.trailPct || 1.5) : 0,
      },
    })
    await fetchServerTriggers()
    showToast('success', `Триггер перенесён на ${formatPrice(newTargetPrice)} (+${Math.max(0.1, nextProfitPct)}%)`)
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось обновить цель триггера'))
  }
}

const handleBatchTakeProfit = async ({ blocks, profitPct }: { blocks: LadderBuyBlock[]; profitPct: number }) => {
  const pair = activePair.value
  if (blocks.length === 0 || profitPct <= 0) return

  batchBusy.value = true
  let placed = 0
  let skipped = 0
  let lastErr = ''

  try {
    for (const block of blocks) {
      const freeQty = blockOrderCoverage.value[block.id]?.freeQty ?? block.qty
      if (freeQty <= 1e-8) {
        skipped += 1
        continue
      }
      const targetPrice = calculateAutoSellTargetPrice(block.entryPrice, profitPct)
      const linkId = encodeBlockOrderLinkId(block.sourceOrderIds)
      const ok = await provider.createOrder(
        pair,
        OrderSide.SELL,
        freeQty,
        targetPrice,
        undefined,
        undefined,
        'Limit',
        linkId
      )
      if (ok) {
        placed += 1
        if (provider.lastCreatedOrderId) {
          ordersStore.upsertOrder({
            id: provider.lastCreatedOrderId,
            type: OrderSide.SELL,
            price: targetPrice,
            qty: freeQty,
            estProfit: 0,
            status: 'New',
            orderLinkId: linkId,
          })
        }
        ladderStore.setAutoSellRule(pair, {
          blockId: block.id,
          mode: 'limit',
          entryPrice: block.entryPrice,
          profitPct,
          qty: freeQty,
          enabled: true,
        })
      } else {
        lastErr = provider.lastError || 'ошибка Bybit'
      }
    }

    if (placed > 0) {
      showToast('success', `Выставлено ${placed} лимиток Sell (+${profitPct}%)${skipped > 0 ? `, пропущено ${skipped}` : ''}`)
      scheduleOrdersRefresh()
    } else if (skipped === blocks.length) {
      showToast('error', 'Весь объём выбранных блоков уже выставлен в ордерах')
    } else {
      showToast('error', `Не удалось выставить тейки: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleBatchCancel = async (blocks: LadderBuyBlock[]) => {
  const pair = activePair.value
  if (blocks.length === 0) return

  const pairUpper = pair.toUpperCase()
  const blockIds = new Set(blocks.map(b => b.id))
  const orderIdsToCancel = new Set<string>()
  for (const block of blocks) {
    for (const orderId of blockOrderCoverage.value[block.id]?.linkedOrderIds ?? []) {
      orderIdsToCancel.add(orderId)
    }
  }

  const triggersToCancel = serverTriggers.value.filter(
    srv => srv.status === 'active' && srv.pair.toUpperCase() === pairUpper && blockIds.has(srv.blockId)
  )

  if (orderIdsToCancel.size === 0 && triggersToCancel.length === 0) {
    showToast('error', 'У выбранных блоков нет открытых ордеров и триггеров')
    return
  }

  batchBusy.value = true
  let cancelledOrders = 0
  let cancelledTriggers = 0
  let lastErr = ''

  try {
    for (const orderId of orderIdsToCancel) {
      const ok = await provider.cancelOrder(pair, orderId)
      if (ok) {
        cancelledOrders += 1
        ordersStore.removeOrder(orderId)
      } else {
        lastErr = provider.lastError || 'ошибка Bybit'
      }
    }

    for (const srv of triggersToCancel) {
      try {
        await useApiFetch(`/api/triggers?id=${encodeURIComponent(srv.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${auth.token}` },
        })
        cancelledTriggers += 1
      } catch (err) {
        lastErr = getStatusMessage(err, 'ошибка отмены триггера')
      }
    }

    if (cancelledOrders > 0 || cancelledTriggers > 0) {
      for (const blockId of blockIds) {
        ladderStore.removeAutoSellRule(pair, blockId)
      }
      await fetchServerTriggers()
      scheduleOrdersRefresh()
    }

    const parts: string[] = []
    if (cancelledOrders > 0) parts.push(`ордеров: ${cancelledOrders}`)
    if (cancelledTriggers > 0) parts.push(`триггеров: ${cancelledTriggers}`)

    if (parts.length > 0) {
      showToast('success', `Снято (${parts.join(', ')})`)
    } else {
      showToast('error', `Не удалось снять ордера: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleBatchMarketSell = async (blocks: LadderBuyBlock[]) => {
  const pair = activePair.value
  const sellPrice = livePrice.value
  if (blocks.length === 0 || sellPrice <= 0) return

  batchBusy.value = true
  let sold = 0
  let skipped = 0
  let lastErr = ''

  try {
    for (const block of blocks) {
      const lockedInLimit = blockOrderCoverage.value[block.id]?.limitOrderQty ?? 0
      const freeQty = Math.max(0, block.qty - lockedInLimit)
      if (freeQty <= 1e-8) {
        skipped += 1
        continue
      }
      const ok = await provider.createOrder(
        pair,
        OrderSide.SELL,
        freeQty,
        sellPrice,
        undefined,
        undefined,
        'Market',
        encodeBlockOrderLinkId(block.sourceOrderIds)
      )
      if (ok) {
        sold += 1
        if (block.sourceOrderIds.length > 1) {
          ladderStore.recordBlockSellAttribution(pair, block.sourceOrderIds, freeQty)
        }
        if (freeQty >= block.qty * 0.995) {
          ladderStore.removeAutoSellRule(pair, block.id)
          void deleteServerTriggerSilent(pair, block.id).catch(() => undefined)
        }
      } else {
        lastErr = provider.lastError || 'ошибка Bybit'
      }
    }

    if (sold > 0) {
      showToast('success', `Продано по рынку: ${sold} бл.${skipped > 0 ? `, пропущено ${skipped}` : ''}`)
      schedulePostExecutionRefresh()
    } else if (skipped === blocks.length) {
      showToast('error', 'Свободного объёма для продажи нет (всё в лимитках)')
    } else {
      showToast('error', `Не удалось продать блоки: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleCancelAutoRule = async ({ blockId, ruleId }: { blockId: string; ruleId?: string }) => {
  const pair = activePair.value
  ladderStore.removeAutoSellRule(pair, blockId, ruleId)
  try {
    const query = ruleId
      ? `id=${encodeURIComponent(ruleId)}`
      : `pair=${encodeURIComponent(pair)}&blockId=${encodeURIComponent(blockId)}`
    await useApiFetch(`/api/triggers?${query}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    })
    await fetchServerTriggers()
    showToast('success', 'Серверный триггер отключён')
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось отключить триггер'))
  }
}

const deleteServerTriggerSilent = async (pair: string, blockId: string) => {
  if (!auth.token) return
  await useApiFetch(`/api/triggers?pair=${encodeURIComponent(pair)}&blockId=${encodeURIComponent(blockId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${auth.token}` },
  })
}

const handleMergeBlocks = async (sourceOrderIds: string[]) => {
  const pair = activePair.value
  const sourceSet = new Set(sourceOrderIds)
  const pairUpper = pair.toUpperCase()

  // Find any active server triggers belonging to blocks being absorbed into the merge
  const staleServerTriggers = serverTriggers.value.filter(
    srv => srv.status === 'active'
      && srv.pair.toUpperCase() === pairUpper
      && (sourceSet.has(srv.blockId) || srv.sourceOrderIds.some(id => sourceSet.has(id)))
  )

  const created = ladderStore.mergeBlocks(pair, sourceOrderIds)
  if (!created) return

  if (staleServerTriggers.length > 0) {
    await Promise.all(
      staleServerTriggers.map(srv =>
        useApiFetch(`/api/triggers?id=${encodeURIComponent(srv.id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${auth.token}` },
        }).catch(() => undefined)
      )
    )
    await fetchServerTriggers()
    showToast('success', `Блоки объединены (${created.sourceOrderIds.length}), старые триггеры сняты`)
  } else {
    showToast('success', `Блоки объединены (${created.sourceOrderIds.length}) по средней цене`)
  }
}

const handleUnmergeBlock = async (blockId: string) => {
  const pair = activePair.value
  if (!ladderStore.unmergeBlock(pair, blockId)) return

  const hasActiveServerTrigger = serverTriggers.value.some(
    srv => srv.status === 'active' && srv.pair.toUpperCase() === pair.toUpperCase() && srv.blockId === blockId
  )
  if (hasActiveServerTrigger) {
    await deleteServerTriggerSilent(pair, blockId).catch(() => undefined)
    await fetchServerTriggers()
    showToast('success', 'Блок разъединён, его триггер снят')
  } else {
    showToast('success', 'Блок разъединён')
  }
}

const handlePlaceBuyOrder = async ({ price, qty }: { price: number; qty: number }) => {
  const pair = activePair.value
  if (price <= 0 || qty <= 0) return

  submittingBuy.value = true
  try {
    const ok = await provider.createOrder(pair, OrderSide.BUY, qty, price, undefined, undefined, 'Limit')
    if (!ok) {
      showToast('error', provider.lastError || 'Не удалось выставить Buy-ордер на Bybit')
      return
    }

    if (provider.lastCreatedOrderId) {
      ordersStore.upsertOrder({
        id: provider.lastCreatedOrderId,
        type: OrderSide.BUY,
        price,
        qty,
        estProfit: 0,
        status: 'New',
      })
    }

    closeQuickBuy()
    showToast('success', `Buy Limit @ ${formatPrice(price)} (${formatQty(qty)} ${baseCoin.value}) выставлен`)
    scheduleOrdersRefresh()
  } finally {
    submittingBuy.value = false
  }
}

const handlePlaceGridBuyOrders = async (levels: GridBuyLevel[]) => {
  const pair = activePair.value
  if (levels.length === 0) return

  submittingBuy.value = true
  let placed = 0
  let lastErr = ''

  try {
    for (const level of levels) {
      const ok = await provider.createOrder(pair, OrderSide.BUY, level.qty, level.price, undefined, undefined, 'Limit')
      if (ok) {
        placed += 1
        if (provider.lastCreatedOrderId) {
          ordersStore.upsertOrder({
            id: provider.lastCreatedOrderId,
            type: OrderSide.BUY,
            price: level.price,
            qty: level.qty,
            estProfit: 0,
            status: 'New',
          })
        }
      } else {
        lastErr = provider.lastError || 'ошибка Bybit'
      }
    }

    closeQuickBuy()
    if (placed === levels.length) {
      showToast('success', `Сетка из ${placed} Buy-ордеров выставлена на Bybit`)
    } else if (placed > 0) {
      showToast('error', `Выставлено ${placed}/${levels.length} ордеров (${lastErr})`)
    } else {
      showToast('error', `Сетка не выставлена: ${lastErr}`)
    }
    if (placed > 0) {
      scheduleOrdersRefresh()
    }
  } finally {
    submittingBuy.value = false
  }
}

const handleEditOrder = async ({
  orderId,
  newPrice,
  side,
}: {
  orderId: string
  newPrice: number
  qty: number
  side: OrderSide
}) => {
  // Omit qty on price-only drag amend so partially filled orders keep their Bybit total qty intact
  const ok = await provider.editOrder(activePair.value, orderId, newPrice, undefined, side)
  if (!ok) {
    showToast('error', provider.lastError || 'Не удалось перенести ордер на Bybit')
    return
  }

  const existing = ordersStore.activeOrders.find(o => o.id === orderId)
  if (existing) {
    ordersStore.upsertOrder({ ...existing, price: newPrice })
  }
  showToast('success', `${side === OrderSide.BUY ? 'Buy' : 'Sell'} ордер перенесён на ${formatPrice(newPrice)}`)
  scheduleOrdersRefresh()
}

const handleCancelOrder = async (orderId: string) => {
  const cancelledOrder = ordersStore.activeOrders.find(order => order.id === orderId)
  cancellingOrderId.value = orderId
  try {
    const ok = await provider.cancelOrder(activePair.value, orderId)
    if (!ok) {
      showToast('error', provider.lastError || 'Не удалось отменить ордер')
      return
    }
    ordersStore.removeOrder(orderId)

    if (cancelledOrder?.type === OrderSide.SELL) {
      const rules = ladderStore.getAutoSellRules(activePair.value)
      for (const [blockId, ruleList] of Object.entries(rules)) {
        for (const rule of ruleList ?? []) {
          if (rule.mode === 'limit' && Math.abs(rule.targetPrice - cancelledOrder.price) / Math.max(rule.targetPrice, 1e-8) <= 0.015) {
            ladderStore.removeAutoSellRule(activePair.value, blockId, rule.id)
          }
        }
      }
    }

    showToast('success', 'Ордер отменён')
    scheduleOrdersRefresh()
  } finally {
    cancellingOrderId.value = ''
  }
}

watch(orderUpdates, (updates) => {
  if (!updates || updates.length === 0) return
  let hasExecution = false
  let hasOrderStateChange = false
  for (const update of updates) {
    if (update.orderStatus === 'Filled') {
      const sideLabel = update.side === 'Buy' ? 'Покупка исполнена' : 'Продажа исполнена'
      const text = `${update.symbol}: ${update.qty} @ ${update.avgPrice || update.price}`
      showToast('success', `${sideLabel} · ${text}`)
      notifyTradeEvent(`Bybit: ${sideLabel}`, text, 'success')
    }
    if (update.orderStatus === 'Filled' || update.orderStatus === 'PartiallyFilled') {
      hasExecution = true
    } else if (['Cancelled', 'Rejected', 'Deactivated'].includes(update.orderStatus)) {
      hasOrderStateChange = true
    }
  }
  if (hasExecution) {
    schedulePostExecutionRefresh()
  } else if (hasOrderStateChange) {
    scheduleOrdersRefresh()
  }
}, { flush: 'sync' })

watch(balanceUpdates, (updates) => {
  if (!updates || updates.length === 0) return
  for (const update of updates) {
    if (update.coin === baseCoin.value) baseBalance.value = update.walletBalance
    if (update.coin === 'USDT') usdtBalance.value = update.availableBalance
  }
}, { flush: 'sync' })

watch(() => market.activePair, async (nextPair) => {
  closeQuickBuy()
  // Clear previous pair's orders & base balance immediately so stale prices never contaminate the new pair's viewport scale
  ordersRefreshSeq += 1
  ordersStore.setOrders([])
  baseBalance.value = null
  const hadCache = await hydratePairFromCache(nextPair)
  if (nextPair !== activePair.value) return
  void refreshData({ blocking: !hadCache })
})

const startTriggerPolling = () => {
  if (triggerPollTimer) clearInterval(triggerPollTimer)
  triggerPollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    void fetchServerTriggers()
  }, 5_000)
}

const handleVisibilityChange = () => {
  if (typeof document !== 'undefined' && !document.hidden && auth.isAuthenticated) {
    void fetchServerTriggers()
  }
}

watch(
  () => auth.isAuthenticated,
  async (isAuthed) => {
    if (isAuthed) {
      const hadCache = await hydratePairFromCache(activePair.value)
      void refreshData({ blocking: !hadCache })
      startTriggerPolling()
    } else if (triggerPollTimer) {
      clearInterval(triggerPollTimer)
      triggerPollTimer = undefined
    }
  }
)

const SWIPE_BLOCKED_SELECTOR = 'input, textarea, select, .buy-block-grip, .buy-block-drawer, .quick-buy-bar, .ladder-order-chip, .ladder-auto-badge, .ladder-axis-zoom-zone'
const SWIPE_WHEEL_THRESHOLD_PX = 55
const SWIPE_TOUCH_THRESHOLD_PX = 55
const SWIPE_COOLDOWN_MS = 500

let swipeAccumX = 0
let swipeResetTimer: ReturnType<typeof setTimeout> | undefined
let lastSwipeSwitchAt = 0
let touchStartState: { x: number; y: number; at: number } | null = null

const switchPinnedPair = (direction: 1 | -1) => {
  const pinned = market.pinnedPairs
  if (pinned.length < 2) return
  const currentIdx = pinned.indexOf(activePair.value)
  const nextIdx = currentIdx === -1
    ? (direction > 0 ? 0 : pinned.length - 1)
    : (currentIdx + direction + pinned.length) % pinned.length
  const nextPair = pinned[nextIdx]
  if (nextPair && nextPair !== activePair.value) {
    activePair.value = nextPair
  }
}

const isSwipeBlockedTarget = (target: EventTarget | null): boolean => {
  return target instanceof Element && Boolean(target.closest(SWIPE_BLOCKED_SELECTOR))
}

const onStageWheel = (event: WheelEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey || market.pinnedPairs.length < 2) return
  if (isSwipeBlockedTarget(event.target)) return

  const pixelDeltaX = event.deltaMode === 1
    ? event.deltaX * 24
    : event.deltaMode === 2
      ? event.deltaX * 320
      : event.deltaX
  const pixelDeltaY = event.deltaMode === 1
    ? event.deltaY * 18
    : event.deltaMode === 2
      ? event.deltaY * 320
      : event.deltaY

  const absX = Math.abs(pixelDeltaX)
  const absY = Math.abs(pixelDeltaY)
  if (absX <= absY * 1.5 || absX < 4) return

  event.preventDefault()

  const now = performance.now()
  if (now - lastSwipeSwitchAt < SWIPE_COOLDOWN_MS) {
    swipeAccumX = 0
    return
  }

  swipeAccumX += pixelDeltaX
  if (swipeResetTimer) clearTimeout(swipeResetTimer)
  swipeResetTimer = setTimeout(() => {
    swipeAccumX = 0
    swipeResetTimer = undefined
  }, 160)

  if (Math.abs(swipeAccumX) >= SWIPE_WHEEL_THRESHOLD_PX) {
    const dir: 1 | -1 = swipeAccumX > 0 ? 1 : -1
    swipeAccumX = 0
    lastSwipeSwitchAt = now
    switchPinnedPair(dir)
  }
}

const onStageTouchStart = (event: TouchEvent) => {
  if (event.touches.length !== 1 || market.pinnedPairs.length < 2) {
    touchStartState = null
    return
  }
  if (isSwipeBlockedTarget(event.target)) {
    touchStartState = null
    return
  }
  const touch = event.touches[0]
  if (!touch) return
  touchStartState = { x: touch.clientX, y: touch.clientY, at: performance.now() }
}

const onStageTouchEnd = (event: TouchEvent) => {
  if (!touchStartState) return
  const start = touchStartState
  touchStartState = null
  const touch = event.changedTouches[0]
  if (!touch) return

  const dx = touch.clientX - start.x
  const dy = touch.clientY - start.y
  const elapsed = performance.now() - start.at
  if (elapsed > 600) return
  if (Math.abs(dx) >= SWIPE_TOUCH_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
    switchPinnedPair(dx < 0 ? 1 : -1)
  }
}

const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    if (showQuickBuy.value) {
      closeQuickBuy()
      return
    }
    ladderCanvasRef.value?.handleEscape()
    return
  }

  if (event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
    return
  }

  if (activeView.value !== 'ladder') return

  if (event.code === 'KeyB') {
    event.preventDefault()
    openQuickBuyAt(livePrice.value)
  } else if (event.code === 'KeyC' || event.code === 'Digit0') {
    event.preventDefault()
    ladderCanvasRef.value?.resetViewport()
  } else if (event.code === 'Equal' || event.code === 'NumpadAdd') {
    event.preventDefault()
    ladderCanvasRef.value?.zoomIn()
  } else if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
    event.preventDefault()
    ladderCanvasRef.value?.zoomOut()
  }
}

onMounted(async () => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('keydown', handleKeyDown)
  await provider.init()
  market.fetchAvailablePairs()
  if (auth.isAuthenticated) {
    const hadCache = await hydratePairFromCache(activePair.value)
    void refreshData({ blocking: !hadCache })
    startTriggerPolling()
  }
})

onUnmounted(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('keydown', handleKeyDown)
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)
  if (ordersRefreshTimer) clearTimeout(ordersRefreshTimer)
  if (swipeResetTimer) clearTimeout(swipeResetTimer)
  if (triggerPollTimer) clearInterval(triggerPollTimer)
  for (const timer of notificationTimers.values()) clearTimeout(timer)
  notificationTimers.clear()
  provider.destroy()
})
</script>

<style scoped>
.terminal-page {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.terminal-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  z-index: 40;
}

.topbar-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.conn-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
  transition: background-color 200ms ease, box-shadow 200ms ease;
}

.conn-status-dot.is-online {
  background: var(--color-brand-green);
  box-shadow: 0 0 6px rgba(32, 178, 108, 0.7);
}

.conn-status-dot.is-reconnecting {
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.7);
}

.conn-status-dot.is-offline {
  background: var(--color-brand-red);
  box-shadow: 0 0 6px rgba(246, 70, 93, 0.75);
}

.live-header-price {
  min-width: 64px;
  text-align: right;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.terminal-controls-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.day-filters {
  display: flex;
  align-items: center;
  border-radius: 6px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-surface);
  overflow: hidden;
}

.day-btn {
  height: 22px;
  padding: 0 7px;
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
  transition: all 120ms ease;
}

.day-btn:hover {
  color: var(--color-text-primary);
}

.day-btn.is-active {
  background: var(--color-bg-base);
  color: var(--color-text-primary);
}

.mini-summary {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
  white-space: nowrap;
}

.mini-summary .sep {
  opacity: 0.4;
}

.older-blocks-pill {
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  background: rgba(59, 130, 246, 0.14);
  color: #93c5fd;
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
}

.older-blocks-pill:hover {
  background: rgba(59, 130, 246, 0.25);
}

.summary-pnl {
  min-width: 52px;
  text-align: right;
  font-weight: 700;
}

.terminal-stage {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
}

.toast-stack {
  position: absolute;
  top: 8px;
  right: 8px;
  left: 8px;
  z-index: 80;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  pointer-events: none;
}

.toast-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  max-width: 100%;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 10px;
  font-weight: 600;
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55);
  pointer-events: auto;
}

.toast-msg {
  min-width: 0;
  line-height: 1.3;
}

.toast-card.is-success {
  border: 1px solid rgba(32, 178, 108, 0.48);
  background: rgba(14, 29, 22, 0.94);
  color: #6ee7b7;
}

.toast-card.is-error {
  border: 1px solid rgba(246, 70, 93, 0.52);
  background: rgba(34, 15, 20, 0.94);
  color: #fda4af;
}

.toast-close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  opacity: 0.75;
  cursor: pointer;
}

.toast-close:hover {
  opacity: 1;
}

.quick-buy-overlay {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 65;
}

.toast-pop-enter-active,
.toast-pop-leave-active {
  transition: opacity 180ms ease, transform 180ms ease;
}

.toast-pop-enter-from,
.toast-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.sheet-pop-enter-active,
.sheet-pop-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.sheet-pop-enter-from,
.sheet-pop-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
