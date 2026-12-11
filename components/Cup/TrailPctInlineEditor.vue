<template>
  <form
    ref="formRef"
    novalidate
    class="trail-pct-editor"
    :class="{ 'is-buy': isBuyMode }"
    @submit.prevent="handleSubmit"
    @pointerdown.stop
    @click.stop
    @keydown.escape.stop="emit('cancel')">
    <div class="trail-editor-head">
      <div v-if="label" class="trail-editor-title">{{ label }}</div>
      <div class="trail-strategy-toggle" role="group" aria-label="Режим расчёта отката">
        <button
          type="button"
          class="trail-strat-btn"
          :class="{ 'is-active': draftStrategy === 'atr' }"
          :disabled="busy"
          :title="isBuyMode
            ? 'Адаптивный ATR(14) 15m + сужение на проливе + анти-шпилька 4с / анти-нож 10с'
            : 'Адаптивный ATR(14) 15m + сужение в профите + анти-шпилька 4с'"
          @click="selectStrategy('atr')">
          Авто ATR
        </button>
        <button
          type="button"
          class="trail-strat-btn"
          :class="{ 'is-active': draftStrategy === 'fixed' }"
          :disabled="busy"
          title="Фиксированный процент отката"
          @click="selectStrategy('fixed')">
          Фикс %
        </button>
      </div>
    </div>

    <div v-if="draftStrategy === 'atr'" class="trail-editor-row">
      <div class="trail-atr-presets">
        <button
          v-for="preset in ATR_PRESET_LIST"
          :key="preset.id"
          type="button"
          class="trail-atr-btn"
          :class="{ 'is-active': draftAtrPreset === preset.id }"
          :disabled="busy"
          @click="selectAtrPreset(preset.id)">
          <span>{{ preset.shortLabel }}</span>
          <strong>{{ isBuyMode ? '+' : '−' }}{{ trimFixed(getAtrPresetPct(preset.id), 1) }}%</strong>
        </button>
      </div>

      <div class="trail-editor-actions">
        <button
          type="submit"
          class="trail-action-btn is-save"
          :disabled="busy || Boolean(validation.error)"
          title="Сохранить режим ATR"
          aria-label="Сохранить режим ATR">
          <LucideLoader2 v-if="busy" class="w-3 h-3 animate-spin" />
          <LucideCheck v-else class="w-3 h-3" />
        </button>
        <button
          type="button"
          class="trail-action-btn is-cancel"
          :disabled="busy"
          title="Отмена (Esc)"
          aria-label="Отменить редактирование"
          @click="emit('cancel')">
          <LucideX class="w-3 h-3" />
        </button>
      </div>
    </div>

    <div v-else class="trail-editor-row">
      <div class="trail-editor-input-wrap" :class="{ 'is-invalid': Boolean(validation.error) }">
        <label :for="inputId" class="visually-hidden">
          {{ isBuyMode ? 'Процент отскока трейл-покупки' : 'Процент отката трейлинг-стопа' }}
        </label>
        <span class="trail-editor-affix" aria-hidden="true">{{ isBuyMode ? '+' : '−' }}</span>
        <input
          :id="inputId"
          ref="inputRef"
          v-model.number="draftPct"
          name="trailPct"
          type="number"
          inputmode="decimal"
          enterkeyhint="done"
          :min="MIN_TRAIL_PCT"
          :max="MAX_TRAIL_PCT"
          step="0.1"
          :disabled="busy"
          required
          :aria-invalid="Boolean(validation.error) || undefined"
          :aria-describedby="validation.error ? hintId : undefined"
          class="trail-editor-input"
          @input="hasUserEdited = true"
          @wheel.prevent>
        <span class="trail-editor-affix" aria-hidden="true">%</span>
      </div>

      <div class="trail-editor-presets">
        <button
          v-for="preset in PRESETS"
          :key="preset"
          type="button"
          class="trail-preset-btn"
          :class="{ 'is-active': Number(draftPct) === preset }"
          :disabled="busy"
          @click="selectPreset(preset)">
          {{ preset }}%
        </button>
      </div>

      <div class="trail-editor-actions">
        <button
          type="submit"
          class="trail-action-btn is-save"
          :disabled="busy || Boolean(validation.error)"
          title="Сохранить новый % трейлинг-стопа"
          aria-label="Сохранить процент трейлинг-стопа">
          <LucideLoader2 v-if="busy" class="w-3 h-3 animate-spin" />
          <LucideCheck v-else class="w-3 h-3" />
        </button>
        <button
          type="button"
          class="trail-action-btn is-cancel"
          :disabled="busy"
          title="Отмена (Esc)"
          aria-label="Отменить редактирование"
          @click="emit('cancel')">
          <LucideX class="w-3 h-3" />
        </button>
      </div>
    </div>

    <p
      v-if="validation.error || validation.preview"
      :id="hintId"
      class="trail-editor-hint"
      :class="validation.error ? 'is-error' : 'is-preview'">
      {{ validation.error || validation.preview }}
    </p>
  </form>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import type { InstrumentRules, SpotVolatilitySnapshot } from '~/types'
