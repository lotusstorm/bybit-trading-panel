<template>
  <div
    class="buy-block-root"
    :class="{
      'is-expanded': expanded,
      'is-expand-up': expanded && expandUpward,
      'is-selected': selected,
      'is-drag-source': isDragSource,
      'is-drop-target': isDropTarget,
      'is-linked-hover': isLinkedHover,
      'is-profit': isProfit,
      'is-loss': !isProfit,
      'is-origin-bot': block.buyOrigin === 'bot',
      'is-origin-mixed': block.buyOrigin === 'mixed',
    }"
    :data-block-id="block.id"
    @pointerdown.stop
    @wheel.passive="expanded && $event.stopPropagation()">
    <!-- Collapsed compact rectangular block -->
    <div
      class="buy-block-bar"
      :class="{ 'is-fully-ordered': isFullyOrdered }"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      :title="blockTooltip"
      @mouseenter="emit('hover-block', block.id)"
      @mouseleave="emit('hover-block', null)"
      @click="emit('toggle-expand', block.id)"
      @keydown.enter.self.prevent="emit('toggle-expand', block.id)"
      @keydown.space.self.prevent="emit('toggle-expand', block.id)">
      <!-- Visual in-bar fill showing volume already placed in orders / triggers -->
      <div v-if="hasCoverage" class="coverage-bg-track" aria-hidden="true">
        <div
          v-if="limitCoveragePct > 0"
          class="coverage-bg-limit"
          :style="{ width: `${limitCoveragePct}%` }" />
        <div
          v-if="triggerCoveragePct > 0"
          class="coverage-bg-trigger"
          :style="{ width: `${triggerCoveragePct}%` }" />
      </div>
      <div v-if="hasCoverage" class="coverage-bottom-strip" aria-hidden="true">
        <div
          v-if="limitCoveragePct > 0"
          class="coverage-strip-limit"
          :style="{ width: `${limitCoveragePct}%` }" />
        <div
          v-if="triggerCoveragePct > 0"
          class="coverage-strip-trigger"
          :style="{ width: `${triggerCoveragePct}%` }" />
      </div>

      <button
        type="button"
        class="buy-block-grip"
        title="Перетащи на другой блок для объединения"
        @pointerdown.stop="emit('start-drag-merge', { blockId: block.id, event: $event })"
        @click.stop>
        <LucideGripVertical class="w-3 h-3" />
      </button>

      <button
        type="button"
        class="buy-block-check"
        :class="{ 'is-checked': selected }"
        title="Выбрать блок для объединения"
        @click.stop="emit('toggle-select', block.id)">
        <LucideCheck v-if="selected" class="w-2.5 h-2.5" />
      </button>

      <div class="buy-block-main">
        <div class="buy-block-left">
          <span class="buy-block-price">{{ formatPrice(block.entryPrice) }}</span>
          <span v-if="block.isMerged" class="buy-block-pill buy-block-pill-merge" title="Объединённый блок (средняя цена)">
            ×{{ block.mergedCount }}
          </span>
          <span class="buy-block-qty">{{ formatQty(block.qty) }} {{ baseCoin }}</span>
        </div>

        <div class="buy-block-right">
          <span
            v-if="autoTriggerBadge"
            class="buy-block-pill buy-block-pill-auto"
            :class="{ 'is-overallocated': isOverAllocated }"
            :title="autoTriggerBadgeTitle">
            {{ autoTriggerBadge }}
          </span>
          <span
            v-if="trailingTriggerBadge"
            class="buy-block-pill"
            :class="[hasArmedTrailing ? 'buy-block-pill-trail-armed' : 'buy-block-pill-trail', { 'is-overallocated': isOverAllocated }]"
            :title="trailingTriggerBadgeTitle">
            {{ trailingTriggerBadge }}
          </span>
          <span class="buy-block-pnl" :class="isProfit ? 'text-brand-green' : 'text-brand-red'">
            {{ formatSignedPercent(block.pnlPct, 1) }}
          </span>
          <LucideChevronDown class="w-3 h-3 text-text-dim transition-transform" :class="{ 'rotate-180': expanded }" />
        </div>
      </div>
    </div>

    <!-- Expanded in-place panel -->
    <div
      v-if="expanded"
      class="buy-block-drawer"
      :style="drawerMaxHeight ? { maxHeight: `${drawerMaxHeight}px` } : undefined">
      <div class="drawer-header">
        <div class="drawer-metrics">
          <span class="drawer-metric">
            Вход: <strong>{{ formatPrice(block.entryPrice) }}</strong>
          </span>
          <span class="drawer-sep">·</span>
          <span class="drawer-metric" title="Сумма покупки">
            <strong>${{ trimFixed(block.cost, 2) }}</strong>
          </span>
          <span class="drawer-sep">·</span>
          <span class="drawer-metric drawer-metric-pnl" :class="isProfit ? 'text-brand-green' : 'text-brand-red'">
            <strong>{{ drawerPnlText }}</strong>
          </span>
        </div>

        <div class="drawer-header-actions">
          <span
            v-if="hasBotBuy"
            class="drawer-origin-pill"
            :class="{ 'is-mixed': isMixedBuyOrigin }"
            :title="botOriginTooltip">
            <LucideBot class="w-2.5 h-2.5" />
            <span>{{ isMixedBuyOrigin ? 'Бот+Орд' : 'Бот' }}</span>
          </span>
          <button
            v-if="block.isMerged"
            type="button"
            class="drawer-unmerge-btn"
            :disabled="busy"
            title="Разъединить обратно на исходные покупки"
            aria-label="Разъединить обратно на исходные покупки"
            @click.stop="emit('unmerge', block.id)">
            <LucideUngroup class="w-3 h-3" />
          </button>
          <button
            type="button"
            class="drawer-close-btn"
            title="Свернуть"
            @click.stop="emit('toggle-expand', block.id)">
            <LucideX class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <!-- Order Coverage Breakdown (when part/all of this block is already placed in sell orders / triggers) -->
      <div
        v-if="hasCoverage || activeServerRules.length > 0 || linkedOrders.length > 0"
        class="coverage-drawer-box"
        :class="{ 'is-overallocated': isOverAllocated }">
        <div class="coverage-drawer-row">
          <span class="coverage-drawer-text">
            {{ isOverAllocated ? 'Перебор:' : 'Распределено:' }}
            <strong>{{ formatQty(isOverAllocated ? (coverage?.rawTotalCoveredQty ?? 0) : (coverage?.totalCoveredQty ?? 0)) }}</strong>
            ({{ Math.round(isOverAllocated ? (coverage?.rawCoveredPct ?? 0) : (coverage?.coveredPct ?? 0)) }}%)
          </span>
          <button
            v-if="hasSellableAutoQty && (coverage?.freeQty ?? 0) > 1e-8"
            type="button"
            class="coverage-free-btn"
            title="Подставить весь свободный остаток в автопродажу"
            @click="applyFreeQty">
            Свободно: {{ formatQty(coverage?.freeQty ?? 0) }}
          </button>
          <span v-else-if="isOverAllocated" class="coverage-over-label">&gt;100% · удали лишнее</span>
          <span v-else class="coverage-done-label">{{ isFreeDustOnly ? 'остаток < шага' : '100% выставлено' }}</span>
        </div>
        <p v-if="isOverAllocated" class="coverage-over-hint">
          {{
            (coverage?.limitOrderQty ?? 0) > 1e-9
              ? 'Сумма лимиток и триггеров превышает объём блока — сними лишний ордер или триггер вручную.'
              : 'Сумма триггеров превышает объём блока — при срабатывании одного остальные лишние автоматически отменятся сервером, но лучше снять их вручную.'
          }}
        </p>
        <div
          v-if="canRebalance"
          ref="rebalanceTrackRef"
          class="coverage-slider"
          :class="{ 'is-dragging': activeRebalanceHandle !== null, 'is-dirty': isRebalanceDirty }"
          @pointerdown.stop
          @click.stop>
          <div class="coverage-slider-track">
            <div
              v-for="seg in rebalanceSegments"
              :key="`seg-${seg.key}`"
              class="coverage-slider-seg"
              :class="`is-${seg.key}`"
              :style="{ left: `${seg.startPct}%`, width: `${seg.widthPct}%` }"
              :title="`${seg.label}: ${Math.round(seg.widthPct)}% (${formatQty(seg.qty)} ${baseCoin})`" />
          </div>
          <button
            v-for="handle in rebalanceHandles"
            :key="`handle-${handle.index}`"
            type="button"
            role="slider"
            class="coverage-slider-handle"
            :class="{ 'is-active': activeRebalanceHandle === handle.index }"
            :style="{ left: `${handle.pct}%` }"
            :disabled="busy || updatingTrail"
            :aria-label="handle.ariaLabel"
            :aria-valuemin="Math.round(handle.minPct)"
            :aria-valuemax="Math.round(handle.maxPct)"
            :aria-valuenow="Math.round(handle.pct)"
            :title="handle.title"
            @pointerdown.stop="startRebalanceDrag(handle.index, $event)"
            @pointermove.stop="onRebalanceDragMove($event)"
            @pointerup.stop="endRebalanceDrag($event)"
            @pointercancel.stop="endRebalanceDrag($event)"
            @keydown.stop="onRebalanceHandleKeydown(handle.index, $event)">
            <span class="coverage-slider-grip" aria-hidden="true" />
          </button>
        </div>
        <div v-else class="coverage-drawer-bar" aria-hidden="true">
          <div v-if="limitCoveragePct > 0" class="coverage-strip-limit" :style="{ width: `${limitCoveragePct}%` }" />
          <div v-if="autoCoveragePct > 0" class="coverage-strip-auto" :style="{ width: `${autoCoveragePct}%` }" />
          <div v-if="trailingCoveragePct > 0" class="coverage-strip-trigger" :style="{ width: `${trailingCoveragePct}%` }" />
        </div>

        <div v-if="canRebalance" class="rebalance-bar" @pointerdown.stop @click.stop>
          <div class="rebalance-summary">
            <span
              v-if="isRebalanceDirty && rebalancePlan.error"
              class="rebalance-error-inline"
              :title="rebalancePlan.error">
              {{ rebalancePlan.error }}
            </span>
            <template v-else>
              <span
                v-for="seg in rebalanceSegments"
                :key="`sum-${seg.key}`"
                class="rebalance-chip"
                :class="`is-${seg.key}`">
                {{ seg.label }} {{ Math.round(seg.widthPct) }}%
              </span>
              <span v-if="rebalanceFreePct >= 0.5" class="rebalance-chip is-free">
                Своб. {{ Math.round(rebalanceFreePct) }}%
              </span>
            </template>
          </div>
          <div class="rebalance-actions" :class="{ 'is-hidden': !isRebalanceDirty }" :aria-hidden="!isRebalanceDirty">
            <button
              type="button"
              class="rebalance-apply-btn"
              :tabindex="isRebalanceDirty ? 0 : -1"
              :disabled="!isRebalanceDirty || busy || updatingTrail || !rebalancePlan.valid || rebalancePlan.operations.length === 0"
              title="Применить новое распределение объёмов"
              aria-label="Применить новое распределение объёмов"
              @click.stop="submitRebalance">
              <LucideLoader2 v-if="busyAction === 'auto'" class="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
              <LucideCheck v-else class="w-2.5 h-2.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="rebalance-reset-btn"
              :tabindex="isRebalanceDirty ? 0 : -1"
              :disabled="!isRebalanceDirty || busy"
              title="Отменить изменение распределения"
              aria-label="Отменить изменение распределения"
              @click.stop="resetRebalanceDraft">
              <LucideX class="w-2.5 h-2.5" />
            </button>
          </div>
        </div>

        <!-- Per-leg breakdown: Limit orders + Auto triggers + Trailing triggers -->
        <div
          v-if="linkedOrders.length > 0 || activeServerRules.length > 0"
          class="active-legs-list"
          :class="{ 'is-editing': Boolean(editingTrailRuleId) }">
          <div
            v-for="order in linkedOrders"
            :key="`leg-ord-${order.id}`"
            class="active-leg-row">
            <span class="leg-tag is-limit">LIM</span>
            <span class="leg-detail">
              <template v-if="isRebalanceDirty && rebalancePlan.legsById[order.id]?.changed">
                <span class="leg-qty-old">{{ formatQty(order.qty) }}</span>
                <span class="leg-qty-arrow">→</span>
                <strong class="leg-qty-new">{{ formatQty(rebalancePlan.legsById[order.id]!.newQty) }}</strong>
              </template>
              <template v-else>{{ formatQty(order.qty) }}</template>
              @ <strong>{{ formatPrice(order.price) }}</strong>
            </span>
            <span
              v-if="getLegProfitPct(order.price) !== null"
              class="leg-profit"
              :class="(getLegProfitPct(order.price) ?? 0) >= 0 ? 'text-brand-green' : 'text-brand-red'">
              {{ formatSignedPercent(getLegProfitPct(order.price)!, 1) }}
            </span>
            <button
              type="button"
              class="leg-cancel-btn"
              :disabled="busy || cancellingOrderId === order.id"
              title="Отменить этот Limit ордер на бирже"
              @click.stop="emit('cancel-order', order.id)">
              <LucideLoader2 v-if="cancellingOrderId === order.id" class="w-2.5 h-2.5 animate-spin" />
              <LucideX v-else class="w-2.5 h-2.5" />
            </button>
          </div>
          <div
            v-for="rule in activeServerRules"
            :key="`leg-rule-${rule.id || `${rule.blockId}-${rule.mode}-${rule.targetPrice}`}`"
            class="active-leg-item">
            <div class="active-leg-row">
              <span
                class="leg-tag"
                :class="rule.mode === 'trailing' ? (rule.armed ? 'is-armed' : 'is-trail') : 'is-auto'">
                {{ rule.mode === 'trailing' ? (rule.armed ? 'TRL ★' : 'TRL') : 'AUTO' }}
              </span>
              <span class="leg-detail" :title="getServerRuleTooltip(rule)">
                <template v-if="isRebalanceDirty && rule.id && rebalancePlan.legsById[rule.id]?.changed">
                  <span class="leg-qty-old">{{ formatQty(rule.qty) }}</span>
                  <span class="leg-qty-arrow">→</span>
                  <strong class="leg-qty-new">{{ formatQty(rebalancePlan.legsById[rule.id]!.newQty) }}</strong>
                </template>
                <template v-else>{{ formatQty(rule.qty) }}</template>
                @ <strong>{{ formatPrice(rule.armed && rule.trailStopPrice ? rule.trailStopPrice : rule.targetPrice) }}</strong>
                <template v-if="rule.mode === 'trailing' && rule.armed"> (хай {{ formatPrice(rule.highWater ?? 0) }})</template>
                <template v-else-if="rule.mode === 'trailing' && !rule.id"> (−{{ trimFixed(rule.trailPct ?? 1.5, 2) }}%)</template>
              </span>
              <span
                v-if="getLegProfitPct(rule.armed && rule.trailStopPrice ? rule.trailStopPrice : rule.targetPrice) !== null"
                class="leg-profit"
                :class="(getLegProfitPct(rule.armed && rule.trailStopPrice ? rule.trailStopPrice : rule.targetPrice) ?? 0) >= 0 ? 'text-brand-green' : 'text-brand-red'">
                {{ formatSignedPercent(getLegProfitPct(rule.armed && rule.trailStopPrice ? rule.trailStopPrice : rule.targetPrice)!, 1) }}
              </span>
              <button
                v-if="rule.mode === 'trailing' && !rule.armed && rule.id"
                type="button"
                class="leg-arm-btn"
                :disabled="busy || updatingTrail || !(currentPrice > 0)"
                :title="getArmRuleTitle(rule)"
                aria-label="Активировать трейлинг сейчас по текущей цене"
                @click.stop="triggerArmRule(rule.id)">
                <LucidePlay class="w-2.5 h-2.5" aria-hidden="true" />
              </button>
              <button
                v-if="rule.mode === 'trailing' && rule.id"
                type="button"
                class="leg-trail-btn"
                :class="{ 'is-armed': rule.armed, 'is-editing': editingTrailRuleId === rule.id }"
                :disabled="busy || updatingTrail"
                :aria-expanded="editingTrailRuleId === rule.id"
                title="Изменить режим или % отката трейлинга"
                @click.stop="toggleEditTrailRule(rule.id)">
                {{ rule.trailStrategy === 'atr' ? 'ATR ' : '' }}−{{ trimFixed(rule.trailPct ?? 1.5, rule.trailStrategy === 'atr' ? 1 : 2) }}%
              </button>
              <button
                type="button"
                class="leg-cancel-btn"
                :disabled="busy || updatingTrail"
                title="Отключить этот серверный триггер"
                @click.stop="emit('cancel-auto-rule', { blockId: block.id, ruleId: rule.id })">
                <LucideX class="w-2.5 h-2.5" />
              </button>
            </div>
            <TrailPctInlineEditor
              v-if="rule.mode === 'trailing' && rule.id && editingTrailRuleId === rule.id"
              :rules="[{
                id: rule.id,
                blockId: rule.blockId,
                mode: 'trailing',
                qty: rule.qty,
                targetPrice: rule.targetPrice,
                trailPct: rule.trailPct,
                trailStrategy: rule.trailStrategy,
                atrPreset: rule.atrPreset,
                atrPct: rule.atrPct,
                armed: rule.armed,
                highWater: rule.highWater,
                trailStopPrice: rule.trailStopPrice,
              }]"
              :current-price="currentPrice"
              :instrument-rules="instrumentRules"
              :volatility="volatility"
              :busy="updatingTrail"
              @save="submitEditTrailRule(rule.id, $event)"
              @cancel="editingTrailRuleId = null" />
          </div>
        </div>
      </div>

      <!-- Auto-sell at +X% (Limit on Bybit / Server Auto 24/7 / Server Trailing 24/7) — strictly capped to freeQty -->
      <div class="drawer-section auto-section">
        <div class="drawer-row-between">
          <span class="drawer-label">Автопродажа</span>
          <div v-if="hasSellableAutoQty" class="mode-toggle">
            <button
              type="button"
              class="mode-btn"
              :class="{ 'is-active': autoMode === 'limit' }"
              title="Реальный Limit Sell ордер на бирже"
              @click="autoMode = 'limit'">
              Лимитка
            </button>
            <button
              type="button"
              class="mode-btn"
              :class="{ 'is-active': autoMode === 'auto' }"
              title="Серверный триггер 24/7: продаст по рынку при достижении +%"
              @click="autoMode = 'auto'">
              Авто
            </button>
            <button
              type="button"
              class="mode-btn"
              :class="{ 'is-active': autoMode === 'trailing' }"
              title="Серверный трейлинг 24/7: активируется на +X% и продаёт при откате -Y% от хая"
              @click="autoMode = 'trailing'">
              Трейлинг
            </button>
          </div>
          <span v-else class="auto-exhausted-badge">{{ isFreeDustOnly ? 'остаток < шага' : '0 свободно' }}</span>
        </div>

        <template v-if="hasSellableAutoQty">
          <div class="drawer-row-between">
            <span class="drawer-sublabel">
              Объём ({{ Math.round(autoSellPct) }}%{{ hasCoverage ? ' своб.' : '' }})
            </span>
            <span class="drawer-hint">
              {{ hasCoverage ? `до ${formatQty(effectiveMaxAutoQty)} ${baseCoin}` : `≈ $${trimFixed(estimatedAutoUsdt, 2)}` }}
            </span>
          </div>

          <div class="volume-controls">
            <input
              v-model.number="autoSellPct"
              type="range"
              min="1"
              max="100"
              step="1"
              class="volume-slider"
              aria-label="Объём автопродажи в процентах от свободного остатка"
              :disabled="busy"
              @input="onAutoSliderInput">
            <div class="volume-input-wrap">
              <input
                v-model="autoSellQtyText"
                type="number"
                step="any"
                min="0"
                :max="effectiveMaxAutoQty"
                class="volume-input"
                aria-label="Объём автопродажи"
                :disabled="busy"
                @wheel.prevent
                @input="onAutoQtyInput"
                @blur="normalizeAutoQtyInput">
              <span class="volume-unit">{{ baseCoin }}</span>
            </div>
          </div>

          <div class="quick-chips">
            <button
              v-for="pct in [20, 40, 60, 100]"
              :key="`auto-${pct}`"
              type="button"
              class="quick-chip"
              :class="{ 'is-active': Math.round(autoSellPct) === pct }"
              :disabled="busy"
              @click="applyAutoSellPercent(pct)">
              {{ pct }}%
            </button>
          </div>

          <div class="profit-row">
            <div class="profit-input-wrap">
              <span class="profit-prefix">+</span>
              <input
                v-model.number="profitPct"
                type="number"
                min="0.1"
                max="500"
                step="0.5"
                class="profit-input"
                aria-label="Процент профита"
                @wheel.prevent>
              <span class="profit-suffix">%</span>
            </div>

            <div class="profit-chips">
              <button
                v-for="preset in [1, 2, 3, 5]"
                :key="preset"
                type="button"
                class="quick-chip"
                :class="{ 'is-active': Number(profitPct) === preset }"
                @click="profitPct = preset">
                +{{ preset }}%
              </button>
            </div>
          </div>

          <!-- Trail pullback strategy (Adaptive ATR 15m or Fixed %) when Trailing mode selected -->
          <template v-if="autoMode === 'trailing'">
            <div class="drawer-row-between trail-strategy-row">
              <span class="drawer-sublabel">
                Откат{{ trailStrategy === 'atr' && volatility?.atrPct ? ` · ATR 15m ${trimFixed(volatility.atrPct, 2)}%` : '' }}
              </span>
              <div class="mode-toggle" role="group" aria-label="Стратегия отката трейлинга">
                <button
                  type="button"
                  class="mode-btn"
                  :class="{ 'is-active is-atr-mode': trailStrategy === 'atr' }"
                  title="Адаптивный ATR(14) 15m + сужение в профите + анти-шпилька 4с"
                  @click="trailStrategy = 'atr'">
                  Авто ATR
                </button>
                <button
                  type="button"
                  class="mode-btn"
                  :class="{ 'is-active': trailStrategy === 'fixed' }"
                  title="Фиксированный процент отката"
                  @click="trailStrategy = 'fixed'">
                  Фикс %
                </button>
              </div>
            </div>

            <div v-if="trailStrategy === 'atr'" class="atr-preset-grid">
              <button
                v-for="preset in ATR_PRESET_LIST"
                :key="preset.id"
                type="button"
                class="atr-preset-btn"
                :class="{ 'is-active': atrPreset === preset.id }"
                @click="atrPreset = preset.id">
                <span>{{ preset.label }}</span>
                <strong>−{{ trimFixed(getAtrPresetPct(preset.id), 1) }}%</strong>
              </button>
            </div>

            <div v-else class="profit-row">
              <div class="profit-input-wrap" title="Допустимый откат от максимума после активации">
                <span class="profit-prefix">−</span>
                <input
                  v-model.number="trailPct"
                  type="number"
                  min="0.2"
                  max="30"
                  step="0.5"
                  class="profit-input"
                  aria-label="Процент отката трейлинга"
                  @wheel.prevent>
                <span class="profit-suffix">%</span>
              </div>

              <div class="profit-chips">
                <button
                  v-for="preset in [1, 1.5, 2, 3]"
                  :key="preset"
                  type="button"
                  class="quick-chip"
                  :class="{ 'is-active': Number(trailPct) === preset }"
                  @click="trailPct = preset">
                  −{{ preset }}%
                </button>
              </div>
            </div>
          </template>

          <!-- Live armed trailing readouts if any trailing leg is active -->
          <div
            v-for="armedRule in armedTrailingRules"
            :key="`armed-${armedRule.id || armedRule.targetPrice}`"
            class="trail-armed-box">
            <span>Трейлинг {{ formatQty(armedRule.qty) }} · Хай: <strong>{{ formatPrice(armedRule.highWater ?? 0) }}</strong></span>
            <span>Стоп: <strong class="text-brand-green">{{ formatPrice(armedRule.trailStopPrice ?? 0) }}</strong></span>
          </div>

          <div class="target-preview">
            <span>{{ autoMode === 'trailing' ? 'Активация:' : 'Цель:' }} <strong>{{ formatPrice(targetSellPrice) }}</strong></span>
            <span class="text-brand-green">Профит: <strong>+${{ trimFixed(estimatedTargetProfitUsd, 2) }}</strong></span>
          </div>

          <p v-if="autoValidationWarning" class="validation-warn">
            {{ autoValidationWarning }}
          </p>

          <div class="auto-actions">
            <button
              type="button"
              class="auto-apply-btn"
              :class="applyBtnClass"
              :title="autoSellBlocking || undefined"
              :disabled="busy || autoSellQty <= 0 || !isProfitPctValid || isTrailPctInvalid || isAutoTargetAlreadyReached || Boolean(autoSellBlocking)"
              @click="handleAutoSellApply">
              <LucideLoader2 v-if="busyAction === 'auto'" class="w-3.5 h-3.5 animate-spin" />
              <template v-else-if="autoMode === 'limit'">
                <LucideArrowUpRight class="w-3.5 h-3.5" />
                <span>Лимитка {{ formatQty(autoSellQty) }} @ {{ formatPrice(targetSellPrice) }}</span>
              </template>
              <template v-else-if="autoMode === 'trailing'">
                <LucideTrendingUp class="w-3.5 h-3.5" />
                <span>+ Трейлинг {{ formatQty(autoSellQty) }} @ {{ formatPrice(targetSellPrice) }} ({{ trailStrategy === 'atr' ? 'ATR ' : '' }}−{{ trimFixed(effectiveTrailingPct, 1) }}%)</span>
              </template>
              <template v-else>
                <LucideBellRing class="w-3.5 h-3.5" />
                <span>+ Авто {{ formatQty(autoSellQty) }} @ {{ formatPrice(targetSellPrice) }}</span>
              </template>
            </button>
          </div>

          <p v-if="autoMode !== 'limit'" class="auto-note" :class="{ 'is-warn': isAutoTargetAlreadyReached || isTrailPctInvalid }">
            {{
              isTrailPctInvalid
                ? 'Откат трейлинга должен быть от 0.2% до 30%.'
                : isAutoTargetAlreadyReached
                  ? 'Цель ниже текущей цены — подними % выше текущего профита.'
                  : isTrailingInstantArm
                    ? (trailStrategy === 'atr'
                      ? 'Цель уже достигнута — ATR-трейлинг сразу активируется от текущей цены.'
                      : 'Цель уже достигнута — трейлинг сразу активируется от текущей цены.')
                    : autoMode === 'trailing' && trailStrategy === 'atr'
                      ? 'ATR(14) 15m · сужение в профите · анти-шпилька 4с · работает 24/7.'
                      : 'Работает на локальном сервере по всем парам, даже при закрытой панели.'
            }}
          </p>
        </template>

        <p v-else class="auto-exhausted-note">
          {{
            isFreeDustOnly
              ? `Остаток ${formatQty(maxAutoQty)} ${baseCoin} меньше шага биржи (${instrumentRules?.qtyStep}) — сними ордер или триггер выше.`
              : 'Весь объём блока уже распределён — сними ордер или триггер выше, чтобы выставить новый.'
          }}
        </p>
      </div>

      <!-- Separate Emergency Market Sell section (up to full block.qty, force-cancels conflicting orders/triggers) -->
      <div class="drawer-section emergency-section">
        <div class="drawer-row-between">
          <span class="drawer-label emergency-label">Экстренная продажа ({{ Math.round(marketSellPct) }}%)</span>
          <span class="drawer-hint">≈ ${{ trimFixed(estimatedMarketUsdt, 2) }}</span>
        </div>

        <div class="volume-controls">
          <input
            v-model.number="marketSellPct"
            type="range"
            min="1"
            max="100"
            step="1"
            class="volume-slider is-danger"
            aria-label="Объём экстренной продажи в процентах от блока"
            :disabled="busy"
            @input="onMarketSliderInput">
          <div class="volume-input-wrap is-danger">
            <input
              v-model="marketSellQtyText"
              type="number"
              step="any"
              min="0"
              :max="effectiveMaxMarketQty"
              class="volume-input"
              aria-label="Объём экстренной продажи"
              :disabled="busy"
              @wheel.prevent
              @input="onMarketQtyInput"
              @blur="normalizeMarketQtyInput">
            <span class="volume-unit">{{ baseCoin }}</span>
          </div>
        </div>

        <div class="quick-chips">
          <button
            v-for="pct in [20, 40, 60, 100]"
            :key="`market-${pct}`"
            type="button"
            class="quick-chip is-danger"
            :class="{ 'is-active': Math.round(marketSellPct) === pct }"
            :disabled="busy"
            @click="applyMarketSellPercent(pct)">
            {{ pct }}%
          </button>
        </div>

        <p v-if="emergencyCancelNotice" class="emergency-cancel-notice">
          {{ emergencyCancelNotice }}
        </p>

        <p v-if="marketValidationWarning" class="validation-warn">
          {{ marketValidationWarning }}
        </p>

        <button
          type="button"
          class="market-sell-btn"
          :title="marketSellBlocking || undefined"
          :disabled="busy || marketSellQty <= 0 || currentPrice <= 0 || Boolean(marketSellBlocking)"
          @click="handleMarketSell">
          <LucideLoader2 v-if="busyAction === 'market'" class="w-3.5 h-3.5 animate-spin" />
          <LucideZap v-else class="w-3.5 h-3.5" />
          <span>Продать сейчас · {{ formatQty(marketSellQty) }} {{ baseCoin }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import TrailPctInlineEditor, { type TrailPctEditSavePayload } from '~/components/Cup/TrailPctInlineEditor.vue'
import type { InstrumentRules, OrderData, SpotVolatilitySnapshot } from '~/types'
import {
  ATR_PRESET_LIST,
  ATR_TRAIL_PRESETS,
  calculateTargetPrice,
  getAtrPresetPreviewPct,
  resolveAtrPreset,
  type AtrTrailPreset,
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
import {
  computeCategoryRebalancePlan,
  computeRebalanceLegMinQty,
  planEmergencySellCancellations,
  type AutoSellMode,
  type BlockOrderCoverage,
  type LadderAutoSellRule,
  type LadderBuyBlock,
  type RebalanceCategoryInput,
  type RebalanceLegInput,
  type RebalanceOperation,
} from '~/utils/priceLadderModel'

const props = defineProps<{
  block: LadderBuyBlock
  baseCoin: string
  currentPrice: number
  availableBaseBalance?: number | null
  coverage?: BlockOrderCoverage
  instrumentRules?: InstrumentRules
  volatility?: SpotVolatilitySnapshot | null
  expanded: boolean
  expandUpward: boolean
  drawerMaxHeight?: number
  selected: boolean
  isDragSource?: boolean
  isDropTarget?: boolean
  isLinkedHover?: boolean
  autoRules?: LadderAutoSellRule[]
  linkedOrders?: OrderData[]
  cancellingOrderId?: string
  updatingTrail?: boolean
  busyAction?: '' | 'market' | 'auto'
}>()

const emit = defineEmits<{
  'toggle-expand': [blockId: string]
  'toggle-select': [blockId: string]
  'hover-block': [blockId: string | null]
  'start-drag-merge': [payload: { blockId: string; event: PointerEvent }]
  'unmerge': [blockId: string]
  'market-sell': [payload: { block: LadderBuyBlock; qty: number }]
  'apply-auto-sell': [payload: {
    block: LadderBuyBlock
    mode: AutoSellMode
    profitPct: number
    trailPct?: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    qty: number
    targetPrice: number
  }]
  'rebalance-block': [payload: {
    block: LadderBuyBlock
    operations: RebalanceOperation[]
    summaryLabel: string
    onSuccess?: () => void
  }]
  'update-auto-rule-trail': [payload: {
    ruleIds: string[]
    trailPct: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    onSuccess?: () => void
  }]
  'arm-auto-rule': [payload: { ruleId: string; onSuccess?: () => void }]
  'cancel-auto-rule': [payload: { blockId: string; ruleId?: string }]
  'cancel-order': [orderId: string]
}>()

const autoSellPct = ref(100)
const autoSellQty = ref(0)
const autoSellQtyText = ref('0')
const marketSellPct = ref(100)
const marketSellQty = ref(props.block.qty)
const marketSellQtyText = ref('')
const autoMode = ref<AutoSellMode>('limit')
const profitPct = ref(3)
const trailPct = ref(1.5)
const trailStrategy = ref<TrailStrategy>('atr')
const atrPreset = ref<AtrTrailPreset>('balanced')
const editingTrailRuleId = ref<string | null>(null)

const getAtrPresetPct = (preset: AtrTrailPreset) => getAtrPresetPreviewPct(preset, props.volatility?.atrPct)

const effectiveTrailingPct = computed(() => {
  return trailStrategy.value === 'atr'
    ? getAtrPresetPct(atrPreset.value)
    : Number(trailPct.value)
})

const toggleEditTrailRule = (ruleId: string) => {
  if (busy.value || props.updatingTrail) return
  editingTrailRuleId.value = editingTrailRuleId.value === ruleId ? null : ruleId
}

const getArmRuleTitle = (rule: LadderAutoSellRule) => {
  if (!(props.currentPrice > 0)) return 'Ожидание текущей цены'
  const pct = trimFixed(rule.trailPct ?? 1.5, rule.trailStrategy === 'atr' ? 1 : 2)
  const belowEntry = props.currentPrice < props.block.entryPrice
    ? ' · ниже цены входа'
    : ''
  return `Активировать трейлинг сейчас от ${formatPrice(props.currentPrice)} (стоп −${pct}%)${belowEntry}`
}

const triggerArmRule = (ruleId: string) => {
  if (busy.value || props.updatingTrail || !(props.currentPrice > 0)) return
  emit('arm-auto-rule', {
    ruleId,
    onSuccess: () => {
      if (editingTrailRuleId.value === ruleId) editingTrailRuleId.value = null
    },
  })
}

const getServerRuleTooltip = (rule: LadderAutoSellRule) => {
  if (rule.mode === 'trailing') {
    const atrNote = rule.trailStrategy === 'atr'
      ? ` · ATR (${ATR_TRAIL_PRESETS[resolveAtrPreset(rule.atrPreset)].label}, 15m${rule.atrPct ? ` ${trimFixed(rule.atrPct, 2)}%` : ''}) · анти-шпилька 4с`
      : ''
    const breachNote = rule.breachStartedAt && rule.breachStartedAt > 0 ? ' · подтверждение пробоя...' : ''
    if (rule.armed) {
      return `Трейлинг активен · ${formatQty(rule.qty)} ${props.baseCoin} · стоп ${formatPrice(rule.trailStopPrice ?? 0)} · хай ${formatPrice(rule.highWater ?? 0)} (−${trimFixed(rule.trailPct ?? 1.5, 2)}%)${atrNote}${breachNote}`
    }
    return `Трейлинг · ${formatQty(rule.qty)} ${props.baseCoin} @ ${formatPrice(rule.targetPrice)} (+${trimFixed(rule.profitPct, 1)}%, откат −${trimFixed(rule.trailPct ?? 1.5, 2)}%)${atrNote}`
  }
  return `Автопродажа · ${formatQty(rule.qty)} ${props.baseCoin} @ ${formatPrice(rule.targetPrice)} (+${trimFixed(rule.profitPct, 1)}%)`
}

const submitEditTrailRule = (ruleId: string, payload: TrailPctEditSavePayload) => {
  emit('update-auto-rule-trail', {
    ruleIds: [ruleId],
    trailPct: payload.trailPct,
    trailStrategy: payload.trailStrategy,
    atrPreset: payload.atrPreset,
    onSuccess: () => {
      if (editingTrailRuleId.value === ruleId) {
        editingTrailRuleId.value = null
      }
    },
  })
}

const linkedOrders = computed(() => props.linkedOrders ?? [])
const activeServerRules = computed(() => {
  return (props.autoRules ?? []).filter(
    rule => rule.enabled && (rule.mode === 'auto' || rule.mode === 'trailing')
  )
})
const autoOnlyRules = computed(() => activeServerRules.value.filter(r => r.mode === 'auto'))
const trailingOnlyRules = computed(() => activeServerRules.value.filter(r => r.mode === 'trailing'))
const armedTrailingRules = computed(() => trailingOnlyRules.value.filter(r => r.armed))
const hasArmedTrailing = computed(() => armedTrailingRules.value.length > 0)

const busy = computed(() => Boolean(props.busyAction))
const isProfit = computed(() => props.block.pnlUsd >= 0)
const drawerPnlText = computed(() => {
  const val = Number.isFinite(props.block.pnlUsd) ? props.block.pnlUsd : 0
  const normalized = Math.abs(val) < 0.005 ? 0 : val
  return `${normalized >= 0 ? '+' : '-'}${Math.abs(normalized).toFixed(2)}$`
})
const qtyDecimals = computed(() => getStepDecimals(props.instrumentRules?.qtyStep, 4))

const formatPrice = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, props.instrumentRules?.qtyStep)
const getLegProfitPct = (targetPrice: number): number | null => {
  if (!(props.block.entryPrice > 0) || !(targetPrice > 0)) return null
  return ((targetPrice - props.block.entryPrice) / props.block.entryPrice) * 100
}

const floorToStep = (value: number) => floorQtyToStep(value, props.instrumentRules?.qtyStep)

const formatInputQty = (val: number) => {
  if (!Number.isFinite(val) || val <= 0) return '0'
  const fallbackDecimals = val < 0.01 ? 8 : val < 1 ? 6 : 4
  return trimFixed(val, Math.max(qtyDecimals.value, fallbackDecimals))
}

const stepDownToCap = (raw: number, cap: number) => {
  const clamped = Math.min(cap, Math.max(0, raw))
  const stepped = floorToStep(clamped)
  return stepped > 0 ? Math.min(cap, stepped) : clamped
}

const maxAutoQty = computed(() => {
  return Math.max(0, Math.min(props.block.qty, props.coverage?.freeQty ?? props.block.qty))
})
const effectiveMaxAutoQty = computed(() => stepDownToCap(maxAutoQty.value, maxAutoQty.value))
const effectiveMaxMarketQty = computed(() => stepDownToCap(props.block.qty, props.block.qty))
const hasFreeAutoQty = computed(() => maxAutoQty.value > 1e-8)
const isSubStepFreeRemainder = computed(() => {
  return hasFreeAutoQty.value
    && Boolean(props.instrumentRules?.qtyStep)
    && floorToStep(maxAutoQty.value) <= 0
})
const isFreeDustOnly = computed(() => {
  return isSubStepFreeRemainder.value && formatQty(maxAutoQty.value) !== '0'
})
const hasSellableAutoQty = computed(() => hasFreeAutoQty.value && !isSubStepFreeRemainder.value)

const applyAutoSellPercent = (pct: number) => {
  const cap = maxAutoQty.value
  if (!hasSellableAutoQty.value || cap <= 1e-8) {
    autoSellPct.value = 0
    autoSellQty.value = 0
    autoSellQtyText.value = '0'
    return
  }
  const clamped = Math.min(100, Math.max(1, pct))
  autoSellPct.value = clamped
  const raw = clamped >= 100 ? cap : cap * (clamped / 100)
  const rounded = stepDownToCap(raw, cap)
  autoSellQty.value = rounded
  autoSellQtyText.value = formatInputQty(rounded)
}

const applyFreeQty = () => {
  applyAutoSellPercent(100)
}

const applyMarketSellPercent = (pct: number) => {
  const cap = props.block.qty
  if (cap <= 1e-8) {
    marketSellPct.value = 0
    marketSellQty.value = 0
    marketSellQtyText.value = '0'
    return
  }
  const clamped = Math.min(100, Math.max(1, pct))
  marketSellPct.value = clamped
  const raw = clamped >= 100 ? cap : cap * (clamped / 100)
  const rounded = stepDownToCap(raw, cap)
  marketSellQty.value = rounded
  marketSellQtyText.value = formatInputQty(rounded)
}

const hasCoverage = computed(() => (props.coverage?.totalCoveredQty ?? 0) > 1e-9)
const limitCoveragePct = computed(() => props.coverage?.limitPct ?? 0)
const triggerCoveragePct = computed(() => props.coverage?.triggerPct ?? 0)
const autoCoveragePct = computed(() => {
  if (!(props.block.qty > 0)) return 0
  const qty = autoOnlyRules.value.reduce((sum, r) => sum + Math.max(0, r.qty), 0)
  return Math.min(100, (qty / props.block.qty) * 100)
})
const trailingCoveragePct = computed(() => {
  if (!(props.block.qty > 0)) return 0
  const qty = trailingOnlyRules.value.reduce((sum, r) => sum + Math.max(0, r.qty), 0)
  return Math.min(100, (qty / props.block.qty) * 100)
})
const isFullyOrdered = computed(() => (props.coverage?.coveredPct ?? 0) >= 99.5)
const isOverAllocated = computed(() => Boolean(props.coverage?.isOverAllocated))

const CATEGORY_LABELS: Record<AutoSellMode, string> = {
  limit: 'LIM',
  auto: 'AUTO',
  trailing: 'TRL',
}

interface RebalanceCategoryMeta {
  key: AutoSellMode
  label: string
  currentQty: number
  currentPct: number
  minQty: number
  minPct: number
  legs: RebalanceLegInput[]
}

const rebalanceTrackRef = ref<HTMLElement | null>(null)
const rebalanceDraftBoundaries = ref<number[] | null>(null)
const activeRebalanceHandle = ref<number | null>(null)
let rebalanceTrackRect: { left: number; width: number } | null = null

const rebalanceCategories = computed<RebalanceCategoryMeta[]>(() => {
  const blockQty = props.block.qty
  if (!(blockQty > 1e-8)) return []
  const list: RebalanceCategoryMeta[] = []
  const buildEntry = (key: AutoSellMode, legs: RebalanceLegInput[]) => {
    if (legs.length === 0) return
    const currentQty = legs.reduce((sum, leg) => sum + Math.max(0, leg.qty), 0)
    const minQty = legs.reduce((sum, leg) => sum + computeRebalanceLegMinQty(leg, props.instrumentRules, props.currentPrice), 0)
    list.push({
      key,
      label: CATEGORY_LABELS[key],
      currentQty,
      currentPct: Math.min(100, Math.max(0, (currentQty / blockQty) * 100)),
      minQty,
      minPct: Math.min(100, Math.max(0, (minQty / blockQty) * 100)),
      legs,
    })
  }

  buildEntry(
    'limit',
    linkedOrders.value.map(o => ({
      id: o.id,
      kind: 'limit' as const,
      qty: o.qty,
      price: o.price,
      floorPrice: o.price,
    }))
  )
  buildEntry(
    'auto',
    autoOnlyRules.value
      .filter((r): r is LadderAutoSellRule & { id: string } => Boolean(r.id))
      .map(r => ({
        id: r.id,
        kind: 'trigger' as const,
        qty: r.qty,
        price: r.targetPrice,
        floorPrice: r.targetPrice,
      }))
  )
  buildEntry(
    'trailing',
    trailingOnlyRules.value
      .filter((r): r is LadderAutoSellRule & { id: string } => Boolean(r.id))
      .map(r => {
        const activeStop = r.armed && r.trailStopPrice && r.trailStopPrice > 0 ? r.trailStopPrice : 0
        const floorPrice = activeStop > 0
          ? activeStop
          : r.targetPrice * (1 - Math.max(0.2, Math.min(30, r.trailPct ?? 1.5)) / 100)
        return {
          id: r.id,
          kind: 'trigger' as const,
          qty: r.qty,
          price: activeStop > 0 ? activeStop : r.targetPrice,
          floorPrice,
        }
      })
  )
  return list
})

const canRebalance = computed(() => {
  if (isOverAllocated.value || !(props.block.qty > 1e-8)) return false
  if (rebalanceCategories.value.length === 0) return false
  // Refuse auto-rebalance if any limit order is partially filled, conditional/TP, or shared across blocks
  const allocs = props.coverage?.linkedOrderAllocations
  for (const ord of linkedOrders.value) {
    if (ord.conditional || ord.takeProfit || ord.status === 'PartiallyFilled') return false
    const alloc = allocs?.[ord.id]
    if (alloc !== undefined && alloc < ord.qty - 1e-8) return false
  }
  // Refuse if any active rule lacks a server ID (not yet synced)
  if (activeServerRules.value.some(r => !r.id)) return false
  // Refuse if combined category minimums exceed block volume or leave zero room to move any handle
  const totalMinQty = rebalanceCategories.value.reduce((sum, c) => sum + c.minQty, 0)
  if (totalMinQty > props.block.qty + 1e-8) return false
  const totalMinPct = (totalMinQty / props.block.qty) * 100
  if (totalMinPct >= 99.5) return false
  return true
})

const baseRebalanceBoundaries = computed<number[]>(() => {
  let acc = 0
  return rebalanceCategories.value.map((cat) => {
    acc = Math.min(100, acc + cat.currentPct)
    return acc
  })
})

const activeRebalanceBoundaries = computed<number[]>(() => {
  if (rebalanceDraftBoundaries.value && rebalanceDraftBoundaries.value.length === rebalanceCategories.value.length) {
    return rebalanceDraftBoundaries.value
  }
  return baseRebalanceBoundaries.value
})

const rebalanceSegments = computed(() => {
  const cats = rebalanceCategories.value
  const bounds = activeRebalanceBoundaries.value
  const blockQty = props.block.qty
  const isDraft = rebalanceDraftBoundaries.value !== null
  const isFullAlloc = bounds.length > 0 && bounds[bounds.length - 1]! >= 99.95
  const effectiveBlockQty = floorToStep(blockQty) || blockQty

  const rawTargets = cats.map((cat, i) => {
    const startPct = i === 0 ? 0 : bounds[i - 1]!
    const endPct = bounds[i]!
    const widthPct = Math.max(0, endPct - startPct)
    if (!isDraft || Math.abs(widthPct - cat.currentPct) < 0.05) {
      return { cat, startPct, widthPct, qty: cat.currentQty, unchanged: true }
    }
    let qty = floorToStep((effectiveBlockQty * widthPct) / 100)
    // Prevent IEEE-754 floor-below-min when handle is snapped right onto the legal minimum boundary
    if (cat.minQty > 0 && qty < cat.minQty && widthPct >= cat.minPct - 1e-5) {
      qty = Math.min(effectiveBlockQty, cat.minQty)
    }
    return { cat, startPct, widthPct, qty, unchanged: false }
  })

  // Reconcile any 1-step rounding dust (or min-snap overshoot) so sum(qty) never exceeds effectiveBlockQty
  if (isDraft && rawTargets.length > 0) {
    const sumQty = rawTargets.reduce((sum, item) => sum + item.qty, 0)
    const precision = Math.max(8, qtyDecimals.value)
    if (isFullAlloc && effectiveBlockQty > sumQty) {
      const dust = floorToStep(effectiveBlockQty - sumQty)
      if (dust > 0) {
        const targetIdx = rawTargets.findLastIndex(item => !item.unchanged)
        const idx = targetIdx >= 0 ? targetIdx : rawTargets.length - 1
        rawTargets[idx]!.qty = Number((rawTargets[idx]!.qty + dust).toFixed(precision))
      }
    } else if (sumQty > effectiveBlockQty + 1e-12) {
      let excess = Number((sumQty - effectiveBlockQty).toFixed(precision))
      for (let i = rawTargets.length - 1; i >= 0 && excess > 1e-12; i--) {
        const item = rawTargets[i]!
        if (item.unchanged) continue
        const spare = Math.max(0, Number((item.qty - item.cat.minQty).toFixed(precision)))
        const take = Math.min(spare, excess)
        if (take > 0) {
          item.qty = floorToStep(Math.max(item.cat.minQty, item.qty - take))
          excess = Number((excess - take).toFixed(precision))
        }
      }
    }
  }

  return rawTargets.map(item => ({
    key: item.cat.key,
    label: item.cat.label,
    startPct: item.startPct,
    widthPct: item.widthPct,
    qty: item.qty,
  }))
})

const rebalanceFreePct = computed(() => {
  const bounds = activeRebalanceBoundaries.value
  if (bounds.length === 0) return 100
  return Math.max(0, 100 - bounds[bounds.length - 1]!)
})

const rebalancePlan = computed(() => {
  const cats = rebalanceCategories.value
  const segs = rebalanceSegments.value
  const inputs: RebalanceCategoryInput[] = cats.map((cat, i) => ({
    key: cat.key,
    targetQty: segs[i]?.qty ?? cat.currentQty,
    legs: cat.legs,
  }))
  return computeCategoryRebalancePlan({
    blockQty: props.block.qty,
    categories: inputs,
    rules: props.instrumentRules,
    livePrice: props.currentPrice,
  })
})

const isRebalanceDirty = computed(() => {
  if (!rebalanceDraftBoundaries.value) return false
  const base = baseRebalanceBoundaries.value
  if (rebalanceDraftBoundaries.value.length !== base.length) return false
  return rebalanceDraftBoundaries.value.some((val, i) => Math.abs(val - base[i]!) >= 0.2)
})

const getRebalanceHandleBounds = (index: number, bounds: number[]) => {
  const cats = rebalanceCategories.value
  const leftStart = index === 0 ? 0 : bounds[index - 1]!
  const leftMin = cats[index]?.minPct ?? 0
  const minPct = Math.min(100, leftStart + leftMin)

  if (index === cats.length - 1) {
    return { minPct, maxPct: 100 }
  }
  const rightEnd = bounds[index + 1]!
  const rightMin = cats[index + 1]?.minPct ?? 0
  const maxPct = Math.max(minPct, rightEnd - rightMin)
  return { minPct, maxPct }
}

const rebalanceHandles = computed(() => {
  const cats = rebalanceCategories.value
  const bounds = activeRebalanceBoundaries.value
  return bounds.map((pct, index) => {
    const { minPct, maxPct } = getRebalanceHandleBounds(index, bounds)
    const leftLabel = cats[index]?.label ?? ''
    const rightLabel = index === cats.length - 1 ? 'Свободно' : (cats[index + 1]?.label ?? '')
    return {
      index,
      pct,
      minPct,
      maxPct,
      ariaLabel: `Граница ${leftLabel} / ${rightLabel}`,
      title: `Потяни, чтобы перераспределить объём между ${leftLabel} и ${rightLabel}`,
    }
  })
})

const setRebalanceHandlePct = (index: number, nextRawPct: number) => {
  const base = activeRebalanceBoundaries.value
  if (index < 0 || index >= base.length) return
  const next = [...base]
  const { minPct, maxPct } = getRebalanceHandleBounds(index, next)
  let clamped = Math.min(maxPct, Math.max(minPct, nextRawPct))
  if (clamped >= maxPct - 0.6) clamped = maxPct
  else if (clamped <= minPct + 0.6) clamped = minPct
  else clamped = Math.round(clamped)
  next[index] = clamped
  rebalanceDraftBoundaries.value = next
}

const resetRebalanceDraft = () => {
  rebalanceDraftBoundaries.value = null
  activeRebalanceHandle.value = null
  rebalanceTrackRect = null
}

const startRebalanceDrag = (index: number, event: PointerEvent) => {
  if (event.button !== 0 || busy.value || props.updatingTrail || !canRebalance.value) return
  const track = rebalanceTrackRef.value
  if (!track) return
  const rect = track.getBoundingClientRect()
  if (rect.width <= 0) return
  rebalanceTrackRect = { left: rect.left, width: rect.width }
  activeRebalanceHandle.value = index
  if (!rebalanceDraftBoundaries.value) {
    rebalanceDraftBoundaries.value = [...baseRebalanceBoundaries.value]
  }
  try {
    ;(event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId)
  } catch {
    // Ignore synthetic pointers
  }
}

const onRebalanceDragMove = (event: PointerEvent) => {
  if (activeRebalanceHandle.value === null || !rebalanceTrackRect || rebalanceTrackRect.width <= 0) return
  const ratio = (event.clientX - rebalanceTrackRect.left) / rebalanceTrackRect.width
  setRebalanceHandlePct(activeRebalanceHandle.value, ratio * 100)
}

const endRebalanceDrag = (event: PointerEvent) => {
  if (activeRebalanceHandle.value === null) return
  activeRebalanceHandle.value = null
  rebalanceTrackRect = null
  try {
    ;(event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId)
  } catch {
    // Ignore if already released
  }
  if (!isRebalanceDirty.value) {
    rebalanceDraftBoundaries.value = null
  }
}

const onRebalanceHandleKeydown = (index: number, event: KeyboardEvent) => {
  if (busy.value || props.updatingTrail) return
  const step = event.shiftKey ? 5 : 1
  if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    event.preventDefault()
    setRebalanceHandlePct(index, (activeRebalanceBoundaries.value[index] ?? 0) - step)
  } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    event.preventDefault()
    setRebalanceHandlePct(index, (activeRebalanceBoundaries.value[index] ?? 0) + step)
  } else if (event.key === 'Escape' && isRebalanceDirty.value) {
    event.preventDefault()
    resetRebalanceDraft()
  }
}

