<template>
    <div class="flex flex-col gap-2">
        <!-- Top Section: Virtual Orders -->
        <UICard :padding="false">
            <VirtualOrders :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice" :activePair="activePair"
                :instrument-rules="instrumentRules" />
        </UICard>

        <!-- Bottom Section: Real Active Buy Orders -->
        <UICard title="Active Buy Orders">
            <template #icon>
                <div class="w-1.5 h-1.5 rounded-full bg-brand-green"></div>
            </template>
            <OrdersList :orders="orders" :avgBuyPrice="avgBuyPrice" :avgSellPrice="avgSellPrice"
                :activeTab="OrderSide.BUY" :netCoins="netCoins" :activePair="activePair" :price="ticker.price"
                :compact="true" :side="OrderSide.BUY" :instrument-rules="instrumentRules" />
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
