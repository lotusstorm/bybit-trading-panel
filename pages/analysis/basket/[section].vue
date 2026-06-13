<template>
  <div class="flex flex-col gap-2">
    <BasketSectionNav
      :model-value="basketSection"
      :items="basketSections"
      @update:model-value="navigateBasketSection" />

    <AnalysisBasketOverviewPanel
      v-if="basketSection === 'overview'"
      :basket="basket"
      :effective-current-price="effectiveCurrentPrice"
      :price-vs-break-even-class="priceVsBreakEvenClass"
      :basket-tooltips="basketTooltips"
      :sell-delay-tooltips="sellDelayTooltips"
      :action-tooltips="actionTooltips"
      :sell-delay-plan="sellDelayPlan"
      :sell-delay-mode-class="sellDelayModeClass"
      :sell-delay-trail-pct="sellDelayTrailPct"
      :price-source-label="priceSourceLabel"
      :action-center="actionCenter"
      :recommended-buy-amount="recommendedBuyAmount"
      :risk-room-amount="riskRoomAmount"
      :open-exposure-pct="openExposurePct"
      :max-open-exposure-pct="maxOpenExposurePct"
      :format-price="formatPrice"
      :format-currency="formatCurrency"
      :signed-currency="signedCurrency"
      :signed-percent="signedPercent"
      :format-qty="formatQty"
      :tone-class="toneClass"
      @reset-sell-delay-high="resetSellDelayHigh" />

    <AnalysisBasketJournalPanel
      v-else-if="basketSection === 'journal'"
      v-model:journal-note="journalNote"
      :active-pair="activePair"
      :pair-decision-journal-count="pairDecisionJournal.length"
      :recent-decision-journal="recentDecisionJournal"
      :recent-decision-reviews="recentDecisionReviews"
      :review-summary="reviewSummary"
      :review-horizons="reviewHorizons"
      :decision-review-horizon-days="decisionReviewHorizonDays"
      :is-candle-backtest="isCandleBacktest"
      :candle-count="marketCandles.length"
      :review-tooltips="reviewTooltips"
      :format-currency="formatCurrency"
      :signed-percent="signedPercent"
      :tone-class="toneClass"
      :format-journal-time="formatJournalTime"
      :journal-entry-tooltip="journalEntryTooltip"
      :journal-kind-class="journalKindClass"
      :journal-decision-class="journalDecisionClass"
      @update:decision-review-horizon-days="decisionReviewHorizonDays = $event"
      @log-decision="logDecision"
      @remove-journal-entry="removeJournalEntry"
      @clear-pair-journal="clearPairJournal" />

    <AnalysisBasketStrategyPanel
      v-else-if="basketSection === 'strategy'"
      :backtest-profit-pct="backtestProfitPct"
      :backtest-trail-pct="backtestTrailPct"
      :split-fixed-sell-pct="splitFixedSellPct"
      :target-monthly-pct="targetMonthlyPct"
      :max-open-exposure-pct="maxOpenExposurePct"
      :split-backtest="splitBacktest"
      :trailing-backtest="trailingBacktest"
      :best-split-backtest="bestSplitBacktest"
      :is-candle-backtest="isCandleBacktest"
      :candle-count="marketCandles.length"
      :risk-governor="riskGovernor"
      :monthly-realized-pace-pct="monthlyRealizedPacePct"
      :goal-gap-pct="goalGapPct"
      :goal-gap-amount="goalGapAmount"
      :open-exposure-pct="openExposurePct"
      :basket-remaining-cost-basis="basket.remainingCostBasis"
      :backtest-tooltips="backtestTooltips"
      :governor-tooltips="governorTooltips"
      :format-currency="formatCurrency"
      :signed-currency="signedCurrency"
      :signed-percent="signedPercent"
      :format-qty="formatQty"
      :tone-class="toneClass"
      @update:backtest-profit-pct="backtestProfitPct = $event"
      @update:backtest-trail-pct="backtestTrailPct = $event"
      @update:split-fixed-sell-pct="splitFixedSellPct = $event"
      @update:target-monthly-pct="targetMonthlyPct = $event"
      @update:max-open-exposure-pct="maxOpenExposurePct = $event" />

    <AnalysisBasketLedgerPanel
      v-else-if="basketSection === 'ledger'"
      :source-sell-count="sourceLedger.sellCount"
      :ledger-recovered-count="ledgerRecoveredCount"
      :ledger-stuck-cost="ledgerStuckCost"
      :ledger-risk-buckets="ledgerRiskBuckets"
      :ledger-worst-bucket="ledgerWorstBucket"
      :visible-buckets="visibleBuckets"
      :ledger-tooltips="ledgerTooltips"
      :format-currency="formatCurrency"
      :format-price="formatPrice"
      :signed-currency="signedCurrency"
      :tone-class="toneClass"
      :bucket-status="bucketStatus"
      :bucket-badge-class="bucketBadgeClass"
      :bucket-status-tooltip="bucketStatusTooltip"
      :bucket-total-tooltip="bucketTotalTooltip"
      :bucket-bar-tooltip="bucketBarTooltip"
      :bucket-bar-width="bucketBarWidth"
      :ledger-bucket-tooltip="ledgerBucketTooltip"
      :bucket-cell-tooltip="bucketCellTooltip" />
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import BasketSectionNav from '~/components/Analysis/BasketSectionNav.vue';
import { useAnalysisRouteContext } from '~/composables/useAnalysisRouteContext';
import type { BasketSection } from '~/types/analysis';
import {
  getAnalysisBasketPath,
  isKnownBasketRouteSection,
  normalizeBasketRouteSection
} from '~/utils/analysisRoutes';