const submitRebalance = () => {
  if (busy.value || props.updatingTrail || !rebalancePlan.value.valid || rebalancePlan.value.operations.length === 0) return
  const parts = rebalanceSegments.value.map(s => `${s.label} ${Math.round(s.widthPct)}%`)
  if (rebalanceFreePct.value >= 0.5) parts.push(`Своб. ${Math.round(rebalanceFreePct.value)}%`)
  emit('rebalance-block', {
    block: props.block,
    operations: rebalancePlan.value.operations,
    summaryLabel: parts.join(' · '),
    onSuccess: resetRebalanceDraft,
  })
}

const coverageTooltip = computed(() => {
  const cov = props.coverage
  if (!cov) return ''
  const parts: string[] = []
  if (cov.limitOrderQty > 1e-9) parts.push(`В лимитках на бирже: ${formatQty(cov.limitOrderQty)} ${props.baseCoin}`)
  if (cov.rawTriggerQty > 1e-9) parts.push(`В триггерах: ${formatQty(cov.rawTriggerQty)} ${props.baseCoin}`)
  if (cov.isOverAllocated) {
    parts.push(`Перебор (${Math.round(cov.rawCoveredPct)}%)`)
  } else {
    parts.push(`Свободно: ${formatQty(cov.freeQty)} ${props.baseCoin}`)
  }
  return parts.join(' · ')
})

