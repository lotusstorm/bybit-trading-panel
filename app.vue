<template>
  <div
    class="w-[470px] min-h-[600px] bg-bg-dark text-text-primary px-3 py-4 font-sans select-none border border-border-strong overflow-x-hidden flex flex-col relative shadow-2xl">

    <!-- Login Overlay -->
    <div v-if="!auth.isAuthenticated"
      class="absolute inset-0 z-[100] bg-bg-dark/95 flex flex-col items-center justify-center p-8 backdrop-blur-xl">
      <div
        class="w-full max-w-[280px] bg-bg-surface border border-border-strong p-8 rounded-[12px] shadow-2xl glass-border">
        <div class="flex flex-col items-center mb-6">
          <div class="w-12 h-12 bg-brand-green/10 rounded-full flex items-center justify-center mb-3">
            <LucideShieldCheck class="w-6 h-6 text-brand-green" />
          </div>
          <h2 class="text-lg font-bold">Terminal Login</h2>
          <p class="text-xs text-text-dim text-center mt-1">Authorized access only</p>
        </div>

        <input v-model="loginPassword" type="password" placeholder="Master Password" @keyup.enter="handleLogin"
          class="w-full bg-bg-dark border border-border-strong px-4 py-2.5 rounded-[8px] mb-4 text-sm focus:border-brand-green outline-none transition-all placeholder:text-text-dim/50" />

        <button @click="handleLogin"
          class="w-full bg-brand-green hover:bg-brand-green/80 text-white font-bold py-2.5 rounded-[8px] text-sm transition-all active:scale-[0.98] shadow-lg shadow-brand-green/20">
          Unlock Terminal
        </button>
        <p v-if="loginError" class="mt-4 text-[11px] text-brand-red text-center font-medium">{{ loginError }}</p>
      </div>
    </div>

    <!-- Main Header -->
    <header class="z-50 relative space-y-2">
      <div class="flex justify-between items-center gap-2">
        <PairSelector v-model:activePair="activePair" v-model:pinnedPairs="pinnedPairs" />

        <!-- Buy/Sell Toggle (Refined) -->
        <div class="flex bg-bg-surface p-0.9 rounded-[8px] border border-border-subtle shadow-inner">
          <button @click="activeTab = OrderSide.BUY"
            class="px-5 py-1.5 text-[10px] font-bold uppercase rounded-[6px] transition-all duration-200"
            :class="activeTab === OrderSide.BUY ? 'bg-brand-green text-white shadow-lg shadow-brand-green/20' : 'text-text-dim hover:text-text-secondary'">
            Buy
          </button>
          <button @click="activeTab = OrderSide.SELL"
            class="px-5 py-1.5 text-[10px] font-bold uppercase rounded-[6px] transition-all duration-200"
            :class="activeTab === OrderSide.SELL ? 'bg-brand-red text-white shadow-lg shadow-brand-red/20' : 'text-text-dim hover:text-text-secondary'">
            Sell
          </button>
        </div>

        <TimeFilters v-model:activeFilter="activeTimeFilter" />
      </div>

      <!-- Pinned Pairs (Modernized) -->
      <TabsPinned :pinned="pinnedPairs" :activePair="activePair" @update:activePair="activePair = $event"
        @unpin="unpinPair" />
    </header>

    <!-- Dynamic Panels -->
    <main class="mt-2 flex-grow overflow-y-auto pr-1 custom-scrollbar">
      <BuyPanel v-if="activeTab === OrderSide.BUY" :ticker="market.currentTicker" :balance="balance"
        :orders="ordersStore.activeOrders" :activePair="activePair" :netCoins="netCoins" :bePrice="bePrice"
        :coinSymbol="coinSymbol" :coinBalance="coinBalance">
        <template #stats>
          <TradeStats :buyStats="buyStat" :sellStats="sellStat" :realizedProfit="totalProfit"
            :potentialProfit="potentialProfit" :priceDiff="priceDiff" />
        </template>
      </BuyPanel>
      <SellPanel v-else :ticker="market.currentTicker" :bePrice="bePrice" :coinBalance="coinBalance"
        :coinSymbol="coinSymbol" :totalProfit="totalProfit" :potentialProfit="potentialProfit"
        :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice" :orders="ordersStore.activeOrders"
        :activePair="activePair" :netCoins="netCoins" :usdtBalance="balance">
        <template #stats>
          <TradeStats :buyStats="buyStat" :sellStats="sellStat" :realizedProfit="totalProfit"
            :potentialProfit="potentialProfit" :priceDiff="priceDiff" />
        </template>
      </SellPanel>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import BuyPanel from '~/components/BuyPanel.vue'
import SellPanel from '~/components/SellPanel.vue'
import TradeStats from '~/components/TradeStats.vue'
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

const priceDiff = computed(() => {
  if (avgBuyPrice.value === 0) return 0
  return ((market.currentTicker.price - avgBuyPrice.value) / avgBuyPrice.value) * 100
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
