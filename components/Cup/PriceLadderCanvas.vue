<template>
  <div class="ladder-shell">
    <!-- Dedicated non-overlapping top toolbar strip above the price ladder canvas -->
    <div class="ladder-topbar" @pointerdown.stop @wheel.passive.stop>
      <div class="ladder-toolbar">
        <button type="button" class="tool-btn tool-btn-buy" title="Поставить Buy ордер или сетку (B)" @click="openBuyFromToolbar">
          <LucidePlus class="w-3 h-3" />
          <span>Buy</span>
        </button>
        <button type="button" class="tool-btn" title="Приблизить шкалу (+)" @click="zoomIn">
          <LucideZoomIn class="w-3 h-3" />
        </button>
        <button type="button" class="tool-btn" title="Отдалить шкалу (−)" @click="zoomOut">
          <LucideZoomOut class="w-3 h-3" />
        </button>
        <button type="button" class="tool-btn" title="Центрировать на текущей цене (C / 0)" @click="resetViewport">
          <LucideCrosshair class="w-3 h-3" />
        </button>
        <button
          type="button"
          class="tool-btn"
          :class="{ 'is-filtered': hiddenLayersCount > 0 || showLayersMenu }"
          title="Показать / скрыть слои на стакане"
          @click="toggleLayersMenu">
          <LucideLayers class="w-3 h-3" />
          <span v-if="hiddenLayersCount > 0" class="layers-count">{{ visibleLayersCount }}/{{ TOTAL_LAYERS }}</span>
        </button>
      </div>

      <div v-if="loading" class="ladder-topbar-loading">
        <LucideLoader2 class="w-3 h-3 animate-spin" />
        <span>Загрузка...</span>
      </div>

      <!-- Floating Layers Visibility Popover (ZERO layout shift) -->
      <div
        v-if="showLayersMenu"
        class="ladder-layers-popover"
        @pointerdown.stop
        @wheel.passive.stop>
        <div class="layers-header">
          <span>Отображение на стакане</span>
          <button
            v-if="hiddenLayersCount > 0"
            type="button"
            class="layers-reset-btn"
            @click="showAllLayers">
            Все
          </button>
        </div>

        <button
          v-for="item in layerOptions"
          :key="item.key"
          type="button"
          class="layer-toggle-row"
          :class="{ 'is-off': !layers[item.key] }"
          @click="toggleLayer(item.key)">
          <span class="layer-left">
            <span class="layer-dot" :class="item.dotClass" />
            <span class="layer-name">{{ item.label }}</span>
          </span>
          <span class="layer-right">
            <span class="layer-badge">{{ item.count }}</span>
            <span class="layer-switch" :class="{ 'is-on': layers[item.key] }">
              <span class="layer-knob" />
            </span>
          </span>
        </button>
      </div>
    </div>

    <div
      ref="canvasRef"
      class="ladder-canvas"
      :class="{
        'is-dragging': isDragging || Boolean(draggingOrder) || Boolean(draggingTrigger) || Boolean(draggingMergeBlockId),
        'is-axis-zooming': Boolean(draggingAxisZoom),
        'is-block-hovering': Boolean(hoveredBlockId),
      }"
      @wheel.prevent="onWheel"
      @pointerdown="onPointerDown"
      @pointerenter="syncCanvasRect"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerLeave">
    <!-- Background vertical gridlines -->
    <div class="ladder-vgrid" aria-hidden="true">
      <div v-for="col in 4" :key="col" class="ladder-vgrid-line" />
    </div>

    <!-- Horizontal gridlines & right-side price axis -->
    <div class="ladder-hgrid" aria-hidden="true">
      <div
        v-for="tick in priceTicks"
        :key="tick.price"
        class="ladder-tick-row"
        :style="{ top: `${tick.yPct}%` }">
        <div class="ladder-hline" />
        <div class="ladder-axis-label">{{ formatAxisPrice(tick.price) }}</div>
      </div>
    </div>

    <!-- Right price axis divider & TradingView-style vertical drag-to-zoom zone -->
    <div class="ladder-axis-divider" aria-hidden="true" />
    <div
      class="ladder-axis-zoom-zone"
      title="Потяни вверх/вниз для масштаба шкалы · Двойной клик — купить по цене"
      @mouseenter="isHoveringAxis = true"
      @mouseleave="isHoveringAxis = false"
      @pointerdown.stop="startAxisZoom" />

    <!-- Overall Break-Even (BE) line on the price scale -->
    <div
      v-if="layers.beLine && breakEvenPrice && breakEvenPrice > 0 && isPriceInView(breakEvenPrice)"
      class="ladder-be-row"
      :style="{ top: `${priceToPercentY(breakEvenPrice, viewport.minPrice, viewport.maxPrice)}%` }"
      title="Общая цена безубыточности (BE) по открытой позиции">
      <div class="ladder-be-line" />
      <span v-if="!isYBlockedByBlock((priceToPercentY(breakEvenPrice, viewport.minPrice, viewport.maxPrice) / 100) * canvasHeight)" class="ladder-be-pill">BE</span>
      <div class="ladder-be-axis">{{ formatAxisPrice(breakEvenPrice) }}</div>
    </div>

    <!-- Simulated New Break-Even (NEW BE) line while + Buy / Grid Buy is open -->
    <div
      v-if="simulatedBePrice && simulatedBePrice > 0 && isPriceInView(simulatedBePrice)"
      class="ladder-sim-be-row"
      :style="{ top: `${priceToPercentY(simulatedBePrice, viewport.minPrice, viewport.maxPrice)}%` }"
      title="Прогнозируемая цена безубыточности после исполнения покупки / сетки">
      <div class="ladder-sim-be-line" />
      <span class="ladder-sim-be-pill">NEW BE{{ simulatedBeDeltaLabel }}</span>
      <div class="ladder-sim-be-axis">{{ formatAxisPrice(simulatedBePrice) }}</div>
    </div>

    <!-- Grid Buy live preview lines (when QuickBuyBar is in Grid mode) -->
    <div
      v-for="level in visibleGridPreviewLevels"
      :key="`grid-prev-${level.index}`"
      class="ladder-grid-preview"
      :style="{ top: `${priceToPercentY(level.price, viewport.minPrice, viewport.maxPrice)}%` }">
      <div class="ladder-grid-line" />
      <span class="ladder-grid-pill">GRID #{{ level.index }} · ${{ trimFixed(level.usdt, 0) }}</span>
      <div class="ladder-grid-axis">{{ formatAxisPrice(level.price) }}</div>
    </div>

    <!-- Drag-to-Merge live weighted-average preview line -->
    <div
      v-if="dragMergePreviewPrice > 0 && isPriceInView(dragMergePreviewPrice)"
      class="ladder-merge-preview"
      :style="{ top: `${priceToPercentY(dragMergePreviewPrice, viewport.minPrice, viewport.maxPrice)}%` }">
      <div class="ladder-merge-preview-line" />
      <span class="ladder-merge-preview-pill">Ср. после объединения</span>
      <div class="ladder-merge-preview-axis">{{ formatAxisPrice(dragMergePreviewPrice) }}</div>
    </div>

    <!-- Trailing bounce/pullback execution preview line while hovering or dragging an unarmed TRL trigger -->
    <div
      v-if="trailStopPreview"
      class="ladder-trail-preview"
      :style="{ top: `${trailStopPreview.stopYPct}%` }"
      aria-hidden="true">
      <div class="ladder-trail-preview-line" />
      <span v-if="trailStopPreview.showPill" class="ladder-trail-preview-pill">{{ trailStopPreview.pillLabel }}</span>
      <div class="ladder-trail-preview-axis">{{ formatAxisPrice(trailStopPreview.stopPrice) }}</div>
    </div>

    <!-- Hover crosshair + quick Buy-at-price hint -->
    <div
      v-if="hoverPrice !== null && canShowCrosshair"
      class="ladder-crosshair"
      :style="{ top: `${hoverYPct}%` }">
      <div class="ladder-crosshair-line" />
      <span class="ladder-crosshair-hint">+ Buy</span>
      <div class="ladder-crosshair-axis">{{ formatAxisPrice(hoverPrice) }}</div>
    </div>

    <!-- Live Current Price Line (GPU-composited transform) -->
    <div
      v-if="currentPrice > 0 && isCurrentPriceInView"
      class="ladder-live-row"
      :style="{ transform: `translate3d(0, calc(${currentPriceYPx}px - 50%), 0)` }">
      <div class="ladder-live-line" />
      <div v-if="!isYBlockedByBlock(currentPriceYPx)" class="ladder-live-pair-pill">{{ symbolLabel }} Spot</div>
      <div class="ladder-live-price-pill">{{ formatAxisPrice(currentPrice) }}</div>
    </div>

    <!-- Out-of-view current price jump indicator -->
    <button
      v-else-if="currentPrice > 0"
      type="button"
      class="ladder-offscreen-price"
      :class="currentPriceYPct < 0 ? 'is-top' : 'is-bottom'"
      title="Перейти к текущей цене (масштаб сохранится)"
      @pointerdown.stop
      @click.stop="centerOnCurrentPrice">
      <span>{{ currentPriceYPct < 0 ? '↑' : '↓' }} {{ symbolLabel }} {{ formatAxisPrice(currentPrice) }}</span>
    </button>

    <!-- Active Server Auto-Trigger, Trailing Sell & Trailing Buy lines (coincident armed stops grouped cleanly) -->
    <template v-if="layers.triggers">
      <div
        v-for="group in visibleServerTriggerGroups"
        :key="`auto-line-${group.key}`"
        class="ladder-auto-target"
        :class="{
          'is-trailing': group.mode === 'trailing',
          'is-buy-trailing': group.mode === 'trailing_buy',
          'is-armed': group.armed,
          'is-trigger-dragging': isTriggerGroupDragging(group),
          'is-trigger-invalid': Boolean(getGroupInvalidReason(group)),
          'is-trigger-highlighted': isTriggerGroupHighlighted(group),
          'is-trigger-hovered': hoveredTriggerId === group.key,
          'is-group-expanded': expandedTriggerGroupKey === group.key,
        }"
        :style="{ top: `${priceToPercentY(getGroupDisplayPrice(group), viewport.minPrice, viewport.maxPrice)}%` }"
        @pointerdown.stop>
        <div class="ladder-auto-line" />
        <div
          v-if="shouldShowTriggerGroupBadge(group)"
          class="ladder-auto-badge"
          :class="{
            'is-draggable': group.rules.length === 1 && isTriggerDraggable(group.rules[0]!),
            'is-expandable': group.rules.length > 1 || (group.rules.length === 1 && group.armed && isTrailRule(group.rules[0]!) && Boolean(group.rules[0]!.id)),
          }"
          :title="getGroupTooltip(group)"
          @mouseenter="onTriggerHoverEnter(group.key)"
          @mouseleave="onTriggerHoverLeave(group.key)"
          @pointerdown.stop="group.rules.length === 1 ? startDragTrigger(group.rules[0]!, $event) : undefined"
          @click.stop="group.rules.length > 1 ? toggleTriggerGroupExpand(group.key) : (group.armed && isTrailRule(group.rules[0]!) && group.rules[0]!.id ? toggleSingleTrailEdit(group) : undefined)">
          <LucideGripVertical v-if="group.rules.length === 1 && isTriggerDraggable(group.rules[0]!)" class="w-2.5 h-2.5 opacity-60 shrink-0" />
          <span>{{ getGroupDisplayLabel(group) }}</span>
          <button
            v-if="group.rules.length === 1 && isTrailRule(group.rules[0]!) && !group.armed && group.rules[0]!.id && !isTriggerGroupDragging(group)"
            type="button"
            class="ladder-mini-arm"
            :disabled="updatingTrail || batchBusy || Boolean(busyBlockId) || !(currentPrice > 0)"
            :title="getArmRuleTooltip(group.rules[0]!)"
            :aria-label="group.mode === 'trailing_buy' ? 'Активировать трейл-покупку сейчас по текущей цене' : 'Активировать трейлинг сейчас по текущей цене'"
            @pointerdown.stop
            @click.stop="armAutoRuleFromLine(group.rules[0]!.id)">
            <LucidePlay class="w-2.5 h-2.5" aria-hidden="true" />
          </button>
          <button
            v-if="group.rules.length === 1 && isTrailRule(group.rules[0]!) && group.rules[0]!.id && !isTriggerGroupDragging(group)"
            type="button"
            class="ladder-trail-pct-btn"
            :class="{ 'is-active': expandedTriggerGroupKey === group.key }"
            :disabled="updatingTrail"
            :aria-expanded="expandedTriggerGroupKey === group.key"
            :title="group.mode === 'trailing_buy' ? 'Изменить объём, режим или % трейл-покупки' : 'Изменить режим или % трейлинг-стопа'"
            @pointerdown.stop
            @click.stop="toggleSingleTrailEdit(group)">
            {{ group.rules[0]!.trailStrategy === 'atr' ? 'ATR ' : '' }}{{ group.mode === 'trailing_buy' ? '+' : '−' }}{{ trimFixed(group.rules[0]!.trailPct ?? 1.5, group.rules[0]!.trailStrategy === 'atr' ? 1 : 2) }}%
          </button>
          <LucideChevronDown
            v-if="group.rules.length > 1"
            class="w-2.5 h-2.5 shrink-0 transition-transform"
            :class="{ 'rotate-180': expandedTriggerGroupKey === group.key }" />
          <button
            v-else
            type="button"
            class="ladder-mini-cancel"
            :disabled="updatingTrail"
            title="Отключить серверный триггер"
            @pointerdown.stop
            @click.stop="cancelAutoRuleFromLine({ blockId: group.rules[0]!.blockId, ruleId: group.rules[0]!.id })">
            <LucideX class="w-2.5 h-2.5" />
          </button>
        </div>

        <!-- Inline trail-% editor popover for a single TRL line on the ladder -->
        <div
          v-if="group.rules.length === 1 && isTrailRule(group.rules[0]!) && expandedTriggerGroupKey === group.key"
          class="ladder-trigger-group-popover is-single-trail-popover"
          :class="{ 'is-up': isPriceInLowerHalf(getGroupDisplayPrice(group)) }"
          @pointerdown.stop
          @wheel.passive.stop>
          <div class="trigger-group-header">
            <span>{{ group.mode === 'trailing_buy' ? 'Трейл-покупка' : 'Трейлинг-стоп' }}</span>
            <span v-if="getSingleTrailMetaLabel(group.rules[0]!)" class="trigger-group-extreme">{{ getSingleTrailMetaLabel(group.rules[0]!) }}</span>
          </div>
          <TrailPctInlineEditor
            :rules="toEditableTrailRules(group.rules)"
            :current-price="currentPrice"
            :instrument-rules="instrumentRules"
            :volatility="volatility"
            :base-coin="baseCoin"
            :quote-coin="quoteCoin"
            :busy="updatingTrail"
            @save="submitTrailPctUpdate(group.rules, $event, true)"
            @cancel="closeTriggerPopover" />
        </div>

        <!-- Expandable breakdown popover when multiple armed stops share the exact same stop price -->
        <div
          v-else-if="group.rules.length > 1 && expandedTriggerGroupKey === group.key"
          class="ladder-trigger-group-popover"
          :class="{ 'is-up': isPriceInLowerHalf(getGroupDisplayPrice(group)) }"
          @pointerdown.stop
          @wheel.passive.stop>
          <div class="trigger-group-header">
            <span>{{ group.mode === 'trailing_buy' ? 'Активные Buy-стопы' : 'Активные стопы' }} ({{ group.rules.length }})</span>
            <div class="trigger-group-header-right">
              <span v-if="getGroupExtremeLabel(group)" class="trigger-group-extreme">{{ getGroupExtremeLabel(group) }}</span>
              <button
                v-if="group.rules.some(r => isTrailRule(r) && r.id)"
                type="button"
                class="trigger-group-all-btn"
                :class="{ 'is-active': editingGroupAll }"
                :disabled="updatingTrail"
                :aria-expanded="editingGroupAll"
                title="Изменить % сразу для всех стопов в группе"
                @pointerdown.stop
                @click.stop="toggleGroupAllTrailEdit">
                Всем %
              </button>
            </div>
          </div>
          <TrailPctInlineEditor
            v-if="editingGroupAll"
            :rules="toEditableTrailRules(group.rules)"
            :current-price="currentPrice"
            :instrument-rules="instrumentRules"
            :volatility="volatility"
            :base-coin="baseCoin"
            :quote-coin="quoteCoin"
            :busy="updatingTrail"
            :label="`Для всех ${group.rules.length} стопов`"
            @save="submitTrailPctUpdate(group.rules, $event, true)"
            @cancel="editingGroupAll = false" />
          <div
            v-for="rule in group.rules"
            :key="getRuleKey(rule)"
            class="trigger-group-item">
            <div class="trigger-group-row">
              <span class="trigger-group-row-main">{{ getGroupedRuleSummary(rule) }}</span>
              <div class="trigger-group-row-actions">
                <button
                  v-if="isTrailRule(rule) && rule.id"
                  type="button"
                  class="ladder-trail-pct-btn"
                  :class="{ 'is-active': editingGroupRuleId === rule.id }"
                  :disabled="updatingTrail"
                  :aria-expanded="editingGroupRuleId === rule.id"
                  :title="rule.mode === 'trailing_buy' ? 'Изменить объём, режим или % этой покупки' : 'Изменить режим или % этого стопа'"
                  @pointerdown.stop
                  @click.stop="toggleGroupRowTrailEdit(rule.id)">
                  {{ rule.trailStrategy === 'atr' ? 'ATR ' : '' }}{{ rule.mode === 'trailing_buy' ? '+' : '−' }}{{ trimFixed(rule.trailPct ?? 1.5, rule.trailStrategy === 'atr' ? 1 : 2) }}%
                </button>
                <button
                  type="button"
                  class="ladder-mini-cancel"
                  :disabled="updatingTrail"
                  title="Отключить этот триггер"
                  @pointerdown.stop
                  @click.stop="cancelAutoRuleFromLine({ blockId: rule.blockId, ruleId: rule.id })">
                  <LucideX class="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
            <TrailPctInlineEditor
              v-if="isTrailRule(rule) && rule.id && editingGroupRuleId === rule.id"
              :rules="toEditableTrailRules([rule])"
              :current-price="currentPrice"
              :instrument-rules="instrumentRules"
              :volatility="volatility"
              :base-coin="baseCoin"
              :quote-coin="quoteCoin"
              :busy="updatingTrail"
              @save="submitTrailPctUpdate([rule], $event, false)"
              @cancel="editingGroupRuleId = null" />
          </div>
        </div>

        <div
          v-if="triggerAxisMeta[group.key]?.showAxis !== false"
          class="ladder-auto-axis"
          :class="{ 'has-group-count': (triggerAxisMeta[group.key]?.axisCount ?? group.rules.length) > 1 }"
          :title="getTriggerAxisTooltip(group)"
          @mouseenter="onTriggerHoverEnter(group.key)"
          @mouseleave="onTriggerHoverLeave(group.key)"
          @pointerdown.stop="startAxisZoom">
          <button
            v-if="group.rules.length > 1"
            type="button"
            class="trigger-axis-count"
            :title="getTriggerAxisTooltip(group)"
            @pointerdown.stop
            @click.stop="toggleTriggerGroupExpand(group.key)">
            ×{{ triggerAxisMeta[group.key]?.axisCount ?? group.rules.length }}
          </button>
          <span
            v-else-if="(triggerAxisMeta[group.key]?.axisCount ?? 1) > 1"
            class="axis-collapse-count">
            ×{{ triggerAxisMeta[group.key]!.axisCount }}
          </span>
          <span>{{ formatAxisPrice(getGroupDisplayPrice(group)) }}</span>
        </div>
        <div v-else class="ladder-order-axis-spacer" aria-hidden="true" />
      </div>
    </template>

    <!-- Active Bybit Open Limit Orders (draggable vertically to edit price directly on Bybit!) -->
    <div
      v-for="order in visibleOrders"
      :key="`order-${order.id}`"
      class="ladder-order-row"
      :class="[
        order.type === OrderSide.BUY ? 'is-buy-order' : 'is-sell-order',
        draggingOrder?.order.id === order.id ? 'is-order-dragging' : '',
        highlightedOrderIdSet.has(order.id) ? 'is-order-highlighted' : '',
        hoveredOrderId === order.id ? 'is-order-hovered' : '',
        editingOrderQtyId === order.id ? 'is-order-editing' : '',
      ]"
      :style="{ top: `${getOrderDisplayYPct(order)}%` }"
      @pointerdown.stop>
      <div class="ladder-order-line" />
      <div
        v-if="orderDisplayMeta[order.id]?.showChip !== false"
        class="ladder-order-chip"
        :class="{ 'cursor-default': order.conditional || order.takeProfit }"
        :style="orderDisplayMeta[order.id]?.chipOffsetY ? { transform: `translateY(${orderDisplayMeta[order.id]?.chipOffsetY}px)` } : undefined"
        :title="order.conditional || order.takeProfit ? 'Условный или TP-ордер управляется биржей' : 'Потяни вверх/вниз, чтобы изменить цену ордера на бирже'"
        @mouseenter="onOrderHoverEnter(order.id)"
        @mouseleave="onOrderHoverLeave(order.id)"
        @pointerdown.stop="startDragOrder(order, $event)">
        <LucideGripVertical class="w-2.5 h-2.5 opacity-60 shrink-0" />
        <span class="order-tag">{{ order.type === OrderSide.BUY ? 'BUY' : 'SELL' }} LIMIT</span>
        <button
          v-if="!order.conditional && !order.takeProfit && draggingOrder?.order.id !== order.id"
          type="button"
          class="ladder-mini-market"
          :class="{
            'is-buy': order.type === OrderSide.BUY,
            'is-sell': order.type === OrderSide.SELL,
            'is-confirming': confirmMarketOrderId === order.id,
          }"
          :disabled="cancellingOrderId === order.id || editingOrderId === order.id || Boolean(executingMarketOrderId) || batchBusy || Boolean(busyBlockId) || updatingTrail || !(currentPrice > 0)"
          :title="getOrderMarketTooltip(order)"
          :aria-label="getOrderMarketAriaLabel(order)"
          @pointerdown.stop
          @click.stop="handleOrderMarketClick(order)">
          <LucideLoader2 v-if="executingMarketOrderId === order.id" class="w-2.5 h-2.5 animate-spin" aria-hidden="true" />
          <LucideCheck v-else-if="confirmMarketOrderId === order.id" class="w-2.5 h-2.5" aria-hidden="true" />
          <LucideZap v-else class="w-2.5 h-2.5" aria-hidden="true" />
        </button>
        <button
          v-if="canEditOrderQty(order)"
          type="button"
          class="order-qty-btn"
          :class="{ 'is-active': editingOrderQtyId === order.id }"
          :disabled="editingOrderId === order.id || cancellingOrderId === order.id || executingMarketOrderId === order.id"
          :aria-expanded="editingOrderQtyId === order.id"
          title="Изменить объём Buy-ордера"
          @pointerdown.stop
          @click.stop="toggleOrderQtyEdit(order)">
          {{ formatQty(order.qty) }} {{ baseCoin }}
        </button>
        <span v-else class="order-qty">{{ formatQty(order.qty) }} {{ baseCoin }}</span>
        <span
          v-if="orderLivePnlById[order.id]"
          class="order-pnl"
          :class="(orderLivePnlById[order.id]?.pnlUsd ?? 0) >= 0 ? 'is-profit' : 'is-loss'">
          {{ formatSignedCurrency(orderLivePnlById[order.id]?.pnlUsd ?? 0) }}$ ({{ formatSignedPercent(orderLivePnlById[order.id]?.pnlPct ?? 0, 1) }})
        </span>
        <button
          type="button"
          class="ladder-mini-cancel"
          :disabled="cancellingOrderId === order.id || editingOrderId === order.id || executingMarketOrderId === order.id"
          title="Отменить ордер на бирже"
          @pointerdown.stop
          @click.stop="cancelOrderFromLine(order.id)">
          <LucideLoader2 v-if="cancellingOrderId === order.id" class="w-2.5 h-2.5 animate-spin" />
          <LucideX v-else class="w-2.5 h-2.5" />
        </button>
      </div>
      <form
        v-if="editingOrderQtyId === order.id && canEditOrderQty(order)"
        novalidate
        class="ladder-trigger-group-popover is-order-qty-popover"
        :class="{ 'is-up': isPriceInLowerHalf(getOrderDisplayPrice(order)) }"
        @submit.prevent="submitOrderQtyEdit(order)"
        @pointerdown.stop
        @click.stop
        @wheel.passive.stop
        @keydown.escape.stop="closeOrderQtyEdit">
        <div class="trigger-group-header">
          <span>Объём Buy Limit</span>
          <span class="trigger-group-extreme">@ {{ formatAxisPrice(order.price) }}</span>
        </div>
        <div class="order-qty-editor-row">
          <label :for="orderQtyInputId" class="sr-only">Объём Buy-ордера</label>
          <div class="order-qty-input-wrap" :class="{ 'is-invalid': Boolean(activeOrderQtyValidation.error) }">
            <input
              :id="orderQtyInputId"
              v-model="draftOrderQty"
              name="orderQty"
              type="number"
              inputmode="decimal"
              enterkeyhint="done"
              step="any"
              min="0"
              :disabled="editingOrderId === order.id"
              :aria-invalid="Boolean(activeOrderQtyValidation.error) || undefined"
              :aria-describedby="(activeOrderQtyValidation.error || activeOrderQtyValidation.preview) ? orderQtyHintId : undefined"
              class="order-qty-input"
              @wheel.prevent>
            <span class="order-qty-affix" aria-hidden="true">{{ orderQtyMode === 'usdt' ? quoteCoin : baseCoin }}</span>
          </div>
          <button
            type="button"
            class="order-qty-switch"
            :disabled="editingOrderId === order.id"
            :title="`Переключить ввод в ${orderQtyMode === 'usdt' ? baseCoin : quoteCoin}`"
            @click="toggleOrderQtyMode(order)">
            ⇄ {{ orderQtyMode === 'usdt' ? baseCoin : quoteCoin }}
          </button>
          <button
            type="submit"
            class="order-qty-action is-save"
            :disabled="editingOrderId === order.id || Boolean(activeOrderQtyValidation.error)"
            title="Сохранить объём ордера"
            aria-label="Сохранить объём ордера">
            <LucideLoader2 v-if="editingOrderId === order.id" class="w-3 h-3 animate-spin" />
            <LucideCheck v-else class="w-3 h-3" />
          </button>
          <button
            type="button"
            class="order-qty-action is-cancel"
            :disabled="editingOrderId === order.id"
            title="Отмена (Esc)"
            aria-label="Отменить редактирование объёма"
            @click="closeOrderQtyEdit">
            <LucideX class="w-3 h-3" />
          </button>
        </div>
        <p
          v-if="activeOrderQtyValidation.error || activeOrderQtyValidation.preview"
          :id="orderQtyHintId"
          class="order-qty-hint"
          :class="activeOrderQtyValidation.error ? 'is-error' : 'is-preview'">
          {{ activeOrderQtyValidation.error || activeOrderQtyValidation.preview }}
        </p>
      </form>
      <div
        v-if="orderDisplayMeta[order.id]?.showAxis !== false"
        class="ladder-order-axis"
        :class="{ 'has-group-count': (orderDisplayMeta[order.id]?.axisCount ?? 1) > 1 }"
        :title="getOrderAxisTooltip(order)"
        @mouseenter="onOrderHoverEnter(order.id)"
        @mouseleave="onOrderHoverLeave(order.id)"
        @pointerdown.stop="startAxisZoom">
        <span
          v-if="(orderDisplayMeta[order.id]?.axisCount ?? 1) > 1"
          class="axis-collapse-count">
          ×{{ orderDisplayMeta[order.id]!.axisCount }}
        </span>
        <span>{{ formatAxisPrice(getOrderDisplayPrice(order)) }}</span>
      </div>
      <div v-else class="ladder-order-axis-spacer" aria-hidden="true" />
    </div>

    <!-- Rectangular Buy Blocks at their purchase price levels -->
    <div v-if="layers.blocks" class="ladder-blocks-layer">
      <template v-for="block in visibleBlocks" :key="block.id">
        <div
          v-if="(blockLayout[block.id]?.anchorY ?? -999) >= -6 && (blockLayout[block.id]?.anchorY ?? -999) <= canvasHeight + 6"
          class="ladder-anchor-dot"
          :class="[
            block.pnlUsd >= 0 ? 'is-profit' : 'is-loss',
            block.buyOrigin === 'bot' ? 'is-origin-bot' : block.buyOrigin === 'mixed' ? 'is-origin-mixed' : '',
            (hoveredBlockId === block.id || expandedBlockId === block.id) ? 'is-highlighted' : '',
          ]"
          :style="{ top: `${blockLayout[block.id]?.anchorY ?? 0}px` }"
          aria-hidden="true" />

        <div
          class="ladder-block-slot"
          :class="{
            'is-expanded': expandedBlockId === block.id,
            'is-hovered': hoveredBlockId === block.id,
          }"
          :style="{ top: `${blockLayout[block.id]?.displayY ?? 0}px` }">
          <BuyBlockCard
            :block="block"
            :base-coin="baseCoin"
            :current-price="currentPrice"
            :available-base-balance="availableBaseBalance"
            :coverage="blockCoverage[block.id]"
            :instrument-rules="instrumentRules"
            :volatility="volatility"
            :expanded="expandedBlockId === block.id"
            :expand-upward="expandedBlockId === block.id ? (expandedDrawerLayout?.expandUpward ?? false) : false"
            :drawer-max-height="expandedBlockId === block.id ? expandedDrawerLayout?.maxHeight : undefined"
            :selected="selectedBlockIdSet.has(block.id)"
            :is-drag-source="draggingMergeBlockId === block.id"
            :is-drop-target="dropTargetBlockId === block.id"
            :is-linked-hover="highlightedBlockIdSet.has(block.id)"
            :auto-rules="autoSellRules[block.id]"
            :linked-orders="linkedOrdersByBlockId[block.id]"
            :cancelling-order-id="cancellingOrderId"
            :updating-trail="updatingTrail"
            :busy-action="busyBlockId === block.id ? busyBlockAction : ''"
            @toggle-expand="toggleExpand"
            @toggle-select="toggleSelect"
            @hover-block="onBlockHover"
            @start-drag-merge="startDragMerge"
            @unmerge="emit('unmerge', $event)"
            @market-sell="emit('market-sell', $event)"
            @apply-auto-sell="emit('apply-auto-sell', $event)"
            @rebalance-block="emit('rebalance-block', $event)"
            @update-auto-rule-trail="emit('update-auto-rule-trail', $event)"
            @arm-auto-rule="emit('arm-auto-rule', $event)"
            @cancel-auto-rule="cancelAutoRuleFromLine"
            @cancel-order="cancelOrderFromLine" />
        </div>
      </template>
    </div>

    <!-- Empty hint when no open buys in selected range -->
    <div v-if="!loading && blocks.length === 0" class="ladder-empty-overlay">
      <span>Нет открытых покупок за выбранный период</span>
      <small>Кликни по любому уровню цены, чтобы поставить Buy</small>
    </div>

    <!-- Floating Batch / Merge Bar when 2+ blocks selected -->
    <LadderBatchBar
      v-if="selectedBlocks.length >= 2"
      :key="selectionKey"
      :selected-count="selectedBlocks.length"
      :formatted-qty="formatQty(mergePreview.qty)"
      :base-coin="baseCoin"
      :formatted-avg-price="formatAxisPrice(mergePreview.avgPrice)"
      :cancellable-count="selectedCancellableCount"
      :volatility="volatility"
      :batch-busy="batchBusy"
      @clear="clearSelection"
      @merge="confirmMerge"
      @take-profit="confirmBatchTp"
      @cancel="confirmBatchCancel"
      @market-sell="confirmBatchSell" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import BuyBlockCard from '~/components/Cup/BuyBlockCard.vue'
