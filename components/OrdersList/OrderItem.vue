<template>
  <!-- Order Row -->
  <li class="flex items-stretch border h-[28px] bg-bg-surface transition-colors group"
    :class="order.type === OrderSide.SELL ? 'border-brand-red' : 'border-brand-green'">

    <!-- Instant Execution Button -->
    <button @click="emit('fast-action', order)"
      class="flex items-center justify-between w-[110px] text-[10px] font-bold uppercase px-3 transition-all active:scale-95 cursor-pointer"
      :class="order.type === OrderSide.SELL ? 'bg-brand-red text-text-primary' : 'bg-brand-green text-text-primary'"
      title="Instant market execution" :disabled="disableFastAction">
      <slot name="type" :value="order.type"></slot>
    </button>

    <!-- Price Input -->
    <div class="flex items-center justify-center w-[85px] border-l border-border-subtle">
      <input type="number" :value="order.price" @focus="selectOrder(order)" @input="updatePrice(order, $event)"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans focus:bg-white transition-colors" />
    </div>

    <!-- Quantity Input -->
    <div class="flex items-center justify-center w-[85px] border-l border-border-subtle">
      <input type="number" :value="order.qty" @focus="selectOrder(order)" @input="updateQty(order, $event)"
        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans focus:bg-white transition-colors" />
    </div>

    <!-- Profit & Actions -->
    <div class="flex-1 flex items-center justify-between px-3 min-w-0 border-l border-border-subtle">
      <slot name="profit" :value="order.estProfit"></slot>

      <div class="flex items-center gap-2">
        <slot name="actions" :order="order"></slot>
        <button @click="cancelOrder(order.id)"
          class="text-text-dim hover:text-brand-red transition-all flex items-center justify-center opacity-0 group-hover:opacity-100">
          <LucideX class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </li>
</template>

<script setup lang="ts">
import { OrderSide } from '~/utils/constants'
import type { OrderData } from '~/types';

const props = withDefaults(defineProps<{
  order: OrderData,
  disableFastAction?: boolean,
}>(), {
  disableFastAction: false,
})

const emit = defineEmits([
  'fast-action',
  'cancel-order',
  'update-price',
  'update-qty',
  'select-order'
])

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
