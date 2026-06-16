<template>
  <!-- Order Row -->
  <li
    class="ui-order-row border group"
    :class="order.type === OrderSide.SELL ? 'border-brand-red' : 'border-brand-green'">

    <!-- Instant Execution Button -->
    <button
      class="ui-order-action active:scale-95"
      :class="order.type === OrderSide.SELL ? 'bg-brand-red text-text-primary' : 'bg-brand-green text-text-primary'"
      title="Мгновенное исполнение рыночным ордером"
      :disabled="disableFastAction" @click="emit('fast-action', order)">
      <slot name="type" :value="order.type"/>
    </button>

    <!-- Price Input -->
    <div class="ui-order-cell relative group/price">
      <input
type="number" :value="displayPrice ?? order.price" :step="priceStep || 'any'" :min="priceMin" :title="priceInputTitle"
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
    <div class="ui-order-cell">
      <input
	type="number" :value="displayQty ?? order.qty" :step="qtyStep || 'any'" :min="minQty" :readonly="readonlyQty"
        :aria-readonly="readonlyQty" :title="qtyInputTitle"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans" @focus="selectOrder(order)"
        @input="updateQty(order, $event)" >
    </div>

    <!-- Profit & Actions -->
    <div class="ui-order-profit">
      <slot name="profit" :value="order.estProfit"/>

      <div class="flex items-center gap-1.5">
        <LucideTriangleAlert v-if="validationMessage" class="w-3.5 h-3.5 text-amber-300" :title="validationMessage" />
        <slot name="actions" :order="order"/>
      </div>
    </div>

    <button
      v-if="!hideCancel"
      class="ui-order-cancel"
      type="button"
      title="Отменить ордер"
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
	  displayPrice?: string,
	  displayQty?: string,
	  hideCancel?: boolean,
	  readonlyQty?: boolean,
	}>(), {
  disableFastAction: false,
  priceStep: undefined,
  qtyStep: undefined,
  minQty: undefined,
  validationMessage: '',
	  displayPrice: undefined,
	  displayQty: undefined,
	  hideCancel: false,
	  readonlyQty: false,
	})

const priceMin = computed(() => props.priceStep ? Number(props.priceStep) : undefined)
const priceInputTitle = computed(() => props.priceStep ? `Шаг цены: ${props.priceStep}` : 'Цена')
const qtyInputTitle = computed(() => {
  if (props.readonlyQty) {
    return 'Распределенный объем этой строки CUP. Полный ордер может быть разбит по нескольким стаканам.'
  }

  const parts = []
  if (props.qtyStep) parts.push(`Шаг количества: ${props.qtyStep}`)
  if (props.minQty) parts.push(`Минимальное количество: ${props.minQty}`)
  return parts.join(', ') || 'Количество'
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
  if (props.readonlyQty) return
  emit('update-qty', order, event)
}

const cancelOrder = async (id: string) => {
  emit('cancel-order', id)
}
</script>
