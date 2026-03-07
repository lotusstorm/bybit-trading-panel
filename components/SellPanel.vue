<template>
    <div class="flex flex-col gap-2">
        <!-- Bottom Section: Real Active Sell Orders -->
        <div class="flex flex-col gap-2.5 bg-bg-surface p-2.5 rounded-[10px] border border-border-subtle">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-red tracking-wider">Active Sell Orders</span>
            </div>

            <OrdersList :orders="orders" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.SELL" :netCoins="netCoins" :activePair="activePair" :price="ticker.price"
                :compact="false" :side="OrderSide.SELL" />
        </div>
    </div>
</template>

<script setup lang="ts">
import type { TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import OrdersList from './OrdersList/OrdersList.vue'

const props = defineProps<{
    ticker: TickerData,
    avgBuyPrice: number,
    avgSellPrice: number,
    orders: Array<any>,
    activePair: string,
    netCoins: number
}>()
</script>