import {
  ATR_PRESET_LIST,
  computeUpdatedTrailPctRule,
  getAtrPresetPreviewPct,
  getEffectiveRuleTrailPct,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  resolveAtrPreset,
  type AtrTrailPreset,
  type ServerAutoTriggerRule,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { floorQtyToStep, formatAdaptivePrice, trimFixed } from '~/utils/numberFormat'

export interface EditableTrailRuleLike {
  id?: string
  blockId?: string
  mode: 'trailing' | 'trailing_buy'
  qty: number
  quoteAmount?: number
  targetPrice: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  atrPct?: number
  antiKnifeActive?: boolean
  armed?: boolean
  highWater?: number
  lowWater?: number
  trailStopPrice?: number
}

export interface TrailPctEditSavePayload {
  trailPct: number
  trailStrategy: TrailStrategy
  atrPreset?: AtrTrailPreset
}

const PRESETS = [1, 1.5, 2, 3] as const

const props = defineProps<{
  rules: EditableTrailRuleLike[]
  currentPrice: number
  instrumentRules?: InstrumentRules
  volatility?: SpotVolatilitySnapshot | null
  busy?: boolean
  label?: string
}>()

const emit = defineEmits<{
  save: [payload: TrailPctEditSavePayload]
  cancel: []
}>()

const inputId = useId()
const hintId = useId()
const formRef = ref<HTMLFormElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const draftStrategy = ref<TrailStrategy>(props.rules[0]?.trailStrategy === 'atr' ? 'atr' : 'fixed')
const draftAtrPreset = ref<AtrTrailPreset>(resolveAtrPreset(props.rules[0]?.atrPreset))
const draftPct = ref<number>(props.rules[0]?.trailPct ?? 1.5)
const hasUserEdited = ref(false)

const isBuyMode = computed(() => props.rules[0]?.mode === 'trailing_buy')
const formatPrice = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)

const effectiveAtrPct = computed(() => {
  return props.volatility?.atrPct ?? props.rules[0]?.atrPct ?? 0
})

const effectiveAntiKnife = computed(() => {
  if (!isBuyMode.value) return false
  if (props.volatility) return Boolean(props.volatility.fallingKnife)
  return Boolean(props.rules[0]?.antiKnifeActive)
})

const getAtrPresetPct = (preset: AtrTrailPreset) => {
  const fallback = preset === 'tight' ? 1 : preset === 'wide' ? 2.5 : 1.5
  const single = props.rules.length === 1 ? props.rules[0] : undefined
  if (single?.armed) {
    const live = props.currentPrice > 0 ? props.currentPrice : undefined
    const anchor = single.mode === 'trailing_buy'
      ? (live && single.lowWater && single.lowWater > 0 ? Math.min(live, single.lowWater) : single.lowWater)
      : Math.max(live ?? 0, single.highWater ?? 0, single.targetPrice)
    return getEffectiveRuleTrailPct(
      {
        mode: single.mode,
        trailPct: fallback,
        trailStrategy: 'atr',
        atrPreset: preset,
        atrPct: effectiveAtrPct.value,
        antiKnifeActive: effectiveAntiKnife.value,
        targetPrice: single.targetPrice,
        highWater: single.highWater ?? 0,
        lowWater: single.lowWater,
      },
      anchor
    )
  }
  return getAtrPresetPreviewPct(preset, effectiveAtrPct.value, effectiveAntiKnife.value)
}

