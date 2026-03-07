<template>
  <div :class="props.compact ? 'mt-1' : 'mt-2 pb-6'">
    <!-- Actions Header -->
    <div class="flex justify-between items-center mb-2 gap-2 px-1">
      <button @click="showAll = !showAll"
        class="text-[9px] uppercase px-1.5 py-0.5 rounded-[2px] border transition-colors"
        :class="showAll ? 'bg-bg-dark border-text-secondary text-text-secondary' : 'bg-[#1a1a1a] border-[#2a2a2a] text-white'">
        {{ showAll ? 'Show Matching' : 'Show All' }}
      </button>
      <button @click="cancelAll"
        class="bg-brand-red/80 hover:bg-brand-red text-white text-[9px] uppercase transition-colors px-1.5 py-0.5 rounded-[2px]">
        Cancel All
      </button>
    </div>

    <!-- Order Rows -->
    <div class="flex flex-col gap-[2px]">
      <div v-for="order in filteredOrders" :key="order.id" class="flex items-stretch border h-[26px] bg-bg-dark/40"
        :class="order.type === OrderSide.SELL ? 'border-brand-red/30' : 'border-brand-green/30'">

        <!-- Instant Execution Button (Replaces Type Label) -->
        <button @click="executeInstant(order)"
          class="flex items-center justify-between w-[100px] text-[9px] font-bold uppercase px-2 transition-all active:scale-95 group"
          :class="order.type === OrderSide.SELL ? 'bg-brand-red/20 text-brand-red hover:bg-brand-red/40' : 'bg-brand-green/20 text-brand-green hover:bg-brand-green/40'"
          title="Instant execution at market price">
          <span>{{ order.type === OrderSide.SELL ? 'SELL' : 'BUY' }}</span>
          <span class="font-sans opacity-80 group-hover:opacity-100">
            ({{ getPotentialProfit(order) }})
          </span>
        </button>

        <!-- Price Input -->
        <div class="flex items-center justify-center w-[80px] border-r border-[#222]">
          <input type="number" :value="order.price" @focus="selectOrder(order)" @input="updatePrice(order, $event)"
            class="bg-transparent text-[11px] text-center w-full outline-none text-white font-sans focus:bg-white/5 transition-colors"
            title="Limit Price" />
        </div>

        <!-- Quantity Input -->
        <div class="flex items-center justify-center w-[80px] border-r border-[#222]">
          <input type="number" :value="order.qty" @focus="selectOrder(order)" @input="updateQty(order, $event)"
            class="bg-transparent text-[11px] text-center w-full outline-none text-white font-sans focus:bg-white/5 transition-colors"
            title="Quantity" />
        </div>

        <!-- Current Order Profit & Actions -->
        <div class="flex-1 flex items-center justify-between px-2 min-w-0">
          <div class="text-[10px] font-sans truncate mr-1"
            :class="getEstProfit(order).startsWith('+') ? 'text-brand-green' : (getEstProfit(order) === '+0.00' ? 'text-text-secondary' : 'text-brand-red')">
            {{ getEstProfit(order) }}
          </div>

          <div class="flex items-center gap-1">
            <template v-if="isDirty(order)">
              <button @click="cancelEdit(order, originalOrder, true)"
                class="text-text-secondary hover:text-white text-[9px] font-bold uppercase transition-colors px-1">
                ESC
              </button>
              <button @click="saveOrder(order)"
                class="text-brand-green hover:text-white text-[9px] font-bold uppercase transition-colors px-1">
                SAVE
              </button>
            </template>
            <button v-else @click="cancelOrder(order.id)" title="Cancel Order"
              class="text-text-secondary hover:text-brand-red transition-colors flex items-center justify-center outline-none">
              <span class="text-[14px] leading-none">×</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-if="filteredOrders.length === 0"
        class="py-2 text-center text-[9px] text-text-secondary italic bg-[#1a1a1a]/10 rounded border border-dashed border-[#222]">
        No {{ showAll ? '' : 'matching' }} {{ props.side ? props.side.toLowerCase() : 'active' }} orders
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'

type Order = {
  id: string,
  type: OrderSide,
  price: number,
  qty: number,
  estProfit: number
}

