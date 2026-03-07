<template>
    <div class="flex flex-col gap-3">
        <!-- Header: Price and Status -->
        <div class="flex items-center justify-between border-b border-[#2a2a2a] pb-2">
            <div class="flex flex-col gap-0.5">
                <span class="font-sans text-sm font-bold" :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">
                    {{ ticker.price }}
                </span>
                <span class="text-white text-[9px] font-bold">≈{{ ticker.priceUsd }} USD</span>
            </div>

            <!-- Balance Focus: USDT -->
            <div class="flex flex-col text-right">
                <span class="text-text-secondary text-[10px]">Available to Buy</span>
                <span class="font-sans text-[11px] text-white font-bold mt-0.5">
                    {{ balance.toFixed(2) }} <span class="text-[10px] text-text-secondary ml-0.5">USDT</span>
                </span>
            </div>
        </div>

        <!-- 24h Stats -->
        <div class="flex justify-between text-[9px] font-sans bg-[#1a1a1a] p-2 rounded mb-1">
            <div class="flex flex-col items-center">
                <span class="text-text-secondary mb-0.5">24H Change</span>
                <span class="font-bold" :class="ticker.change24h > 0 ? 'text-brand-green' : 'text-brand-red'">
                    {{ ticker.change24h.toFixed(2) }}%
                </span>
            </div>
            <div class="flex flex-col items-center border-l border-[#2a2a2a] pl-3">
                <span class="text-text-secondary mb-0.5">24H High</span>
                <span class="text-white font-bold">{{ ticker.high24h }}</span>
            </div>
            <div class="flex flex-col items-center border-l border-[#2a2a2a] pl-3">
                <span class="text-text-secondary mb-0.5">24H Low</span>
                <span class="text-white font-bold">{{ ticker.low24h }}</span>
            </div>
        </div>

        <!-- Stats Summary (Trade Stats) -->
        <div v-if="stats" class="grid grid-cols-2 gap-2 text-[10px] font-sans pb-1">
            <div class="bg-[#1a1a1a]/60 p-2 rounded flex flex-col items-center border border-[#222]">
                <span class="text-text-secondary mb-1">Total Bought</span>
                <span class="text-white font-bold text-xs">
                    {{ stats.coins.toFixed(3) }} <span class="text-[9px] text-text-secondary">Coins</span>
                </span>
            </div>
            <div class="bg-[#1a1a1a]/60 p-2 rounded flex flex-col items-center border border-[#222]">
                <span class="text-text-secondary mb-1">Total Spent</span>
                <span class="text-white font-bold text-xs">
                    {{ stats.amount.toFixed(2) }} <span class="text-[9px] text-text-secondary">USDT</span>
                </span>
            </div>
        </div>

        <!-- Top Section: Virtual Orders -->
        <div class="bg-[#1a1a1a]/40 p-2 rounded border border-[#222]">
            <VirtualOrders :activePair="activePair" />
        </div>

        <!-- Bottom Section: Real Active Buy Orders -->
        <div class="flex flex-col gap-2 bg-[#1a1a1a]/40 p-2 rounded border border-[#222]">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-green/80">Active Buy Orders</span>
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
    netCoins: number,
    stats: { coins: number, amount: number } | null
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
</script>