const selectStrategy = (strategy: TrailStrategy) => {
  hasUserEdited.value = true
  draftStrategy.value = strategy
  if (strategy === 'fixed') {
    void nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
  }
}

const selectAtrPreset = (preset: AtrTrailPreset) => {
  hasUserEdited.value = true
  draftAtrPreset.value = preset
}

const selectPreset = (preset: number) => {
  hasUserEdited.value = true
  draftStrategy.value = 'fixed'
  draftPct.value = preset
}

watch(
  () => [props.rules[0]?.trailPct, props.rules[0]?.trailStrategy, props.rules[0]?.atrPreset] as const,
  ([nextPct, nextStrategy, nextPreset]) => {
    // Only sync remote values if user hasn't started editing, so group churn or live polls never clobber typing
    if (hasUserEdited.value) return
    if (typeof nextPct === 'number' && Number.isFinite(nextPct) && nextPct > 0) {
      draftPct.value = nextPct
    }
    draftStrategy.value = nextStrategy === 'atr' ? 'atr' : 'fixed'
    draftAtrPreset.value = resolveAtrPreset(nextPreset)
  }
)

onMounted(() => {
  void nextTick(() => {
    formRef.value?.scrollIntoView({ block: 'nearest' })
    if (draftStrategy.value === 'fixed') {
      inputRef.value?.focus()
      inputRef.value?.select()
    }
  })
})

