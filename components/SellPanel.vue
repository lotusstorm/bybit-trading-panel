<template>
    <div class="order-panel-stack">
        <UICard :padding="false" class="order-panel-card">
            <VirtualOrders
:avg-buy-price="avgBuyPrice" :avg-sell-price="avgSellPrice" :active-pair="activePair"
                :instrument-rules="instrumentRules" :side-filter="OrderSide.SELL" :current-price="ticker.price" />
        </UICard>

        <!-- Bottom Section: Real Active Sell Orders -->
        <UICard title="Active Sell Orders" class="order-panel-card">
            <template #icon>
                <div class="w-1.5 h-1.5 rounded-full bg-brand-red"/>
            </template>
            <OrdersList
:orders="orders" :avg-buy-price="avgBuyPrice" :avg-sell-price="avgSellPrice"
                :active-tab="OrderSide.SELL" :net-coins="netCoins" :active-pair="activePair" :price="ticker.price"
                :compact="false" :side="OrderSide.SELL" :instrument-rules="instrumentRules" fill-height />
        </UICard>
    </div>
</template>

<script setup lang="ts">
import type { InstrumentRules, OrderData, TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import OrdersList from './OrdersList/OrdersList.vue'
import VirtualOrders from './VirtualOrdersList.vue'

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
