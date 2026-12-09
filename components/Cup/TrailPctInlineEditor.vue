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
    <div v-if="label" class="trail-editor-title">{{ label }}</div>

    <div class="trail-editor-row">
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
import type { InstrumentRules } from '~/types'
import {
  computeUpdatedTrailPctRule,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  type ServerAutoTriggerRule,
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
  armed?: boolean
  highWater?: number
  lowWater?: number
  trailStopPrice?: number
}

const PRESETS = [1, 1.5, 2, 3] as const

const props = defineProps<{
  rules: EditableTrailRuleLike[]
  currentPrice: number
  instrumentRules?: InstrumentRules
  busy?: boolean
  label?: string
}>()

const emit = defineEmits<{
  save: [trailPct: number]
  cancel: []
}>()

const inputId = useId()
const hintId = useId()
const formRef = ref<HTMLFormElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const draftPct = ref<number>(props.rules[0]?.trailPct ?? 1.5)
const hasUserEdited = ref(false)

const isBuyMode = computed(() => props.rules[0]?.mode === 'trailing_buy')
const formatPrice = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)

const selectPreset = (preset: number) => {
  hasUserEdited.value = true
  draftPct.value = preset
}

watch(
  () => props.rules[0]?.trailPct,
  (nextPct) => {
    // Only sync remote value if user hasn't started editing, so group churn or live polls never clobber typing
    if (!hasUserEdited.value && typeof nextPct === 'number' && Number.isFinite(nextPct) && nextPct > 0) {
      draftPct.value = nextPct
    }
  }
)

onMounted(() => {
  void nextTick(() => {
    formRef.value?.scrollIntoView({ block: 'nearest' })
    inputRef.value?.focus()
    inputRef.value?.select()
  })
})

const validation = computed(() => {
  const raw = Number(draftPct.value)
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
      armed: Boolean(item.armed),
      highWater: item.highWater ?? 0,
      lowWater: item.lowWater ?? 0,
      trailStopPrice: item.trailStopPrice ?? 0,
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
    }

    const res = computeUpdatedTrailPctRule(pseudoRule, pct, { livePrice: props.currentPrice })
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
            ? item.targetPrice * (1 + pct / 100)
            : item.targetPrice * (1 - pct / 100))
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
        ? item.targetPrice * (1 + pct / 100)
        : item.targetPrice * (1 - pct / 100)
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

  if (anyArmed) {
    return { error: '', preview: `Новый стоп: ${stopText}` }
  }
  return {
    error: '',
    preview: isBuyMode.value
      ? `Отскок после активации: ${stopText}`
      : `Стоп после активации: ${stopText}`,
  }
})

const handleSubmit = () => {
  if (props.busy || props.rules.length === 0 || validation.value.error) return
  const rounded = Math.round(Number(draftPct.value) * 100) / 100
  const unchanged = props.rules.every(r => Math.abs((r.trailPct ?? 1.5) - rounded) < 1e-6)
  if (unchanged) {
    emit('cancel')
    return
  }
  emit('save', rounded)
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

.trail-editor-title {
  font-size: 8.5px;
  font-weight: 700;
  color: var(--color-text-dim);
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
