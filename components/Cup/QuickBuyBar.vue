<template>
  <div class="quick-buy-bar" @pointerdown.stop @wheel.passive.stop>
    <div class="quick-buy-header">
      <div class="quick-buy-title">
        <div class="buy-mode-toggle">
          <button
            type="button"
            class="buy-mode-btn"
            :class="{ 'is-active': orderMode === 'single' }"
            @click="orderMode = 'single'">
            1 ордер
          </button>
          <button
            type="button"
            class="buy-mode-btn"
            :class="{ 'is-active': orderMode === 'grid' }"
            @click="orderMode = 'grid'">
            Сетка
          </button>
          <button
            type="button"
            class="buy-mode-btn"
            :class="{ 'is-active is-trail': orderMode === 'trailing_buy' }"
            title="Серверная трейл-покупка 24/7: ловит дно и покупает на отскоке вверх"
            @click="orderMode = 'trailing_buy'">
            Трейл
          </button>
        </div>
      </div>

      <div class="quick-buy-balance">
        <span title="Свободный баланс USDT (без учёта средств в открытых ордерах)">Доступно: <strong>${{ trimFixed(usdtBalance ?? 0, 2) }}</strong></span>
        <button type="button" class="quick-buy-close" title="Закрыть" @click="emit('close')">
          <LucideX class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>

    <!-- Single Order Mode -->
    <template v-if="orderMode === 'single'">
      <div class="quick-buy-fields">
        <label class="quick-field">
          <span>Цена ({{ quoteCoin }})</span>
          <input
            v-model="priceText"
            type="number"
            step="any"
            min="0"
            placeholder="Цена">
        </label>

        <label class="quick-field">
          <span class="field-mode-row">
            <span>Сумма ({{ inputMode === 'usdt' ? quoteCoin : baseCoin }})</span>
            <button type="button" class="field-mode-switch" @click="toggleInputMode">
              ⇄ {{ inputMode === 'usdt' ? baseCoin : quoteCoin }}
            </button>
          </span>
          <input
            v-model="amountText"
            type="number"
            step="any"
            min="0"
            :placeholder="inputMode === 'usdt' ? 'USDT' : baseCoin">
        </label>
      </div>
    </template>

    <!-- Grid Buy Mode (Ladder of N Limit Buy Orders) -->
    <template v-else-if="orderMode === 'grid'">
      <div class="quick-buy-grid-fields">
        <label class="quick-field">
          <span>Старт ({{ quoteCoin }})</span>
          <input v-model="priceText" type="number" step="any" min="0">
        </label>
        <label class="quick-field">
          <span>Шаг (−%)</span>
          <input v-model.number="gridStepPct" type="number" step="0.5" min="0.2" max="20">
        </label>
        <label class="quick-field">
          <span>Уровней</span>
          <input v-model.number="gridLevelsCount" type="number" step="1" min="2" max="6">
        </label>
        <label class="quick-field">
          <span>Всего USDT</span>
          <input v-model="amountText" type="number" step="any" min="0">
        </label>
      </div>
    </template>

    <!-- Trailing Buy Mode (24/7 Server Dip-Catcher) -->
    <template v-else>
      <div class="quick-trail-strategy-row">
        <span class="quick-trail-strat-label">
          <span>{{ trailStrategy === 'atr' && volatility?.atrPct ? `ATR 15m: ${trimFixed(volatility.atrPct, 2)}%` : 'Отскок от дна' }}</span>
          <span
            v-if="trailStrategy === 'atr' && volatility?.fallingKnife"
            class="quick-knife-badge"
            :title="`Обнаружен резкий слив (${trimFixed(volatility.knifeDropAtr ?? 0, 1)}×ATR) — буфер ×1.15 и подтверждение отскока 10с против ложного дна`">
            Анти-нож 10с
          </span>
        </span>
        <div class="buy-mode-toggle" role="group" aria-label="Стратегия трейл-покупки">
          <button
            type="button"
            class="buy-mode-btn"
            :class="{ 'is-active is-trail': trailStrategy === 'atr' }"
            title="Адаптивный ATR(14) 15m + сужение на проливе + анти-шпилька 4с / анти-нож 10с"
            @click="trailStrategy = 'atr'">
            Авто ATR
          </button>
          <button
            type="button"
            class="buy-mode-btn"
            :class="{ 'is-active is-trail': trailStrategy === 'fixed' }"
            title="Фиксированный процент отскока"
            @click="trailStrategy = 'fixed'">
            Фикс %
          </button>
        </div>
      </div>

      <div :class="trailStrategy === 'atr' ? 'quick-buy-fields' : 'quick-buy-trail-fields'">
        <label class="quick-field">
          <span class="field-mode-row">
            <span>Активация</span>
            <button
              v-if="currentPrice > 0"
              type="button"
              class="field-mode-switch"
              title="Поставить текущую цену (ловить дно сразу)"
              @click="snapActivationToMarket">
              Сейчас
            </button>
          </span>
          <input v-model="priceText" type="number" step="any" min="0" placeholder="Цена">
        </label>

        <label v-if="trailStrategy === 'fixed'" class="quick-field">
          <span>Отскок +%</span>
          <input v-model.number="trailBouncePct" type="number" step="0.5" min="0.2" max="30">
        </label>

        <label class="quick-field">
          <span class="field-mode-row">
            <span>{{ inputMode === 'usdt' ? quoteCoin : baseCoin }}</span>
            <button type="button" class="field-mode-switch" @click="toggleInputMode">
              ⇄ {{ inputMode === 'usdt' ? baseCoin : quoteCoin }}
            </button>
          </span>
          <input
            v-model="amountText"
            type="number"
            step="any"
            min="0"
            :placeholder="inputMode === 'usdt' ? quoteCoin : baseCoin">
        </label>
      </div>

      <div v-if="trailStrategy === 'atr'" class="quick-atr-presets">
        <button
          v-for="preset in ATR_PRESET_LIST"
          :key="preset.id"
          type="button"
          class="quick-atr-btn"
          :class="{ 'is-trail-active': atrPreset === preset.id }"
          @click="atrPreset = preset.id">
          <span>{{ preset.label }}</span>
          <strong>+{{ trimFixed(getAtrPresetPct(preset.id), 1) }}%</strong>
        </button>
      </div>

      <div v-else class="quick-trail-presets">
        <button
          v-for="preset in [0.5, 1, 1.5, 2, 3]"
          :key="preset"
          type="button"
          class="preset-chip"
          :class="{ 'is-trail-active': Number(trailBouncePct) === preset }"
          @click="trailBouncePct = preset">
          +{{ preset }}%
        </button>
      </div>

      <div class="quick-autocover-box">
        <label class="quick-autocover-toggle">
          <input v-model="autoCoverEnabled" type="checkbox" class="quick-autocover-checkbox">
          <span class="quick-autocover-title">Авто-тейк 60/40</span>
          <span class="quick-autocover-desc">после покупки 24/7</span>
        </label>
        <div v-if="autoCoverEnabled" class="quick-buy-fields">
          <label class="quick-autocover-field">
            <span>60% Лим +%</span>
            <input v-model.number="autoCoverLimitPct" type="number" step="0.5" min="0.5" max="500">
          </label>
          <label class="quick-autocover-field">
            <span>40% TRL +%</span>
            <input v-model.number="autoCoverTrlPct" type="number" step="0.5" min="0.5" max="500">
          </label>
        </div>
      </div>

      <p v-if="trailingBuyHint" class="quick-trail-hint">{{ trailingBuyHint }}</p>
    </template>

    <div class="quick-buy-presets">
      <button
        v-for="pct in [10, 25, 50, 100]"
        :key="pct"
        type="button"
        class="preset-chip"
        @click="applyBalancePercent(pct)">
        {{ pct }}%
      </button>
    </div>

    <p v-if="validationWarning" class="quick-buy-warn">{{ validationWarning }}</p>

    <div v-if="simulatedBe" class="quick-buy-be-sim">
      <span class="be-sim-label">Новый BE:</span>
      <span v-if="currentBreakEvenPrice && currentBreakEvenPrice > 0" class="be-sim-old">
        {{ formatPrice(currentBreakEvenPrice) }} →
      </span>
      <strong class="be-sim-new">{{ formatPrice(simulatedBe.nextBePrice) }}</strong>
      <span
        v-if="currentBreakEvenPrice && currentBreakEvenPrice > 0 && Math.abs(simulatedBe.deltaPct) >= 0.05"
        class="be-sim-delta"
        :class="simulatedBe.deltaPct <= 0 ? 'text-brand-green' : 'text-brand-red'">
        ({{ formatSignedPercent(simulatedBe.deltaPct, 1) }})
      </span>
    </div>

    <div class="quick-buy-footer">
      <div class="quick-buy-summary">
        <template v-if="orderMode === 'single'">
          <span>≈ <strong>{{ formatQty(computedQty) }} {{ baseCoin }}</strong></span>
          <span class="sep">·</span>
          <span>${{ trimFixed(computedTotalUsdt, 2) }}</span>
        </template>
        <template v-else-if="orderMode === 'grid'">
          <span><strong>{{ gridLevels.length }}</strong> ордера по ~${{ trimFixed(gridPerOrderUsdt, 1) }}</span>
          <span class="sep">·</span>
          <span>{{ gridRangeLabel }}</span>
        </template>
        <template v-else>
          <span v-if="inputMode === 'coin'"><strong>{{ formatQty(computedQty) }} {{ baseCoin }}</strong></span>
          <span v-else>≈ <strong>{{ formatQty(computedQty) }} {{ baseCoin }}</strong></span>
          <span class="sep">·</span>
          <span>
            {{
              inputMode === 'coin'
                ? `≈ $${trimFixed(computedTotalUsdt, 2)}`
                : `${trailStrategy === 'atr' ? 'ATR' : '24/7'} +${trimFixed(effectiveTrailBouncePct, 1)}%`
            }}
          </span>
        </template>
      </div>

      <button
        type="button"
        class="quick-buy-submit"
        :class="{ 'is-trail-submit': orderMode === 'trailing_buy' }"
        :disabled="busy || !canSubmit"
        @click="submitBuy">
        <LucideLoader2 v-if="busy" class="w-3.5 h-3.5 animate-spin" />
        <span v-else>{{ orderMode === 'grid' ? `Сетка (${gridLevels.length})` : orderMode === 'trailing_buy' ? 'Трейл Buy' : 'Поставить Buy' }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import type { InstrumentRules, SpotVolatilitySnapshot } from '~/types'
import {
  ATR_PRESET_LIST,
  DEFAULT_AUTO_COVER_CONFIG,
  getAtrPresetPreviewPct,
  normalizeAutoCoverConfig,
  type AtrTrailPreset,
  type AutoCoverConfig,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import {
  floorQtyToStep,
  formatAdaptivePrice,
  formatAdaptiveQty,
  formatSignedPercent,
  getStepDecimals,
  trimFixed,
} from '~/utils/numberFormat'
import { buildGridBuyOrders, computeSimulatedBreakEven, type GridBuyLevel } from '~/utils/priceLadderModel'

const props = defineProps<{
  initialPrice: number
  currentPrice: number
  currentOpenQty?: number
  currentBreakEvenPrice?: number
  usdtBalance: number | null
  baseCoin: string
  quoteCoin: string
  instrumentRules?: InstrumentRules
  volatility?: SpotVolatilitySnapshot | null
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  submit: [payload: { price: number; qty: number }]
  'submit-grid': [levels: GridBuyLevel[]]
  'submit-trailing-buy': [payload: {
    activationPrice: number
    trailPct: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    quoteAmount?: number
    qty?: number
    autoCover?: AutoCoverConfig
  }]
  'preview-levels': [levels: GridBuyLevel[]]
  'preview-be': [nextBePrice: number]
}>()

const orderMode = ref<'single' | 'grid' | 'trailing_buy'>('single')
const inputMode = ref<'usdt' | 'coin'>('usdt')
const priceText = ref('')
const amountText = ref('25')
const gridStepPct = ref(2)
const gridLevelsCount = ref(3)
const trailBouncePct = ref(1.5)
const trailStrategy = ref<TrailStrategy>('atr')
const atrPreset = ref<AtrTrailPreset>('balanced')
const autoCoverEnabled = ref(true)
const autoCoverLimitPct = ref(DEFAULT_AUTO_COVER_CONFIG.limitPct)
const autoCoverTrlPct = ref(DEFAULT_AUTO_COVER_CONFIG.trlPct)
const normalizedAutoCover = computed(() => {
  if (orderMode.value !== 'trailing_buy' || !autoCoverEnabled.value) return undefined
  return normalizeAutoCoverConfig({
    limitPct: autoCoverLimitPct.value,
    limitSharePct: DEFAULT_AUTO_COVER_CONFIG.limitSharePct,
    trlPct: autoCoverTrlPct.value,
    atrPreset: 'balanced',
  })
})

const getAtrPresetPct = (preset: AtrTrailPreset) => {
  return getAtrPresetPreviewPct(preset, props.volatility?.atrPct, Boolean(props.volatility?.fallingKnife))
}

const effectiveTrailBouncePct = computed(() => {
  return trailStrategy.value === 'atr'
    ? getAtrPresetPct(atrPreset.value)
    : Number(trailBouncePct.value)
})

const qtyDecimals = computed(() => getStepDecimals(props.instrumentRules?.qtyStep, 4))

const formatPrice = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, props.instrumentRules?.qtyStep)

const syncInitialPrice = (price: number) => {
  const effective = price > 0 ? price : props.currentPrice
  if (effective > 0) {
    priceText.value = formatAdaptivePrice(effective, props.instrumentRules?.tickSize)
  }
}

watch(() => props.initialPrice, syncInitialPrice, { immediate: true })

const computedPrice = computed(() => {
  const parsed = Number(priceText.value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
})

watch(orderMode, (next, prev) => {
  // Grid mode always takes total USDT; convert coin qty to USDT when switching into Grid
  if (prev !== 'grid' && next === 'grid' && inputMode.value === 'coin') {
    const coinQty = Number(amountText.value)
    const refPrice = prev === 'trailing_buy' && trailingEstimatedBuyPrice.value > 0
      ? trailingEstimatedBuyPrice.value
      : computedPrice.value
    const usdt = Number.isFinite(coinQty) && coinQty > 0 && refPrice > 0
      ? coinQty * refPrice
      : 0
    inputMode.value = 'usdt'
    amountText.value = usdt > 0 ? trimFixed(usdt, 2) : ''
  }
})

const trailingEstimatedBuyPrice = computed(() => {
  if (computedPrice.value <= 0) return 0
  const anchor = props.currentPrice > 0
    ? Math.min(computedPrice.value, props.currentPrice)
    : computedPrice.value
  const bounce = effectiveTrailBouncePct.value
  const validBounce = Number.isFinite(bounce) && bounce > 0 ? bounce : 0
  return anchor * (1 + validBounce / 100)
})

const effectiveUnitPrice = computed(() => {
  return orderMode.value === 'trailing_buy' ? trailingEstimatedBuyPrice.value : computedPrice.value
})

const computedUsdtBudget = computed(() => {
  const amount = Number(amountText.value)
  if (!Number.isFinite(amount) || amount <= 0) return 0
  if (orderMode.value === 'grid' || inputMode.value === 'usdt') return amount
  return amount * effectiveUnitPrice.value
})

const computedQty = computed(() => {
  const amount = Number(amountText.value)
  if (!Number.isFinite(amount) || amount <= 0 || effectiveUnitPrice.value <= 0) return 0
  if (inputMode.value === 'coin' && orderMode.value !== 'grid') return amount
  return amount / effectiveUnitPrice.value
})

const computedTotalUsdt = computed(() => {
  return orderMode.value === 'grid' ? computedUsdtBudget.value : effectiveUnitPrice.value * computedQty.value
})

const trailingBuyHint = computed(() => {
  if (orderMode.value !== 'trailing_buy' || computedPrice.value <= 0) return ''
  const bounce = effectiveTrailBouncePct.value
  if (!Number.isFinite(bounce) || bounce <= 0) return ''
  const knifePart = trailStrategy.value === 'atr' && props.volatility?.fallingKnife ? ' · анти-нож 10с' : ' · анти-шпилька 4с'
  const atrNote = trailStrategy.value === 'atr'
    ? ` · сужение на проливе${knifePart}`
    : ''
  if (props.currentPrice > 0 && computedPrice.value >= props.currentPrice) {
    return `Активируется сразу · купит на отскоке +${trimFixed(bounce, 1)}% от дна${atrNote}`
  }
  return `Ждёт ≤ ${formatPrice(computedPrice.value)}, купит на отскоке +${trimFixed(bounce, 1)}% от дна${atrNote}`
})

const snapActivationToMarket = () => {
  if (props.currentPrice > 0) {
    priceText.value = formatAdaptivePrice(props.currentPrice, props.instrumentRules?.tickSize)
  }
}

const gridLevels = computed<GridBuyLevel[]>(() => {
  if (orderMode.value !== 'grid') return []
  return buildGridBuyOrders({
    startPrice: computedPrice.value,
    stepPct: Number(gridStepPct.value) || 2,
    levels: Number(gridLevelsCount.value) || 3,
    totalUsdt: computedUsdtBudget.value,
  })
})

const gridPerOrderUsdt = computed(() => {
  return gridLevels.value.length > 0 ? computedUsdtBudget.value / gridLevels.value.length : 0
})

const gridRangeLabel = computed(() => {
  if (gridLevels.value.length < 2) return ''
  const first = gridLevels.value[0]!
  const last = gridLevels.value[gridLevels.value.length - 1]!
  return `${formatPrice(first.price)}→${formatPrice(last.price)}`
})

const blockingValidationWarning = computed(() => {
  if (orderMode.value === 'trailing_buy' && trailStrategy.value === 'fixed') {
    const bounce = Number(trailBouncePct.value)
    if (!Number.isFinite(bounce) || bounce < 0.2 || bounce > 30) {
      return 'Отскок должен быть от 0.2% до 30%'
    }
  }
  if (orderMode.value === 'trailing_buy' && autoCoverEnabled.value && !normalizedAutoCover.value) {
    return 'Авто-тейк: профит должен быть от 0.5% до 500%'
  }
  const qtyStep = props.instrumentRules?.qtyStep
  const minQty = props.instrumentRules?.minOrderQty ?? 0
  const minAmt = props.instrumentRules?.minOrderAmt ?? 0

  if (orderMode.value === 'grid') {
    if (gridLevels.value.length === 0) return ''
    for (const level of gridLevels.value) {
      const stepped = floorQtyToStep(level.qty, qtyStep)
      if (stepped <= 0) {
        return `Объём уровня ниже шага биржи (${qtyStep} ${props.baseCoin})`
      }
      if (minQty > 0 && stepped < minQty) {
        return `Объём уровня ниже мин. ${formatQty(minQty)} ${props.baseCoin}`
      }
      if (minAmt > 0 && stepped * level.price < minAmt) {
        return `Каждый ордер сетки ($${trimFixed(stepped * level.price, 2)}) ниже мин. $${trimFixed(minAmt, 2)}`
      }
    }
    return ''
  }

  const isQuoteTrailingBuy = orderMode.value === 'trailing_buy' && inputMode.value === 'usdt'
  const effectiveQty = isQuoteTrailingBuy ? computedQty.value : floorQtyToStep(computedQty.value, qtyStep)
  if (!isQuoteTrailingBuy && computedQty.value > 0 && effectiveQty <= 0) {
    return `Ниже шага биржи: шаг ${qtyStep} ${props.baseCoin}`
  }
  if (minQty > 0 && !isQuoteTrailingBuy && effectiveQty > 0 && effectiveQty < minQty) {
    return `Мин. объём биржи: ${formatQty(minQty)} ${props.baseCoin}`
  }
  if (minAmt > 0) {
    const effectiveMinNotional = isQuoteTrailingBuy
      ? computedUsdtBudget.value
      : orderMode.value === 'trailing_buy'
        ? Math.min(effectiveQty * effectiveUnitPrice.value, effectiveQty * computedPrice.value)
        : effectiveQty * computedPrice.value
    if (computedQty.value > 0 && effectiveMinNotional > 0 && effectiveMinNotional < minAmt) {
      return `Мин. ордер биржи: $${trimFixed(minAmt, 2)}`
    }
  }
  return ''
})

const validationWarning = computed(() => {
  if (blockingValidationWarning.value) return blockingValidationWarning.value
  if (props.usdtBalance !== null && computedTotalUsdt.value > props.usdtBalance + 0.01) {
    return `Недостаточно свободного USDT (доступно $${trimFixed(props.usdtBalance, 2)})`
  }
  return ''
})

const canSubmit = computed(() => {
  if (blockingValidationWarning.value) return false
  if (orderMode.value === 'grid') return gridLevels.value.length >= 2
  if (orderMode.value === 'trailing_buy') {
    const bounce = effectiveTrailBouncePct.value
    return computedPrice.value > 0 && computedUsdtBudget.value > 0 && Number.isFinite(bounce) && bounce >= 0.2 && bounce <= 30
  }
  return computedPrice.value > 0 && computedQty.value > 0
})

const plannedBuys = computed(() => {
  if (orderMode.value === 'grid') {
    return gridLevels.value.map(l => ({ price: l.price, qty: l.qty }))
  }
  if (orderMode.value === 'trailing_buy') {
    if (trailingEstimatedBuyPrice.value > 0 && computedQty.value > 0) {
      return [{ price: trailingEstimatedBuyPrice.value, qty: computedQty.value }]
    }
    return []
  }
  if (computedPrice.value > 0 && computedQty.value > 0) {
    return [{ price: computedPrice.value, qty: computedQty.value }]
  }
  return []
})

const simulatedBe = computed(() => {
  return computeSimulatedBreakEven({
    currentOpenQty: props.currentOpenQty ?? 0,
    currentBreakEvenPrice: props.currentBreakEvenPrice ?? 0,
    plannedBuys: plannedBuys.value,
  })
})

watch(
  gridLevels,
  (levels) => {
    emit('preview-levels', levels)
  },
  { immediate: true }
)

watch(
  simulatedBe,
  (sim) => {
    emit('preview-be', sim?.nextBePrice ?? 0)
  },
  { immediate: true }
)

onUnmounted(() => {
  emit('preview-levels', [])
  emit('preview-be', 0)
})

const toggleInputMode = () => {
  if (inputMode.value === 'usdt') {
    const qty = computedQty.value
    inputMode.value = 'coin'
    amountText.value = qty > 0 ? trimFixed(qty, Math.max(qtyDecimals.value, 4)) : ''
  } else {
    const usdt = computedTotalUsdt.value
    inputMode.value = 'usdt'
    amountText.value = usdt > 0 ? trimFixed(usdt, 2) : ''
  }
}

const floorToDecimals = (value: number, decimals: number) => {
  const factor = 10 ** Math.max(0, Math.min(8, Math.floor(decimals)))
  return Math.floor(value * factor + 1e-9) / factor
}

const applyBalancePercent = (pct: number) => {
  const usdt = Math.max(0, (props.usdtBalance ?? 0) * (pct / 100))
  if (orderMode.value === 'grid' || inputMode.value === 'usdt') {
    amountText.value = trimFixed(floorToDecimals(usdt, 2), 2)
  } else if (effectiveUnitPrice.value > 0) {
    const rawQty = usdt / effectiveUnitPrice.value
    const stepped = floorQtyToStep(rawQty, props.instrumentRules?.qtyStep)
    const decimals = Math.max(qtyDecimals.value, 4)
    amountText.value = trimFixed(stepped > 0 ? stepped : floorToDecimals(rawQty, decimals), decimals)
  }
}

const submitBuy = () => {
  if (!canSubmit.value) return
  const qtyStep = props.instrumentRules?.qtyStep
  if (orderMode.value === 'grid') {
    emit('submit-grid', gridLevels.value.map(level => ({
      ...level,
      qty: floorQtyToStep(level.qty, qtyStep) || level.qty,
    })))
    return
  }
  if (orderMode.value === 'trailing_buy') {
    const trailPct = Math.max(0.2, Math.min(30, effectiveTrailBouncePct.value || 1.5))
    const strategyFields = {
      trailStrategy: trailStrategy.value,
      atrPreset: trailStrategy.value === 'atr' ? atrPreset.value : undefined,
      autoCover: normalizedAutoCover.value,
    }
    if (inputMode.value === 'coin') {
      emit('submit-trailing-buy', {
        activationPrice: computedPrice.value,
        trailPct,
        ...strategyFields,
        qty: floorQtyToStep(computedQty.value, qtyStep) || computedQty.value,
      })
    } else {
      emit('submit-trailing-buy', {
        activationPrice: computedPrice.value,
        trailPct,
        ...strategyFields,
        quoteAmount: computedUsdtBudget.value,
      })
    }
    return
  }
  emit('submit', {
    price: computedPrice.value,
    qty: floorQtyToStep(computedQty.value, qtyStep) || computedQty.value,
  })
}
</script>

<style scoped>
.quick-buy-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 8px;
  border: 1px solid rgba(32, 178, 108, 0.38);
  background: rgba(19, 23, 27, 0.96);
  backdrop-filter: blur(8px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
}

.quick-buy-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.quick-buy-title {
  display: flex;
  align-items: center;
  gap: 5px;
}

.buy-mode-toggle {
  display: flex;
  padding: 2px;
  border-radius: 5px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-base);
  gap: 2px;
}

.buy-mode-btn {
  padding: 2px 7px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
}

.buy-mode-btn.is-active {
  background: rgba(32, 178, 108, 0.22);
  color: var(--color-brand-green);
}

.quick-buy-balance {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: var(--color-text-dim);
  font-variant-numeric: tabular-nums;
}

.quick-buy-balance strong {
  color: var(--color-text-primary);
}

.quick-buy-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  color: var(--color-text-dim);
  cursor: pointer;
}

