<template>
    <div class="flex gap-1 mb-2 font-sans select-none">
        <!-- Main Stats Card (Buy & Sell Rows) -->
        <div
            class="flex-grow flex flex-col gap-2.5 bg-bg-surface/80 border border-border-subtle rounded-[8px] p-2.5 backdrop-blur-md shadow-sm">
            <!-- BUY ROW -->
            <div class="flex items-center">
                <!-- Col 1: BUY label + Price -->
                <div class="flex flex-col w-[35%] pr-2">
                    <span
                        class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Buy</span>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            buyStats?.avgPrice.toFixed(3) || '0.000' }}</span>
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
                            buyStats?.coins.toFixed(2) || '0.00' }}</span>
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
                            buyStats?.amount.toFixed(2) || '0.00' }}</span>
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
                        <span v-if="priceDiff"
                            class="text-[8px] font-black px-1 py-0.5 rounded-[3px] bg-brand-green/10 text-brand-green leading-none"
                            :class="{ 'bg-brand-red/10 text-brand-red': priceDiff < 0 }">
                            {{ priceDiff >= 0 ? '+' : '' }}{{ priceDiff.toFixed(1) }}%
                        </span>
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellStats?.avgPrice.toFixed(3) || '0.000' }}</span>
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
                        <span v-if="priceDiff"
                            class="text-[8px] font-black px-1 py-0.5 rounded-[3px] bg-brand-green/10 text-brand-green leading-none"
                            :class="{ 'bg-brand-red/10 text-brand-red': priceDiff < 0 }">
                            {{ priceDiff >= 0 ? '+' : '' }}{{ priceDiff.toFixed(1) }}%
                        </span>
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellStats?.coins.toFixed(2) || '0.00' }}</span>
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
                        <span v-if="priceDiff"
                            class="text-[8px] font-black px-1 py-0.5 rounded-[3px] bg-brand-green/10 text-brand-green leading-none"
                            :class="{ 'bg-brand-red/10 text-brand-red': priceDiff < 0 }">
                            {{ priceDiff >= 0 ? '+' : '' }}{{ priceDiff.toFixed(1) }}%
                        </span>
                    </div>
                    <div class="flex items-baseline gap-1">
                        <span class="text-[13px] font-bold text-text-primary leading-none tracking-tight">{{
                            sellStats?.amount.toFixed(2) || '0.00' }}</span>
                        <span class="text-[9px] text-text-dim/40 font-medium">U</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- Profit Vertical Card (Realized & Potential) -->
        <div
            class="w-[100px] flex flex-col items-center justify-between py-2 bg-bg-surface/80 border border-border-subtle rounded-[8px] backdrop-blur-md shadow-sm">
            <div class="flex flex-col items-center">
                <span
                    class="text-[8px] font-extrabold text-text-dim/60 uppercase tracking-widest leading-none mb-1.5">Realized</span>
                <div class="flex items-baseline gap-0.5">
                    <span class="text-[14px] font-black leading-none tracking-tight"
                        :class="realizedProfit >= 0 ? 'text-brand-green' : 'text-brand-red'">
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
                    <span class="text-[14px] font-black leading-none tracking-tight"
                        :class="potentialProfit >= 0 ? 'text-brand-green' : 'text-brand-red'">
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

defineProps<{
    buyStats: StatData | null | undefined
    sellStats: StatData | null | undefined
    realizedProfit: number
    potentialProfit: number
    priceDiff: number
}>()
</script>

<style scoped>
.tracking-tight {
    letter-spacing: -0.02em;
}
</style>
