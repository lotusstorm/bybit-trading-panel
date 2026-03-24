<template>
  <div class="flex flex-col gap-2 relative h-full">
    <!-- Main Header -->
    <header class="z-50 flex flex-col gap-2">
      <div class="flex justify-between items-center gap-2">
        <PairSelector v-model:activePair="activePair" v-model:pinnedPairs="market.pinnedPairs" />
        <!-- Buy/Sell Toggle (Refined) -->
        <div class="flex bg-bg-surface p-0.9 rounded-[8px] border border-border-subtle">
          <button @click="activeTab = OrderSide.BUY"
            class="px-3 py-1.5 text-[10px] font-bold uppercase rounded-[6px] transition-all duration-200"
            :class="activeTab === OrderSide.BUY ? 'bg-brand-green text-white' : 'text-text-dim hover:text-text-dim'">
            Buy
          </button>
          <button @click="activeTab = OrderSide.SELL"
            class="px-3 py-1.5 text-[10px] font-bold uppercase rounded-[6px] transition-all duration-200"
            :class="activeTab === OrderSide.SELL ? 'bg-brand-red text-white' : 'text-text-dim hover:text-text-dim'">
            Sell
          </button>
        </div>

        <TimeFilters v-model:activeFilter="activeTimeFilter" />

        <!-- Navigation to Analysis -->
        <button @click="router.push('/analysis')"
          class="bg-bg-surface-hover text-text-muted hover:text-text-primary p-1.5 rounded-[8px] transition-colors border border-border-subtle"
          title="History Analysis">
          <LucideLineChart class="w-4 h-4" />
        </button>
      </div>

      <!-- Pinned Pairs (Modernized) -->
      <TabsPinned :pinned="market.pinnedPairs" :activePair="activePair" @update:activePair="activePair = $event"
        @unpin="market.unpinPair" />
    </header>

    <!-- Dynamic Panels -->
    <main class="flex flex-col gap-2">
      <WalletStats :usdtTotal="balance" :coinTotal="coinBalance" :orders="ordersStore.activeOrders"
        :coinSymbol="coinSymbol" />
      <MarketTickerStats :ticker="market.currentTicker" :bePrice="bePrice" />
      <MarketAnalysis :rsi="rsi" :ema20="ema20" :ema50="ema50" :atr="atr" :levels="levels"
        :currentPrice="currentPrice" />
      <TradeStats :buyStats="buyStat" :sellStats="sellStat" :realizedProfit="totalProfit"
        :potentialProfit="potentialProfit" />

      <BuyPanel v-if="activeTab === OrderSide.BUY" :ticker="market.currentTicker" :balance="balance"
        :orders="ordersStore.activeOrders" :activePair="activePair" :netCoins="netCoins" :avgBuyPrice="avgBuyPrice"
        :avgSellPrice="avgSellPrice" />
      <SellPanel v-else :ticker="market.currentTicker" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
        :orders="ordersStore.activeOrders" :activePair="activePair" :netCoins="netCoins" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import BuyPanel from '~/components/BuyPanel.vue'
import SellPanel from '~/components/SellPanel.vue'
import TradeStats from '~/components/TradeStats.vue'
import MarketTickerStats from '~/components/MarketTickerStats.vue'
import WalletStats from '~/components/WalletStats.vue'
import MarketAnalysis from '~/components/MarketAnalysis.vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide, type TimeFilter, TIME_FILTERS } from '~/utils/constants'
import type { StatData } from '~/types'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useBybitWS } from '~/composables/useBybitWS'
import { useMarketAnalysis } from '~/composables/useMarketAnalysis'

const router = useRouter()
const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const provider = useTradingProvider()
// Websockets
const { balanceUpdate, orderUpdate } = useBybitWS()
const { rsi, ema20, ema50, atr, levels, currentPrice } = useMarketAnalysis()

const stats = ref<StatData[]>([])
const balance = ref(0)
const coinBalance = ref(0)

const activeTimeFilter = ref<TimeFilter>(TIME_FILTERS[1])
const activeTab = ref(OrderSide.BUY)


const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
})

const coinSymbol = computed(() => {
  return activePair.value?.split('/')[0] || ''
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
    console.error('Failed to refresh stats:', err)
  }
}

const refreshData = async () => {
  if (!auth.isAuthenticated) return

  try {
    const pair = activePair.value
    // Initial fetch for non-ws data or first sync
    const [s, o, b, cb] = await Promise.all([
      provider.getStats(pair, activeTimeFilter.value),
      provider.getOrders(pair),
      provider.getBalance('USDT'),
      provider.getBalance(coinSymbol.value)
    ])
    stats.value = s
    ordersStore.setOrders(o)
    balance.value = b
    coinBalance.value = cb
  } catch (err) {
    console.error('Failed to load API data:', err)
    if ((err as any).statusCode === 401) auth.logout()
  }
}

// Listen for WS balance updates
watch(balanceUpdate, (update) => {
  if (update) {
    if (update.coin === 'USDT') {
      balance.value = update.walletBalance
    } else if (update.coin === coinSymbol.value) {
      coinBalance.value = update.walletBalance
    }
    // When balance changes, it's a good time to refresh stats too
    refreshStats()
  }
})

// Listen for WS order updates to refresh stats
watch(orderUpdate, (update) => {
  if (update) {
    refreshStats()
  }
})

watch([() => market.activePair, activeTimeFilter], refreshData)

onMounted(async () => {
  await provider.init()
  market.fetchAvailablePairs()
  if (auth.isAuthenticated) refreshData()
})

onUnmounted(() => {
  provider.destroy()
})
</script>
