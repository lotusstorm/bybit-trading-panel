<template>
  <div
    class="flex min-h-0 flex-col gap-1"
    :class="[props.headerTitle ? '' : props.compact ? 'mt-1' : 'mt-2', props.fillHeight ? 'flex-1 overflow-hidden' : '']"
    data-testid="orders-list">
    <!-- Actions Header -->
    <div class="flex items-center justify-between gap-2 px-1 mb-1">
      <div v-if="props.headerTitle" class="flex min-w-0 items-center gap-2">
        <div class="h-1.5 w-1.5 shrink-0 rounded-full" :class="headerDotClass" />
        <div class="min-w-0 truncate text-[10px] font-bold uppercase tracking-wider text-text-dim">
          {{ props.headerTitle }}
        </div>
        <div class="shrink-0 font-sans text-[9px] font-semibold text-text-muted">
          {{ orderCountLabel }}
        </div>
      </div>
      <div v-else class="min-w-0" />
      <div class="flex shrink-0 items-center gap-1.5">
        <UIButton
          :variant="UI_VARIANT.SECONDARY"
          :size="UI_SIZE.XS"
          :title="showAll ? 'Показать только подходящие ордера' : 'Показать все ордера'"
          class="h-6 px-2"
          @click="showAll = !showAll">
          {{ showAll ? 'Match' : 'All' }}
        </UIButton>
        <UIButton
          :variant="UI_VARIANT.DANGER"
          :size="UI_SIZE.XS"
          title="Отменить все ордера"
          class="h-6 px-2"
          @click="cancelAll">
          Cancel All
        </UIButton>
      </div>
    </div>

    <!-- Order Rows -->
    <ul
      class="flex min-h-0 flex-col gap-[1px] overflow-y-auto custom-scrollbar pr-1 pb-2"
      :class="props.fillHeight ? 'flex-1' : orderListClass"
      data-testid="orders-scroll-list"
    >
      <OrderItem
v-for="order in filteredOrders" :key="order.id" :order="order"
        :price-step="instrumentRules?.tickSize" :qty-step="instrumentRules?.qtyStep"
        :min-qty="instrumentRules?.minOrderQty" :validation-message="getOrderValidationMessage(order)"
        :disable-fast-action="Boolean(getOrderValidationMessage(order))" :hide-cancel="isDirty(order)" @cancel-order="cancelOrder"
        @update-price="updatePrice" @update-qty="updateQty" @select-order="selectOrder"
        @fast-action="executeInstant">
        <template #type>
          <span>{{ order.type === OrderSide.SELL ? 'SELL' : 'BUY' }}</span>
          <span class="font-sans text-[9px]">
            {{ getPotentialProfit(order) }}
          </span>
        </template>
        <template #profit>
          <div
class="text-[10px] font-medium font-sans truncate mr-1"
            :class="getEstProfit(order).startsWith('+') ? 'text-brand-green' : 'text-brand-red'">
            {{ getEstProfit(order) }}
          </div>
        </template>
        <template #actions>
          <template v-if="isDirty(order)">
            <button
class="text-text-dim hover:text-text-primary text-[9px] font-bold uppercase transition-colors"
              @click="cancelEdit(order, originalOrder, true)">
              ESC
            </button>
            <button
:disabled="Boolean(getOrderValidationMessage(order))" class="text-brand-green hover:text-white text-[9px] font-bold uppercase transition-colors"
              @click="saveOrder(order)">
              SAVE
            </button>
          </template>
        </template>
      </OrderItem>
    </ul>
    <!-- Empty State -->
    <div
v-if="filteredOrders.length === 0"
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
import type { InstrumentRules, OrderData } from '~/types';
import { UI_VARIANT, UI_SIZE } from '~/types/ui';

