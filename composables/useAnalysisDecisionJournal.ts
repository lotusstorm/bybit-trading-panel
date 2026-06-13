import { computed, type ComputedRef, type Ref } from 'vue';

import type { MarketCandle } from '~/types';
import type {
  DecisionJournalEntry,
  DecisionJournalKind,
  DecisionReview,
  DecisionReviewVerdict
} from '~/types/analysis';
import {
  ACTION_CENTER_BADGE,
  DEFAULT_BACKTEST_SETTINGS,
  GRID_STEP_SETTINGS,
  MS_PER_DAY
} from '~/utils/analysisConfig';
import type {
  AnalysisActionCenter,
  AnalysisRiskGovernor,
  AnalysisSellDelayPlan
} from '~/composables/useAnalysisRouteContext';
import type { GridBasketAnalysis } from '~/utils/gridBasketCalculator';
import type { SplitSellBacktestResult } from '~/utils/trailingBacktest';

type ReadableRef<T> = Ref<T> | ComputedRef<T>;
type NumberFormatter = (value: number) => string;

interface ActionSellSettings {
  fixedSellPct: number;
  profitPct: number;
  trailPct: number;
  label: string;
  detail: string;
}

interface UseAnalysisDecisionJournalOptions {
  decisionJournal: Ref<DecisionJournalEntry[]>;
  decisionReviewHorizonDays: Ref<number>;
  journalNote: Ref<string>;
  activePair: ReadableRef<string>;
  activeTimeFilter: ReadableRef<string>;
  marketCandles: Ref<MarketCandle[]>;
  effectiveCurrentPrice: ReadableRef<number>;
  basket: ReadableRef<GridBasketAnalysis>;
  actionCenter: ReadableRef<AnalysisActionCenter>;
  openExposurePct: ReadableRef<number>;
  monthlyRealizedPacePct: ReadableRef<number>;
  targetMonthlyPct: ReadableRef<number>;
  recommendedBuyAmount: ReadableRef<number>;
  recommendedBuyPrice: ReadableRef<number>;
  recommendedGridStepPct: ReadableRef<number>;
  actionSellSettings: ReadableRef<ActionSellSettings>;
  riskGovernor: ReadableRef<AnalysisRiskGovernor>;
  sellDelayPlan: ReadableRef<AnalysisSellDelayPlan>;
  splitBacktest: ReadableRef<SplitSellBacktestResult>;
  ledgerStuckCost: ReadableRef<number>;
  formatCurrency: NumberFormatter;
  signedCurrency: NumberFormatter;
  formatPrice: NumberFormatter;
  signedPercent: NumberFormatter;
}