const hasBotBuy = computed(() => props.block.buyOrigin === 'bot' || props.block.buyOrigin === 'mixed')
const isMixedBuyOrigin = computed(() => props.block.buyOrigin === 'mixed')
const botOriginTooltip = computed(() => {
  return isMixedBuyOrigin.value
    ? 'Смешанный блок: покупки бота (24/7) + обычные ордера'
    : 'Куплено ботом (24/7 трейл-покупка)'
})

const blockTooltip = computed(() => {
  const originLabel = props.block.buyOrigin === 'bot'
    ? 'Покупка бота (24/7)'
    : props.block.buyOrigin === 'mixed'
      ? 'Смешанная покупка (бот + ордер)'
      : 'Покупка'
  const base = `${originLabel} @ ${formatPrice(props.block.entryPrice)} · ${formatQty(props.block.qty)} ${props.baseCoin}`
  return hasCoverage.value ? `${base} · ${coverageTooltip.value}` : base
})

const syncInputDomValue = (event: Event, nextText: string) => {
  const el = event.target as HTMLInputElement | null
  if (el && el.value !== nextText) {
    el.value = nextText
  }
}

const handleClampedQtyInput = (
  event: Event,
  cap: number,
  enabled: boolean,
  qtyRef: { value: number },
  pctRef: { value: number },
  textRef: { value: string }
) => {
  if (!enabled || cap <= 1e-8) {
    qtyRef.value = 0
    pctRef.value = 0
    textRef.value = '0'
    syncInputDomValue(event, '0')
    return
  }
  const raw = String(textRef.value ?? '').trim().replace(',', '.')
  if (raw === '') {
    qtyRef.value = 0
    pctRef.value = 0
    return
  }
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 0) {
    qtyRef.value = 0
    pctRef.value = 0
    textRef.value = '0'
    syncInputDomValue(event, '0')
    return
  }
  const effectiveCap = stepDownToCap(cap, cap)
  if (parsed > effectiveCap + 1e-12) {
    const nextText = formatInputQty(effectiveCap)
    qtyRef.value = effectiveCap
    pctRef.value = 100
    textRef.value = nextText
    syncInputDomValue(event, nextText)
    return
  }
  const clamped = Math.min(effectiveCap, parsed)
  qtyRef.value = clamped
  pctRef.value = effectiveCap > 1e-8 ? Math.min(100, Math.max(0, (clamped / effectiveCap) * 100)) : 0
}

