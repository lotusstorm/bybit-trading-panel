<template>
    <div class="flex flex-col gap-2">
        <!-- Top Section: Virtual Orders -->
        <div class="bg-bg-surface p-2.5 rounded-[10px] border border-border-subtle">
            <VirtualOrders :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice" :activePair="activePair" />
        </div>

        <!-- Bottom Section: Real Active Buy Orders -->
        <div class="flex flex-col gap-2.5 bg-bg-surface p-2.5 rounded-[10px] border border-border-subtle">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-green tracking-wider">Active Buy Orders</span>
            </div>

            <OrdersList :orders="orders" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.BUY" :netCoins="netCoins" :activePair="activePair" :price="ticker.price"
                :compact="true" :side="OrderSide.BUY" />
        </div>
    </div>
</template>

<script setup lang="ts">
import type { TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import VirtualOrders from './VirtualOrdersList.vue'
import OrdersList from './OrdersList/OrdersList.vue'

const props = defineProps<{
    ticker: TickerData,
    orders: Array<any>,
    activePair: string,
    netCoins: number,
    avgBuyPrice: number,
    avgSellPrice: number
}>()
</script>
