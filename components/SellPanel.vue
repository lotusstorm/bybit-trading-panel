<template>
    <div class="flex flex-col gap-2">
        <!-- Bottom Section: Real Active Sell Orders -->
        <UICard title="Active Sell Orders">
            <template #icon>
                <div class="w-1.5 h-1.5 rounded-full bg-brand-red"></div>
            </template>
            <OrdersList :orders="orders" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.SELL" :netCoins="netCoins" :activePair="activePair" :price="ticker.price"
                :compact="false" :side="OrderSide.SELL" />
        </UICard>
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
