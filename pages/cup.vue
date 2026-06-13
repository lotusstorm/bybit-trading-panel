<template>
  <div class="ui-density-stack cup-page">
    <UICard :padding="false">
      <div class="ui-mode-switch">
        <UIButton
          :variant="UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="goTrade(OrderSide.BUY)">
          Buy
        </UIButton>
        <UIButton
          :variant="UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="goTrade(OrderSide.SELL)">
          Sell
        </UIButton>
        <UIButton
          :variant="UI_VARIANT.DANGER"
          :size="UI_SIZE.XS"
          class="ui-mode-button">
          CUP
        </UIButton>
      </div>
    </UICard>

    <AppHeader
      v-model:active-pair="activePair"
      v-model:active-filter="activeTimeFilter"
      :pinned-pairs="market.pinnedPairs"
      @unpin="market.unpinPair"
      @update:pinned-pairs="market.setPinnedPairs" />

    <main class="cup-main custom-scrollbar">
      <MarketTickerStats :ticker="market.currentTicker" :be-price="bePrice" />

      <MarketAnalysis
        :rsi="rsi"
        :ema20="ema20"
        :ema50="ema50"
        :atr="atr"
        :levels="levels"
        :current-price="currentPrice" />

      <div v-if="loading" class="cup-loading">Loading CUP ranges...</div>

      <div v-else-if="cupRanges.length > 0" class="cup-content">
        <nav class="cup-jump-row custom-scrollbar" aria-label="CUP ranges">
          <button
            v-for="range in cupRanges"
            :key="range.id"
            type="button"
            class="cup-jump-card"
            :class="jumpClass(range.status)"
            :title="`Скролл к стакану ${range.label}: BE ${formatPrice(range.breakEvenPrice)}, open ${formatQty(range.openQty)}`"
            @click="scrollToRange(range.id)">
            <strong>{{ signedPercent(range.distanceToBreakEvenPct) }}</strong>
            <span>{{ range.label }}</span>
            <em>{{ range.realOrderCount + range.virtualOrderCount }}/{{ range.rows.length }}</em>
          </button>
        </nav>

        <CupRangeCard
          v-for="range in cupRanges"
          :key="range.id"
          :range="range"
          :active-pair="activePair"
          :current-price="market.currentTicker.price"
          :avg-buy-price="avgBuyPrice"
          :instrument-rules="market.activePairRules"
          @refresh="refreshDataInBackground" />
      </div>

      <div v-else class="cup-empty-state">
        <strong>No CUP ranges</strong>
        <span>Load trade history for {{ activePair }} to build range buckets.</span>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useRouter } from 'vue-router'
import AppHeader from '~/components/AppHeader.vue'
import CupRangeCard from '~/components/Cup/CupRangeCard.vue'
import MarketAnalysis from '~/components/MarketAnalysis.vue'
import MarketTickerStats from '~/components/MarketTickerStats.vue'
import { useBybitWS } from '~/composables/useBybitWS'
import { useMarketAnalysis } from '~/composables/useMarketAnalysis'
import { useTradingProvider } from '~/services/api'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import type { StatData, TradeData } from '~/types'
import { UI_SIZE, UI_VARIANT } from '~/types/ui'
import {
  CUP_HISTORY_FILTER,
  DEFAULT_CUP_BUCKET_DAYS,
  POST_EXECUTION_REFRESH_DELAY_MS,
} from '~/utils/analysisConfig'
import { OrderSide } from '~/utils/constants'
import { buildCupRanges, CUP_RANGE_STATUS, type CupRangeStatus } from '~/utils/cupRangeModel'
import { isHttpStatusCode } from '~/utils/httpErrors'
import { formatAdaptivePrice, formatAdaptiveQty, formatSignedPercent } from '~/utils/numberFormat'
import { calculateStats } from '~/utils/statsCalculator'
import { VIRTUAL_SELL_PLAN_STORAGE_KEY, type SellStrategySettings } from '~/utils/virtualSellPlans'

const router = useRouter()
const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const virtualOrdersStore = useVirtualOrdersStore()
const provider = useTradingProvider()
const { orderUpdate } = useBybitWS()
const { rsi, ema20, ema50, atr, levels, currentPrice } = useMarketAnalysis()
const sellSettings = useLocalStorage<Record<string, SellStrategySettings>>(VIRTUAL_SELL_PLAN_STORAGE_KEY, {})

const loading = ref(false)
const trades = ref<TradeData[]>([])
const stats = ref<StatData[]>([])
const hasLoadedData = ref(false)
let postExecutionRefreshTimer: ReturnType<typeof setTimeout> | undefined

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
})

const activeTimeFilter = computed({
  get: () => market.activeTimeFilter,
  set: (val) => market.setActiveTimeFilter(val)
})

const buyStat = computed(() => stats.value.find(stat => stat.type === OrderSide.BUY))
const avgBuyPrice = computed(() => buyStat.value?.avgPrice ?? 0)
const bePrice = computed(() => buyStat.value?.bePrice ?? 0)

const virtualOrdersForPair = computed(() => {
  return virtualOrdersStore.orders[activePair.value] ?? []
})

const parseDaysFilter = (filter: string) => {
  const days = Number.parseInt(filter, 10)
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_CUP_BUCKET_DAYS
}

