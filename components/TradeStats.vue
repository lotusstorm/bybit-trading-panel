<template>
    <div
        class="flex items-center justify-between gap-1 px-3 py-2 bg-bg-surface/80 border border-border-subtle rounded-[6px] backdrop-blur-md mb-2 shadow-sm">
        <!-- Buy Group -->
        <div class="flex items-center gap-4">
            <div class="flex flex-col">
                <span class="text-[8px] uppercase tracking-wider text-text-dim leading-none mb-1">Bought</span>
                <span class="text-[11px] font-semibold text-brand-green leading-none">
                    {{ buyStats?.coins.toFixed(2) || '0.00' }} <span
                        class="text-[8px] font-normal text-text-dim/60">C</span>
                </span>
            </div>
            <div class="flex flex-col border-l border-border-subtle pl-4">
                <span class="text-[8px] uppercase tracking-wider text-text-dim leading-none mb-1">Spent</span>
                <span class="text-[11px] font-semibold text-text-primary leading-none">
                    {{ buyStats?.amount.toFixed(1) || '0.0' }} <span
                        class="text-[8px] font-normal text-text-dim/60">U</span>
                </span>
            </div>
        </div>

        <!-- Divider -->
        <div class="h-4 w-[1px] bg-border-strong mx-2 opacity-50"></div>

        <!-- Sell Group -->
        <div class="flex items-center gap-4">
            <div class="flex flex-col">
                <span class="text-[8px] uppercase tracking-wider text-text-dim leading-none mb-1 text-right">Sold</span>
                <span class="text-[11px] font-semibold text-brand-red leading-none text-right">
                    {{ sellStats?.coins.toFixed(2) || '0.00' }} <span
                        class="text-[8px] font-normal text-text-dim/60">C</span>
                </span>
            </div>
            <div class="flex flex-col border-l border-border-subtle pl-4 text-right">
                <span class="text-[8px] uppercase tracking-wider text-text-dim leading-none mb-1">Received</span>
                <span class="text-[11px] font-semibold text-text-primary leading-none">
                    {{ sellStats?.amount.toFixed(1) || '0.0' }} <span
                        class="text-[8px] font-normal text-text-dim/60">U</span>
                </span>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
defineProps<{
    buyStats: { coins: number; amount: number } | null | undefined
    sellStats: { coins: number; amount: number } | null | undefined
}>()
</script>

<style scoped>
/* Ensure very tight spacing for the stats bar */
.leading-none {
    line-height: 1;
}
</style>
