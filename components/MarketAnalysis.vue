<template>
    <div class="bg-[#121212] border border-[#2a2a2a] rounded-lg p-4 text-gray-200 font-sans w-full max-w-md">
        <div class="flex justify-between items-center mb-4">
            <h3 class="text-sm font-bold uppercase tracking-wider text-gray-400">Технический анализ</h3>
            <span :class="trend === 'BULLISH' ? 'text-green-500 bg-green-500/10' : 'text-red-500 bg-red-500/10'"
                class="px-2 py-0.5 rounded text-[10px] font-bold">
                {{ trend }}
            </span>
        </div>

        <div class="grid grid-cols-2 gap-3 mb-4">
            <div class="bg-[#1a1a1a] p-3 rounded border border-[#222]">
                <div class="text-[10px] text-gray-500 uppercase mb-1">RSI (14)</div>
                <div class="text-xl font-mono" :class="getRsiColor(rsi)">{{ rsi.toFixed(2) }}</div>
            </div>
            <div class="bg-[#1a1a1a] p-3 rounded border border-[#222]">
                <div class="text-[10px] text-gray-500 uppercase mb-1">ATR (Волатильность)</div>
                <div class="text-xl font-mono text-blue-400">{{ atr.toFixed(4) }}</div>
            </div>
        </div>

        <div class="space-y-2 mb-4">
            <div class="flex justify-between text-xs font-mono">
                <span class="text-gray-500">EMA 20</span>
                <span class="text-gray-300">{{ ema20.toFixed(2) }}</span>
            </div>
            <div class="flex justify-between text-xs font-mono">
                <span class="text-gray-500">EMA 50</span>
                <span class="text-gray-300">{{ ema50.toFixed(2) }}</span>
            </div>
            <div class="w-full bg-gray-800 h-1 rounded-full overflow-hidden">
                <div class="h-full bg-blue-500 transition-all duration-500" :style="{ width: emaDistance + '%' }"></div>
            </div>
        </div>

        <div class="grid grid-cols-2 gap-2 border-t border-[#2a2a2a] pt-4">
            <div>
                <div class="text-[10px] text-red-500/70 uppercase mb-2 font-bold">Сопротивление</div>
                <div v-for="res in levels.resistance" :key="res" class="text-xs font-mono text-red-400 mb-1">
                    {{ res.toFixed(2) }}
                </div>
            </div>
            <div class="text-right">
                <div class="text-[10px] text-green-500/70 uppercase mb-2 font-bold">Поддержка</div>
                <div v-for="sup in levels.support" :key="sup" class="text-xs font-mono text-green-400 mb-1">
                    {{ sup.toFixed(2) }}
                </div>
            </div>
        </div>
    </div>
</template>

<script setup>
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
    if (val > 70) return 'text-red-500';
    if (val < 30) return 'text-green-500';
    return 'text-gray-200';
};
</script>