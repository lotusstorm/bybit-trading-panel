<template>
  <div class="flex flex-col gap-2">
    <UICard title="Strategy Backtest">
      <template #icon>
        <LucideGitCompare class="w-3.5 h-3.5 text-brand-blue" />
      </template>

      <template #extra>
        <div class="flex items-center gap-1">
          <label class="mini-control" title="Цель прибыли, после которой виртуальная продажа считается активированной.">
            <span>TP</span>
            <input
              :value="backtestProfitPct"
              type="number"
              :min="BACKTEST_SETTINGS_LIMITS.minPct"
              :max="BACKTEST_SETTINGS_LIMITS.maxPct"
              :step="BACKTEST_SETTINGS_INPUT_STEP.pct"
              @input="emitNumber('update:backtest-profit-pct', $event)">
          </label>
          <label class="mini-control" title="Дистанция трейлинга после достижения цели.">
            <span>Trail</span>
            <input
              :value="backtestTrailPct"
              type="number"
              :min="BACKTEST_SETTINGS_LIMITS.minPct"
              :max="BACKTEST_SETTINGS_LIMITS.maxPct"
              :step="BACKTEST_SETTINGS_INPUT_STEP.pct"
              @input="emitNumber('update:backtest-trail-pct', $event)">
          </label>
          <label class="mini-control" title="Процент каждого buy lot, который продается сразу на TP; остаток идет по трейлингу.">
            <span>Split</span>
            <input
              :value="splitFixedSellPct"
              type="number"
              :min="BACKTEST_SETTINGS_LIMITS.minSplitPct"
              :max="BACKTEST_SETTINGS_LIMITS.maxSplitPct"
              :step="BACKTEST_SETTINGS_INPUT_STEP.splitPct"
              @input="emitNumber('update:split-fixed-sell-pct', $event)">
          </label>
        </div>
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="backtestTooltips.splitPnl">
          <span class="metric-label">Split PnL</span>
          <strong :class="toneClass(splitBacktest.totalPnl)">
            {{ signedCurrency(splitBacktest.totalPnl) }}
          </strong>
          <small>{{ splitFixedSellPct.toFixed(0) }}% TP / {{ (PERCENT_BASE - splitFixedSellPct).toFixed(0) }}% trail</small>
        </div>
        <div class="metric-tile" :title="backtestTooltips.trailingPnl">
          <span class="metric-label">Trail PnL</span>
          <strong :class="toneClass(trailingBacktest.trailingTotalPnl)">
            {{ signedCurrency(trailingBacktest.trailingTotalPnl) }}
          </strong>
          <small>{{ trailingBacktest.trailingSignals }} sells / {{ trailingBacktest.trackingCount }} tracking</small>
        </div>
        <div class="metric-tile" :title="backtestTooltips.fixedPnl">
          <span class="metric-label">Fixed TP</span>
          <strong :class="toneClass(trailingBacktest.fixedTotalPnl)">
            {{ signedCurrency(trailingBacktest.fixedTotalPnl) }}
          </strong>
          <small>{{ trailingBacktest.fixedSignals }} target hits</small>
        </div>
        <div class="metric-tile" :title="backtestTooltips.delta">
          <span class="metric-label">Delta</span>
          <strong :class="toneClass(splitBacktest.deltaVsFixed)">
            {{ signedCurrency(splitBacktest.deltaVsFixed) }}
          </strong>
          <small>split vs fixed target</small>
        </div>
        <div class="metric-tile" :title="backtestTooltips.hold">
          <span class="metric-label">Hold</span>
          <strong>{{ splitBacktest.avgHoldDays.toFixed(0) }}d</strong>
          <small>{{ formatQty(splitBacktest.openQty) }} open</small>
        </div>
      </div>

      <div class="strategy-row mt-2" :title="backtestTooltips.best">
        <div class="min-w-0">
          <span class="metric-label">Best Split</span>
          <strong :class="toneClass(bestSplitBacktest.totalPnl)">
            {{ signedCurrency(bestSplitBacktest.totalPnl) }}
          </strong>
        </div>
        <small>{{ bestSplitBacktest.fixedSellPct }}% TP / +{{ bestSplitBacktest.profitPct }}% / -{{ bestSplitBacktest.trailPct }}%</small>
      </div>

      <div class="strategy-row mt-2" :title="backtestTooltips.source">
        <div class="min-w-0">
          <span class="metric-label">Market Path</span>
          <strong>{{ isCandleBacktest ? 'Kline H/L' : 'Executions' }}</strong>
        </div>
        <small>{{ isCandleBacktest ? `${candleCount} candles` : 'fallback mode' }}</small>
      </div>
    </UICard>

    <UICard title="Risk Governor">
      <template #icon>
        <LucideShieldCheck class="w-3.5 h-3.5 text-brand-blue" />
      </template>

      <template #extra>
        <div class="flex items-center gap-1">
          <label class="mini-control" title="Целевой месячный темп реализованной прибыли для этой пары.">
            <span>Goal</span>
            <input
              :value="targetMonthlyPct"
              type="number"
              :min="RISK_GOVERNOR_LIMITS.minTargetMonthlyPct"
              :max="RISK_GOVERNOR_LIMITS.maxTargetMonthlyPct"
              :step="RISK_GOVERNOR_INPUT_STEP.targetMonthlyPct"
              @input="emitNumber('update:target-monthly-pct', $event)">
          </label>
          <label class="mini-control" title="Максимальная открытая себестоимость как доля загруженного buy volume; выше этого добавлять покупки рискованно.">
            <span>Max</span>
            <input
              :value="maxOpenExposurePct"
              type="number"
              :min="RISK_GOVERNOR_LIMITS.minOpenExposurePct"
              :max="RISK_GOVERNOR_LIMITS.maxOpenExposurePct"
              :step="RISK_GOVERNOR_INPUT_STEP.openExposurePct"
              @input="emitNumber('update:max-open-exposure-pct', $event)">
          </label>
        </div>
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="governorTooltips.state">
          <span class="metric-label">State</span>
          <strong :class="riskGovernor.stateClass">{{ riskGovernor.state }}</strong>
          <small>{{ riskGovernor.reason }}</small>
        </div>
        <div class="metric-tile" :title="governorTooltips.pace">
          <span class="metric-label">Monthly Pace</span>
          <strong :class="toneClass(monthlyRealizedPacePct - targetMonthlyPct)">
            {{ signedPercent(monthlyRealizedPacePct) }}
          </strong>
          <small>goal {{ targetMonthlyPct.toFixed(1) }}%</small>
        </div>
        <div class="metric-tile" :title="governorTooltips.gap">
          <span class="metric-label">Gap</span>
          <strong :class="toneClass(goalGapPct * -1)">
            {{ goalGapPct <= 0 ? 'Ahead' : `${goalGapPct.toFixed(1)}%` }}
          </strong>
          <small>{{ formatCurrency(goalGapAmount) }}</small>
        </div>
        <div class="metric-tile" :title="governorTooltips.exposure">
          <span class="metric-label">Open Load</span>
          <strong :class="openExposurePct > maxOpenExposurePct ? 'text-brand-red' : 'text-text-primary'">
            {{ openExposurePct.toFixed(1) }}%
          </strong>
          <small>{{ formatCurrency(basketRemainingCostBasis) }}</small>
        </div>
      </div>

      <div class="strategy-row mt-2" :title="governorTooltips.action">
        <div class="min-w-0">
          <span class="metric-label">Next Action</span>
          <strong :class="riskGovernor.stateClass">{{ riskGovernor.action }}</strong>
        </div>
        <small>{{ riskGovernor.detail }}</small>
      </div>
    </UICard>
  </div>
