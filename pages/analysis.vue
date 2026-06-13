<template>
  <div class="flex flex-col gap-2 h-full min-h-0 px-1" :class="{ 'opacity-50 pointer-events-none': globalLoading }">
    <!-- Shared Header -->
    <AppHeader
v-model:active-pair="activePair" v-model:active-filter="activeTimeFilter" :pinned-pairs="market.pinnedPairs"
      show-back @unpin="market.unpinPair" @update:pinned-pairs="market.setPinnedPairs">
      <template #icon>
        <LucideLineChart class="w-4 h-4 text-brand-blue" />
      </template>
    </AppHeader>

    <main class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 custom-scrollbar pr-1">
      <AnalysisCopilotCard
        v-if="!loadingHistory && !error"
        v-model:prompt="copilotPrompt"
        :messages="copilotMessages"
        :quick-prompts="copilotQuickPrompts"
        :loading="loadingCopilot"
        :health-label="aiHealthLabel"
        :health-class="aiHealthClass"
        :health-tooltip="aiHealthTooltip"
        @ask="askCopilot"
        @quick-prompt="useCopilotQuickPrompt"
        @check-health="fetchAIHealth" />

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
        <UICard :padding="false">
          <div class="flex bg-bg-surface p-1 rounded-[12px]">
            <UIButton
              :variant="analysisTab === 'performance' ? UI_VARIANT.PRIMARY : UI_VARIANT.GHOST"
              :size="UI_SIZE.SM"
              class="flex-1"
              @click="navigateToCurve">
              <template #icon>
                <LucideActivity class="w-3.5 h-3.5" />
              </template>
              Curve
            </UIButton>
            <UIButton
              :variant="analysisTab === 'basket' ? UI_VARIANT.SUCCESS : UI_VARIANT.GHOST"
              :size="UI_SIZE.SM"
              class="flex-1"
              @click="navigateToBasket">
              <template #icon>
                <LucideBoxes class="w-3.5 h-3.5" />
              </template>
              Basket
            </UIButton>
          </div>
        </UICard>

        <NuxtPage />
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, provide, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useLocalStorage } from '@vueuse/core';

import AnalysisCopilotCard from '~/components/Analysis/CopilotCard.vue';
import { useAnalysisBasketModel } from '~/composables/useAnalysisBasketModel';
import { analysisRouteContextKey } from '~/composables/useAnalysisRouteContext';
import { usePerformanceAnalysis } from '~/composables/usePerformanceAnalysis';
import { useTradingProvider } from '~/services/api';
import { useAuthStore } from '~/stores/auth';
import { useMarketStore } from '~/stores/market';
import { useVirtualOrdersStore } from '~/stores/virtualOrders';
import { useBybitWS } from '~/composables/useBybitWS';
import { getStatusMessage, isHttpStatusCode } from '~/utils/httpErrors';
import {
  actionTooltips,
  backtestTooltips,
  basketTooltips,
  COPILOT_MESSAGE_LIMIT,
  COPILOT_RECENT_DECISION_LIMIT,
  COPILOT_RECENT_TRADE_LIMIT,
  copilotQuickPrompts,
  DEFAULT_DECISION_REVIEW_HORIZON_DAYS,
  governorTooltips,
  ledgerTooltips,
  MARKET_CANDLE_INTERVAL,
  reviewHorizons,
  reviewTooltips,
  sellDelayTooltips
} from '~/utils/analysisConfig';
import type { MarketCandle, TradeData } from '~/types';
import type {
  AIHealthResponse,
  BasketSection,
  CopilotApiResponse,
  CopilotMessage,
  DecisionJournalEntry
} from '~/types/analysis';
import { UI_VARIANT, UI_SIZE } from '~/types/ui';
import {
  ANALYSIS_CURVE_PATH,
  getAnalysisBasketPath,
  isBasketRoutePath,
  normalizeBasketRouteSection
} from '~/utils/analysisRoutes';

const auth = useAuthStore();
const market = useMarketStore();
const virtualOrdersStore = useVirtualOrdersStore();

