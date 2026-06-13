<template>
  <div class="flex flex-col gap-2">
    <UIStatBar grid-class="grid-cols-3">
      <UIStatItem
        label="Live Price"
        :value="formatPrice(effectiveCurrentPrice)"
        :value-class="priceVsBreakEvenClass"
        class="cursor-help"
        :title="basketTooltips.currentPrice" />
      <UIStatItem
        label="BE Price"
        :value="formatPrice(basket.cashBreakEvenPrice)"
        value-class="text-text-primary"
        divider
        class="cursor-help"
        :title="basketTooltips.breakEven" />
      <UIStatItem
        label="To BE"
        :value="signedPercent(basket.distanceToBreakEvenPct)"
        :value-class="toneClass(basket.distanceToBreakEvenPct)"
        divider
        class="cursor-help"
        :title="basketTooltips.distanceToBreakEven" />
    </UIStatBar>

    <UIStatBar grid-class="grid-cols-3">
      <UIStatItem
        label="Basket PnL"
        :value="signedCurrency(basket.totalPnl)"
        :value-class="toneClass(basket.totalPnl)"
        class="cursor-help"
        :title="basketTooltips.totalPnl" />
      <UIStatItem
        label="Avg Open"
        :value="formatPrice(basket.avgOpenPrice)"
        value-class="text-text-primary"
        divider
        class="cursor-help"
        :title="basketTooltips.avgOpen" />
      <UIStatItem
        label="Open Cost"
        :value="formatCurrency(basket.remainingCostBasis)"
        value-class="text-text-primary"
        divider
        class="cursor-help"
        :title="basketTooltips.openCost" />
    </UIStatBar>

    <UICard title="Grid Basket">
      <template #icon>
        <LucideBoxes class="w-3.5 h-3.5 text-brand-green" />
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="basketTooltips.realized">
          <span class="metric-label">Realized</span>
          <strong :class="toneClass(basket.realizedPnl)">{{ signedCurrency(basket.realizedPnl) }}</strong>
          <small>{{ signedPercent(basket.realizedRoi) }}</small>
        </div>
        <div class="metric-tile" :title="basketTooltips.unrealized">
          <span class="metric-label">Unrealized</span>
          <strong :class="toneClass(basket.unrealizedPnl)">{{ signedCurrency(basket.unrealizedPnl) }}</strong>
          <small>{{ formatQty(basket.openQty) }}</small>
        </div>
        <div class="metric-tile" :title="basketTooltips.returned">
          <span class="metric-label">Returned</span>
          <strong>{{ basket.returnedCapitalPct.toFixed(1) }}%</strong>
          <small>{{ formatCurrency(basket.sellAmount) }}</small>
        </div>
        <div class="metric-tile" :title="basketTooltips.buckets">
          <span class="metric-label">Buckets</span>
          <strong>{{ basket.openBucketCount }}</strong>
          <small>{{ basket.buyCount }} buys / {{ basket.sellCount }} sells</small>
        </div>
      </div>
    </UICard>

    <UICard title="Sell Delay">
      <template #icon>
        <LucideTimerReset class="w-3.5 h-3.5 text-brand-blue" />
      </template>

      <template #extra>
        <UIButton
          :size="UI_SIZE.XS"
          :variant="UI_VARIANT.GHOST"
          title="Сбросить локальный максимум для трейлинга"
          @click="emit('reset-sell-delay-high')">
          <template #icon>
            <LucideRotateCcw class="w-3 h-3" />
          </template>
        </UIButton>
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="sellDelayTooltips.mode">
          <span class="metric-label">Mode</span>
          <strong :class="sellDelayModeClass">{{ sellDelayPlan.mode }}</strong>
          <small>{{ sellDelayPlan.readyBucketCount }} ready buckets</small>
        </div>
        <div class="metric-tile" :title="sellDelayTooltips.trailStop">
          <span class="metric-label">Trail Stop</span>
          <strong>{{ formatPrice(sellDelayPlan.stopPrice) }}</strong>
          <small>{{ sellDelayTrailPct }}% from high</small>
        </div>
        <div class="metric-tile" :title="sellDelayTooltips.highWater">
          <span class="metric-label">High Water</span>
          <strong>{{ formatPrice(sellDelayPlan.highWater) }}</strong>
          <small>{{ priceSourceLabel }}</small>
        </div>
        <div class="metric-tile" :title="sellDelayTooltips.readyCost">
          <span class="metric-label">Ready Cost</span>
          <strong>{{ formatCurrency(sellDelayPlan.readyOpenCost) }}</strong>
          <small>{{ formatQty(sellDelayPlan.readyQty) }}</small>
        </div>
      </div>
    </UICard>

    <UICard title="Action Center" :class="actionCenter.cardClass">
      <template #icon>
        <LucideClipboardCheck class="w-3.5 h-3.5" :class="actionCenter.iconClass" />
      </template>

      <template #extra>
        <span class="action-badge" :class="actionCenter.badgeClass">
          {{ actionCenter.badge }}
        </span>
      </template>

      <div class="action-primary" :title="actionTooltips.decision">
        <div class="min-w-0">
          <span class="metric-label">Decision</span>
          <strong :class="actionCenter.textClass">{{ actionCenter.decision }}</strong>
        </div>
        <small>{{ actionCenter.reason }}</small>
      </div>

      <div class="grid grid-cols-2 gap-2 mt-2">
        <div class="metric-tile" :title="actionTooltips.nextBuy">
          <span class="metric-label">Next Buy</span>
          <strong :class="recommendedBuyAmount > 0 ? 'text-text-primary' : 'text-brand-red'">
            {{ actionCenter.nextBuyLabel }}
          </strong>
          <small>{{ actionCenter.nextBuyDetail }}</small>
        </div>
        <div class="metric-tile" :title="actionTooltips.gridStep">
          <span class="metric-label">Grid Step</span>
          <strong>{{ actionCenter.gridStepLabel }}</strong>
          <small>{{ actionCenter.gridStepDetail }}</small>
        </div>
        <div class="metric-tile" :title="actionTooltips.sellPlan">
          <span class="metric-label">Sell Plan</span>
          <strong>{{ actionCenter.sellPlanLabel }}</strong>
          <small>{{ actionCenter.sellPlanDetail }}</small>
        </div>
        <div class="metric-tile" :title="actionTooltips.riskRoom">
          <span class="metric-label">Risk Room</span>
          <strong :class="riskRoomAmount > 0 ? 'text-brand-green' : 'text-brand-red'">
            {{ formatCurrency(riskRoomAmount) }}
          </strong>
          <small>{{ openExposurePct.toFixed(1) }}% / {{ maxOpenExposurePct.toFixed(0) }}%</small>
        </div>
      </div>

      <div class="action-evidence" :title="actionTooltips.evidence">
        <span
          v-for="item in actionCenter.evidence"
          :key="item.label"
          :class="item.class">
          {{ item.label }} {{ item.value }}
        </span>
      </div>
    </UICard>
  </div>
