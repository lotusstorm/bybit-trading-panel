<template>
  <div class="w-[470px] min-h-[600px] bg-bg-dark text-text-primary px-2 py-3 font-sans select-none border border-[#2a2a2a] overflow-x-hidden flex flex-col">
    <!-- Header: Pair Selector & Time Filters -->
    <div class="flex justify-between items-center z-50 relative gap-2">
      <PairSelector v-model:activePair="activePair" v-model:pinnedPairs="pinnedPairs" />
      <TimeFilters v-model:activeFilter="activeTimeFilter" />
    </div>

    <!-- Pinned Pairs -->
    <TabsPinned 
      :pinned="pinnedPairs" 
      :activePair="activePair" 
      @update:activePair="activePair = $event" 
      @unpin="unpinPair" 
    />
    
    <!-- Ticker Info -->
    <TickerPanel 
      v-model:activeTab="activeTab" 
      :ticker="ticker" 
      :balance="balance"
      :bePrice="bePrice"
    />
    
    <!-- Stats Table -->
    <StatsTable :stats="stats" />
    
    <!-- OrdersList -->
    <OrdersList 
      :orders="orders" 
      :avgBuyPrice="avgBuyPrice" 
      :avgSellPrice="avgSellPrice" 
      :activeTab="activeTab"
      :netCoins="netCoins"
      :activePair="activePair"
      @order-updated="refreshData"
      @cancel="handleCancelOrder"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useTradingProvider } from './services/api'
import type { TickerData, StatData, OrderData } from './types'


const activePair = ref('SOL/USDT')
const activeTimeFilter = ref<TimeFilter>('180d')
const activeTab = ref<OrderSide>(OrderSide.SELL)

const pinnedPairs = ref(['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'])

const unpinPair = (pair: string) => {
  pinnedPairs.value = pinnedPairs.value.filter(p => p !== pair)
}

// Инициализация API Провайдера
const provider = useTradingProvider()

const ticker = ref<TickerData>({
  price: '0.00',
  priceUsd: '0.00',
  change24h: '0.00%',
  high24h: '0.00',
  low24h: '0.00'
})

const stats = ref<StatData[]>([])
const orders = ref<OrderData[]>([])
const balance = ref('0.00')

const refreshData = async () => {
  try {
    const pair = activePair.value
    ticker.value = await provider.getTicker(pair)
    stats.value = await provider.getStats(pair, activeTimeFilter.value)
    orders.value = await provider.getOrders(pair)
    balance.value = await provider.getBalance('USDT')
  } catch (err) {
    console.error('Failed to load API data:', err)
  }
}

const handleCancelOrder = async (id: string) => {
  if (confirm('Cancel order?')) {
    const success = await provider.cancelOrder(activePair.value, id)
    if (success) await refreshData()
  }
}

watch([activePair, activeTimeFilter, activeTab], refreshData)

onMounted(async () => {
  await provider.init()
  await refreshData()
})

onUnmounted(() => {
  provider.destroy()
})

const avgBuyPrice = computed(() => {
  const stat = stats.value.find(s => s.type === OrderSide.BUY)
  return stat ? parseFloat(stat.avgPrice) : 0
})

const avgSellPrice = computed(() => {
  const stat = stats.value.find(s => s.type === OrderSide.SELL)
  return stat ? parseFloat(stat.avgPrice) : 0
})

const bePrice = computed(() => {
  const stat = stats.value.find(s => s.type === OrderSide.BUY)
  return stat?.bePrice || '0.00'
})

const netCoins = computed(() => {
  const buyStat = stats.value.find(s => s.type === OrderSide.BUY)
  const sellStat = stats.value.find(s => s.type === OrderSide.SELL)
  const totalBought = buyStat?.coins || 0
  const totalSold = sellStat?.coins || 0
  return Math.max(0, totalBought - totalSold)
})
</script>

<style>
/* Global scrollbar styling for the extension */
body {
  margin: 0;
  padding: 0;
  background-color: #121212;
}

/* Ensure body width matches typical extension side panel size */
#__nuxt {
  display: flex;
  justify-content: center;
}
</style>