const logoutOnUnauthorized = (error: unknown) => {
  if (!isHttpStatusCode(error, 401)) return false;
  auth.logout();
  return true;
};
const provider = useTradingProvider();
const { publicStatus } = useBybitWS();
const route = useRoute();
const router = useRouter();

const globalLoading = ref(false);
const loadingHistory = ref(false);
const loadingAIHealth = ref(false);
const loadingCopilot = ref(false);
const error = ref('');

const trades = ref<TradeData[]>([]);
const marketCandles = ref<MarketCandle[]>([]);
const { winrate, totalProfit, profitFactor, chartData, chartOptions } = usePerformanceAnalysis(trades);
const aiHealth = ref<AIHealthResponse | null>(null);
const copilotPrompt = ref('');
const copilotMessages = ref<CopilotMessage[]>([]);
const lastBasketSection = useLocalStorage<BasketSection>('analysis_basket_section', 'overview');
const sellDelayHighs = useLocalStorage<Record<string, number>>('grid_sell_delay_highs', {});
const trailingBacktestSettings = useLocalStorage<Record<string, { profitPct: number; trailPct: number; splitFixedSellPct?: number }>>(
  'grid_trailing_backtest_settings',
  {}
);
const riskGovernorSettings = useLocalStorage<Record<string, { targetMonthlyPct: number; maxOpenExposurePct: number }>>(
  'grid_risk_governor_settings',
  {}
);
const decisionJournal = useLocalStorage<DecisionJournalEntry[]>('grid_decision_journal', []);
const decisionReviewHorizonDays = useLocalStorage<number>(
  'grid_decision_review_horizon_days',
  DEFAULT_DECISION_REVIEW_HORIZON_DAYS
);
const journalNote = ref('');

const activeTimeFilter = computed({
  get: () => market.activeTimeFilter,
  set: (val) => market.setActiveTimeFilter(val)
})

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
});

const analysisTab = computed<'performance' | 'basket'>(() => {
  return isBasketRoutePath(route.path) ? 'basket' : 'performance';
});

const navigateToCurve = () => {
  router.push(ANALYSIS_CURVE_PATH);
};

const navigateToBasket = () => {
  router.push(getAnalysisBasketPath(lastBasketSection.value));
};

const effectiveCurrentPrice = computed(() => {
  if (market.currentTicker.price > 0) return market.currentTicker.price;
  return [...trades.value].sort((a, b) => b.timestamp - a.timestamp)[0]?.price ?? 0;
});

const aiHealthLabel = computed(() => {
  if (loadingAIHealth.value) return 'checking';
  if (!aiHealth.value) return 'AI unknown';
  return aiHealth.value.ready
    ? `${aiHealth.value.provider ?? 'ai'}:${aiHealth.value.model ?? 'model'}`
    : 'AI not ready';
});

const aiHealthClass = computed(() => {
  if (loadingAIHealth.value) return 'checking';
  if (aiHealth.value?.ready) return 'ready';
  return 'error';
});

const formatAIHealthReason = (reason?: string) => {
  if (!reason) return '';
  if (reason.includes('Ollama is not reachable')) {
    const host = aiHealth.value?.host ? ` на ${aiHealth.value.host}` : '';
    return `Ollama недоступна${host}. Запусти Ollama или переключи AI_PROVIDER=openai и проверь OPENAI_API_KEY.`;
  }
  if (reason.toLowerCase().includes('fetch failed')) return 'Не удалось подключиться к AI provider.';
  return reason;
};

const aiHealthTooltip = computed(() => {
  if (!aiHealth.value) return 'Нажми, чтобы проверить настроенный AI provider.';
  const reason = formatAIHealthReason(aiHealth.value.reason);

  return [
    `Провайдер: ${aiHealth.value.provider ?? 'неизвестно'}`,
    `Модель: ${aiHealth.value.model ?? 'неизвестно'}`,
    `Хост: ${aiHealth.value.host ?? 'неизвестно'}`,
    reason ? `Причина: ${reason}` : ''
  ].filter(Boolean).join(' · ');
});