const normalizeClampedQty = (
  cap: number,
  enabled: boolean,
  qtyRef: { value: number },
  pctRef: { value: number },
  textRef: { value: string }
) => {
  if (!enabled || cap <= 1e-8) {
    qtyRef.value = 0
    pctRef.value = 0
    textRef.value = '0'
    return
  }
  const effectiveCap = stepDownToCap(cap, cap)
  const clamped = stepDownToCap(qtyRef.value, effectiveCap)
  qtyRef.value = clamped
  pctRef.value = effectiveCap > 1e-8 ? Math.min(100, Math.max(0, (clamped / effectiveCap) * 100)) : 0
  textRef.value = formatInputQty(clamped)
}

const onAutoSliderInput = () => applyAutoSellPercent(autoSellPct.value)
const onAutoQtyInput = (event: Event) => handleClampedQtyInput(event, maxAutoQty.value, hasSellableAutoQty.value, autoSellQty, autoSellPct, autoSellQtyText)
const normalizeAutoQtyInput = () => normalizeClampedQty(maxAutoQty.value, hasSellableAutoQty.value, autoSellQty, autoSellPct, autoSellQtyText)
const onMarketSliderInput = () => applyMarketSellPercent(marketSellPct.value)
const onMarketQtyInput = (event: Event) => handleClampedQtyInput(event, props.block.qty, true, marketSellQty, marketSellPct, marketSellQtyText)
const normalizeMarketQtyInput = () => normalizeClampedQty(props.block.qty, true, marketSellQty, marketSellPct, marketSellQtyText)