</template>

<script setup lang="ts">
import type { GridBasketAnalysis } from '~/utils/gridBasketCalculator';
import { UI_SIZE, UI_VARIANT } from '~/types/ui';

interface BasketTooltips {
  currentPrice: string;
  breakEven: string;
  distanceToBreakEven: string;
  totalPnl: string;
  avgOpen: string;
  openCost: string;
  realized: string;
  unrealized: string;
  returned: string;
  buckets: string;
}

interface SellDelayTooltips {
  mode: string;
  trailStop: string;
  highWater: string;
  readyCost: string;
}

interface ActionTooltips {
  decision: string;
  nextBuy: string;
  gridStep: string;
  sellPlan: string;
  riskRoom: string;
  evidence: string;
}

interface SellDelayPlan {
  mode: string;
  highWater: number;
  readyQty: number;
  readyOpenCost: number;
  readyBucketCount: number;
  stopPrice: number;
}

interface ActionEvidence {
  label: string;
  value: string;
  class: string;
}

interface ActionCenter {
  cardClass: string;
  iconClass: string;
  badgeClass: string;
  badge: string;
  textClass: string;
  decision: string;
  reason: string;
  nextBuyLabel: string;
  nextBuyDetail: string;
  gridStepLabel: string;
  gridStepDetail: string;
  sellPlanLabel: string;
  sellPlanDetail: string;
  evidence: ActionEvidence[];
}

type NumberFormatter = (value: number) => string;

defineProps<{
  basket: GridBasketAnalysis;
  effectiveCurrentPrice: number;
  priceVsBreakEvenClass: string;
  basketTooltips: BasketTooltips;
  sellDelayTooltips: SellDelayTooltips;
  actionTooltips: ActionTooltips;
  sellDelayPlan: SellDelayPlan;
  sellDelayModeClass: string;
  sellDelayTrailPct: number;
  priceSourceLabel: string;
  actionCenter: ActionCenter;
  recommendedBuyAmount: number;
  riskRoomAmount: number;
  openExposurePct: number;
  maxOpenExposurePct: number;
  formatPrice: NumberFormatter;
  formatCurrency: NumberFormatter;
  signedCurrency: NumberFormatter;
  signedPercent: NumberFormatter;
  formatQty: NumberFormatter;
  toneClass: NumberFormatter;
}>();

const emit = defineEmits<{
  (event: 'reset-sell-delay-high'): void;
}>();
</script>
