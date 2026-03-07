<template>
    <div class="flex gap-1 mb-2 font-sans select-none">
        <!-- Main Stats Card (Buy & Sell Rows) -->
        <div class="flex-grow flex flex-col gap-2.5 bg-bg-surface/80 border border-border-subtle rounded-[8px] p-2.5">
            <!-- BUY ROW -->
            <div class="flex items-center">
                <!-- Col 1: BUY label + Price -->
                <div class="flex flex-col w-[35%] pr-2">
                    <span
                        class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Buy</span>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            buyPrice.toFixed(3) || '0.000' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                    </div>
                </div>

                <!-- Divider -->
                <div class="h-5 w-[1px] bg-border-subtle/50"></div>

                <!-- Col 2: BOUGHT label + Qty -->
                <div class="flex flex-col w-[30%] px-3">
                    <span
                        class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Bought</span>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            buyCoins.toFixed(2) || '0.00' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">C</span>
                    </div>
                </div>

                <!-- Divider -->
                <div class="h-5 w-[1px] bg-border-subtle/50"></div>

                <!-- Col 3: SPENT label + Amount -->
                <div class="flex flex-col w-[35%] pl-3">
                    <span
                        class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Spent</span>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            buyAmount.toFixed(2) || '0.00' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                    </div>
                </div>
            </div>

            <!-- SELL ROW -->
            <div class="flex items-center">
                <!-- Col 1: SELL label + Price + Badge -->
                <div class="flex flex-col w-[35%] pr-2">
                    <div class="flex items-center justify-between mb-1.5">
                        <span
                            class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none">Sell</span>
                        <PercentageBadge :value="priceDiff" />
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellPrice.toFixed(3) || '0.000' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                    </div>
                </div>

                <!-- Divider -->
                <div class="h-5 w-[1px] bg-border-subtle/50"></div>

                <!-- Col 2: SOLD label + Qty -->
                <div class="flex flex-col w-[30%] px-3">
                    <div class="flex items-center justify-between mb-1.5">
                        <span
                            class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none">Sold</span>
                        <PercentageBadge :value="coinsDiff" />
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellCoins.toFixed(2) || '0.00' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">C</span>
                    </div>
                </div>

                <!-- Divider -->
                <div class="h-5 w-[1px] bg-border-subtle/50"></div>

                <!-- Col 3: RECEIVED label + Amount -->
                <div class="flex flex-col w-[35%] pl-3">
                    <div class="flex items-center justify-between mb-1.5">
                        <span
                            class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none">Received</span>
                        <PercentageBadge :value="amountDiff" />
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellAmount.toFixed(2) || '0.00' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- Profit Vertical Card (Realized & Potential) -->
        <div
            class="w-[100px] flex flex-col items-center justify-between py-2 bg-bg-surface/80 border border-border-subtle rounded-[8px]">
            <div class="flex flex-col items-center">
                <span
                    class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Realized</span>
                <div class="flex items-baseline gap-0.5">
                    <span class="text-[14px] font-black leading-none tracking-tight" :class="realizedProfitClass">
                        {{ realizedProfit.toFixed(1) }}
                    </span>
                    <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                </div>
            </div>

            <div class="h-[1px] w-6 bg-border-subtle/50 my-1"></div>

            <div class="flex flex-col items-center">
                <span
                    class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Potential</span>
                <div class="flex items-baseline gap-0.5">
                    <span class="text-[14px] font-black leading-none tracking-tight" :class="potentialProfitClass">
                        {{ potentialProfit.toFixed(1) }}
                    </span>
                    <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import type { StatData } from '~/types'
import PercentageBadge from '~/components/UI/PercentageBadge.vue'

const props = defineProps<{
    buyStats: StatData | null | undefined
    sellStats: StatData | null | undefined
    realizedProfit: number
    potentialProfit: number
}>()

const buyPrice = computed(() => props.buyStats?.avgPrice || 0)
const sellPrice = computed(() => props.sellStats?.avgPrice || 0)

const buyCoins = computed(() => props.buyStats?.coins || 0)
const sellCoins = computed(() => props.sellStats?.coins || 0)

const buyAmount = computed(() => props.buyStats?.amount || 0)
const sellAmount = computed(() => props.sellStats?.amount || 0)

const amountDiff = computed(() => {
    if (!buyAmount.value || !sellAmount.value) return 0
    return ((sellAmount.value - buyAmount.value) / buyAmount.value) * 100
})

const coinsDiff = computed(() => {
    if (!buyCoins.value || !sellCoins.value) return 0
    return ((sellCoins.value - buyCoins.value) / buyCoins.value) * 100
})

const priceDiff = computed(() => {
    if (!buyPrice.value || !sellPrice.value) return 0
    return ((sellPrice.value - buyPrice.value) / buyPrice.value) * 100
})

const realizedProfitClass = computed(() => {
    return props.realizedProfit >= 0 ? 'text-brand-green' : 'text-brand-red'
})

const potentialProfitClass = computed(() => {
    return props.potentialProfit >= 0 ? 'text-brand-green' : 'text-brand-red'
})
</script>

<style scoped>
.tracking-tight {
    letter-spacing: -0.02em;
}
</style>
