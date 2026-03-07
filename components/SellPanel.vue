<template>
    <div class="flex flex-col gap-2">
        <!-- Unified Market Stats -->
        <MarketTickerStats :ticker="ticker" :bePrice="bePrice" />

        <!-- Unified Wallet Stats -->
        <WalletStats :usdtTotal="usdtBalance" :coinTotal="coinBalance" :activeBuyOrders="activeBuyOrders"
            :activeSellOrders="activeSellOrders" :coinSymbol="coinSymbol" />

        <!-- Slot for Trade Stats (Now contains Profit & Avg Price metadata) -->
        <slot name="stats" />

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
import MarketTickerStats from './MarketTickerStats.vue'
import WalletStats from './WalletStats.vue'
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
    usdtBalance: number // Used in WalletStats
}>()

const activeBuyOrders = computed(() => (props.orders || []).filter(o => o.type === OrderSide.BUY))
const activeSellOrders = computed(() => (props.orders || []).filter(o => o.type === OrderSide.SELL))

const priceIsUp = computed(() => props.ticker.change24h > 0)
const avgPriceDiffProgress = computed(() => {
    if (props.avgBuyPrice === 0) return 0
    return ((props.ticker.price - props.avgBuyPrice) / props.avgBuyPrice) * 100
})
</script>