const props = withDefaults(defineProps<{
  orders?: Array<OrderData>,
  avgBuyPrice?: number,
  avgSellPrice?: number,
  activeTab: OrderSide,
  netCoins?: number,
  activePair?: string,
  price?: number,
  compact?: boolean,
  fillHeight?: boolean,
  headerTitle?: string,
  side?: OrderSide,
  instrumentRules?: InstrumentRules
}>(), {
  orders: () => [],
  avgBuyPrice: 0,
  avgSellPrice: 0,
  netCoins: 0,
  activePair: '',
  price: 0,
  compact: false,
  fillHeight: false,
  headerTitle: '',
  side: undefined,
  instrumentRules: undefined
})

const provider = useTradingProvider()
const showAll = ref(false)
const originalOrder = ref<OrderData | null>(null)

const orderListClass = computed(() => (
  props.compact
    ? 'max-h-[min(260px,32dvh)]'
    : 'max-h-[min(420px,48dvh)]'
))

const targetSide = computed(() => props.side || props.activeTab)

const headerDotClass = computed(() => (
  targetSide.value === OrderSide.SELL ? 'bg-brand-red' : 'bg-brand-green'
))

const sideOrders = computed(() => (props.orders || []).filter(o => o.type === targetSide.value))

const filteredOrders = computed(() => {
  // 2. Apply "Matching" logic if showAll is false
  if (showAll.value) {
    return sideOrders.value
  }

  let accumulatedCoins = 0
  const result = []

  // "Matching" means:
  // For SELL: price >= avgBuyPrice AND we still have coins to sell
  // For BUY: price <= avgSellPrice (or some other logic if desired, but primarily applied to SELL)
  for (const order of sideOrders.value) {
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

const orderCountLabel = computed(() => {
  if (filteredOrders.value.length === sideOrders.value.length) {
    return String(sideOrders.value.length)
  }

  return `${filteredOrders.value.length}/${sideOrders.value.length}`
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

const getOrderValidationMessage = (order: OrderData) => {
  const rules = props.instrumentRules
  if (!rules || !order.qty || !order.price) return ''

  if (rules.minOrderQty > 0 && order.qty < rules.minOrderQty) {
    return `Минимальное количество ${rules.minOrderQty}`
  }

  if (rules.maxOrderQty > 0 && order.qty > rules.maxOrderQty) {
    return `Максимальное количество ${rules.maxOrderQty}`
  }

  const amount = order.qty * order.price
  if (rules.minOrderAmt > 0 && amount < rules.minOrderAmt) {
    return `Минимальная сумма ордера ${rules.minOrderAmt} ${rules.quoteCoin}`
  }

  if (rules.maxOrderAmt > 0 && amount > rules.maxOrderAmt) {
    return `Максимальная сумма ордера ${rules.maxOrderAmt} ${rules.quoteCoin}`
  }

  return ''
}

const getProfit = (order: OrderData, currentPrice: number) => {
  if (currentPrice === 0 || order.qty === 0) return '+0.00'
  let profit = 0

  if (order.type === OrderSide.SELL) {
    profit = (currentPrice - props.avgBuyPrice) * order.qty
  } else {
    profit = (props.avgBuyPrice - currentPrice) * order.qty
  }

  return `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`
}

const getEstProfit = (order: OrderData) => {
  return getProfit(order, order.price)
}

const getPotentialProfit = (order: OrderData) => {
  // Potential profit is if we execute at current market price (props.price)
  return getProfit(order, props.price)
}

const executeInstant = async (order: OrderData) => {
  if (confirm(`Execute ${order.type} instantly at market price (${props.price})?`)) {
    await provider.editOrder(props.activePair, order.id, props.price, order.qty, order.type)
  }
}

const isDirty = (order: OrderData) => {
  if (!originalOrder.value) return false
  return originalOrder.value.id === order.id && (originalOrder.value.price !== order.price || originalOrder.value.qty !== order.qty)
}

const saveOrder = async (order: OrderData) => {
  if (originalOrder.value?.id === order.id) {
    if (getOrderValidationMessage(order)) return

    const success = await provider.editOrder(props.activePair, order.id, order.price, order.qty, order.type)
    if (success) {
      originalOrder.value = null
    } else {
      cancelEdit(order, originalOrder.value, true)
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
