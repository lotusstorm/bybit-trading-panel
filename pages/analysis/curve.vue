<template>
  <AnalysisPerformancePanel
    :winrate="winrate"
    :total-profit="totalProfit"
    :profit-factor="profitFactor"
    :chart-data="chartData"
    :chart-options="chartOptions"
    :loading-copilot="loadingCopilot"
    @review="useCopilotQuickPrompt(performanceReviewPrompt)" />
</template>

<script setup lang="ts">
import { useAnalysisRouteContext } from '~/composables/useAnalysisRouteContext';
import { performanceReviewPrompt } from '~/utils/analysisConfig';

const {
  winrate,
  totalProfit,
  profitFactor,
  chartData,
  chartOptions,
  loadingCopilot,
  useCopilotQuickPrompt
} = useAnalysisRouteContext();
</script>
