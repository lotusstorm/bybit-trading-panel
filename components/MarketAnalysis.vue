<template>
    <UIStatBar class="flex justify-between gap-1.5 p-1.5!">
        <!-- Interval Selector -->
        <div class="flex shrink-0 self-stretch items-center">
            <select :value="market.klineInterval"
                @change="e => market.setKlineInterval((e.target as HTMLSelectElement).value)"
                class="bg-bg-base border border-border-subtle text-text-primary text-[10px] font-bold rounded-[6px] px-0.5 py-1.5 outline-none cursor-pointer focus:border-brand-green transition-colors w-[50px]"
                title="Выберите таймфрейм для анализа">
                <option value="15">15M</option>
                <option value="30">30M</option>
                <option value="60">1H</option>
            </select>
        </div>

        <div class="flex justify-between items-center flex-1">
            <!-- Trend -->
            <!-- <UIStatItem label="Trend" :align="UI_ALIGN.LEFT" :value="trend" :valueClass="trendColor" /> -->

            <!-- RSI -->
            <UIStatItem label="RSI (14)" :value="rsi.toFixed(1)" :valueClass="rsiColor" divider />

            <!-- ATR -->
            <UIStatItem label="ATR" :value="atr.toFixed(2)" valueClass="text-text-primary" divider />

            <!-- EMA Spread -->
            <UIStatItem label="EMA 20/50" :value="`${emaDistance.toFixed(2)}%`" valueClass="text-text-primary"
                divider />

            <!-- Resistance -->
            <UIStatItem label="Resist" :value="resistanceLabel" valueClass="text-brand-red" divider />

            <!-- Support -->
            <UIStatItem label="Support" :value="supportLabel" valueClass="text-brand-green" divider />
        </div>
    </UIStatBar>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useMarketStore } from '~/stores/market'
import { UI_ALIGN } from '~/types/ui';

const market = useMarketStore()

const props = withDefaults(defineProps<{
    rsi?: number;
    ema20?: number;
    ema50?: number;
    atr?: number;
    levels?: { resistance: number[], support: number[] };
    currentPrice?: number;
}>(), {
    rsi: 50,
    ema20: 0,
    ema50: 0,
    atr: 0,
    levels: () => ({ resistance: [], support: [] }),
    currentPrice: 0
});

const trend = computed(() => props.currentPrice > props.ema50 ? Trend.BULLISH : Trend.BEARISH);
const trendColor = computed(() => trend.value === Trend.BULLISH ? 'text-brand-green' : 'text-brand-red');

const rsiColor = computed(() => {
    if (props.rsi > 70) return 'text-brand-red';
    if (props.rsi < 30) return 'text-brand-green';
    return 'text-text-primary';
});

// Визуальный индикатор расстояния между EMA
const emaDistance = computed(() => {
    const diff = Math.abs(props.ema20 - props.ema50);
    return props.currentPrice ? Math.min((diff / props.currentPrice) * 1000, 100) : 0;
});

const resistanceLabel = computed(() => {
    const resistance = props.levels?.resistance;
    const lastLevel = resistance?.[resistance.length - 1];
    return typeof lastLevel === 'number' ? lastLevel.toFixed(2) : '--';
});

const supportLabel = computed(() => {
    const support = props.levels?.support;
    const lastLevel = support?.[support.length - 1];
    return typeof lastLevel === 'number' ? lastLevel.toFixed(2) : '--';
});
</script>