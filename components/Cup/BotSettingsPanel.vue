<template>
  <div class="bot-settings-panel">
    <div v-if="loading && !state" class="bot-loading">
      <LucideLoader2 class="w-4 h-4 animate-spin text-brand-blue" aria-hidden="true" />
      <span>Загрузка настроек бота...</span>
    </div>

    <template v-else-if="draft">
      <!-- Hero Card: Night Mode Switch + Live Countdown + Duration -->
      <section class="settings-card night-hero-card" :class="{ 'is-active': isNightEnabled }" aria-label="Ночной режим">
        <div class="night-hero-top">
          <div class="night-hero-title">
            <span class="night-icon-badge" :class="{ 'is-active': isNightEnabled }" aria-hidden="true">
              <LucideMoon class="w-3.5 h-3.5" />
            </span>
            <div class="night-title-copy">
              <strong>Ночной режим (24/7)</strong>
              <span class="night-status-text" :class="{ 'is-active': isNightEnabled }" role="status" aria-live="polite">
                {{ nightStatusText }}
              </span>
            </div>
          </div>

          <label class="switch-control" :title="isNightEnabled ? 'Выключить ночной режим' : 'Включить ночной режим'">
            <input
              :id="`${uid}-night-toggle`"
              type="checkbox"
              switch
              role="switch"
              name="nightModeEnabled"
              class="switch-input"
              :checked="isNightEnabled"
              :disabled="busy || (!configured && !isNightEnabled)"
              :aria-checked="isNightEnabled"
              aria-label="Включить или выключить ночной режим"
              @change="onNightSwitchChange">
          </label>
        </div>

        <p v-if="!configured" class="bot-banner is-warn" role="alert">
          API-ключи биржи не настроены в .env — ночной режим недоступен.
        </p>
        <p v-else-if="state?.lastError" class="bot-banner is-error" role="alert">
          Последняя ошибка: {{ state.lastError }}
        </p>

        <div class="night-meta-row">
          <div class="duration-chips" role="group" aria-label="Длительность ночного режима">
            <button
              v-for="hours in NIGHT_BOT_DURATION_PRESETS"
              :key="hours"
              type="button"
              class="chip-btn"
              :class="{ 'is-active': draft.durationHours === hours }"
              :disabled="busy"
              @click="draft.durationHours = hours">
              {{ hours > 0 ? `${hours}ч` : 'Без лимита' }}
            </button>
          </div>
          <span v-if="lastCycleLabel" class="last-scan-label" title="Время последнего серверного скана">
            Скан {{ lastCycleLabel }}
          </span>
        </div>
      </section>

      <!-- Main Bot Configuration Form -->
      <form ref="formRef" class="settings-form" aria-label="Конфигурация бота" @submit.prevent="submitConfig">
        <!-- Capital & Safety -->
        <section class="settings-card" :aria-labelledby="`${uid}-sec-capital`">
          <div class="fieldset-header">
            <h3 :id="`${uid}-sec-capital`" class="card-legend">Капитал и безопасность</h3>
          </div>
          <div class="fields-grid-2">
            <div class="field-box">
              <label :for="`${uid}-reserve-pct`">Резерв USDT (%)</label>
              <input
                :id="`${uid}-reserve-pct`"
                v-model.number="draft.reserveRatioPct"
                name="reserveRatioPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="0"
                max="90"
                step="1"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-min-reserve`">Мин. резерв ($)</label>
              <input
                :id="`${uid}-min-reserve`"
                v-model.number="draft.minReserveUsd"
                name="minReserveUsd"
                type="number"
                inputmode="numeric"
                enterkeyhint="done"
                min="0"
                max="1000000"
                step="10"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-interval`">Интервал скана (с)</label>
              <input
                :id="`${uid}-interval`"
                v-model.number="draft.intervalSec"
                name="intervalSec"
                type="number"
                inputmode="numeric"
                enterkeyhint="done"
                min="15"
                max="300"
                step="5"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-max-mut`">Лимит заявок / час</label>
              <input
                :id="`${uid}-max-mut`"
                v-model.number="draft.maxMutationsPerHour"
                name="maxMutationsPerHour"
                type="number"
                inputmode="numeric"
                enterkeyhint="done"
                min="4"
                max="100"
                step="1"
                required
                @wheel.prevent>
            </div>
          </div>
        </section>

        <!-- Auto-Cover Strategy -->
        <section class="settings-card" :aria-labelledby="`${uid}-sec-autocover`">
          <div class="fieldset-header">
            <h3 :id="`${uid}-sec-autocover`" class="card-legend">Авто-покрытие покупок</h3>
            <input
              :id="`${uid}-autocover`"
              v-model="draft.autoCoverEnabled"
              type="checkbox"
              switch
              role="switch"
              name="autoCoverEnabled"
              class="switch-input is-sm"
              aria-label="Включить авто-покрытие новых покупок">
          </div>

          <template v-if="draft.autoCoverEnabled">
            <div class="sub-row">
              <span class="sub-label">Доля Лим / TRL</span>
              <div class="preset-group" role="group" aria-label="Соотношение лимитки и трейлинга">
                <button
                  v-for="share in COVER_SHARE_PRESETS"
                  :key="share"
                  type="button"
                  class="chip-btn"
                  :class="{ 'is-active': draft.autoCoverLimitSharePct === share }"
                  @click="draft.autoCoverLimitSharePct = share">
                  {{ share }}/{{ 100 - share }}
                </button>
              </div>
            </div>

            <div class="sub-row">
              <span class="sub-label">ATR откат TRL</span>
              <div class="preset-group" role="group" aria-label="ATR-пресет для трейлинга">
                <button
                  v-for="preset in ATR_PRESET_LIST"
                  :key="preset.id"
                  type="button"
                  class="chip-btn"
                  :class="{ 'is-active': draft.autoCoverAtrPreset === preset.id }"
                  @click="draft.autoCoverAtrPreset = preset.id">
                  {{ preset.label }}
                </button>
              </div>
            </div>

            <p class="card-hint">
              Покрывает только пустые новые блоки (2 цикла подряд, пауза 3 мин после продаж).
            </p>
          </template>
        </section>

        <!-- Sliding TRL BUY Strategy -->
        <section class="settings-card" :aria-labelledby="`${uid}-sec-sliding`">
          <div class="fieldset-header">
            <h3 :id="`${uid}-sec-sliding`" class="card-legend">Скользящая сетка TRL BUY</h3>
            <input
              :id="`${uid}-sliding`"
              v-model="draft.slidingBuyEnabled"
              type="checkbox"
              switch
              role="switch"
              name="slidingBuyEnabled"
              class="switch-input is-sm"
              aria-label="Включить скользящую сетку трейл-покупок">
          </div>

          <div v-if="draft.slidingBuyEnabled" class="fields-grid-3">
            <div class="field-box">
              <label :for="`${uid}-buy-gap`">Разрыв ≥ %</label>
              <input
                :id="`${uid}-buy-gap`"
                v-model.number="draft.buyGapPct"
                name="buyGapPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="1"
                max="50"
                step="0.5"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-buy-drop`">Отступ −%</label>
              <input
                :id="`${uid}-buy-drop`"
                v-model.number="draft.buyTargetDropPct"
                name="buyTargetDropPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="0.5"
                max="30"
                step="0.5"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-tail-depth`">Хвост &gt; %</label>
              <input
                :id="`${uid}-tail-depth`"
                v-model.number="draft.tailSlideDepthPct"
                name="tailSlideDepthPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="10"
                max="80"
                step="1"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-stale-depth`">Дальн. &gt; %</label>
              <input
                :id="`${uid}-stale-depth`"
                v-model.number="draft.staleTailDepthPct"
                name="staleTailDepthPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="10"
                max="90"
                step="1"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-lift-gap`">Лифт ≥ %</label>
              <input
                :id="`${uid}-lift-gap`"
                v-model.number="draft.liftGapPct"
                name="liftGapPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="3"
                max="60"
                step="0.5"
                required
                @wheel.prevent>
            </div>
            <div class="field-box">
              <label :for="`${uid}-lift-drop`">Лифт −%</label>
              <input
                :id="`${uid}-lift-drop`"
                v-model.number="draft.liftDropPct"
                name="liftDropPct"
                type="number"
                inputmode="decimal"
                enterkeyhint="done"
                min="1"
                max="30"
                step="0.5"
                required
                @wheel.prevent>
            </div>
          </div>
        </section>

        <!-- Per-Pair Config -->
        <section class="settings-card" :aria-labelledby="`${uid}-sec-pairs`">
          <div class="fieldset-header">
            <h3 :id="`${uid}-sec-pairs`" class="card-legend">Настройки по парам ({{ enabledPairsCount }}/{{ pairList.length }})</h3>
          </div>

          <div v-if="pairList.length > 0" class="pairs-list">
            <div
              v-for="pair in pairList"
              :key="pair"
              class="pair-cfg-card"
              :class="{ 'is-disabled': !draft.pairs[pair]?.enabled }">
              <div class="pair-cfg-head">
                <label :for="`${uid}-pair-${pair}`" class="pair-cfg-toggle">
                  <input
                    :id="`${uid}-pair-${pair}`"
                    v-model="draft.pairs[pair]!.enabled"
                    type="checkbox"
                    switch
                    role="switch"
                    :name="`pair-enabled-${pair}`"
                    class="switch-input is-xs">
                  <strong>{{ pair }}</strong>
                </label>
                <span class="pair-cfg-summary">
                  +{{ trimFixed(draft.pairs[pair]!.limitPct, 1) }}% / +{{ trimFixed(draft.pairs[pair]!.trlPct, 1) }}% · ${{ trimFixed(draft.pairs[pair]!.buyQuote, 0) }}
                </span>
              </div>

              <div v-if="draft.pairs[pair]!.enabled" class="fields-grid-4">
                <div class="field-box is-compact">
                  <label :for="`${uid}-lim-${pair}`">Лим +%</label>
                  <input
                    :id="`${uid}-lim-${pair}`"
                    v-model.number="draft.pairs[pair]!.limitPct"
                    :name="`limitPct-${pair}`"
                    type="number"
                    inputmode="decimal"
                    min="0.5"
                    max="50"
                    step="0.1"
                    required
                    @wheel.prevent>
                </div>
                <div class="field-box is-compact">
                  <label :for="`${uid}-trl-${pair}`">TRL +%</label>
                  <input
                    :id="`${uid}-trl-${pair}`"
                    v-model.number="draft.pairs[pair]!.trlPct"
                    :name="`trlPct-${pair}`"
                    type="number"
                    inputmode="decimal"
                    min="0.5"
                    max="100"
                    step="0.1"
                    required
                    @wheel.prevent>
                </div>
                <div class="field-box is-compact">
                  <label :for="`${uid}-buy-${pair}`">Buy $</label>
                  <input
                    :id="`${uid}-buy-${pair}`"
                    v-model.number="draft.pairs[pair]!.buyQuote"
                    :name="`buyQuote-${pair}`"
                    type="number"
                    inputmode="decimal"
                    min="6"
                    max="100000"
                    step="5"
                    required
                    @wheel.prevent>
                </div>
                <div class="field-box is-compact">
                  <label :for="`${uid}-slots-${pair}`">Слоты</label>
                  <input
                    :id="`${uid}-slots-${pair}`"
                    v-model.number="draft.pairs[pair]!.maxActiveBuys"
                    :name="`maxActiveBuys-${pair}`"
                    type="number"
                    inputmode="numeric"
                    min="1"
                    max="30"
                    step="1"
                    required
                    @wheel.prevent>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="events-empty">
            Закрепите пары в шапке стакана, чтобы настроить бота.
          </div>
        </section>

        <!-- Form Action Bar -->
        <div class="form-actions">
          <button
            type="submit"
            class="save-btn"
            :disabled="busy || !canSave">
            <LucideLoader2 v-if="saving" class="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <LucideCheck v-else class="w-3.5 h-3.5" aria-hidden="true" />
            <span>{{ saveButtonLabel }}</span>
          </button>
          <button
            v-if="isDirty"
            type="button"
            class="secondary-btn"
            :disabled="busy"
            title="Отменить несохранённые изменения"
            @click="syncDraftFromState(true)">
            Отмена
          </button>
          <button
            v-else
            type="button"
            class="secondary-btn"
            :disabled="busy"
            title="Сбросить параметры бота на значения по умолчанию"
            @click="emit('reset-defaults')">
            Сброс
          </button>
        </div>
      </form>

      <!-- Recent Bot Event Log -->
      <section class="settings-card" :aria-labelledby="`${uid}-sec-events`">
        <div class="fieldset-header">
          <h3 :id="`${uid}-sec-events`" class="card-legend">Журнал бота ({{ recentEvents.length }})</h3>
          <button
            v-if="recentEvents.length > 0"
            type="button"
            class="clear-log-btn"
            :disabled="busy"
            @click="emit('clear-events')">
            Очистить
          </button>
        </div>

        <div v-if="recentEvents.length > 0" class="events-list">
          <div
            v-for="(ev, idx) in recentEvents"
            :key="`${ev.at}-${idx}`"
            class="event-row"
            :class="`is-${ev.kind}`">
            <span class="event-time">{{ formatShortDateTime(ev.at) }}</span>
            <span class="event-text">{{ ev.text }}</span>
          </div>
        </div>
        <div v-else class="events-empty">
          Событий пока нет — включите ночной режим, чтобы бот начал работу.
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { ATR_PRESET_LIST } from '~/utils/autoTriggerMath'
import {
  createDefaultPairConfig,
  NIGHT_BOT_DURATION_PRESETS,
  NIGHT_BOT_MAX_PAIRS,
  type NightBotConfig,
  type NightBotState,
} from '~/utils/nightBotModel'
import { formatShortDateTime, trimFixed } from '~/utils/numberFormat'

const COVER_SHARE_PRESETS = [50, 60, 70, 100] as const

const props = defineProps<{
  state: NightBotState | null
  pinnedPairs: string[]
  configured: boolean
  syncVersion?: number
  loading?: boolean
  saving?: boolean
  toggling?: boolean
}>()

const emit = defineEmits<{
  'toggle-night': [payload: { enabled: boolean; config?: NightBotConfig }]
  'save-config': [config: NightBotConfig]
  'reset-defaults': []
  'clear-events': []
}>()

const uid = useId()
const formRef = ref<HTMLFormElement | null>(null)
const draft = ref<NightBotConfig | null>(null)
const baselineJson = ref('')
const nowTick = ref(Date.now())
let clockTimer: ReturnType<typeof setInterval> | undefined

const busy = computed(() => Boolean(props.saving || props.toggling))

const buildPairsForPinned = (
  sourcePairs: NightBotConfig['pairs'],
  pinned: string[]
): NightBotConfig['pairs'] => {
  const pairs: NightBotConfig['pairs'] = {}
  for (const pair of pinned) {
    const key = pair.trim().toUpperCase()
    if (!key) continue
    if (!(key in pairs) && Object.keys(pairs).length >= NIGHT_BOT_MAX_PAIRS) break
    pairs[key] = sourcePairs[key] ? { ...sourcePairs[key] } : createDefaultPairConfig(key)
  }
  return pairs
}

const buildEditableConfig = (source: NightBotConfig, pinned: string[]): NightBotConfig => ({
  ...source,
  pairs: buildPairsForPinned(source.pairs, pinned),
})

const syncDraftFromState = (force = false) => {
  if (!props.state) return
  if (!force && isDirty.value) return
  const next = buildEditableConfig(props.state.config, props.pinnedPairs)
  draft.value = next
  baselineJson.value = JSON.stringify(next)
}

const isDirty = computed(() => {
  if (!draft.value) return false
  return JSON.stringify(draft.value) !== baselineJson.value
})

const hasPinnedPairMismatch = computed(() => {
  if (!props.state || !draft.value) return false
  const serverPairs = props.state.config.pairs
  const draftKeys = Object.keys(draft.value.pairs)
  return Object.keys(serverPairs).length !== draftKeys.length
    || draftKeys.some(k => !(k in serverPairs))
})

const canSave = computed(() => isDirty.value || hasPinnedPairMismatch.value)

const saveButtonLabel = computed(() => {
  if (isDirty.value) return 'Сохранить настройки'
  if (hasPinnedPairMismatch.value) return 'Синхронизировать пары'
  return 'Сохранено'
})

watch(
  () => props.state?.config,
  () => syncDraftFromState(false),
  { immediate: true, deep: true }
)

watch(
  () => props.pinnedPairs,
  (nextPinned) => {
    if (!props.state) return
    if (!draft.value || !isDirty.value) {
      syncDraftFromState(true)
      return
    }
    // Preserve unsaved edits while keeping visible pair list strictly aligned with pinned tabs
    draft.value = {
      ...draft.value,
      pairs: buildPairsForPinned({ ...props.state.config.pairs, ...draft.value.pairs }, nextPinned),
    }
    baselineJson.value = JSON.stringify(buildEditableConfig(props.state.config, nextPinned))
  },
  { deep: true }
)

watch(
  () => props.syncVersion,
  () => syncDraftFromState(true)
)

const isNightEnabled = computed(() => Boolean(props.state?.enabled))

const pairList = computed(() => {
  if (!draft.value) return []
  return Object.keys(draft.value.pairs)
})

const enabledPairsCount = computed(() => {
  if (!draft.value) return 0
  return Object.values(draft.value.pairs).filter(p => p.enabled).length
})

const nightStatusText = computed(() => {
  if (!props.state?.enabled) return 'Выключен · сервер ждёт включения'
  if (!props.state.endsAt) return 'Активен · работает без ограничения по времени'
  const remainingMs = Math.max(0, props.state.endsAt - nowTick.value)
  const totalMinutes = Math.ceil(remainingMs / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours > 0) return `Активен · осталось ${hours}ч ${minutes}м`
  return `Активен · осталось ${minutes}м`
})

const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

const lastCycleLabel = computed(() => {
  const ts = props.state?.lastCycleAt
  if (!ts || !Number.isFinite(ts)) return ''
  return timeFormatter.format(ts)
})

const recentEvents = computed(() => {
  const list = props.state?.events ?? []
  return list.slice(-20).toReversed()
})

const onNightSwitchChange = (event: Event) => {
  const target = event.target as HTMLInputElement | null
  if (!target) return
  const nextEnabled = target.checked
  // Keep native switch strictly bound to server state until PATCH confirms
  target.checked = isNightEnabled.value
  if (busy.value) return
  if (nextEnabled && canSave.value && formRef.value && !formRef.value.reportValidity()) {
    return
  }
  emit('toggle-night', {
    enabled: nextEnabled,
    ...(nextEnabled && canSave.value && draft.value
      ? { config: JSON.parse(JSON.stringify(draft.value)) as NightBotConfig }
      : {}),
  })
}

const submitConfig = () => {
  if (!draft.value || busy.value || !canSave.value) return
  emit('save-config', JSON.parse(JSON.stringify(draft.value)) as NightBotConfig)
}

onMounted(() => {
  clockTimer = setInterval(() => {
    nowTick.value = Date.now()
  }, 30_000)
})

onBeforeUnmount(() => {
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = undefined
  }
})
</script>

<style scoped>
.bot-settings-panel {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
  gap: 7px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  padding-inline-end: 6px;
  padding-block-end: 10px;
  font-variant-numeric: tabular-nums;
}

.bot-loading {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 10px;
  border: 1px solid var(--color-border-subtle);
  background: #0c0e11;
  color: var(--color-text-dim);
  font-size: 11px;
  font-weight: 600;
}

.settings-form {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.settings-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 9px;
  border-radius: 8px;
  border: 1px solid var(--color-border-subtle);
  background: #12151a;
  min-inline-size: 0;
}

.night-hero-card.is-active {
  border-color: rgba(99, 102, 241, 0.55);
  background: linear-gradient(180deg, rgba(49, 46, 129, 0.28) 0%, #12151a 100%);
}

.night-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.night-hero-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
}

.night-icon-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #0c0e11;
  color: var(--color-text-dim);
  transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease;
}

.night-icon-badge.is-active {
  border-color: rgba(129, 140, 248, 0.55);
  background: rgba(99, 102, 241, 0.22);
  color: #a5b4fc;
}

.night-title-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-inline-size: 0;
}

.night-title-copy strong {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.night-status-text {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.night-status-text.is-active {
  color: #a5b4fc;
}

.switch-control {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

.switch-input {
  appearance: none;
  position: relative;
  width: 36px;
  height: 20px;
  margin: 0;
  flex-shrink: 0;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #232730;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.switch-input::before {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  background: #d4d8e1;
  transition: transform 160ms ease, background-color 160ms ease;
}

.switch-input:checked {
  border-color: rgba(129, 140, 248, 0.7);
  background: #4f46e5;
}

.switch-input:checked::before {
  transform: translateX(16px);
  background: #ffffff;
}

.switch-input:focus-visible {
  outline: 2px solid var(--color-brand-blue);
  outline-offset: 2px;
}

.switch-input:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.switch-input.is-sm {
  width: 30px;
  height: 16px;
}

.switch-input.is-sm::before {
  width: 10px;
  height: 10px;
}

.switch-input.is-sm:checked::before {
  transform: translateX(14px);
}

.switch-input.is-xs {
  width: 26px;
  height: 14px;
}

.switch-input.is-xs::before {
  top: 1px;
  left: 1px;
  width: 10px;
  height: 10px;
}

.switch-input.is-xs:checked::before {
  transform: translateX(12px);
}

.bot-banner {
  margin: 0;
  padding: 5px 7px;
  border-radius: 6px;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.3;
}

.bot-banner.is-warn {
  border: 1px solid rgba(245, 158, 11, 0.4);
  background: rgba(245, 158, 11, 0.12);
  color: #fcd34d;
}

.bot-banner.is-error {
  border: 1px solid rgba(246, 70, 93, 0.45);
  background: rgba(246, 70, 93, 0.12);
  color: #fda4af;
}

.night-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.duration-chips,
.preset-group {
  display: flex;
  align-items: center;
  gap: 3px;
}

.chip-btn {
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #0c0e11;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
  transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease;
}

.chip-btn:hover {
  color: var(--color-text-primary);
}

.chip-btn.is-active {
  border-color: rgba(129, 140, 248, 0.65);
  background: rgba(99, 102, 241, 0.24);
  color: #c7d2fe;
}

.chip-btn:focus-visible {
  outline: 2px solid var(--color-brand-blue);
  outline-offset: 1px;
}

.last-scan-label {
  font-size: 9px;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.fieldset-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.card-legend {
  margin: 0;
  padding: 0;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sub-label {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.card-hint {
  margin: 0;
  font-size: 9px;
  line-height: 1.35;
  color: var(--color-text-muted);
}

.fields-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.fields-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.fields-grid-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.field-box {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-inline-size: 0;
}

.field-box label {
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.field-box input {
  width: 100%;
  height: 24px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: #0c0e11;
  color: var(--color-text-primary);
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}

.field-box.is-compact input {
  height: 22px;
  padding: 0 5px;
  font-size: 10px;
}

.field-box input:focus-visible {
  outline: 2px solid var(--color-brand-blue);
  outline-offset: 1px;
}

.field-box input:user-invalid {
  border-color: var(--color-brand-red);
}

.pairs-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.pair-cfg-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 7px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.06);
  background: #0c0e11;
}

.pair-cfg-card.is-disabled {
  opacity: 0.62;
}

.pair-cfg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pair-cfg-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.pair-cfg-toggle strong {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.pair-cfg-summary {
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.form-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.save-btn {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid rgba(32, 178, 108, 0.55);
  background: rgba(32, 178, 108, 0.22);
  color: #6ee7b7;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 140ms ease, opacity 140ms ease;
}

.save-btn:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.34);
}

.save-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.secondary-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-surface);
  color: var(--color-text-dim);
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.secondary-btn:hover:not(:disabled) {
  color: var(--color-text-primary);
  border-color: var(--color-border-hover);
}

.clear-log-btn {
  height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #0c0e11;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 600;
  cursor: pointer;
}

.clear-log-btn:hover {
  color: var(--color-text-primary);
}

.events-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-block-size: 140px;
  overflow-y: auto;
}

.event-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: 6px;
  padding: 3px 5px;
  border-radius: 4px;
  background: #0c0e11;
  font-size: 9px;
  line-height: 1.3;
}

.event-time {
  color: var(--color-text-muted);
  white-space: nowrap;
}

.event-text {
  color: var(--color-text-dim);
  word-break: break-word;
}

.event-row.is-action .event-text {
  color: #a5b4fc;
}

.event-row.is-warn .event-text {
  color: #fcd34d;
}

.event-row.is-error .event-text {
  color: #fda4af;
}

.events-empty {
  padding: 10px 6px;
  border-radius: 6px;
  background: #0c0e11;
  color: var(--color-text-muted);
  font-size: 9.5px;
  text-align: center;
}
</style>