const route = useRoute();
const router = useRouter();
const basketSection = computed(() => normalizeBasketRouteSection(route.params.section));

const {
  activePair,
  basketSections,
  basket,
  sourceLedger,
  effectiveCurrentPrice,
  priceVsBreakEvenClass,
  basketTooltips,
  sellDelayTooltips,
  actionTooltips,
  sellDelayPlan,
  sellDelayModeClass,
  sellDelayTrailPct,
  priceSourceLabel,
  actionCenter,
  recommendedBuyAmount,
  riskRoomAmount,
  openExposurePct,
  maxOpenExposurePct,
  formatPrice,
  formatCurrency,
  signedCurrency,
  signedPercent,
  formatQty,
  toneClass,
  resetSellDelayHigh,
  journalNote,
  pairDecisionJournal,
  recentDecisionJournal,
  recentDecisionReviews,
  reviewSummary,
  reviewHorizons,
  decisionReviewHorizonDays,
  isCandleBacktest,
  marketCandles,
  reviewTooltips,
  formatJournalTime,
  journalEntryTooltip,
  journalKindClass,
  journalDecisionClass,
  logDecision,
  removeJournalEntry,
  clearPairJournal,
  backtestProfitPct,
  backtestTrailPct,
  splitFixedSellPct,
  targetMonthlyPct,
  splitBacktest,
  trailingBacktest,
  bestSplitBacktest,
  riskGovernor,
  monthlyRealizedPacePct,
  goalGapPct,
  goalGapAmount,
  ledgerRecoveredCount,
  ledgerStuckCost,
  ledgerRiskBuckets,
  ledgerWorstBucket,
  visibleBuckets,
  ledgerTooltips,
  bucketStatus,
  bucketBadgeClass,
  bucketStatusTooltip,
  bucketTotalTooltip,
  bucketBarTooltip,
  bucketBarWidth,
  ledgerBucketTooltip,
  bucketCellTooltip
} = useAnalysisRouteContext();

const navigateBasketSection = (section: string) => {
  router.push(getAnalysisBasketPath(section as BasketSection));
};

watch(
  () => route.params.section,
  (section) => {
    if (!isKnownBasketRouteSection(section)) {
      router.replace(getAnalysisBasketPath('overview'));
    }
  },
  { immediate: true }
);
</script>
