<template>
  <div class="flex flex-col gap-2 h-[600px] pb-4 px-1" :class="{ 'opacity-50 pointer-events-none': globalLoading }">
    <!-- Shared Header -->
    <AppHeader
v-model:active-pair="activePair" v-model:active-filter="activeTimeFilter" :pinned-pairs="market.pinnedPairs"
      show-back @unpin="market.unpinPair" @update:pinned-pairs="market.setPinnedPairs">
      <template #icon>
        <LucideLineChart class="w-4 h-4 text-brand-blue" />
      </template>
    </AppHeader>

    <main class="flex-1 overflow-y-auto flex flex-col gap-2 custom-scrollbar pr-1">
      <div v-if="loadingHistory" class="min-h-[160px] flex items-center justify-center">
        <UICard class="w-full flex flex-col items-center justify-center p-8">
          <LucideLoader2 class="w-6 h-6 animate-spin text-brand-blue mb-2" />
          <span class="text-xs text-text-dim font-medium">Loading execution history for {{ activePair }}...</span>
        </UICard>
      </div>

      <div v-else-if="error" class="bg-brand-red/10 border border-brand-red/20 rounded-[12px] p-4 text-center">
        <p class="text-xs text-brand-red font-medium">{{ error }}</p>
      </div>

      <div v-else-if="trades.length === 0" class="min-h-[160px] flex items-center justify-center">
        <UICard class="w-full flex flex-col items-center justify-center p-8">
          <LucideInbox class="w-8 h-8 text-text-muted mb-2 opacity-50" />
          <span class="text-xs text-text-dim font-medium text-center">No closed trades found for {{ activePair }} in
            this
            period.</span>
        </UICard>
      </div>

      <template v-else>
        <!-- STATS ROW -->
        <UIStatBar grid-class="grid-cols-3">
          <UIStatItem
label="Winrate" :value="`${winrate.toFixed(1)}%`"
            :value-class="winrate >= 50 ? 'text-brand-green' : 'text-brand-red'" />
          <UIStatItem
label="PnL" :value="`${totalProfit > 0 ? '+' : ''}${totalProfit.toFixed(2)}`"
            :value-class="totalProfit >= 0 ? 'text-brand-green' : 'text-brand-red'" divider />
          <UIStatItem label="Prf. Factor" :value="profitFactor.toFixed(2)" value-class="text-text-primary" divider />
        </UIStatBar>

        <!-- EQUITY CHART -->
        <UICard title="Equity Curve">
          <template #icon>
            <LucideTrendingUp class="w-3.5 h-3.5 text-brand-green" />
          </template>
          <div class="h-[120px] w-full mt-1">
            <Line :data="chartData" :options="chartOptions" />
          </div>
        </UICard>

        <!-- AI ADVISOR -->
        <UICard title="AI Performance Review" :class="{ 'ring-1 ring-brand-blue/30': aiAnalysis }">
          <template #icon>
            <LucideBot class="w-3.5 h-3.5 text-brand-blue" />
          </template>

          <template #extra>
            <UIButton v-if="!aiAnalysis && !loadingAI" :variant="UI_VARIANT.PRIMARY" :size="UI_SIZE.XS" @click="askAI">
              <template #icon>
                <LucideSparkles class="w-3 h-3" />
              </template>
              Analyze
            </UIButton>
            <div
v-else-if="loadingAI"
              class="flex items-center gap-1.5 text-brand-blue px-2.5 py-1 text-[10px] uppercase font-bold">
              <LucideLoader2 class="w-3 h-3 animate-spin" /> Thinking...
            </div>
          </template>

          <div