const cupBucketSizeDays = computed(() => parseDaysFilter(activeTimeFilter.value))

const cupRanges = computed(() => buildCupRanges({
  pair: activePair.value,
  trades: trades.value,
  realOrders: ordersStore.activeOrders,
  virtualOrders: virtualOrdersForPair.value,
  currentPrice: market.currentTicker.price,
  settingsByPair: sellSettings.value,
  bucketSizeDays: cupBucketSizeDays.value,
  suppressedVirtualOrderRows: virtualOrdersStore.sellPlanSuppressedRows[activePair.value] ?? {},
}))

const formatPrice = (value: number) => formatAdaptivePrice(value, market.activePairRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, market.activePairRules?.qtyStep)
const signedPercent = (value: number) => formatSignedPercent(value, 0)

const goTrade = (side: OrderSide) => {
  market.setActiveTab(side)
  router.push('/')
}

const scrollToRange = (id: string) => {
  document.getElementById(`cup-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const jumpClass = (status: CupRangeStatus) => {
  if (status === CUP_RANGE_STATUS.READY || status === CUP_RANGE_STATUS.PAID) return 'cup-jump-green'
  if (status === CUP_RANGE_STATUS.MISSING || status === CUP_RANGE_STATUS.ORPHAN) return 'cup-jump-red'
  if (status === CUP_RANGE_STATUS.CLOSED) return 'cup-jump-muted'
  return 'cup-jump-blue'
}

const refreshData = async ({ blocking = !hasLoadedData.value } = {}) => {
  if (!auth.isAuthenticated) return
  const pair = activePair.value
  if (blocking) loading.value = true

  try {
    const [rawTrades, activeOrders] = await Promise.all([
      provider.getTradeHistory(pair, CUP_HISTORY_FILTER),
      provider.getOrders(pair),
    ])

    if (pair !== activePair.value) return

    trades.value = rawTrades
    stats.value = calculateStats(rawTrades)
    ordersStore.setOrders(activeOrders)
    virtualOrdersStore.syncSellPlansFromTrades(pair, rawTrades, market.currentTicker.price)
    hasLoadedData.value = true
  } catch (error) {
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
      return
    }
    console.error('Failed to load CUP ranges:', error)
  } finally {
    if (blocking) loading.value = false
  }
}

const refreshDataInBackground = () => refreshData({ blocking: false })

const schedulePostExecutionRefresh = () => {
  if (!auth.isAuthenticated) return
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)

  postExecutionRefreshTimer = setTimeout(() => {
    postExecutionRefreshTimer = undefined
    refreshDataInBackground()
  }, POST_EXECUTION_REFRESH_DELAY_MS)
}

watch(orderUpdate, (update) => {
  if (!update) return
  if (['Filled', 'PartiallyFilled', 'Cancelled', 'Rejected', 'Deactivated'].includes(update.orderStatus)) {
    schedulePostExecutionRefresh()
  }
})

watch([() => market.activePair], () => refreshData({ blocking: true }))

onMounted(async () => {
  await provider.init()
  market.fetchAvailablePairs()
  if (auth.isAuthenticated) refreshData({ blocking: true })
})

onUnmounted(() => {
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)
  provider.destroy()
})
</script>

<style scoped>
.cup-page {
  min-height: 0;
}

.cup-main {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--ui-gap);
  overflow-y: auto;
  padding-right: 1px;
}

.cup-content {
  display: flex;
  min-height: 0;
  flex-direction: column;
  gap: var(--ui-gap-tight);
}

.cup-jump-row {
  display: grid;
  grid-auto-columns: 92px;
  grid-auto-flow: column;
  grid-auto-rows: 36px;
  height: 38px;
  min-height: 38px;
  max-height: 38px;
  align-items: stretch;
  gap: var(--ui-gap);
  overflow-x: auto;
  overflow-y: hidden;
  padding-bottom: 0;
  scrollbar-width: none;
}

.cup-jump-row::-webkit-scrollbar {
  display: none;
}

.cup-jump-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: auto auto;
  align-content: center;
  column-gap: 4px;
  row-gap: 2px;
  overflow: hidden;
  min-height: 36px;
  min-width: 92px;
  padding: 4px 7px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-bg-surface);
  text-align: left;
}

.cup-jump-card strong {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 900;
  line-height: 1;
}

.cup-jump-card span {
  display: block;
  grid-column: 1 / -1;
  grid-row: 2;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.cup-jump-card em {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  min-width: 0;
  color: var(--color-text-primary);
  font-size: 10px;
  font-style: normal;
  font-weight: 800;
  line-height: 1;
}

.cup-jump-green strong {
  color: var(--color-brand-green);
}

.cup-jump-red strong {
  color: var(--color-brand-red);
}

.cup-jump-blue strong {
  color: var(--color-brand-blue);
}

.cup-jump-muted strong {
  color: var(--color-text-dim);
}

.cup-loading,
.cup-empty-state {
  display: flex;
  min-height: 160px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--color-border-subtle);
  border-radius: 10px;
  color: var(--color-text-dim);
  font-size: 11px;
  font-weight: 700;
  text-align: center;
}

.cup-empty-state strong {
  color: var(--color-text-primary);
  font-size: 13px;
  text-transform: uppercase;
}
</style>
