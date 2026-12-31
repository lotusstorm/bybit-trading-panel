<template>
  <div class="ui-density-stack terminal-page">
    <!-- Unified Mode Switch: Price Ladder (Стакан) | Trading Statistics (Статистика) | Bot Settings (⚙) -->
    <div class="bg-bg-surface border border-border-subtle rounded-[10px] overflow-hidden shrink-0">
      <div class="ui-mode-switch" role="group" aria-label="Режим терминала">
        <button
          type="button"
          :aria-pressed="activeView === 'ladder'"
          class="ui-mode-button inline-flex items-center justify-center rounded-[8px] px-2 text-[9px] font-bold uppercase transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-blue focus-visible:outline-offset-1"
          :class="activeView === 'ladder' ? 'bg-brand-green text-white hover:bg-brand-green/90' : 'bg-transparent text-text-dim hover:text-text-primary hover:bg-white/5'"
          @click="setTerminalView('ladder')">
          Стакан
        </button>
        <button
          type="button"
          :aria-pressed="activeView === 'stats'"
          class="ui-mode-button inline-flex items-center justify-center rounded-[8px] px-2 text-[9px] font-bold uppercase transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-blue focus-visible:outline-offset-1"
          :class="activeView === 'stats' ? 'bg-brand-blue text-white hover:bg-brand-blue/90' : 'bg-transparent text-text-dim hover:text-text-primary hover:bg-white/5'"
          @click="setTerminalView('stats')">
          Статистика
        </button>
        <button
          type="button"
          :aria-pressed="activeView === 'settings'"
          :aria-label="nightBotEnabled ? 'Настройки бота (ночной режим активен)' : 'Настройки конфигурации бота'"
          :title="nightBotEnabled ? 'Настройки бота · Ночной режим активен' : 'Настройки конфигурации бота'"
          class="ui-mode-gear relative inline-flex items-center justify-center rounded-[8px] transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-blue focus-visible:outline-offset-1"
          :class="activeView === 'settings' ? 'is-active' : nightBotEnabled ? 'is-night-on' : ''"
          @click="toggleBotSettingsView">
          <LucideSettings class="w-3.5 h-3.5" aria-hidden="true" />
          <span v-if="nightBotEnabled" class="gear-night-dot" aria-hidden="true" />
        </button>
      </div>
    </div>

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
          <button
            type="button"
            :aria-label="soundEnabled ? 'Отключить звук уведомлений' : 'Включить звук уведомлений'"
            :aria-pressed="soundEnabled"
            :title="soundEnabled ? 'Отключить звук уведомлений' : 'Включить звук уведомлений'"
            class="ui-icon-control inline-flex items-center justify-center rounded-[8px] bg-bg-surface text-text-primary border border-border-subtle hover:border-text-dim hover:bg-bg-surface-hover transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-blue focus-visible:outline-offset-1"
            @click="toggleSound">
            <LucideVolume2 v-if="soundEnabled" class="text-brand-green" />
            <LucideVolumeX v-else class="text-text-dim" />
          </button>
          <button
            type="button"
            aria-label="Обновить историю, ордера и триггеры"
            title="Обновить историю, ордера и триггеры"
            class="ui-icon-control inline-flex items-center justify-center rounded-[8px] bg-bg-surface text-text-primary border border-border-subtle hover:border-text-dim hover:bg-bg-surface-hover transition-all duration-200 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-blue focus-visible:outline-offset-1 disabled:opacity-50 disabled:cursor-not-allowed"
            :disabled="loading"
            @click="refreshData({ blocking: true, force: true })">
            <LucideRefreshCw :class="{ 'animate-spin': loading }" />
          </button>
        </div>
      </div>

      <TabsPinned
        :pinned="market.pinnedPairs"
        :active-pair="activePair"
        @update:active-pair="activePair = $event"
        @unpin="market.unpinPair" />
    </header>

    <!-- Shared Day Range Filters (7d / 30d / 60d / 90d / 180d) + Fixed-Height Summary -->
    <div v-if="activeView !== 'settings'" class="terminal-controls-row">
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
      @touchcancel.passive="onStageTouchCancel">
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
        :buy-triggers="activeBuyTriggers"
        :instrument-rules="market.activePairRules"
        :volatility="pairVolatility"
        :data-ready="pairDataReady"
        :loading="loading"
        :busy-block-id="busyBlockId"
        :busy-block-action="busyBlockAction"
        :batch-busy="batchBusy"
        :cancelling-order-id="cancellingOrderId"
        :editing-order-id="editingOrderId"
        :executing-market-order-id="executingMarketOrderId"
        :updating-trail="updatingTriggerTrail"
        @open-buy="openQuickBuyAt"
        @merge="handleMergeBlocks"
        @unmerge="handleUnmergeBlock"
        @market-sell="handleMarketSell"
        @apply-auto-sell="handleApplyAutoSell"
        @rebalance-block="handleRebalanceBlock"
        @edit-auto-rule="handleEditAutoRule"
        @update-auto-rule-trail="handleUpdateTriggerTrailPct"
        @arm-auto-rule="handleArmAutoRule"
        @cancel-auto-rule="handleCancelAutoRule"
        @cancel-order="handleCancelOrder"
        @edit-order="handleEditOrder"
        @execute-order-market="handleExecuteLimitOrderAtMarket"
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

      <BotSettingsPanel
        v-if="activeView === 'settings'"
        :state="nightBotState"
        :pinned-pairs="market.pinnedPairs"
        :configured="nightBotConfigured"
        :sync-version="nightBotSyncVersion"
        :loading="nightBotLoading"
        :saving="nightBotSaving"
        :toggling="nightBotToggling"
        @toggle-night="handleToggleNightMode"
        @save-config="handleSaveNightBotConfig"
        @reset-defaults="handleResetNightBotDefaults"
        @clear-events="handleClearNightBotEvents" />

      <!-- Floating Notifications Overlay (ZERO layout shift) -->
      <TransitionGroup name="toast-pop" tag="div" class="toast-stack" aria-live="polite">
        <div v-if="conflictingPairs" key="conflict" class="toast-card is-error">
          <span class="toast-msg">{{ conflictingPairs }} · Правила пересекаются. Снимите дублирующее правило</span>
        </div>
        <div v-if="pendingPairs" key="pending" class="toast-card is-error">
          <span class="toast-msg">{{ pendingPairs }} · Идёт сверка с биржей. Не повторяйте заявку</span>
        </div>
        <div
          v-for="item in notifications"
          :key="item.id"
          class="toast-card"
          :class="item.tone === 'error' ? 'is-error' : 'is-success'">
          <span class="toast-msg">{{ item.message }}</span>
          <button type="button" class="toast-close" aria-label="Закрыть уведомление" @click="dismissNotification(item.id)">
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
            :volatility="pairVolatility"
            :busy="submittingBuy"
            @close="closeQuickBuy"
            @submit="handlePlaceBuyOrder"
            @submit-grid="handlePlaceGridBuyOrders"
            @submit-trailing-buy="handleCreateTrailingBuy"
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
import BotSettingsPanel from '~/components/Cup/BotSettingsPanel.vue'
import PriceLadderCanvas from '~/components/Cup/PriceLadderCanvas.vue'
import QuickBuyBar from '~/components/Cup/QuickBuyBar.vue'
import TradingStatsPanel, { type PortfolioPairRow } from '~/components/Cup/TradingStatsPanel.vue'
import { usePairSwipe } from '~/composables/usePairSwipe'
import { useServerTriggers } from '~/composables/useServerTriggers'
import { useTradeAlerts } from '~/composables/useTradeAlerts'
import { useTradingProvider } from '~/services/api'
import { useExchangeStream } from '~/services/realtime'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { usePriceLadderStore } from '~/stores/priceLadder'
import type { OrderData, SellBlockContext, SpotVolatilitySnapshot, TradeData } from '~/types'
import {
  ATR_TRAIL_PRESETS,
  blocksSale,
  calculateTargetPrice,
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  resolveAtrPreset,
  sharesSellSources,
  type AtrTrailPreset,
  type AutoCoverConfig,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import type { NightBotConfig, NightBotState } from '~/utils/nightBotModel'
import {
  CUP_DAY_FILTERS,
  CUP_HISTORY_FILTER,
  MS_PER_DAY,
  normalizeLegacySymbol,
  OrderSide,
  POST_EXECUTION_REFRESH_DELAY_MS,
  type CupDayFilter,
} from '~/utils/constants'
import { getStatusMessage, isHttpStatusCode } from '~/utils/httpErrors'
import { floorQtyToStep, formatAdaptivePrice, formatAdaptiveQty, formatSignedCurrency, trimFixed } from '~/utils/numberFormat'
import {
  applyLivePriceToBlocks,
  buildPriceLadderBlocks,
  computeBlockOrderCoverage,
  computeOrderLinkEstimates,
  getUnsyncedExpectedExecutions,
  planEmergencySellCancellations,
  validateLimitToMarketConversion,
  type AutoSellMode,
  type ExpectedExecutionSync,
  type GridBuyLevel,
  type LadderAutoSellRule,
  type LadderBuyBlock,
  type RebalanceOperation,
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
const exchangeName = provider.exchangeName
const { publicStatus, privateStatus, balanceUpdates, orderUpdates, ensureConnected } = useExchangeStream()
const { soundEnabled, toggleSound, notifyTradeEvent } = useTradeAlerts()

const ladderCanvasRef = ref<InstanceType<typeof PriceLadderCanvas> | null>(null)
const {
  serverTriggers,
  serverOnline,
  trackManualSale,
  shouldNotifyFill,
  fetchServerTriggers,
  saveServerTriggerRule,
  updateServerTriggerTrailPct,
  updateServerTriggerQty,
  armServerTriggerNow,
  deleteServerTriggerIds,
  deleteServerTriggerById,
  deleteServerTriggersForBlock,
  startTriggerPolling,
  stopTriggerPolling,
} = useServerTriggers({
  exchangeName,
  onToast: (tone, message) => showToast(tone, message),
  onTradeAlert: notifyTradeEvent,
  onTriggerExecuted: (executed) => {
    const activeSym = toSymbolKey(activePair.value)
    let affectsActivePair = false
    for (const item of executed) {
      markPairExecutionPending(item.pair, { orderId: item.orderId, side: item.side, minQty: item.qty })
      if (toSymbolKey(item.pair) === activeSym) affectsActivePair = true
    }
    if (affectsActivePair) schedulePostExecutionRefresh()
  },
})

const connectionStatusClass = computed(() => {
  if (!serverOnline.value) return 'is-offline'
  if (publicStatus.value === 'OPEN') return 'is-online'
  return 'is-reconnecting'
})

const connectionStatusTooltip = computed(() => {
  const wsText = publicStatus.value === 'OPEN' ? 'подключён' : 'переподключение...'
  const srvText = serverOnline.value ? 'онлайн (24/7 триггеры активны)' : 'недоступен'
  return `${exchangeName} WS: ${wsText} · Локальный сервер: ${srvText}`
})

// Per-window navigation state (persisted for reloads/new windows, never hijacking other open windows)
const activeView = useLocalStorage<'ladder' | 'stats' | 'settings'>('trading_terminal_view', 'ladder', {
  listenToStorageChanges: false,
})
const lastNonSettingsView = ref<'ladder' | 'stats'>(activeView.value === 'stats' ? 'stats' : 'ladder')
const setTerminalView = (view: 'ladder' | 'stats') => {
  lastNonSettingsView.value = view
  activeView.value = view
}
const toggleBotSettingsView = () => {
  if (activeView.value === 'settings') {
    activeView.value = lastNonSettingsView.value
    return
  }
  lastNonSettingsView.value = activeView.value === 'stats' ? 'stats' : 'ladder'
  activeView.value = 'settings'
  void fetchNightBotState()
}

const nightBotState = ref<NightBotState | null>(null)
const nightBotConfigured = ref(true)
const nightBotSyncVersion = ref(0)
const nightBotLoading = ref(false)
const nightBotSaving = ref(false)
const nightBotToggling = ref(false)
const nightBotEnabled = computed(() => Boolean(nightBotState.value?.enabled))
let nightBotRequestSeq = 0
let nightBotPollTimer: ReturnType<typeof setInterval> | undefined

const stopNightBotPolling = () => {
  if (nightBotPollTimer) {
    clearInterval(nightBotPollTimer)
    nightBotPollTimer = undefined
  }
}

const fetchNightBotState = async () => {
  if (!auth.isAuthenticated || !auth.token) return
  const token = auth.token
  const seq = ++nightBotRequestSeq
  if (!nightBotState.value) nightBotLoading.value = true
  try {
    const res = await useApiFetch<{ state: NightBotState; configured: boolean }>('/api/bot/config', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (seq !== nightBotRequestSeq || token !== auth.token) return
    nightBotState.value = res.state
    nightBotConfigured.value = res.configured
  } catch (error) {
    if (seq !== nightBotRequestSeq || token !== auth.token) return
    if (isHttpStatusCode(error, 401)) auth.logout()
  } finally {
    if (seq === nightBotRequestSeq) nightBotLoading.value = false
  }
}

const syncNightBotPolling = () => {
  const shouldPoll = auth.isAuthenticated && (activeView.value === 'settings' || nightBotEnabled.value)
  if (!shouldPoll) {
    stopNightBotPolling()
    return
  }
  if (!nightBotPollTimer) {
    nightBotPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void fetchNightBotState()
    }, 15_000)
  }
}

const patchNightBot = async (body: Record<string, unknown>, mode: 'toggle' | 'save' = 'save') => {
  if (!auth.isAuthenticated || !auth.token || nightBotSaving.value || nightBotToggling.value) return null
  const token = auth.token
  if (mode === 'toggle') nightBotToggling.value = true
  else nightBotSaving.value = true
  try {
    const res = await useApiFetch<{ success: boolean; state: NightBotState; configured: boolean }>('/api/bot/config', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body,
    })
    if (token !== auth.token) return null
    nightBotRequestSeq += 1
    nightBotState.value = res.state
    nightBotConfigured.value = res.configured
    if ('config' in body || body.resetDefaults === true) {
      nightBotSyncVersion.value += 1
    }
    return res.state
  } catch (error) {
    if (token === auth.token && isHttpStatusCode(error, 401)) auth.logout()
    showToast('error', getStatusMessage(error, 'Не удалось обновить настройки бота'))
    return null
  } finally {
    if (mode === 'toggle') nightBotToggling.value = false
    else nightBotSaving.value = false
  }
}