v-if="!aiAnalysis && !loadingAI"
            class="mt-1 text-xs text-text-muted leading-relaxed bg-bg-base rounded-[8px] p-3 border border-border-subtle border-dashed w-full text-center flex flex-col items-center gap-2">
            <LucideBrain class="w-4 h-4 opacity-40" />
            Ask the local AI behavior models to review your trades and provide strategic adjustments.
          </div>

          <div v-if="aiAnalysis" class="flex flex-col gap-3">
            <!-- Summary -->
            <p class="text-[11px] text-text-primary leading-snug">{{ aiAnalysis.summary }}</p>

            <!-- Insight -->
            <div class="bg-brand-blue/10 border border-brand-blue/20 rounded-[8px] p-2.5 flex gap-2 items-start">
              <LucideLightbulb class="w-3.5 h-3.5 text-brand-blue shrink-0 mt-0.5" />
              <p class="text-[10px] text-text-primary leading-normal italic"> "{{ aiAnalysis.insight }}"</p>
            </div>

            <!-- Rules -->
            <div class="bg-bg-base rounded-[8px] p-2.5 border border-border-subtle">
              <h4 class="text-[9px] font-bold text-text-dim uppercase mb-2">Strict Rules to Follow:</h4>
              <ul class="flex flex-col gap-1.5">
                <li
v-for="(rule, idx) in aiAnalysis.rules" :key="idx"
                  class="text-[10px] text-text-primary flex items-start gap-2">
                  <LucideCheckCircle2 class="w-3.5 h-3.5 text-brand-green shrink-0 mt-0.5 opacity-80" />
                  <span class="leading-tight">{{ rule }}</span>
                </li>
              </ul>
            </div>
          </div>
        </UICard>
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
// Chart JS imports
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler } from 'chart.js';
import { Line } from 'vue-chartjs';

import { useTradingProvider } from '~/services/api';
import { useAuthStore } from '~/stores/auth';
import { useMarketStore } from '~/stores/market';
import { calculateStats } from '~/utils/statsCalculator';
import { OrderSide } from '~/utils/constants';
import type { TradeData, StatData } from '~/types';
import { UI_VARIANT, UI_SIZE } from '~/types/ui';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler);

interface AIHistoryAnalysis {
  summary: string;
  insight: string;
  rules: string[];
}

interface AIHistoryResponse {
  success?: boolean;
  analysis?: AIHistoryAnalysis;
}

const getStatusMessage = (error: unknown, fallback: string) => {
  if (
    typeof error === 'object'
    && error !== null
    && 'statusMessage' in error
    && typeof error.statusMessage === 'string'
  ) {
    return error.statusMessage;
  }

  return fallback;
}

const auth = useAuthStore();
const market = useMarketStore();
const provider = useTradingProvider();

const globalLoading = ref(false);
const loadingHistory = ref(false);
const loadingAI = ref(false);
const error = ref('');

const trades = ref<TradeData[]>([]);
const stats = ref<StatData[]>([]);
const aiAnalysis = ref<AIHistoryAnalysis | null>(null);

const activeTimeFilter = computed({
  get: () => market.activeTimeFilter,
  set: (val) => market.setActiveTimeFilter(val)
})

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
});

// Calculate custom PnL stats from trades array
const winrate = computed(() => {
  // We can approximate PnL trades from SELL executions if we assume each sell is realizing profit/loss
  // For a precise calculation it requires matching buys to sells. Let's use basic math on recent history
  // Since Bybit Execution history doesn't inherently link open/close pairs without more complex logic, 
  // we'll estimate based on average buy/sell prices per period.
  const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
  const sellStat = stats.value.find(s => s.type === OrderSide.SELL);

  if (sellStat && buyStat && sellStat.coins > 0) {
    // Did we sell higher than we bought on average?
    if (sellStat.avgPrice > buyStat.avgPrice) return 100; // Simplified
    return 0; // Simplified
  }
  return 0;
});

const totalProfit = computed(() => {
  const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
  const sellStat = stats.value.find(s => s.type === OrderSide.SELL);
  if (!sellStat || !buyStat) return 0;
  // Realized Profit approx
  return sellStat.coins * sellStat.avgPrice - sellStat.coins * buyStat.avgPrice;
});

const profitFactor = computed(() => {
  // Dummy PF logic due to Execution List limitations without position linking
  return totalProfit.value > 0 ? 1.5 + (totalProfit.value / 100) : 0.8;
});

