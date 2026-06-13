import { inject, type ComputedRef, type InjectionKey, type Ref } from 'vue';
import type { ChartData, ChartOptions } from 'chart.js';

import type { MarketCandle } from '~/types';
import type {
  BasketSectionItem,
  DecisionJournalEntry,
  DecisionJournalKind,
  DecisionReview
} from '~/types/analysis';
import type { GridBasketAnalysis, GridBasketBucket } from '~/utils/gridBasketCalculator';
import type { SplitSellBacktestResult, TrailingBacktestResult } from '~/utils/trailingBacktest';

type ReadableRef<T> = Ref<T> | ComputedRef<T>;
type NumberFormatter = (value: number) => string;
type BucketCell = 'buy' | 'open' | 'breakEven' | 'age';
type AnalysisConfig = typeof import('~/utils/analysisConfig');

export interface AnalysisActionCenter {
  badge: string;
  badgeClass: string;
  cardClass: string;
  iconClass: string;
  textClass: string;
  decision: string;
  reason: string;
  nextBuyLabel: string;
  nextBuyDetail: string;
  gridStepLabel: string;
  gridStepDetail: string;
  sellPlanLabel: string;
  sellPlanDetail: string;
  evidence: Array<{
    label: string;
    value: string;
    class: string;
  }>;
}

export interface AnalysisRiskGovernor {
  state: string;
  stateClass: string;
  reason: string;
  action: string;
  detail: string;
}

export interface AnalysisSellDelayPlan {
  mode: string;
  highWater: number;
  readyQty: number;
  readyOpenCost: number;
  readyBucketCount: number;
  stopPrice: number;
  weightedBreakEven: number;
}

export interface AnalysisReviewSummary {
  total: number;
  reviewed: number;
  pending: number;
  good: number;
  errors: number;
  goodRate: number;
  mainLeak: string;
  mainLeakDetail: string;
  mainLeakClass: string;
}

export interface AnalysisRouteContext {
  winrate: ReadableRef<number>;
  totalProfit: ReadableRef<number>;
  profitFactor: ReadableRef<number>;
  chartData: ReadableRef<ChartData<'line'>>;
  chartOptions: ChartOptions<'line'>;
  loadingCopilot: Ref<boolean>;
  useCopilotQuickPrompt: (prompt: string) => void;

  activePair: ReadableRef<string>;
  basketSections: ReadableRef<BasketSectionItem[]>;
  basket: ReadableRef<GridBasketAnalysis>;
  sourceLedger: ReadableRef<GridBasketAnalysis>;
  effectiveCurrentPrice: ReadableRef<number>;
  priceVsBreakEvenClass: ReadableRef<string>;
  priceSourceLabel: ReadableRef<string>;
  sellDelayPlan: ReadableRef<AnalysisSellDelayPlan>;
  sellDelayModeClass: ReadableRef<string>;
  actionCenter: ReadableRef<AnalysisActionCenter>;
  recommendedBuyAmount: ReadableRef<number>;
  riskRoomAmount: ReadableRef<number>;
  openExposurePct: ReadableRef<number>;
  maxOpenExposurePct: Ref<number>;
  monthlyRealizedPacePct: ReadableRef<number>;
  goalGapPct: ReadableRef<number>;
  goalGapAmount: ReadableRef<number>;
  riskGovernor: ReadableRef<AnalysisRiskGovernor>;
  backtestProfitPct: Ref<number>;
  backtestTrailPct: Ref<number>;
  splitFixedSellPct: Ref<number>;
  targetMonthlyPct: Ref<number>;
  splitBacktest: ReadableRef<SplitSellBacktestResult>;
  trailingBacktest: ReadableRef<TrailingBacktestResult>;
  bestSplitBacktest: ReadableRef<SplitSellBacktestResult>;
  isCandleBacktest: ReadableRef<boolean>;
  marketCandles: Ref<MarketCandle[]>;

  pairDecisionJournal: ReadableRef<DecisionJournalEntry[]>;
  recentDecisionJournal: ReadableRef<DecisionJournalEntry[]>;
  recentDecisionReviews: ReadableRef<DecisionReview[]>;
  reviewSummary: ReadableRef<AnalysisReviewSummary>;
  decisionReviewHorizonDays: Ref<number>;
  journalNote: Ref<string>;
  logDecision: (kind: DecisionJournalKind) => void;
  removeJournalEntry: (id: string) => void;
  clearPairJournal: () => void;

  visibleBuckets: ReadableRef<GridBasketBucket[]>;
  ledgerRiskBuckets: ReadableRef<GridBasketBucket[]>;
  ledgerWorstBucket: ReadableRef<GridBasketBucket | undefined>;
  ledgerRecoveredCount: ReadableRef<number>;
  ledgerStuckCost: ReadableRef<number>;

  formatCurrency: NumberFormatter;
  signedCurrency: NumberFormatter;
  formatPrice: NumberFormatter;
  formatQty: NumberFormatter;
  signedPercent: NumberFormatter;
  toneClass: NumberFormatter;
  resetSellDelayHigh: () => void;
  formatJournalTime: (timestamp: number) => string;
  journalEntryTooltip: (entry: DecisionJournalEntry) => string;
  journalKindClass: (kind: DecisionJournalKind) => string;
  journalDecisionClass: (entry: DecisionJournalEntry) => string;
  bucketStatus: (bucket: GridBasketBucket) => string;
  bucketBadgeClass: (bucket: GridBasketBucket) => string;
  bucketStatusTooltip: (bucket: GridBasketBucket) => string;
  bucketTotalTooltip: (bucket: GridBasketBucket) => string;
  bucketBarTooltip: (bucket: GridBasketBucket) => string;
  bucketBarWidth: (bucket: GridBasketBucket) => string;
  ledgerBucketTooltip: (bucket: GridBasketBucket) => string;
  bucketCellTooltip: (bucket: GridBasketBucket, cell: BucketCell) => string;

  basketTooltips: AnalysisConfig['basketTooltips'];
  sellDelayTooltips: AnalysisConfig['sellDelayTooltips'];
  actionTooltips: AnalysisConfig['actionTooltips'];
  backtestTooltips: AnalysisConfig['backtestTooltips'];
  governorTooltips: AnalysisConfig['governorTooltips'];
  ledgerTooltips: AnalysisConfig['ledgerTooltips'];
  reviewTooltips: AnalysisConfig['reviewTooltips'];
  reviewHorizons: AnalysisConfig['reviewHorizons'];
  sellDelayTrailPct: number;
}

export const analysisRouteContextKey: InjectionKey<AnalysisRouteContext> = Symbol('analysis-route-context');

export const useAnalysisRouteContext = () => {
  const context = inject(analysisRouteContextKey);
  if (!context) {
    throw new Error('Analysis route context is not available');
  }

  return context;
};
