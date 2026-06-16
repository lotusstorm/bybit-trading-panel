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

    <MarketTickerStats :ticker="market.currentTicker" :be-price="bePrice" />

    <MarketAnalysis
      :rsi="rsi"
      :ema20="ema20"
      :ema50="ema50"
      :atr="atr"
      :levels="levels"
      :current-price="currentPrice" />

    <main ref="cupMainRef" class="cup-main custom-scrollbar">
      <UIStatBar
        class="gap-1 p-1!"
        :class="cappedVirtualQty > 0 ? '!border-brand-red/60' : ''">
        <UIStatItem
          :label="`${baseCoin} wallet`"
          :value="baseBalance === null ? '...' : formatQty(baseBalance)"
          :align="UI_ALIGN.LEFT"
          value-class="text-text-primary"
          title="Баланс базовой монеты на счете. Для SOL/USDT это SOL, для BTC/USDT это BTC." />
        <UIStatItem
          label="Real Lock"
          :value="formatQty(realSellOrderQty)"
          value-class="text-text-primary"
          divider
          title="Объем монеты, уже занятый реальными активными sell orders." />
        <UIStatItem
          label="Virtual OK"
          :value="formatQty(activeVirtualRowQty)"
          value-class="text-text-primary"
          divider
          title="Часть virtual sell plan, которую можно безопасно превратить в реальные sell orders с учетом текущего баланса." />
        <UIStatItem
          label="Capped"
          :value="formatQty(cappedVirtualQty)"
          :value-class="cappedVirtualQty > 0 ? 'text-brand-red' : 'text-brand-green'"
          divider
          title="Virtual sell plan, который не покрыт доступным объемом монеты после реальных sell orders." />
        <UIStatItem
          label="Free"
          :value="baseBalance === null ? '...' : formatQty(freeAfterPlanQty)"
          :value-class="freeAfterPlanQty > 0 ? 'text-brand-green' : 'text-text-primary'"
          divider
          title="Остаток базовой монеты после реальных sell orders и активной части virtual sell plan." />
      </UIStatBar>

      <div v-if="loading" class="cup-loading">Loading CUP ranges...</div>

      <div v-else-if="cupRanges.length > 0" class="cup-content">
        <nav ref="cupJumpRowRef" class="cup-jump-row custom-scrollbar" aria-label="CUP ranges">
          <button
            v-for="range in cupRanges"
            :key="`${activePair}:${activeTimeFilter}:${range.id}`"
            type="button"
            class="cup-jump-card"
            :class="jumpClass(range)"
            :title="jumpTitle(range)"
            @click="scrollToRange(range.id)">
            <strong>{{ jumpPrimaryValue(range) }}</strong>
            <span>{{ range.label }}</span>
            <em>{{ jumpQtyPair(range) }}</em>
          </button>
        </nav>

        <CupRangeCard
          v-for="range in cupRanges"
          :key="`${activePair}:${activeTimeFilter}:${range.id}`"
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
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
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
import type { OrderData, StatData, TradeData } from '~/types'
import { UI_ALIGN, UI_SIZE, UI_VARIANT } from '~/types/ui'
import {
  CUP_HISTORY_FILTER,
  DEFAULT_CUP_BUCKET_DAYS,
  POST_EXECUTION_REFRESH_DELAY_MS,
} from '~/utils/analysisConfig'
import { OrderSide } from '~/utils/constants'
import { buildCupRanges, CUP_RANGE_STATUS, type CupRangeBucket } from '~/utils/cupRangeModel'
import { isHttpStatusCode } from '~/utils/httpErrors'
import { formatAdaptivePrice, formatAdaptiveQty, formatSignedPercent, trimFixed } from '~/utils/numberFormat'
import { calculateStats } from '~/utils/statsCalculator'
import { VIRTUAL_SELL_PLAN_STORAGE_KEY, type SellStrategySettings } from '~/utils/virtualSellPlans'

const router = useRouter()
const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const virtualOrdersStore = useVirtualOrdersStore()
const provider = useTradingProvider()
const { balanceUpdate, orderUpdate } = useBybitWS()
const { rsi, ema20, ema50, atr, levels, currentPrice } = useMarketAnalysis()
const sellSettings = useLocalStorage<Record<string, SellStrategySettings>>(VIRTUAL_SELL_PLAN_STORAGE_KEY, {})

