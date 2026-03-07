<template>
  <div class="mt-2 pt-2 text-sm flex items-center justify-between">
    <!-- Цена -->
    <div class="flex flex-col gap-0.5">
      <span class="font-sans text-sm font-bold" :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">
        {{ ticker.price }}
      </span>
      <span class="text-white text-[9px] font-bold">≈{{ ticker.priceUsd }} USD</span>
      <span class="text-text-secondary text-[8px] mt-0.5">BE Price: <span class="text-white font-bold">{{
        bePrice.toFixed(3) }}</span></span>
    </div>

    <!-- Статистика за 24 часа -->
    <div class="flex gap-3 text-[9px] font-sans">
      <div class="flex flex-col items-center">
        <span class="text-text-secondary mb-0.5">24H Change</span>
        <span class="font-bold pr-2" :class="ticker.change24h > 0 ? 'text-brand-green' : 'text-brand-red'">
          {{ change24h }}%
        </span>
      </div>
      <div class="flex flex-col items-center">
        <span class="text-text-secondary mb-0.5">24H High</span>
        <span class="text-white font-bold">{{ ticker.high24h }}</span>
      </div>
      <div class="flex flex-col items-center">
        <span class="text-text-secondary mb-0.5">24H Low</span>
        <span class="text-white font-bold">{{ ticker.low24h }}</span>
      </div>
    </div>

    <!-- Кнопка BUY / SELL -->
    <div class="flex flex-col gap-1 mx-2">
      <button @click="emit('update:activeTab', OrderSide.BUY)"
        class="px-2.5 py-[1px] rounded-[3px] text-[10px] font-bold uppercase transition-all bg-brand-green text-white border border-transparent opacity-90"
        :class="{ 'ring-1 ring-white/80': activeTab === OrderSide.BUY }">
        Buy
      </button>
      <button @click="emit('update:activeTab', OrderSide.SELL)"
        class="px-2.5 py-[1px] rounded-[3px] text-[10px] font-bold uppercase transition-all bg-brand-red text-white border border-transparent opacity-90"
        :class="{ 'ring-1 ring-white/80': activeTab === OrderSide.SELL }">
        Sell
      </button>
    </div>

    <!-- Баланс -->
    <div class="flex flex-col text-right">
      <span class="text-text-secondary text-[10px]">Available Balance</span>
      <div class="flex flex-col gap-0.5 mt-0.5">
        <span class="font-sans text-[11px] text-white font-bold">{{ balance.toFixed(3) }} <span
            class="text-[10px] text-text-secondary ml-0.5">USDT</span></span>
        <span class="font-sans text-[11px] text-white font-bold">{{ coinBalance.toFixed(3) }} <span
            class="text-[10px] text-text-secondary ml-0.5">{{ coinSymbol }}</span></span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  activeTab: OrderSide,
  ticker: {
    price: number,
    priceUsd: number,
    change24h: number,
    high24h: number,
    low24h: number,
  },
  balance: number,
  coinBalance: number,
  coinSymbol: string,
  bePrice: number
}>()

const emit = defineEmits<{
  (e: 'update:activeTab', val: OrderSide): void
}>()

const change24h = computed(() => props.ticker.change24h.toFixed(2))

const priceIsUp = computed(() => props.ticker.change24h > 0)
</script>