import LadderBatchBar from '~/components/Cup/LadderBatchBar.vue'
import TrailPctInlineEditor, {
  type EditableTrailRuleLike,
  type TrailPctEditSavePayload,
} from '~/components/Cup/TrailPctInlineEditor.vue'
import type { InstrumentRules, OrderData, SpotVolatilitySnapshot } from '~/types'
import {
  ATR_TRAIL_PRESETS,
  computeTrailingPreviewStop,
  isQuoteBuyTrigger,
  resolveAtrPreset,
  type AtrTrailPreset,
  type AutoCoverConfig,
  type ServerAutoTriggerRule,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { normalizeLegacyPair, OrderSide } from '~/utils/constants'
import {
  adaptivePriceDecimals,
  floorQtyToStep,
  formatAdaptiveQty,
  formatFixedNumber,
  formatSignedCurrency,
  formatSignedPercent,
  getStepDecimals,
  trimFixed,
} from '~/utils/numberFormat'
import {
  LADDER_MAX_PAN_RATIO,
  LADDER_MAX_ZOOM,
  LADDER_MIN_ZOOM,
  areSavedViewportsEqual,
  computeAxisCollapseMeta,
  computeBlockLayoutPositions,
  computeBlockOrderCoverage,
  computeMergedPreview,
  computeOrderDisplayMeta,
  computeOrderLinkEstimates,
  computePriceViewport,
  createPriceViewportAnchor,
  generateNicePriceTicks,
  groupCoincidentArmedTriggers,
  mergeSavedViewportEntry,
  normalizeSavedPriceViewport,
  parseSavedViewportMap,
  priceToPercentY,
  yRatioToPrice,
  type AutoSellMode,
  type BlockOrderCoverage,
  type GridBuyLevel,
  type LadderAutoSellRule,
  type LadderBuyBlock,
  type LadderTriggerGroup,
  type OrderLinkEstimate,
  type PriceViewportAnchor,
  type RebalanceOperation,
  type SavedPriceViewport,
} from '~/utils/priceLadderModel'

const props = defineProps<{
  pair: string
  dayFilter?: string
  baseCoin: string
  currentPrice: number
  breakEvenPrice?: number
  simulatedBePrice?: number
  availableBaseBalance?: number | null
  blocks: LadderBuyBlock[]
  blockCoverage?: Record<string, BlockOrderCoverage>
  orderLinkEstimates?: Record<string, OrderLinkEstimate>
  orders: OrderData[]
  gridPreviewLevels?: GridBuyLevel[]
  autoSellRules: Record<string, LadderAutoSellRule[]>
  buyTriggers?: ServerAutoTriggerRule[]
  instrumentRules?: InstrumentRules
  volatility?: SpotVolatilitySnapshot | null
  dataReady?: boolean
  loading?: boolean
  busyBlockId?: string
  busyBlockAction?: '' | 'market' | 'auto'
  batchBusy?: boolean
  cancellingOrderId?: string
  editingOrderId?: string
  executingMarketOrderId?: string
  updatingTrail?: boolean
}>()

const emit = defineEmits<{
  'open-buy': [price: number]
  'merge': [sourceOrderIds: string[]]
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
  'edit-auto-rule': [payload: { ruleId?: string; blockId: string; newTargetPrice: number }]
  'update-auto-rule-trail': [payload: {
    ruleIds: string[]
    trailPct: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    quoteAmount?: number
    qty?: number
    onSuccess?: () => void
  }]
  'arm-auto-rule': [payload: { ruleId: string; onSuccess?: () => void }]
  'cancel-auto-rule': [payload: { blockId: string; ruleId?: string }]
  'cancel-order': [orderId: string]
  'edit-order': [payload: { orderId: string; newPrice: number; qty: number; amendQty?: boolean; side: OrderSide; onSuccess?: () => void }]
  'execute-order-market': [order: OrderData]
  'batch-take-profit': [payload: {
    blocks: LadderBuyBlock[]
    mode: AutoSellMode
    profitPct: number
    trailPct?: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
  }]
  'batch-cancel': [blocks: LadderBuyBlock[]]
  'batch-market-sell': [blocks: LadderBuyBlock[]]
}>()

const canvasRef = ref<HTMLElement | null>(null)
const canvasHeight = ref(480)
let cachedCanvasTop = 0
let cachedCanvasHeight = 480

const syncCanvasRect = () => {
  const el = canvasRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.height > 0) {
    cachedCanvasTop = rect.top
    cachedCanvasHeight = rect.height
    canvasHeight.value = rect.height
  }
}
const VIEWPORT_STORAGE_KEY = 'trading_ladder_viewport_by_pair'
const activeExchangeId = (useRuntimeConfig().public.exchange || 'bybit').trim().toLowerCase()