const loading = ref(false)
const trades = ref<TradeData[]>([])
const stats = ref<StatData[]>([])
const baseBalance = ref<number | null>(null)
const cupMainRef = ref<HTMLElement | null>(null)
const cupJumpRowRef = ref<HTMLElement | null>(null)
const hasLoadedData = ref(false)
let postExecutionRefreshTimer: ReturnType<typeof setTimeout> | undefined
let refreshRequestId = 0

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
const baseCoin = computed(() => market.activePairRules?.baseCoin ?? activePair.value.split('/')[0] ?? '')

const virtualOrdersForPair = computed(() => {
  return virtualOrdersStore.orders[activePair.value] ?? []
})

const realSellOrderQty = computed(() => {
  return ordersStore.activeOrders
    .filter(order => order.type === OrderSide.SELL)
    .reduce((sum, order) => sum + order.qty, 0)
})

const activeVirtualRowQty = computed(() => {
  return cupRanges.value.reduce((sum, range) => {
    return sum + range.rows
      .filter(row => row.kind === 'virtual')
      .reduce((rowSum, row) => rowSum + row.qty, 0)
  }, 0)
})

const cappedVirtualQty = computed(() => {
  return cupRanges.value.reduce((sum, range) => sum + range.cappedVirtualQty, 0)
})

const freeAfterPlanQty = computed(() => {
  if (baseBalance.value === null) return 0
  return Math.max(0, baseBalance.value - realSellOrderQty.value - activeVirtualRowQty.value)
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
  baseWalletQty: baseBalance.value ?? undefined,
}))

const buildCupPlanEntryPrices = (
  pair: string,
  rawTrades: TradeData[],
  activeOrders: OrderData[],
  loadedBaseBalance: number | null
) => {
  const planRanges = buildCupRanges({
    pair,
    trades: rawTrades,
    realOrders: activeOrders,
    virtualOrders: [],
    currentPrice: market.currentTicker.price,
    settingsByPair: sellSettings.value,
    bucketSizeDays: cupBucketSizeDays.value,
    baseWalletQty: loadedBaseBalance ?? undefined,
  })
  const entryPrices: Record<string, number> = {}

  for (const range of planRanges) {
    if (range.avgBuyPrice <= 0) continue

    for (const row of range.rows) {
      if (!row.sourceOrderId) continue
      entryPrices[row.sourceOrderId] = row.planEntryPrice ?? range.avgBuyPrice
    }
  }

  return entryPrices
}

const formatPrice = (value: number) => formatAdaptivePrice(value, market.activePairRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, market.activePairRules?.qtyStep)
const signedPercent = (value: number) => formatSignedPercent(value, 0)
const jumpQty = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1) return trimFixed(value, 2)
  if (value >= 0.1) return trimFixed(value, 2)
  if (value >= 0.01) return trimFixed(value, 3)
  if (value >= 0.001) return trimFixed(value, 3)
  return '<0.001'
}

const jumpClosedRoiPct = (range: CupRangeBucket) => {
  if (range.buyCost <= 0) return 0
  return range.totalPnl / range.buyCost * 100
}

const isClosedRange = (range: CupRangeBucket) => range.status === CUP_RANGE_STATUS.CLOSED || range.openQty <= 0

const jumpPrimaryPct = (range: CupRangeBucket) => {
  return isClosedRange(range) ? jumpClosedRoiPct(range) : range.distanceToBreakEvenPct
}

const jumpPrimaryValue = (range: CupRangeBucket) => signedPercent(jumpPrimaryPct(range))

const jumpQtyPair = (range: CupRangeBucket) => `${jumpQty(range.buyQty)}/${jumpQty(range.sellQty)}`

const jumpTitle = (range: CupRangeBucket) => {
  const primaryLabel = isClosedRange(range) ? 'ROI закрытия' : 'до BE'
  return [
    `Скролл к стакану ${range.label}`,
    `${primaryLabel}: ${jumpPrimaryValue(range)}`,
    `куплено/продано: ${formatQty(range.buyQty)} / ${formatQty(range.sellQty)}`,
    `BE ${formatPrice(range.breakEvenPrice)}, open ${formatQty(range.openQty)}`,
  ].join(' · ')
}

