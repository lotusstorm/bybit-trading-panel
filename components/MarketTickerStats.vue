<template>
    <UIStatBar grid-class="grid-cols-5">
        <UIStatItem align="left" class="min-w-[80px]">
            <div class="flex flex-col">
                <span
class="font-sans text-[14px] font-bold tracking-tight leading-tight"
                    :class="priceIsUp ? 'text-brand-green' : 'text-brand-red'">
                    {{ ticker.price }}
                </span>
                <span class="text-[9px] text-text-dim font-medium leading-none">≈ {{ ticker.price }} USD</span>
            </div>
        </UIStatItem>
        <UIStatItem
label="24h Change" divider :value="formattedChange"
            :value-class="priceIsUp ? 'text-brand-green' : 'text-brand-red'" />
        <UIStatItem label="24h High" divider :value="ticker.high24h" value-class="text-text-primary" />
        <UIStatItem label="24h Low" divider :value="ticker.low24h" value-class="text-text-primary" />
        <UIStatItem label="BE: Price" divider :value="bePrice.toFixed(3)" value-class="text-text-primary" />
    </UIStatBar>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TickerData } from '~/types'

const props = defineProps<{
    ticker: TickerData,
    bePrice: number
}>()

const priceIsUp = computed(() => props.ticker.change24h > 0)
const formattedChange = computed(() => `${priceIsUp.value ? '+' : ''}${props.ticker.change24h.toFixed(2)}%`)
</script>