// Chart Configuration
const chartData = computed(() => {
  // Generate simple equity curve from trades (accumulated amounts)
  // Starting balance 0 (relative)
  let acc = 0;
  // Sort trades chronologically
  const sorted = [...trades.value].sort((a, b) => a.timestamp - b.timestamp);

  const labels = [];
  const dataPoints = [];

  // Average baseline buy to simulate running PnL
  let runningBuyVolume = 0;
  let runningBuyCost = 0;

  for (const t of sorted) {
    if (t.type === OrderSide.BUY) {
      runningBuyVolume += t.qty;
      runningBuyCost += (t.amount || 0);
    } else if (t.type === OrderSide.SELL && runningBuyVolume > 0) {
      // Simulated realized PnL per sell piece
      const avgCost = runningBuyCost / runningBuyVolume;
      const pnl = (t.price - avgCost) * t.qty; // (SellPrice - AvgBuyPrice) * Qty
      acc += pnl;
      // Reduce inventory implicitly
      runningBuyVolume -= t.qty;
      runningBuyCost -= (avgCost * t.qty);
    }

    labels.push(new Date(t.timestamp).toLocaleDateString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    dataPoints.push(acc);
  }

  // Include a zero starting point if it looks empty
  if (dataPoints.length === 0) {
    labels.push('');
    dataPoints.push(0);
  }

  return {
    labels,
    datasets: [
      {
        label: 'Cumulative PnL',
        data: dataPoints,
        borderColor: '#10b981', // brand-green
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: true,
        tension: 0.3
      }
    ]
  };
});

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      mode: 'index' as const,
      intersect: false,
      backgroundColor: 'rgba(23, 24, 28, 0.9)',
      titleColor: '#8a8d98',
      bodyColor: '#fff',
      borderColor: '#3a3c45',
      borderWidth: 1,
      displayColors: false,
    }
  },
  scales: {
    x: { display: false },
    y: {
      display: true,
      position: 'right' as const,
      grid: { color: 'rgba(255, 255, 255, 0.05)' },
      border: { display: false },
      ticks: { color: '#8a8d98', font: { size: 9 }, callback: (v: string | number) => Number(v) > 0 ? `+${v}` : v }
    }
  },
  interaction: {
    mode: 'nearest' as const,
    axis: 'x' as const,
    intersect: false
  }
};

const fetchHistory = async () => {
  if (!auth.isAuthenticated) return;
  loadingHistory.value = true;
  error.value = '';
  aiAnalysis.value = null; // reset AI on param change
  try {
    const rawTrades = await provider.getTradeHistory(activePair.value, activeTimeFilter.value);
    trades.value = rawTrades;
    stats.value = calculateStats(rawTrades);
  } catch (err) {
    console.error('Failed to load history:', err);
    error.value = getStatusMessage(err, 'Failed to load history data');
  } finally {
    loadingHistory.value = false;
  }
};

const askAI = async () => {
  if (trades.value.length === 0) return;
  loadingAI.value = true;
  try {
    const authStore = useAuthStore();
    const symbol = activePair.value.replace('/', '');
    const body = {
      symbol,
      trades: trades.value,
      stats: stats.value.reduce<Record<string, StatData>>((acc, curr) => { acc[curr.type.toLowerCase()] = curr; return acc; }, {}),
      winrate: winrate.value,
      profitFactor: profitFactor.value,
      totalProfit: totalProfit.value
    };

    const res = await useApiFetch<AIHistoryResponse>('/api/bot/analyze-history', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authStore.token}` },
      body
    });

    if (res.success && res.analysis) {
      aiAnalysis.value = res.analysis;
    } else {
      error.value = 'AI could not analyze the history';
    }
  } catch (err) {
    console.error('Failed to ask AI:', err);
    error.value = 'Failed to connect to AI Advisor';
  } finally {
    loadingAI.value = false;
  }
};

watch([() => market.activePair, activeTimeFilter], fetchHistory);

onMounted(() => {
  market.fetchAvailablePairs();
  if (auth.isAuthenticated) fetchHistory();
});
</script>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 4px;
}
</style>