watch(
  [() => props.block.qty, () => props.instrumentRules?.qtyStep],
  ([nextQty]) => {
    const raw = marketSellPct.value >= 100 ? nextQty : nextQty * (marketSellPct.value / 100)
    const nextMarket = stepDownToCap(raw, nextQty)
    marketSellQty.value = nextMarket
    marketSellQtyText.value = formatInputQty(nextMarket)
  },
  { immediate: true }
)

watch(
  [maxAutoQty, hasSellableAutoQty, () => props.instrumentRules?.qtyStep],
  ([nextMax, nextSellable], prev) => {
    const prevMax = prev?.[0]
    const prevSellable = prev?.[1]
    if (!nextSellable || nextMax <= 1e-8) {
      autoSellQty.value = 0
      autoSellPct.value = 0
      autoSellQtyText.value = '0'
      return
    }
    const effectiveMax = stepDownToCap(nextMax, nextMax)
    if (
      prevMax === undefined
      || prevMax <= 1e-8
      || prevSellable === false
      || autoSellPct.value >= 100
      || autoSellQty.value > effectiveMax + 1e-12
      || (props.expanded && nextMax < prevMax - 1e-8)
    ) {
      applyAutoSellPercent(100)
      return
    }
    const clamped = stepDownToCap(autoSellQty.value, effectiveMax)
    autoSellQty.value = clamped
    autoSellPct.value = effectiveMax > 1e-8 ? Math.min(100, Math.max(1, (clamped / effectiveMax) * 100)) : 0
    autoSellQtyText.value = formatInputQty(clamped)
  },
  { immediate: true }
)