</template>

<script setup lang="ts">
import {
  BACKTEST_SETTINGS_INPUT_STEP,
  BACKTEST_SETTINGS_LIMITS,
  PERCENT_BASE,
  RISK_GOVERNOR_INPUT_STEP,
  RISK_GOVERNOR_LIMITS
} from '~/utils/analysisConfig';
import type { SplitSellBacktestResult, TrailingBacktestResult } from '~/utils/trailingBacktest';

interface BacktestTooltips {
  splitPnl: string;
  trailingPnl: string;
  fixedPnl: string;
  delta: string;
  hold: string;
  best: string;
  source: string;
}

interface GovernorTooltips {
  state: string;
  pace: string;
  gap: string;
  exposure: string;
  action: string;
}

interface RiskGovernor {
  state: string;
  stateClass: string;
  reason: string;
  action: string;
  detail: string;
}

type NumberFormatter = (value: number) => string;
type NumericUpdateEvent =
  | 'update:backtest-profit-pct'
  | 'update:backtest-trail-pct'
  | 'update:split-fixed-sell-pct'
  | 'update:target-monthly-pct'
  | 'update:max-open-exposure-pct';

defineProps<{
  backtestProfitPct: number;
  backtestTrailPct: number;
  splitFixedSellPct: number;
  targetMonthlyPct: number;
  maxOpenExposurePct: number;
  splitBacktest: SplitSellBacktestResult;
  trailingBacktest: TrailingBacktestResult;
  bestSplitBacktest: SplitSellBacktestResult;
  isCandleBacktest: boolean;
  candleCount: number;
  riskGovernor: RiskGovernor;
  monthlyRealizedPacePct: number;
  goalGapPct: number;
  goalGapAmount: number;
  openExposurePct: number;
  basketRemainingCostBasis: number;
  backtestTooltips: BacktestTooltips;
  governorTooltips: GovernorTooltips;
  formatCurrency: NumberFormatter;
  signedCurrency: NumberFormatter;
  signedPercent: NumberFormatter;
  formatQty: NumberFormatter;
  toneClass: NumberFormatter;
}>();

const emit = defineEmits<{
  (event: NumericUpdateEvent, value: number): void;
}>();

const emitNumber = (event: NumericUpdateEvent, inputEvent: Event) => {
  const target = inputEvent.target as HTMLInputElement | null;
  const value = Number(target?.value);
  if (Number.isFinite(value)) emit(event, value);
};
</script>