const readRawViewportStorage = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(VIEWPORT_STORAGE_KEY)
  } catch {
    return null
  }
}

const loadSavedViewport = (pair: string): { zoom: number; panOffsetRatio: number; anchor: PriceViewportAnchor | null } => {
  const canonical = normalizeLegacyPair(pair, activeExchangeId)
  const saved = canonical ? parseSavedViewportMap(readRawViewportStorage(), activeExchangeId)[canonical] : undefined
  if (!saved) {
    return { zoom: 1, panOffsetRatio: 0, anchor: null }
  }
  return {
    zoom: saved.zoom,
    panOffsetRatio: saved.panOffsetRatio,
    anchor: saved.baseCenter && saved.baseSpan
      ? { baseCenter: saved.baseCenter, baseSpan: saved.baseSpan }
      : null,
  }
}

const initialViewport = loadSavedViewport(props.pair)
const zoom = ref(initialViewport.zoom)
const panOffsetRatio = ref(initialViewport.panOffsetRatio)
const viewportAnchor = ref<PriceViewportAnchor | null>(initialViewport.anchor)
let persistViewportTimer: ReturnType<typeof setTimeout> | undefined
let pendingPersistWrite: (() => void) | undefined

const getCurrentSavedViewport = (): SavedPriceViewport | null => {
  const anchor = viewportAnchor.value
  return normalizeSavedPriceViewport({
    zoom: zoom.value,
    panOffsetRatio: panOffsetRatio.value,
    ...(anchor && anchor.baseCenter > 0 && anchor.baseSpan > 0
      ? { baseCenter: anchor.baseCenter, baseSpan: anchor.baseSpan }
      : {}),
  })
}

const cancelPendingViewportPersist = () => {
  if (persistViewportTimer) {
    clearTimeout(persistViewportTimer)
    persistViewportTimer = undefined
  }
  pendingPersistWrite = undefined
}

const flushPendingViewportPersist = () => {
  if (!pendingPersistWrite) return
  const write = pendingPersistWrite
  cancelPendingViewportPersist()
  write()
}

const persistCurrentViewport = (immediate = false) => {
  const pair = props.pair
  const anchor = viewportAnchor.value
  if (!pair || !anchor || anchor.baseCenter <= 0 || anchor.baseSpan <= 0) return

  const snapshot = normalizeSavedPriceViewport({
    zoom: zoom.value,
    panOffsetRatio: panOffsetRatio.value,
    baseCenter: anchor.baseCenter,
    baseSpan: anchor.baseSpan,
  })
  if (!snapshot) return

  const write = () => {
    if (typeof window === 'undefined') return
    try {
      // Merge against the freshest localStorage value so sibling windows on other pairs never clobber each other
      const merged = mergeSavedViewportEntry(readRawViewportStorage(), pair, snapshot, activeExchangeId)
      window.localStorage.setItem(VIEWPORT_STORAGE_KEY, JSON.stringify(merged))
    } catch {
      // Ignore quota or restricted storage errors
    }
  }

  cancelPendingViewportPersist()
  if (immediate) {
    write()
  } else {
    pendingPersistWrite = write
    persistViewportTimer = setTimeout(() => {
      persistViewportTimer = undefined
      pendingPersistWrite = undefined
      write()
    }, 120)
  }
}
const expandedBlockId = ref<string | null>(null)
const expandedTriggerGroupKey = ref<string | null>(null)
let expandedTriggerRuleKeys: string[] = []
let expandedGroupIsSingle = false
const editingGroupAll = ref(false)
const editingGroupRuleId = ref<string | null>(null)

const quoteCoin = computed(() => props.pair.split('/')[1] || props.instrumentRules?.quoteCoin || 'USDT')
const editingOrderQtyId = ref<string | null>(null)
const draftOrderQty = ref('')
const orderQtyMode = ref<'coin' | 'usdt'>('coin')
const orderQtyInputId = useId()
const orderQtyHintId = useId()

const canEditOrderQty = (order: OrderData) => (
  order.type === OrderSide.BUY
  && !order.conditional
  && !order.takeProfit
  && order.status !== 'PartiallyFilled'
)

const closeOrderQtyEdit = () => {
  editingOrderQtyId.value = null
}

const toggleOrderQtyEdit = (order: OrderData) => {
  if (!canEditOrderQty(order) || props.editingOrderId === order.id || props.cancellingOrderId === order.id || props.executingMarketOrderId === order.id) return
  showLayersMenu.value = false
  expandedBlockId.value = null
  closeTriggerPopover()
  resetConfirmMarketOrder()
  if (editingOrderQtyId.value === order.id) {
    closeOrderQtyEdit()
    return
  }
  editingOrderQtyId.value = order.id
  orderQtyMode.value = 'coin'
  const decimals = Math.max(getStepDecimals(props.instrumentRules?.qtyStep, 4), 4)
  draftOrderQty.value = trimFixed(order.qty, decimals)
  void nextTick(() => {
    const input = document.getElementById(orderQtyInputId) as HTMLInputElement | null
    input?.focus()
    input?.select()
  })
}

const toggleOrderQtyMode = (order: OrderData) => {
  const raw = Number(draftOrderQty.value)
  const decimals = Math.max(getStepDecimals(props.instrumentRules?.qtyStep, 4), 4)
  if (orderQtyMode.value === 'coin') {
    orderQtyMode.value = 'usdt'
    if (Number.isFinite(raw) && raw > 0 && order.price > 0) {
      draftOrderQty.value = trimFixed(raw * order.price, 2)
    }
  } else {
    orderQtyMode.value = 'coin'
    if (Number.isFinite(raw) && raw > 0 && order.price > 0) {
      const qty = floorQtyToStep(raw / order.price, props.instrumentRules?.qtyStep) || (raw / order.price)
      draftOrderQty.value = trimFixed(qty, decimals)
    }
  }
}

const activeOrderQtyValidation = computed(() => {
  const id = editingOrderQtyId.value
  if (!id) return { error: '', preview: '', steppedQty: 0 }
  const order = props.orders.find(o => o.id === id)
  if (!order || order.price <= 0) return { error: '', preview: '', steppedQty: 0 }

  const raw = Number(draftOrderQty.value)
  if (!Number.isFinite(raw) || raw <= 0) {
    return { error: 'Укажи объём больше 0', preview: '', steppedQty: 0 }
  }
  const rawCoinQty = orderQtyMode.value === 'usdt' ? raw / order.price : raw
  const qtyStep = props.instrumentRules?.qtyStep
  const steppedQty = floorQtyToStep(rawCoinQty, qtyStep)
  const decimals = Math.max(getStepDecimals(qtyStep, 4), 4)
  if (steppedQty <= 0) {
    return { error: `Ниже шага биржи ${qtyStep ?? ''} ${props.baseCoin}`.trim(), preview: '', steppedQty: 0 }
  }
  const minOrderQty = props.instrumentRules?.minOrderQty ?? 0
  const maxOrderQty = props.instrumentRules?.maxOrderQty ?? 0
  const minOrderAmt = props.instrumentRules?.minOrderAmt ?? 0
  const maxOrderAmt = props.instrumentRules?.maxOrderAmt ?? 0
  if (minOrderQty > 0 && steppedQty < minOrderQty) {
    return { error: `Мин. объём ${trimFixed(minOrderQty, decimals)} ${props.baseCoin}`, preview: '', steppedQty: 0 }
  }
  if (maxOrderQty > 0 && steppedQty > maxOrderQty) {
    return { error: `Макс. объём ${trimFixed(maxOrderQty, decimals)} ${props.baseCoin}`, preview: '', steppedQty: 0 }
  }
  const notional = steppedQty * order.price
  if (minOrderAmt > 0 && notional < minOrderAmt) {
    return { error: `Мин. сумма биржи $${trimFixed(minOrderAmt, 2)}`, preview: '', steppedQty: 0 }
  }
  if (maxOrderAmt > 0 && notional > maxOrderAmt) {
    return { error: `Макс. сумма биржи $${trimFixed(maxOrderAmt, 2)}`, preview: '', steppedQty: 0 }
  }
  const preview = orderQtyMode.value === 'usdt'
    ? `≈ ${formatQty(steppedQty)} ${props.baseCoin} ($${trimFixed(notional, 2)})`
    : `≈ $${trimFixed(notional, 2)}`
  return { error: '', preview, steppedQty }
})

const submitOrderQtyEdit = (order: OrderData) => {
  if (props.editingOrderId === order.id) return
  const check = activeOrderQtyValidation.value
  if (check.error || check.steppedQty <= 0) return
  const tolerance = Math.max(1e-12, Math.abs(order.qty) * 1e-9)
  if (Math.abs(check.steppedQty - order.qty) <= tolerance) {
    closeOrderQtyEdit()
    return
  }
  emit('edit-order', {
    orderId: order.id,
    newPrice: order.price,
    qty: check.steppedQty,
    amendQty: true,
    side: OrderSide.BUY,
    onSuccess: closeOrderQtyEdit,
  })
}

const closeTriggerPopover = () => {
  expandedTriggerGroupKey.value = null
  expandedTriggerRuleKeys = []
  expandedGroupIsSingle = false
  editingGroupAll.value = false
  editingGroupRuleId.value = null
}
const hoveredBlockId = ref<string | null>(null)
const hoveredOrderId = ref<string | null>(null)
const hoveredTriggerId = ref<string | null>(null)
const isHoveringAxis = ref(false)
const selectedBlockIds = ref<string[]>([])
const showLayersMenu = ref(false)

interface LadderLayerVisibility {
  blocks: boolean
  buyOrders: boolean
  sellOrders: boolean
  triggers: boolean
  beLine: boolean
}

type LayerKey = keyof LadderLayerVisibility

const DEFAULT_LAYERS: LadderLayerVisibility = {
  blocks: true,
  buyOrders: true,
  sellOrders: true,
  triggers: true,
  beLine: true,
}

const TOTAL_LAYERS = 5
const layers = useLocalStorage<LadderLayerVisibility>(
  'trading_ladder_layers',
  { ...DEFAULT_LAYERS },
  { mergeDefaults: true, listenToStorageChanges: false }
)

const toggleLayer = (key: LayerKey) => {
  layers.value = {
    ...layers.value,
    [key]: !layers.value[key],
  }
  if (key === 'blocks' && !layers.value.blocks) {
    expandedBlockId.value = null
    hoveredBlockId.value = null
    selectedBlockIds.value = []
  }
  if (key === 'triggers' && !layers.value.triggers) {
    hoveredTriggerId.value = null
    closeTriggerPopover()
  }
  if ((key === 'buyOrders' && !layers.value.buyOrders) || (key === 'sellOrders' && !layers.value.sellOrders)) {
    hoveredOrderId.value = null
    if (key === 'buyOrders' && !layers.value.buyOrders) {
      closeOrderQtyEdit()
    }
  }
}

interface LadderDisplayTrigger {
  id?: string
  blockId: string
  mode: 'auto' | 'trailing' | 'trailing_buy'
  side: 'sell' | 'buy'
  profitPct: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  atrPct?: number
  antiKnifeActive?: boolean
  autoCover?: AutoCoverConfig
  breachStartedAt?: number
  qty: number
  quoteAmount?: number
  targetPrice: number
  armed?: boolean
  highWater?: number
  lowWater?: number
  trailStopPrice?: number
}

const getRuleKey = (rule: { id?: string; blockId: string; mode: string; targetPrice: number }) => {
  return rule.id || `${rule.blockId}::${rule.mode}::${rule.targetPrice}`
}

const isTrailRule = (rule: LadderDisplayTrigger) => {
  return rule.mode === 'trailing' || rule.mode === 'trailing_buy'
}

const isTriggerDraggable = (rule: LadderDisplayTrigger) => {
  return !(isTrailRule(rule) && rule.armed)
}

const toEditableTrailRules = (rules: LadderDisplayTrigger[]): EditableTrailRuleLike[] => {
  return rules
    .filter((r): r is LadderDisplayTrigger & { mode: 'trailing' | 'trailing_buy' } => isTrailRule(r))
    .map(r => ({
      id: r.id,
      blockId: r.blockId,
      mode: r.mode,
      qty: r.qty,
      quoteAmount: r.quoteAmount,
      targetPrice: r.targetPrice,
      trailPct: r.trailPct,
      trailStrategy: r.trailStrategy,
      atrPreset: r.atrPreset,
      atrPct: r.atrPct,
      antiKnifeActive: r.antiKnifeActive,
      armed: r.armed,
      highWater: r.highWater,
      lowWater: r.lowWater,
      trailStopPrice: r.trailStopPrice,
    }))
}

const getSingleTrailMetaLabel = (rule: LadderDisplayTrigger) => {
  if (rule.mode === 'trailing_buy') {
    if (rule.armed) {
      const low = rule.lowWater && rule.lowWater > 0 ? rule.lowWater : rule.targetPrice
      return `дно ${formatAxisPrice(low)}`
    }
    return `актив. ${formatAxisPrice(rule.targetPrice)}`
  }
  if (rule.armed && rule.highWater && rule.highWater > 0) {
    return `пик ${formatAxisPrice(rule.highWater)}`
  }
  return `актив. ${formatAxisPrice(rule.targetPrice)}`
}

const toggleSingleTrailEdit = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (props.updatingTrail) return
  showLayersMenu.value = false
  expandedBlockId.value = null
  closeOrderQtyEdit()
  if (expandedTriggerGroupKey.value === group.key) {
    closeTriggerPopover()
    return
  }
  expandedTriggerGroupKey.value = group.key
  expandedTriggerRuleKeys = group.rules.map(getRuleKey)
  expandedGroupIsSingle = true
  editingGroupAll.value = false
  editingGroupRuleId.value = null
}

const toggleGroupAllTrailEdit = () => {
  if (props.updatingTrail) return
  editingGroupRuleId.value = null
  editingGroupAll.value = !editingGroupAll.value
}

const toggleGroupRowTrailEdit = (ruleId: string) => {
  if (props.updatingTrail) return
  editingGroupAll.value = false
  editingGroupRuleId.value = editingGroupRuleId.value === ruleId ? null : ruleId
}

const submitTrailPctUpdate = (
  rules: LadderDisplayTrigger[],
  payload: TrailPctEditSavePayload,
  closeWholePopover: boolean
) => {
  const ruleIds = rules.map(r => r.id).filter((id): id is string => Boolean(id))
  if (ruleIds.length === 0) return
  emit('update-auto-rule-trail', {
    ruleIds,
    trailPct: payload.trailPct,
    trailStrategy: payload.trailStrategy,
    atrPreset: payload.atrPreset,
    quoteAmount: payload.quoteAmount,
    qty: payload.qty,
    onSuccess: () => {
      if (closeWholePopover) {
        closeTriggerPopover()
      } else {
        editingGroupRuleId.value = null
      }
    },
  })
}

const cancelAutoRuleFromLine = (payload: { blockId: string; ruleId?: string }) => {
  if (!payload.ruleId || (hoveredTriggerId.value && hoveredTriggerId.value.endsWith(payload.ruleId))) {
    hoveredTriggerId.value = null
  }
  if (payload.ruleId && editingGroupRuleId.value === payload.ruleId) {
    editingGroupRuleId.value = null
  }
  emit('cancel-auto-rule', payload)
}

const cancelOrderFromLine = (orderId: string) => {
  if (hoveredOrderId.value === orderId) hoveredOrderId.value = null
  if (editingOrderQtyId.value === orderId) closeOrderQtyEdit()
  resetConfirmMarketOrder()
  emit('cancel-order', orderId)
}

const confirmMarketOrderId = ref<string | null>(null)
let confirmMarketOrderTimer: ReturnType<typeof setTimeout> | undefined

const resetConfirmMarketOrder = () => {
  confirmMarketOrderId.value = null
  if (confirmMarketOrderTimer) {
    clearTimeout(confirmMarketOrderTimer)
    confirmMarketOrderTimer = undefined
  }
}

const getOrderMarketTooltip = (order: OrderData) => {
  if (!(props.currentPrice > 0)) return 'Ожидание текущей цены'
  const isBuy = order.type === OrderSide.BUY
  const estUsd = order.qty * props.currentPrice
  if (confirmMarketOrderId.value === order.id) {
    return isBuy
      ? `Нажми ещё раз: снять лимитку и купить ${formatQty(order.qty)} ${props.baseCoin} по рынку (≈ $${trimFixed(estUsd, 2)})`
      : `Нажми ещё раз: снять лимитку и продать ${formatQty(order.qty)} ${props.baseCoin} по рынку (≈ $${trimFixed(estUsd, 2)})`
  }
  return isBuy
    ? `Мгновенная покупка по рынку ≈ $${trimFixed(estUsd, 2)} (нажми дважды)`
    : `Мгновенная продажа по рынку ≈ $${trimFixed(estUsd, 2)} (нажми дважды)`
}

const getOrderMarketAriaLabel = (order: OrderData) => {
  const isBuy = order.type === OrderSide.BUY
  if (confirmMarketOrderId.value === order.id) {
    return isBuy ? 'Подтвердить мгновенную покупку по рынку' : 'Подтвердить мгновенную продажу по рынку'
  }
  return isBuy ? 'Купить объём лимитного ордера по рынку' : 'Продать объём лимитного ордера по рынку'
}