const estimatedAutoUsdt = computed(() => {
  const price = props.currentPrice > 0 ? props.currentPrice : props.block.entryPrice
  return autoSellQty.value * price
})

const estimatedMarketUsdt = computed(() => {
  const price = props.currentPrice > 0 ? props.currentPrice : props.block.entryPrice
  return marketSellQty.value * price
})

const targetSellPrice = computed(() => calculateTargetPrice(props.block.entryPrice, Number(profitPct.value) || 0))

const isProfitPctValid = computed(() => {
  const pct = Number(profitPct.value)
  return Number.isFinite(pct) && pct > 0 && pct <= 10_000
})

const isTrailPctInvalid = computed(() => {
  if (autoMode.value !== 'trailing') return false
  if (trailStrategy.value === 'atr') return false
  const trail = Number(trailPct.value)
  return !Number.isFinite(trail) || trail < 0.2 || trail > 30
})

const isAutoTargetAlreadyReached = computed(() => {
  return autoMode.value === 'auto' && props.currentPrice > 0 && targetSellPrice.value <= props.currentPrice
})

const isTrailingInstantArm = computed(() => {
  return autoMode.value === 'trailing' && props.currentPrice > 0 && targetSellPrice.value <= props.currentPrice
})

const estimatedTargetProfitUsd = computed(() => {
  return Math.max(0, (targetSellPrice.value - props.block.entryPrice) * autoSellQty.value)
})

const validateSellAmount = (qty: number, unitPrice: number, market = true) => {
  const rules = props.instrumentRules
  if (!rules || qty <= 0) return ''
  const effectiveQty = floorToStep(qty)
  if (effectiveQty <= 0) {
    return `Ниже шага биржи: шаг ${rules.qtyStep} ${props.baseCoin}`
  }
  if (rules.minOrderQty > 0 && effectiveQty < rules.minOrderQty) {
    return `Ниже минимума биржи: мин. ${formatQty(rules.minOrderQty)} ${props.baseCoin}`
  }
  const max = market ? rules.maxMarketOrderQty ?? rules.maxOrderQty : rules.maxOrderQty
  if (max > 0 && effectiveQty > max) return `Максимум за ордер · ${formatQty(max)} ${props.baseCoin}`
  const usdtValue = unitPrice > 0 ? effectiveQty * unitPrice : 0
  if (rules.minOrderAmt > 0 && usdtValue > 0 && usdtValue < rules.minOrderAmt) {
    return `Ниже минимума биржи: мин. $${trimFixed(rules.minOrderAmt, 2)}`
  }
  return ''
}

const effectiveMarketSellQty = computed(() => {
  const raw = Math.min(props.block.qty, Math.max(0, marketSellQty.value))
  if (raw <= 0) return 0
  return Math.min(props.block.qty, floorToStep(raw) || raw)
})

const emergencyCancelPlan = computed(() => {
  return planEmergencySellCancellations({
    blockQty: props.block.qty,
    entryPrice: props.block.entryPrice,
    sellQty: effectiveMarketSellQty.value,
    qtyStep: props.instrumentRules?.qtyStep,
    linkedOrders: linkedOrders.value.map(o => ({
      id: o.id,
      qty: o.qty,
      allocatedQty: props.coverage?.linkedOrderAllocations?.[o.id],
      price: o.price,
    })),
    activeTriggers: activeServerRules.value.map(r => ({
      id: r.id,
      qty: r.qty,
      targetPrice: r.targetPrice,
      armed: r.armed,
    })),
  })
})

const emergencyCancelNotice = computed(() => {
  const plan = emergencyCancelPlan.value
  const orderCount = plan.orderIdsToCancel.length
  const triggerCount = plan.triggerIdsToCancel.length
  if (orderCount === 0 && triggerCount === 0) return ''
  const parts: string[] = []
  if (orderCount > 0) parts.push(`Снимет лимитки (${orderCount})`)
  if (triggerCount > 0) parts.push('После исполнения пересчитает триггеры')
  return parts.join(' · ')
})

const marketSellBlocking = computed(() => {
  const price = props.currentPrice > 0 ? props.currentPrice : props.block.entryPrice
  return validateSellAmount(marketSellQty.value, price)
})

const marketValidationWarning = computed(() => {
  if (marketSellBlocking.value) return marketSellBlocking.value
  if (
    typeof props.availableBaseBalance === 'number'
    && props.availableBaseBalance >= 0
    && marketSellQty.value > props.availableBaseBalance + emergencyCancelPlan.value.cancelledLimitQty + 1e-8
  ) {
    if (emergencyCancelPlan.value.cancelledLimitQty > 1e-8) {
      const unlockable = props.availableBaseBalance + emergencyCancelPlan.value.cancelledLimitQty
      return `Внимание: доступно после снятия ${formatQty(unlockable)} ${props.baseCoin}`
    }
    return `Внимание: свободный баланс ${formatQty(props.availableBaseBalance)} ${props.baseCoin}`
  }
  return ''
})

const autoSellBlocking = computed(() => {
  if (!hasSellableAutoQty.value) {
    return isFreeDustOnly.value
      ? `Остаток ${formatQty(maxAutoQty.value)} ${props.baseCoin} меньше шага биржи`
      : 'Весь объём блока распределён — сними ордер или триггер выше'
  }
  const freeTolerance = Math.max(1e-8, Math.abs(maxAutoQty.value) * 1e-9)
  if (autoSellQty.value > maxAutoQty.value + freeTolerance) {
    return `Превышает свободный остаток блока (${formatQty(maxAutoQty.value)} ${props.baseCoin})`
  }
  const effectivePrice = autoMode.value === 'trailing'
    ? targetSellPrice.value * (1 - Math.max(0.2, Math.min(30, effectiveTrailingPct.value || 1.5)) / 100)
    : targetSellPrice.value
  if (autoMode.value === 'limit') return validateSellAmount(autoSellQty.value, effectivePrice, false)
  return validateSellAmount(autoSellQty.value, props.currentPrice) || validateSellAmount(autoSellQty.value, effectivePrice)
})

const autoValidationWarning = computed(() => {
  if (autoSellBlocking.value) return autoSellBlocking.value
  if (
    typeof props.availableBaseBalance === 'number'
    && props.availableBaseBalance >= 0
    && autoSellQty.value > props.availableBaseBalance + 1e-8
  ) {
    return `Внимание: свободный баланс ${formatQty(props.availableBaseBalance)} ${props.baseCoin}`
  }
  return ''
})

const autoTriggerBadge = computed(() => {
  const list = autoOnlyRules.value
  if (list.length === 0) return ''
  if (list.length === 1) return `AUTO +${trimFixed(list[0]!.profitPct, 1)}%`
  return `AUTO ×${list.length}`
})

const autoTriggerBadgeTitle = computed(() => {
  return autoOnlyRules.value
    .map(r => `Авто ${formatQty(r.qty)} @ ${formatPrice(r.targetPrice)} (+${trimFixed(r.profitPct, 1)}%)`)
    .join(' · ')
})

const trailingTriggerBadge = computed(() => {
  const list = trailingOnlyRules.value
  if (list.length === 0) return ''
  if (hasArmedTrailing.value) return list.length > 1 ? `TRL ★×${list.length}` : 'TRL ★'
  if (list.length === 1) return `TRL +${trimFixed(list[0]!.profitPct, 1)}%`
  return `TRL ×${list.length}`
})

