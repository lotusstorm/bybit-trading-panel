<template>
    <UICard :padding="false">
        <div class="grid grid-cols-2">
            <!-- USDT Wallet -->
            <div class="flex flex-col gap-1.5 p-1.5 border-r border-border-subtle">
                <div class="flex items-center justify-between">
                    <span class="text-text-dim text-[9px] uppercase font-extrabold tracking-wider">USDT Wallet</span>
                    <Badge>Total</Badge>
                </div>
                <div class="flex flex-col">
                    <span class="text-[12px] font-bold text-text-primary leading-tight">
                        {{ usdtTotal.toFixed(2) }} <span class="text-[9px] text-text-dim ml-0.5">USDT</span>
                    </span>
                    <div
                        class="flex items-center justify-between mt-1.5 pt-1.5 border-t border-dashed border-border-subtle">
                        <span class="text-[8px] text-text-dim font-bold uppercase">Available</span>
                        <span class="text-[10px] font-bold text-brand-green">--.--</span>
                    </div>
                </div>
            </div>

            <!-- Coin Wallet -->
            <div class="flex flex-col gap-1.5 p-1.5">
                <div class="flex items-center justify-between">
                    <span class="text-text-dim text-[9px] uppercase font-extrabold tracking-wider">{{ coinSymbol }}
                        Wallet</span>
                    <Badge>Total</Badge>
                </div>
                <div class="flex flex-col">
                    <span class="text-[12px] font-bold text-text-primary leading-tight">
                        {{ coinTotal.toFixed(4) }} <span class="text-[9px] text-text-dim ml-0.5 uppercase">{{ coinSymbol
                        }}</span>
                    </span>
                    <div
                        class="flex items-center justify-between mt-1.5 pt-1.5 border-t border-dashed border-border-subtle">
                        <span class="text-[8px] text-text-dim font-bold uppercase">Available</span>
                        <span class="text-[10px] font-bold text-brand-green">{{ coinAvailable.toFixed(4) }}</span>
                    </div>
                </div>
            </div>
        </div>
    </UICard>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { OrderData } from '~/types';
import Badge from '~/components/UI/Badge.vue';
import { OrderSide } from '~/utils/constants';

const props = defineProps<{
    usdtTotal: number,
    coinTotal: number,
    orders: OrderData[],
    coinSymbol: string
}>()

const activeSellOrders = computed(() => props.orders.filter(o => o.type === OrderSide.SELL))

const coinAvailable = computed(() => {
    const locked = activeSellOrders.value.reduce((sum, order) => {
        return sum + Number(order.qty)
    }, 0)
    return Math.max(0, props.coinTotal - locked)
})
</script>
