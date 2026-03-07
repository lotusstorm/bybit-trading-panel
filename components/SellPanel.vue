<template>
    <div class="flex flex-col gap-4">
        <!-- Header: BE Price and Coin Balance -->
        <div class="flex items-center justify-between border-b border-border-subtle pb-3">
            <div class="flex flex-col gap-1">
                <span class="text-text-dim text-[10px] uppercase font-bold tracking-wider">Break-Even</span>
                <span class="font-sans text-[13px] font-bold text-text-primary tracking-tight">
                    {{ bePrice.toFixed(3) }}
                </span>
                <span class="text-[10px] font-medium">
                    <span class="text-text-dim/60">NOW:</span>
                    <span class="ml-1" :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">{{ ticker.price
                        }}</span>
                </span>
            </div>

            <!-- Balance Focus: COIN -->
            <div class="flex flex-col text-right">
                <span class="text-text-dim text-[10px] uppercase font-bold tracking-wider mb-0.5">Portfolio</span>
                <span class="font-sans text-[11px] text-text-primary font-bold">
                    {{ coinBalance.toFixed(4) }} <span class="text-[10px] text-text-dim font-normal ml-0.5 uppercase">{{
                        coinSymbol
                        }}</span>
                </span>
            </div>
        </div>

        <!-- Profit Stats (Modernized) -->
        <div class="grid grid-cols-2 gap-3 text-[10px] font-sans">
            <div
                class="bg-bg-surface/50 border border-border-subtle p-3 rounded-[10px] flex flex-col items-center shadow-inner">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-1.5">Realized</span>
                <span class="text-brand-green font-bold text-[13px] tracking-tight"
                    :class="{ 'text-brand-red': totalProfit < 0 }">
                    {{ totalProfit.toFixed(2) }} <span class="text-[9px] font-medium opacity-60">USD</span>
                </span>
            </div>
            <div
                class="bg-bg-surface/50 border border-border-subtle p-3 rounded-[10px] flex flex-col items-center shadow-inner">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-1.5">Potential</span>
                <span class="text-brand-green font-bold text-[13px] tracking-tight"
                    :class="{ 'text-brand-red': potentialProfit < 0 }">
                    {{ potentialProfit.toFixed(2) }} <span class="text-[9px] font-medium opacity-60">USD</span>
                </span>
            </div>
        </div>

        <!-- Slot for Trade Stats -->
        <slot name="stats" />

        <!-- Avg Price Context (Refined) -->
        <div
            class="flex justify-between items-center px-3 py-2 bg-text-dim/5 border border-border-subtle/50 rounded-[8px] text-[10px]">
            <div class="flex gap-4">
                <span class="text-text-dim font-medium uppercase text-[9px]">Buy: <span
                        class="text-text-primary font-bold">{{ avgBuyPrice.toFixed(3)
                        }}</span></span>
                <span class="text-text-dim font-medium uppercase text-[9px]">Sell: <span
                        class="text-text-primary font-bold">{{ avgSellPrice.toFixed(3)
                        }}</span></span>
            </div>
            <span class="font-bold px-1.5 py-0.5 rounded-[4px]"
                :class="avgPriceDiffProgress > 0 ? 'bg-brand-green/10 text-brand-green' : 'bg-brand-red/10 text-brand-red'">
                {{ avgPriceDiffProgress > 0 ? '+' : '' }}{{ avgPriceDiffProgress.toFixed(2) }}%
            </span>
        </div>

        <!-- Bottom Section: Real Active Sell Orders -->
        <div class="flex flex-col gap-2.5 bg-bg-surface/30 p-2.5 rounded-[10px] border border-border-subtle shadow-sm">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-red tracking-wider">Active Sell Orders</span>
            </div>

            <OrdersList :orders="orders || []" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.SELL" :netCoins="netCoins" :activePair="activePair || ''" :price="ticker.price"
                :compact="false" :side="OrderSide.SELL" />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import OrdersList from './OrdersList/OrdersList.vue'

const props = defineProps<{
    ticker: TickerData,
    bePrice: number,
    coinBalance: number,
    coinSymbol: string,
    totalProfit: number,
    potentialProfit: number,
    avgBuyPrice: number,
    avgSellPrice: number,
    orders: Array<any>,
    activePair: string,
    netCoins: number
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
const avgPriceDiffProgress = computed(() => {
    if (props.avgBuyPrice === 0) return 0
    return ((props.ticker.price - props.avgBuyPrice) / props.avgBuyPrice) * 100
})
</script>
