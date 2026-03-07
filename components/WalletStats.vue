<template>
    <div class="grid grid-cols-2 gap-2 bg-bg-surface p-2 rounded-[10px] border border-border-subtle font-sans">
        <!-- USDT Wallet -->
        <div class="flex flex-col gap-1 pr-2 border-r border-border-subtle">
            <div class="flex items-center justify-between">
                <span class="text-text-dim text-[9px] uppercase font-extrabold tracking-wider">USDT Wallet</span>
                <Badge>Total</Badge>
            </div>
            <div class="flex flex-col">
                <span class="text-[11px] font-bold text-text-primary leading-tight">
                    {{ usdtTotal.toFixed(2) }} <span class="text-[9px] text-text-dim ml-0.5">USDT</span>
                </span>
                <div class="flex items-center justify-between mt-1 pt-1 border-t border-dashed border-border-subtle">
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
                <Badge>Total</Badge>
            </div>
            <div class="flex flex-col">
                <span class="text-[11px] font-bold text-text-primary leading-tight">
                    {{ coinTotal.toFixed(4) }} <span class="text-[9px] text-text-dim ml-0.5 uppercase">{{ coinSymbol
                        }}</span>
                </span>
                <div class="flex items-center justify-between mt-1 pt-1 border-t border-dashed border-border-subtle">
                    <span class="text-[8px] text-text-dim font-bold uppercase">Available</span>
                    <span class="text-[10px] font-bold text-brand-green">{{ coinAvailable.toFixed(4) }}</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Badge from '~/components/UI/Badge.vue';

const props = defineProps<{
    usdtTotal: number,
    coinTotal: number,
    orders: Array<any>,
    coinSymbol: string
}>()


const activeBuyOrders = computed(() => props.orders.filter(o => o.type === OrderSide.BUY))
const activeSellOrders = computed(() => props.orders.filter(o => o.type === OrderSide.SELL))

const usdtAvailable = computed(() => {
    const locked = activeBuyOrders.value.reduce((sum, order) => {
        return sum + (Number(order.price) * Number(order.qty))
    }, 0)
    return Math.max(0, props.usdtTotal - locked)
})

const coinAvailable = computed(() => {
    const locked = activeSellOrders.value.reduce((sum, order) => {
        return sum + Number(order.qty)
    }, 0)
    return Math.max(0, props.coinTotal - locked)
})
</script>
