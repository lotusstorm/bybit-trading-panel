<template>
    <div
        class="flex items-center gap-2 py-1.5 px-2 bg-bg-surface border border-border-subtle rounded-[8px] justify-between">
        <!-- Interval Selector -->
        <div class="flex shrink-0 self-stretch items-center">
            <select :value="market.klineInterval" @change="e => market.setKlineInterval(e.target.value)"
                class="bg-bg-base border border-border-subtle text-text-primary text-[10px] font-bold rounded-[4px] px-2 py-1 outline-none cursor-pointer focus:border-brand-green transition-colors"
                title="Выберите таймфрейм для анализа">
                <option value="15">15M</option>
                <option value="30">30M</option>
                <option value="60">1H</option>
            </select>
        </div>
        <div class="flex items-center gap-2 flex-1 grid grid-cols-6">
            <!-- Trend -->
            <div class="flex flex-col items-start"
                title="Текущий тренд: основан на положении цены относительно EMA 50.">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">Trend</span>
                <span class="text-[10px] font-bold"
                    :class="trend === 'BULLISH' ? 'text-brand-green' : 'text-brand-red'">
                    {{ trend }}
                </span>
            </div>

            <!-- RSI -->
            <div class="flex flex-col items-center border-l border-border-subtle"
                title="Индекс относительной силы (RSI). >70 (перекупленность), <30 (перепроданность).">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">RSI (14)</span>
                <span class="text-[10px] font-bold" :class="getRsiColor(rsi)">
                    {{ rsi.toFixed(2) }}
                </span>
            </div>

            <!-- ATR -->
            <div class="flex flex-col items-center border-l border-border-subtle"
                title="Средний истинный диапазон (ATR). Отражает текущую волатильность рынка.">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">ATR</span>
                <span class="text-[10px] font-bold text-text-primary">
                    {{ atr.toFixed(4) }}
                </span>
            </div>

            <!-- EMA Spread -->
            <div class="flex flex-col items-center border-l border-border-subtle"
                title="Расхождение скользящих средних. Показывает дистанцию между EMA20 и EMA50.">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">EMA 20/50</span>
                <span class="text-[10px] font-bold text-text-primary">
                    {{ emaDistance.toFixed(2) }}%
                </span>
            </div>

            <!-- Resistance -->
            <div class="flex flex-col items-center border-l border-border-subtle"
                title="Ближайшие уровни сопротивления, где цена исторически разворачивалась вниз.">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">Сопр</span>
                <span class="text-[10px] font-bold text-brand-red">
                    {{ levels.resistance.length ? levels.resistance[levels.resistance.length - 1].toFixed(2) : '--' }}
                </span>
            </div>

            <!-- Support -->
            <div class="flex flex-col items-center border-l border-border-subtle"
                title="Ближайшие уровни поддержки, где цена исторически отталкивалась вверх.">
                <span class="text-[8px] uppercase font-bold text-text-dim tracking-widest mb-0.5">Подд</span>
                <span class="text-[10px] font-bold text-brand-green">
                    {{ levels.support.length ? levels.support[levels.support.length - 1].toFixed(2) : '--' }}
                </span>
            </div>
        </div>
    </div>
</template>

<script setup>
import { computed } from 'vue';
import { useMarketStore } from '~/stores/market'

const market = useMarketStore()

const props = defineProps({
    rsi: { type: Number, default: 50 },
    ema20: { type: Number, default: 0 },
    ema50: { type: Number, default: 0 },
    atr: { type: Number, default: 0 },
    levels: {
        type: Object,
        default: () => ({ resistance: [], support: [] })
    },
    currentPrice: { type: Number, default: 0 }
});

const trend = computed(() => props.currentPrice > props.ema50 ? 'BULLISH' : 'BEARISH');

// Визуальный индикатор расстояния между EMA
const emaDistance = computed(() => {
    const diff = Math.abs(props.ema20 - props.ema50);
    return Math.min((diff / props.currentPrice) * 1000, 100);
});

const getRsiColor = (val) => {
    if (val > 70) return 'text-brand-red';
    if (val < 30) return 'text-brand-green';
    return 'text-text-primary';
};
</script>