<template>
    <div class="flex flex-col gap-3">
        <!-- Header: BE Price and Coin Balance -->
        <div class="flex items-center justify-between border-b border-[#2a2a2a] pb-2">
            <div class="flex flex-col gap-0.5">
                <span class="text-text-secondary text-[10px]">Break-Even Price</span>
                <span class="font-sans text-sm font-bold text-white">
                    {{ bePrice.toFixed(3) }}
                </span>
                <span class="text-text-secondary text-[9px] mt-0.5">Current: <span
                        :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">{{ ticker.price }}</span></span>
            </div>

            <!-- Balance Focus: COIN -->
            <div class="flex flex-col text-right">
                <span class="text-text-secondary text-[10px]">Holding</span>
                <span class="font-sans text-[11px] text-white font-bold mt-0.5">
                    {{ coinBalance.toFixed(4) }} <span class="text-[10px] text-text-secondary ml-0.5">{{ coinSymbol
                        }}</span>
                </span>
            </div>
        </div>

        <!-- Profit Stats -->
        <div class="grid grid-cols-2 gap-2 text-[10px] font-sans">
            <div class="bg-[#1a1a1a] p-2 rounded flex flex-col items-center">
                <span class="text-text-secondary mb-1">Realized Profit</span>
                <span class="text-brand-green font-bold text-xs" :class="{ 'text-brand-red': totalProfit < 0 }">
                    {{ totalProfit.toFixed(2) }} USD
                </span>
            </div>
            <div class="bg-[#1a1a1a] p-2 rounded flex flex-col items-center">
                <span class="text-text-secondary mb-1">Potential (Unrealized)</span>
                <span class="text-brand-green font-bold text-xs" :class="{ 'text-brand-red': potentialProfit < 0 }">
                    {{ potentialProfit.toFixed(2) }} USD
                </span>
            </div>
        </div>

        <!-- Stats Summary (Trade Stats) -->
        <div v-if="stats" class="grid grid-cols-2 gap-2 text-[10px] font-sans pb-1">
            <div class="bg-[#1a1a1a]/60 p-2 rounded flex flex-col items-center border border-[#222]">
                <span class="text-text-secondary mb-1">Total Sold</span>
                <span class="text-white font-bold text-xs">
                    {{ stats.coins.toFixed(3) }} <span class="text-[9px] text-text-secondary">Coins</span>
                </span>
            </div>
            <div class="bg-[#1a1a1a]/60 p-2 rounded flex flex-col items-center border border-[#222]">
                <span class="text-text-secondary mb-1">Total Received</span>
                <span class="text-white font-bold text-xs">
                    {{ stats.amount.toFixed(2) }} <span class="text-[9px] text-text-secondary">USDT</span>
                </span>
            </div>
        </div>

        <!-- Avg Price Context -->
        <div
            class="flex justify-between items-center px-2 py-1 bg-bg-dark/50 border border-[#2a2a2a] rounded text-[9px]">
            <div class="flex gap-2">
                <span class="text-text-secondary">Avg Buy: <span class="text-white">{{ avgBuyPrice.toFixed(3)
                        }}</span></span>
                <span class="text-text-secondary">Avg Sell: <span class="text-white">{{ avgSellPrice.toFixed(3)
                        }}</span></span>
            </div>
            <span class="font-bold" :class="avgPriceDiffProgress > 0 ? 'text-brand-green' : 'text-brand-red'">
                {{ avgPriceDiffProgress.toFixed(2) }}%
            </span>
        </div>

        <!-- Bottom Section: Real Active Sell Orders -->
        <div class="flex flex-col gap-2 bg-[#1a1a1a]/40 p-2 rounded border border-[#222]">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-red/80">Active Sell Orders</span>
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
    netCoins: number,
    stats: { coins: number, amount: number } | null
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
const avgPriceDiffProgress = computed(() => {
    if (props.avgBuyPrice === 0) return 0
    return ((props.ticker.price - props.avgBuyPrice) / props.avgBuyPrice) * 100
})
</script>
