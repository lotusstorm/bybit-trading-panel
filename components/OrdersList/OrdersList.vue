<template>
  <div class="flex flex-col gap-1" :class="props.compact ? 'mt-1' : 'mt-2 pb-6'">
    <!-- Actions Header -->
    <div class="flex justify-between items-center mb-2 gap-2 px-1">
      <button @click="showAll = !showAll"
        class="text-[9px] uppercase px-1.5 py-0.5 rounded-[2px] border transition-colors"
        :class="showAll ? 'bg-bg-base border-border-subtle text-text-dim' : 'bg-bg-surface border-border-subtle text-text-primary'">
        {{ showAll ? 'Show Matching' : 'Show All' }}
      </button>
      <button @click="cancelAll"
        class="bg-brand-red hover:bg-brand-red text-white text-[9px] uppercase transition-colors px-1.5 py-0.5 rounded-[2px]">
        Cancel All
      </button>
    </div>

    <!-- Order Rows -->
    <ul class="flex flex-grow overflow-y-auto pr-1 flex-col gap-[1px]">
      <OrderItem v-for="order in filteredOrders" :key="order.id" :order="order" @cancel-order="cancelOrder"
        @update-price="updatePrice" @update-qty="updateQty" @select-orde="selectOrder" @fast-action="executeInstant">
        <template #type>
          <span>{{ order.type === OrderSide.SELL ? 'SELL' : 'BUY' }}</span>
          <span class="font-sans text-[9px]">
            {{ getPotentialProfit(order) }}
          </span>
        </template>
        <template #profit>
          <div class="text-[10px] font-medium font-sans truncate mr-1"
            :class="getEstProfit(order).startsWith('+') ? 'text-brand-green' : 'text-brand-red'">
            {{ getEstProfit(order) }}
          </div>
        </template>
        <template #actions>
          <template v-if="isDirty(order)">
            <button @click="cancelEdit(order, originalOrder, true)"
              class="text-text-dim hover:text-text-primary text-[9px] font-bold uppercase transition-colors">
              ESC
            </button>
            <button @click="saveOrder(order)"
              class="text-brand-green hover:text-white text-[9px] font-bold uppercase transition-colors">
              SAVE
            </button>
          </template>
        </template>
      </OrderItem>
    </ul>
    <!-- Empty State -->
    <div v-if="filteredOrders.length === 0"
      class="py-2 text-center text-[9px] text-text-dim italic bg-bg-base/10 rounded border border-dashed border-border-subtle">
      No {{ showAll ? '' : 'matching' }} {{ props.side ? props.side.toLowerCase() : 'active' }} orders
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import type { OrderData } from '~/types';

const props = withDefaults(defineProps<{
  orders: Array<OrderData>,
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
const originalOrder = ref<OrderData | null>(null)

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

const selectOrder = (order: OrderData) => {
  if (originalOrder.value?.id !== order.id) {
    originalOrder.value = { ...order }
  }
}

const updatePrice = (order: OrderData, event: Event) => {
  selectOrder(order)
  order.price = Number((event.target as HTMLInputElement).value)
}

const updateQty = (order: OrderData, event: Event) => {
  selectOrder(order)
  order.qty = Number((event.target as HTMLInputElement).value)
}

const getProfit = (order: OrderData, currentQty: number, currentPrice: number) => {
  if (currentPrice === 0 || currentQty === 0) return '+0.00'
  let profit = 0

  if (order.type === OrderSide.SELL) {
    profit = (currentPrice - props.avgBuyPrice) * currentQty
  } else {
    profit = (props.avgSellPrice - currentPrice) * currentQty
  }

  return `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`
}

const getEstProfit = (order: OrderData) => {
  return getProfit(order, order.qty, order.price)
}

const getPotentialProfit = (order: OrderData) => {
  // Potential profit is if we execute at current market price (props.price)
  return getProfit(order, order.qty, props.price)
}

const executeInstant = async (order: OrderData) => {
  if (confirm(`Execute ${order.type} instantly at market price (${props.price})?`)) {
    await provider.editOrder(props.activePair, order.id, props.price, order.qty)
  }
}

const isDirty = (order: OrderData) => {
  if (!originalOrder.value) return false
  return originalOrder.value.id === order.id && (originalOrder.value.price !== order.price || originalOrder.value.qty !== order.qty)
}

const saveOrder = async (order: OrderData) => {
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

const cancelEdit = (order: OrderData, prevOrder: OrderData | null, clean: boolean = false) => {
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