const validation = computed(() => {
  const isAtr = draftStrategy.value === 'atr'
  const raw = isAtr ? getAtrPresetPct(draftAtrPreset.value) : Number(draftPct.value)
  if (!Number.isFinite(raw) || raw < MIN_TRAIL_PCT || raw > MAX_TRAIL_PCT) {
    return {
      error: `От ${MIN_TRAIL_PCT}% до ${MAX_TRAIL_PCT}%`,
      preview: '',
    }
  }

  const pct = Math.round(raw * 100) / 100
  const minOrderAmt = props.instrumentRules?.minOrderAmt ?? 0
  const maxOrderAmt = props.instrumentRules?.maxOrderAmt ?? 0
  const qtyStep = props.instrumentRules?.qtyStep
  let unrecoverableError = ''
  let recoverableError = ''
  let highestMinSafe = 0
  const stops: number[] = []
  let anyArmed = false

  for (const item of props.rules) {
    const pseudoRule: ServerAutoTriggerRule = {
      id: item.id ?? 'preview',
      pair: '',
      symbol: '',
      side: item.mode === 'trailing_buy' ? 'buy' : 'sell',
      blockId: item.blockId ?? '',
      sourceOrderIds: [],
      mode: item.mode,
      entryPrice: item.targetPrice,
      qty: item.qty,
      quoteAmount: item.quoteAmount,
      profitPct: 0,
      targetPrice: item.targetPrice,
      trailPct: item.trailPct ?? 1.5,
      trailStrategy: item.trailStrategy,
      atrPreset: item.atrPreset,
      atrPct: item.atrPct,
      antiKnifeActive: item.antiKnifeActive,
      armed: Boolean(item.armed),
      highWater: item.highWater ?? 0,
      lowWater: item.lowWater ?? 0,
      trailStopPrice: item.trailStopPrice ?? 0,
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    }

    const res = computeUpdatedTrailPctRule(pseudoRule, pct, {
      livePrice: props.currentPrice,
      trailStrategy: draftStrategy.value,
      atrPreset: isAtr ? draftAtrPreset.value : undefined,
      atrValue: isAtr ? props.volatility?.atr : undefined,
      atrPct: isAtr ? effectiveAtrPct.value : undefined,
      antiKnifeActive: isAtr && isBuyMode.value ? effectiveAntiKnife.value : undefined,
    })
    if (!res.ok) {
      if (res.minSafeTrailPct) {
        if (res.minSafeTrailPct > highestMinSafe) highestMinSafe = res.minSafeTrailPct
        if (!recoverableError) recoverableError = res.error
      } else if (!unrecoverableError) {
        unrecoverableError = res.error
      }
      continue
    }

    const isQuoteBuy = item.mode === 'trailing_buy' && Number.isFinite(item.quoteAmount) && (item.quoteAmount ?? 0) > 0
    if (!isQuoteBuy && item.qty > 0 && (minOrderAmt > 0 || maxOrderAmt > 0)) {
      const floorPrice = res.rule.armed
        ? res.newTrailStopPrice
        : (item.mode === 'trailing_buy'
            ? item.targetPrice * (1 + res.rule.trailPct / 100)
            : item.targetPrice * (1 - res.rule.trailPct / 100))
      const steppedQty = floorQtyToStep(item.qty, qtyStep)
      const notional = floorPrice > 0 ? steppedQty * floorPrice : 0
      if (minOrderAmt > 0 && floorPrice > 0 && notional < minOrderAmt) {
        if (!unrecoverableError) {
          unrecoverableError = `Ниже минимума биржи $${trimFixed(minOrderAmt, 2)}`
        }
        continue
      }
      if (maxOrderAmt > 0 && notional > maxOrderAmt) {
        if (!unrecoverableError) {
          unrecoverableError = `Выше максимума биржи $${trimFixed(maxOrderAmt, 2)}`
        }
        continue
      }
    }

    if (res.rule.armed) {
      anyArmed = true
      if (res.newTrailStopPrice > 0) stops.push(res.newTrailStopPrice)
    } else if (item.targetPrice > 0) {
      const projected = item.mode === 'trailing_buy'
        ? item.targetPrice * (1 + res.rule.trailPct / 100)
        : item.targetPrice * (1 - res.rule.trailPct / 100)
      stops.push(projected)
    }
  }

  if (unrecoverableError) {
    return { error: unrecoverableError, preview: '' }
  }

  if (recoverableError) {
    if (highestMinSafe > 0 && props.rules.length > 1) {
      return {
        error: isBuyMode.value
          ? `Часть стопов пересечёт цену — укажи от +${highestMinSafe}%`
          : `Часть стопов пересечёт цену — укажи от −${highestMinSafe}%`,
        preview: '',
      }
    }
    return { error: recoverableError, preview: '' }
  }

  if (stops.length === 0) return { error: '', preview: '' }
  const minStop = Math.min(...stops)
  const maxStop = Math.max(...stops)
  const sameStop = Math.abs(maxStop - minStop) / Math.max(maxStop, 1e-12) < 0.0005
  const stopText = sameStop
    ? formatPrice(minStop)
    : `${formatPrice(minStop)} – ${formatPrice(maxStop)}`

  const knifeSuffix = isAtr && effectiveAntiKnife.value ? ' · Анти-нож 10с' : ''
  if (anyArmed) {
    return { error: '', preview: `Новый стоп: ${stopText}${knifeSuffix}` }
  }
  return {
    error: '',
    preview: isBuyMode.value
      ? `Отскок после активации: ${stopText}${knifeSuffix}`
      : `Стоп после активации: ${stopText}`,
  }
})

const handleSubmit = () => {
  if (props.busy || props.rules.length === 0 || validation.value.error) return
  if (draftStrategy.value === 'atr') {
    const atrPctVal = getAtrPresetPct(draftAtrPreset.value)
    const unchanged = props.rules.every(
      r => r.trailStrategy === 'atr' && resolveAtrPreset(r.atrPreset) === draftAtrPreset.value
    )
    if (unchanged) {
      emit('cancel')
      return
    }
    emit('save', {
      trailPct: atrPctVal,
      trailStrategy: 'atr',
      atrPreset: draftAtrPreset.value,
    })
    return
  }
  const rounded = Math.round(Number(draftPct.value) * 100) / 100
  const unchanged = props.rules.every(
    r => (r.trailStrategy ?? 'fixed') === 'fixed' && Math.abs((r.trailPct ?? 1.5) - rounded) < 1e-6
  )
  if (unchanged) {
    emit('cancel')
    return
  }
  emit('save', {
    trailPct: rounded,
    trailStrategy: 'fixed',
  })
}
</script>

