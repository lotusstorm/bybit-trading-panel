<template>
    <!-- 24h Stats Bar (Refined) | Header: Price and BE-->
    <div
        class="flex items-center grid grid-cols-5 gap-2 py-1.5 px-2 bg-bg-surface/50 border border-border-subtle rounded-[8px] mt-1 shadow-inner">
        <div class="flex items-start flex-col">
            <span class="font-sans text-[15px] font-bold tracking-tight"
                :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">
                {{ ticker.price }}
            </span>
            <span class="text-[10px] text-text-dim font-medium">≈ {{ ticker.price }} USD</span>
        </div>
        <div class="flex flex-col items-center border-l border-border-subtle/30">
            <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">24h Change</span>
            <div class="flex items-center gap-1">
                <span class="text-[10px] font-bold"
                    :class="ticker.change24h >= 0 ? 'text-brand-green' : 'text-brand-red'">
                    {{ ticker.change24h >= 0 ? '+' : '' }}{{ ticker.change24h.toFixed(2) }}%
                </span>
            </div>
        </div>
        <div class="flex flex-col items-center border-l border-border-subtle/30">
            <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">24h High</span>
            <span class="text-[10px] font-bold text-text-primary">{{ ticker.high24h }}</span>
        </div>
        <div class="flex flex-col items-center border-l border-border-subtle/30">
            <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">24h Low</span>
            <span class="text-[10px] font-bold text-text-primary">{{ ticker.low24h }}</span>
        </div>
        <div class="flex flex-col items-center border-l border-border-subtle/30">
            <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">BE: Price</span>
            <span class="text-[10px] font-bold text-text-primary">{{ bePrice.toFixed(3) }}</span>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TickerData } from '~/types'

const props = defineProps<{
    ticker: TickerData,
    bePrice: number
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
</script>
