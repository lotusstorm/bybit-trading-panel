<template>
  <div class="flex flex-col gap-2">
    <UICard title="Decision Journal">
      <template #icon>
        <LucideBookMarked class="w-3.5 h-3.5 text-brand-blue" />
      </template>

      <template #extra>
        <div class="flex items-center gap-1">
          <span class="text-[9px] text-text-muted font-bold">{{ pairDecisionJournalCount }}</span>
          <UIButton
            v-if="pairDecisionJournalCount > 0"
            :variant="UI_VARIANT.GHOST"
            :size="UI_SIZE.XS"
            title="Очистить журнал этой пары"
            @click="emit('clear-pair-journal')">
            <template #icon>
              <LucideTrash2 class="w-3 h-3" />
            </template>
          </UIButton>
        </div>
      </template>

      <div class="journal-input-row">
        <input
          :value="journalNote"
          maxlength="160"
          placeholder="Note"
          class="journal-note-input"
          @input="emitJournalNote"
          @keyup.enter="emit('log-decision', 'hold')" >
        <UIButton :variant="UI_VARIANT.SUCCESS" :size="UI_SIZE.XS" @click="emit('log-decision', 'buy')">
          <template #icon>
            <LucidePlus class="w-3 h-3" />
          </template>
          Buy
        </UIButton>
        <UIButton :variant="UI_VARIANT.DANGER" :size="UI_SIZE.XS" @click="emit('log-decision', 'sell')">
          <template #icon>
            <LucideArrowUpRight class="w-3 h-3" />
          </template>
          Sell
        </UIButton>
        <UIButton :variant="UI_VARIANT.SECONDARY" :size="UI_SIZE.XS" @click="emit('log-decision', 'hold')">
          <template #icon>
            <LucidePause class="w-3 h-3" />
          </template>
          Hold
        </UIButton>
      </div>

      <div v-if="recentDecisionJournal.length > 0" class="journal-list">
        <div
          v-for="entry in recentDecisionJournal"
          :key="entry.id"
          class="journal-entry"
          :title="journalEntryTooltip(entry)">
          <div class="journal-entry-main">
            <div class="journal-entry-head">
              <span class="journal-kind" :class="journalKindClass(entry.kind)">
                {{ entry.kind }}
              </span>
              <strong :class="journalDecisionClass(entry)">{{ entry.decision }}</strong>
            </div>
            <small>
              {{ formatJournalTime(entry.createdAt) }} · {{ entry.badge }} · {{ entry.reason }}
            </small>
            <p v-if="entry.note">{{ entry.note }}</p>
            <div class="journal-entry-metrics">
              <span>Buy {{ formatCurrency(entry.nextBuyAmount) }}</span>
              <span>Step {{ entry.gridStepPct.toFixed(1) }}%</span>
              <span>Load {{ entry.openLoadPct.toFixed(1) }}%</span>
              <span>BE {{ signedPercent(entry.distanceToBreakEvenPct) }}</span>
            </div>
          </div>

          <UIButton
            :variant="UI_VARIANT.GHOST"
            :size="UI_SIZE.XS"
            title="Удалить запись"
            @click="emit('remove-journal-entry', entry.id)">
            <template #icon>
              <LucideX class="w-3 h-3" />
            </template>
          </UIButton>
        </div>
      </div>

      <div v-else class="journal-empty">
        No decisions logged for {{ activePair }}
      </div>
    </UICard>

    <UICard title="Decision Review">
      <template #icon>
        <LucideHistory class="w-3.5 h-3.5 text-brand-green" />
      </template>

      <template #extra>
        <div class="review-horizon-control">
          <button
            v-for="days in reviewHorizons"
            :key="days"
            :class="{ active: decisionReviewHorizonDays === days }"
            @click="emit('update:decision-review-horizon-days', days)">
            {{ days }}d
          </button>
        </div>
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="reviewTooltips.reviewed">
          <span class="metric-label">Reviewed</span>
          <strong>{{ reviewSummary.reviewed }}/{{ reviewSummary.total }}</strong>
          <small>{{ reviewSummary.pending }} pending</small>
        </div>
        <div class="metric-tile" :title="reviewTooltips.quality">
          <span class="metric-label">Quality</span>
          <strong :class="toneClass(reviewSummary.goodRate - 50)">
            {{ reviewSummary.goodRate.toFixed(0) }}%
          </strong>
          <small>{{ reviewSummary.good }} good / {{ reviewSummary.errors }} errors</small>
        </div>
        <div class="metric-tile" :title="reviewTooltips.leak">
          <span class="metric-label">Main Leak</span>
          <strong :class="reviewSummary.mainLeakClass">{{ reviewSummary.mainLeak }}</strong>
          <small>{{ reviewSummary.mainLeakDetail }}</small>
        </div>
        <div class="metric-tile" :title="reviewTooltips.window">
          <span class="metric-label">Window</span>
          <strong>{{ decisionReviewHorizonDays }}d</strong>
          <small>{{ isCandleBacktest ? `${candleCount} candles` : 'waiting candles' }}</small>
        </div>
      </div>

      <div v-if="recentDecisionReviews.length > 0" class="review-list">
        <div
          v-for="review in recentDecisionReviews"
          :key="review.entry.id"
          class="review-entry"
          :title="review.tooltip">
          <div class="review-entry-head">
            <span class="journal-kind" :class="journalKindClass(review.entry.kind)">
              {{ review.entry.kind }}
            </span>
            <strong :class="review.verdictClass">{{ review.verdict }}</strong>
            <small>{{ formatJournalTime(review.entry.createdAt) }}</small>
          </div>
          <p>{{ review.detail }}</p>
          <div class="review-entry-metrics">
            <span>Move {{ signedPercent(review.movePct) }}</span>
            <span>Up {{ signedPercent(review.maxUpPct) }}</span>
            <span>Down {{ signedPercent(review.maxDownPct) }}</span>
            <span>{{ review.complete ? 'Closed' : 'Live' }}</span>
          </div>
        </div>
      </div>

      <div v-else class="journal-empty">
        Log decisions first; reviews appear after candles move past the entry time.
      </div>
    </UICard>
  </div>
