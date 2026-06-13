import { computed, watch, type ComputedRef, type Ref } from 'vue';

import { useAnalysisDecisionJournal } from '~/composables/useAnalysisDecisionJournal';
import { useAnalysisFormatters } from '~/composables/useAnalysisFormatters';
import {
  ACTION_CENTER_BADGE,
  ANALYSIS_MATERIAL_PNL_EPSILON,
  BACKTEST_SETTINGS_LIMITS,
  BUCKET_UI_SETTINGS,
  BUY_RECOMMENDATION_SETTINGS,
  DEFAULT_ANALYSIS_WINDOW_DAYS,
  DEFAULT_BACKTEST_SETTINGS,
  DEFAULT_RISK_GOVERNOR_SETTINGS,
  GRID_BUCKET_STATUS,
  GRID_STEP_SETTINGS,
  LEDGER_RISK_BUCKET_LIMIT,
  MIN_ORDER_AMOUNT_FLOOR,
  MS_PER_DAY,
  PERCENT_BASE,
  RECENT_RANGE_CANDLE_LOOKBACK,
  RISK_GOVERNOR_LIMITS,
  RISK_GOVERNOR_STATE,
  RISK_GOVERNOR_THRESHOLDS,
  SELL_DELAY_MODE,
  SELL_DELAY_TRAIL_PCT,
  SELL_PLAN_SETTINGS
} from '~/utils/analysisConfig';
import {
  calculateGridBasket,
  calculateSourceBucketLedger,
  type GridBasketBucket
} from '~/utils/gridBasketCalculator';
import {
  runTrailingSellBacktest,
  runTrailingSellBacktestWithCandles,
  runSplitSellBacktest,
  runSplitSellBacktestWithCandles,
  sweepSplitSellBacktests,
  sweepSplitSellBacktestsWithCandles
} from '~/utils/trailingBacktest';
import type { InstrumentRules, MarketCandle, TickerData, TradeData } from '~/types';
import type {
  BasketSectionItem,
  BasketSectionTone,
  DecisionJournalEntry
} from '~/types/analysis';

type ReadableRef<T> = Ref<T> | ComputedRef<T>;
type BacktestSettings = { profitPct: number; trailPct: number; splitFixedSellPct?: number };
type GovernorSettings = { targetMonthlyPct: number; maxOpenExposurePct: number };
type BucketCell = 'buy' | 'open' | 'breakEven' | 'age';

interface UseAnalysisBasketModelOptions {
  trades: Ref<TradeData[]>;
  marketCandles: Ref<MarketCandle[]>;
  effectiveCurrentPrice: ReadableRef<number>;
  activePair: ReadableRef<string>;
  activeTimeFilter: ReadableRef<string>;
  currentTicker: ReadableRef<TickerData>;
  activePairRules: ReadableRef<InstrumentRules | undefined>;
  publicStatus: ReadableRef<string>;
  sellDelayHighs: Ref<Record<string, number>>;
  trailingBacktestSettings: Ref<Record<string, BacktestSettings>>;
  riskGovernorSettings: Ref<Record<string, GovernorSettings>>;
  decisionJournal: Ref<DecisionJournalEntry[]>;
  decisionReviewHorizonDays: Ref<number>;
  journalNote: Ref<string>;
}