const handleToggleNightMode = async ({ enabled, config }: { enabled: boolean; config?: NightBotConfig }) => {
  const next = await patchNightBot({ enabled, ...(config ? { config } : {}) }, 'toggle')
  if (!next) return
  if (next.enabled) {
    const dur = next.config.durationHours > 0 ? `${next.config.durationHours}ч` : 'без лимита'
    showToast('success', `Ночной режим включён (${dur})`)
  } else {
    showToast('success', 'Ночной режим остановлен')
  }
}

const handleSaveNightBotConfig = async (config: NightBotConfig) => {
  const next = await patchNightBot({ config }, 'save')
  if (next) showToast('success', 'Конфигурация бота сохранена')
}

const handleResetNightBotDefaults = async () => {
  const next = await patchNightBot({ resetDefaults: true, pinnedPairs: market.pinnedPairs }, 'save')
  if (next) showToast('success', 'Настройки бота сброшены по умолчанию')
}

const handleClearNightBotEvents = async () => {
  const next = await patchNightBot({ clearEvents: true }, 'save')
  if (next) showToast('success', 'Журнал бота очищен')
}

watch([activeView, nightBotEnabled, () => auth.isAuthenticated], syncNightBotPolling, { immediate: true })
const cupDayFilter = useLocalStorage<CupDayFilter>('cup_day_filter', '30d', {
  listenToStorageChanges: false,
})
const matchingMethod = useLocalStorage<TradeMatchingMethod>('trading_matching_method', 'grid')

const loading = ref(false)
const hasLoadedData = ref(false)
const loadedPair = ref('')
const pairDataReadyFor = ref('')
const trades = ref<TradeData[]>([])
const baseBalance = ref<number | null>(null)
const usdtBalance = ref<number | null>(null)
const pairVolatility = ref<SpotVolatilitySnapshot | null>(null)
let volatilityRequestSeq = 0
let lastVolatilityFetchPair = ''
let lastVolatilityFetchAt = 0
const VOLATILITY_CLIENT_DEDUP_MS = 30_000
const VOLATILITY_CLIENT_STALE_MS = 2 * 60_000

const showQuickBuy = ref(false)
const quickBuyPrice = ref(0)
const gridPreviewLevels = ref<GridBuyLevel[]>([])
const simulatedBePrice = ref(0)
const submittingBuy = ref(false)
const busyBlockId = ref('')
const busyBlockAction = ref<'' | 'market' | 'auto'>('')
const batchBusy = ref(false)
const cancellingOrderId = ref('')
const updatingTriggerTrail = ref(false)
const notifications = ref<TerminalNotification[]>([])

const portfolioRows = ref<PortfolioPairRow[]>([])
const portfolioLoading = ref(false)
const portfolioLoadedKey = ref('')

const notificationTimers = new Map<string, ReturnType<typeof setTimeout>>()
let postExecutionRefreshTimer: ReturnType<typeof setTimeout> | undefined
let refreshRequestId = 0

const EXECUTION_SYNC_RETRY_DELAYS_MS = [1_500, 2_500, 4_000, 6_000] as const
const MAX_PENDING_EXECUTION_PAIRS = 20
const MAX_EXPECTED_EXECUTIONS_PER_PAIR = 50
const PENDING_EXECUTION_TTL_MS = 5 * 60_000

interface PendingPairExecutionSync {
  expected: Map<string, ExpectedExecutionSync>
  retryIndex: number
  updatedAt: number
}

const pendingExecutionSyncBySymbol = new Map<string, PendingPairExecutionSync>()
const toSymbolKey = (pairOrSymbol: string) => normalizeLegacySymbol(pairOrSymbol, provider.exchangeId)

const clearPostExecutionRefreshTimer = () => {
  if (postExecutionRefreshTimer) {
    clearTimeout(postExecutionRefreshTimer)
    postExecutionRefreshTimer = undefined
  }
}

const markPairExecutionPending = (
  pairOrSymbol: string,
  fill?: { orderId?: string; side?: OrderSide; minQty?: number }
) => {
  const sym = toSymbolKey(pairOrSymbol)
  if (!sym) return
  portfolioLoadedKey.value = ''
  const now = Date.now()
  for (const [key, item] of pendingExecutionSyncBySymbol.entries()) {
    if (now - item.updatedAt > PENDING_EXECUTION_TTL_MS) pendingExecutionSyncBySymbol.delete(key)
  }
  const entry: PendingPairExecutionSync = pendingExecutionSyncBySymbol.get(sym) ?? {
    expected: new Map(),
    retryIndex: 0,
    updatedAt: now,
  }
  if (fill?.orderId) {
    const prev = entry.expected.get(fill.orderId)
    const mergedMinQty = Math.max(prev?.minQty ?? 0, fill.minQty ?? 0)
    entry.expected.delete(fill.orderId)
    entry.expected.set(fill.orderId, {
      orderId: fill.orderId,
      side: fill.side ?? prev?.side,
      minQty: mergedMinQty > 0 ? mergedMinQty : undefined,
    })
    while (entry.expected.size > MAX_EXPECTED_EXECUTIONS_PER_PAIR) {
      const oldest = entry.expected.keys().next().value
      if (oldest === undefined) break
      entry.expected.delete(oldest)
    }
  }
  entry.retryIndex = 0
  entry.updatedAt = now
  pendingExecutionSyncBySymbol.delete(sym)
  pendingExecutionSyncBySymbol.set(sym, entry)
  while (pendingExecutionSyncBySymbol.size > MAX_PENDING_EXECUTION_PAIRS) {
    const oldest = pendingExecutionSyncBySymbol.keys().next().value
    if (oldest === undefined) break
    pendingExecutionSyncBySymbol.delete(oldest)
  }
}

const reconcilePendingExecutions = (
  pair: string,
  rawTrades: TradeData[],
  canScheduleRetry: boolean,
  refreshStartedAt: number
) => {
  const sym = toSymbolKey(pair)
  const entry = pendingExecutionSyncBySymbol.get(sym)
  if (!entry) return

  if (entry.expected.size > 0) {
    const unsynced = getUnsyncedExpectedExecutions(rawTrades, [...entry.expected.values()])
    if (unsynced.length === 0) {
      pendingExecutionSyncBySymbol.delete(sym)
      if (canScheduleRetry) clearPostExecutionRefreshTimer()
      return
    }
    entry.expected = new Map(unsynced.map(item => [item.orderId, item]))
  } else if (refreshStartedAt >= entry.updatedAt) {
    pendingExecutionSyncBySymbol.delete(sym)
    if (canScheduleRetry) clearPostExecutionRefreshTimer()
    return
  }

  if (!canScheduleRetry) return
  // Keep the initial 800ms timer without burning a retry slot if this refresh started before a newer fill
  if (refreshStartedAt < entry.updatedAt) {
    if (!postExecutionRefreshTimer) schedulePostExecutionRefresh()
    return
  }
  entry.updatedAt = Date.now()
  if (entry.retryIndex < EXECUTION_SYNC_RETRY_DELAYS_MS.length) {
    schedulePostExecutionRefresh(EXECUTION_SYNC_RETRY_DELAYS_MS[entry.retryIndex++]!)
  } else {
    pendingExecutionSyncBySymbol.delete(sym)
  }
}

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val),
})

const {
  onStageWheel,
  onStageTouchStart,
  onStageTouchEnd,
  onStageTouchCancel,
} = usePairSwipe({
  getPinnedPairs: () => market.pinnedPairs,
  getActivePair: () => activePair.value,
  setActivePair: (pair) => {
    if (activeView.value === 'settings') return
    activePair.value = pair
  },
})

const baseCoin = computed(() => market.activePairRules?.baseCoin ?? activePair.value.split('/')[0] ?? '')
const quoteCoin = computed(() => market.activePairRules?.quoteCoin ?? activePair.value.split('/')[1] ?? 'USDT')

const getLatestTradePrice = (list: TradeData[]): number => {
  let latestTs = -Infinity
  let latestPrice = 0
  for (const trade of list) {
    if (trade.timestamp >= latestTs) {
      latestTs = trade.timestamp
      latestPrice = trade.price
    }
  }
  return latestPrice
}

const pairDataReady = computed(() => pairDataReadyFor.value === activePair.value)