.quick-buy-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--color-text-primary);
}

.quick-buy-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.quick-buy-grid-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px 6px;
}

.quick-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.field-mode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.field-mode-switch {
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.06);
  color: var(--color-text-primary);
  font-size: 8px;
  font-weight: 700;
  cursor: pointer;
}

.quick-field input {
  height: 26px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--color-border-hover);
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  outline: none;
  min-width: 0;
}

.quick-field input:focus {
  border-color: var(--color-brand-green);
}

.quick-buy-presets {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.preset-chip {
  height: 20px;
  border-radius: 4px;
  border: 1px solid var(--color-border-subtle);
  background: rgba(255, 255, 255, 0.03);
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
}

.preset-chip:hover {
  border-color: rgba(32, 178, 108, 0.5);
  color: var(--color-brand-green);
}

.quick-buy-warn {
  margin: 0;
  font-size: 9px;
  font-weight: 600;
  color: #fbbf24;
}

.quick-buy-be-sim {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid rgba(34, 211, 238, 0.3);
  background: rgba(8, 145, 178, 0.14);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}

.be-sim-label {
  color: #67e8f9;
  font-weight: 700;
}

.be-sim-old {
  color: var(--color-text-dim);
}

.be-sim-new {
  color: #ecfeff;
  font-weight: 800;
}

.be-sim-delta {
  font-weight: 700;
}

.quick-buy-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.quick-buy-summary {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  color: var(--color-text-dim);
  font-variant-numeric: tabular-nums;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quick-buy-summary strong {
  color: var(--color-text-primary);
}

.sep {
  opacity: 0.4;
}

.quick-buy-submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 12px;
  border-radius: 6px;
  background: var(--color-brand-green);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  flex-shrink: 0;
}

.quick-buy-submit.is-trail-submit {
  background: #0d9488;
}

.quick-buy-submit:hover:not(:disabled) {
  filter: brightness(1.08);
}

.buy-mode-btn.is-active.is-trail {
  background: rgba(20, 184, 166, 0.24);
  color: #5eead4;
}

.quick-buy-trail-fields {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.72fr) minmax(0, 1.15fr);
  align-items: end;
  gap: 5px;
}