const handleOrderMarketClick = (order: OrderData) => {
  if (
    order.conditional
    || order.takeProfit
    || !(props.currentPrice > 0)
    || props.cancellingOrderId === order.id
    || props.editingOrderId === order.id
    || Boolean(props.executingMarketOrderId)
    || props.batchBusy
    || Boolean(props.busyBlockId)
    || props.updatingTrail
  ) {
    return
  }
  if (editingOrderQtyId.value === order.id) closeOrderQtyEdit()
  if (confirmMarketOrderId.value !== order.id) {
    confirmMarketOrderId.value = order.id
    if (confirmMarketOrderTimer) clearTimeout(confirmMarketOrderTimer)
    confirmMarketOrderTimer = setTimeout(() => {
      confirmMarketOrderId.value = null
      confirmMarketOrderTimer = undefined
    }, 3500)
    return
  }
  resetConfirmMarketOrder()
  emit('execute-order-market', order)
}

const toggleLayersMenu = () => {
  const next = !showLayersMenu.value
  showLayersMenu.value = next
  if (next) {
    expandedBlockId.value = null
    closeTriggerPopover()
    closeOrderQtyEdit()
    resetConfirmMarketOrder()
  }
}

const openBuyFromToolbar = () => {
  showLayersMenu.value = false
  closeTriggerPopover()
  closeOrderQtyEdit()
  emit('open-buy', props.currentPrice)
}

const showAllLayers = () => {
  layers.value = { ...DEFAULT_LAYERS }
}

const visibleLayersCount = computed(() => {
  return (Object.keys(DEFAULT_LAYERS) as LayerKey[]).filter(k => layers.value[k]).length
})

const hiddenLayersCount = computed(() => TOTAL_LAYERS - visibleLayersCount.value)

const buyOrderCount = computed(() => props.orders.filter(o => o.type === OrderSide.BUY).length)
const sellOrderCount = computed(() => props.orders.filter(o => o.type === OrderSide.SELL).length)

const layerOptions = computed<Array<{ key: LayerKey; label: string; count: string | number; dotClass: string }>>(() => [
  { key: 'blocks', label: 'Блоки покупок', count: props.blocks.length, dotClass: 'dot-blocks' },
  { key: 'buyOrders', label: 'Buy ордера', count: buyOrderCount.value, dotClass: 'dot-buy' },
  { key: 'sellOrders', label: 'Sell ордера', count: sellOrderCount.value, dotClass: 'dot-sell' },
  { key: 'triggers', label: 'Авто / Трейлинг', count: activeServerTriggerRules.value.length, dotClass: 'dot-trigger' },
  { key: 'beLine', label: 'Линия BE', count: props.breakEvenPrice && props.breakEvenPrice > 0 ? '1' : '0', dotClass: 'dot-be' },
])

const isDragging = ref(false)
const pointerMoved = ref(false)
const dragStartX = ref(0)
const dragStartY = ref(0)
const dragStartPan = ref(0)
const hoverPrice = ref<number | null>(null)
const hoverYPct = ref(50)

// Dragging open Bybit order vertically to amend price
const draggingOrder = ref<{ order: OrderData; startY: number; currentPrice: number; moved: boolean } | null>(null)

// Dragging server Auto / Trailing trigger line vertically to amend target price
const draggingTrigger = ref<{ rule: LadderDisplayTrigger; startY: number; currentPrice: number; moved: boolean } | null>(null)

// Dragging on the right price axis vertically to zoom in/out (TradingView-style)
const draggingAxisZoom = ref<{ startY: number; startZoom: number; moved: boolean } | null>(null)

// Dragging a Buy Block onto another Buy Block to merge
const draggingMergeBlockId = ref<string | null>(null)
const dropTargetBlockId = ref<string | null>(null)

let resizeObserver: ResizeObserver | undefined

const symbolLabel = computed(() => props.pair.replace('/', ''))
const selectedBlockIdSet = computed(() => new Set(selectedBlockIds.value))

const activeServerTriggerRules = computed<LadderDisplayTrigger[]>(() => {
  const list: LadderDisplayTrigger[] = []
  for (const rules of Object.values(props.autoSellRules)) {
    for (const rule of rules ?? []) {
      if (rule.enabled && (rule.mode === 'auto' || rule.mode === 'trailing') && rule.targetPrice > 0) {
        list.push({ ...rule, mode: rule.mode, side: 'sell' })
      }
    }
  }
  for (const srv of props.buyTriggers ?? []) {
    if (srv.status === 'active' && srv.mode === 'trailing_buy' && srv.targetPrice > 0) {
      list.push({
        id: srv.id,
        blockId: srv.blockId,
        mode: 'trailing_buy',
        side: 'buy',
        profitPct: 0,
        trailPct: srv.trailPct,
        trailStrategy: srv.trailStrategy,
        atrPreset: srv.atrPreset,
        atrPct: srv.atrPct,
        antiKnifeActive: srv.antiKnifeActive,
        autoCover: srv.autoCover,
        breachStartedAt: srv.breachStartedAt,
        qty: srv.qty,
        quoteAmount: srv.quoteAmount,
        targetPrice: srv.targetPrice,
        armed: srv.armed,
        lowWater: srv.lowWater,
        trailStopPrice: srv.trailStopPrice,
      })
    }
  }
  return list
})

const getVisibleAnchorItems = () => {
  const anchorBlocks = layers.value.blocks ? props.blocks : []
  const anchorOrders = props.orders.filter(order => (
    (order.type === OrderSide.BUY && layers.value.buyOrders)
    || (order.type === OrderSide.SELL && layers.value.sellOrders)
  ))
  const anchorTriggers = layers.value.triggers
    ? activeServerTriggerRules.value.map(rule => ({ price: getRuleLinePrice(rule) }))
    : []
  return {
    blocks: anchorBlocks,
    orders: [...anchorOrders, ...anchorTriggers],
  }
}

const captureViewportAnchor = (): boolean => {
  const { blocks: anchorBlocks, orders: anchorOrders } = getVisibleAnchorItems()
  if (props.currentPrice <= 0 && anchorBlocks.length === 0 && anchorOrders.length === 0) return false
  viewportAnchor.value = createPriceViewportAnchor({
    currentPrice: props.currentPrice,
    blocks: anchorBlocks,
    orders: anchorOrders,
  })
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, zoom.value)
  return true
}

const viewport = computed(() => {
  // When anchor is locked, avoid reading props.currentPrice / props.blocks / props.orders
  // so WebSocket price ticks do not invalidate viewport, priceTicks, or order layout!
  if (viewportAnchor.value && viewportAnchor.value.baseSpan > 0 && viewportAnchor.value.baseCenter > 0) {
    return computePriceViewport({
      currentPrice: 0,
      blocks: [],
      anchor: viewportAnchor.value,
      zoom: zoom.value,
      panOffsetRatio: panOffsetRatio.value,
    })
  }
  const { blocks: anchorBlocks, orders: anchorOrders } = getVisibleAnchorItems()
  return computePriceViewport({
    currentPrice: props.currentPrice,
    blocks: anchorBlocks,
    orders: anchorOrders,
    anchor: null,
    zoom: zoom.value,
    panOffsetRatio: panOffsetRatio.value,
  })
})

const isPriceInView = (price: number) => {
  const y = priceToPercentY(price, viewport.value.minPrice, viewport.value.maxPrice)
  return y >= 1 && y <= 99
}

const priceTicks = computed(() => {
  const targetCount = Math.max(6, Math.min(12, Math.round(canvasHeight.value / 48)))
  return generateNicePriceTicks(viewport.value.minPrice, viewport.value.maxPrice, targetCount)
})

const currentPriceYPct = computed(() => {
  return priceToPercentY(props.currentPrice, viewport.value.minPrice, viewport.value.maxPrice)
})

const currentPriceYPx = computed(() => {
  return (currentPriceYPct.value / 100) * canvasHeight.value
})

const isCurrentPriceInView = computed(() => {
  return currentPriceYPct.value >= 1 && currentPriceYPct.value <= 99
})

// Reuses array reference across live WS PnL ticks so PAVA blockLayout & orderDisplayMeta don't recompute 20x/sec
const blockLayoutAnchors = computed<Array<{ id: string; entryPrice: number }>>((prev) => {
  const next = props.blocks
  if (
    prev
    && prev.length === next.length
    && prev.every((item, idx) => item.id === next[idx]!.id && item.entryPrice === next[idx]!.entryPrice)
  ) {
    return prev
  }
  return next.map(block => ({ id: block.id, entryPrice: block.entryPrice }))
})

// Compute collision-free layout across ALL blocks first so scrolling blocks across viewport edges never shifts neighbors
const blockLayout = computed(() => {
  return computeBlockLayoutPositions(
    blockLayoutAnchors.value,
    viewport.value.minPrice,
    viewport.value.maxPrice,
    canvasHeight.value,
    30
  )
})

const visibleBlocks = computed(() => {
  const height = canvasHeight.value
  const padPx = 48
  return props.blocks.filter((block) => {
    const pos = blockLayout.value[block.id]
    if (!pos) return false
    return (
      (pos.displayY >= -padPx && pos.displayY <= height + padPx)
      || (pos.anchorY >= -padPx && pos.anchorY <= height + padPx)
    )
  })
})

const visibleOrders = computed(() => {
  return props.orders.filter((order) => {
    if (order.type === OrderSide.BUY && !layers.value.buyOrders) return false
    if (order.type === OrderSide.SELL && !layers.value.sellOrders) return false
    const p = getOrderDisplayPrice(order)
    return p >= viewport.value.minPrice && p <= viewport.value.maxPrice
  })
})

const visibleServerTriggerRules = computed(() => {
  return activeServerTriggerRules.value.filter((rule) => {
    if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule)) return true
    return isPriceInView(getRuleDisplayPrice(rule))
  })
})

const visibleServerTriggerGroups = computed<Array<LadderTriggerGroup<LadderDisplayTrigger>>>(() => {
  return groupCoincidentArmedTriggers(visibleServerTriggerRules.value, getRuleKey)
})

const visibleGridPreviewLevels = computed(() => {
  return (props.gridPreviewLevels ?? []).filter(level => isPriceInView(level.price))
})

const blockCoverage = computed(() => {
  if (props.blockCoverage) return props.blockCoverage
  return computeBlockOrderCoverage({
    blocks: props.blocks,
    orders: props.orders,
    autoSellRules: props.autoSellRules,
  })
})

const orderLinkEstimates = computed(() => {
  if (props.orderLinkEstimates) return props.orderLinkEstimates
  return computeOrderLinkEstimates({
    blocks: props.blocks,
    orders: props.orders,
    coverage: blockCoverage.value,
  })
})

const linkedOrdersByBlockId = computed<Record<string, OrderData[]>>(() => {
  const orderById = new Map(props.orders.map(o => [o.id, o]))
  const map: Record<string, OrderData[]> = {}
  for (const [blockId, cov] of Object.entries(blockCoverage.value)) {
    if (!cov.linkedOrderIds.length) continue
    const list: OrderData[] = []
    for (const orderId of cov.linkedOrderIds) {
      const ord = orderById.get(orderId)
      if (ord && ord.type === OrderSide.SELL) list.push(ord)
    }
    if (list.length > 0) map[blockId] = list
  }
  return map
})

const highlightedOrderIdSet = computed(() => {
  const ids = new Set<string>()
  const activeId = hoveredBlockId.value ?? expandedBlockId.value
  if (activeId) {
    for (const orderId of blockCoverage.value[activeId]?.linkedOrderIds ?? []) {
      ids.add(orderId)
    }
  }
  if (hoveredOrderId.value) {
    ids.add(hoveredOrderId.value)
  }
  return ids
})

const isTriggerGroupDragging = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (!draggingTrigger.value) return false
  const dragKey = getRuleKey(draggingTrigger.value.rule)
  return group.rules.some(rule => getRuleKey(rule) === dragKey)
}

const isTriggerGroupHighlighted = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (hoveredTriggerId.value === group.key || expandedTriggerGroupKey.value === group.key) return true
  if (isTriggerGroupDragging(group)) return true
  const activeBlockId = hoveredBlockId.value ?? expandedBlockId.value
  if (!activeBlockId) return false
  return group.rules.some(rule => rule.side === 'sell' && rule.blockId === activeBlockId)
}

const highlightedBlockIdSet = computed(() => {
  const ids = new Set<string>()
  const activeGroupKey = expandedTriggerGroupKey.value ?? hoveredTriggerId.value
  if (layers.value.triggers && activeGroupKey) {
    const activeGroup = visibleServerTriggerGroups.value.find(g => g.key === activeGroupKey)
    if (activeGroup) {
      for (const rule of activeGroup.rules) {
        if (rule.side === 'sell') ids.add(rule.blockId)
      }
    }
  }
  if (draggingTrigger.value && draggingTrigger.value.rule.side === 'sell') {
    ids.add(draggingTrigger.value.rule.blockId)
  }

  const orderId = draggingOrder.value?.order.id ?? hoveredOrderId.value
  if (orderId && visibleOrders.value.some(o => o.id === orderId)) {
    for (const blockId of orderLinkEstimates.value[orderId]?.linkedBlockIds ?? []) {
      ids.add(blockId)
    }
  }
  return ids
})

const simulatedBeDeltaLabel = computed(() => {
  if (!props.simulatedBePrice || !props.breakEvenPrice || props.breakEvenPrice <= 0) return ''
  const pct = ((props.simulatedBePrice - props.breakEvenPrice) / props.breakEvenPrice) * 100
  if (Math.abs(pct) < 0.05) return ''
  return ` ${formatSignedPercent(pct, 1)}`
})

const orderLivePnlById = computed<Record<string, { pnlUsd: number; pnlPct: number }>>(() => {
  const result: Record<string, { pnlUsd: number; pnlPct: number }> = {}
  for (const order of visibleOrders.value) {
    if (order.type !== OrderSide.SELL) continue
    const est = orderLinkEstimates.value[order.id]
    if (!est || est.avgEntryPrice <= 0) continue
    const price = getOrderDisplayPrice(order)
    result[order.id] = {
      pnlUsd: (price - est.avgEntryPrice) * order.qty,
      pnlPct: ((price - est.avgEntryPrice) / est.avgEntryPrice) * 100,
    }
  }
  return result
})

const visibleBlockYs = computed(() => {
  if (!layers.value.blocks) return [] as number[]
  const height = canvasHeight.value
  const padPx = 48
  const ys: number[] = []
  for (const pos of Object.values(blockLayout.value)) {
    if (
      (pos.displayY >= -padPx && pos.displayY <= height + padPx)
      || (pos.anchorY >= -padPx && pos.anchorY <= height + padPx)
    ) {
      ys.push(pos.displayY)
    }
  }
  return ys
})

const isYBlockedByBlock = (yPx: number) => {
  return visibleBlockYs.value.some(blockY => Math.abs(blockY - yPx) < 22)
}

const shouldShowTriggerGroupBadge = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (isTriggerGroupDragging(group)) return true
  if (isTriggerGroupHighlighted(group)) return true
  const yPct = priceToPercentY(getGroupDisplayPrice(group), viewport.value.minPrice, viewport.value.maxPrice)
  const yPx = (yPct / 100) * canvasHeight.value
  return !isYBlockedByBlock(yPx)
}

const HOVER_BRIDGE_DELAY_MS = 160
let triggerHoverLeaveTimer: ReturnType<typeof setTimeout> | undefined
let orderHoverLeaveTimer: ReturnType<typeof setTimeout> | undefined

const cancelHoverTimers = () => {
  if (triggerHoverLeaveTimer) {
    clearTimeout(triggerHoverLeaveTimer)
    triggerHoverLeaveTimer = undefined
  }
  if (orderHoverLeaveTimer) {
    clearTimeout(orderHoverLeaveTimer)
    orderHoverLeaveTimer = undefined
  }
}

const clearHoverStates = () => {
  cancelHoverTimers()
  hoverPrice.value = null
  isHoveringAxis.value = false
  hoveredBlockId.value = null
  hoveredOrderId.value = null
  hoveredTriggerId.value = null
}

const onBlockHover = (blockId: string | null) => {
  hoveredBlockId.value = blockId
  if (blockId) {
    cancelHoverTimers()
    hoveredOrderId.value = null
    hoveredTriggerId.value = null
  }
}

const onTriggerHoverEnter = (ruleKey: string) => {
  cancelHoverTimers()
  hoveredOrderId.value = null
  hoveredTriggerId.value = ruleKey
}

const onTriggerHoverLeave = (ruleKey: string) => {
  if (triggerHoverLeaveTimer) clearTimeout(triggerHoverLeaveTimer)
  triggerHoverLeaveTimer = setTimeout(() => {
    triggerHoverLeaveTimer = undefined
    if (hoveredTriggerId.value === ruleKey) {
      hoveredTriggerId.value = null
    }
  }, HOVER_BRIDGE_DELAY_MS)
}

const onOrderHoverEnter = (orderId: string) => {
  cancelHoverTimers()
  hoveredTriggerId.value = null
  hoveredOrderId.value = orderId
}

const onOrderHoverLeave = (orderId: string) => {
  if (orderHoverLeaveTimer) clearTimeout(orderHoverLeaveTimer)
  orderHoverLeaveTimer = setTimeout(() => {
    orderHoverLeaveTimer = undefined
    if (hoveredOrderId.value === orderId) {
      hoveredOrderId.value = null
    }
  }, HOVER_BRIDGE_DELAY_MS)
}

const orderDisplayMeta = computed(() => {
  const activeBlockId = hoveredBlockId.value ?? expandedBlockId.value
  const avoidY = activeBlockId ? (blockLayout.value[activeBlockId]?.displayY ?? null) : null
  return computeOrderDisplayMeta({
    orders: visibleOrders.value.map(order => ({
      id: order.id,
      yPx: (getOrderDisplayYPct(order) / 100) * canvasHeight.value,
      bucket: order.type,
    })),
    highlightedIds: highlightedOrderIdSet.value,
    // Never pass hoveredOrderId here: reprioritizing on hover would shift a nudged chip out from under the cursor!
    priorityOrderId: draggingOrder.value?.order.id ?? null,
    blockYPositions: visibleBlockYs.value,
    avoidY,
    canvasHeightPx: canvasHeight.value,
  })
})

