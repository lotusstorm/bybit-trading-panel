<template>
  <div class="ladder-merge-bar" @pointerdown.stop @wheel.passive.stop>
    <div class="merge-top-row">
      <div class="merge-info">
        <strong>{{ selectedCount }} бл.</strong>
        <span>· {{ formattedQty }} {{ baseCoin }}</span>
        <span>· Ср. <strong>{{ formattedAvgPrice }}</strong></span>
      </div>
      <button type="button" class="merge-clear-btn" title="Снять выбор (Esc)" @click="emit('clear')">
        <LucideX class="w-3 h-3" />
      </button>
    </div>

    <!-- Batch Take-Profit / Server Auto / Server Trailing row -->
    <div class="batch-tp-row">
      <div class="batch-mode-toggle" role="group" aria-label="Режим групповой продажи">
        <button
          type="button"
          class="batch-mode-btn"
          :class="{ 'is-active is-limit': batchTpMode === 'limit' }"
          title="Лимитные Sell ордера на бирже"
          @click="batchTpMode = 'limit'">
          Лим
        </button>
        <button
          type="button"
          class="batch-mode-btn"
          :class="{ 'is-active is-auto': batchTpMode === 'auto' }"
          title="Серверная автопродажа 24/7"
          @click="batchTpMode = 'auto'">
          Авто
        </button>
        <button
          type="button"
          class="batch-mode-btn"
          :class="{ 'is-active is-trail': batchTpMode === 'trailing' }"
          title="Серверный трейлинг 24/7"
          @click="batchTpMode = 'trailing'">
          Трл
        </button>
      </div>

      <div
        class="batch-tp-group"
        :class="`is-${batchTpMode}`"
        :title="batchTpMode === 'limit'
          ? 'Выставить лимитки Sell +X% на свободный объём каждого выбранного блока'
          : batchTpMode === 'auto'
            ? 'Включить серверные автопродажи +X% на свободный объём каждого выбранного блока'
            : batchTrailStrategy === 'atr'
              ? 'Включить адаптивный ATR-трейлинг +X% на свободный объём каждого выбранного блока'
              : 'Включить серверный трейлинг +X% (откат −Y%) на свободный объём каждого выбранного блока'">
        <span class="batch-tp-prefix">+</span>
        <input
          v-model.number="batchTpPct"
          type="number"
          min="0.2"
          max="500"
          step="0.5"
          aria-label="Процент цели"
          class="batch-tp-input">
        <span class="batch-tp-suffix">%</span>

        <button
          type="button"
          class="batch-tp-btn"
          :disabled="batchBusy || !(batchTpPct > 0) || batchTpPct > 10_000 || (batchTpMode === 'trailing' && batchTrailStrategy === 'fixed' && (!(batchTrailPct >= 0.2) || batchTrailPct > 30))"
          @click="onConfirmTakeProfit">
          {{ batchTpMode === 'limit' ? 'Лимитка' : batchTpMode === 'auto' ? 'Авто' : (batchTrailStrategy === 'atr' ? 'ATR Трейл' : 'Трейлинг') }}
        </button>
      </div>
    </div>

    <!-- Compact Trailing pullback row (Adaptive ATR 15m or Fixed %) -->
    <div v-if="batchTpMode === 'trailing'" class="batch-trail-row">
      <div class="batch-mode-toggle" role="group" aria-label="Режим отката группового трейлинга">
        <button
          type="button"
          class="batch-mode-btn"
          :class="{ 'is-active is-trail': batchTrailStrategy === 'atr' }"
          title="Адаптивный ATR(14) 15m + сужение в профите + анти-шпилька 4с"
          @click="batchTrailStrategy = 'atr'">
          ATR
        </button>
        <button
          type="button"
          class="batch-mode-btn"
          :class="{ 'is-active is-trail': batchTrailStrategy === 'fixed' }"
          title="Фиксированный % отката"
          @click="batchTrailStrategy = 'fixed'">
          %
        </button>
      </div>

      <div v-if="batchTrailStrategy === 'atr'" class="batch-atr-presets">
        <button
          v-for="preset in ATR_PRESET_LIST"
          :key="preset.id"
          type="button"
          class="batch-atr-btn"
          :class="{ 'is-active': batchAtrPreset === preset.id }"
          @click="batchAtrPreset = preset.id">
          {{ preset.shortLabel }} −{{ trimFixed(getAtrPresetPct(preset.id), 1) }}%
        </button>
      </div>

      <div v-else class="batch-fixed-trail">
        <span class="batch-tp-prefix">Откат −</span>
        <input
          v-model.number="batchTrailPct"
          type="number"
          min="0.2"
          max="30"
          step="0.5"
          aria-label="Процент отката трейлинга"
          class="batch-tp-input">
        <span class="batch-tp-suffix">%</span>
      </div>
    </div>

    <div class="merge-actions">
      <button type="button" class="merge-confirm-btn" :disabled="batchBusy" @click="emit('merge')">
        <LucideMerge class="w-3 h-3" />
        <span>Объединить</span>
      </button>

      <button
        type="button"
        class="batch-cancel-btn"
        :disabled="batchBusy || cancellableCount === 0"
        :title="cancellableCount > 0 ? 'Снять все открытые Sell-ордера и триггеры у выбранных блоков' : 'У выбранных блоков нет открытых ордеров и триггеров'"
        @click="emit('cancel')">
        <LucideXCircle class="w-3 h-3" />
        <span>Снять{{ cancellableCount > 0 ? ` (${cancellableCount})` : '' }}</span>
      </button>

      <button
        type="button"
        class="batch-sell-btn"
        :class="{ 'is-armed': confirmSellArmed }"
        :disabled="batchBusy"
        title="Продать свободный объём выбранных блоков по рынку"
        @click="onConfirmMarketSell">
        <LucideLoader2 v-if="batchBusy" class="w-3 h-3 animate-spin" />
        <LucideZap v-else class="w-3 h-3" />
        <span>{{ confirmSellArmed ? 'Точно?' : 'Продать' }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { SpotVolatilitySnapshot } from '~/types'
import {
  ATR_PRESET_LIST,
  getAtrPresetPreviewPct,
  type AtrTrailPreset,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { trimFixed } from '~/utils/numberFormat'
import type { AutoSellMode } from '~/utils/priceLadderModel'

const props = defineProps<{
  selectedCount: number
  formattedQty: string
  baseCoin: string
  formattedAvgPrice: string
  cancellableCount: number
  volatility?: SpotVolatilitySnapshot | null
  batchBusy?: boolean
}>()

const emit = defineEmits<{
  clear: []
  merge: []
  'take-profit': [payload: {
    mode: AutoSellMode
    profitPct: number
    trailPct?: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
  }]
  cancel: []
  'market-sell': []
}>()

const batchTpMode = ref<AutoSellMode>('limit')
const batchTpPct = ref(3)
const batchTrailPct = ref(1.5)
const batchTrailStrategy = ref<TrailStrategy>('atr')
const batchAtrPreset = ref<AtrTrailPreset>('balanced')
const confirmSellArmed = ref(false)
let confirmSellTimer: ReturnType<typeof setTimeout> | undefined

const getAtrPresetPct = (preset: AtrTrailPreset) => getAtrPresetPreviewPct(preset, props.volatility?.atrPct)

const effectiveBatchTrailPct = computed(() => {
  return batchTrailStrategy.value === 'atr'
    ? getAtrPresetPct(batchAtrPreset.value)
    : Number(batchTrailPct.value)
})

const resetArmedSell = () => {
  confirmSellArmed.value = false
  if (confirmSellTimer) {
    clearTimeout(confirmSellTimer)
    confirmSellTimer = undefined
  }
}

const onConfirmTakeProfit = () => {
  const pct = Number(batchTpPct.value)
  const trail = effectiveBatchTrailPct.value
  if (!Number.isFinite(pct) || pct <= 0 || pct > 10_000) return
  if (batchTpMode.value === 'trailing' && (!Number.isFinite(trail) || trail < 0.2 || trail > 30)) return
  resetArmedSell()
  emit('take-profit', {
    mode: batchTpMode.value,
    profitPct: pct,
    trailPct: batchTpMode.value === 'trailing' ? trail : undefined,
    trailStrategy: batchTpMode.value === 'trailing' ? batchTrailStrategy.value : undefined,
    atrPreset: batchTpMode.value === 'trailing' && batchTrailStrategy.value === 'atr' ? batchAtrPreset.value : undefined,
  })
}

const onConfirmMarketSell = () => {
  if (!confirmSellArmed.value) {
    confirmSellArmed.value = true
    if (confirmSellTimer) clearTimeout(confirmSellTimer)
    confirmSellTimer = setTimeout(() => {
      confirmSellArmed.value = false
      confirmSellTimer = undefined
    }, 3500)
    return
  }
  resetArmedSell()
  emit('market-sell')
}

watch(() => props.selectedCount, () => {
  resetArmedSell()
})

onBeforeUnmount(() => {
  resetArmedSell()
})
</script>

<style scoped>
.ladder-merge-bar {
  position: absolute;
  left: 8px;
  right: 80px;
  bottom: 8px;
  z-index: 55;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid rgba(59, 130, 246, 0.5);
  background: rgba(16, 22, 34, 0.96);
  backdrop-filter: blur(8px);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.6);
}

.merge-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.merge-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
}

