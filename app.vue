<template>
  <div
    class="w-[470px] min-h-[600px] bg-bg-dark text-text-primary px-2 py-3 font-sans select-none border border-[#2a2a2a] overflow-x-hidden flex flex-col relative">

    <!-- Login Overlay -->
    <div v-if="!auth.isAuthenticated"
      class="absolute inset-0 z-[100] bg-bg-dark/95 flex flex-col items-center justify-center p-8 backdrop-blur-sm">
      <div class="w-full max-w-[280px] bg-[#1a1a1a] border border-[#2a2a2a] p-6 rounded-lg shadow-2xl">
        <h2 class="text-lg font-bold mb-4 text-center">Authorization</h2>
        <input v-model="loginPassword" type="password" placeholder="Master Password" @keyup.enter="handleLogin"
          class="w-full bg-bg-dark border border-[#333] px-3 py-2 rounded mb-3 text-sm focus:border-brand-green outline-none" />
        <button @click="handleLogin"
          class="w-full bg-brand-green hover:bg-brand-green/80 text-white font-bold py-2 rounded text-sm transition-colors">
          Login
        </button>
        <p v-if="loginError" class="mt-3 text-[11px] text-brand-red text-center">{{ loginError }}</p>
      </div>
    </div>

    <div class="flex justify-between items-center z-50 relative gap-2">
      <PairSelector v-model:activePair="activePair" v-model:pinnedPairs="pinnedPairs" />

      <!-- Buy/Sell Toggle -->
      <div class="flex bg-[#1a1a1a] p-0.5 rounded-md border border-[#2a2a2a]">
        <button @click="activeTab = OrderSide.BUY"
          class="px-3 py-1 text-[10px] font-bold uppercase rounded transition-all"
          :class="activeTab === OrderSide.BUY ? 'bg-brand-green text-white shadow-sm' : 'text-text-secondary hover:text-white'">
          Buy
        </button>
        <button @click="activeTab = OrderSide.SELL"
          class="px-3 py-1 text-[10px] font-bold uppercase rounded transition-all"
          :class="activeTab === OrderSide.SELL ? 'bg-brand-red text-white shadow-sm' : 'text-text-secondary hover:text-white'">
          Sell
        </button>
      </div>

      <TimeFilters v-model:activeFilter="activeTimeFilter" />
    </div>

    <!-- Pinned Pairs -->
    <TabsPinned :pinned="pinnedPairs" :activePair="activePair" @update:activePair="activePair = $event"
      @unpin="unpinPair" />

    <!-- Dynamic Panels -->
    <div class="mt-4 flex-grow overflow-y-auto pr-1 custom-scrollbar">
      <BuyPanel v-if="activeTab === OrderSide.BUY" :ticker="market.currentTicker" :balance="balance"
        :orders="ordersStore.activeOrders" :activePair="activePair" :netCoins="netCoins" :stats="buyStat || null" />
      <SellPanel v-else :ticker="market.currentTicker" :bePrice="bePrice" :coinBalance="coinBalance"
        :coinSymbol="coinSymbol" :totalProfit="totalProfit" :potentialProfit="potentialProfit"
        :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice" :orders="ordersStore.activeOrders"
        :activePair="activePair" :netCoins="netCoins" :stats="sellStat || null" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import BuyPanel from '~/components/BuyPanel.vue'
import SellPanel from '~/components/SellPanel.vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide, type TimeFilter, TIME_FILTERS } from '~/utils/constants'
import type { StatData } from '~/types'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useBybitWS } from '~/composables/useBybitWS'

const auth = useAuthStore()
const market = useMarketStore()
const ordersStore = useOrdersStore()
const provider = useTradingProvider()
// Websockets
const { balanceUpdate, orderUpdate } = useBybitWS()

const stats = ref<StatData[]>([])
const balance = ref(0)
const coinBalance = ref(0)

const activeTimeFilter = ref<TimeFilter>(TIME_FILTERS[1])
const activeTab = ref(OrderSide.BUY)
const pinnedPairs = ref(['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'])

const loginPassword = ref('')
const loginError = ref('')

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
    return ((sellStat.value?.amount || 0) + netCoins.value * market.currentTicker.price) - (buyStat.value?.amount || 0) || 0
  }

  return 0;
})

const totalProfit = computed(() => {
  return (sellStat.value?.coins || 0) * (sellStat.value?.avgPrice || 0) - (sellStat.value?.coins || 0) * (buyStat.value?.avgPrice || 0)
})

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

const unpinPair = (pair: string) => {
  pinnedPairs.value = pinnedPairs.value.filter(p => p !== pair)
}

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

.custom-scrollbar::-webkit-scrollbar {
  width: 3px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #333;
  border-radius: 10px;
}

.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background: #444;
}
</style>