</template>

<script setup lang="ts">
import type { DecisionJournalEntry, DecisionJournalKind, DecisionReview } from '~/types/analysis';
import { UI_SIZE, UI_VARIANT } from '~/types/ui';

interface ReviewSummary {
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

interface ReviewTooltips {
  reviewed: string;
  quality: string;
  leak: string;
  window: string;
}

type NumberFormatter = (value: number) => string;
defineProps<{
  activePair: string;
  journalNote: string;
  pairDecisionJournalCount: number;
  recentDecisionJournal: DecisionJournalEntry[];
  recentDecisionReviews: DecisionReview[];
  reviewSummary: ReviewSummary;
  reviewHorizons: number[];
  decisionReviewHorizonDays: number;
  isCandleBacktest: boolean;
  candleCount: number;
  reviewTooltips: ReviewTooltips;
  formatCurrency: NumberFormatter;
  signedPercent: NumberFormatter;
  toneClass: NumberFormatter;
  formatJournalTime: (timestamp: number) => string;
  journalEntryTooltip: (entry: DecisionJournalEntry) => string;
  journalKindClass: (kind: DecisionJournalKind) => string;
  journalDecisionClass: (entry: DecisionJournalEntry) => string;
}>();

const emit = defineEmits<{
  'update:journal-note': [value: string];
  'update:decision-review-horizon-days': [value: number];
  'log-decision': [kind: DecisionJournalKind];
  'remove-journal-entry': [id: string];
  'clear-pair-journal': [];
}>();

const emitJournalNote = (event: Event) => {
  const target = event.target as HTMLInputElement | null;
  emit('update:journal-note', target?.value ?? '');
};
</script>