const triggerAxisMeta = computed(() => {
  const activeBlockId = hoveredBlockId.value ?? expandedBlockId.value
  return computeAxisCollapseMeta(
    visibleServerTriggerGroups.value.map((group) => {
      const linkedToActiveBlock = Boolean(
        activeBlockId && group.rules.some(rule => rule.side === 'sell' && rule.blockId === activeBlockId)
      )
      const priority = isTriggerGroupDragging(group)
        ? 0
        : (expandedTriggerGroupKey.value === group.key || linkedToActiveBlock)
            ? 1
            : 2
      return {
        id: group.key,
        yPx: (priceToPercentY(getGroupDisplayPrice(group), viewport.value.minPrice, viewport.value.maxPrice) / 100) * canvasHeight.value,
        priority,
        weight: group.rules.length,
        bucket: group.mode === 'trailing_buy' ? 'buy' : 'sell',
      }
    })
  )
})

const formatCollapsedPricesNote = (prices: number[], noun: string, totalCount?: number) => {
  const sorted = prices.filter(p => Number.isFinite(p) && p > 0).toSorted((a, b) => b - a)
  const preview = sorted.slice(0, 6).map(p => formatAxisPrice(p)).join(', ')
  const suffix = sorted.length > 6 ? '…' : ''
  return `${totalCount ?? sorted.length} ${noun} в этой зоне: ${preview}${suffix}`
}

const getOrderAxisTooltip = (order: OrderData) => {
  const meta = orderDisplayMeta.value[order.id]
  if (meta && meta.axisCount > 1) {
    const orderById = new Map(visibleOrders.value.map(o => [o.id, o]))
    const prices = [getOrderDisplayPrice(order)]
    for (const id of meta.collapsedOrderIds) {
      const collapsed = orderById.get(id)
      if (collapsed) prices.push(getOrderDisplayPrice(collapsed))
    }
    return `${formatCollapsedPricesNote(prices, 'орд.', meta.axisCount)} · Потяни вверх/вниз для масштаба`
  }
  return 'Потяни вверх/вниз для масштаба шкалы · Двойной клик — купить по цене'
}

const getTriggerAxisTooltip = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  const meta = triggerAxisMeta.value[group.key]
  if (meta && meta.collapsedIds.length > 0) {
    const groupByKey = new Map(visibleServerTriggerGroups.value.map(g => [g.key, g]))
    const prices = [getGroupDisplayPrice(group)]
    for (const key of meta.collapsedIds) {
      const collapsed = groupByKey.get(key)
      if (collapsed) prices.push(getGroupDisplayPrice(collapsed))
    }
    const base = group.rules.length > 1 ? `${getGroupTooltip(group)} · ` : ''
    return `${base}${formatCollapsedPricesNote(prices, 'тригг.', meta.axisCount)}`
  }
  return group.rules.length > 1
    ? getGroupTooltip(group)
    : 'Потяни вверх/вниз для масштаба шкалы · Двойной клик — купить по цене'
}

const selectedBlocks = computed(() => {
  return props.blocks.filter(block => selectedBlockIdSet.value.has(block.id))
})

const selectionKey = computed(() => JSON.stringify(selectedBlocks.value.map(block => [
  block.id, block.qty, block.sourceOrderIds, blockCoverage.value[block.id]?.linkedOrderAllocations,
  props.autoSellRules[block.id]?.map(rule => [rule.id, rule.qty, rule.targetPrice, rule.armed]),
])))

const selectedCancellableCount = computed(() => {
  const orderIds = new Set<string>()
  const triggerIds = new Set<string>()
  for (const block of selectedBlocks.value) {
    for (const orderId of blockCoverage.value[block.id]?.linkedOrderIds ?? []) {
      orderIds.add(orderId)
    }
    for (const rule of props.autoSellRules[block.id] ?? []) {
      if (rule.enabled && (rule.mode === 'auto' || rule.mode === 'trailing')) {
        triggerIds.add(getRuleKey(rule))
      }
    }
  }
  return orderIds.size + triggerIds.size
})

const mergePreview = computed(() => computeMergedPreview(selectedBlocks.value))

const dragMergePreviewPrice = computed(() => {
  if (!draggingMergeBlockId.value || !dropTargetBlockId.value) return 0
  const src = props.blocks.find(b => b.id === draggingMergeBlockId.value)
  const dst = props.blocks.find(b => b.id === dropTargetBlockId.value)
  if (!src || !dst || src.id === dst.id) return 0
  return computeMergedPreview([src, dst]).avgPrice
})

const trailStopPreview = computed(() => {
  if (!layers.value.triggers) return null

  let rule: LadderDisplayTrigger | null = null
  let anchorPrice = 0

  if (draggingTrigger.value) {
    const draggedRule = draggingTrigger.value.rule
    if (!draggedRule.armed && isTrailRule(draggedRule) && !getDraggingTriggerInvalidReason(draggedRule)) {
      rule = draggedRule
      anchorPrice = draggingTrigger.value.currentPrice
    }
  } else if (hoveredTriggerId.value) {
    const hoveredGroup = visibleServerTriggerGroups.value.find(group => group.key === hoveredTriggerId.value)
    if (hoveredGroup && hoveredGroup.rules.length === 1 && !hoveredGroup.armed && isTrailRule(hoveredGroup.rules[0]!)) {
      rule = hoveredGroup.rules[0]!
      anchorPrice = getRuleLinePrice(rule)
    }
  }

  if (!rule || !(anchorPrice > 0)) return null
  const trailPct = rule.trailPct ?? 1.5
  const stopPrice = computeTrailingPreviewStop(rule.mode, anchorPrice, trailPct)
  if (!(stopPrice > 0)) return null

  const { minPrice, maxPrice } = viewport.value
  const stopYPct = priceToPercentY(stopPrice, minPrice, maxPrice)
  if (stopYPct < 1 || stopYPct > 99) return null

  const anchorYPx = (priceToPercentY(anchorPrice, minPrice, maxPrice) / 100) * canvasHeight.value
  const stopYPx = (stopYPct / 100) * canvasHeight.value
  const pctText = trimFixed(trailPct, rule.trailStrategy === 'atr' ? 1 : 2)

  return {
    stopPrice,
    stopYPct,
    showPill: Math.abs(stopYPx - anchorYPx) >= 18,
    pillLabel: rule.mode === 'trailing_buy' ? `Отскок +${pctText}%` : `Откат −${pctText}%`,
  }
})

const getRuleLinePrice = (rule: LadderDisplayTrigger) => {
  if ((rule.mode === 'trailing' || rule.mode === 'trailing_buy') && rule.armed && rule.trailStopPrice && rule.trailStopPrice > 0) {
    return rule.trailStopPrice
  }
  return rule.targetPrice
}

const getRuleDisplayPrice = (rule: LadderDisplayTrigger) => {
  if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule)) {
    return draggingTrigger.value.currentPrice
  }
  return getRuleLinePrice(rule)
}

const getRuleBaseEntry = (rule: LadderDisplayTrigger) => {
  if (rule.side === 'buy' || rule.targetPrice <= 0 || rule.profitPct <= -100) return 0
  return rule.targetPrice / (1 + rule.profitPct / 100)
}

const getDraggingTriggerInvalidReason = (rule: LadderDisplayTrigger): string => {
  if (!draggingTrigger.value || getRuleKey(draggingTrigger.value.rule) !== getRuleKey(rule)) return ''
  const nextPrice = draggingTrigger.value.currentPrice
  if (rule.mode === 'trailing_buy') {
    return props.currentPrice > 0 && nextPrice >= props.currentPrice ? 'ниже цены!' : ''
  }
  const baseEntry = getRuleBaseEntry(rule)
  if (baseEntry > 0 && nextPrice <= baseEntry) return 'выше входа!'
  if (props.currentPrice > 0 && nextPrice <= props.currentPrice) return 'выше цены!'
  return ''
}

const getRuleTooltip = (rule: LadderDisplayTrigger) => {
  const isKnifeBuy = rule.mode === 'trailing_buy' && Boolean(rule.antiKnifeActive)
  const wickText = isKnifeBuy ? 'анти-нож 10с' : 'анти-шпилька 4с'
  const atrNote = rule.trailStrategy === 'atr'
    ? ` · ATR (${ATR_TRAIL_PRESETS[resolveAtrPreset(rule.atrPreset)].label}, 15m${rule.atrPct ? ` ${trimFixed(rule.atrPct, 2)}%` : ''}) · ${wickText}`
    : ''
  const breachNote = rule.breachStartedAt && rule.breachStartedAt > 0 ? ' · подтверждение пробоя...' : ''
  const coverNote = rule.mode === 'trailing_buy' && rule.autoCover
    ? ` · Авто-тейк ${rule.autoCover.limitSharePct}/${100 - rule.autoCover.limitSharePct} (+${rule.autoCover.limitPct}%/+${rule.autoCover.trlPct}%)`
    : ''
  if (!isTriggerDraggable(rule)) {
    if (rule.mode === 'trailing_buy') {
      const low = rule.lowWater && rule.lowWater > 0 ? rule.lowWater : rule.targetPrice
      return `Трейл-покупка активна · дно ${formatAxisPrice(low)} · отскок +${trimFixed(rule.trailPct ?? 1.5, 2)}%${atrNote}${coverNote}${breachNote} · Нажми, чтобы изменить`
    }
    const baseEntry = getRuleBaseEntry(rule)
    const entryPart = baseEntry > 0 ? ` · вход ${formatAxisPrice(baseEntry)}` : ''
    const highPart = rule.highWater && rule.highWater > 0 ? ` · пик ${formatAxisPrice(rule.highWater)}` : ''
    return `Трейлинг активен${entryPart}${highPart} · стоп −${trimFixed(rule.trailPct ?? 1.5, 2)}%${atrNote}${breachNote} · Нажми, чтобы изменить`
  }
  return `Потяни вверх/вниз, чтобы изменить цену активации триггера${atrNote}${coverNote}`
}

const getRuleDisplayLabel = (rule: LadderDisplayTrigger) => {
  const invalidReason = getDraggingTriggerInvalidReason(rule)
  const isDraggingThis = Boolean(draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule))
  const hasInlinePctBtn = Boolean(rule.id) && !isDraggingThis
  if (rule.mode === 'trailing_buy') {
    if (invalidReason) return `TRL BUY · ${invalidReason}`
    const sizeLabel = isQuoteBuyTrigger(rule)
      ? `$${trimFixed(rule.quoteAmount ?? 0, 2)}`
      : `${formatQty(rule.qty)} ${props.baseCoin}`
    if (isDraggingThis) {
      return `TRL BUY · ${sizeLabel} (+${trimFixed(rule.trailPct ?? 1.5, 2)}%)`
    }
    if (rule.armed) {
      return hasInlinePctBtn
        ? `BUY STOP · ${sizeLabel}`
        : `BUY STOP · ${sizeLabel} (дно ${formatAxisPrice(rule.lowWater ?? rule.targetPrice)})`
    }
    return hasInlinePctBtn
      ? `TRL BUY · ${sizeLabel}`
      : `TRL BUY · ${sizeLabel} (+${trimFixed(rule.trailPct ?? 1.5, 2)}%)`
  }
  if (isDraggingThis) {
    const prefix = rule.mode === 'trailing' ? 'TRL' : 'AUTO'
    if (invalidReason) return `${prefix} · ${invalidReason}`
    const newPrice = draggingTrigger.value!.currentPrice
    const baseEntry = getRuleBaseEntry(rule)
    const livePct = baseEntry > 0 ? ((newPrice - baseEntry) / baseEntry) * 100 : rule.profitPct
    return `${prefix} ${livePct >= 0 ? '+' : ''}${trimFixed(livePct, 1)}% · ${formatQty(rule.qty)}`
  }
  if (rule.mode === 'trailing') {
    if (rule.armed) {
      const baseEntry = getRuleBaseEntry(rule)
      const stopPrice = getRuleLinePrice(rule)
      const stopPct = baseEntry > 0 && stopPrice > 0 ? ((stopPrice - baseEntry) / baseEntry) * 100 : null
      const pctPart = stopPct !== null ? ` ${stopPct >= 0 ? '+' : ''}${trimFixed(stopPct, 1)}%` : ''
      return `TRAIL STOP${pctPart} · ${formatQty(rule.qty)}`
    }
    return hasInlinePctBtn
      ? `TRL +${trimFixed(rule.profitPct, 1)}% · ${formatQty(rule.qty)}`
      : `TRL +${trimFixed(rule.profitPct, 1)}% (−${trimFixed(rule.trailPct ?? 1.5, 2)}%) · ${formatQty(rule.qty)}`
  }
  return `AUTO +${trimFixed(rule.profitPct, 1)}% · ${formatQty(rule.qty)}`
}

const getGroupDisplayPrice = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (group.rules.length === 1) return getRuleDisplayPrice(group.rules[0]!)
  return group.price
}

const getGroupInvalidReason = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (group.rules.length !== 1) return ''
  return getDraggingTriggerInvalidReason(group.rules[0]!)
}

const getGroupExtremeLabel = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (group.mode === 'trailing_buy') {
    const lows = group.rules.map(r => r.lowWater ?? r.targetPrice).filter(v => v > 0)
    return lows.length > 0 ? `дно ${formatAxisPrice(Math.min(...lows))}` : ''
  }
  const highs = group.rules.map(r => r.highWater ?? 0).filter(v => v > 0)
  return highs.length > 0 ? `пик ${formatAxisPrice(Math.max(...highs))}` : ''
}

const getGroupTooltip = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (group.rules.length === 1) return getRuleTooltip(group.rules[0]!)
  const extreme = getGroupExtremeLabel(group)
  return `${group.rules.length} активных стопа на этом уровне${extreme ? ` · ${extreme}` : ''} · Нажми, чтобы раскрыть`
}

const getGroupDisplayLabel = (group: LadderTriggerGroup<LadderDisplayTrigger>) => {
  if (group.rules.length === 1) return getRuleDisplayLabel(group.rules[0]!)
  if (group.mode === 'trailing_buy') {
    const allQuote = group.rules.every(r => isQuoteBuyTrigger(r))
    const allBase = group.rules.every(r => !isQuoteBuyTrigger(r))
    if (allQuote) {
      const totalQuote = group.rules.reduce((sum, r) => sum + (r.quoteAmount ?? 0), 0)
      return `BUY STOP ×${group.rules.length} · $${trimFixed(totalQuote, 2)}`
    }
    if (allBase) {
      const totalQty = group.rules.reduce((sum, r) => sum + r.qty, 0)
      return `BUY STOP ×${group.rules.length} · ${formatQty(totalQty)} ${props.baseCoin}`
    }
    return `BUY STOP ×${group.rules.length}`
  }
  const totalQty = group.rules.reduce((sum, r) => sum + r.qty, 0)
  return `TRAIL STOP ×${group.rules.length} · ${formatQty(totalQty)}`
}

const getGroupedRuleSummary = (rule: LadderDisplayTrigger) => {
  if (rule.mode === 'trailing_buy') {
    const sizeLabel = isQuoteBuyTrigger(rule)
      ? `$${trimFixed(rule.quoteAmount ?? 0, 2)}`
      : `${formatQty(rule.qty)} ${props.baseCoin}`
    return rule.id ? sizeLabel : `${sizeLabel} · +${trimFixed(rule.trailPct ?? 1.5, 2)}%`
  }
  const baseEntry = getRuleBaseEntry(rule)
  const stopPrice = getRuleLinePrice(rule)
  const stopPct = baseEntry > 0 && stopPrice > 0 ? ((stopPrice - baseEntry) / baseEntry) * 100 : null
  const entryText = baseEntry > 0 ? `Вход ${formatAxisPrice(baseEntry)}` : 'Блок'
  const pctText = stopPct !== null ? ` · ${stopPct >= 0 ? '+' : ''}${trimFixed(stopPct, 1)}%` : ''
  return `${entryText}${pctText} · ${formatQty(rule.qty)}`
}

const getArmRuleTooltip = (rule: LadderDisplayTrigger) => {
  if (!(props.currentPrice > 0)) return 'Ожидание текущей цены'
  const pct = trimFixed(rule.trailPct ?? 1.5, rule.trailStrategy === 'atr' ? 1 : 2)
  if (rule.mode === 'trailing_buy') {
    return `Активировать трейл-покупку сейчас от ${formatAxisPrice(props.currentPrice)} (отскок +${pct}%)`
  }
  const baseEntry = getRuleBaseEntry(rule)
  const belowEntry = baseEntry > 0 && props.currentPrice < baseEntry
    ? ' · ниже цены входа'
    : ''
  return `Активировать трейлинг сейчас от ${formatAxisPrice(props.currentPrice)} (стоп −${pct}%)${belowEntry}`
}

const armAutoRuleFromLine = (ruleId?: string) => {
  if (!ruleId || props.updatingTrail || props.batchBusy || Boolean(props.busyBlockId) || !(props.currentPrice > 0)) return
  emit('arm-auto-rule', {
    ruleId,
    onSuccess: () => {
      closeTriggerPopover()
    },
  })
}

const isPriceInLowerHalf = (price: number) => {
  const yPct = priceToPercentY(price, viewport.value.minPrice, viewport.value.maxPrice)
  return yPct > 52
}

const toggleTriggerGroupExpand = (groupKey: string) => {
  showLayersMenu.value = false
  expandedBlockId.value = null
  closeOrderQtyEdit()
  if (expandedTriggerGroupKey.value === groupKey) {
    closeTriggerPopover()
    return
  }
  const group = visibleServerTriggerGroups.value.find(g => g.key === groupKey)
  expandedTriggerGroupKey.value = groupKey
  expandedTriggerRuleKeys = group ? group.rules.map(getRuleKey) : []
  expandedGroupIsSingle = false
  editingGroupAll.value = false
  editingGroupRuleId.value = null
}

const getOrderDisplayPrice = (order: OrderData) => {
  if (draggingOrder.value?.order.id === order.id) return draggingOrder.value.currentPrice
  return order.price
}

const getOrderDisplayYPct = (order: OrderData) => {
  return priceToPercentY(getOrderDisplayPrice(order), viewport.value.minPrice, viewport.value.maxPrice)
}

const formatAxisPrice = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1000) return formatFixedNumber(value, 1)
  const tickSize = props.instrumentRules?.tickSize
  const decimals = tickSize
    ? Math.max(2, Math.min(8, getStepDecimals(tickSize, 2)))
    : adaptivePriceDecimals(value)
  return formatFixedNumber(value, decimals)
}

