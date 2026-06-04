<template>
    <div class="order-panel-stack">
        <!-- Top Section: Virtual Orders -->
        <UICard :padding="false" class="order-panel-card">
            <VirtualOrders
:avg-buy-price="avgBuyPrice" :avg-sell-price="avgSellPrice" :active-pair="activePair"
                :instrument-rules="instrumentRules" :side-filter="OrderSide.BUY" :current-price="ticker.price" />
        </UICard>

        <!-- Bottom Section: Real Active Buy Orders -->
        <UICard title="Active Buy Orders" class="order-panel-card">
            <template #icon>
                <div class="w-1.5 h-1.5 rounded-full bg-brand-green"/>
            </template>
            <OrdersList
:orders="orders" :avg-buy-price="avgBuyPrice" :avg-sell-price="avgSellPrice"
                :active-tab="OrderSide.BUY" :net-coins="netCoins" :active-pair="activePair" :price="ticker.price"
                :compact="true" :side="OrderSide.BUY" :instrument-rules="instrumentRules" fill-height />
        </UICard>
    </div>
</template>

<script setup lang="ts">
import type { InstrumentRules, OrderData, TickerData } from '~/types'
import { OrderSide } from '~/utils/constants'
import VirtualOrders from './VirtualOrdersList.vue'
import OrdersList from './OrdersList/OrdersList.vue'

defineProps<{
    ticker: TickerData,
    orders: OrderData[],
    activePair: string,
    netCoins: number,
    avgBuyPrice: number,
    avgSellPrice: number,
    instrumentRules?: InstrumentRules
}>()
</script>
