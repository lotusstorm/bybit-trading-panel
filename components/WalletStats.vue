<template>
    <div
        class="grid grid-cols-2 gap-2 bg-bg-surface/30 p-2 rounded-[10px] border border-border-subtle shadow-sm font-sans">
        <!-- USDT Wallet -->
        <div class="flex flex-col gap-1 pr-2 border-r border-border-subtle/50">
            <div class="flex items-center justify-between">
                <span class="text-text-dim text-[9px] uppercase font-extrabold tracking-wider">USDT Wallet</span>
                <span class="text-[8px] px-1 bg-brand-green/10 text-brand-green rounded font-bold">Total</span>
            </div>
            <div class="flex flex-col">
                <span class="text-[11px] font-bold text-text-primary leading-tight">
                    {{ usdtTotal.toFixed(2) }} <span class="text-[9px] text-text-dim ml-0.5">USDT</span>
                </span>
                <div class="flex items-center justify-between mt-1 pt-1 border-t border-dashed border-border-subtle/30">
                    <span class="text-[8px] text-text-dim font-bold uppercase">Available</span>
                    <span class="text-[10px] font-bold text-brand-green">{{ usdtAvailable.toFixed(2) }}</span>
                </div>
            </div>
        </div>

        <!-- Coin Wallet -->
        <div class="flex flex-col gap-1 pl-1">
            <div class="flex items-center justify-between">
                <span class="text-text-dim text-[9px] uppercase font-extrabold tracking-wider">{{ coinSymbol }}
                    Wallet</span>
                <span class="text-[8px] px-1 bg-brand-green/10 text-brand-green rounded font-bold">Total</span>
            </div>
            <div class="flex flex-col">
                <span class="text-[11px] font-bold text-text-primary leading-tight">
                    {{ coinTotal.toFixed(4) }} <span class="text-[9px] text-text-dim ml-0.5 uppercase">{{ coinSymbol
                    }}</span>
                </span>
                <div class="flex items-center justify-between mt-1 pt-1 border-t border-dashed border-border-subtle/30">
                    <span class="text-[8px] text-text-dim font-bold uppercase">Available</span>
                    <span class="text-[10px] font-bold text-brand-green">{{ coinAvailable.toFixed(4) }}</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
    usdtTotal: number,
    coinTotal: number,
    activeBuyOrders: Array<any>,
    activeSellOrders: Array<any>,
    coinSymbol: string
}>()

const usdtAvailable = computed(() => {
    const locked = props.activeBuyOrders.reduce((sum, order) => {
        return sum + (Number(order.price) * Number(order.qty))
    }, 0)
    return Math.max(0, props.usdtTotal - locked)
})

const coinAvailable = computed(() => {
    const locked = props.activeSellOrders.reduce((sum, order) => {
        return sum + Number(order.qty)
    }, 0)
    return Math.max(0, props.coinTotal - locked)
})
</script>
