<template>
    <div class="flex flex-col gap-4">
        <!-- Header: Price and Status -->
        <div class="flex items-center justify-between border-b border-border-subtle pb-3">
            <div class="flex flex-col gap-0.5">
                <span class="font-sans text-[15px] font-bold tracking-tight"
                    :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">
                    {{ ticker.price }}
                </span>
                <span class="text-text-dim text-[10px] font-medium uppercase tracking-tight">≈ {{ ticker.priceUsd }}
                    USD</span>
            </div>

            <!-- Balance Focus: USDT -->
            <div class="flex flex-col text-right">
                <span class="text-text-dim text-[10px] uppercase font-bold tracking-wider mb-0.5">Available</span>
                <span class="font-sans text-[12px] text-text-primary font-bold">
                    {{ balance.toFixed(2) }} <span class="text-[10px] text-text-dim font-normal ml-0.5">USDT</span>
                </span>
            </div>
        </div>

        <!-- 24h Stats (Refined) -->
        <div
            class="flex justify-between text-[10px] font-sans bg-bg-surface/50 border border-border-subtle p-2.5 rounded-[8px] mb-1 shadow-inner">
            <div class="flex flex-col items-center">
                <span class="text-text-dim mb-1 uppercase text-[8px] font-bold tracking-widest">24H Change</span>
                <span class="font-bold flex items-center gap-1"
                    :class="ticker.change24h > 0 ? 'text-brand-green' : 'text-brand-red'">
                    <LucideTrendingUp v-if="ticker.change24h > 0" class="w-3 h-3" />
                    <LucideTrendingDown v-else class="w-3 h-3" />
                    {{ ticker.change24h.toFixed(2) }}%
                </span>
            </div>
            <div class="flex flex-col items-center border-l border-border-strong/30 pl-4">
                <span class="text-text-dim mb-1 uppercase text-[8px] font-bold tracking-widest">24H High</span>
                <span class="text-text-primary font-bold">{{ ticker.high24h }}</span>
            </div>
            <div class="flex flex-col items-center border-l border-border-strong/30 pl-4">
                <span class="text-text-dim mb-1 uppercase text-[8px] font-bold tracking-widest">24H Low</span>
                <span class="text-text-primary font-bold">{{ ticker.low24h }}</span>
            </div>
        </div>

        <!-- Slot for Trade Stats -->
        <slot name="stats" />

        <!-- Top Section: Virtual Orders -->
        <div class="bg-bg-surface/30 p-2.5 rounded-[10px] border border-border-subtle shadow-sm">
            <VirtualOrders :activePair="activePair" />
        </div>

        <!-- Bottom Section: Real Active Buy Orders -->
        <div class="flex flex-col gap-2.5 bg-bg-surface/30 p-2.5 rounded-[10px] border border-border-subtle shadow-sm">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-green tracking-wider">Active Buy Orders</span>
            </div>

            <OrdersList :orders="orders || []" :avgBuyPrice="0" :avgSellPrice="0" :activeTab="OrderSide.BUY"
                :netCoins="netCoins" :activePair="activePair || ''" :price="ticker.price" :compact="true"
                :side="OrderSide.BUY" />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import VirtualOrders from './VirtualOrders.vue'
import OrdersList from './OrdersList/OrdersList.vue'

const props = defineProps<{
    ticker: TickerData,
    balance: number,
    orders: Array<any>,
    activePair: string,
    netCoins: number
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
</script>
