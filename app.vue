<template>
  <div class="w-[470px] min-h-[600px] bg-bg-dark text-text-primary px-2 py-3 font-sans select-none border border-[#2a2a2a] overflow-x-hidden flex flex-col relative">
    
    <!-- Login Overlay -->
    <div v-if="!auth.isAuthenticated" class="absolute inset-0 z-[100] bg-bg-dark/95 flex flex-col items-center justify-center p-8 backdrop-blur-sm">
      <div class="w-full max-w-[280px] bg-[#1a1a1a] border border-[#2a2a2a] p-6 rounded-lg shadow-2xl">
        <h2 class="text-lg font-bold mb-4 text-center">Authorization</h2>
        <input 
          v-model="loginPassword" 
          type="password" 
          placeholder="Master Password" 
          @keyup.enter="handleLogin"
          class="w-full bg-bg-dark border border-[#333] px-3 py-2 rounded mb-3 text-sm focus:border-brand-green outline-none"
        />
        <button 
          @click="handleLogin"
          class="w-full bg-brand-green hover:bg-brand-green/80 text-white font-bold py-2 rounded text-sm transition-colors"
        >
          Login
        </button>
        <p v-if="loginError" class="mt-3 text-[11px] text-brand-red text-center">{{ loginError }}</p>
      </div>
    </div>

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
      :ticker="market.currentTicker" 
      :balance="balance"
      :bePrice="bePrice"
    />
    
    <!-- Stats Table -->
    <StatsTable :stats="stats" />
    
    <!-- OrdersList -->
    <OrdersList 
      :orders="ordersStore.activeOrders" 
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
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useTradingProvider } from './services/api'
import { OrderSide } from './utils/constants'
import type { TickerData, StatData, OrderData } from './types'
import { useAuthStore } from './stores/auth'
import { useMarketStore } from './stores/market'
import { useOrdersStore } from './stores/orders'
import { useBybitWS } from './composables/useBybitWS'

const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const provider = useTradingProvider()

const activePair = ref('SOL/USDT')
const activeTimeFilter = ref<TimeFilter>('180d')
const activeTab = ref(OrderSide.SELL)
const pinnedPairs = ref(['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'])

const loginPassword = ref('')
const loginError = ref('')

const handleLogin = async () => {
  try {
    const res = await $fetch<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { password: loginPassword.value }
    })
    auth.setToken(res.token)
    loginError.value = ''
    refreshData()
  } catch (e: any) {
    loginError.value = e.statusMessage || 'Login failed'
  }
}

// Websockets
const { status: wsStatus } = useBybitWS()

const stats = ref<StatData[]>([])
const balance = ref('0.00')

const unpinPair = (pair: string) => {
  pinnedPairs.value = pinnedPairs.value.filter(p => p !== pair)
}

const refreshData = async () => {
  if (!auth.isAuthenticated) return
  
  try {
    const pair = activePair.value
    // Initial fetch for non-ws data or first sync
    const [t, s, o, b] = await Promise.all([
      provider.getTicker(pair),
      provider.getStats(pair, activeTimeFilter.value),
      provider.getOrders(pair),
      provider.getBalance('USDT')
    ])
    market.updateTicker(t)
    stats.value = s
    ordersStore.setOrders(o)
    balance.value = b
  } catch (err) {
    console.error('Failed to load API data:', err)
    if ((err as any).statusCode === 401) auth.logout()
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
  if (auth.isAuthenticated) refreshData()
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
