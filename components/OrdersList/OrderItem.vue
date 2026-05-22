<template>
  <!-- Order Row -->
  <li class="flex items-stretch border h-[28px] bg-bg-surface group"
    :class="order.type === OrderSide.SELL ? 'border-brand-red' : 'border-brand-green'">

    <!-- Instant Execution Button -->
    <button @click="emit('fast-action', order)"
      class="flex items-center justify-between w-[100px] text-[10px] font-bold uppercase px-3 transition-all active:scale-95 cursor-pointer"
      :class="order.type === OrderSide.SELL ? 'bg-brand-red text-text-primary' : 'bg-brand-green text-text-primary'"
      title="Instant market execution" :disabled="disableFastAction">
      <slot name="type" :value="order.type"></slot>
    </button>

    <!-- Price Input -->
    <div class="flex items-center justify-center w-[85px] border-l border-border-subtle relative group/price">
      <input type="number" :value="order.price" :step="priceStep || 'any'" :min="priceMin" :title="priceInputTitle"
        @focus="selectOrder(order)" @input="updatePrice(order, $event)"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans z-10" />

      <!-- Bot Tooltip (SL/TP) -->
      <div v-if="order.takeProfit || order.stopLoss"
        class="absolute -top-6 left-1/2 -translate-x-1/2 bg-bg-surface text-[9px] border border-border-subtle px-1.5 py-0.5 rounded whitespace-nowrap opacity-0 group-hover/price:opacity-100 pointer-events-none transition-opacity font-mono z-20 flex gap-1.5 shadow-sm">
        <span v-if="order.takeProfit" class="text-brand-green">TP:{{ order.takeProfit }}</span>
        <span v-if="order.stopLoss" class="text-brand-red">SL:{{ order.stopLoss }}</span>
      </div>
    </div>

    <!-- Quantity Input -->
    <div class="flex items-center justify-center w-[85px] border-l border-border-subtle">
      <input type="number" :value="order.qty" :step="qtyStep || 'any'" :min="minQty" :title="qtyInputTitle"
        @focus="selectOrder(order)" @input="updateQty(order, $event)"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans" />
    </div>

    <!-- Profit & Actions -->
    <div class="flex-1 flex items-center justify-between px-3 min-w-0 border-l border-border-subtle">
      <slot name="profit" :value="order.estProfit"></slot>

      <div class="flex items-center gap-2">
        <LucideTriangleAlert v-if="validationMessage" class="w-3.5 h-3.5 text-amber-300" :title="validationMessage" />
        <slot name="actions" :order="order"></slot>
        <button @click="cancelOrder(order.id)"
          class="text-text-dim hover:text-brand-red transition-all flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer">
          <LucideX class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { OrderSide } from '~/utils/constants'
import type { OrderData } from '~/types';

const props = withDefaults(defineProps<{
  order: OrderData,
  disableFastAction?: boolean,
  priceStep?: string,
  qtyStep?: string,
  minQty?: number,
  validationMessage?: string,
}>(), {
  disableFastAction: false,
  priceStep: undefined,
  qtyStep: undefined,
  minQty: undefined,
  validationMessage: '',
})

const priceMin = computed(() => props.priceStep ? Number(props.priceStep) : undefined)
const priceInputTitle = computed(() => props.priceStep ? `Price step: ${props.priceStep}` : 'Price')
const qtyInputTitle = computed(() => {
  const parts = []
  if (props.qtyStep) parts.push(`Qty step: ${props.qtyStep}`)
  if (props.minQty) parts.push(`Min qty: ${props.minQty}`)
  return parts.join(', ') || 'Quantity'
})

const emit = defineEmits<{
  'fast-action': [order: OrderData],
  'cancel-order': [id: string],
  'update-price': [order: OrderData, event: Event],
  'update-qty': [order: OrderData, event: Event],
  'select-order': [order: OrderData],
}>()

const selectOrder = (order: OrderData) => {
  emit('select-order', order)
}

const updatePrice = (order: OrderData, event: Event) => {
  emit('update-price', order, event)
}

const updateQty = (order: OrderData, event: Event) => {
  emit('update-qty', order, event)
}

const cancelOrder = async (id: string) => {
  emit('cancel-order', id)
}
</script>
