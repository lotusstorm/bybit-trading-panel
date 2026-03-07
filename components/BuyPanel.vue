<template>
    <div class="flex flex-col gap-2">
        <!-- Unified Market Stats -->
        <MarketTickerStats :ticker="ticker" :bePrice="bePrice" />

        <!-- Unified Wallet Stats -->
        <WalletStats :usdtTotal="balance" :coinTotal="coinBalance" :activeBuyOrders="activeBuyOrders"
            :activeSellOrders="activeSellOrders" :coinSymbol="coinSymbol" />

        <!-- Slot for Trade Stats -->
        <slot name="stats" />

        <!-- Top Section: Virtual Orders -->
        <div class="bg-bg-surface/30 p-2.5 rounded-[10px] border border-border-subtle shadow-sm">
            <VirtualOrders :activePair="activePair" />
        </div>

        <!-- Bottom Section: Real Active Buy Orders -->
        <div class="flex flex-col gap-2.5 bg-bg-surface/30 p-2.5 rounded-[10px] border border-border-subtle shadow-sm">
            <div class="flex items-center justify-between px-1">
                <span class="text-[10px] uppercase font-bold text-brand-green tracking-wider">Active Buy Orders</span>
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
import MarketTickerStats from './MarketTickerStats.vue'
import WalletStats from './WalletStats.vue'
import VirtualOrders from './VirtualOrders.vue'
import OrdersList from './OrdersList/OrdersList.vue'

const props = defineProps<{
    ticker: TickerData,
    bePrice: number,
    balance: number,
    orders: Array<any>,
    activePair: string,
    netCoins: number,
    coinSymbol: string,
    coinBalance: number
}>()

const activeBuyOrders = computed(() => (props.orders || []).filter(o => o.type === OrderSide.BUY))
const activeSellOrders = computed(() => (props.orders || []).filter(o => o.type === OrderSide.SELL))

const priceIsUp = computed(() => props.ticker.change24h > 0)
</script>