const props = withDefaults(defineProps<{
  orders: Array<Order>,
  avgBuyPrice: number,
  avgSellPrice: number,
  activeTab: OrderSide,
  netCoins: number,
  activePair: string,
  price: number,
  compact?: boolean,
  side?: OrderSide
}>(), {
  orders: () => [],
  avgBuyPrice: 0,
  avgSellPrice: 0,
  netCoins: 0,
  activePair: '',
  price: 0,
  compact: false
})

const provider = useTradingProvider()
const showAll = ref(false)
const originalOrder = ref<Order | null>(null)

const filteredOrders = computed(() => {
  // 1. Filter by side if provided, otherwise by activeTab
  const targetSide = props.side || props.activeTab
  const bySide = (props.orders || []).filter(o => o.type === targetSide)

  // 2. Apply "Matching" logic if showAll is false
  if (showAll.value) {
    return bySide
  }

  let accumulatedCoins = 0
  const result = []

  // "Matching" means:
  // For SELL: price >= avgBuyPrice AND we still have coins to sell
  // For BUY: price <= avgSellPrice (or some other logic if desired, but primarily applied to SELL)
  for (const order of bySide) {
    if (order.type === OrderSide.SELL) {
      if (order.price >= props.avgBuyPrice && accumulatedCoins < props.netCoins) {
        result.push(order)
        accumulatedCoins += order.qty || 0
      }
    } else {
      // For BUY orders, we currently show all in matching mode (or can add specific logic)
      result.push(order)
    }
  }

  return result
})

const selectOrder = (order: Order) => {
  if (originalOrder.value?.id !== order.id) {
    originalOrder.value = { ...order }
  }
}

const updatePrice = (order: Order, event: Event) => {
  selectOrder(order)
  order.price = Number((event.target as HTMLInputElement).value)
}

const updateQty = (order: Order, event: Event) => {
  selectOrder(order)
  order.qty = Number((event.target as HTMLInputElement).value)
}

const getProfit = (order: Order, currentQty: number, currentPrice: number, basePrice: number = 0) => {
  if (currentPrice === 0 || currentQty === 0) return '+0.00'
  let profit = 0

  if (order.type === OrderSide.SELL) {
    const cost = basePrice || props.avgBuyPrice
    profit = (currentPrice - cost) * currentQty
  } else {
    const sellPrice = basePrice || props.avgSellPrice
    profit = (sellPrice - currentPrice) * currentQty
  }

  const prefix = profit >= 0 ? '+' : ''
  return `${prefix}${profit.toFixed(2)}`
}

const getEstProfit = (order: Order) => {
  return getProfit(order, order.qty, order.price)
}

const getPotentialProfit = (order: Order) => {
  // Potential profit is if we execute at current market price (props.price)
  return getProfit(order, order.qty, props.price)
}

const executeInstant = async (order: Order) => {
  if (confirm(`Execute ${order.type} instantly at market price (${props.price})?`)) {
    await provider.editOrder(props.activePair, order.id, props.price, order.qty)
  }
}

const isDirty = (order: Order) => {
  if (!originalOrder.value) return false
  return originalOrder.value.id === order.id && (originalOrder.value.price !== order.price || originalOrder.value.qty !== order.qty)
}

const saveOrder = async (order: Order) => {
  if (originalOrder.value?.id === order.id) {
    const success = await provider.editOrder(props.activePair, order.id, order.price, order.qty)
    if (success) {
      originalOrder.value = null
    }
  }
}

const cancelOrder = async (id: string) => {
  if (confirm('Cancel order?')) {
    await provider.cancelOrder(props.activePair, id)
  }
}

const cancelAll = async () => {
  if (confirm('Cancel all orders for this pair?')) {
    await provider.cancelAllOrders(props.activePair)
  }
}

const cancelEdit = (order: Order, prevOrder: Order | null, clean: boolean = false) => {
  if (prevOrder) {
    order.price = prevOrder.price
    order.qty = prevOrder.qty
    if (clean) originalOrder.value = null
  }
}

watch(originalOrder, (newValue, oldValue) => {
  if (newValue?.id !== oldValue?.id) {
    const prevOrder = props.orders.find(o => o.id === oldValue?.id)
    if (prevOrder) {
      cancelEdit(prevOrder, oldValue)
    }
  }
})
</script>