const basketModel = useAnalysisBasketModel({
  trades,
  marketCandles,
  effectiveCurrentPrice,
  activePair,
  activeTimeFilter,
  currentTicker: computed(() => market.currentTicker),
  activePairRules: computed(() => market.activePairRules),
  publicStatus,
  sellDelayHighs,
  trailingBacktestSettings,
  riskGovernorSettings,
  decisionJournal,
  decisionReviewHorizonDays,
  journalNote
});

const {
  basket,
  sourceLedger,
  loadedWindowDays,
  basketSections,
  priceVsBreakEvenClass,
  priceSourceLabel,
  sellDelayPlan,
  sellDelayModeClass,
  actionCenter,
  recommendedBuyAmount,
  recommendedBuyPrice,
  recommendedGridStepPct,
  riskRoomAmount,
  openExposurePct,
  maxOpenExposurePct,
  monthlyRealizedPacePct,
  goalGapPct,
  goalGapAmount,
  riskGovernor,
  backtestProfitPct,
  backtestTrailPct,
  splitFixedSellPct,
  targetMonthlyPct,
  splitBacktest,
  trailingBacktest,
  bestSplitBacktest,
  isCandleBacktest,
  pairDecisionJournal,
  recentDecisionJournal,
  recentDecisionReviews,
  reviewSummary,
  logDecision,
  removeJournalEntry,
  clearPairJournal,
  visibleBuckets,
  ledgerRiskBuckets,
  ledgerWorstBucket,
  ledgerRecoveredCount,
  ledgerStuckCost,
  formatCurrency,
  signedCurrency,
  formatPrice,
  formatQty,
  signedPercent,
  toneClass,
  resetSellDelayHigh,
  formatJournalTime,
  journalEntryTooltip,
  journalKindClass,
  journalDecisionClass,
  bucketStatus,
  bucketBadgeClass,
  bucketStatusTooltip,
  bucketTotalTooltip,
  bucketBarTooltip,
  bucketBarWidth,
  ledgerBucketTooltip,
  bucketCellTooltip,
  sellDelayTrailPct
} = basketModel;

const fetchHistory = async () => {
  if (!auth.isAuthenticated) return;
  loadingHistory.value = true;
  error.value = '';
  try {
    const rawTrades = await provider.getTradeHistory(activePair.value, activeTimeFilter.value);
    trades.value = rawTrades;
    virtualOrdersStore.syncSellPlansFromTrades(activePair.value, rawTrades, effectiveCurrentPrice.value);

    try {
      marketCandles.value = await provider.getMarketCandles(activePair.value, activeTimeFilter.value, MARKET_CANDLE_INTERVAL);
    } catch (candleError) {
      console.warn('Failed to load market candles for backtest:', candleError);
      marketCandles.value = [];
    }
  } catch (err) {
    if (logoutOnUnauthorized(err)) {
      error.value = 'Session expired. Login again.';
      return;
    }

    console.error('Failed to load history:', err);
    error.value = getStatusMessage(err, 'Failed to load history data');
  } finally {
    loadingHistory.value = false;
  }
};

const fetchAIHealth = async () => {
  if (!auth.isAuthenticated) return;
  loadingAIHealth.value = true;
  try {
    aiHealth.value = await useApiFetch<AIHealthResponse>('/api/bot/health', {
      headers: { Authorization: `Bearer ${auth.token}` }
    });
  } catch (err) {
    if (logoutOnUnauthorized(err)) {
      aiHealth.value = {
        success: false,
        ready: false,
        provider: 'unknown',
        model: 'not configured',
        reason: 'Session expired. Login again.'
      };
      return;
    }

    console.error('Failed to check AI health:', err);
    aiHealth.value = {
      success: false,
      ready: false,
      provider: 'unknown',
      model: 'not configured',
      reason: getStatusMessage(err, 'AI health check failed')
    };
  } finally {
    loadingAIHealth.value = false;
  }
};

