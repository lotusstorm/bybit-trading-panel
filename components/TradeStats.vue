<template>
    <div class="flex gap-2 font-sans select-none">
        <!-- Main Stats Card (Buy & Sell Rows) -->
        <UICard class="flex-grow" :padding="false">
            <!-- BUY ROW -->
            <div class="flex items-center p-1.5">
                <UIStatItem label="Buy" :align="UI_ALIGN.LEFT" class="w-[35%]" :value="buyPrice.toFixed(3)"
                    suffix="U" />
                <UIStatItem label="Bought" :align="UI_ALIGN.LEFT" class="w-[30%]" :value="buyCoins.toFixed(2)"
                    suffix="C" divider />
                <UIStatItem label="Spent" :align="UI_ALIGN.LEFT" class="w-[35%]" :value="buyAmount.toFixed(2)"
                    suffix="U" divider />
            </div>

            <!-- Horizontal Divider -->
            <div class="h-[1px] w-full bg-border-subtle"></div>

            <!-- SELL ROW -->
            <div class="flex items-center p-1.5">
                <UIStatItem label="Sell" :align="UI_ALIGN.LEFT" class="w-[35%]" :value="sellPrice.toFixed(3)"
                    suffix="U">
                    <template #extra>
                        <PercentageBadge :value="priceDiff" />
                    </template>
                </UIStatItem>
                <UIStatItem label="Sold" :align="UI_ALIGN.LEFT" class="w-[30%]" :value="sellCoins.toFixed(2)" suffix="C"
                    divider>
                    <template #extra>
                        <PercentageBadge :value="coinsDiff" />
                    </template>
                </UIStatItem>
                <UIStatItem label="Received" :align="UI_ALIGN.LEFT" class="w-[35%]" :value="sellAmount.toFixed(2)"
                    suffix="U" divider>
                    <template #extra>
                        <PercentageBadge :value="amountDiff" />
                    </template>
                </UIStatItem>
            </div>
        </UICard>

        <!-- Profit Vertical Card (Realized & Potential) -->
        <UICard class="w-[100px] flex flex-col items-center justify-between" :padding="false">
            <div class="py-1.5 flex flex-col items-center">
                <UIStatItem label="Realized" :value="realizedProfit.toFixed(1)" suffix="U"
                    :valueClass="realizedProfitClass" />
            </div>

            <div class="h-[1px] w-12 bg-border-subtle"></div>

            <div class="py-1.5 flex flex-col items-center">
                <UIStatItem label="Potential" :value="potentialProfit.toFixed(1)" suffix="U"
                    :valueClass="potentialProfitClass" />
            </div>
        </UICard>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { StatData } from '~/types'
import PercentageBadge from '~/components/UI/PercentageBadge.vue'
import { UI_ALIGN } from '~/types/ui';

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
