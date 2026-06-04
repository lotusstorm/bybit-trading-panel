<template>
  <!-- Order Row -->
  <li
    class="relative flex items-stretch border h-[26px] bg-bg-surface group"
    :class="order.type === OrderSide.SELL ? 'border-brand-red' : 'border-brand-green'">

    <!-- Instant Execution Button -->
    <button
      class="flex items-center justify-between w-[92px] text-[10px] font-bold uppercase px-2 transition-all active:scale-95 cursor-pointer"
      :class="order.type === OrderSide.SELL ? 'bg-brand-red text-text-primary' : 'bg-brand-green text-text-primary'"
      title="Instant market execution"
      :disabled="disableFastAction" @click="emit('fast-action', order)">
      <slot name="type" :value="order.type"/>
    </button>

    <!-- Price Input -->
    <div class="flex items-center justify-center w-[80px] border-l border-border-subtle relative group/price">
      <input
type="number" :value="order.price" :step="priceStep || 'any'" :min="priceMin" :title="priceInputTitle"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans z-10" @focus="selectOrder(order)"
        @input="updatePrice(order, $event)" >

      <!-- Bot Tooltip (SL/TP) -->
      <div
v-if="order.takeProfit || order.stopLoss"
        class="absolute -top-6 left-1/2 -translate-x-1/2 bg-bg-surface text-[9px] border border-border-subtle px-1.5 py-0.5 rounded whitespace-nowrap opacity-0 group-hover/price:opacity-100 pointer-events-none transition-opacity font-mono z-20 flex gap-1.5 shadow-sm">
        <span v-if="order.takeProfit" class="text-brand-green">TP:{{ order.takeProfit }}</span>
        <span v-if="order.stopLoss" class="text-brand-red">SL:{{ order.stopLoss }}</span>
      </div>
    </div>

    <!-- Quantity Input -->
    <div class="flex items-center justify-center w-[80px] border-l border-border-subtle">
      <input
type="number" :value="order.qty" :step="qtyStep || 'any'" :min="minQty" :title="qtyInputTitle"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans" @focus="selectOrder(order)"
        @input="updateQty(order, $event)" >
    </div>

    <!-- Profit & Actions -->
    <div class="flex-1 flex items-center justify-between px-2 min-w-0 border-l border-border-subtle">
      <slot name="profit" :value="order.estProfit"/>

      <div class="flex items-center gap-1.5">
        <LucideTriangleAlert v-if="validationMessage" class="w-3.5 h-3.5 text-amber-300" :title="validationMessage" />
        <slot name="actions" :order="order"/>
      </div>
    </div>

    <button
      class="absolute right-1 top-1/2 z-20 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded bg-bg-surface/90 text-text-dim opacity-0 shadow-sm transition-all hover:text-brand-red focus:opacity-100 group-hover:opacity-100 cursor-pointer"
      type="button"
      title="Cancel order"
      @click="cancelOrder(order.id)">
      <LucideX class="w-3.5 h-3.5" />
    </button>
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