const buildCopilotContext = () => ({
  pair: activePair.value,
  timeFilter: activeTimeFilter.value,
  livePrice: effectiveCurrentPrice.value,
  publicWs: publicStatus.value,
  performance: {
    winratePct: winrate.value,
    totalProfit: totalProfit.value,
    profitFactor: profitFactor.value,
    tradeCount: trades.value.length,
    loadedWindowDays: loadedWindowDays.value,
  },
  basket: {
    pnl: basket.value.totalPnl,
    roiPct: basket.value.totalRoi,
    breakEvenPrice: basket.value.cashBreakEvenPrice,
    distanceToBreakEvenPct: basket.value.distanceToBreakEvenPct,
    avgOpenPrice: basket.value.avgOpenPrice,
    openCost: basket.value.remainingCostBasis,
    openQty: basket.value.openQty,
    oldestOpenAgeDays: basket.value.oldestOpenAgeDays,
    returnedCapitalPct: basket.value.returnedCapitalPct,
  },
  actionCenter: {
    decision: actionCenter.value.decision,
    reason: actionCenter.value.reason,
    nextBuyAmount: recommendedBuyAmount.value,
    nextBuyPrice: recommendedBuyPrice.value,
    gridStepPct: recommendedGridStepPct.value,
    sellPlan: actionCenter.value.sellPlanLabel,
    sellPlanDetail: actionCenter.value.sellPlanDetail,
    evidence: actionCenter.value.evidence,
  },
  risk: {
    state: riskGovernor.value.state,
    reason: riskGovernor.value.reason,
    openLoadPct: openExposurePct.value,
    monthlyPacePct: monthlyRealizedPacePct.value,
    riskRoomAmount: riskRoomAmount.value,
  },
  sellDelay: {
    mode: sellDelayPlan.value.mode,
    stopPrice: sellDelayPlan.value.stopPrice,
    readyCost: sellDelayPlan.value.readyOpenCost,
    readyQty: sellDelayPlan.value.readyQty,
    readyBucketCount: sellDelayPlan.value.readyBucketCount,
  },
  backtest: {
    profitPct: backtestProfitPct.value,
    trailPct: backtestTrailPct.value,
    splitFixedSellPct: splitFixedSellPct.value,
    splitPnl: splitBacktest.value.totalPnl,
    fixedPnl: trailingBacktest.value.fixedTotalPnl,
    trailingPnl: trailingBacktest.value.trailingTotalPnl,
    bestSplit: bestSplitBacktest.value
      ? {
          fixedSellPct: bestSplitBacktest.value.fixedSellPct,
          totalPnl: bestSplitBacktest.value.totalPnl,
          openQty: bestSplitBacktest.value.openQty,
        }
      : null,
  },
  decisionReview: {
    horizonDays: decisionReviewHorizonDays.value,
    reviewed: reviewSummary.value.reviewed,
    qualityPct: reviewSummary.value.goodRate,
    mainLeak: reviewSummary.value.mainLeak,
    mainLeakDetail: reviewSummary.value.mainLeakDetail,
  },
  recentDecisions: recentDecisionJournal.value.slice(0, COPILOT_RECENT_DECISION_LIMIT).map(entry => ({
    kind: entry.kind,
    decision: entry.decision,
    note: entry.note,
    price: entry.currentPrice,
    createdAt: entry.createdAt,
  })),
  recentTrades: trades.value.slice(0, COPILOT_RECENT_TRADE_LIMIT).map(trade => ({
    type: trade.type,
    price: trade.price,
    qty: trade.qty,
    amount: trade.amount,
    timestamp: trade.timestamp,
  })),
});