const trailingTriggerBadgeTitle = computed(() => {
  return trailingOnlyRules.value
    .map(r => r.armed
      ? `Трейлинг активен ${formatQty(r.qty)}: стоп @ ${formatPrice(r.trailStopPrice ?? 0)} (−${trimFixed(r.trailPct ?? 1.5, 2)}%)`
      : `Трейлинг ${formatQty(r.qty)}: +${trimFixed(r.profitPct, 1)}%, откат −${trimFixed(r.trailPct ?? 1.5, 2)}%`)
    .join(' · ')
})

const applyBtnClass = computed(() => {
  if (autoMode.value === 'trailing') return 'is-trail-mode'
  return autoMode.value === 'auto' ? 'is-auto-mode' : 'is-limit-mode'
})

watch(
  () => props.expanded,
  (isOpen) => {
    if (!isOpen) {
      editingTrailRuleId.value = null
      resetRebalanceDraft()
      return
    }
    applyAutoSellPercent(100)
    applyMarketSellPercent(100)
    if (props.block.pnlPct > 0) {
      const safeDefault = Math.max(3, Math.ceil(props.block.pnlPct) + 1)
      if (profitPct.value <= props.block.pnlPct) {
        profitPct.value = safeDefault
      }
    }
  }
)

watch(activeServerRules, (rules) => {
  if (editingTrailRuleId.value && !rules.some(r => r.id === editingTrailRuleId.value && r.mode === 'trailing')) {
    editingTrailRuleId.value = null
  }
})

const rebalanceLegSignature = computed(() => {
  const ordSig = linkedOrders.value.map(o => `${o.id}:${o.qty}`).join(',')
  const trgSig = activeServerRules.value.map(r => `${r.id}:${r.qty}:${r.mode}`).join(',')
  return `${props.block.id}|${props.block.qty}|${ordSig}|${trgSig}`
})

watch(rebalanceLegSignature, () => {
  if (activeRebalanceHandle.value === null) {
    resetRebalanceDraft()
  }
})

const handleMarketSell = () => {
  if (marketSellQty.value <= 0 || marketSellBlocking.value) return
  emit('market-sell', { block: props.block, qty: marketSellQty.value })
}

const handleAutoSellApply = () => {
  const pct = Number(profitPct.value)
  if (
    !hasSellableAutoQty.value
    || autoSellQty.value <= 0
    || !isProfitPctValid.value
    || isTrailPctInvalid.value
    || isAutoTargetAlreadyReached.value
    || autoSellBlocking.value
  ) return
  emit('apply-auto-sell', {
    block: props.block,
    mode: autoMode.value,
    profitPct: pct,
    trailPct: autoMode.value === 'trailing' ? effectiveTrailingPct.value : undefined,
    trailStrategy: autoMode.value === 'trailing' ? trailStrategy.value : undefined,
    atrPreset: autoMode.value === 'trailing' && trailStrategy.value === 'atr' ? atrPreset.value : undefined,
    qty: autoSellQty.value,
    targetPrice: targetSellPrice.value,
  })
}
</script>

<style scoped>
.buy-block-root {
  position: relative;
  width: 100%;
  pointer-events: auto;
}

.buy-block-root.is-expanded {
  z-index: 45;
}

.buy-block-root.is-drag-source {
  opacity: 0.55;
}

.buy-block-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 5px 0 3px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-left-width: 3px;
  background: rgba(20, 23, 28, 0.96);
  cursor: pointer;
  overflow: hidden;
  transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease;
}

.buy-block-bar > :not(.coverage-bg-track):not(.coverage-bottom-strip) {
  position: relative;
  z-index: 2;
}

.buy-block-bar.is-fully-ordered {
  border-color: rgba(245, 158, 11, 0.34);
}

.coverage-bg-track {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: flex;
  pointer-events: none;
}

.coverage-bg-limit {
  height: 100%;
  background: rgba(245, 158, 11, 0.13);
  transition: width 220ms ease;
}

.coverage-bg-trigger {
  height: 100%;
  background: rgba(168, 85, 247, 0.14);
  transition: width 220ms ease;
}

.coverage-bottom-strip {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 1;
  display: flex;
  height: 2px;
  pointer-events: none;
}

.coverage-strip-limit {
  height: 100%;
  background: rgba(245, 158, 11, 0.85);
  transition: width 220ms ease;
}

.coverage-strip-trigger {
  height: 100%;
  background: rgba(168, 85, 247, 0.85);
  transition: width 220ms ease;
}

.coverage-drawer-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 7px;
  border-radius: 6px;
  border: 1px solid rgba(245, 158, 11, 0.25);
  background: rgba(245, 158, 11, 0.06);
}

.coverage-drawer-box.is-overallocated {
  border-color: rgba(246, 70, 93, 0.55);
  background: rgba(246, 70, 93, 0.1);
}

.coverage-drawer-box.is-overallocated .coverage-drawer-text strong {
  color: #fda4af;
}

.coverage-over-label {
  font-size: 9px;
  font-weight: 700;
  color: #f6465d;
}

.coverage-over-hint {
  margin: 0;
  font-size: 8.5px;
  line-height: 1.3;
  color: #fda4af;
}

.buy-block-pill.is-overallocated {
  border: 1px solid rgba(246, 70, 93, 0.78);
  color: #fda4af;
}

.coverage-drawer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 6px;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.coverage-drawer-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-text-dim);
}

.coverage-drawer-text strong {
  color: #fcd34d;
}

.coverage-free-btn {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid rgba(32, 178, 108, 0.45);
  background: rgba(32, 178, 108, 0.14);
  color: var(--color-brand-green);
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
}

.coverage-free-btn:hover {
  background: rgba(32, 178, 108, 0.26);
}

.coverage-done-label {
  flex-shrink: 0;
  font-size: 9px;
  font-weight: 700;
  color: #fbbf24;
}

.coverage-drawer-bar {
  display: flex;
  height: 4px;
  width: 100%;
  border-radius: 9999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
}

.coverage-strip-auto {
  height: 100%;
  background: #3b82f6;
}

.coverage-slider {
  position: relative;
  display: flex;
  align-items: center;
  height: 18px;
  margin: 0 5px;
  width: calc(100% - 10px);
  touch-action: none;
  user-select: none;
}

.coverage-slider-track {
  position: relative;
  height: 8px;
  width: 100%;
  border-radius: 9999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.coverage-slider-seg {
  position: absolute;
  top: 0;
  bottom: 0;
  transition: left 60ms linear, width 60ms linear;
}

.coverage-slider.is-dragging .coverage-slider-seg {
  transition: none;
}

.coverage-slider-seg.is-limit {
  background: linear-gradient(90deg, #d97706, #f59e0b);
}

.coverage-slider-seg.is-auto {
  background: linear-gradient(90deg, #2563eb, #3b82f6);
}

.coverage-slider-seg.is-trailing {
  background: linear-gradient(90deg, #9333ea, #a855f7);
}

.coverage-slider-handle {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 10px;
  height: 16px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid rgba(15, 18, 24, 0.9);
  background: #e2e8f0;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
  cursor: ew-resize;
  touch-action: none;
  transition: transform 100ms ease, background-color 100ms ease, box-shadow 100ms ease;
}

.coverage-slider-handle:hover,
.coverage-slider-handle.is-active {
  background: #ffffff;
  transform: translate(-50%, -50%) scale(1.08);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.24), 0 2px 6px rgba(0, 0, 0, 0.7);
}

.coverage-slider-handle:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.coverage-slider-handle:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.coverage-slider-grip {
  width: 2px;
  height: 8px;
  border-radius: 9999px;
  background: #334155;
}

.rebalance-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 6px;
  height: 20px;
}

.rebalance-summary {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 3px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.rebalance-chip {
  flex-shrink: 0;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 8.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
}

.rebalance-chip.is-limit {
  background: rgba(245, 158, 11, 0.18);
  color: #fbbf24;
}

.rebalance-chip.is-auto {
  background: rgba(59, 130, 246, 0.2);
  color: #93c5fd;
}

.rebalance-chip.is-trailing {
  background: rgba(168, 85, 247, 0.22);
  color: #d8b4fe;
}

.rebalance-chip.is-free {
  background: rgba(255, 255, 255, 0.08);
  color: var(--color-text-dim);
}

.rebalance-error-inline {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 8.5px;
  font-weight: 600;
  color: #fda4af;
}

.rebalance-actions {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  transition: opacity 100ms ease;
}

.rebalance-actions.is-hidden {
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
}

.rebalance-apply-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  border-radius: 4px;
  border: 1px solid rgba(32, 178, 108, 0.65);
  background: rgba(32, 178, 108, 0.24);
  color: #6ee7b7;
  cursor: pointer;
}

.rebalance-apply-btn:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.38);
  color: #ffffff;
}

.rebalance-apply-btn:focus-visible,
.rebalance-reset-btn:focus-visible {
  outline: 2px solid #6ee7b7;
  outline-offset: 1px;
}

.rebalance-apply-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.rebalance-reset-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--color-text-dim);
  cursor: pointer;
}

.rebalance-reset-btn:hover:not(:disabled) {
  border-color: rgba(246, 70, 93, 0.6);
  background: rgba(246, 70, 93, 0.2);
  color: #fda4af;
}

.leg-qty-old {
  opacity: 0.55;
  text-decoration: line-through;
}

.leg-qty-arrow {
  margin: 0 2px;
  opacity: 0.65;
}

.leg-qty-new {
  color: #6ee7b7;
}

.buy-block-root.is-profit .buy-block-bar {
  border-left-color: var(--color-brand-green);
}

.buy-block-root.is-loss .buy-block-bar {
  border-left-color: var(--color-brand-red);
}

.buy-block-root.is-origin-bot .buy-block-bar::after,
.buy-block-root.is-origin-mixed .buy-block-bar::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 2.5px;
  z-index: 3;
  pointer-events: none;
}

.buy-block-root.is-origin-bot .buy-block-bar::after {
  background: #22d3ee;
}

.buy-block-root.is-origin-mixed .buy-block-bar::after {
  background: #60a5fa;
}

.buy-block-root.is-selected .buy-block-bar,
.buy-block-root.is-drop-target .buy-block-bar {
  border-color: var(--color-brand-blue);
  background: rgba(59, 130, 246, 0.18);
  box-shadow: 0 0 0 1px rgba(59, 130, 246, 0.45);
}

.buy-block-root.is-linked-hover .buy-block-bar {
  border-color: #fbbf24;
  box-shadow: 0 0 10px rgba(245, 158, 11, 0.35);
}

.buy-block-root.is-expanded .buy-block-bar {
  border-color: rgba(255, 255, 255, 0.2);
  background: #1a1e24;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}

.buy-block-root.is-expand-up .buy-block-bar {
  border-radius: 0 0 5px 5px;
}

.buy-block-bar:hover {
  border-color: rgba(255, 255, 255, 0.22);
  background: #1b1f26;
}

.buy-block-grip {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 18px;
  flex-shrink: 0;
  color: rgba(255, 255, 255, 0.28);
  cursor: grab;
}

.buy-block-grip:hover {
  color: var(--color-brand-blue);
}

.buy-block-grip:active {
  cursor: grabbing;
}

.buy-block-check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(0, 0, 0, 0.3);
  color: #fff;
  cursor: pointer;
  transition: all 120ms ease;
}