.quick-buy-trail-fields .quick-field > span {
  white-space: nowrap;
}

.quick-trail-strategy-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.quick-trail-strat-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #5eead4;
}

.quick-knife-badge {
  padding: 1px 4px;
  border-radius: 3px;
  border: 1px solid rgba(245, 158, 11, 0.55);
  background: rgba(245, 158, 11, 0.18);
  color: #fde68a;
  font-size: 8px;
  font-weight: 800;
  white-space: nowrap;
}

.quick-atr-presets {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.quick-atr-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 3px 4px;
  border-radius: 5px;
  border: 1px solid var(--color-border-subtle);
  background: rgba(255, 255, 255, 0.03);
  color: var(--color-text-dim);
  font-size: 8.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
  cursor: pointer;
}

.quick-atr-btn strong {
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.quick-atr-btn:hover {
  border-color: rgba(20, 184, 166, 0.5);
  color: var(--color-text-primary);
}

.quick-atr-btn:focus-visible,
.buy-mode-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.quick-atr-btn.is-trail-active {
  border-color: rgba(20, 184, 166, 0.65);
  background: rgba(20, 184, 166, 0.18);
  color: #99f6e4;
}

.quick-atr-btn.is-trail-active strong {
  color: #ccfbf1;
}

.quick-trail-presets {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}

.preset-chip.is-trail-active {
  border-color: rgba(20, 184, 166, 0.65);
  background: rgba(20, 184, 166, 0.16);
  color: #5eead4;
}

.quick-autocover-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 5px 7px;
  border-radius: 5px;
  border: 1px solid rgba(20, 184, 166, 0.28);
  background: rgba(20, 184, 166, 0.08);
}

.quick-autocover-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  min-block-size: 22px;
  cursor: pointer;
  user-select: none;
}

.quick-autocover-checkbox {
  accent-color: #14b8a6;
  inline-size: 13px;
  block-size: 13px;
  margin: 0;
  cursor: pointer;
  flex-shrink: 0;
}

.quick-autocover-checkbox:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 2px;
}

.quick-autocover-title {
  font-size: 9.5px;
  font-weight: 700;
  color: #99f6e4;
}

.quick-autocover-desc {
  margin-left: auto;
  font-size: 8.5px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.quick-autocover-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.quick-autocover-field input {
  width: 54px;
  height: 22px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--color-border-hover);
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.quick-autocover-field input:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
  border-color: #14b8a6;
}

.quick-trail-hint {
  margin: 0;
  font-size: 9px;
  font-weight: 600;
  color: #5eead4;
}

.quick-buy-submit:disabled {
  opacity: 0.45;
  cursor: not-allowed;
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
