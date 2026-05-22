<template>
    <div class="flex flex-col gap-2">
        <!-- Bottom Section: Real Active Sell Orders -->
        <UICard title="Active Sell Orders">
            <template #icon>
                <div class="w-1.5 h-1.5 rounded-full bg-brand-red"></div>
            </template>
            <OrdersList :orders="orders" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.SELL" :netCoins="netCoins" :activePair="activePair" :price="ticker.price"
                :compact="false" :side="OrderSide.SELL" :instrument-rules="instrumentRules" />
        </UICard>
    </div>
</template>

<script setup lang="ts">
import type { InstrumentRules, OrderData, TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import OrdersList from './OrdersList/OrdersList.vue'

defineProps<{
    ticker: TickerData,
    avgBuyPrice: number,
    avgSellPrice: number,
    orders: OrderData[],
    activePair: string,
    netCoins: number,
    instrumentRules?: InstrumentRules
}>()
</script>