const formatQty = (value: number) => formatAdaptiveQty(value, props.instrumentRules?.qtyStep)

const DRAWER_TOP_CLEARANCE_PX = 40
const DRAWER_BOTTOM_MARGIN_PX = 8
const BLOCK_HALF_HEIGHT_PX = 13

const expandedDrawerLayout = computed(() => {
  const blockId = expandedBlockId.value
  if (!blockId) return null
  const y = blockLayout.value[blockId]?.displayY ?? 0
  const spaceAbove = Math.max(0, y - BLOCK_HALF_HEIGHT_PX - DRAWER_TOP_CLEARANCE_PX)
  const spaceBelow = Math.max(0, canvasHeight.value - (y + BLOCK_HALF_HEIGHT_PX) - DRAWER_BOTTOM_MARGIN_PX)
  const expandUpward = spaceAbove > spaceBelow
  const maxHeight = Math.max(120, Math.floor(expandUpward ? spaceAbove : spaceBelow))
  return { expandUpward, maxHeight }
})

const toggleExpand = (blockId: string) => {
  showLayersMenu.value = false
  closeTriggerPopover()
  closeOrderQtyEdit()
  expandedBlockId.value = expandedBlockId.value === blockId ? null : blockId
}

const toggleSelect = (blockId: string) => {
  if (selectedBlockIdSet.value.has(blockId)) {
    selectedBlockIds.value = selectedBlockIds.value.filter(id => id !== blockId)
  } else {
    selectedBlockIds.value = [...selectedBlockIds.value, blockId]
  }
}

const clearSelection = () => {
  selectedBlockIds.value = []
}

const confirmMerge = () => {
  if (selectedBlocks.value.length < 2) return
  const allSourceOrderIds = selectedBlocks.value.flatMap(block => block.sourceOrderIds)
  emit('merge', allSourceOrderIds)
  clearSelection()
  expandedBlockId.value = null
}

const confirmBatchTp = (payload: {
  mode: AutoSellMode
  profitPct: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
}) => {
  if (selectedBlocks.value.length < 2) return
  emit('batch-take-profit', {
    blocks: [...selectedBlocks.value],
    mode: payload.mode,
    profitPct: payload.profitPct,
    trailPct: payload.trailPct,
    trailStrategy: payload.trailStrategy,
    atrPreset: payload.atrPreset,
  })
  clearSelection()
}

const confirmBatchCancel = () => {
  if (selectedBlocks.value.length < 2 || selectedCancellableCount.value === 0) return
  emit('batch-cancel', [...selectedBlocks.value])
  clearSelection()
}

const confirmBatchSell = () => {
  if (selectedBlocks.value.length < 2) return
  emit('batch-market-sell', [...selectedBlocks.value])
  clearSelection()
}

const handleEscape = (): boolean => {
  if (showLayersMenu.value) {
    showLayersMenu.value = false
    return true
  }
  if (expandedTriggerGroupKey.value) {
    closeTriggerPopover()
    return true
  }
  if (editingOrderQtyId.value) {
    closeOrderQtyEdit()
    return true
  }
  if (expandedBlockId.value) {
    expandedBlockId.value = null
    return true
  }
  if (selectedBlockIds.value.length > 0) {
    clearSelection()
    return true
  }
  return false
}

const clampPanOffsetRatio = (nextPan: number, targetZoom = zoom.value) => {
  const anchor = viewportAnchor.value
  if (!anchor || anchor.baseSpan <= 0 || anchor.baseCenter <= 0) {
    return Math.min(LADDER_MAX_PAN_RATIO, Math.max(-LADDER_MAX_PAN_RATIO, nextPan))
  }
  const clampedZoom = Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, targetZoom))
  const span = anchor.baseSpan / clampedZoom
  const minPan = Math.max(-LADDER_MAX_PAN_RATIO, (span * 0.501 - anchor.baseCenter) / anchor.baseSpan)
  return Math.min(LADDER_MAX_PAN_RATIO, Math.max(minPan, nextPan))
}

const zoomIn = () => {
  if (!viewportAnchor.value) captureViewportAnchor()
  const nextZoom = Math.min(LADDER_MAX_ZOOM, Number((zoom.value * 1.25).toFixed(3)))
  zoom.value = nextZoom
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
  hoverPrice.value = null
  persistCurrentViewport(true)
}

const zoomOut = () => {
  if (!viewportAnchor.value) captureViewportAnchor()
  const nextZoom = Math.max(LADDER_MIN_ZOOM, Number((zoom.value / 1.25).toFixed(3)))
  zoom.value = nextZoom
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
  hoverPrice.value = null
  persistCurrentViewport(true)
}

const centerOnCurrentPrice = () => {
  if (props.currentPrice <= 0) return
  if (!viewportAnchor.value) {
    captureViewportAnchor()
  }
  const anchor = viewportAnchor.value
  if (anchor && anchor.baseSpan > 0) {
    const targetPan = (props.currentPrice - anchor.baseCenter) / anchor.baseSpan
    if (Math.abs(targetPan) > LADDER_MAX_PAN_RATIO) {
      viewportAnchor.value = { baseCenter: props.currentPrice, baseSpan: anchor.baseSpan }
      panOffsetRatio.value = 0
    } else {
      panOffsetRatio.value = clampPanOffsetRatio(targetPan, zoom.value)
    }
  } else {
    panOffsetRatio.value = 0
  }
  hoverPrice.value = null
  persistCurrentViewport(true)
}

const resetViewport = () => {
  zoom.value = 1
  panOffsetRatio.value = 0
  hoverPrice.value = null
  if (captureViewportAnchor()) {
    persistCurrentViewport(true)
  }
}

const onWheel = (event: WheelEvent) => {
  const height = Math.max(240, canvasHeight.value)
  const pixelDeltaX = event.deltaMode === 1
    ? event.deltaX * 24
    : event.deltaMode === 2
      ? event.deltaX * 320
      : event.deltaX
  const pixelDeltaY = event.deltaMode === 1
    ? event.deltaY * 18
    : event.deltaMode === 2
      ? event.deltaY * height
      : event.deltaY

  // Let intentional horizontal trackpad swipes bubble up to switch pinned pairs without nudging the ladder
  if (Math.abs(pixelDeltaX) > Math.abs(pixelDeltaY) * 1.5 && Math.abs(pixelDeltaX) >= 4) {
    return
  }

  if (pixelDeltaY === 0) return
  if (!viewportAnchor.value) captureViewportAnchor()

  // Modifier + wheel (or macOS trackpad pinch, which sets ctrlKey) zooms; plain scroll pans vertically
  if (event.ctrlKey || event.metaKey || event.altKey) {
    const factor = Math.exp(-pixelDeltaY * 0.004)
    const nextZoom = Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, Number((zoom.value * factor).toFixed(3))))
    zoom.value = nextZoom
    panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
  } else {
    const panDelta = (-pixelDeltaY / height) / zoom.value
    panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value + panDelta)
  }
  persistCurrentViewport()
  clearHoverStates()
}

let lastAxisDownAt = 0
let lastAxisDownY = 0

const safeSetPointerCapture = (el: HTMLElement | null | undefined, pointerId: number) => {
  try {
    el?.setPointerCapture?.(pointerId)
  } catch {
    // Ignore synthetic or already-ended pointers
  }
}

const safeReleasePointerCapture = (el: HTMLElement | null | undefined, pointerId: number) => {
  try {
    el?.releasePointerCapture?.(pointerId)
  } catch {
    // Ignore if pointer capture was already released (e.g. window blur or touch cancel)
  }
}

const startAxisZoom = (event: PointerEvent) => {
  if (event.button !== 0) return
  const now = performance.now()
  if (now - lastAxisDownAt < 380 && Math.abs(event.clientY - lastAxisDownY) < 10) {
    lastAxisDownAt = 0
    draggingAxisZoom.value = null
    syncCanvasRect()
    const localY = event.clientY - cachedCanvasTop
    const ratio = cachedCanvasHeight > 0 ? Math.min(1, Math.max(0, localY / cachedCanvasHeight)) : 0.5
    const clickedPrice = yRatioToPrice(ratio, viewport.value.minPrice, viewport.value.maxPrice)
    clearHoverStates()
    emit('open-buy', clickedPrice > 0 ? clickedPrice : props.currentPrice)
    return
  }
  lastAxisDownAt = now
  lastAxisDownY = event.clientY
  syncCanvasRect()
  closeTriggerPopover()
  closeOrderQtyEdit()
  resetConfirmMarketOrder()
  clearHoverStates()
  draggingAxisZoom.value = {
    startY: event.clientY,
    startZoom: zoom.value,
    moved: false,
  }
  safeSetPointerCapture(canvasRef.value, event.pointerId)
}

const startDragOrder = (order: OrderData, event: PointerEvent) => {
  if (event.button !== 0 || order.conditional || order.takeProfit || props.executingMarketOrderId === order.id) return
  cancelHoverTimers()
  closeTriggerPopover()
  closeOrderQtyEdit()
  resetConfirmMarketOrder()
  syncCanvasRect()
  draggingOrder.value = {
    order,
    startY: event.clientY,
    currentPrice: order.price,
    moved: false,
  }
  safeSetPointerCapture(canvasRef.value, event.pointerId)
}

const startDragTrigger = (rule: LadderDisplayTrigger, event: PointerEvent) => {
  if (event.button !== 0) return
  if (!isTriggerDraggable(rule)) return
  cancelHoverTimers()
  closeTriggerPopover()
  closeOrderQtyEdit()
  syncCanvasRect()
  draggingTrigger.value = {
    rule,
    startY: event.clientY,
    currentPrice: getRuleLinePrice(rule),
    moved: false,
  }
  safeSetPointerCapture(canvasRef.value, event.pointerId)
}

const startDragMerge = ({ blockId, event }: { blockId: string; event: PointerEvent }) => {
  if (event.button !== 0) return
  syncCanvasRect()
  expandedBlockId.value = null
  closeTriggerPopover()
  closeOrderQtyEdit()
  draggingMergeBlockId.value = blockId
  dropTargetBlockId.value = null
  safeSetPointerCapture(canvasRef.value, event.pointerId)
}

const canShowCrosshair = computed(() => (
  !isHoveringAxis.value
  && !hoveredBlockId.value
  && !hoveredOrderId.value
  && !hoveredTriggerId.value
  && !expandedBlockId.value
  && !expandedTriggerGroupKey.value
  && !editingOrderQtyId.value
  && !showLayersMenu.value
  && !isDragging.value
  && !draggingAxisZoom.value
  && !draggingOrder.value
  && !draggingTrigger.value
  && !draggingMergeBlockId.value
))

const computeCanvasPointerPos = (event: PointerEvent) => {
  if (cachedCanvasHeight <= 0) syncCanvasRect()
  if (cachedCanvasHeight <= 0) return null
  const localY = event.clientY - cachedCanvasTop
  const ratio = Math.min(1, Math.max(0, localY / cachedCanvasHeight))
  return { ratio, localY }
}

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0) return
  resetConfirmMarketOrder()
  syncCanvasRect()
  isDragging.value = true
  pointerMoved.value = false
  dragStartX.value = event.clientX
  dragStartY.value = event.clientY
  dragStartPan.value = panOffsetRatio.value
  safeSetPointerCapture(event.currentTarget as HTMLElement | null, event.pointerId)
}

const onPointerMove = (event: PointerEvent) => {
  const pos = computeCanvasPointerPos(event)
  if (pos && canShowCrosshair.value) {
    hoverYPct.value = pos.ratio * 100
    hoverPrice.value = yRatioToPrice(pos.ratio, viewport.value.minPrice, viewport.value.maxPrice)
  }

  // If cursor moved onto empty canvas or empty right-axis background far from the hovered row, clear hover immediately
  const targetEl = event.target as HTMLElement | null
  const isEmptyBackdrop = targetEl === canvasRef.value || Boolean(targetEl?.classList?.contains('ladder-axis-zoom-zone'))
  if (
    pos
    && !draggingAxisZoom.value
    && !draggingOrder.value
    && !draggingTrigger.value
    && !draggingMergeBlockId.value
    && isEmptyBackdrop
  ) {
    if (hoveredOrderId.value) {
      const hoveredOrder = visibleOrders.value.find(o => o.id === hoveredOrderId.value)
      const orderY = hoveredOrder ? (getOrderDisplayYPct(hoveredOrder) / 100) * canvasHeight.value : -999
      if (Math.abs(pos.localY - orderY) > 26) {
        cancelHoverTimers()
        hoveredOrderId.value = null
      }
    }
    if (hoveredTriggerId.value) {
      const hoveredGroup = visibleServerTriggerGroups.value.find(g => g.key === hoveredTriggerId.value)
      const groupY = hoveredGroup
        ? (priceToPercentY(getGroupDisplayPrice(hoveredGroup), viewport.value.minPrice, viewport.value.maxPrice) / 100) * canvasHeight.value
        : -999
      if (Math.abs(pos.localY - groupY) > 26) {
        cancelHoverTimers()
        hoveredTriggerId.value = null
      }
    }
  }

  // 0. Handle TradingView-style vertical drag-to-zoom on right price axis
  if (draggingAxisZoom.value) {
    const deltaY = event.clientY - draggingAxisZoom.value.startY
    if (Math.abs(deltaY) > 4) {
      lastAxisDownAt = 0
      draggingAxisZoom.value.moved = true
      if (!viewportAnchor.value) captureViewportAnchor()
    }
    if (!draggingAxisZoom.value.moved) return
    const nextZoom = Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, Number((draggingAxisZoom.value.startZoom * Math.exp(-deltaY * 0.008)).toFixed(3))))
    zoom.value = nextZoom
    panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
    return
  }

  // 1. Handle vertical drag of open Bybit order
  if (draggingOrder.value && pos) {
    if (Math.abs(event.clientY - draggingOrder.value.startY) > 4) {
      draggingOrder.value.moved = true
    }
    draggingOrder.value.currentPrice = yRatioToPrice(pos.ratio, viewport.value.minPrice, viewport.value.maxPrice)
    return
  }

  // 1b. Handle vertical drag of server Auto / Trailing trigger
  if (draggingTrigger.value && pos) {
    if (Math.abs(event.clientY - draggingTrigger.value.startY) > 4) {
      draggingTrigger.value.moved = true
    }
    draggingTrigger.value.currentPrice = yRatioToPrice(pos.ratio, viewport.value.minPrice, viewport.value.maxPrice)
    return
  }

  // 2. Handle drag-to-merge block hover detection
  if (draggingMergeBlockId.value && pos) {
    let closestId: string | null = null
    let closestDist = 26
    for (const block of visibleBlocks.value) {
      if (block.id === draggingMergeBlockId.value) continue
      const y = blockLayout.value[block.id]?.displayY
      if (y === undefined) continue
      const dist = Math.abs(pos.localY - y)
      if (dist < closestDist) {
        closestDist = dist
        closestId = block.id
      }
    }
    dropTargetBlockId.value = closestId
    return
  }

  // 3. Handle canvas vertical pan (ignore predominantly horizontal swipes so touch pair-switching never triggers tap-to-buy)
  if (!isDragging.value || canvasHeight.value <= 0) return

  const deltaX = event.clientX - dragStartX.value
  const deltaY = event.clientY - dragStartY.value
  if (Math.abs(deltaY) > 4 || Math.abs(deltaX) > 6) {
    pointerMoved.value = true
  }
  if (Math.abs(deltaX) > Math.abs(deltaY) * 1.5 && Math.abs(deltaX) > 8) {
    return
  }
  if (!viewportAnchor.value && captureViewportAnchor()) {
    dragStartPan.value = panOffsetRatio.value
  }

  const panDelta = (deltaY / canvasHeight.value) / zoom.value
  panOffsetRatio.value = clampPanOffsetRatio(dragStartPan.value + panDelta)
}

const onPointerUp = (event: PointerEvent) => {
  if (draggingAxisZoom.value) {
    const moved = draggingAxisZoom.value.moved
    draggingAxisZoom.value = null
    safeReleasePointerCapture(canvasRef.value, event.pointerId)
    if (moved) persistCurrentViewport(true)
    return
  }

  if (draggingOrder.value) {
    const dragged = draggingOrder.value
    draggingOrder.value = null
    clearHoverStates()
    safeReleasePointerCapture(canvasRef.value, event.pointerId)
    if (dragged.moved && dragged.currentPrice > 0) {
      emit('edit-order', {
        orderId: dragged.order.id,
        newPrice: dragged.currentPrice,
        qty: dragged.order.qty,
        side: dragged.order.type,
      })
    }
    return
  }

  if (draggingTrigger.value) {
    const dragged = draggingTrigger.value
    draggingTrigger.value = null
    clearHoverStates()
    safeReleasePointerCapture(canvasRef.value, event.pointerId)
    if (dragged.moved && dragged.currentPrice > 0) {
      emit('edit-auto-rule', {
        ruleId: dragged.rule.id,
        blockId: dragged.rule.blockId,
        newTargetPrice: dragged.currentPrice,
      })
    }
    return
  }

  if (draggingMergeBlockId.value) {
    const srcId = draggingMergeBlockId.value
    const dstId = dropTargetBlockId.value
    draggingMergeBlockId.value = null
    dropTargetBlockId.value = null
    safeReleasePointerCapture(canvasRef.value, event.pointerId)

    if (dstId && dstId !== srcId) {
      const src = props.blocks.find(b => b.id === srcId)
      const dst = props.blocks.find(b => b.id === dstId)
      if (src && dst) {
        emit('merge', [...src.sourceOrderIds, ...dst.sourceOrderIds])
      }
    }
    return
  }

  if (!isDragging.value) return
  isDragging.value = false

  if (!pointerMoved.value) {
    if (showLayersMenu.value) {
      showLayersMenu.value = false
    } else if (expandedTriggerGroupKey.value) {
      closeTriggerPopover()
    } else if (editingOrderQtyId.value) {
      closeOrderQtyEdit()
    } else if (expandedBlockId.value) {
      expandedBlockId.value = null
    } else {
      const pos = computeCanvasPointerPos(event)
      if (pos) {
        const clickedPrice = yRatioToPrice(pos.ratio, viewport.value.minPrice, viewport.value.maxPrice)
        if (clickedPrice > 0) emit('open-buy', clickedPrice)
      }
    }
  } else {
    persistCurrentViewport(true)
  }
  safeReleasePointerCapture(event.currentTarget as HTMLElement | null, event.pointerId)
}