.buy-block-check:hover {
  border-color: var(--color-brand-blue);
}

.buy-block-check.is-checked {
  border-color: var(--color-brand-blue);
  background: var(--color-brand-blue);
}

.buy-block-main {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}

.buy-block-left,
.buy-block-right {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.buy-block-price {
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.drawer-origin-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 4px;
  border-radius: 3px;
  border: 1px solid rgba(34, 211, 238, 0.45);
  background: rgba(6, 182, 212, 0.16);
  color: #67e8f9;
  font-size: 9px;
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
}

.drawer-origin-pill.is-mixed {
  border-style: dashed;
  border-color: rgba(96, 165, 250, 0.55);
  background: rgba(59, 130, 246, 0.14);
  color: #93c5fd;
}

.buy-block-qty {
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.buy-block-pnl {
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.buy-block-pill {
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 8px;
  font-weight: 800;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.buy-block-pill-merge {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}

.buy-block-pill-auto {
  background: rgba(59, 130, 246, 0.22);
  color: #60a5fa;
}

.buy-block-pill-trail {
  background: rgba(168, 85, 247, 0.24);
  color: #d8b4fe;
}

.buy-block-pill-trail-armed {
  background: rgba(32, 178, 108, 0.28);
  color: #6ee7b7;
}

.buy-block-drawer {
  position: absolute;
  left: 0;
  right: 0;
  top: 100%;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 7px 8px;
  max-height: min(560px, 76dvh);
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-top: none;
  border-radius: 0 0 8px 8px;
  background: #14171c;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
}

.buy-block-root.is-expand-up .buy-block-drawer {
  top: auto;
  bottom: 100%;
  border-top: 1px solid rgba(255, 255, 255, 0.16);
  border-bottom: none;
  border-radius: 8px 8px 0 0;
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.drawer-metrics {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  flex-wrap: nowrap;
  white-space: nowrap;
  overflow: hidden;
  gap: 4px;
  font-size: 10px;
  color: var(--color-text-dim);
  font-variant-numeric: tabular-nums;
}

.drawer-metric {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.drawer-metric-pnl {
  flex-shrink: 0;
  overflow: visible;
}

.drawer-metrics strong {
  color: var(--color-text-primary);
}

.drawer-metrics .text-brand-green strong {
  color: var(--color-brand-green);
}

.drawer-metrics .text-brand-red strong {
  color: var(--color-brand-red);
}

.drawer-sep {
  flex-shrink: 0;
  opacity: 0.4;
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 4px;
}

.drawer-unmerge-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  background: rgba(59, 130, 246, 0.14);
  color: #93c5fd;
  cursor: pointer;
}

.drawer-unmerge-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.drawer-unmerge-btn:hover:not(:disabled) {
  background: rgba(59, 130, 246, 0.25);
}

.drawer-unmerge-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.drawer-close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  color: var(--color-text-dim);
  cursor: pointer;
}

.drawer-close-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--color-text-primary);
}

.drawer-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.auto-section {
  padding-top: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.auto-exhausted-badge {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(245, 158, 11, 0.14);
  color: #fbbf24;
  font-size: 8.5px;
  font-weight: 700;
}

.auto-exhausted-note {
  margin: 0;
  font-size: 9px;
  line-height: 1.35;
  color: var(--color-text-muted);
}

.emergency-section {
  padding: 6px 7px;
  border-radius: 6px;
  border: 1px solid rgba(246, 70, 93, 0.28);
  background: rgba(246, 70, 93, 0.06);
}

.emergency-label {
  color: #fda4af;
}

.emergency-cancel-notice {
  margin: 0;
  font-size: 9px;
  font-weight: 600;
  line-height: 1.3;
  color: #fda4af;
}

.drawer-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.drawer-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.drawer-sublabel {
  font-size: 9.5px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.drawer-hint {
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
}

.volume-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.volume-slider {
  flex: 1 1 auto;
  height: 4px;
  accent-color: var(--color-brand-green);
  cursor: pointer;
}

.volume-slider.is-danger {
  accent-color: var(--color-brand-red);
}

.volume-slider:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.volume-input-wrap {
  display: flex;
  align-items: center;
  gap: 3px;
  width: 102px;
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid var(--color-border-hover);
  background: var(--color-bg-base);
}

.volume-input-wrap.is-danger {
  border-color: rgba(246, 70, 93, 0.38);
}

.volume-input-wrap:focus-within {
  border-color: rgba(59, 130, 246, 0.7);
}

.volume-input-wrap.is-danger:focus-within {
  border-color: rgba(246, 70, 93, 0.78);
}

.volume-input {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
  text-align: right;
}

.volume-input:disabled {
  cursor: not-allowed;
}

.volume-unit {
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
}

.quick-chips {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.quick-chip {
  height: 20px;
  border-radius: 4px;
  border: 1px solid var(--color-border-subtle);
  background: rgba(255, 255, 255, 0.03);
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
  transition: all 120ms ease;
}

.quick-chip:hover:not(:disabled) {
  border-color: var(--color-border-hover);
  color: var(--color-text-primary);
}

.quick-chip:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.quick-chip.is-active {
  border-color: rgba(32, 178, 108, 0.55);
  background: rgba(32, 178, 108, 0.16);
  color: var(--color-brand-green);
}

.quick-chip.is-danger.is-active {
  border-color: rgba(246, 70, 93, 0.6);
  background: rgba(246, 70, 93, 0.18);
  color: #fda4af;
}

.validation-warn {
  margin: 0;
  font-size: 9px;
  font-weight: 600;
  color: #fbbf24;
}

.market-sell-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 28px;
  border-radius: 6px;
  background: var(--color-brand-red);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  transition: filter 140ms ease, opacity 140ms ease;
}

.market-sell-btn:hover:not(:disabled) {
  filter: brightness(1.08);
}

.market-sell-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.mode-toggle {
  display: flex;
  padding: 2px;
  border-radius: 5px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-base);
  gap: 2px;
}

.mode-btn {
  padding: 2px 5px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
  transition: all 120ms ease;
}

.mode-btn.is-active {
  background: rgba(255, 255, 255, 0.14);
  color: var(--color-text-primary);
}

.mode-btn.is-active.is-atr-mode {
  background: rgba(168, 85, 247, 0.3);
  color: #f3e8ff;
}

.trail-strategy-row {
  margin-top: 1px;
}

.atr-preset-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.atr-preset-btn {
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
  transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
}

.atr-preset-btn strong {
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.atr-preset-btn:hover {
  border-color: rgba(168, 85, 247, 0.5);
  color: var(--color-text-primary);
}

.atr-preset-btn:focus-visible,
.mode-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.atr-preset-btn.is-active {
  border-color: rgba(168, 85, 247, 0.65);
  background: rgba(168, 85, 247, 0.2);
  color: #e9d5ff;
}

.atr-preset-btn.is-active strong {
  color: #f3e8ff;
}

.profit-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.profit-input-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 72px;
  padding: 3px 6px;
  border-radius: 5px;
  border: 1px solid var(--color-border-hover);
  background: var(--color-bg-base);
}

.profit-input-wrap:focus-within {
  border-color: var(--color-brand-green);
}

.buy-block-bar:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.profit-prefix,
.profit-suffix {
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-dim);
}

.profit-input {
  width: 100%;
  min-width: 0;
  background: transparent;
  border: none;
  outline: none;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
  text-align: center;
}

.profit-chips {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.trail-armed-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px;
  border-radius: 5px;
  border: 1px solid rgba(32, 178, 108, 0.35);
  background: rgba(32, 178, 108, 0.1);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
}

.trail-armed-box strong {
  color: var(--color-text-primary);
}

.target-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
}

.target-preview strong {
  color: var(--color-text-primary);
}

.target-preview .text-brand-green strong {
  color: var(--color-brand-green);
}

.auto-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}

.auto-apply-btn {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 26px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
  transition: filter 140ms ease, opacity 140ms ease;
}

.auto-apply-btn.is-limit-mode {
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.16);
  color: #fbbf24;
}

.auto-apply-btn.is-auto-mode {
  border: 1px solid rgba(59, 130, 246, 0.45);
  background: rgba(59, 130, 246, 0.18);
  color: #93c5fd;
}

.auto-apply-btn.is-trail-mode {
  border: 1px solid rgba(168, 85, 247, 0.48);
  background: rgba(168, 85, 247, 0.18);
  color: #e9d5ff;
}

.auto-apply-btn:hover:not(:disabled) {
  filter: brightness(1.15);
}

.auto-apply-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.auto-note {
  margin: 0;
  font-size: 9px;
  color: var(--color-text-muted);
}

.auto-note.is-warn {
  color: #fbbf24;
}

.active-legs-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  max-height: 92px;
  overflow-y: auto;
}

.active-legs-list.is-editing {
  max-height: 195px;
}

.active-leg-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.active-leg-row {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
}

.leg-trail-btn {
  flex-shrink: 0;
  padding: 0 4px;
  height: 15px;
  border-radius: 3px;
  border: 1px solid rgba(168, 85, 247, 0.45);
  background: rgba(168, 85, 247, 0.16);
  color: #e9d5ff;
  font-size: 8.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.leg-trail-btn:hover,
.leg-trail-btn.is-editing {
  border-color: rgba(168, 85, 247, 0.85);
  background: rgba(168, 85, 247, 0.34);
  color: #fff;
}

.leg-trail-btn.is-armed {
  border-color: rgba(32, 178, 108, 0.5);
  background: rgba(32, 178, 108, 0.16);
  color: #6ee7b7;
}

.leg-trail-btn.is-armed:hover,
.leg-trail-btn.is-armed.is-editing {
  border-color: rgba(32, 178, 108, 0.9);
  background: rgba(32, 178, 108, 0.34);
  color: #ecfdf5;
}

.leg-trail-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.leg-trail-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.leg-tag {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 8px;
  font-weight: 800;
  line-height: 14px;
}

.leg-tag.is-limit {
  background: rgba(245, 158, 11, 0.2);
  color: #fbbf24;
}

.leg-tag.is-auto {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}

.leg-tag.is-trail {
  background: rgba(168, 85, 247, 0.24);
  color: #e9d5ff;
}

.leg-tag.is-armed {
  background: rgba(32, 178, 108, 0.26);
  color: #6ee7b7;
}

.leg-detail {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.leg-detail strong {
  color: var(--color-text-primary);
}

.leg-profit {
  flex-shrink: 0;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.leg-arm-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  border-radius: 4px;
  border: 1px solid rgba(32, 178, 108, 0.45);
  background: rgba(32, 178, 108, 0.14);
  color: #6ee7b7;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.leg-arm-btn:hover:not(:disabled) {
  border-color: rgba(32, 178, 108, 0.9);
  background: rgba(32, 178, 108, 0.34);
  color: #ecfdf5;
}

.leg-arm-btn:focus-visible {
  outline: 2px solid #6ee7b7;
  outline-offset: 1px;
}

.leg-arm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.leg-cancel-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  border-radius: 4px;
  color: var(--color-text-dim);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.leg-cancel-btn:hover:not(:disabled) {
  background: rgba(246, 70, 93, 0.2);
  color: var(--color-brand-red);
}

.leg-cancel-btn:disabled {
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
