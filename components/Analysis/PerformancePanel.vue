<template>
  <div class="flex flex-col gap-2">
    <UIStatBar grid-class="grid-cols-3">
      <UIStatItem
        label="Winrate"
        :value="`${winrate.toFixed(1)}%`"
        :value-class="winrate >= 50 ? 'text-brand-green' : 'text-brand-red'" />
      <UIStatItem
        label="PnL"
        :value="`${totalProfit > 0 ? '+' : ''}${totalProfit.toFixed(2)}`"
        :value-class="totalProfit >= 0 ? 'text-brand-green' : 'text-brand-red'"
        divider />
      <UIStatItem
        label="Prf. Factor"
        :value="formattedProfitFactor"
        value-class="text-text-primary"
        divider />
    </UIStatBar>

    <UICard title="Equity Curve">
      <template #icon>
        <LucideTrendingUp class="w-3.5 h-3.5 text-brand-green" />
      </template>

      <template #extra>
        <UIButton
          :variant="UI_VARIANT.PRIMARY"
          :size="UI_SIZE.XS"
          :loading="loadingCopilot"
          :disabled="loadingCopilot"
          title="Попросить Copilot разобрать эту кривую и текущий торговый контекст"
          @click="emit('review')">
          <template #icon>
            <LucideSparkles class="w-3 h-3" />
          </template>
          Ask Copilot
        </UIButton>
      </template>

      <div class="h-[120px] w-full mt-1">
        <Line :data="chartData" :options="chartOptions" />
      </div>
    </UICard>
  </div>
</template>

<script setup lang="ts">
import {
  CategoryScale,
  Chart as ChartJS,
  Filler,
  LineElement,
  LinearScale,
  PointElement,
  Title,
  Tooltip,
  type ChartData,
  type ChartOptions
} from 'chart.js';
import { computed } from 'vue';
import { Line } from 'vue-chartjs';

import { UI_SIZE, UI_VARIANT } from '~/types/ui';

const props = defineProps<{
  winrate: number;
  totalProfit: number;
  profitFactor: number;
  chartData: ChartData<'line'>;
  chartOptions: ChartOptions<'line'>;
  loadingCopilot: boolean;
}>();

const emit = defineEmits<{
  (event: 'review'): void;
}>();

const formattedProfitFactor = computed(() => {
  if (Number.isFinite(props.profitFactor)) return props.profitFactor.toFixed(2);
  return '∞';
});

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler);
</script>