const abortActiveGestures = () => {
  draggingAxisZoom.value = null
  draggingOrder.value = null
  draggingTrigger.value = null
  draggingMergeBlockId.value = null
  dropTargetBlockId.value = null
  isDragging.value = false
  pointerMoved.value = false
  hoverPrice.value = null
  clearHoverStates()
}

const onPointerCancel = (event: PointerEvent) => {
  // Never commit live order edits, trigger moves, or block merges on an aborted pointer gesture
  abortActiveGestures()
  safeReleasePointerCapture(canvasRef.value, event.pointerId)
}

const onPointerLeave = () => {
  if (!draggingAxisZoom.value && !draggingOrder.value && !draggingTrigger.value && !draggingMergeBlockId.value) {
    hoverPrice.value = null
    clearHoverStates()
  }
}

const syncViewportFromStorage = (rawJson: string | null = readRawViewportStorage(), allowResetOnMissing = false) => {
  if (isDragging.value || Boolean(draggingAxisZoom.value)) return

  if (rawJson === null) {
    if (!allowResetOnMissing) return
    cancelPendingViewportPersist()
    viewportAnchor.value = null
    zoom.value = 1
    panOffsetRatio.value = 0
    if ((props.dataReady ?? true) && !props.loading && (props.currentPrice > 0 || props.blocks.length > 0)) {
      captureViewportAnchor()
    }
    return
  }

  const canonical = normalizeLegacyPair(props.pair, activeExchangeId)
  if (!canonical) return
  const nextSaved = parseSavedViewportMap(rawJson, activeExchangeId)[canonical]
  if (!nextSaved) return

  const currentSaved = getCurrentSavedViewport()
  const hasSavedAnchor = Boolean(nextSaved.baseCenter && nextSaved.baseSpan)
  const effectiveNext = hasSavedAnchor
    ? nextSaved
    : {
        zoom: nextSaved.zoom,
        panOffsetRatio: nextSaved.panOffsetRatio,
        ...(currentSaved?.baseCenter && currentSaved?.baseSpan
          ? { baseCenter: currentSaved.baseCenter, baseSpan: currentSaved.baseSpan }
          : {}),
      }
  if (areSavedViewportsEqual(currentSaved, effectiveNext)) return

  cancelPendingViewportPersist()
  if (hasSavedAnchor) {
    viewportAnchor.value = {
      baseCenter: nextSaved.baseCenter!,
      baseSpan: nextSaved.baseSpan!,
    }
  }
  zoom.value = nextSaved.zoom
  panOffsetRatio.value = clampPanOffsetRatio(nextSaved.panOffsetRatio, nextSaved.zoom)
}

const handleViewportStorageSync = (event: StorageEvent) => {
  if (event.key !== VIEWPORT_STORAGE_KEY && event.key !== null) return
  syncViewportFromStorage(event.key === null ? null : event.newValue, true)
}

// Flush pending debounced zoom/pan before Chrome freezes background timers, so stale timers never wake up and overwrite newer scales
const handleBeforeSuspend = () => {
  flushPendingViewportPersist()
  abortActiveGestures()
}

const handleWindowResume = () => {
  syncCanvasRect()
  syncViewportFromStorage()
}

const handlePageShow = (event: PageTransitionEvent) => {
  if (event.persisted) handleWindowResume()
}

const handleVisibilityChange = () => {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    handleBeforeSuspend()
  } else {
    handleWindowResume()
  }
}

watch(
  [() => props.pair, () => props.dayFilter],
  ([nextPair], [prevPair]) => {
    showLayersMenu.value = false
    expandedBlockId.value = null
    closeTriggerPopover()
    closeOrderQtyEdit()
    resetConfirmMarketOrder()
    clearHoverStates()
    selectedBlockIds.value = []
    if (nextPair !== prevPair) {
      abortActiveGestures()
      flushPendingViewportPersist()
      const saved = loadSavedViewport(nextPair)
      viewportAnchor.value = saved.anchor
      zoom.value = saved.zoom
      panOffsetRatio.value = saved.panOffsetRatio
    }
  }
)

watch(
  [
    () => props.dataReady ?? true,
    () => props.loading,
    () => props.currentPrice,
    () => props.blocks.length,
  ],
  ([isReady, isLoading]) => {
    // Wait for live price or open buy blocks before locking anchor so far-away moonbag orders never hijack a cold-restored scale
    if (isReady && !isLoading && !viewportAnchor.value && (props.currentPrice > 0 || props.blocks.length > 0)) {
      captureViewportAnchor()
    }
  },
  { immediate: true }
)

watch(
  () => props.blocks,
  (nextBlocks) => {
    if (
      selectedBlockIds.value.length === 0
      && !expandedBlockId.value
      && !hoveredBlockId.value
      && !draggingMergeBlockId.value
    ) {
      return
    }
    const validIds = new Set(nextBlocks.map(block => block.id))
    if (selectedBlockIds.value.length > 0) {
      const nextSelected = selectedBlockIds.value.filter(id => validIds.has(id))
      if (nextSelected.length !== selectedBlockIds.value.length) {
        selectedBlockIds.value = nextSelected
      }
    }
    if (expandedBlockId.value && !validIds.has(expandedBlockId.value)) {
      expandedBlockId.value = null
    }
    if (hoveredBlockId.value && !validIds.has(hoveredBlockId.value)) {
      hoveredBlockId.value = null
    }
    if (draggingMergeBlockId.value && !validIds.has(draggingMergeBlockId.value)) {
      draggingMergeBlockId.value = null
      dropTargetBlockId.value = null
    }
  }
)

watch(
  () => props.orders,
  (nextOrders) => {
    if (draggingOrder.value && !nextOrders.some(order => order.id === draggingOrder.value!.order.id)) {
      draggingOrder.value = null
    }
    if (editingOrderQtyId.value) {
      const live = nextOrders.find(order => order.id === editingOrderQtyId.value)
      if (!live || !canEditOrderQty(live)) {
        closeOrderQtyEdit()
      }
    }
    if (confirmMarketOrderId.value && !nextOrders.some(order => order.id === confirmMarketOrderId.value)) {
      resetConfirmMarketOrder()
    }
  }
)

watch(activeServerTriggerRules, (nextRules) => {
  if (!draggingTrigger.value) return
  const draggedKey = getRuleKey(draggingTrigger.value.rule)
  const live = nextRules.find(rule => getRuleKey(rule) === draggedKey)
  if (!live || !isTriggerDraggable(live)) {
    draggingTrigger.value = null
  }
})

watch(visibleOrders, (nextOrders) => {
  const validIds = new Set(nextOrders.map(order => order.id))
  if (hoveredOrderId.value && !validIds.has(hoveredOrderId.value)) {
    hoveredOrderId.value = null
  }
})

watch(orderDisplayMeta, (meta) => {
  if (hoveredOrderId.value && meta[hoveredOrderId.value]?.showChip === false && meta[hoveredOrderId.value]?.showAxis === false) {
    hoveredOrderId.value = null
  }
  if (editingOrderQtyId.value && meta[editingOrderQtyId.value]?.showChip === false) {
    closeOrderQtyEdit()
  }
  if (confirmMarketOrderId.value && meta[confirmMarketOrderId.value]?.showChip === false) {
    resetConfirmMarketOrder()
  }
})

watch(visibleServerTriggerGroups, (nextGroups) => {
  if (hoveredTriggerId.value && !nextGroups.some(group => group.key === hoveredTriggerId.value)) {
    hoveredTriggerId.value = null
  }
  if (expandedTriggerGroupKey.value) {
    if (expandedGroupIsSingle) {
      const survivingSingle = nextGroups.find(
        group => group.rules.length === 1 && (
          group.key === expandedTriggerGroupKey.value
          || group.rules.some(r => expandedTriggerRuleKeys.includes(getRuleKey(r)))
        )
      )
      if (survivingSingle && isTrailRule(survivingSingle.rules[0]!)) {
        expandedTriggerGroupKey.value = survivingSingle.key
        expandedTriggerRuleKeys = survivingSingle.rules.map(getRuleKey)
      } else {
        // If this single stop converged with another armed stop into a group, transition smoothly to its row editor
        const mergedGroup = nextGroups.find(
          group => group.rules.length > 1 && group.rules.some(r => expandedTriggerRuleKeys.includes(getRuleKey(r)))
        )
        const matchedRule = mergedGroup?.rules.find(r => expandedTriggerRuleKeys.includes(getRuleKey(r)))
        if (mergedGroup && matchedRule?.id) {
          expandedGroupIsSingle = false
          expandedTriggerGroupKey.value = mergedGroup.key
          expandedTriggerRuleKeys = mergedGroup.rules.map(getRuleKey)
          editingGroupAll.value = false
          editingGroupRuleId.value = matchedRule.id
        } else {
          closeTriggerPopover()
        }
      }
      return
    }
    const exact = nextGroups.find(group => group.key === expandedTriggerGroupKey.value && group.rules.length > 1)
    if (exact) {
      expandedTriggerRuleKeys = exact.rules.map(getRuleKey)
      if (editingGroupRuleId.value && !exact.rules.some(r => r.id === editingGroupRuleId.value)) {
        editingGroupRuleId.value = null
      }
      return
    }
    // If the group's lead rule was cancelled or moved out, follow the surviving 2+ stop group seamlessly
    const surviving = expandedTriggerRuleKeys.length > 0
      ? nextGroups.find(group => group.rules.length > 1 && group.rules.some(r => expandedTriggerRuleKeys.includes(getRuleKey(r))))
      : undefined
    if (surviving) {
      expandedTriggerGroupKey.value = surviving.key
      expandedTriggerRuleKeys = surviving.rules.map(getRuleKey)
      if (editingGroupRuleId.value && !surviving.rules.some(r => r.id === editingGroupRuleId.value)) {
        editingGroupRuleId.value = null
      }
    } else {
      closeTriggerPopover()
    }
  }
})

onMounted(() => {
  window.addEventListener('storage', handleViewportStorageSync)
  window.addEventListener('focus', handleWindowResume)
  window.addEventListener('blur', handleBeforeSuspend)
  window.addEventListener('pageshow', handlePageShow)
  window.addEventListener('pagehide', handleBeforeSuspend)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  document.addEventListener('freeze', handleBeforeSuspend)
  document.addEventListener('resume', handleWindowResume)
  if (!canvasRef.value) return
  syncCanvasRect()
  resizeObserver = new ResizeObserver(() => {
    syncCanvasRect()
  })
  resizeObserver.observe(canvasRef.value)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', handleViewportStorageSync)
  window.removeEventListener('focus', handleWindowResume)
  window.removeEventListener('blur', handleBeforeSuspend)
  window.removeEventListener('pageshow', handlePageShow)
  window.removeEventListener('pagehide', handleBeforeSuspend)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  document.removeEventListener('freeze', handleBeforeSuspend)
  document.removeEventListener('resume', handleWindowResume)
  flushPendingViewportPersist()
  resizeObserver?.disconnect()
  cancelHoverTimers()
  resetConfirmMarketOrder()
})

defineExpose({
  handleEscape,
  closeExpandedBlock: () => {
    expandedBlockId.value = null
  },
  zoomIn,
  zoomOut,
  resetViewport,
})
</script>

<style scoped>
.ladder-shell {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
  border-radius: 10px;
  border: 1px solid var(--color-border-subtle);
  background: #0c0e11;
  overflow: hidden;
}

.ladder-topbar {
  position: relative;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  background: rgba(16, 19, 24, 0.96);
  flex-shrink: 0;
}