const goTrade = (side: OrderSide) => {
  market.setActiveTab(side)
  router.push('/')
}

const scrollToRange = (id: string) => {
  document.getElementById(`cup-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const resetCupScroll = () => {
  void nextTick(() => {
    if (cupJumpRowRef.value) cupJumpRowRef.value.scrollLeft = 0
    if (cupMainRef.value) cupMainRef.value.scrollTop = 0
  })
}

const clearCupSnapshot = () => {
  trades.value = []
  stats.value = []
  baseBalance.value = null
  ordersStore.setOrders([])
}

const jumpClass = (range: CupRangeBucket) => {
  if (isClosedRange(range)) {
    const roi = jumpClosedRoiPct(range)
    if (roi > 0) return 'cup-jump-green'
    if (roi < 0) return 'cup-jump-red'
    return 'cup-jump-muted'
  }

  if (range.status === CUP_RANGE_STATUS.READY || range.status === CUP_RANGE_STATUS.PAID) return 'cup-jump-green'
  if (range.status === CUP_RANGE_STATUS.MISSING || range.status === CUP_RANGE_STATUS.CAPPED || range.status === CUP_RANGE_STATUS.ORPHAN) return 'cup-jump-red'
  return 'cup-jump-blue'
}

const fetchBaseBalance = async (pair: string) => {
  const coin = market.availablePairRules[pair]?.baseCoin ?? pair.split('/')[0] ?? ''
  if (!coin) return null

  try {
    return await provider.getBalance(coin)
  } catch (error) {
    console.error(`Failed to load ${coin} balance:`, error)
    return null
  }
}

const refreshData = async ({ blocking = !hasLoadedData.value } = {}) => {
  if (!auth.isAuthenticated) return
  const pair = activePair.value
  const requestId = ++refreshRequestId
  if (blocking) loading.value = true

  try {
    const [rawTrades, activeOrders, loadedBaseBalance] = await Promise.all([
      provider.getTradeHistory(pair, CUP_HISTORY_FILTER),
      provider.getOrders(pair),
      fetchBaseBalance(pair),
    ])

    if (requestId !== refreshRequestId || pair !== activePair.value) return

    trades.value = rawTrades
    stats.value = calculateStats(rawTrades)
    ordersStore.setOrders(activeOrders)
    baseBalance.value = loadedBaseBalance
    virtualOrdersStore.syncSellPlansFromTrades(pair, rawTrades, market.currentTicker.price, {
      entryPriceBySourceOrderId: buildCupPlanEntryPrices(pair, rawTrades, activeOrders, loadedBaseBalance),
    })
    hasLoadedData.value = true
  } catch (error) {
    if (requestId !== refreshRequestId) return
    if (isHttpStatusCode(error, 401)) {
      auth.logout()
      return
    }
    console.error('Failed to load CUP ranges:', error)
  } finally {
    if (blocking && requestId === refreshRequestId) loading.value = false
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

watch(balanceUpdate, (update) => {
  if (!update || update.coin !== baseCoin.value) return
  baseBalance.value = update.walletBalance
})

watch([() => market.activePair], () => {
  clearCupSnapshot()
  resetCupScroll()
  refreshData({ blocking: true })
})

watch(activeTimeFilter, resetCupScroll)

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
  grid-auto-columns: 82px;
  grid-auto-flow: column;
  grid-auto-rows: 42px;
  height: 44px;
  min-height: 44px;
  max-height: 44px;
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
  grid-template-rows: auto auto auto;
  align-content: center;
  row-gap: 2px;
  overflow: hidden;
  min-height: 42px;
  min-width: 82px;
  padding: 4px 6px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-bg-surface);
  text-align: left;
}

.cup-jump-card strong {
  grid-row: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 11px;
  font-weight: 900;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cup-jump-card span {
  display: block;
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
  grid-row: 3;
  min-width: 0;
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: 9px;
  font-style: normal;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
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
