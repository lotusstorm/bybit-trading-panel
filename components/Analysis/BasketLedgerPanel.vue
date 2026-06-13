<template>
  <div class="flex flex-col gap-2">
    <UICard title="Bucket Ledger">
      <template #icon>
        <LucideBookOpenCheck class="w-3.5 h-3.5 text-brand-green" />
      </template>

      <div class="grid grid-cols-2 gap-2">
        <div class="metric-tile" :title="ledgerTooltips.mode">
          <span class="metric-label">Mode</span>
          <strong>FIFO</strong>
          <small>source bucket</small>
        </div>
        <div class="metric-tile" :title="ledgerTooltips.recovered">
          <span class="metric-label">Recovered</span>
          <strong>{{ ledgerRecoveredCount }}</strong>
          <small>{{ sourceSellCount }} sells mapped</small>
        </div>
        <div class="metric-tile" :title="ledgerTooltips.stuckCost">
          <span class="metric-label">Stuck Cost</span>
          <strong :class="ledgerStuckCost > 0 ? 'text-brand-red' : 'text-brand-green'">
            {{ formatCurrency(ledgerStuckCost) }}
          </strong>
          <small>{{ ledgerRiskBuckets.length }} risk buckets</small>
        </div>
        <div class="metric-tile" :title="ledgerTooltips.worst">
          <span class="metric-label">Worst</span>
          <strong :class="ledgerWorstBucket ? toneClass(ledgerWorstBucket.totalPnl) : 'text-text-primary'">
            {{ ledgerWorstBucket?.label ?? '-' }}
          </strong>
          <small>{{ ledgerWorstBucket ? signedCurrency(ledgerWorstBucket.totalPnl) : 'no risk' }}</small>
        </div>
      </div>

      <div v-if="ledgerRiskBuckets.length > 0" class="mt-2 flex flex-col divide-y divide-border-subtle">
        <div
          v-for="bucket in ledgerRiskBuckets"
          :key="bucket.id"
          class="ledger-row"
          :title="ledgerBucketTooltip(bucket)">
          <div class="min-w-0">
            <strong>{{ bucket.label }}</strong>
            <small>{{ bucket.oldestOpenAgeDays }}d / BE {{ formatPrice(bucket.breakEvenPrice) }}</small>
          </div>
          <span :class="toneClass(bucket.totalPnl)">{{ signedCurrency(bucket.totalPnl) }}</span>
        </div>
      </div>
    </UICard>

    <UICard title="Buy Buckets">
      <template #icon>
        <LucideLayers3 class="w-3.5 h-3.5 text-brand-blue" />
      </template>

      <div class="flex flex-col divide-y divide-border-subtle">
        <div
          v-for="bucket in visibleBuckets"
          :key="bucket.id"
          class="py-2 first:pt-0 last:pb-0 flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-[11px] font-bold text-text-primary">{{ bucket.label }}</span>
              <span
                class="text-[8px] uppercase font-bold px-1.5 py-0.5 rounded border cursor-help"
                :title="bucketStatusTooltip(bucket)"
                :class="bucketBadgeClass(bucket)">
                {{ bucketStatus(bucket) }}
              </span>
            </div>
            <span
              class="text-[11px] font-bold shrink-0 cursor-help"
              :class="toneClass(bucket.totalPnl)"
              :title="bucketTotalTooltip(bucket)">
              {{ signedCurrency(bucket.totalPnl) }}
            </span>
          </div>

          <div class="h-1.5 bg-bg-base rounded-full overflow-hidden cursor-help" :title="bucketBarTooltip(bucket)">
            <div
              class="h-full transition-all"
              :class="bucket.totalPnl >= 0 ? 'bg-brand-green' : 'bg-brand-red'"
              :style="{ width: bucketBarWidth(bucket) }" />
          </div>

          <div class="grid grid-cols-4 gap-1.5 text-[9px]">
            <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'buy')">
              <span>Buy</span>
              <strong>{{ formatCurrency(bucket.buyCost) }}</strong>
            </div>
            <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'open')">
              <span>Open</span>
              <strong>{{ formatCurrency(bucket.openCostBasis) }}</strong>
            </div>
            <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'breakEven')">
              <span>BE</span>
              <strong>{{ formatPrice(bucket.breakEvenPrice) }}</strong>
            </div>
            <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'age')">
              <span>Age</span>
              <strong>{{ bucket.oldestOpenAgeDays }}d</strong>
            </div>
          </div>
        </div>
      </div>
    </UICard>
  </div>
</template>

<script setup lang="ts">
import type { GridBasketBucket } from '~/utils/gridBasketCalculator';

type BucketCell = 'buy' | 'open' | 'breakEven' | 'age';
type NumberFormatter = (value: number) => string;
type BucketFormatter = (bucket: GridBasketBucket) => string;

interface LedgerTooltips {
  mode: string;
  recovered: string;
  stuckCost: string;
  worst: string;
}

defineProps<{
  sourceSellCount: number;
  ledgerRecoveredCount: number;
  ledgerStuckCost: number;
  ledgerRiskBuckets: GridBasketBucket[];
  ledgerWorstBucket?: GridBasketBucket;
  visibleBuckets: GridBasketBucket[];
  ledgerTooltips: LedgerTooltips;
  formatCurrency: NumberFormatter;
  formatPrice: NumberFormatter;
  signedCurrency: NumberFormatter;
  toneClass: NumberFormatter;
  bucketStatus: BucketFormatter;
  bucketBadgeClass: BucketFormatter;
  bucketStatusTooltip: BucketFormatter;
  bucketTotalTooltip: BucketFormatter;
  bucketBarTooltip: BucketFormatter;
  bucketBarWidth: BucketFormatter;
  ledgerBucketTooltip: BucketFormatter;
  bucketCellTooltip: (bucket: GridBasketBucket, cell: BucketCell) => string;
}>();
</script>