export const useAnalysisDecisionJournal = ({
  decisionJournal,
  decisionReviewHorizonDays,
  journalNote,
  activePair,
  activeTimeFilter,
  marketCandles,
  effectiveCurrentPrice,
  basket,
  actionCenter,
  openExposurePct,
  monthlyRealizedPacePct,
  targetMonthlyPct,
  recommendedBuyAmount,
  recommendedBuyPrice,
  recommendedGridStepPct,
  actionSellSettings,
  riskGovernor,
  sellDelayPlan,
  splitBacktest,
  ledgerStuckCost,
  formatCurrency,
  signedCurrency,
  formatPrice,
  signedPercent
}: UseAnalysisDecisionJournalOptions) => {
  const pairDecisionJournal = computed(() => {
    return decisionJournal.value
      .filter(entry => entry.pair === activePair.value)
      .sort((a, b) => b.createdAt - a.createdAt);
  });

  const recentDecisionJournal = computed(() => pairDecisionJournal.value.slice(0, 6));

  const getEntryProfitPct = (entry: DecisionJournalEntry) => {
    if (Number.isFinite(entry.sellProfitPct)) return entry.sellProfitPct ?? DEFAULT_BACKTEST_SETTINGS.profitPct;
    const match = entry.sellPlanDetail.match(/\+([0-9.]+)%/);
    const parsed = match ? Number(match[1]) : NaN;
    return Number.isFinite(parsed) ? parsed : DEFAULT_BACKTEST_SETTINGS.profitPct;
  };

  const getReviewVerdictClass = (verdict: DecisionReviewVerdict) => {
    if (verdict === 'Good') return 'text-brand-green';
    if (verdict === 'Early' || verdict === 'Late' || verdict === 'Risky') return 'text-brand-red';
    if (verdict === 'Pending') return 'text-text-muted';
    return 'text-amber-300';
  };

  const getDecisionReview = (entry: DecisionJournalEntry): DecisionReview => {
    const horizonMs = decisionReviewHorizonDays.value * MS_PER_DAY;
    const cutoff = entry.createdAt + horizonMs;
    const now = Date.now();
    const futureCandles = marketCandles.value.filter((candle) => {
      return candle.timestamp >= entry.createdAt && candle.timestamp <= Math.min(cutoff, now);
    });
    const complete = now >= cutoff;
    const lastPrice = futureCandles.at(-1)?.close ?? effectiveCurrentPrice.value;
    const high = futureCandles.length > 0
      ? Math.max(...futureCandles.map(candle => candle.high))
      : Math.max(entry.currentPrice, lastPrice);
    const low = futureCandles.length > 0
      ? Math.min(...futureCandles.map(candle => candle.low))
      : Math.min(entry.currentPrice, lastPrice);
    const movePct = entry.currentPrice > 0 ? (lastPrice - entry.currentPrice) / entry.currentPrice * 100 : 0;
    const maxUpPct = entry.currentPrice > 0 ? (high - entry.currentPrice) / entry.currentPrice * 100 : 0;
    const maxDownPct = entry.currentPrice > 0 ? (low - entry.currentPrice) / entry.currentPrice * 100 : 0;
    const targetPct = getEntryProfitPct(entry);
    const gridPct = Math.max(GRID_STEP_SETTINGS.minPct, entry.gridStepPct || GRID_STEP_SETTINGS.minPct);
    const targetHit = maxUpPct >= targetPct;
    const gridHit = maxDownPct <= -gridPct;
    const deepDrawdown = maxDownPct <= -gridPct * 2;
    const noFuture = futureCandles.length === 0;

    let verdict: DecisionReviewVerdict = 'Pending';
    let detail = `waiting for ${decisionReviewHorizonDays.value}d outcome`;

    if (!noFuture) {
      if (entry.kind === 'buy') {
        if (targetHit && !deepDrawdown) {
          verdict = 'Good';
          detail = `target area reached before heavy drawdown`;
        } else if (gridHit && !targetHit) {
          verdict = 'Early';
          detail = `price reached next grid first`;
        } else if (deepDrawdown) {
          verdict = 'Risky';
          detail = `drawdown exceeded planned grid`;
        } else if (complete) {
          verdict = movePct >= 0 ? 'Mixed' : 'Late';
          detail = movePct >= 0 ? 'positive but no target hit' : 'buy did not recover';
        }
      } else if (entry.kind === 'sell') {
        if (maxUpPct >= targetPct) {
          verdict = 'Early';
          detail = `missed upside after sell`;
        } else if (gridHit || movePct < 0) {
          verdict = 'Good';
          detail = `sell protected against downside`;
        } else if (complete) {
          verdict = 'Mixed';
          detail = `flat outcome after sell`;
        }
      } else {
        if (targetHit || movePct >= targetPct * 0.5) {
          verdict = 'Good';
          detail = `waiting captured upside`;
        } else if (deepDrawdown) {
          verdict = 'Risky';
          detail = `hold sat through drawdown`;
        } else if (gridHit && !targetHit) {
          verdict = 'Late';
          detail = `hold missed lower re-entry`;
        } else if (complete) {
          verdict = 'Mixed';
          detail = `no clear edge from waiting`;
        }
      }
    }

    if (!complete && verdict !== 'Good' && verdict !== 'Early' && verdict !== 'Risky') {
      verdict = 'Pending';
    }

    return {
      entry,
      verdict,
      verdictClass: getReviewVerdictClass(verdict),
      detail,
      movePct,
      maxUpPct,
      maxDownPct,
      complete,
      tooltip: [
        `${entry.pair} ${entry.timeFilter}`,
        `Ревью ${decisionReviewHorizonDays.value}d`,
        `Движение ${signedPercent(movePct)}`,
        `Макс. рост ${signedPercent(maxUpPct)}`,
        `Макс. падение ${signedPercent(maxDownPct)}`,
        `Цель ${targetPct.toFixed(1)}%`,
        `Сетка ${gridPct.toFixed(1)}%`
      ].join(' · ')
    };
  };

  const decisionReviews = computed(() => {
    return pairDecisionJournal.value.map(entry => getDecisionReview(entry));
  });

  const recentDecisionReviews = computed(() => decisionReviews.value.slice(0, 5));

  const reviewSummary = computed(() => {
    const total = decisionReviews.value.length;
    const reviewed = decisionReviews.value.filter(review => review.verdict !== 'Pending');
    const good = reviewed.filter(review => review.verdict === 'Good').length;
    const errors = reviewed.filter(review => ['Early', 'Late', 'Risky'].includes(review.verdict)).length;
    const pending = total - reviewed.length;
    const leakCounts = {
      earlySell: decisionReviews.value.filter(review => review.entry.kind === 'sell' && review.verdict === 'Early').length,
      earlyBuy: decisionReviews.value.filter(review => review.entry.kind === 'buy' && ['Early', 'Risky'].includes(review.verdict)).length,
      riskyHold: decisionReviews.value.filter(review => review.entry.kind === 'hold' && ['Risky', 'Late'].includes(review.verdict)).length
    };
    const leaks = [
      { label: 'Early sells', count: leakCounts.earlySell, detail: 'missed upside', class: 'text-brand-red' },
      { label: 'Early buys', count: leakCounts.earlyBuy, detail: 'grid hit first', class: 'text-brand-red' },
      { label: 'Risky holds', count: leakCounts.riskyHold, detail: 'waited too long', class: 'text-brand-red' }
    ].sort((a, b) => b.count - a.count);
    const mainLeak = leaks[0];

    return {
      total,
      reviewed: reviewed.length,
      pending,
      good,
      errors,
      goodRate: reviewed.length > 0 ? good / reviewed.length * 100 : 0,
      mainLeak: mainLeak && mainLeak.count > 0 ? mainLeak.label : 'None yet',
      mainLeakDetail: mainLeak && mainLeak.count > 0 ? `${mainLeak.count}x ${mainLeak.detail}` : 'need more reviewed decisions',
      mainLeakClass: mainLeak && mainLeak.count > 0 ? mainLeak.class : 'text-brand-green'
    };
  });

  const createDecisionJournalEntry = (kind: DecisionJournalKind): DecisionJournalEntry => {
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      kind,
      pair: activePair.value,
      timeFilter: activeTimeFilter.value,
      note: journalNote.value.trim(),
      badge: actionCenter.value.badge,
      decision: actionCenter.value.decision,
      reason: actionCenter.value.reason,
      currentPrice: effectiveCurrentPrice.value,
      breakEvenPrice: basket.value.cashBreakEvenPrice,
      distanceToBreakEvenPct: basket.value.distanceToBreakEvenPct,
      basketPnl: basket.value.totalPnl,
      openCost: basket.value.remainingCostBasis,
      openLoadPct: openExposurePct.value,
      monthlyPacePct: monthlyRealizedPacePct.value,
      targetMonthlyPct: targetMonthlyPct.value,
      nextBuyAmount: recommendedBuyAmount.value,
      nextBuyPrice: recommendedBuyPrice.value,
      gridStepPct: recommendedGridStepPct.value,
      sellPlanLabel: actionCenter.value.sellPlanLabel,
      sellPlanDetail: actionCenter.value.sellPlanDetail,
      sellProfitPct: actionSellSettings.value.profitPct,
      sellTrailPct: actionSellSettings.value.trailPct,
      sellFixedPct: actionSellSettings.value.fixedSellPct,
      riskState: riskGovernor.value.state,
      riskReason: riskGovernor.value.reason,
      sellDelayMode: sellDelayPlan.value.mode,
      sellDelayStop: sellDelayPlan.value.stopPrice,
      splitDelta: splitBacktest.value.deltaVsFixed,
      stuckCost: ledgerStuckCost.value,
      oldestOpenAgeDays: basket.value.oldestOpenAgeDays
    };
  };

  const logDecision = (kind: DecisionJournalKind) => {
    const entry = createDecisionJournalEntry(kind);
    decisionJournal.value = [entry, ...decisionJournal.value].slice(0, 250);
    journalNote.value = '';
  };

  const removeJournalEntry = (id: string) => {
    decisionJournal.value = decisionJournal.value.filter(entry => entry.id !== id);
  };

  const clearPairJournal = () => {
    if (import.meta.client && !window.confirm(`Clear ${activePair.value} decision journal?`)) return;
    decisionJournal.value = decisionJournal.value.filter(entry => entry.pair !== activePair.value);
  };

  const formatJournalTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const journalKindClass = (kind: DecisionJournalKind) => {
    if (kind === 'buy') return 'bg-brand-green/10 text-brand-green border-brand-green/25';
    if (kind === 'sell') return 'bg-brand-red/10 text-brand-red border-brand-red/25';
    return 'bg-bg-surface-hover text-text-dim border-border-subtle';
  };

  const journalDecisionClass = (entry: DecisionJournalEntry) => {
    if (entry.badge === ACTION_CENTER_BADGE.FREEZE || entry.badge === ACTION_CENTER_BADGE.SELL) return 'text-brand-red';
    if (entry.badge === ACTION_CENTER_BADGE.CAUTION) return 'text-amber-300';
    return 'text-brand-green';
  };

  const journalEntryTooltip = (entry: DecisionJournalEntry) => {
    return [
      `${entry.pair} ${entry.timeFilter}`,
      `Цена ${formatPrice(entry.currentPrice)}`,
      `BE ${formatPrice(entry.breakEvenPrice)} (${signedPercent(entry.distanceToBreakEvenPct)})`,
      `Корзина ${signedCurrency(entry.basketPnl)}`,
      `Риск ${entry.riskState}: ${entry.riskReason}`,
      `Sell delay ${entry.sellDelayMode} @ ${formatPrice(entry.sellDelayStop)}`,
      `План ${entry.sellPlanDetail}`,
      `Застряло ${formatCurrency(entry.stuckCost)}`
    ].join(' · ');
  };

  return {
    pairDecisionJournal,
    recentDecisionJournal,
    recentDecisionReviews,
    reviewSummary,
    decisionReviewHorizonDays,
    journalNote,
    logDecision,
    removeJournalEntry,
    clearPairJournal,
    formatJournalTime,
    journalEntryTooltip,
    journalKindClass,
    journalDecisionClass
  };
};