const askCopilot = async () => {
  const prompt = copilotPrompt.value.trim();
  if (!prompt || loadingCopilot.value) return;

  const userMessage: CopilotMessage = {
    id: `user-${Date.now()}`,
    role: 'user',
    text: prompt,
    actions: [],
  };
  copilotMessages.value = [userMessage, ...copilotMessages.value].slice(0, COPILOT_MESSAGE_LIMIT);
  copilotPrompt.value = '';
  loadingCopilot.value = true;

  try {
    const res = await useApiFetch<CopilotApiResponse>('/api/bot/copilot', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: {
        question: prompt,
        context: buildCopilotContext(),
      }
    });

    const answer = res.response;
    if (!res.success || !answer) {
      throw new Error('AI copilot returned an empty response');
    }

    const assistantMessage: CopilotMessage = {
      id: `assistant-${Date.now()}`,
      role: 'assistant',
      text: answer.answer,
      actions: answer.actions,
      risk: answer.risk,
    };
    copilotMessages.value = [assistantMessage, ...copilotMessages.value].slice(0, COPILOT_MESSAGE_LIMIT);
  } catch (err) {
    if (logoutOnUnauthorized(err)) {
      const errorMessage: CopilotMessage = {
        id: `assistant-auth-${Date.now()}`,
        role: 'assistant',
        text: 'Session expired. Login again.',
        actions: ['Login again'],
        risk: 'Auth',
      };
      copilotMessages.value = [errorMessage, ...copilotMessages.value].slice(0, COPILOT_MESSAGE_LIMIT);
      return;
    }

    console.error('Failed to ask copilot:', err);
    const errorMessage: CopilotMessage = {
      id: `assistant-error-${Date.now()}`,
      role: 'assistant',
      text: getStatusMessage(err, 'AI copilot failed. Check provider settings and try again.'),
      actions: ['Check AI Health', 'Verify OPENAI_API_KEY or Ollama server'],
      risk: 'Unknown',
    };
    copilotMessages.value = [errorMessage, ...copilotMessages.value].slice(0, COPILOT_MESSAGE_LIMIT);
  } finally {
    loadingCopilot.value = false;
  }
};

const useCopilotQuickPrompt = (prompt: string) => {
  copilotPrompt.value = prompt;
  askCopilot();
};

provide(analysisRouteContextKey, {
  winrate,
  totalProfit,
  profitFactor,
  chartData,
  chartOptions,
  loadingCopilot,
  useCopilotQuickPrompt,
  activePair,
  basketSections,
  basket,
  sourceLedger,
  effectiveCurrentPrice,
  priceVsBreakEvenClass,
  priceSourceLabel,
  sellDelayPlan,
  sellDelayModeClass,
  actionCenter,
  recommendedBuyAmount,
  riskRoomAmount,
  openExposurePct,
  maxOpenExposurePct,
  monthlyRealizedPacePct,
  goalGapPct,
  goalGapAmount,
  riskGovernor,
  backtestProfitPct,
  backtestTrailPct,
  splitFixedSellPct,
  targetMonthlyPct,
  splitBacktest,
  trailingBacktest,
  bestSplitBacktest,
  isCandleBacktest,
  marketCandles,
  pairDecisionJournal,
  recentDecisionJournal,
  recentDecisionReviews,
  reviewSummary,
  decisionReviewHorizonDays,
  journalNote,
  logDecision,
  removeJournalEntry,
  clearPairJournal,
  visibleBuckets,
  ledgerRiskBuckets,
  ledgerWorstBucket,
  ledgerRecoveredCount,
  ledgerStuckCost,
  formatCurrency,
  signedCurrency,
  formatPrice,
  formatQty,
  signedPercent,
  toneClass,
  resetSellDelayHigh,
  formatJournalTime,
  journalEntryTooltip,
  journalKindClass,
  journalDecisionClass,
  bucketStatus,
  bucketBadgeClass,
  bucketStatusTooltip,
  bucketTotalTooltip,
  bucketBarTooltip,
  bucketBarWidth,
  ledgerBucketTooltip,
  bucketCellTooltip,
  basketTooltips,
  sellDelayTooltips,
  actionTooltips,
  backtestTooltips,
  governorTooltips,
  ledgerTooltips,
  reviewTooltips,
  reviewHorizons,
  sellDelayTrailPct
});

watch([() => market.activePair, activeTimeFilter], fetchHistory);

watch(
  () => route.params.section,
  (section) => {
    if (!isBasketRoutePath(route.path)) return;
    lastBasketSection.value = normalizeBasketRouteSection(section);
  },
  { immediate: true }
);

onMounted(() => {
  market.fetchAvailablePairs();
  fetchAIHealth();
  if (auth.isAuthenticated) fetchHistory();
});
</script>

<style src="~/assets/css/analysis-page.css"></style>