.merge-info strong {
  color: var(--color-text-primary);
}

.batch-tp-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.batch-trail-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.batch-atr-presets {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
}

.batch-atr-btn {
  height: 22px;
  padding: 0 3px;
  border-radius: 4px;
  border: 1px solid rgba(168, 85, 247, 0.28);
  background: rgba(168, 85, 247, 0.08);
  color: var(--color-text-dim);
  font-size: 8.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
}

.batch-atr-btn.is-active {
  border-color: rgba(168, 85, 247, 0.72);
  background: rgba(168, 85, 247, 0.28);
  color: #f3e8ff;
}

.batch-atr-btn:focus-visible,
.batch-mode-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.batch-fixed-trail {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid rgba(168, 85, 247, 0.45);
  background: rgba(168, 85, 247, 0.14);
}

.batch-fixed-trail:focus-within,
.batch-tp-group:focus-within {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.batch-fixed-trail .batch-tp-prefix,
.batch-fixed-trail .batch-tp-suffix {
  color: #d8b4fe;
}

.batch-fixed-trail .batch-tp-input {
  color: #f3e8ff;
}

.batch-mode-toggle {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 1px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(11, 14, 17, 0.85);
}

.batch-mode-btn {
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.batch-mode-btn:hover {
  color: var(--color-text-primary);
}

.batch-mode-btn.is-active.is-limit {
  background: rgba(245, 158, 11, 0.24);
  color: #fde68a;
}

.batch-mode-btn.is-active.is-auto {
  background: rgba(59, 130, 246, 0.28);
  color: #bfdbfe;
}

.batch-mode-btn.is-active.is-trail {
  background: rgba(168, 85, 247, 0.3);
  color: #e9d5ff;
}

.merge-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.merge-confirm-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  background: var(--color-brand-blue);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.merge-confirm-btn:hover:not(:disabled) {
  filter: brightness(1.1);
}

.batch-tp-group {
  display: inline-flex;
  align-items: center;
  flex: 1 1 185px;
  min-width: 0;
  height: 22px;
  padding-left: 5px;
  border-radius: 5px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.12);
  overflow: hidden;
}

.batch-tp-group.is-auto {
  border-color: rgba(59, 130, 246, 0.5);
  background: rgba(59, 130, 246, 0.14);
}

.batch-tp-group.is-trailing {
  border-color: rgba(168, 85, 247, 0.52);
  background: rgba(168, 85, 247, 0.14);
}

.batch-tp-prefix,
.batch-tp-suffix {
  font-size: 9px;
  font-weight: 700;
  color: #fcd34d;
}

.batch-tp-group.is-auto .batch-tp-prefix,
.batch-tp-group.is-auto .batch-tp-suffix {
  color: #93c5fd;
}

.batch-tp-group.is-trailing .batch-tp-prefix,
.batch-tp-group.is-trailing .batch-tp-suffix {
  color: #d8b4fe;
}

.batch-tp-input {
  width: 32px;
  flex-shrink: 0;
  height: 100%;
  background: transparent;
  color: #fef3c7;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
  -moz-appearance: textfield;
}

.batch-tp-input::-webkit-outer-spin-button,
.batch-tp-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.batch-tp-group.is-auto .batch-tp-input {
  color: #dbeafe;
}

.batch-tp-group.is-trailing .batch-tp-input {
  color: #f3e8ff;
}

.batch-tp-btn {
  height: 100%;
  margin-left: auto;
  padding: 0 7px;
  background: rgba(245, 158, 11, 0.28);
  color: #fde68a;
  font-size: 9px;
  font-weight: 800;
  cursor: pointer;
}

.batch-tp-btn:hover:not(:disabled) {
  background: rgba(245, 158, 11, 0.42);
}

.batch-tp-group.is-auto .batch-tp-btn {
  background: rgba(59, 130, 246, 0.34);
  color: #dbeafe;
}

.batch-tp-group.is-auto .batch-tp-btn:hover:not(:disabled) {
  background: rgba(59, 130, 246, 0.5);
}

.batch-tp-group.is-trailing .batch-tp-btn {
  background: rgba(168, 85, 247, 0.36);
  color: #f3e8ff;
}

.batch-tp-group.is-trailing .batch-tp-btn:hover:not(:disabled) {
  background: rgba(168, 85, 247, 0.52);
}

.batch-cancel-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid rgba(251, 191, 36, 0.45);
  background: rgba(251, 191, 36, 0.14);
  color: #fde68a;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.batch-cancel-btn:hover:not(:disabled) {
  filter: brightness(1.12);
}

.batch-sell-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid rgba(246, 70, 93, 0.5);
  background: rgba(246, 70, 93, 0.16);
  color: #fda4af;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.batch-sell-btn.is-armed {
  background: var(--color-brand-red);
  border-color: var(--color-brand-red);
  color: #fff;
}

.batch-sell-btn:hover:not(:disabled) {
  filter: brightness(1.1);
}

.merge-confirm-btn:disabled,
.batch-tp-btn:disabled,
.batch-cancel-btn:disabled,
.batch-sell-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.merge-clear-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: var(--color-text-dim);
  cursor: pointer;
}

.merge-clear-btn:hover {
  color: var(--color-text-primary);
  background: rgba(255, 255, 255, 0.08);
}
</style>
