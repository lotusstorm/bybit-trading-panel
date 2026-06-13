<template>
  <div class="ui-density-stack">
    <UICard :padding="false">
      <div class="ui-mode-switch">
        <UIButton
          :variant="activeTab === OrderSide.BUY ? UI_VARIANT.SUCCESS : UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="activeTab = OrderSide.BUY">
          Buy
        </UIButton>
        <UIButton
          :variant="activeTab === OrderSide.SELL ? UI_VARIANT.DANGER : UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="activeTab = OrderSide.SELL">
          Sell
        </UIButton>
        <UIButton
          :variant="UI_VARIANT.GHOST"
          :size="UI_SIZE.XS"
          class="ui-mode-button"
          @click="goCup">
          CUP
        </UIButton>
      </div>
    </UICard>
    <!-- Shared Header -->
    <AppHeader
      v-model:active-pair="activePair"
      v-model:active-filter="activeTimeFilter"
      :pinned-pairs="market.pinnedPairs"
      @unpin="market.unpinPair"
      @update:pinned-pairs="market.setPinnedPairs" />

    <!-- Dynamic Panels -->
    <main class="ui-density-main">
      <MarketTickerStats :ticker="market.currentTicker" :be-price="bePrice" />

      <MarketAnalysis
        :rsi="rsi"
        :ema20="ema20"
        :ema50="ema50"
        :atr="atr"
        :levels="levels"
        :current-price="currentPrice" />

      <TradeStats
        :buy-stats="buyStat"
        :sell-stats="sellStat"
        :realized-profit="totalProfit"
        :potential-profit="potentialProfit" />

      <TradeDecisionStrip
        :active-pair="activePair"
        :current-price="market.currentTicker.price"
        :be-price="bePrice"
        :avg-buy-price="avgBuyPrice"
        :net-coins="netCoins"
        :orders="ordersStore.activeOrders" />

      <BuyPanel
        v-if="activeTab === OrderSide.BUY"
        :ticker="market.currentTicker"
        :balance="balance"
        :orders="ordersStore.activeOrders"
        :active-pair="activePair"
        :net-coins="netCoins"
        :avg-buy-price="avgBuyPrice"
        :avg-sell-price="avgSellPrice"
        :instrument-rules="market.activePairRules" />
      <SellPanel
        v-else
        :ticker="market.currentTicker"
        :avg-buy-price="avgBuyPrice"
        :avg-sell-price="avgSellPrice"
        :orders="ordersStore.activeOrders"
        :active-pair="activePair"
        :net-coins="netCoins"
        :instrument-rules="market.activePairRules" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import BuyPanel from '~/components/BuyPanel.vue'
import SellPanel from '~/components/SellPanel.vue'
import TradeStats from '~/components/TradeStats.vue'
import TradeDecisionStrip from '~/components/TradeDecisionStrip.vue'
import MarketTickerStats from '~/components/MarketTickerStats.vue'
import MarketAnalysis from '~/components/MarketAnalysis.vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'
import type { StatData } from '~/types'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import { useBybitWS } from '~/composables/useBybitWS'
import { useMarketAnalysis } from '~/composables/useMarketAnalysis'
import { isHttpStatusCode } from '~/utils/httpErrors'
import { UI_VARIANT, UI_SIZE } from '~/types/ui'
import { POST_EXECUTION_REFRESH_DELAY_MS } from '~/utils/analysisConfig'

const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const virtualOrdersStore = useVirtualOrdersStore()
const provider = useTradingProvider()
const router = useRouter()
// Websockets
const { balanceUpdate, orderUpdate } = useBybitWS()
const { rsi, ema20, ema50, atr, levels, currentPrice } = useMarketAnalysis()

const stats = ref<StatData[]>([])
const balance = ref(0)
let postExecutionRefreshTimer: ReturnType<typeof setTimeout> | undefined

const activeTimeFilter = computed({
  get: () => market.activeTimeFilter,
  set: (val) => market.setActiveTimeFilter(val)
})
const activeTab = computed({
  get: () => market.activeTab,
  set: (val) => market.setActiveTab(val)
})


const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
})

const buyStat = computed(() => stats.value.find(s => s.type === OrderSide.BUY))
const sellStat = computed(() => stats.value.find(s => s.type === OrderSide.SELL))

const avgBuyPrice = computed(() => {
  return buyStat.value?.avgPrice || 0
})

const avgSellPrice = computed(() => {
  return sellStat.value?.avgPrice || 0
})

const bePrice = computed(() => {
  return buyStat.value?.bePrice || 0
})

const netCoins = computed(() => {
  const totalBought = buyStat.value?.coins || 0
  const totalSold = sellStat.value?.coins || 0
  return Math.max(0, totalBought - totalSold)
})

const potentialProfit = computed(() => {
  if (netCoins.value > 0) {
    return netCoins.value * (market.currentTicker.price - avgBuyPrice.value)
  }

  return 0;
})

const totalProfit = computed(() => {
  return (sellStat.value?.coins || 0) * (sellStat.value?.avgPrice || 0) - (sellStat.value?.coins || 0) * (buyStat.value?.avgPrice || 0)
})

// Removed local unpinPair

const refreshStats = async () => {
  if (!auth.isAuthenticated) return
  try {
    stats.value = await provider.getStats(activePair.value, activeTimeFilter.value)
  } catch (err) {
    if (isHttpStatusCode(err, 401)) {
      auth.logout()
      return
    }

    console.error('Failed to refresh stats:', err)
  }
}

const refreshData = async () => {
  if (!auth.isAuthenticated) return

  try {
    const pair = activePair.value
    // Initial fetch for non-ws data or first sync
    const [s, o, b, trades] = await Promise.all([
      provider.getStats(pair, activeTimeFilter.value),
      provider.getOrders(pair),
      provider.getBalance('USDT'),
      provider.getTradeHistory(pair, activeTimeFilter.value)
    ])
    stats.value = s
    ordersStore.setOrders(o)
    balance.value = b
    virtualOrdersStore.syncSellPlansFromTrades(pair, trades, market.currentTicker.price)
  } catch (err) {
    if (isHttpStatusCode(err, 401)) {
      auth.logout()
      return
    }

    console.error('Failed to load API data:', err)
  }
}

const schedulePostExecutionRefresh = () => {
  if (!auth.isAuthenticated) return
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)

  postExecutionRefreshTimer = setTimeout(() => {
    postExecutionRefreshTimer = undefined
    refreshData()
  }, POST_EXECUTION_REFRESH_DELAY_MS)
}

const isExecutionStatus = (status?: string) => {
  return status === 'Filled' || status === 'PartiallyFilled'
}

const goCup = () => {
  router.push('/cup')
}

// Listen for WS balance updates
watch(balanceUpdate, (update) => {
  if (update) {
    if (update.coin === 'USDT') {
      balance.value = update.walletBalance
    }
    // When balance changes, it's a good time to refresh stats too
    refreshStats()
    schedulePostExecutionRefresh()
  }
})

// Listen for WS order updates to refresh stats
watch(orderUpdate, (update) => {
  if (update) {
    refreshStats()
    if (isExecutionStatus(update.orderStatus)) {
      schedulePostExecutionRefresh()
    }
  }
})

watch([() => market.activePair, activeTimeFilter], refreshData)

onMounted(async () => {
  await provider.init()
  market.fetchAvailablePairs()
  if (auth.isAuthenticated) refreshData()
})

onUnmounted(() => {
  if (postExecutionRefreshTimer) clearTimeout(postExecutionRefreshTimer)
  provider.destroy()
})
</script>