export const useAnalysisBasketModel = ({
  trades,
  marketCandles,
  effectiveCurrentPrice,
  activePair,
  activeTimeFilter,
  currentTicker,
  activePairRules,
  publicStatus,
  sellDelayHighs,
  trailingBacktestSettings,
  riskGovernorSettings,
  decisionJournal,
  decisionReviewHorizonDays,
  journalNote
}: UseAnalysisBasketModelOptions) => {
  const basket = computed(() => calculateGridBasket(trades.value, effectiveCurrentPrice.value));
  const sourceLedger = computed(() => calculateSourceBucketLedger(trades.value, effectiveCurrentPrice.value));

  const clampPct = (value: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(BACKTEST_SETTINGS_LIMITS.maxPct, Math.max(BACKTEST_SETTINGS_LIMITS.minPct, value));
  };

  const activeBacktestSettings = computed(() => {
    return trailingBacktestSettings.value[activePair.value] ?? DEFAULT_BACKTEST_SETTINGS;
  });

  const updateBacktestSettings = (patch: Partial<BacktestSettings>) => {
    const current = activeBacktestSettings.value;
    trailingBacktestSettings.value = {
      ...trailingBacktestSettings.value,
      [activePair.value]: {
        profitPct: clampPct(patch.profitPct ?? current.profitPct, DEFAULT_BACKTEST_SETTINGS.profitPct),
        trailPct: clampPct(patch.trailPct ?? current.trailPct, DEFAULT_BACKTEST_SETTINGS.trailPct),
        splitFixedSellPct: Math.min(
          BACKTEST_SETTINGS_LIMITS.maxSplitPct,
          Math.max(
            BACKTEST_SETTINGS_LIMITS.minSplitPct,
            patch.splitFixedSellPct ?? current.splitFixedSellPct ?? DEFAULT_BACKTEST_SETTINGS.splitFixedSellPct
          )
        )
      }
    };
  };

  const backtestProfitPct = computed({
    get: () => clampPct(activeBacktestSettings.value.profitPct, DEFAULT_BACKTEST_SETTINGS.profitPct),
    set: (value) => updateBacktestSettings({ profitPct: value })
  });

  const backtestTrailPct = computed({
    get: () => clampPct(activeBacktestSettings.value.trailPct, DEFAULT_BACKTEST_SETTINGS.trailPct),
    set: (value) => updateBacktestSettings({ trailPct: value })
  });

  const splitFixedSellPct = computed({
    get: () => Math.min(
      BACKTEST_SETTINGS_LIMITS.maxSplitPct,
      Math.max(
        BACKTEST_SETTINGS_LIMITS.minSplitPct,
        activeBacktestSettings.value.splitFixedSellPct ?? DEFAULT_BACKTEST_SETTINGS.splitFixedSellPct
      )
    ),
    set: (value) => updateBacktestSettings({ splitFixedSellPct: value })
  });

  const trailingBacktest = computed(() => {
    if (marketCandles.value.length > 0) {
      return runTrailingSellBacktestWithCandles(
        trades.value,
        marketCandles.value,
        effectiveCurrentPrice.value,
        backtestProfitPct.value,
        backtestTrailPct.value
      );
    }

    return runTrailingSellBacktest(
      trades.value,
      effectiveCurrentPrice.value,
      backtestProfitPct.value,
      backtestTrailPct.value
    );
  });

  const isCandleBacktest = computed(() => marketCandles.value.length > 0);

  const splitBacktest = computed(() => {
    if (marketCandles.value.length > 0) {
      return runSplitSellBacktestWithCandles(
        trades.value,
        marketCandles.value,
        effectiveCurrentPrice.value,
        backtestProfitPct.value,
        backtestTrailPct.value,
        splitFixedSellPct.value
      );
    }

    return runSplitSellBacktest(
      trades.value,
      effectiveCurrentPrice.value,
      backtestProfitPct.value,
      backtestTrailPct.value,
      splitFixedSellPct.value
    );
  });

  const splitBacktestSweep = computed(() => {
    if (marketCandles.value.length > 0) {
      return sweepSplitSellBacktestsWithCandles(trades.value, marketCandles.value, effectiveCurrentPrice.value);
    }

    return sweepSplitSellBacktests(trades.value, effectiveCurrentPrice.value);
  });

  const bestSplitBacktest = computed(() => splitBacktestSweep.value[0] ?? splitBacktest.value);

  const activeGovernorSettings = computed(() => {
    return riskGovernorSettings.value[activePair.value] ?? DEFAULT_RISK_GOVERNOR_SETTINGS;
  });

  const updateGovernorSettings = (patch: Partial<GovernorSettings>) => {
    const current = activeGovernorSettings.value;
    riskGovernorSettings.value = {
      ...riskGovernorSettings.value,
      [activePair.value]: {
        targetMonthlyPct: Math.min(
          RISK_GOVERNOR_LIMITS.maxTargetMonthlyPct,
          Math.max(RISK_GOVERNOR_LIMITS.minTargetMonthlyPct, patch.targetMonthlyPct ?? current.targetMonthlyPct)
        ),
        maxOpenExposurePct: Math.min(
          RISK_GOVERNOR_LIMITS.maxOpenExposurePct,
          Math.max(RISK_GOVERNOR_LIMITS.minOpenExposurePct, patch.maxOpenExposurePct ?? current.maxOpenExposurePct)
        )
      }
    };
  };

  const targetMonthlyPct = computed({
    get: () => activeGovernorSettings.value.targetMonthlyPct,
    set: (value) => updateGovernorSettings({ targetMonthlyPct: value })
  });

  const maxOpenExposurePct = computed({
    get: () => activeGovernorSettings.value.maxOpenExposurePct,
    set: (value) => updateGovernorSettings({ maxOpenExposurePct: value })
  });

  const isTickerLive = computed(() => publicStatus.value === 'OPEN' && currentTicker.value.price > 0);
  const priceSourceLabel = computed(() => isTickerLive.value ? 'Live ticker' : 'Last trade');
  const priceVsBreakEvenClass = computed(() => {
    if (basket.value.cashBreakEvenPrice <= 0) return 'text-text-primary';
    return effectiveCurrentPrice.value >= basket.value.cashBreakEvenPrice ? 'text-brand-green' : 'text-brand-red';
  });

  const visibleBuckets = computed(() => {
    return basket.value.buckets.filter((bucket) => {
      return bucket.openQty > 0 || Math.abs(bucket.totalPnl) > ANALYSIS_MATERIAL_PNL_EPSILON;
    });
  });

  const activePairTickSize = computed(() => activePairRules.value?.tickSize);
  const {
    formatCurrency,
    signedCurrency,
    formatPrice,
    formatQty,
    signedPercent,
    toneClass
  } = useAnalysisFormatters(activePairTickSize);

  const isDustBucket = (bucket: GridBasketBucket) => {
    if (bucket.openQty <= 0 || bucket.openCostBasis <= 0) return false;
    const minOrderAmount = activePairRules.value?.minOrderAmt ?? BUY_RECOMMENDATION_SETTINGS.defaultMinOrderAmount;
    return bucket.openCostBasis < Math.max(MIN_ORDER_AMOUNT_FLOOR, minOrderAmount);
  };

  const bucketStatus = (bucket: GridBasketBucket) => {
    if (bucket.openQty <= 0) return GRID_BUCKET_STATUS.CLOSED;
    if (bucket.breakEvenPrice <= 0) return GRID_BUCKET_STATUS.PAID;
    if (isDustBucket(bucket)) return GRID_BUCKET_STATUS.DUST;
    if (bucket.breakEvenPrice > 0 && basket.value.currentPrice >= bucket.breakEvenPrice) return GRID_BUCKET_STATUS.READY;
    return GRID_BUCKET_STATUS.AVG;
  };

  const bucketBadgeClass = (bucket: GridBasketBucket) => {
    const status = bucketStatus(bucket);

    if (status === GRID_BUCKET_STATUS.CLOSED) return 'border-border-subtle text-text-muted bg-bg-base';
    if (status === GRID_BUCKET_STATUS.PAID) return 'border-brand-green/30 text-brand-green bg-brand-green/10';
    if (status === GRID_BUCKET_STATUS.READY) return 'border-brand-green/30 text-brand-green bg-brand-green/10';
    if (status === GRID_BUCKET_STATUS.DUST) return 'border-brand-red/30 text-brand-red bg-brand-red/10';
    return 'border-brand-blue/30 text-brand-blue bg-brand-blue/10';
  };

  const bucketBarWidth = (bucket: GridBasketBucket) => {
    const base = Math.max(bucket.buyCost, bucket.openCostBasis, Math.abs(bucket.totalPnl));
    if (base <= 0) return '0%';

    const pct = Math.min(
      BUCKET_UI_SETTINGS.maxPnlBarPct,
      Math.max(BUCKET_UI_SETTINGS.minPnlBarPct, Math.abs(bucket.totalPnl) / base * PERCENT_BASE)
    );
    return `${pct.toFixed(0)}%`;
  };

  const sourceLedgerBuckets = computed(() => {
    return sourceLedger.value.buckets.filter((bucket) => {
      return bucket.openQty > 0 || Math.abs(bucket.totalPnl) > ANALYSIS_MATERIAL_PNL_EPSILON;
    });
  });

  const ledgerRiskBuckets = computed(() => {
    return sourceLedgerBuckets.value
      .filter(bucket => bucket.openQty > 0 && bucket.totalPnl < 0 && !isDustBucket(bucket))
      .sort((a, b) => a.totalPnl - b.totalPnl)
      .slice(0, LEDGER_RISK_BUCKET_LIMIT);
  });

  const ledgerRecoveredCount = computed(() => {
    return sourceLedgerBuckets.value.filter(bucket => bucket.openQty <= 0 && bucket.realizedPnl > 0).length;
  });

  const ledgerStuckCost = computed(() => {
    return sourceLedgerBuckets.value
      .filter(bucket => bucket.openQty > 0 && bucket.totalPnl < 0 && !isDustBucket(bucket))
      .reduce((sum, bucket) => sum + bucket.openCostBasis, 0);
  });

  const ledgerWorstBucket = computed(() => ledgerRiskBuckets.value[0]);

  const loadedWindowDays = computed(() => {
    if (trades.value.length < 2) return DEFAULT_ANALYSIS_WINDOW_DAYS;
    const timestamps = trades.value.map(trade => trade.timestamp);
    const min = Math.min(...timestamps);
    const max = Math.max(...timestamps);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return DEFAULT_ANALYSIS_WINDOW_DAYS;
    return Math.max(1, (max - min) / MS_PER_DAY);
  });

  const monthlyRealizedPacePct = computed(() => {
    if (basket.value.closedCostBasis <= 0) return 0;
    return basket.value.realizedRoi * (DEFAULT_ANALYSIS_WINDOW_DAYS / loadedWindowDays.value);
  });

  const openExposurePct = computed(() => {
    if (basket.value.buyAmount <= 0) return 0;
    return basket.value.remainingCostBasis / basket.value.buyAmount * PERCENT_BASE;
  });

  const goalGapPct = computed(() => targetMonthlyPct.value - monthlyRealizedPacePct.value);

  const goalGapAmount = computed(() => {
    if (goalGapPct.value <= 0 || basket.value.closedCostBasis <= 0) return 0;
    return basket.value.closedCostBasis * goalGapPct.value / PERCENT_BASE;
  });

  const riskGovernor = computed(() => {
    const reasons: string[] = [];
    const exposureHigh = openExposurePct.value > maxOpenExposurePct.value;
    const oldBucketsHigh = basket.value.oldestOpenAgeDays >= RISK_GOVERNOR_THRESHOLDS.oldBucketDays;
    const beDistanceBad = basket.value.distanceToBreakEvenPct < RISK_GOVERNOR_THRESHOLDS.farBelowBreakEvenPct;
    const stuckHigh = ledgerRiskBuckets.value.length >= RISK_GOVERNOR_THRESHOLDS.stuckBucketCount;
    const trailUnderperforms = trailingBacktest.value.deltaVsFixed < 0;

    if (exposureHigh) reasons.push('open load high');
    if (oldBucketsHigh) reasons.push('old buckets');
    if (beDistanceBad) reasons.push('far below BE');
    if (stuckHigh) reasons.push('stuck buckets');
    if (trailUnderperforms) reasons.push('fixed TP wins');

    const hardStop = exposureHigh && (oldBucketsHigh || beDistanceBad || stuckHigh);
    if (hardStop) {
      return {
        state: RISK_GOVERNOR_STATE.FREEZE,
        stateClass: 'text-brand-red',
        reason: reasons[0] ?? 'risk high',
        action: 'Pause new buys',
        detail: 'let sells reduce old exposure first'
      };
    }

    if (reasons.length > 0) {
      return {
        state: RISK_GOVERNOR_STATE.CAUTION,
        stateClass: 'text-amber-300',
        reason: reasons[0] ?? 'mixed signals',
        action: 'Reduce buy size',
        detail: 'prefer support levels only'
      };
    }

    return {
      state: RISK_GOVERNOR_STATE.BUY_OK,
      stateClass: 'text-brand-green',
      reason: 'risk in range',
      action: 'Follow grid plan',
      detail: 'keep bucket limits active'
    };
  });

  const sellDelayBuckets = computed(() => {
    return visibleBuckets.value.filter((bucket) => {
      if (bucket.openQty <= 0 || isDustBucket(bucket)) return false;
      return bucket.breakEvenPrice <= 0 || effectiveCurrentPrice.value >= bucket.breakEvenPrice;
    });
  });

  const sellDelayHighWater = computed(() => {
    return sellDelayHighs.value[activePair.value] ?? effectiveCurrentPrice.value;
  });

  const sellDelayPlan = computed(() => {
    const current = effectiveCurrentPrice.value;
    const readyQty = sellDelayBuckets.value.reduce((sum, bucket) => sum + bucket.openQty, 0);
    const readyOpenCost = sellDelayBuckets.value.reduce((sum, bucket) => sum + bucket.openCostBasis, 0);
    const readyBucketCount = sellDelayBuckets.value.length;
    const weightedBreakEven = readyQty > 0
      ? sellDelayBuckets.value.reduce((sum, bucket) => sum + Math.max(0, bucket.breakEvenPrice) * bucket.openQty, 0) / readyQty
      : 0;
    const highWater = Math.max(sellDelayHighWater.value, current);
    const trailingStop = highWater * (1 - SELL_DELAY_TRAIL_PCT / PERCENT_BASE);
    const stopPrice = readyBucketCount > 0 ? Math.max(trailingStop, weightedBreakEven) : 0;
    const mode = readyBucketCount === 0
      ? SELL_DELAY_MODE.WAIT
      : current > 0 && current <= stopPrice
        ? SELL_DELAY_MODE.SELL_SIGNAL
        : SELL_DELAY_MODE.DELAY;

    return {
      mode,
      highWater,
      readyQty,
      readyOpenCost,
      readyBucketCount,
      stopPrice,
      weightedBreakEven
    };
  });

  const sellDelayModeClass = computed(() => {
    if (sellDelayPlan.value.mode === SELL_DELAY_MODE.SELL_SIGNAL) return 'text-brand-red';
    if (sellDelayPlan.value.mode === SELL_DELAY_MODE.DELAY) return 'text-brand-green';
    return 'text-text-primary';
  });

  const averageBuyAmount = computed(() => {
    if (basket.value.buyCount <= 0) return activePairRules.value?.minOrderAmt ?? BUY_RECOMMENDATION_SETTINGS.defaultMinOrderAmount;
    return basket.value.buyAmount / basket.value.buyCount;
  });

  const riskRoomAmount = computed(() => {
    if (basket.value.buyAmount <= 0) return Math.max(0, activePairRules.value?.minOrderAmt ?? BUY_RECOMMENDATION_SETTINGS.defaultMinOrderAmount);
    const targetOpenCost = basket.value.buyAmount * maxOpenExposurePct.value / PERCENT_BASE;
    return Math.max(0, targetOpenCost - basket.value.remainingCostBasis);
  });

  const recentRangePct = computed(() => {
    const candles = marketCandles.value.slice(-RECENT_RANGE_CANDLE_LOOKBACK);
    if (candles.length > 0) {
      const total = candles.reduce((sum, candle) => {
        const mid = candle.close > 0 ? candle.close : (candle.high + candle.low) / 2;
        if (mid <= 0) return sum;
        return sum + (candle.high - candle.low) / mid * PERCENT_BASE;
      }, 0);
      return total / candles.length;
    }

    if (currentTicker.value.price > 0 && currentTicker.value.high24h > currentTicker.value.low24h) {
      return (currentTicker.value.high24h - currentTicker.value.low24h) / currentTicker.value.price * PERCENT_BASE;
    }

    return GRID_STEP_SETTINGS.recentRangeFallbackPct;
  });

  const buyRiskFactor = computed(() => {
    if (riskGovernor.value.state === RISK_GOVERNOR_STATE.FREEZE) return 0;
    if (riskGovernor.value.state === RISK_GOVERNOR_STATE.CAUTION) return BUY_RECOMMENDATION_SETTINGS.cautionRiskFactor;
    if (
      goalGapPct.value > 0
      && splitBacktest.value.deltaVsFixed >= 0
      && openExposurePct.value < maxOpenExposurePct.value * BUY_RECOMMENDATION_SETTINGS.goalCatchupMaxExposureRatio
    ) {
      return BUY_RECOMMENDATION_SETTINGS.goalCatchupRiskFactor;
    }
    return BUY_RECOMMENDATION_SETTINGS.normalRiskFactor;
  });

  const recommendedBuyAmount = computed(() => {
    const minOrderAmount = Math.max(
      MIN_ORDER_AMOUNT_FLOOR,
      activePairRules.value?.minOrderAmt ?? BUY_RECOMMENDATION_SETTINGS.defaultMinOrderAmount
    );
    if (buyRiskFactor.value <= 0 || riskRoomAmount.value < minOrderAmount) return 0;

    const base = Math.max(minOrderAmount, averageBuyAmount.value);
    const amount = Math.min(base * buyRiskFactor.value, riskRoomAmount.value);
    return amount >= minOrderAmount ? amount : 0;
  });

  const recommendedGridStepPct = computed(() => {
    const volatilityStep = Math.min(
      GRID_STEP_SETTINGS.volatilityMaxPct,
      Math.max(GRID_STEP_SETTINGS.minPct, recentRangePct.value * GRID_STEP_SETTINGS.volatilityMultiplier)
    );
    const riskAdd = riskGovernor.value.state === RISK_GOVERNOR_STATE.FREEZE
      ? GRID_STEP_SETTINGS.freezeAddPct
      : riskGovernor.value.state === RISK_GOVERNOR_STATE.CAUTION
        ? GRID_STEP_SETTINGS.cautionAddPct
        : 0;
    const beAdd = basket.value.distanceToBreakEvenPct < RISK_GOVERNOR_THRESHOLDS.farBelowBreakEvenPct
      ? GRID_STEP_SETTINGS.farBelowBreakEvenAddPct
      : 0;
    const ageAdd = basket.value.oldestOpenAgeDays >= GRID_STEP_SETTINGS.oldBucketAgeDays
      ? GRID_STEP_SETTINGS.oldBucketAddPct
      : 0;
    return Math.min(
      GRID_STEP_SETTINGS.maxPct,
      Math.max(GRID_STEP_SETTINGS.minPct, volatilityStep + riskAdd + beAdd + ageAdd)
    );
  });

  const recommendedBuyPrice = computed(() => {
    if (effectiveCurrentPrice.value <= 0) return 0;
    return effectiveCurrentPrice.value * (1 - recommendedGridStepPct.value / PERCENT_BASE);
  });

  const actionSellSettings = computed(() => {
    const best = bestSplitBacktest.value;
    const useBest = best.totalPnl > splitBacktest.value.totalPnl && best.totalPnl > 0;
    const fixedSellPct = useBest ? best.fixedSellPct : splitFixedSellPct.value;
    const profitPct = useBest ? best.profitPct : backtestProfitPct.value;
    const trailPct = useBest ? best.trailPct : backtestTrailPct.value;
    const fixedBias = splitBacktest.value.deltaVsFixed < 0;

    return {
      fixedSellPct: fixedBias ? Math.max(SELL_PLAN_SETTINGS.fixedTpBiasMinSellPct, fixedSellPct) : fixedSellPct,
      profitPct,
      trailPct,
      label: fixedBias ? 'TP-first' : 'Split trail',
      detail: `${fixedBias ? Math.max(SELL_PLAN_SETTINGS.fixedTpBiasMinSellPct, fixedSellPct) : fixedSellPct}% TP / +${profitPct}% / -${trailPct}%`
    };
  });

  const actionCenter = computed(() => {
    const evidence = [
      {
        label: 'Pace',
        value: signedPercent(monthlyRealizedPacePct.value),
        class: monthlyRealizedPacePct.value >= targetMonthlyPct.value ? 'text-brand-green' : 'text-amber-300'
      },
      {
        label: 'Load',
        value: `${openExposurePct.value.toFixed(1)}%`,
        class: openExposurePct.value > maxOpenExposurePct.value ? 'text-brand-red' : 'text-text-dim'
      },
      {
        label: 'BE',
        value: signedPercent(basket.value.distanceToBreakEvenPct),
        class: toneClass(basket.value.distanceToBreakEvenPct)
      },
      {
        label: 'Delta',
        value: signedCurrency(splitBacktest.value.deltaVsFixed),
        class: toneClass(splitBacktest.value.deltaVsFixed)
      }
    ];

    const nextBuyLabel = recommendedBuyAmount.value > 0 ? formatCurrency(recommendedBuyAmount.value) : 'Skip buys';
    const nextBuyDetail = recommendedBuyAmount.value > 0
      ? `target ${formatPrice(recommendedBuyPrice.value)}`
      : riskGovernor.value.state === RISK_GOVERNOR_STATE.FREEZE
        ? 'wait for exposure relief'
        : 'risk room too small';

    const base = {
      nextBuyLabel,
      nextBuyDetail,
      gridStepLabel: `${recommendedGridStepPct.value.toFixed(1)}%`,
      gridStepDetail: `next level ${formatPrice(recommendedBuyPrice.value)}`,
      sellPlanLabel: actionSellSettings.value.label,
      sellPlanDetail: actionSellSettings.value.detail,
      evidence
    };

    if (sellDelayPlan.value.mode === SELL_DELAY_MODE.SELL_SIGNAL) {
      return {
        ...base,
        badge: ACTION_CENTER_BADGE.SELL,
        badgeClass: 'bg-brand-red/15 text-brand-red border-brand-red/30',
        cardClass: 'ring-1 ring-brand-red/25',
        iconClass: 'text-brand-red',
        textClass: 'text-brand-red',
        decision: 'Review sell signal',
        reason: `price near trail stop ${formatPrice(sellDelayPlan.value.stopPrice)}`
      };
    }

    if (riskGovernor.value.state === RISK_GOVERNOR_STATE.FREEZE) {
      return {
        ...base,
        badge: ACTION_CENTER_BADGE.FREEZE,
        badgeClass: 'bg-brand-red/15 text-brand-red border-brand-red/30',
        cardClass: 'ring-1 ring-brand-red/25',
        iconClass: 'text-brand-red',
        textClass: 'text-brand-red',
        decision: 'Pause new buys',
        reason: riskGovernor.value.detail
      };
    }

    if (riskGovernor.value.state === RISK_GOVERNOR_STATE.CAUTION) {
      return {
        ...base,
        badge: ACTION_CENTER_BADGE.CAUTION,
        badgeClass: 'bg-amber-300/10 text-amber-300 border-amber-300/25',
        cardClass: 'ring-1 ring-amber-300/15',
        iconClass: 'text-amber-300',
        textClass: 'text-amber-300',
        decision: 'Buy smaller only',
        reason: riskGovernor.value.detail
      };
    }

    if (goalGapPct.value <= 0 && sellDelayPlan.value.readyBucketCount > 0) {
      return {
        ...base,
        badge: ACTION_CENTER_BADGE.HARVEST,
        badgeClass: 'bg-brand-green/10 text-brand-green border-brand-green/25',
        cardClass: 'ring-1 ring-brand-green/15',
        iconClass: 'text-brand-green',
        textClass: 'text-brand-green',
        decision: 'Protect gains',
        reason: 'monthly pace ahead, prioritize clean exits'
      };
    }

    return {
      ...base,
      badge: ACTION_CENTER_BADGE.BUY_OK,
      badgeClass: 'bg-brand-green/10 text-brand-green border-brand-green/25',
      cardClass: '',
      iconClass: 'text-brand-green',
      textClass: 'text-brand-green',
      decision: 'Follow grid plan',
      reason: 'risk in range and sell plan is defined'
    };
  });

  const decisionJournalModel = useAnalysisDecisionJournal({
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
  });

  const {
    pairDecisionJournal,
    recentDecisionJournal,
    recentDecisionReviews,
    reviewSummary,
    logDecision,
    removeJournalEntry,
    clearPairJournal,
    formatJournalTime,
    journalEntryTooltip,
    journalKindClass,
    journalDecisionClass
  } = decisionJournalModel;

  const actionTone = computed<BasketSectionTone>(() => {
    if (actionCenter.value.badge === ACTION_CENTER_BADGE.SELL || actionCenter.value.badge === ACTION_CENTER_BADGE.FREEZE) return 'red';
    if (actionCenter.value.badge === ACTION_CENTER_BADGE.CAUTION) return 'amber';
    if (actionCenter.value.badge === ACTION_CENTER_BADGE.HARVEST || actionCenter.value.badge === ACTION_CENTER_BADGE.BUY_OK) return 'green';
    return 'muted';
  });

  const basketSections = computed<BasketSectionItem[]>(() => {
    const strategyDelta = splitBacktest.value.deltaVsFixed;
    const journalQuality = reviewSummary.value.reviewed > 0 ? `${reviewSummary.value.goodRate.toFixed(0)}%` : 'New';

    return [
      {
        id: 'overview',
        label: 'Now',
        value: actionCenter.value.badge,
        detail: actionCenter.value.decision,
        title: 'Главное решение по корзине: текущий BE, задержка продажи и следующий шаг сетки.',
        tone: actionTone.value
      },
      {
        id: 'strategy',
        label: 'Strategy',
        value: signedCurrency(strategyDelta),
        detail: `${riskGovernor.value.state} / ${actionSellSettings.value.label}`,
        title: 'Бэктест, контроллер риска и настройки плана продаж.',
        tone: strategyDelta >= 0 ? 'green' : 'red'
      },
      {
        id: 'ledger',
        label: 'Ledger',
        value: formatCurrency(ledgerStuckCost.value),
        detail: `${ledgerRiskBuckets.value.length} risk buckets`,
        title: 'Атрибуция исходных стаканов и восстановление стаканов покупки.',
        tone: ledgerStuckCost.value > 0 ? 'amber' : 'green'
      },
      {
        id: 'journal',
        label: 'Journal',
        value: journalQuality,
        detail: `${reviewSummary.value.reviewed}/${reviewSummary.value.total} reviewed`,
        title: 'Журнал решений и качество ревью после сделки.',
        tone: reviewSummary.value.errors > reviewSummary.value.good ? 'red' : 'blue'
      }
    ];
  });

  const resetSellDelayHigh = () => {
    sellDelayHighs.value = {
      ...sellDelayHighs.value,
      [activePair.value]: effectiveCurrentPrice.value
    };
  };

  const bucketStatusTooltip = (bucket: GridBasketBucket) => {
    const status = bucketStatus(bucket);

    if (status === GRID_BUCKET_STATUS.CLOSED) return 'Стакан полностью закрыт: открытого остатка нет.';
    if (status === GRID_BUCKET_STATUS.PAID) return 'Продажи уже вернули стоимость стакана; остаток можно считать оплаченным.';
    if (status === GRID_BUCKET_STATUS.DUST) return 'В стакане остался маленький хвост ниже минимального ордера; высокий BE лучше читать как остаточный долг стакана, а не как реальную цель продажи.';
    if (status === GRID_BUCKET_STATUS.READY) return 'Текущая цена выше или равна BE этого стакана.';
    return 'Стакан еще ниже BE: сетка усредняет открытую позицию.';
  };

  const bucketTotalTooltip = (bucket: GridBasketBucket) => {
    return `Итог ${bucket.label}: реализованный + нереализованный PnL по покупкам этого периода.`;
  };

  const bucketBarTooltip = (bucket: GridBasketBucket) => {
    const sign = bucket.totalPnl >= 0 ? 'плюс' : 'минус';
    return `Полоса показывает размер PnL стакана относительно его стоимости. Цвет: ${sign}.`;
  };

  const bucketCellTooltip = (bucket: GridBasketBucket, cell: BucketCell) => {
    if (cell === 'buy') return `Сумма всех покупок, попавших в стакан ${bucket.label}.`;
    if (cell === 'open') return 'Себестоимость объема, который еще открыт в этом стакане.';
    if (cell === 'breakEven' && isDustBucket(bucket)) return 'BE раздут из-за маленького остатка: стакан уже почти закрыт, а прошлый минус распределен на крошечный открытый объем.';
    if (cell === 'breakEven') return 'Цена, при которой открытый остаток стакана выводит его в ноль.';
    return 'Возраст стакана от первой покупки до текущего момента.';
  };

  const ledgerBucketTooltip = (bucket: GridBasketBucket) => {
    return `${bucket.label}: продажи списывались на этот стакан по FIFO, поэтому PnL показывает вклад исходных покупок периода.`;
  };

  watch([effectiveCurrentPrice, activePair], ([price, pair]) => {
    if (!pair || price <= 0) return;
    const currentHigh = sellDelayHighs.value[pair] ?? 0;
    if (price <= currentHigh) return;

    sellDelayHighs.value = {
      ...sellDelayHighs.value,
      [pair]: price
    };
  }, { immediate: true });

  return {
    basket,
    sourceLedger,
    loadedWindowDays,
    basketSections,
    effectiveCurrentPrice,
    priceVsBreakEvenClass,
    priceSourceLabel,
    sellDelayPlan,
    sellDelayModeClass,
    actionCenter,
    actionSellSettings,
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
    sellDelayTrailPct: SELL_DELAY_TRAIL_PCT
  };
};