<style scoped>
.trail-pct-editor {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 6px;
  border-radius: 5px;
  border: 1px solid rgba(168, 85, 247, 0.42);
  background: rgba(18, 16, 28, 0.96);
}

.trail-pct-editor.is-buy {
  border-color: rgba(20, 184, 166, 0.48);
  background: rgba(11, 28, 27, 0.96);
}

.trail-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.trail-editor-title {
  font-size: 8.5px;
  font-weight: 700;
  color: var(--color-text-dim);
}

.trail-strategy-toggle {
  display: inline-flex;
  margin-left: auto;
  padding: 1px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(0, 0, 0, 0.35);
  gap: 1px;
}

.trail-strat-btn {
  padding: 1px 5px;
  border-radius: 3px;
  font-size: 8px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
}

.trail-strat-btn.is-active {
  background: rgba(168, 85, 247, 0.32);
  color: #f3e8ff;
}

.trail-pct-editor.is-buy .trail-strat-btn.is-active {
  background: rgba(20, 184, 166, 0.32);
  color: #ccfbf1;
}

.trail-atr-presets {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
}

.trail-atr-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 22px;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.04);
  color: var(--color-text-dim);
  font-size: 8.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.trail-atr-btn strong {
  color: var(--color-text-primary);
  font-weight: 700;
}

.trail-atr-btn.is-active {
  border-color: rgba(168, 85, 247, 0.65);
  background: rgba(168, 85, 247, 0.24);
  color: #e9d5ff;
}

.trail-pct-editor.is-buy .trail-atr-btn.is-active {
  border-color: rgba(20, 184, 166, 0.65);
  background: rgba(20, 184, 166, 0.24);
  color: #99f6e4;
}

.trail-editor-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.trail-editor-input-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 60px;
  flex-shrink: 0;
  padding: 2px 5px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(0, 0, 0, 0.42);
}

.trail-editor-input-wrap:focus-within {
  border-color: rgba(168, 85, 247, 0.85);
}

.trail-pct-editor.is-buy .trail-editor-input-wrap:focus-within {
  border-color: rgba(20, 184, 166, 0.9);
}

.trail-editor-input-wrap.is-invalid {
  border-color: rgba(246, 70, 93, 0.85);
}

.trail-editor-affix {
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
}

.trail-editor-input {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
  text-align: center;
}

.trail-editor-presets {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
}

.trail-preset-btn {
  height: 19px;
  padding: 0 2px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(255, 255, 255, 0.04);
  color: var(--color-text-dim);
  font-size: 8.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
}

.trail-preset-btn:hover {
  border-color: rgba(255, 255, 255, 0.26);
  color: var(--color-text-primary);
}

.trail-strat-btn:focus-visible,
.trail-atr-btn:focus-visible,
.trail-preset-btn:focus-visible,
.trail-action-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.trail-preset-btn.is-active {
  border-color: rgba(168, 85, 247, 0.65);
  background: rgba(168, 85, 247, 0.22);
  color: #e9d5ff;
}

.trail-pct-editor.is-buy .trail-preset-btn.is-active {
  border-color: rgba(20, 184, 166, 0.7);
  background: rgba(20, 184, 166, 0.24);
  color: #99f6e4;
}

.trail-editor-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.trail-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, opacity 120ms ease;
}

.trail-action-btn.is-save {
  border: 1px solid rgba(32, 178, 108, 0.55);
  background: rgba(32, 178, 108, 0.2);
  color: #6ee7b7;
}

.trail-action-btn.is-save:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.36);
  color: #ecfdf5;
}

.trail-action-btn.is-cancel {
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.05);
  color: var(--color-text-dim);
}

.trail-action-btn.is-cancel:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.14);
  color: var(--color-text-primary);
}

.trail-action-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.trail-editor-hint {
  margin: 0;
  font-size: 8.5px;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.trail-editor-hint.is-preview {
  color: #6ee7b7;
}

.trail-editor-hint.is-error {
  color: #fda4af;
}

.visually-hidden {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  white-space: nowrap;
}

input[type='number']::-webkit-outer-spin-button,
input[type='number']::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

input[type='number'] {
  -moz-appearance: textfield;
}
</style>