.ladder-topbar-loading {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.ladder-canvas {
  position: relative;
  flex: 1 1 auto;
  min-height: 260px;
  overflow: hidden;
  background: #0c0e11;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}

.ladder-canvas.is-dragging {
  cursor: grabbing;
}

.ladder-canvas.is-axis-zooming {
  cursor: ns-resize;
}

/* While tracking over a Buy Block, highlighted order/trigger chips must never steal pointer events or cause hover flicker */
.ladder-canvas.is-block-hovering .ladder-order-chip,
.ladder-canvas.is-block-hovering .ladder-auto-badge {
  pointer-events: none;
}

.ladder-canvas.is-block-hovering .ladder-auto-target.is-group-expanded .ladder-auto-badge,
.ladder-canvas.is-block-hovering .ladder-order-row.is-order-editing .ladder-order-chip {
  pointer-events: auto;
}

.ladder-vgrid {
  position: absolute;
  inset: 0 74px 0 0;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  pointer-events: none;
}

.ladder-vgrid-line {
  border-right: 1px solid rgba(255, 255, 255, 0.035);
}

.ladder-hgrid {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.ladder-tick-row {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
}

.ladder-hline {
  flex: 1 1 auto;
  height: 1px;
  background: rgba(255, 255, 255, 0.045);
}

.ladder-axis-label {
  width: 74px;
  flex-shrink: 0;
  padding: 0 6px;
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: #787b86;
  text-align: right;
}

.ladder-axis-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 74px;
  width: 1px;
  background: rgba(255, 255, 255, 0.08);
  pointer-events: none;
}

.ladder-axis-zoom-zone {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  width: 74px;
  z-index: 13;
  cursor: ns-resize;
  pointer-events: auto;
}

.ladder-axis-zoom-zone:hover {
  background: rgba(255, 255, 255, 0.025);
}

.ladder-be-row {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 11;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-be-line {
  flex: 1 1 auto;
  border-top: 1px dashed rgba(34, 211, 238, 0.62);
}

.ladder-be-pill {
  padding: 1px 4px;
  margin-right: 1px;
  border-radius: 3px 0 0 3px;
  background: rgba(6, 182, 212, 0.24);
  color: #a5f3fc;
  font-size: 8px;
  font-weight: 800;
}

.ladder-be-axis {
  width: 74px;
  padding: 1px 6px;
  background: #134a58;
  color: #cffafe;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-sim-be-row {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 23;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-sim-be-line {
  flex: 1 1 auto;
  border-top: 1.5px dashed rgba(34, 211, 238, 0.85);
}

.ladder-sim-be-pill {
  padding: 1px 5px;
  margin-right: 1px;
  border-radius: 3px 0 0 3px;
  background: rgba(8, 145, 178, 0.42);
  border: 1px solid rgba(34, 211, 238, 0.55);
  color: #cffafe;
  font-size: 8px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ladder-sim-be-axis {
  width: 74px;
  padding: 1px 6px;
  background: #0891b2;
  color: #ffffff;
  font-size: 9px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-grid-preview,
.ladder-merge-preview {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 22;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-grid-line {
  flex: 1 1 auto;
  border-top: 1px dashed rgba(32, 178, 108, 0.75);
}

.ladder-grid-pill {
  padding: 1px 5px;
  margin-right: 2px;
  border-radius: 3px;
  background: rgba(32, 178, 108, 0.2);
  border: 1px solid rgba(32, 178, 108, 0.45);
  color: #6ee7b7;
  font-size: 8px;
  font-weight: 800;
}

.ladder-grid-axis {
  width: 74px;
  padding: 1px 6px;
  background: #123828;
  color: #a7f3d0;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-merge-preview-line {
  flex: 1 1 auto;
  border-top: 1.5px dashed rgba(59, 130, 246, 0.9);
}

.ladder-merge-preview-pill {
  padding: 1px 6px;
  margin-right: 2px;
  border-radius: 3px;
  background: rgba(59, 130, 246, 0.28);
  border: 1px solid rgba(59, 130, 246, 0.6);
  color: #dbeafe;
  font-size: 9px;
  font-weight: 800;
}

.ladder-merge-preview-axis {
  width: 74px;
  padding: 1px 6px;
  background: var(--color-brand-blue);
  color: #fff;
  font-size: 9px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-trail-preview {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 37;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-trail-preview-line {
  flex: 1 1 auto;
  border-top: 1.5px dashed rgba(246, 70, 93, 0.92);
}

.ladder-trail-preview-pill {
  padding: 1px 5px;
  margin-right: 1px;
  border-radius: 3px 0 0 3px;
  background: #3a121b;
  border: 1px solid rgba(246, 70, 93, 0.72);
  color: #fecdd3;
  font-size: 8px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ladder-trail-preview-axis {
  width: 74px;
  padding: 1px 6px;
  background: var(--color-brand-red);
  color: #ffffff;
  font-size: 9px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
}

.ladder-crosshair {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-crosshair-line {
  flex: 1 1 auto;
  border-top: 1px dashed rgba(255, 255, 255, 0.16);
}

.ladder-crosshair-hint {
  padding: 1px 5px;
  margin-right: 4px;
  border-radius: 3px;
  background: rgba(32, 178, 108, 0.18);
  border: 1px solid rgba(32, 178, 108, 0.35);
  color: var(--color-brand-green);
  font-size: 9px;
  font-weight: 700;
}

.ladder-crosshair-axis {
  width: 74px;
  padding: 1px 6px;
  background: #232730;
  color: #e5e7eb;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-live-row {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  pointer-events: none;
  transition: transform 140ms linear;
  will-change: transform;
}

.ladder-live-line {
  flex: 1 1 auto;
  border-top: 1.5px dotted var(--color-brand-green);
}

.ladder-live-pair-pill {
  padding: 2px 6px;
  margin-right: 1px;
  border-radius: 3px 0 0 3px;
  background: var(--color-brand-green);
  color: #ffffff;
  font-size: 9px;
  font-weight: 700;
  white-space: nowrap;
}

.ladder-live-price-pill {
  width: 74px;
  flex-shrink: 0;
  padding: 2px 6px;
  background: var(--color-brand-green);
  color: #ffffff;
  font-size: 10px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.ladder-offscreen-price {
  position: absolute;
  right: 6px;
  z-index: 46;
  padding: 3px 8px;
  border-radius: 9999px;
  background: var(--color-brand-green);
  color: #fff;
  font-size: 10px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
}

.ladder-offscreen-price.is-top {
  top: 8px;
}

.ladder-offscreen-price.is-bottom {
  bottom: 8px;
}

.ladder-auto-target {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 14;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-auto-target.is-armed {
  z-index: 18;
}

.ladder-auto-line {
  flex: 1 1 auto;
  border-top: 1px dashed rgba(59, 130, 246, 0.72);
}

.ladder-auto-target.is-trailing .ladder-auto-line {
  border-color: rgba(168, 85, 247, 0.78);
}

.ladder-auto-target.is-buy-trailing .ladder-auto-line {
  border-color: rgba(20, 184, 166, 0.72);
}

.ladder-auto-target.is-armed .ladder-auto-line {
  border-color: rgba(32, 178, 108, 0.9);
}

.ladder-auto-target.is-trigger-invalid .ladder-auto-line {
  border-color: rgba(246, 70, 93, 0.9);
}

.ladder-auto-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px 1px 4px;
  margin-right: 0;
  border-radius: 3px 0 0 3px;
  background: #15253d;
  border: 1px solid rgba(59, 130, 246, 0.65);
  border-right: 0;
  color: #93c5fd;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: auto;
}

.ladder-auto-badge.is-draggable {
  cursor: grab;
}

.ladder-auto-badge.is-draggable:active,
.ladder-auto-target.is-trigger-dragging .ladder-auto-badge.is-draggable {
  cursor: grabbing;
}

.ladder-auto-badge.is-expandable {
  cursor: pointer;
}

.ladder-auto-target.is-trigger-highlighted {
  z-index: 34;
}

.ladder-auto-target:hover,
.ladder-auto-target.is-trigger-hovered {
  z-index: 38;
}

.ladder-auto-target.is-trigger-dragging {
  z-index: 48;
}

.ladder-auto-target.is-group-expanded {
  z-index: 52;
}

.ladder-trigger-group-popover {
  position: absolute;
  right: 76px;
  top: calc(100% + 4px);
  min-width: 240px;
  max-width: 280px;
  max-height: min(225px, 38dvh);
  overflow-y: auto;
  padding: 6px;
  border-radius: 7px;
  border: 1px solid rgba(32, 178, 108, 0.55);
  background: rgba(14, 24, 20, 0.97);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.65);
  display: flex;
  flex-direction: column;
  gap: 4px;
  pointer-events: auto;
}

.ladder-auto-target.is-trailing:not(.is-armed) .ladder-trigger-group-popover {
  border-color: rgba(168, 85, 247, 0.6);
  background: rgba(20, 14, 30, 0.97);
}

.ladder-auto-target.is-buy-trailing:not(.is-armed) .ladder-trigger-group-popover {
  border-color: rgba(20, 184, 166, 0.62);
  background: rgba(11, 27, 26, 0.97);
}

.ladder-trigger-group-popover.is-up {
  top: auto;
  bottom: calc(100% + 4px);
}

.trigger-group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 9px;
  font-weight: 700;
  color: #6ee7b7;
}

.ladder-auto-target.is-trailing:not(.is-armed) .trigger-group-header {
  color: #e9d5ff;
}

.ladder-auto-target.is-buy-trailing:not(.is-armed) .trigger-group-header {
  color: #99f6e4;
}

.trigger-group-header-right {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.trigger-group-extreme {
  color: var(--color-text-dim);
  font-variant-numeric: tabular-nums;
}

.trigger-group-all-btn,
.ladder-trail-pct-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0 4px;
  height: 15px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.1);
  color: inherit;
  font-size: 8.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.trigger-group-all-btn:hover,
.trigger-group-all-btn.is-active,
.ladder-trail-pct-btn:hover,
.ladder-trail-pct-btn.is-active {
  border-color: rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.22);
  color: #fff;
}

.trigger-group-all-btn:focus-visible,
.ladder-trail-pct-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.trigger-group-all-btn:disabled,
.ladder-trail-pct-btn:disabled,
.ladder-mini-arm:disabled,
.ladder-mini-cancel:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.trigger-group-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.trigger-group-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.03);
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-primary);
}

.trigger-group-row-main {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.trigger-group-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.ladder-auto-target.is-trigger-highlighted .ladder-auto-badge {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.65), 0 0 10px rgba(96, 165, 250, 0.55);
}

.ladder-auto-target.is-trailing .ladder-auto-badge {
  background: #29193f;
  border-color: rgba(168, 85, 247, 0.65);
  color: #e9d5ff;
}

.ladder-auto-target.is-buy-trailing .ladder-auto-badge {
  background: #0d2f2c;
  border-color: rgba(20, 184, 166, 0.7);
  color: #99f6e4;
}

.ladder-auto-target.is-armed .ladder-auto-badge {
  background: #123325;
  border-color: rgba(32, 178, 108, 0.72);
  color: #6ee7b7;
}

.ladder-auto-target.is-trigger-invalid .ladder-auto-badge {
  background: #36151c;
  border-color: rgba(246, 70, 93, 0.85);
  color: #fda4af;
}

.ladder-auto-axis {
  width: 74px;
  padding: 1px 6px;
  background: #1a2d4d;
  color: #dbeafe;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
  pointer-events: auto;
  cursor: ns-resize;
}

.ladder-auto-axis.has-group-count,
.ladder-order-axis.has-group-count {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 2px;
  padding: 1px 4px;
  font-size: 8.5px;
  overflow: hidden;
  white-space: nowrap;
}

.trigger-axis-count,
.axis-collapse-count {
  flex-shrink: 0;
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(16, 185, 129, 0.28);
  color: #a7f3d0;
  font-size: 8px;
  font-weight: 800;
  line-height: 1.3;
}

.trigger-axis-count {
  cursor: pointer;
}

.trigger-axis-count:hover {
  background: rgba(16, 185, 129, 0.48);
  color: #ecfdf5;
}

.ladder-auto-target.is-trailing:not(.is-armed) .axis-collapse-count {
  background: rgba(168, 85, 247, 0.36);
  color: #f3e8ff;
}

.ladder-auto-target.is-buy-trailing:not(.is-armed) .axis-collapse-count {
  background: rgba(20, 184, 166, 0.34);
  color: #ccfbf1;
}

.ladder-auto-target:not(.is-trailing):not(.is-buy-trailing):not(.is-armed) .axis-collapse-count {
  background: rgba(59, 130, 246, 0.34);
  color: #dbeafe;
}

.ladder-order-row.is-sell-order .axis-collapse-count {
  background: rgba(245, 158, 11, 0.34);
  color: #fef3c7;
}

.ladder-order-row.is-buy-order .axis-collapse-count {
  background: rgba(16, 185, 129, 0.32);
  color: #d1fae5;
}

.ladder-auto-target.is-trailing .ladder-auto-axis {
  background: #341f4d;
  color: #f3e8ff;
}

.ladder-auto-target.is-buy-trailing .ladder-auto-axis {
  background: #0f3d39;
  color: #ccfbf1;
}

.ladder-auto-target.is-armed .ladder-auto-axis {
  background: #133c2a;
  color: #d1fae5;
}

.ladder-auto-target.is-trigger-invalid .ladder-auto-axis {
  background: #4c1722;
  color: #ffe4e6;
}

.ladder-order-row {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 16;
  display: flex;
  align-items: center;
  transform: translateY(-50%);
  pointer-events: none;
}

.ladder-order-row.is-order-highlighted {
  z-index: 30;
}

.ladder-order-row:hover,
.ladder-order-row.is-order-hovered {
  z-index: 38;
}

.ladder-order-row.is-order-dragging {
  z-index: 48;
}

.ladder-order-row.is-order-editing {
  z-index: 52;
}

.ladder-order-row.is-order-highlighted .ladder-order-line {
  border-top-width: 1.5px;
  border-color: #fbbf24;
}

.ladder-order-row.is-order-highlighted .ladder-order-chip {
  background: #3a290d;
  border-color: #fbbf24;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.65), 0 0 10px rgba(245, 158, 11, 0.35);
}

.ladder-order-line {
  flex: 1 1 auto;
  border-top: 1px dashed;
}

.ladder-order-row.is-buy-order .ladder-order-line {
  border-color: rgba(32, 178, 108, 0.65);
}

.ladder-order-row.is-sell-order .ladder-order-line {
  border-color: rgba(245, 158, 11, 0.65);
}

.ladder-order-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px 1px 3px;
  margin-right: 0;
  border-radius: 3px 0 0 3px;
  border: 1px dashed;
  border-right: 0;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: auto;
  cursor: grab;
}

.ladder-order-chip:not(.cursor-default):active,
.ladder-order-row.is-order-dragging .ladder-order-chip {
  cursor: grabbing;
}

.ladder-order-row.is-buy-order .ladder-order-chip {
  border-color: rgba(32, 178, 108, 0.7);
  background: #10241b;
  color: #6ee7b7;
}

.ladder-order-row.is-sell-order .ladder-order-chip {
  border-color: rgba(245, 158, 11, 0.7);
  background: #241b0e;
  color: #fcd34d;
}

.ladder-order-axis {
  width: 74px;
  flex-shrink: 0;
  padding: 1px 6px;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: right;
  pointer-events: auto;
  cursor: ns-resize;
}

.ladder-order-axis-spacer {
  width: 74px;
  flex-shrink: 0;
}

.ladder-order-row.is-buy-order .ladder-order-axis {
  background: #123626;
  color: #a7f3d0;
}

.ladder-order-row.is-sell-order .ladder-order-axis {
  background: #3a2a11;
  color: #fde68a;
}

.order-tag {
  font-size: 8px;
  font-weight: 800;
  letter-spacing: 0.03em;
}

.order-qty {
  color: var(--color-text-primary);
}

.order-qty-btn {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  height: 15px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.08);
  color: var(--color-text-primary);
  font-size: 8.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.order-qty-btn:hover,
.order-qty-btn.is-active {
  border-color: rgba(110, 231, 183, 0.72);
  background: rgba(32, 178, 108, 0.24);
  color: #ffffff;
}

.order-qty-btn:focus-visible {
  outline: 2px solid #6ee7b7;
  outline-offset: 1px;
}

.order-qty-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.is-order-qty-popover {
  min-width: 232px;
  max-width: 274px;
}

.order-qty-editor-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.order-qty-input-wrap {
  display: inline-flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(9, 13, 18, 0.92);
}

.order-qty-input-wrap:focus-within {
  border-color: rgba(52, 211, 153, 0.72);
}

.order-qty-input-wrap.is-invalid {
  border-color: rgba(246, 70, 93, 0.8);
}

.order-qty-input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  outline: none;
  appearance: textfield;
}

.order-qty-input::-webkit-inner-spin-button,
.order-qty-input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}

.order-qty-affix {
  margin-left: 4px;
  font-size: 8.5px;
  font-weight: 700;
  color: var(--color-text-dim);
  white-space: nowrap;
}

.order-qty-switch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #a7f3d0;
  font-size: 8.5px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.order-qty-switch:hover {
  border-color: rgba(52, 211, 153, 0.55);
  background: rgba(32, 178, 108, 0.18);
  color: #fff;
}

.order-qty-switch:focus-visible,
.order-qty-action:focus-visible {
  outline: 2px solid #6ee7b7;
  outline-offset: 1px;
}

.order-qty-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--color-text-primary);
  cursor: pointer;
}

.order-qty-action.is-save {
  border-color: rgba(32, 178, 108, 0.65);
  background: rgba(32, 178, 108, 0.25);
  color: #6ee7b7;
}

.order-qty-action.is-save:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.42);
  color: #fff;
}

.order-qty-action.is-cancel:hover:not(:disabled) {
  border-color: rgba(246, 70, 93, 0.65);
  background: rgba(246, 70, 93, 0.24);
  color: #fda4af;
}

.order-qty-action:disabled,
.order-qty-switch:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.order-qty-hint {
  margin: 0;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
}

.order-qty-hint.is-error {
  color: #fda4af;
}

.order-qty-hint.is-preview {
  color: #a7f3d0;
}

.order-pnl {
  font-size: 8.5px;
  font-weight: 800;
  white-space: nowrap;
}

.order-pnl.is-profit {
  color: #6ee7b7;
}

.order-pnl.is-loss {
  color: #fda4af;
}

.ladder-mini-arm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 3px;
  background: rgba(32, 178, 108, 0.24);
  color: #6ee7b7;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.ladder-mini-arm:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.48);
  color: #ecfdf5;
}

.ladder-mini-arm:focus-visible {
  outline: 2px solid #6ee7b7;
  outline-offset: 1px;
}

.ladder-mini-market {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  border-radius: 3px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}

.ladder-mini-market.is-sell {
  background: rgba(246, 70, 93, 0.22);
  color: #fda4af;
}

.ladder-mini-market.is-sell:hover:not(:disabled) {
  background: rgba(246, 70, 93, 0.45);
  color: #fff1f2;
}

.ladder-mini-market.is-sell.is-confirming {
  background: var(--color-brand-red);
  color: #fff;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.45);
}

.ladder-mini-market.is-buy {
  background: rgba(32, 178, 108, 0.24);
  color: #6ee7b7;
}

.ladder-mini-market.is-buy:hover:not(:disabled) {
  background: rgba(32, 178, 108, 0.48);
  color: #ecfdf5;
}

.ladder-mini-market.is-buy.is-confirming {
  background: var(--color-brand-green);
  color: #fff;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.45);
}

.ladder-mini-market:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.ladder-mini-market:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ladder-mini-cancel {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  border-radius: 3px;
  color: inherit;
  opacity: 0.8;
  cursor: pointer;
}

.ladder-mini-cancel:hover {
  opacity: 1;
  background: rgba(246, 70, 93, 0.28);
  color: #fff;
}

.ladder-blocks-layer {
  position: absolute;
  inset: 0 74px 0 0;
  pointer-events: none;
}

.ladder-anchor-dot {
  position: absolute;
  right: -3px;
  z-index: 24;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  transform: translateY(-50%);
  transition: transform 120ms ease, box-shadow 120ms ease;
}

.ladder-anchor-dot.is-profit {
  background: var(--color-brand-green);
}

.ladder-anchor-dot.is-loss {
  background: var(--color-brand-red);
}

.ladder-anchor-dot.is-origin-bot {
  z-index: 25;
  box-shadow: 0 0 0 1px #0b0e11, 0 0 0 2.5px #22d3ee;
}

.ladder-anchor-dot.is-origin-mixed {
  z-index: 25;
  box-shadow: 0 0 0 1px #0b0e11, 0 0 0 2.5px #60a5fa;
}

.ladder-anchor-dot.is-highlighted {
  z-index: 42;
  transform: translateY(-50%) scale(1.45);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
}

.ladder-anchor-dot.is-origin-bot.is-highlighted {
  box-shadow: 0 0 0 1px #0b0e11, 0 0 0 2.5px #22d3ee, 0 0 8px rgba(34, 211, 238, 0.65);
}

.ladder-anchor-dot.is-origin-mixed.is-highlighted {
  box-shadow: 0 0 0 1px #0b0e11, 0 0 0 2.5px #60a5fa, 0 0 8px rgba(96, 165, 250, 0.65);
}

.ladder-block-slot {
  position: absolute;
  left: 6px;
  right: 8px;
  transform: translateY(-50%);
  z-index: 26;
}

.ladder-block-slot.is-hovered {
  z-index: 36;
}

.ladder-block-slot.is-expanded {
  z-index: 50;
}

.ladder-toolbar {
  display: flex;
  align-items: center;
  gap: 3px;
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 22px;
  min-width: 22px;
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(20, 23, 28, 0.88);
  backdrop-filter: blur(6px);
  color: var(--color-text-dim);
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.tool-btn:hover {
  border-color: rgba(255, 255, 255, 0.25);
  color: var(--color-text-primary);
}

.tool-btn-buy {
  border-color: rgba(32, 178, 108, 0.45);
  background: rgba(32, 178, 108, 0.16);
  color: var(--color-brand-green);
  padding: 0 7px;
}

.tool-btn-buy:hover {
  background: rgba(32, 178, 108, 0.26);
  color: #6ee7b7;
}

.tool-btn.is-filtered {
  border-color: rgba(59, 130, 246, 0.55);
  background: rgba(59, 130, 246, 0.18);
  color: #93c5fd;
}

.layers-count {
  font-size: 9px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.ladder-layers-popover {
  position: absolute;
  top: 32px;
  left: 6px;
  z-index: 60;
  width: 210px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 7px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 27, 0.97);
  backdrop-filter: blur(10px);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.65);
}

.layers-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.layers-reset-btn {
  padding: 1px 5px;
  border-radius: 3px;
  background: rgba(59, 130, 246, 0.2);
  color: #93c5fd;
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
}

.layers-reset-btn:hover {
  background: rgba(59, 130, 246, 0.35);
}

.layer-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 24px;
  padding: 0 5px;
  border-radius: 5px;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms ease, opacity 120ms ease;
}

.layer-toggle-row:hover {
  background: rgba(255, 255, 255, 0.06);
}

.layer-toggle-row.is-off {
  opacity: 0.52;
}

.layer-left,
.layer-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.layer-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
}

.dot-blocks {
  background: #e5e7eb;
}

.dot-buy {
  background: var(--color-brand-green);
}

.dot-sell {
  background: #fbbf24;
}

.dot-trigger {
  background: #60a5fa;
}

.dot-be {
  background: #22d3ee;
}

.layer-badge {
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-dim);
}

.layer-switch {
  position: relative;
  width: 22px;
  height: 12px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.14);
  transition: background-color 140ms ease;
}

.layer-switch.is-on {
  background: var(--color-brand-green);
}

.layer-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #fff;
  transition: transform 140ms ease;
}

.layer-switch.is-on .layer-knob {
  transform: translateX(10px);
}

.ladder-empty-overlay {
  position: absolute;
  inset: 0 74px 0 0;
  z-index: 12;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  pointer-events: none;
  text-align: center;
  padding: 16px;
  color: var(--color-text-dim);
  font-size: 11px;
  font-weight: 600;
}

.ladder-empty-overlay small {
  font-size: 10px;
  color: var(--color-text-muted);
}
</style>