const livePrice = computed(() => {
  if (market.currentTickerPair === activePair.value && market.currentTicker.price > 0) {
    return market.currentTicker.price
  }
  if (loadedPair.value !== activePair.value) return 0
  return getLatestTradePrice(trades.value)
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

const conflictingPairs = computed(() => {
  const active = serverTriggers.value.filter(rule => !isBuyTriggerRule(rule) && rule.status === 'active')
  return [...new Set(active.filter(rule => active.some(other => other.pair === rule.pair
    && other.blockId !== rule.blockId && sharesSellSources(other, rule))).map(rule => rule.pair))].join(', ')
})

const pendingPairs = computed(() => [...new Set(serverTriggers.value
  .filter(rule => rule.status === 'pending').map(rule => rule.pair))].join(', '))

const groupsForPair = (pair: string) => {
  const groups = new Map(ladderStore.getMergedGroups(pair).map(group => [group.id, group]))
  for (const rule of serverTriggers.value) {
    if (rule.pair !== pair || !rule.blockId.startsWith('merge-') || isBuyTriggerRule(rule)
      || (rule.status !== 'active' && rule.status !== 'pending')) continue
    const existing = groups.get(rule.blockId)
    groups.set(rule.blockId, {
      id: rule.blockId, createdAt: rule.createdAt,
      sourceOrderIds: [...new Set([...(existing?.sourceOrderIds ?? []), ...rule.sourceOrderIds])],
    })
  }
  // A rule from another window takes precedence over an older local grouping.
  const active = serverTriggers.value.filter(rule => rule.pair === pair && !isBuyTriggerRule(rule)
    && (rule.status === 'active' || rule.status === 'pending'))
  return [...groups.values()].filter(group => active.some(rule => rule.blockId === group.id)
    || !active.some(rule => sharesSellSources(rule, { blockId: group.id, sourceOrderIds: group.sourceOrderIds })))
}
const pairMergedGroups = computed(() => groupsForPair(activePair.value))

// Active 24/7 Server Auto & Trailing sell triggers for this pair (multiple legs per block allowed)
const effectiveAutoSellRules = computed<Record<string, LadderAutoSellRule[]>>(() => {
  const result: Record<string, LadderAutoSellRule[]> = {}
  const pairUpper = activePair.value.toUpperCase()
  for (const srv of serverTriggers.value) {
    if (srv.status !== 'active' || srv.pair.toUpperCase() !== pairUpper || isBuyTriggerRule(srv)) continue
    const list = result[srv.blockId] ?? []
    list.push({
      id: srv.id,
      blockId: srv.blockId,
      mode: srv.mode === 'trailing' ? 'trailing' : 'auto',
      profitPct: srv.profitPct,
      trailPct: srv.trailPct,
      trailStrategy: srv.trailStrategy,
      atrPreset: srv.atrPreset,
      atrPct: srv.atrPct,
      breachStartedAt: srv.breachStartedAt,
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
    result[srv.blockId] = list
  }
  return result
})

const activeBuyTriggers = computed(() => {
  const pairUpper = activePair.value.toUpperCase()
  return serverTriggers.value.filter(
    srv => srv.status === 'active' && srv.pair.toUpperCase() === pairUpper && isBuyTriggerRule(srv)
  )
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
  })
})

const baseMatchedBlocks = computed(() => {
  return buildPriceLadderBlocks({
    trades: activePairTrades.value,
    currentPrice: 0,
    mergedGroups: pairMergedGroups.value,
    prematchedOpenLots: matchedHistory.value.openLots,
    qtyStep: market.activePairRules?.qtyStep,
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
  if (Date.now() - lastVolatilityFetchAt >= VOLATILITY_CLIENT_STALE_MS) {
    void fetchPairVolatility(activePair.value, { force: true })
  }
}

const closeQuickBuy = () => {
  showQuickBuy.value = false
  gridPreviewLevels.value = []
  simulatedBePrice.value = 0
}

const fetchBalances = async (pair: string) => {
  const coin = market.availablePairRules[pair]?.baseCoin ?? pair.split('/')[0] ?? ''
  const [coinBal, quoteBal] = await Promise.all([
    coin ? provider.getBalance(coin).catch(() => null) : Promise.resolve(null),
    provider.getBalance('USDT', 'available').catch(() => null),
  ])
  return { coinBal, quoteBal }
}

const fetchPairVolatility = async (pair: string, options?: { force?: boolean }) => {
  if (!pair) return
  const now = Date.now()
  if (
    !options?.force
    && lastVolatilityFetchPair === pair
    && now - lastVolatilityFetchAt < VOLATILITY_CLIENT_DEDUP_MS
  ) {
    return
  }
  lastVolatilityFetchPair = pair
  lastVolatilityFetchAt = now
  const seq = ++volatilityRequestSeq
  const snapshot = await provider.getVolatility(pair).catch(() => null)
  if (seq !== volatilityRequestSeq || pair !== activePair.value) return
  if (snapshot) {
    pairVolatility.value = snapshot
  } else if (lastVolatilityFetchPair === pair) {
    lastVolatilityFetchAt = 0
  }
}

const hydratePairFromCache = async (pair: string): Promise<boolean> => {
  const scope = auth.storageId
  if (!scope) return false
  const syncHit = getCachedPairTradesSync(pair, scope)
  if (syncHit) {
    if (pair !== activePair.value) return false
    trades.value = syncHit
    loadedPair.value = pair
    hasLoadedData.value = true
    return true
  }
  const diskHit = await loadCachedPairTrades(pair, scope)
  if (!diskHit || scope !== auth.storageId || pair !== activePair.value) return false
  // Only apply cached snapshot if a live network refresh for this pair hasn't already populated it
  if (loadedPair.value !== pair) {
    trades.value = diskHit
    loadedPair.value = pair
    hasLoadedData.value = true
  }
  return true
}

const POST_SELL_LOCK_MAX_MS = 4_000
const recentlySoldBlockAt = new Map<string, number>()
const editingOrderId = ref('')
const executingMarketOrderId = ref('')
let unmounted = false

const isAnyBlockMutationBusy = () => {
  return Boolean(
    busyBlockId.value || batchBusy.value || cancellingOrderId.value
    || editingOrderId.value || executingMarketOrderId.value || submittingBuy.value || updatingTriggerTrail.value
  )
}

const markBlockRecentlySold = (pair: string, blockId: string) => {
  const now = Date.now()
  for (const [key, ts] of recentlySoldBlockAt.entries()) {
    if (now - ts > POST_SELL_LOCK_MAX_MS) recentlySoldBlockAt.delete(key)
  }
  recentlySoldBlockAt.set(`${pair.toUpperCase()}:${blockId}`, now)
}

const isBlockRecentlySold = (pair: string, blockId: string) => {
  const key = `${pair.toUpperCase()}:${blockId}`
  const ts = recentlySoldBlockAt.get(key)
  if (!ts) return false
  if (Date.now() - ts > POST_SELL_LOCK_MAX_MS) {
    recentlySoldBlockAt.delete(key)
    return false
  }
  return true
}

const clearRecentlySoldBlocksForPair = (pair: string, startedAt: number) => {
  const prefix = `${pair.toUpperCase()}:`
  for (const [key, ts] of recentlySoldBlockAt.entries()) {
    if (key.startsWith(prefix) && ts <= startedAt) {
      recentlySoldBlockAt.delete(key)
    }
  }
}

const refreshData = async ({ blocking = !hasLoadedData.value, force = true } = {}) => {
  if (!auth.isAuthenticated) return
  const pair = activePair.value
  const scope = auth.storageId
  const refreshStartedAt = Date.now()
  const requestId = ++refreshRequestId
  const orderSeq = ++ordersRefreshSeq
  if (blocking) loading.value = true
  void fetchPairVolatility(pair, { force: blocking && force })

  try {
    const [rawTrades, activeOrders, balances] = await Promise.all([
      provider.getTradeHistory(pair, CUP_HISTORY_FILTER, force),
      provider.getOrders(pair),
      fetchBalances(pair),
      fetchServerTriggers(),
    ])

    if (requestId !== refreshRequestId || scope !== auth.storageId || pair !== activePair.value) return
    void saveCachedPairTrades(pair, rawTrades, scope)

    trades.value = rawTrades
    loadedPair.value = pair
    clearRecentlySoldBlocksForPair(pair, refreshStartedAt)
    if (orderSeq === ordersRefreshSeq) {
      ordersStore.setOrders(activeOrders)
      baseBalance.value = balances.coinBal
      usdtBalance.value = balances.quoteBal
    }
    hasLoadedData.value = true
    pairDataReadyFor.value = pair
    reconcilePendingExecutions(pair, rawTrades, true, refreshStartedAt)
  } catch (error) {
    if (requestId !== refreshRequestId) return
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
      return
    }
    console.error('Failed to load trading data:', error)
    showToast('error', getStatusMessage(error, 'Не удалось загрузить историю сделок'))
  } finally {
    if (requestId === refreshRequestId) {
      loading.value = false
      if (pair === activePair.value && auth.isAuthenticated) {
        pairDataReadyFor.value = pair
      }
    }
  }
}

let portfolioRequestSeq = 0

const loadPortfolioStats = async (force = false) => {
  if (!auth.isAuthenticated) return
  const key = `${cupDayFilter.value}:${matchingMethod.value}:${market.pinnedPairs.join(',')}`
  if (!force && portfolioLoadedKey.value === key && portfolioRows.value.length > 0) return

  const scope = auth.storageId
  const seq = ++portfolioRequestSeq
  portfolioLoading.value = true
  try {
    if (Object.keys(market.availablePairRules).length === 0) {
      await market.fetchAvailablePairs()
      if (seq !== portfolioRequestSeq) return
    }
    const rowsByPair = new Map<string, PortfolioPairRow>()
    const pairs = [...market.pinnedPairs]
    const BATCH_SIZE = 2
    const liveTickers = pairs.length > 0
      ? await provider.getTickers(pairs).catch(() => ({} as Record<string, { price: number; change24h: number }>))
      : {}
    if (seq !== portfolioRequestSeq) return

    const computePairRow = async (pair: string): Promise<PortfolioPairRow> => {
      const hasPendingSync = pendingExecutionSyncBySymbol.has(toSymbolKey(pair))
      let pairTrades: TradeData[]
      if (pair === activePair.value && loadedPair.value === pair && !force && !hasPendingSync) {
        pairTrades = trades.value
      } else {
        const fetchStartedAt = Date.now()
        pairTrades = await provider.getTradeHistory(pair, CUP_HISTORY_FILTER, force || hasPendingSync)
        if (scope !== auth.storageId) throw new Error('Сеанс изменился')
        if (pair !== activePair.value) {
          void saveCachedPairTrades(pair, pairTrades, scope)
          if (hasPendingSync) reconcilePendingExecutions(pair, pairTrades, false, fetchStartedAt)
        }
      }
      const latestTradePrice = getLatestTradePrice(pairTrades)
      const tickerPrice = liveTickers[pair.replace('/', '').toUpperCase()]?.price ?? 0
      const refPrice = pair === activePair.value && livePrice.value > 0
        ? livePrice.value
        : tickerPrice > 0
          ? tickerPrice
          : latestTradePrice
      const pairMatched = matchTradeHistory({
        trades: pairTrades,
        method: matchingMethod.value,
      })
      const pairBlocks = buildPriceLadderBlocks({
        trades: pairTrades,
        currentPrice: refPrice,
        mergedGroups: groupsForPair(pair),
        prematchedOpenLots: pairMatched.openLots,
        qtyStep: market.availablePairRules[pair]?.qtyStep,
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
      if (seq !== portfolioRequestSeq) return
      for (const row of batchRows) rowsByPair.set(row.pair, row)
      portfolioRows.value = pairs.map(p => rowsByPair.get(p)).filter((r): r is PortfolioPairRow => Boolean(r))
    }

    if (seq === portfolioRequestSeq && !pairs.some(p => pendingExecutionSyncBySymbol.has(toSymbolKey(p)))) {
      portfolioLoadedKey.value = key
    }
  } catch (error) {
    if (seq === portfolioRequestSeq) {
      showToast('error', getStatusMessage(error, 'Не удалось собрать статистику портфеля'))
    }
  } finally {
    if (seq === portfolioRequestSeq) {
      portfolioLoading.value = false
    }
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

const schedulePostExecutionRefresh = (delayMs = POST_EXECUTION_REFRESH_DELAY_MS) => {
  if (!auth.isAuthenticated) return
  clearPostExecutionRefreshTimer()
  postExecutionRefreshTimer = setTimeout(() => {
    postExecutionRefreshTimer = undefined
    void refreshData({ blocking: false, force: true })
  }, delayMs)
}

const toSellBlock = (block: LadderBuyBlock, blockQty = block.qty): SellBlockContext => ({
  blockId: block.id,
  sourceOrderIds: block.sourceOrderIds,
  blockQty,
})

const syncOrdersAndTriggersForPair = async (pair: string, switchedMessage: string, blocks: LadderBuyBlock[] = []) => {
  const orderSeq = ++ordersRefreshSeq
  const token = auth.token
  const fetchStartedAt = Date.now()
  try {
    const [freshOrders, loaded, history] = await Promise.all([
      provider.getOrders(pair),
      fetchServerTriggers(),
      blocks.length ? provider.getTradeHistory(pair, CUP_HISTORY_FILTER, true) : null,
    ])
    if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) throw new Error(switchedMessage)
    if (!loaded || orderSeq !== ordersRefreshSeq || !Array.isArray(freshOrders) || (blocks.length && !Array.isArray(history))) {
      throw new Error('Не удалось сверить ордера, историю и триггеры. Повторите обновление')
    }
    ordersStore.setOrders(freshOrders)
    if (history) {
      trades.value = history
      loadedPair.value = pair
      void saveCachedPairTrades(pair, history, auth.storageId)
      reconcilePendingExecutions(pair, history, false, fetchStartedAt)
    }
    if (serverTriggers.value.some(rule => rule.pair === pair && rule.status === 'pending' && blocks.some(block =>
      blocksSale(rule, { blockId: block.id, sourceOrderIds: block.sourceOrderIds })))) {
      throw new Error('Дождитесь подтверждения предыдущей заявки на бирже')
    }
    if (blocks.length && blocks.some((block) => {
      const current = baseMatchedBlocks.value.find(item => item.id === block.id)
      const eps = Math.max(1e-12, Math.abs(block.qty) * 1e-11)
      return !current
        || Math.abs(current.qty - block.qty) > eps
        || current.sourceOrderIds.join() !== block.sourceOrderIds.join()
        || serverTriggers.value.some(rule => rule.pair === pair && !isBuyTriggerRule(rule) && rule.status === 'triggered'
          && sharesSellSources(rule, { blockId: block.id, sourceOrderIds: block.sourceOrderIds }))
    })) {
      throw new Error('Объём или состав блока изменились. Проверьте блок и подтвердите заново')
    }
    const latestCoverage = computeBlockOrderCoverage({
      blocks: baseMatchedBlocks.value, orders: freshOrders, autoSellRules: effectiveAutoSellRules.value,
    })
    return { liveOrders: freshOrders, latestCoverage }
  } catch (error) {
    if (isHttpStatusCode(error, 401) && token === auth.token) auth.logout()
    showToast('error', getStatusMessage(error, 'Не удалось сверить данные перед операцией'))
    return null
  }
}

const submitMarketSale = (pair: string, qty: number, price: number, sellBlock: SellBlockContext) => {
  const link = encodeBlockOrderLinkId(sellBlock.sourceOrderIds)
  if (!link) throw new Error('Не определена исходная покупка')
  return trackManualSale(link, () => provider.createOrder(pair, OrderSide.SELL, qty, price, 'Market', link, sellBlock))
}

const submitLimit = async (pair: string, side: OrderSide, qty: number, price: number, sellBlock?: SellBlockContext) => {
  const token = auth.token
  const closedIds = new Set<string>()
  const stopWatch = watch(orderUpdates, (list) => {
    for (const u of list) {
      if (u.isClosed) closedIds.add(u.orderId)
    }
  })
  const link = sellBlock ? encodeBlockOrderLinkId(sellBlock.sourceOrderIds) : undefined
  try {
    const ok = await provider.createOrder(pair, side, qty, price, 'Limit', link, sellBlock)
    if (!ok || token !== auth.token) return false
    const id = provider.lastCreatedOrderId
    if (pair !== activePair.value || !id || closedIds.has(id)) return true
    const existing = ordersStore.activeOrders.find(o => o.id === id)
    if (existing && sellBlock) {
      ordersStore.upsertOrder({ ...existing, sourceOrderIds: sellBlock.sourceOrderIds })
    } else if (!existing) {
      ordersStore.upsertOrder({
        id, type: side, status: 'New', orderLinkId: link, sourceOrderIds: sellBlock?.sourceOrderIds,
        price: provider.lastLimit?.price ?? price, qty: provider.lastLimit?.qty ?? qty,
      })
    }
    return true
  } finally {
    stopWatch()
  }
}

const handleMarketSell = async ({ block, qty }: { block: LadderBuyBlock; qty: number }) => {
  const pair = activePair.value
  const pairUpper = pair.toUpperCase()
  const sellBaseCoin = baseCoin.value
  const initialSellPrice = livePrice.value
  if (isAnyBlockMutationBusy() || qty <= 0 || initialSellPrice <= 0) return
  if (isBlockRecentlySold(pair, block.id)) {
    showToast('error', 'Сделка по блоку ещё обновляется — подожди секунду')
    return
  }

  const qtyStep = market.activePairRules?.qtyStep
  const cappedQty = Math.min(block.qty, qty)
  const executedQty = Math.min(block.qty, floorQtyToStep(cappedQty, qtyStep) || cappedQty)
  if (executedQty <= 0) return

  const token = auth.token
  busyBlockId.value = block.id
  busyBlockAction.value = 'market'

  let cancelledOrdersCount = 0

  try {
    // Refresh live exchange orders and server triggers so sibling-window legs are seen and filled/partially-filled legs abort safely
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — экстренная продажа отменена', [block])
    if (!synced) return
    const { liveOrders, latestCoverage } = synced
    const activeBlockTriggers = serverTriggers.value.filter(
      srv => srv.status === 'active'
        && srv.pair.toUpperCase() === pairUpper
        && srv.blockId === block.id
        && !isBuyTriggerRule(srv)
    )
    const activeOrdersById = new Map(liveOrders.map(o => [o.id, o]))
    const linkedOrders = (latestCoverage[block.id]?.linkedOrderIds ?? [])
      .map(id => activeOrdersById.get(id))
      .filter((order): order is OrderData => Boolean(order && order.type === OrderSide.SELL))

    const cancelPlan = planEmergencySellCancellations({
      blockQty: block.qty,
      entryPrice: block.entryPrice,
      sellQty: executedQty,
      qtyStep,
      linkedOrders: linkedOrders.map(o => ({
        id: o.id,
        qty: o.qty,
        allocatedQty: latestCoverage[block.id]?.linkedOrderAllocations?.[o.id],
        price: o.price,
      })),
      activeTriggers: activeBlockTriggers.map(srv => ({
        id: srv.id,
        qty: srv.qty,
        targetPrice: srv.targetPrice,
        armed: srv.armed,
      })),
    })

    // Keep stops active until the server reserves the block. It trims siblings only after a confirmed fill.
    for (const orderId of cancelPlan.orderIdsToCancel) {
      if (token !== auth.token || pair !== activePair.value) return
      const cancelled = await provider.cancelOrder(pair, orderId, activeOrdersById.get(orderId)?.qty)
      if (!cancelled) {
        void refreshData({ blocking: false, force: true })
        showToast('error', `Отмена не подтверждена: ${provider.lastError || exchangeName}. Снято лимиток: ${cancelledOrdersCount}`)
        return
      }
      cancelledOrdersCount += 1
      if (pair === activePair.value) {
        ordersStore.removeOrder(orderId)
      }
    }

    if (token !== auth.token || pair !== activePair.value) return
    const remainingOrders = liveOrders.filter(order => !cancelPlan.orderIdsToCancel.includes(order.id))
    const remainingLockedQty = computeBlockOrderCoverage({
      blocks: baseMatchedBlocks.value, orders: remainingOrders, autoSellRules: effectiveAutoSellRules.value,
    })[block.id]?.limitOrderQty ?? 0
    const sellBlock = toSellBlock(block, Math.max(0, block.qty - remainingLockedQty))
    const ok = await submitMarketSale(pair, executedQty, livePrice.value || initialSellPrice, sellBlock)
    if (token !== auth.token) return
    const fill = provider.lastFill
    if (!ok || !fill) {
      void refreshData({ blocking: false, force: true })
      const note = cancelledOrdersCount ? ` · снято лимиток: ${cancelledOrdersCount}` : ''
      showToast('error', (provider.lastError || 'Продажа не подтверждена') + note)
      return
    }

    markBlockRecentlySold(pair, block.id)
    markPairExecutionPending(pair, { orderId: provider.lastCreatedOrderId, side: OrderSide.SELL, minQty: fill.qty })
    if (pair === activePair.value) {
      ladderCanvasRef.value?.closeExpandedBlock()
    }
    const note = cancelledOrdersCount ? ` · снято лимиток: ${cancelledOrdersCount}` : ''
    showToast('success', `${fill.partial ? 'Частично продано' : 'Продано'}: ${formatQty(fill.qty)} ${sellBaseCoin} @ ${fill.avgPrice}${note}`)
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
  trailStrategy,
  atrPreset,
  qty,
  targetPrice,
}: {
  block: LadderBuyBlock
  mode: AutoSellMode
  profitPct: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  qty: number
  targetPrice: number
}) => {
  const pair = activePair.value
  const sellBaseCoin = baseCoin.value
  if (isAnyBlockMutationBusy() || qty <= 0 || targetPrice <= 0) return
  if (isBlockRecentlySold(pair, block.id)) {
    showToast('error', 'Сделка по блоку ещё обновляется — подожди секунду')
    return
  }

  const effectiveQty = floorQtyToStep(qty, market.activePairRules?.qtyStep) || qty

  busyBlockId.value = block.id
  busyBlockAction.value = 'auto'

  try {
    // Refresh live orders and server triggers first so sibling-window legs cannot cause over-allocation
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — выставление отменено', [block])
    if (!synced) return
    const freeQty = synced.latestCoverage[block.id]?.freeQty ?? block.qty
    const freeTolerance = Math.max(1e-8, Math.abs(freeQty) * 1e-9)
    if (effectiveQty > freeQty + freeTolerance) {
      showToast(
        'error',
        freeQty <= 1e-8
          ? 'Весь объём блока уже распределён — сними лишние ордера или триггеры'
          : `Объём превышает свободный остаток блока (${formatQty(freeQty)} ${sellBaseCoin})`
      )
      return
    }

    if (mode === 'limit') {
      const ok = await submitLimit(pair, OrderSide.SELL, effectiveQty, targetPrice, toSellBlock(block))
      if (!ok) {
        showToast('error', provider.lastError || 'Не удалось выставить лимитку Sell')
        return
      }

      showToast('success', `Лимитка Sell @ ${formatPrice(provider.lastLimit?.price ?? targetPrice)} (+${profitPct}%) выставлена`)
      scheduleOrdersRefresh()
      return
    }

    // Server-side 24/7 Auto or Trailing trigger
    const saved = await saveServerTriggerRule({
      pair,
      blockId: block.id,
      sourceOrderIds: block.sourceOrderIds,
      mode,
      entryPrice: block.entryPrice,
      qty: effectiveQty,
      blockQty: block.qty,
      targetPrice,
      profitPct,
      trailPct: mode === 'trailing' ? (trailPct ?? 1.5) : 0,
      trailStrategy: mode === 'trailing' ? trailStrategy : undefined,
      atrPreset: mode === 'trailing' && trailStrategy === 'atr' ? atrPreset : undefined,
    })

    await fetchServerTriggers()
    const savedPct = saved?.trailPct ?? trailPct ?? 1.5
    const trailTag = trailStrategy === 'atr'
      ? `ATR ${ATR_TRAIL_PRESETS[resolveAtrPreset(atrPreset)].shortLabel} −${trimFixed(savedPct, 1)}%`
      : `−${trimFixed(savedPct, 2)}%`
    showToast(
      'success',
      mode === 'trailing'
        ? `Серверный трейлинг @ ${formatPrice(saved.targetPrice)} (${trailTag}) включён`
        : `Серверный авто-триггер @ ${formatPrice(saved.targetPrice)} (+${profitPct}%) включён`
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
  if (isAnyBlockMutationBusy()) return
  const pair = activePair.value
  const pairUpper = pair.toUpperCase()
  const existing = serverTriggers.value.find(
    srv => srv.status === 'active'
      && srv.pair.toUpperCase() === pairUpper
      && (ruleId ? srv.id === ruleId : srv.blockId === blockId)
  )
  if (!existing) return

  if (isBuyTriggerRule(existing)) {
    const isQuote = isQuoteBuyTrigger(existing)
    if (newTargetPrice <= 0 || (!isQuote && existing.qty <= 0)) return
    if (livePrice.value > 0 && newTargetPrice >= livePrice.value) {
      showToast('error', 'Активация трейл-покупки должна быть ниже текущей цены')
      return
    }
    try {
      const saved = await saveServerTriggerRule({
        id: existing.id,
        pair,
        blockId: existing.blockId,
        sourceOrderIds: [],
        mode: 'trailing_buy',
        entryPrice: newTargetPrice,
        targetPrice: newTargetPrice,
        qty: isQuote ? 0 : existing.qty,
        quoteAmount: isQuote ? existing.quoteAmount : undefined,
        profitPct: 0,
        trailPct: existing.trailPct || 1.5,
        trailStrategy: existing.trailStrategy,
        atrPreset: existing.atrPreset,
        autoCover: existing.autoCover,
      })
      await fetchServerTriggers()
      showToast('success', `Активация трейл-покупки перенесена на ${formatPrice(saved.targetPrice)}`)
    } catch (error) {
      void fetchServerTriggers()
      showToast('error', getStatusMessage(error, 'Не удалось обновить трейл-покупку'))
    }
    return
  }

  if (existing.entryPrice <= 0) return

  if (newTargetPrice <= existing.entryPrice) {
    showToast('error', 'Цель триггера должна быть выше цены входа блока')
    return
  }

  const nextProfitPct = ((newTargetPrice - existing.entryPrice) / existing.entryPrice) * 100
  if (livePrice.value > 0 && newTargetPrice <= livePrice.value) {
    showToast(
      'error',
      existing.mode === 'trailing'
        ? 'Цель трейлинг-продажи должна быть выше текущей цены'
        : 'Цель автопродажи должна быть выше текущей цены'
    )
    return
  }

  try {
    const owningBlock = baseMatchedBlocks.value.find(b => b.id === existing.blockId)
    const saved = await saveServerTriggerRule({
      id: existing.id,
      pair,
      blockId: existing.blockId,
      sourceOrderIds: existing.sourceOrderIds,
      mode: existing.mode,
      entryPrice: existing.entryPrice,
      qty: existing.qty,
      blockQty: owningBlock?.qty ?? existing.blockQty,
      targetPrice: newTargetPrice,
      profitPct: nextProfitPct,
      trailPct: existing.mode === 'trailing' ? (existing.trailPct || 1.5) : 0,
      trailStrategy: existing.mode === 'trailing' ? existing.trailStrategy : undefined,
      atrPreset: existing.mode === 'trailing' ? existing.atrPreset : undefined,
    })
    await fetchServerTriggers()
    showToast('success', `Триггер перенесён на ${formatPrice(saved.targetPrice)} (+${trimFixed(saved.profitPct, 4)}%)`)
  } catch (error) {
    void fetchServerTriggers()
    showToast('error', getStatusMessage(error, 'Не удалось обновить цель триггера'))
  }
}

const handleBatchTakeProfit = async ({
  blocks,
  mode,
  profitPct,
  trailPct,
  trailStrategy,
  atrPreset,
}: {
  blocks: LadderBuyBlock[]
  mode: AutoSellMode
  profitPct: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
}) => {
  const pair = activePair.value
  const token = auth.token
  const initialLivePrice = livePrice.value
  if (isAnyBlockMutationBusy() || blocks.length === 0 || profitPct <= 0) return

  batchBusy.value = true
  let placed = 0
  let skippedNoFree = 0
  let skippedBelowMarket = 0
  let skippedBelowMin = 0
  let lastErr = ''
  const effectiveTrailPct = Math.max(0.2, Math.min(30, trailPct ?? 1.5))
  let lastSavedTrailPct = effectiveTrailPct
  const qtyStep = market.activePairRules?.qtyStep
  const minQty = market.activePairRules?.minOrderQty ?? 0
  const minAmt = market.activePairRules?.minOrderAmt ?? 0

  try {
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — групповое выставление отменено', blocks)
    if (!synced) return
    const { latestCoverage } = synced

    for (const block of blocks) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) {
        lastErr = 'Пара или сеанс изменились'
        break
      }
      if (isBlockRecentlySold(pair, block.id)) {
        skippedNoFree += 1
        continue
      }
      const freeQty = latestCoverage[block.id]?.freeQty ?? block.qty
      if (freeQty <= 1e-8) {
        skippedNoFree += 1
        continue
      }
      const steppedQty = floorQtyToStep(freeQty, qtyStep)
      const targetPrice = calculateTargetPrice(block.entryPrice, profitPct)
      const effectiveFloorPrice = mode === 'trailing'
        ? targetPrice * (1 - effectiveTrailPct / 100)
        : targetPrice

      if (steppedQty <= 0 || (minQty > 0 && steppedQty < minQty) || (minAmt > 0 && steppedQty * effectiveFloorPrice < minAmt)) {
        skippedBelowMin += 1
        continue
      }

      if (mode === 'limit') {
        const ok = await submitLimit(pair, OrderSide.SELL, steppedQty, targetPrice, toSellBlock(block))
        if (token !== auth.token) return
        if (ok) placed += 1
        else lastErr = provider.lastError || `ошибка ${exchangeName}`
        continue
      }

      const checkPrice = pair === activePair.value && livePrice.value > 0 ? livePrice.value : initialLivePrice
      if (mode === 'auto' && checkPrice > 0 && targetPrice <= checkPrice) {
        skippedBelowMarket += 1
        continue
      }

      try {
        const saved = await saveServerTriggerRule({
          pair,
          blockId: block.id,
          sourceOrderIds: block.sourceOrderIds,
          mode,
          entryPrice: block.entryPrice,
          qty: steppedQty,
          blockQty: block.qty,
          profitPct,
          trailPct: mode === 'trailing' ? effectiveTrailPct : 0,
          trailStrategy: mode === 'trailing' ? trailStrategy : undefined,
          atrPreset: mode === 'trailing' && trailStrategy === 'atr' ? atrPreset : undefined,
        })
        if (saved?.trailPct) lastSavedTrailPct = saved.trailPct
        placed += 1
      } catch (error) {
        lastErr = getStatusMessage(error, 'ошибка сохранения триггера')
      }
    }

    const totalSkipped = skippedNoFree + skippedBelowMarket + skippedBelowMin
    if (placed > 0) {
      const skippedSuffix = [
        totalSkipped ? `, пропущено ${totalSkipped}` : '', lastErr ? `. ${lastErr}` : '',
      ].join('')
      const tone = lastErr ? 'error' : 'success'
      if (mode === 'limit') {
        showToast(tone, `Выставлено ${placed}/${blocks.length} лимиток Sell (+${profitPct}%)${skippedSuffix}`)
        scheduleOrdersRefresh()
      } else {
        await fetchServerTriggers()
        const trailDesc = trailStrategy === 'atr'
          ? `ATR ${ATR_TRAIL_PRESETS[resolveAtrPreset(atrPreset)].shortLabel} −${trimFixed(lastSavedTrailPct, 1)}%`
          : `−${trimFixed(lastSavedTrailPct, 2)}%`
        const label = mode === 'trailing'
          ? `Включено ${placed}/${blocks.length} трейлингов (+${profitPct}%, ${trailDesc})`
          : `Включено ${placed}/${blocks.length} автопродаж (+${profitPct}%)`
        showToast(tone, `${label}${skippedSuffix}`)
      }
    } else if (skippedBelowMin > 0 && skippedBelowMin + skippedNoFree === blocks.length) {
      showToast('error', `Свободный объём выбранных блоков меньше минимума ${exchangeName} (${minAmt > 0 ? `$${minAmt}` : minQty})`)
    } else if (skippedBelowMarket > 0 && skippedBelowMarket + skippedNoFree + skippedBelowMin === blocks.length) {
      showToast('error', 'Цели автопродажи для выбранных блоков ниже текущей цены — увеличь %')
    } else if (skippedNoFree === blocks.length) {
      showToast('error', 'Весь объём выбранных блоков уже распределён в ордерах и триггерах')
    } else {
      const errLabel = mode === 'limit' ? 'Не удалось выставить лимитки' : 'Не удалось создать триггеры'
      showToast('error', `${errLabel}: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleBatchCancel = async (blocks: LadderBuyBlock[]) => {
  const pair = activePair.value
  if (isAnyBlockMutationBusy() || blocks.length === 0) return

  const pairUpper = pair.toUpperCase()
  const token = auth.token
  const blockIds = new Set(blocks.map(b => b.id))

  batchBusy.value = true
  let cancelledOrders = 0
  let cancelledTriggers = 0
  let failedCount = 0
  let lastErr = ''

  try {
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — снятие отменено', blocks)
    if (!synced) return
    const { latestCoverage } = synced

    const orderIdsToCancel = new Set<string>()
    for (const block of blocks) {
      for (const orderId of latestCoverage[block.id]?.linkedOrderIds ?? []) {
        orderIdsToCancel.add(orderId)
      }
    }

    const triggersToCancel = serverTriggers.value.filter(
      srv => srv.status === 'active'
        && srv.pair.toUpperCase() === pairUpper
        && blockIds.has(srv.blockId)
        && !isBuyTriggerRule(srv)
    )

    if (orderIdsToCancel.size === 0 && triggersToCancel.length === 0) {
      showToast('error', 'У выбранных блоков нет открытых ордеров и триггеров')
      return
    }

    // Cancel server triggers FIRST so armed stops cannot fire while exchange orders are cancelling
    for (const srv of triggersToCancel) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) break
      try {
        await deleteServerTriggerById(srv.id)
        cancelledTriggers += 1
      } catch (err) {
        failedCount += 1
        lastErr = getStatusMessage(err, 'ошибка отмены триггера')
      }
    }

    for (const orderId of orderIdsToCancel) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) break
      const ok = await provider.cancelOrder(pair, orderId)
      if (ok) {
        cancelledOrders += 1
        if (pair === activePair.value) {
          ordersStore.removeOrder(orderId)
        }
      } else {
        failedCount += 1
        lastErr = provider.lastError || `ошибка ${exchangeName}`
      }
    }

    if (cancelledOrders > 0 || cancelledTriggers > 0) {
      await fetchServerTriggers()
      scheduleOrdersRefresh()
    } else if (failedCount > 0) {
      void fetchServerTriggers()
    }

    const parts: string[] = []
    if (cancelledOrders > 0) parts.push(`ордеров: ${cancelledOrders}`)
    if (cancelledTriggers > 0) parts.push(`триггеров: ${cancelledTriggers}`)

    if (parts.length > 0) {
      const errSuffix = failedCount > 0 ? ` · ошибок: ${failedCount}` : ''
      showToast('success', `Снято (${parts.join(', ')})${errSuffix}`)
    } else {
      showToast('error', `Не удалось снять ордера: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleBatchMarketSell = async (blocks: LadderBuyBlock[]) => {
  const pair = activePair.value
  const token = auth.token
  const sellPrice = livePrice.value
  if (isAnyBlockMutationBusy() || blocks.length === 0 || sellPrice <= 0) return

  batchBusy.value = true
  let sold = 0
  let failed = 0
  let skippedNoFree = 0
  let skippedBelowMin = 0
  let partial = 0
  let lastErr = ''
  const qtyStep = market.activePairRules?.qtyStep
  const minQty = market.activePairRules?.minOrderQty ?? 0
  const minAmt = market.activePairRules?.minOrderAmt ?? 0

  try {
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — групповая продажа отменена', blocks)
    if (!synced) return
    const { latestCoverage } = synced

    for (const block of blocks) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) {
        lastErr = 'Пара или сеанс изменились'
        break
      }
      if (isBlockRecentlySold(pair, block.id)) {
        skippedNoFree += 1
        continue
      }
      const cov = latestCoverage[block.id]
      const lockedInLimit = cov?.limitOrderQty ?? 0
      const freeQty = Math.max(0, block.qty - lockedInLimit)
      if (freeQty <= 1e-8) {
        skippedNoFree += 1
        continue
      }
      const steppedQty = floorQtyToStep(freeQty, qtyStep)
      if (steppedQty <= 0 || (minQty > 0 && steppedQty < minQty) || (minAmt > 0 && steppedQty * sellPrice < minAmt)) {
        skippedBelowMin += 1
        continue
      }

      const ok = await submitMarketSale(pair, steppedQty, sellPrice, toSellBlock(block, freeQty))
      if (token !== auth.token) return
      if (ok && provider.lastFill) {
        sold += 1
        if (provider.lastFill.partial) partial++
        markBlockRecentlySold(pair, block.id)
        markPairExecutionPending(pair, { orderId: provider.lastCreatedOrderId, side: OrderSide.SELL, minQty: provider.lastFill.qty })
      } else {
        failed += 1
        lastErr = provider.lastError || 'Исполнение не подтверждено'
        void refreshData({ blocking: false, force: true })
        break
      }
    }

    const totalSkipped = skippedNoFree + skippedBelowMin
    if (sold > 0) {
      const details = [
        totalSkipped > 0 ? `пропущено ${totalSkipped}` : '',
        partial ? `частично ${partial}` : '',
        failed > 0 ? `остановлено: ${lastErr}` : '',
      ].filter(Boolean)
      const suffix = details.length > 0 ? `, ${details.join(', ')}` : ''
      showToast(failed || partial ? 'error' : 'success', `Продано по рынку: ${sold} бл.${suffix}`)
      schedulePostExecutionRefresh()
    } else if (skippedBelowMin > 0 && skippedBelowMin + skippedNoFree === blocks.length) {
      showToast('error', `Свободный объём выбранных блоков меньше минимума ${exchangeName} (${minAmt > 0 ? `$${minAmt}` : minQty})`)
    } else if (skippedNoFree === blocks.length) {
      showToast('error', 'Свободного объёма для продажи нет (всё в лимитках)')
    } else {
      showToast('error', `Не удалось продать блоки: ${lastErr}`)
    }
  } finally {
    batchBusy.value = false
  }
}

const handleUpdateTriggerTrailPct = async ({
  ruleIds,
  trailPct,
  trailStrategy,
  atrPreset,
  quoteAmount,
  qty,
  onSuccess,
}: {
  ruleIds: string[]
  trailPct: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  quoteAmount?: number
  qty?: number
  onSuccess?: () => void
}) => {
  const uniqueIds = [...new Set(ruleIds.filter(Boolean))]
  if (isAnyBlockMutationBusy() || uniqueIds.length === 0) return

  const pair = activePair.value
  const token = auth.token
  const pairTickSize = market.availablePairRules[pair]?.tickSize ?? market.activePairRules?.tickSize
  updatingTriggerTrail.value = true
  let updatedCount = 0
  let lastUpdatedRule: {
    mode: string
    armed: boolean
    trailStopPrice: number
    trailPct: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    qty?: number
    quoteAmount?: number
  } | null = null
  let lastErr = ''

  try {
    for (const ruleId of uniqueIds) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) break
      try {
        const sizePatch = uniqueIds.length === 1 ? { quoteAmount, qty } : {}
        const res = await updateServerTriggerTrailPct(ruleId, trailPct, { trailStrategy, atrPreset, ...sizePatch })
        updatedCount += 1
        if (res?.rule) lastUpdatedRule = res.rule
      } catch (error) {
        lastErr = getStatusMessage(error, 'Не удалось обновить трейлинг')
        if (isHttpStatusCode(error, 401)) break
      }
    }

    await fetchServerTriggers()

    if (updatedCount === uniqueIds.length && updatedCount > 0) {
      if (pair === activePair.value) onSuccess?.()
      const sign = lastUpdatedRule?.mode === 'trailing_buy' ? '+' : '−'
      const effectiveStrategy = lastUpdatedRule?.trailStrategy ?? trailStrategy
      const effectivePreset = lastUpdatedRule?.atrPreset ?? atrPreset
      const pctText = effectiveStrategy === 'atr'
        ? `ATR (${ATR_TRAIL_PRESETS[resolveAtrPreset(effectivePreset)].label}) ${sign}${trimFixed(lastUpdatedRule?.trailPct ?? trailPct, 1)}%`
        : `${sign}${trimFixed(lastUpdatedRule?.trailPct ?? trailPct, 2)}%`
      if (uniqueIds.length === 1 && lastUpdatedRule) {
        const sizeSuffix = (quoteAmount !== undefined || qty !== undefined)
          ? (lastUpdatedRule.quoteAmount && lastUpdatedRule.quoteAmount > 0
              ? ` · $${trimFixed(lastUpdatedRule.quoteAmount, 2)}`
              : lastUpdatedRule.qty && lastUpdatedRule.qty > 0
                ? ` · ${formatQty(lastUpdatedRule.qty)} ${pair.split('/')[0]}`
                : '')
          : ''
        const stopSuffix = lastUpdatedRule.armed && lastUpdatedRule.trailStopPrice > 0
          ? ` → стоп ${formatAdaptivePrice(lastUpdatedRule.trailStopPrice, pairTickSize)}`
          : ''
        showToast('success', `Трейлинг обновлён: ${pctText}${sizeSuffix}${stopSuffix}`)
      } else {
        showToast('success', `Обновлён трейлинг (${updatedCount} шт.): ${pctText}`)
      }
    } else if (updatedCount > 0) {
      showToast('error', `Обновлено ${updatedCount}/${uniqueIds.length}: ${lastErr}`)
    } else {
      showToast('error', lastErr || 'Не удалось обновить % трейлинг-стопа')
    }
  } finally {
    updatingTriggerTrail.value = false
  }
}

const handleArmAutoRule = async ({ ruleId, onSuccess }: { ruleId: string; onSuccess?: () => void }) => {
  if (isAnyBlockMutationBusy() || !ruleId) return

  const pair = activePair.value
  const token = auth.token
  const pairTickSize = market.availablePairRules[pair]?.tickSize ?? market.activePairRules?.tickSize
  updatingTriggerTrail.value = true

  try {
    const res = await armServerTriggerNow(ruleId)
    if (token !== auth.token || !auth.isAuthenticated) return
    await fetchServerTriggers()
    if (token !== auth.token || !auth.isAuthenticated) return
    if (pair === activePair.value) onSuccess?.()
    const armedRule = res?.rule
    if (armedRule && armedRule.trailStopPrice > 0) {
      const isBuy = armedRule.mode === 'trailing_buy'
      const decimals = armedRule.trailStrategy === 'atr' ? 1 : 2
      const sign = isBuy ? '+' : '−'
      const anchorPrice = isBuy ? (armedRule.lowWater || armedRule.targetPrice) : (armedRule.highWater || armedRule.targetPrice)
      const pctText = `${armedRule.trailStrategy === 'atr' ? 'ATR ' : ''}${sign}${trimFixed(armedRule.trailPct, decimals)}%`
      showToast(
        'success',
        `${isBuy ? 'Трейл-покупка активирована' : 'Трейлинг активирован'} @ ${formatAdaptivePrice(anchorPrice, pairTickSize)} → стоп ${formatAdaptivePrice(armedRule.trailStopPrice, pairTickSize)} (${pctText})`
      )
    } else {
      showToast('success', 'Трейлинг активирован от текущей цены')
    }
  } catch (error) {
    if (isHttpStatusCode(error, 409) && token === auth.token) void fetchServerTriggers()
    showToast('error', getStatusMessage(error, 'Не удалось активировать трейлинг'))
  } finally {
    updatingTriggerTrail.value = false
  }
}

const handleRebalanceBlock = async ({
  block,
  operations,
  summaryLabel,
  onSuccess,
}: {
  block: LadderBuyBlock
  operations: RebalanceOperation[]
  summaryLabel: string
  onSuccess?: () => void
}) => {
  if (isAnyBlockMutationBusy() || operations.length === 0) return

  const pair = activePair.value
  const token = auth.token
  busyBlockId.value = block.id
  busyBlockAction.value = 'auto'

  let applied = 0
  let touchedOrders = false
  let touchedTriggers = false
  let lastErr = ''

  try {
    const synced = await syncOrdersAndTriggersForPair(pair, 'Пара переключена — перераспределение отменено', [block])
    if (!synced) return

    // Re-verify every target leg still exists with unchanged qty and no pending trigger on this block before mutating
    const hasPendingOnBlock = serverTriggers.value.some(
      r => r.pair === pair && r.blockId === block.id && r.status === 'pending'
    )
    if (hasPendingOnBlock) {
      showToast('error', 'По блоку уже исполняется заявка — дождись завершения')
      return
    }
    const liveOrdersById = new Map(ordersStore.activeOrders.map(o => [o.id, o]))
    const liveTriggersById = new Map(
      serverTriggers.value
        .filter(r => r.pair === pair && r.status === 'active')
        .map(r => [r.id, r])
    )
    for (const op of operations) {
      const qtyTol = Math.max(1e-8, Math.abs(op.oldQty) * 1e-6)
      if (op.kind === 'limit') {
        const liveOrd = liveOrdersById.get(op.id)
        if (!liveOrd || liveOrd.type !== OrderSide.SELL || liveOrd.conditional || liveOrd.takeProfit || liveOrd.status === 'PartiallyFilled') {
          showToast('error', 'Один из Limit-ордеров изменился или частично исполнен — обнови данные')
          return
        }
        if (Math.abs(liveOrd.qty - op.oldQty) > qtyTol) {
          showToast('error', 'Объём Limit-ордера уже изменился — повтори перераспределение')
          return
        }
      } else {
        const liveTrg = liveTriggersById.get(op.id)
        if (!liveTrg) {
          showToast('error', 'Один из триггеров уже сработал или удалён — обнови данные')
          return
        }
        if (Math.abs(liveTrg.qty - op.oldQty) > qtyTol) {
          showToast('error', 'Объём триггера уже изменился — повтори перераспределение')
          return
        }
      }
    }

    for (const op of operations) {
      if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) {
        lastErr = 'пара или сеанс изменились'
        break
      }
      if (op.kind === 'limit') {
        const existing = liveOrdersById.get(op.id)
        const price = existing?.price ?? op.price
        const ok = await provider.editOrder(pair, op.id, price, op.newQty, OrderSide.SELL)
        if (!ok) {
          lastErr = provider.lastError || `Не удалось изменить Limit-ордер на ${exchangeName}`
          break
        }
        touchedOrders = true
        applied += 1
        if (pair === activePair.value && existing) {
          const nextOrderId = provider.lastEditedOrderId || op.id
          if (nextOrderId !== op.id) ordersStore.removeOrder(op.id)
          ordersStore.upsertOrder({ ...existing, id: nextOrderId, price, qty: op.newQty })
        }
      } else {
        try {
          await updateServerTriggerQty(op.id, op.newQty)
          touchedTriggers = true
          applied += 1
        } catch (error) {
          lastErr = getStatusMessage(error, 'Не удалось изменить объём триггера')
          break
        }
      }
    }

    if (touchedTriggers) await fetchServerTriggers()
    if (touchedOrders && pair === activePair.value) scheduleOrdersRefresh()

    if (applied === operations.length) {
      if (pair === activePair.value) onSuccess?.()
      showToast('success', summaryLabel ? `Распределение обновлено: ${summaryLabel}` : 'Объёмы категорий обновлены')
    } else if (applied > 0) {
      showToast('error', `Обновлено ${applied}/${operations.length}: ${lastErr}`)
      void refreshData({ blocking: false, force: true })
    } else {
      showToast('error', lastErr || 'Не удалось обновить распределение')
    }
  } finally {
    busyBlockId.value = ''
    busyBlockAction.value = ''
  }
}

const handleCancelAutoRule = async ({ blockId, ruleId }: { blockId: string; ruleId?: string }) => {
  if (isAnyBlockMutationBusy()) return
  const pair = activePair.value
  try {
    if (ruleId) {
      await deleteServerTriggerById(ruleId)
    } else {
      await deleteServerTriggersForBlock(pair, blockId)
    }
    await fetchServerTriggers()
    showToast('success', 'Серверный триггер отключён')
  } catch (error) {
    if (isHttpStatusCode(error, 409)) {
      void refreshData({ blocking: false, force: true })
    }
    showToast('error', getStatusMessage(error, 'Не удалось отключить триггер'))
  }
}

const changeGrouping = async (sourceOrderIds: string[], groupId?: string) => {
  if (isAnyBlockMutationBusy() || (!groupId && new Set(sourceOrderIds).size < 2)) return
  const pair = activePair.value
  const token = auth.token
  const sources = new Set(sourceOrderIds)
  batchBusy.value = true
  try {
    if (!await fetchServerTriggers() || pair !== activePair.value || token !== auth.token) {
      throw new Error('Не удалось сверить правила перед изменением группы')
    }
    const related = serverTriggers.value.filter(rule => rule.pair === pair && !isBuyTriggerRule(rule)
      && (groupId ? rule.blockId === groupId : sources.has(rule.blockId) || rule.sourceOrderIds.some(id => sources.has(id))))
    if (related.some(rule => rule.status === 'pending' || rule.status === 'triggered')) {
      throw new Error('Дождитесь обновления исполнений')
    }
    const ids = related.filter(rule => rule.status === 'active').map(rule => rule.id)
    await deleteServerTriggerIds(ids)
    if (token !== auth.token) return
    if (groupId) ladderStore.unmergeBlock(pair, groupId)
    else ladderStore.mergeBlocks(pair, sourceOrderIds)
    const label = groupId ? 'Блок разъединён' : 'Блоки объединены'
    showToast('success', ids.length ? `${label}, снято триггеров: ${ids.length}` : label)
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось изменить группу'))
    void fetchServerTriggers()
  } finally {
    batchBusy.value = false
  }
}

const handleMergeBlocks = (ids: string[]) => changeGrouping(ids)
const handleUnmergeBlock = (id: string) => changeGrouping([], id)

const handleCreateTrailingBuy = async ({
  activationPrice,
  trailPct,
  trailStrategy,
  atrPreset,
  quoteAmount,
  qty,
  autoCover,
}: {
  activationPrice: number
  trailPct: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  quoteAmount?: number
  qty?: number
  autoCover?: AutoCoverConfig
}) => {
  const pair = activePair.value
  const hasQuote = Boolean(quoteAmount && quoteAmount > 0)
  const hasQty = Boolean(qty && qty > 0)
  if (isAnyBlockMutationBusy() || activationPrice <= 0 || trailPct <= 0 || (!hasQuote && !hasQty)) return

  submittingBuy.value = true
  try {
    const saved = await saveServerTriggerRule({
      pair,
      blockId: 'buy_trailing',
      sourceOrderIds: [],
      mode: 'trailing_buy',
      entryPrice: activationPrice,
      targetPrice: activationPrice,
      qty: hasQty && !hasQuote ? qty! : 0,
      quoteAmount: hasQuote ? quoteAmount : undefined,
      profitPct: 0,
      trailPct,
      trailStrategy,
      atrPreset: trailStrategy === 'atr' ? atrPreset : undefined,
      autoCover,
    })
    await fetchServerTriggers()
    if (activePair.value === pair) closeQuickBuy()
    const sizeText = hasQty && !hasQuote
      ? `${formatQty(qty!)} ${pair.split('/')[0]}`
      : `$${trimFixed(quoteAmount!, 2)}`
    const savedPct = saved?.trailPct ?? trailPct
    const trailTag = trailStrategy === 'atr'
      ? `ATR ${ATR_TRAIL_PRESETS[resolveAtrPreset(atrPreset)].shortLabel} +${trimFixed(savedPct, 1)}%`
      : `+${trimFixed(savedPct, 2)}%`
    const coverTag = autoCover ? ` · Авто-тейк +${autoCover.limitPct}%/+${autoCover.trlPct}%` : ''
    showToast('success', `Серверная трейл-покупка ${pair} ${sizeText} @ ${saved.targetPrice} (${trailTag}${coverTag}) включена`)
  } catch (error) {
    showToast('error', getStatusMessage(error, 'Не удалось создать трейл-покупку'))
  } finally {
    submittingBuy.value = false
  }
}

const handlePlaceBuyOrder = async ({ price, qty }: { price: number; qty: number }) => {
  const pair = activePair.value
  if (isAnyBlockMutationBusy() || price <= 0 || qty <= 0) return

  submittingBuy.value = true
  try {
    const ok = await submitLimit(pair, OrderSide.BUY, qty, price)
    if (!ok) {
      showToast('error', provider.lastError || `Не удалось выставить Buy-ордер на ${exchangeName}`)
      return
    }

    if (pair === activePair.value) {
      closeQuickBuy()
      scheduleOrdersRefresh()
    }
    showToast('success', `Buy Limit ${pair} @ ${price} (${qty}) выставлен`)
  } finally {
    submittingBuy.value = false
  }
}

const handlePlaceGridBuyOrders = async (levels: GridBuyLevel[]) => {
  const pair = activePair.value
  if (isAnyBlockMutationBusy() || levels.length === 0) return

  submittingBuy.value = true
  let placed = 0
  let lastErr = ''

  try {
    const token = auth.token
    for (const level of levels) {
      if (pair !== activePair.value || token !== auth.token || !auth.isAuthenticated) {
        lastErr = 'пара или сеанс изменились'
        break
      }
      const ok = await submitLimit(pair, OrderSide.BUY, level.qty, level.price)
      if (token !== auth.token) return
      if (ok) placed += 1
      else lastErr = provider.lastError || `ошибка ${exchangeName}`
    }

    if (pair === activePair.value) closeQuickBuy()
    if (placed === levels.length) {
      showToast('success', `Сетка ${pair} из ${placed} Buy-ордеров выставлена на ${exchangeName}`)
    } else if (placed > 0) {
      showToast('error', `Выставлено ${placed}/${levels.length} ордеров (${lastErr})`)
    } else {
      showToast('error', `Сетка не выставлена: ${lastErr}`)
    }
    if (placed > 0 && pair === activePair.value) {
      scheduleOrdersRefresh()
    }
  } finally {
    submittingBuy.value = false
  }
}

const handleEditOrder = async ({
  orderId,
  newPrice,
  qty,
  amendQty,
  side,
  onSuccess,
}: {
  orderId: string
  newPrice: number
  qty: number
  amendQty?: boolean
  side: OrderSide
  onSuccess?: () => void
}) => {
  if (isAnyBlockMutationBusy()) return
  const pair = activePair.value
  editingOrderId.value = orderId
  try {
    // Omit qty on price-only drag amend so partially filled orders keep their exchange total qty intact;
    // pass explicit qty only when the user intentionally edits order volume.
    const nextQtyArg = amendQty && qty > 0 ? qty : undefined
    const ok = await provider.editOrder(pair, orderId, newPrice, nextQtyArg, side)
    if (!ok) {
      showToast('error', provider.lastError || `Не удалось изменить ордер на ${exchangeName}`)
      return
    }

    if (pair === activePair.value) {
      onSuccess?.()
      const nextOrderId = provider.lastEditedOrderId || orderId
      const existing = ordersStore.activeOrders.find(o => o.id === orderId)
      if (existing) {
        if (nextOrderId !== orderId) {
          ordersStore.removeOrder(orderId)
        }
        ordersStore.upsertOrder({
          ...existing,
          id: nextOrderId,
          price: newPrice,
          ...(nextQtyArg !== undefined ? { qty: nextQtyArg } : {}),
        })
      }
    }
    const sideText = side === OrderSide.BUY ? 'Buy' : 'Sell'
    showToast(
      'success',
      nextQtyArg !== undefined
        ? `Объём ${sideText} ордера изменён: ${formatQty(nextQtyArg)} ${pair.split('/')[0]}`
        : `${sideText} ордер перенесён на ${formatPrice(newPrice)}`
    )
    scheduleOrdersRefresh()
  } finally {
    editingOrderId.value = ''
  }
}

const handleCancelOrder = async (orderId: string) => {
  if (isAnyBlockMutationBusy()) return
  const pair = activePair.value
  cancellingOrderId.value = orderId
  try {
    const ok = await provider.cancelOrder(pair, orderId)
    if (!ok) {
      showToast('error', provider.lastError || 'Не удалось отменить ордер')
      return
    }
    if (pair === activePair.value) {
      ordersStore.removeOrder(orderId)
    }

    showToast('success', 'Ордер отменён')
    scheduleOrdersRefresh()
  } finally {
    cancellingOrderId.value = ''
  }
}

const handleExecuteLimitOrderAtMarket = async (order: OrderData) => {
  if (isAnyBlockMutationBusy() || order.conditional || order.takeProfit) return
  const pair = activePair.value
  const pairUpper = pair.toUpperCase()
  const token = auth.token
  const orderBaseCoin = baseCoin.value
  const orderQuoteCoin = pair.split('/')[1] || 'USDT'
  const pairRules = market.availablePairRules[pair] ?? market.activePairRules
  const pairTickSize = pairRules?.tickSize
  const initialPrice = livePrice.value
  if (!(initialPrice > 0)) {
    showToast('error', 'Ожидание текущей рыночной цены')
    return
  }

  executingMarketOrderId.value = order.id
  try {
    let liveOrders: OrderData[] = []
    let latestCoverage: Record<string, BlockOrderCoverage> | null = null
    let freshQuoteBalance: number | null = null

    if (order.type === OrderSide.SELL) {
      // Refresh trade history too when the limit is explicitly linked to a buy block so block qty/composition is verified before cancel
      const preLinked = order.orderLinkId
        ? baseMatchedBlocks.value.filter(block => blockOrderCoverage.value[block.id]?.linkedOrderIds.includes(order.id))
        : []
      const synced = await syncOrdersAndTriggersForPair(
        pair,
        'Пара переключена — мгновенная продажа отменена',
        preLinked.length === 1 ? preLinked : []
      )
      if (!synced) return
      liveOrders = synced.liveOrders
      latestCoverage = synced.latestCoverage
    } else {
      const orderSeq = ++ordersRefreshSeq
      try {
        const [freshOrders, quoteBal] = await Promise.all([
          provider.getOrders(pair),
          provider.getBalance(orderQuoteCoin, 'available'),
        ])
        if (token !== auth.token || !auth.isAuthenticated || pair !== activePair.value) {
          showToast('error', 'Пара переключена — мгновенная покупка отменена')
          return
        }
        if (orderSeq !== ordersRefreshSeq || !Array.isArray(freshOrders)) {
          showToast('error', 'Не удалось сверить ордера перед покупкой. Повторите попытку')
          return
        }
        ordersStore.setOrders(freshOrders)
        liveOrders = freshOrders
        freshQuoteBalance = Number.isFinite(quoteBal) ? quoteBal : null
      } catch (error) {
        if (isHttpStatusCode(error, 401) && token === auth.token) auth.logout()
        showToast('error', getStatusMessage(error, 'Не удалось сверить ордера перед покупкой'))
        return
      }
    }

    const liveOrder = liveOrders.find(item => item.id === order.id)
    if (!liveOrder) {
      void refreshData({ blocking: false, force: true })
      showToast('error', 'Ордер уже исполнен или отменён на бирже')
      return
    }
    if (liveOrder.conditional || liveOrder.takeProfit) {
      showToast('error', 'Условный или TP-ордер нельзя исполнить по рынку')
      return
    }

    const execPrice = pair === activePair.value && livePrice.value > 0 ? livePrice.value : initialPrice
    const validation = validateLimitToMarketConversion({
      side: liveOrder.type,
      orderQty: liveOrder.qty,
      orderPrice: liveOrder.price,
      livePrice: execPrice,
      rules: pairRules,
      availableQuoteBalance: liveOrder.type === OrderSide.BUY ? freshQuoteBalance : null,
    })
    if (!validation.ok) {
      showToast('error', validation.error)
      return
    }

    let linkedBlock: LadderBuyBlock | undefined
    let sellBlock: SellBlockContext | undefined
    if (liveOrder.type === OrderSide.SELL && liveOrder.orderLinkId && latestCoverage) {
      const matched = baseMatchedBlocks.value.filter(block => latestCoverage![block.id]?.linkedOrderIds.includes(liveOrder.id))
      if (matched.length === 1) {
        linkedBlock = matched[0]!
        if (isBlockRecentlySold(pair, linkedBlock.id)) {
          showToast('error', 'Сделка по блоку ещё обновляется — подожди секунду')
          return
        }
        if (serverTriggers.value.some(rule => rule.pair.toUpperCase() === pairUpper
          && blocksSale(rule, { blockId: linkedBlock!.id, sourceOrderIds: linkedBlock!.sourceOrderIds }))) {
          showToast('error', 'Блок уже занят другой заявкой или триггером')
          return
        }
        const remainingOrders = liveOrders.filter(item => item.id !== liveOrder.id)
        const remainingLockedQty = computeBlockOrderCoverage({
          blocks: baseMatchedBlocks.value,
          orders: remainingOrders,
          autoSellRules: effectiveAutoSellRules.value,
        })[linkedBlock.id]?.limitOrderQty ?? 0
        sellBlock = toSellBlock(linkedBlock, Math.max(0, linkedBlock.qty - remainingLockedQty))
      }
    }

    if (token !== auth.token || pair !== activePair.value) return
    const cancelled = await provider.cancelOrder(pair, liveOrder.id, liveOrder.qty)
    if (!cancelled) {
      void refreshData({ blocking: false, force: true })
      showToast('error', `Отмена лимитки не подтверждена: ${provider.lastError || exchangeName} — рыночный ордер не отправлен`)
      return
    }
    if (pair === activePair.value) {
      ordersStore.removeOrder(liveOrder.id)
    }

    if (token !== auth.token) return
    const marketPrice = pair === activePair.value && livePrice.value > 0 ? livePrice.value : execPrice
    const submitUnlinkedMarket = () => {
      const link = `${liveOrder.type === OrderSide.BUY ? 'mb' : 'ms'}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
      return trackManualSale(link, () => provider.createOrder(pair, liveOrder.type, validation.qty, marketPrice, 'Market', link))
    }
    const ok = liveOrder.type === OrderSide.SELL && sellBlock
      ? await submitMarketSale(pair, validation.qty, marketPrice, sellBlock)
      : await submitUnlinkedMarket()

    if (token !== auth.token) return
    const fill = provider.lastFill
    if (!ok || !fill) {
      void refreshData({ blocking: false, force: true })
      showToast('error', `Лимитка снята, но рыночный ордер не подтверждён: ${provider.lastError || exchangeName}`)
      return
    }

    if (linkedBlock) {
      markBlockRecentlySold(pair, linkedBlock.id)
    }
    markPairExecutionPending(pair, { orderId: provider.lastCreatedOrderId, side: liveOrder.type, minQty: fill.qty })
    const actionLabel = liveOrder.type === OrderSide.BUY
      ? (fill.partial ? 'Частично куплено' : 'Куплено')
      : (fill.partial ? 'Частично продано' : 'Продано')
    showToast(
      'success',
      `${actionLabel} по рынку: ${formatQty(fill.qty)} ${orderBaseCoin} @ ${formatAdaptivePrice(fill.avgPrice, pairTickSize)}`
    )
    schedulePostExecutionRefresh()
  } finally {
    executingMarketOrderId.value = ''
  }
}

watch(orderUpdates, (updates) => {
  if (!updates || updates.length === 0) return
  const activeSym = toSymbolKey(activePair.value)
  let activePairHasExecution = false
  let activePairHasOrderStateChange = false
  for (const update of updates) {
    if (update.isFilled && shouldNotifyFill(update.orderLinkId)) {
      const sideLabel = update.side === OrderSide.BUY ? 'Покупка исполнена' : 'Продажа исполнена'
      const text = `${update.symbol}: ${update.qty} @ ${update.avgPrice || update.price}`
      showToast('success', `${sideLabel} · ${text}`)
      notifyTradeEvent(`${exchangeName}: ${sideLabel}`, text, 'success')
    }
    const isActiveSymbol = toSymbolKey(update.symbol) === activeSym
    if (update.isFilled || update.isPartiallyFilled) {
      const expectedQty = update.filledQty ?? (update.isFilled && update.qty > 0 ? update.qty : undefined)
      markPairExecutionPending(update.symbol, {
        orderId: update.orderId,
        side: update.side,
        minQty: expectedQty,
      })
      if (isActiveSymbol) activePairHasExecution = true
    } else if (update.isClosed && isActiveSymbol) {
      activePairHasOrderStateChange = true
    }
  }
  if (activePairHasExecution) {
    schedulePostExecutionRefresh()
  } else if (activePairHasOrderStateChange) {
    scheduleOrdersRefresh()
  }
}, { flush: 'sync' })

let hadPrivateWsOpen = privateStatus.value === 'OPEN'
watch(privateStatus, (next, prev) => {
  if (next === 'OPEN') {
    if (hadPrivateWsOpen && prev !== 'OPEN' && auth.isAuthenticated) {
      void refreshData({ blocking: false, force: true })
    }
    hadPrivateWsOpen = true
  }
})

watch(balanceUpdates, (updates) => {
  if (!updates || updates.length === 0) return
  for (const update of updates) {
    if (update.coin === baseCoin.value) baseBalance.value = update.walletBalance
    if (update.coin === 'USDT') usdtBalance.value = update.availableBalance
  }
}, { flush: 'sync' })

watch(() => market.activePair, async (nextPair) => {
  closeQuickBuy()
  clearPostExecutionRefreshTimer()
  // Clear previous pair's orders, balance & volatility immediately so stale values never contaminate the new pair
  ordersRefreshSeq += 1
  pairDataReadyFor.value = ''
  ordersStore.setOrders([])
  baseBalance.value = null
  pairVolatility.value = null
  void fetchPairVolatility(nextPair)
  const hadCache = await hydratePairFromCache(nextPair)
  if (nextPair !== activePair.value) return
  void refreshData({ blocking: !hadCache })
})

let lastSuspendedAt = 0
let lastWakeSyncAt = 0
let lastWakeFullRefreshAt = 0

const syncSharedStateFromStorage = () => {
  auth.syncFromStorage()
  market.syncSharedFromStorage()
  ladderStore.syncFromStorage()
  if (typeof window === 'undefined') return
  try {
    const storedMatching = window.localStorage.getItem('trading_matching_method')
    if (
      (storedMatching === 'grid' || storedMatching === 'lifo' || storedMatching === 'fifo')
      && matchingMethod.value !== storedMatching
    ) {
      matchingMethod.value = storedMatching
    }
    const storedSound = window.localStorage.getItem('trading_alerts_sound_enabled')
    if (storedSound === 'true' || storedSound === 'false') {
      const nextSound = storedSound === 'true'
      if (soundEnabled.value !== nextSound) soundEnabled.value = nextSound
    }
  } catch {
    // Ignore restricted storage errors
  }
}

const handleAppSuspend = () => {
  if (lastSuspendedAt === 0) {
    lastSuspendedAt = Date.now()
  }
}

const handleAppResume = (forceRefresh = false) => {
  if (typeof document !== 'undefined' && document.hidden) return
  const wasAuthenticated = auth.isAuthenticated
  syncSharedStateFromStorage()
  ensureConnected()

  if (!auth.isAuthenticated) {
    lastSuspendedAt = 0
    return
  }

  const now = Date.now()
  const wasSuspendedMs = lastSuspendedAt > 0 ? now - lastSuspendedAt : 0
  lastSuspendedAt = 0

  // Cross-window login transition is already hydrated & refreshed by watch(() => auth.isAuthenticated)
  if (!wasAuthenticated) {
    lastWakeFullRefreshAt = now
    lastWakeSyncAt = now
    return
  }

  const shouldFullRefresh = forceRefresh || wasSuspendedMs >= 5_000
  if (shouldFullRefresh) {
    if (now - lastWakeFullRefreshAt < 1_500) return
    lastWakeFullRefreshAt = now
    lastWakeSyncAt = now
    // After suspension/inactivity >= 5s (or browser freeze/bfcache restore), silently refresh orders/trades/balances without touching scale
    void refreshData({ blocking: false })
    void fetchNightBotState()
    return
  }

  if (now - lastWakeSyncAt < 1_500) return
  lastWakeSyncAt = now
  void fetchServerTriggers()
  if (now - lastVolatilityFetchAt >= VOLATILITY_CLIENT_STALE_MS) {
    void fetchPairVolatility(activePair.value, { force: true })
  }
}

const handleVisibilityChange = () => {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    handleAppSuspend()
  } else {
    handleAppResume()
  }
}

const handleWindowFocus = () => {
  handleAppResume()
}

const handlePageShow = (event: PageTransitionEvent) => {
  if (event.persisted) {
    handleAppResume(true)
  }
}

const handlePageResume = () => {
  handleAppResume(true)
}

watch(
  () => auth.storageId,
  async (scope) => {
    refreshRequestId++
    ordersRefreshSeq++
    portfolioRequestSeq++
    trades.value = []
    loadedPair.value = ''
    hasLoadedData.value = false
    portfolioRows.value = []
    portfolioLoadedKey.value = ''
    portfolioLoading.value = false
    serverTriggers.value = []
    nightBotState.value = null
    nightBotRequestSeq += 1
    stopNightBotPolling()
    ordersStore.setOrders([])
    baseBalance.value = null
    usdtBalance.value = null
    clearPostExecutionRefreshTimer()
    pendingExecutionSyncBySymbol.clear()
    hadPrivateWsOpen = false
    recentlySoldBlockAt.clear()
    closeQuickBuy()
    if (scope) {
      const hadCache = await hydratePairFromCache(activePair.value)
      if (unmounted || !auth.isAuthenticated || auth.storageId !== scope) return
      void refreshData({ blocking: !hadCache })
      void fetchNightBotState()
      startTriggerPolling()
    } else {
      pairDataReadyFor.value = ''
      stopTriggerPolling()
    }
  }
)

const handleKeyDown = (event: KeyboardEvent) => {
  if (!auth.isAuthenticated) return
  if (event.key === 'Escape') {
    if (showQuickBuy.value) {
      closeQuickBuy()
      return
    }
    if (activeView.value === 'settings') {
      activeView.value = lastNonSettingsView.value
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
  document.addEventListener('freeze', handleAppSuspend)
  document.addEventListener('resume', handlePageResume)
  window.addEventListener('focus', handleWindowFocus)
  window.addEventListener('blur', handleAppSuspend)
  window.addEventListener('pageshow', handlePageShow)
  window.addEventListener('pagehide', handleAppSuspend)
  window.addEventListener('keydown', handleKeyDown)
  market.fetchAvailablePairs()
  void fetchPairVolatility(activePair.value)
  if (auth.isAuthenticated) {
    const mountScope = auth.storageId
    const hadCache = await hydratePairFromCache(activePair.value)
    if (unmounted || !auth.isAuthenticated || auth.storageId !== mountScope) return
    void refreshData({ blocking: !hadCache })
    void fetchNightBotState()
    startTriggerPolling()
  }
})

onUnmounted(() => {
  unmounted = true
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.removeEventListener('freeze', handleAppSuspend)
  document.removeEventListener('resume', handlePageResume)
  window.removeEventListener('focus', handleWindowFocus)
  window.removeEventListener('blur', handleAppSuspend)
  window.removeEventListener('pageshow', handlePageShow)
  window.removeEventListener('pagehide', handleAppSuspend)
  window.removeEventListener('keydown', handleKeyDown)
  clearPostExecutionRefreshTimer()
  if (ordersRefreshTimer) clearTimeout(ordersRefreshTimer)
  stopTriggerPolling()
  stopNightBotPolling()
  for (const timer of notificationTimers.values()) clearTimeout(timer)
  notificationTimers.clear()
  pendingExecutionSyncBySymbol.clear()
  recentlySoldBlockAt.clear()
})
</script>

<style scoped>
.terminal-page {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.ui-mode-gear {
  flex: 0 0 28px;
  height: var(--ui-control-xs);
  margin-inline-start: 2px;
  color: var(--color-text-dim);
  background: transparent;
}

.ui-mode-gear:hover {
  color: var(--color-text-primary);
  background: rgba(255, 255, 255, 0.06);
}

.ui-mode-gear.is-active {
  background: #4f46e5;
  color: #ffffff;
}

.ui-mode-gear.is-night-on {
  color: #a5b4fc;
  background: rgba(99, 102, 241, 0.16);
}

.gear-night-dot {
  position: absolute;
  top: 3px;
  right: 3px;
  width: 5px;
  height: 5px;
  border-radius: 9999px;
  background: #34d399;
  box-shadow: 0 0 5px rgba(52, 211, 153, 0.85);
}

.terminal-header {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  z-index: 90;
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
  z-index: 10;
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
