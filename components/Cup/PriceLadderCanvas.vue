<template>
  <div class="ladder-shell">
    <!-- Dedicated non-overlapping top toolbar strip above the price ladder canvas -->
    <div class="ladder-topbar" @pointerdown.stop @wheel.stop>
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
          @click="showLayersMenu = !showLayersMenu">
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
        @wheel.stop>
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

    <!-- Hover crosshair + quick Buy-at-price hint -->
    <div
      v-if="hoverPrice !== null && !isHoveringAxis && !hoveredBlockId && !hoveredOrderId && !hoveredTriggerId && !expandedBlockId && !showLayersMenu && !isDragging && !draggingAxisZoom && !draggingOrder && !draggingTrigger && !draggingMergeBlockId"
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
      @pointerdown.stop
      @click.stop="resetViewport">
      <span>{{ currentPriceYPct < 0 ? '↑' : '↓' }} {{ symbolLabel }} {{ formatAxisPrice(currentPrice) }}</span>
    </button>

    <!-- Active Server Auto-Trigger & Trailing target/stop lines (draggable vertically when not armed) -->
    <template v-if="layers.triggers">
      <div
        v-for="rule in visibleServerTriggerRules"
        :key="`auto-line-${getRuleKey(rule)}`"
        class="ladder-auto-target"
        :class="{
          'is-trailing': rule.mode === 'trailing',
          'is-armed': rule.mode === 'trailing' && rule.armed,
          'is-trigger-dragging': draggingTrigger && getRuleKey(draggingTrigger.rule) === getRuleKey(rule),
          'is-trigger-highlighted': isTriggerHighlighted(rule),
          'is-trigger-hovered': hoveredTriggerId === getRuleKey(rule),
        }"
        :style="{ top: `${priceToPercentY(getRuleDisplayPrice(rule), viewport.minPrice, viewport.maxPrice)}%` }"
        @pointerdown.stop>
        <div class="ladder-auto-line" />
        <div
          v-if="shouldShowTriggerBadge(rule)"
          class="ladder-auto-badge"
          :class="{ 'is-draggable': !(rule.mode === 'trailing' && rule.armed) }"
          :title="rule.mode === 'trailing' && rule.armed ? 'Трейлинг уже активирован и сопровождает цену' : 'Потяни вверх/вниз, чтобы изменить цель триггера'"
          @mouseenter="onTriggerHoverEnter(getRuleKey(rule))"
          @mouseleave="onTriggerHoverLeave(getRuleKey(rule))"
          @pointerdown.stop="startDragTrigger(rule, $event)">
          <LucideGripVertical v-if="!(rule.mode === 'trailing' && rule.armed)" class="w-2.5 h-2.5 opacity-60 shrink-0" />
          <span>{{ getRuleDisplayLabel(rule) }}</span>
          <button
            type="button"
            class="ladder-mini-cancel"
            title="Отключить серверный триггер"
            @pointerdown.stop
            @click.stop="cancelAutoRuleFromLine({ blockId: rule.blockId, ruleId: rule.id })">
            <LucideX class="w-2.5 h-2.5" />
          </button>
        </div>
        <div
          class="ladder-auto-axis"
          title="Потяни вверх/вниз для масштаба шкалы · Двойной клик — купить по цене"
          @mouseenter="onTriggerHoverEnter(getRuleKey(rule))"
          @mouseleave="onTriggerHoverLeave(getRuleKey(rule))"
          @pointerdown.stop="startAxisZoom">
          {{ formatAxisPrice(getRuleDisplayPrice(rule)) }}
        </div>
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
      ]"
      :style="{ top: `${getOrderDisplayYPct(order)}%` }"
      @pointerdown.stop>
      <div class="ladder-order-line" />
      <div
        v-if="orderDisplayMeta[order.id]?.showChip !== false"
        class="ladder-order-chip"
        :style="orderDisplayMeta[order.id]?.chipOffsetY ? { transform: `translateY(${orderDisplayMeta[order.id]?.chipOffsetY}px)` } : undefined"
        title="Потяни вверх/вниз, чтобы изменить цену ордера на Bybit"
        @mouseenter="onOrderHoverEnter(order.id)"
        @mouseleave="onOrderHoverLeave(order.id)"
        @pointerdown.stop="startDragOrder(order, $event)">
        <LucideGripVertical class="w-2.5 h-2.5 opacity-60 shrink-0" />
        <span class="order-tag">{{ order.type === OrderSide.BUY ? 'BUY' : 'SELL' }} LIMIT</span>
        <span class="order-qty">{{ formatQty(order.qty) }} {{ baseCoin }}</span>
        <span
          v-if="orderLivePnlById[order.id]"
          class="order-pnl"
          :class="(orderLivePnlById[order.id]?.pnlUsd ?? 0) >= 0 ? 'is-profit' : 'is-loss'">
          {{ formatSignedCurrency(orderLivePnlById[order.id]?.pnlUsd ?? 0) }}$ ({{ formatSignedPercent(orderLivePnlById[order.id]?.pnlPct ?? 0, 1) }})
        </span>
        <button
          type="button"
          class="ladder-mini-cancel"
          :disabled="cancellingOrderId === order.id"
          title="Отменить ордер на Bybit"
          @pointerdown.stop
          @click.stop="cancelOrderFromLine(order.id)">
          <LucideLoader2 v-if="cancellingOrderId === order.id" class="w-2.5 h-2.5 animate-spin" />
          <LucideX v-else class="w-2.5 h-2.5" />
        </button>
      </div>
      <div
        v-if="orderDisplayMeta[order.id]?.showAxis !== false"
        class="ladder-order-axis"
        title="Потяни вверх/вниз для масштаба шкалы · Двойной клик — купить по цене"
        @mouseenter="onOrderHoverEnter(order.id)"
        @mouseleave="onOrderHoverLeave(order.id)"
        @pointerdown.stop="startAxisZoom">
        {{ formatAxisPrice(getOrderDisplayPrice(order)) }}
      </div>
      <div v-else class="ladder-order-axis-spacer" aria-hidden="true" />
    </div>

    <!-- Rectangular Buy Blocks at their purchase price levels -->
    <div v-if="layers.blocks" class="ladder-blocks-layer">
      <template v-for="block in visibleBlocks" :key="block.id">
        <div
          v-if="blockLayout[block.id]?.nudged"
          class="ladder-anchor-dot"
          :class="block.pnlUsd >= 0 ? 'is-profit' : 'is-loss'"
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
            :expanded="expandedBlockId === block.id"
            :expand-upward="isBlockInLowerHalf(block.id)"
            :selected="selectedBlockIdSet.has(block.id)"
            :is-drag-source="draggingMergeBlockId === block.id"
            :is-drop-target="dropTargetBlockId === block.id"
            :is-linked-hover="highlightedBlockIdSet.has(block.id)"
            :auto-rules="autoSellRules[block.id] ?? []"
            :linked-orders="linkedOrdersByBlockId[block.id] ?? []"
            :cancelling-order-id="cancellingOrderId"
            :busy-action="busyBlockId === block.id ? busyBlockAction : ''"
            @toggle-expand="toggleExpand"
            @toggle-select="toggleSelect"
            @hover-block="onBlockHover"
            @start-drag-merge="startDragMerge"
            @unmerge="emit('unmerge', $event)"
            @market-sell="emit('market-sell', $event)"
            @apply-auto-sell="emit('apply-auto-sell', $event)"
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
    <div v-if="selectedBlocks.length >= 2" class="ladder-merge-bar" @pointerdown.stop @wheel.stop>
      <div class="merge-top-row">
        <div class="merge-info">
          <strong>{{ selectedBlocks.length }} бл.</strong>
          <span>· {{ formatQty(mergePreview.qty) }} {{ baseCoin }}</span>
          <span>· Ср. <strong>{{ formatAxisPrice(mergePreview.avgPrice) }}</strong></span>
        </div>
        <button type="button" class="merge-clear-btn" title="Снять выбор (Esc)" @click="clearSelection">
          <LucideX class="w-3 h-3" />
        </button>
      </div>
      <div class="merge-actions">
        <button type="button" class="merge-confirm-btn" :disabled="batchBusy" @click="confirmMerge">
          <LucideMerge class="w-3 h-3" />
          <span>Объединить</span>
        </button>

        <div class="batch-tp-group" title="Выставить лимитки Sell +X% на свободный объём каждого выбранного блока">
          <span class="batch-tp-prefix">+</span>
          <input
            v-model.number="batchTpPct"
            type="number"
            min="0.2"
            max="200"
            step="0.5"
            class="batch-tp-input">
          <span class="batch-tp-suffix">%</span>
          <button type="button" class="batch-tp-btn" :disabled="batchBusy || batchTpPct <= 0" @click="confirmBatchTp">
            Тейк
          </button>
        </div>

        <button
          type="button"
          class="batch-cancel-btn"
          :disabled="batchBusy || selectedCancellableCount === 0"
          :title="selectedCancellableCount > 0 ? 'Снять все открытые Sell-ордера и триггеры у выбранных блоков' : 'У выбранных блоков нет открытых ордеров и триггеров'"
          @click="confirmBatchCancel">
          <LucideXCircle class="w-3 h-3" />
          <span>Снять{{ selectedCancellableCount > 0 ? ` (${selectedCancellableCount})` : '' }}</span>
        </button>

        <button
          type="button"
          class="batch-sell-btn"
          :class="{ 'is-armed': confirmBatchSellArmed }"
          :disabled="batchBusy"
          title="Продать свободный объём выбранных блоков по рынку"
          @click="confirmBatchSell">
          <LucideLoader2 v-if="batchBusy" class="w-3 h-3 animate-spin" />
          <LucideZap v-else class="w-3 h-3" />
          <span>{{ confirmBatchSellArmed ? 'Точно?' : 'Продать' }}</span>
        </button>
      </div>
    </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import BuyBlockCard from '~/components/Cup/BuyBlockCard.vue'
import type { InstrumentRules, OrderData } from '~/types'
import { OrderSide } from '~/utils/constants'
import {
  adaptivePriceDecimals,
  formatAdaptiveQty,
  formatFixedNumber,
  formatSignedCurrency,
  formatSignedPercent,
  getStepDecimals,
  trimFixed,
} from '~/utils/numberFormat'
import {
  LADDER_MAX_ZOOM,
  LADDER_MIN_ZOOM,
  computeBlockLayoutPositions,
  computeBlockOrderCoverage,
  computeMergedPreview,
  computeOrderDisplayMeta,
  computeOrderLinkEstimates,
  computePriceViewport,
  createPriceViewportAnchor,
  generateNicePriceTicks,
  priceToPercentY,
  yRatioToPrice,
  type AutoSellMode,
  type BlockOrderCoverage,
  type GridBuyLevel,
  type LadderAutoSellRule,
  type LadderBuyBlock,
  type OrderLinkEstimate,
  type PriceViewportAnchor,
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
  instrumentRules?: InstrumentRules
  loading?: boolean
  busyBlockId?: string
  busyBlockAction?: '' | 'market' | 'auto'
  batchBusy?: boolean
  cancellingOrderId?: string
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
    qty: number
    targetPrice: number
  }]
  'edit-auto-rule': [payload: { ruleId?: string; blockId: string; newTargetPrice: number }]
  'cancel-auto-rule': [payload: { blockId: string; ruleId?: string }]
  'cancel-order': [orderId: string]
  'edit-order': [payload: { orderId: string; newPrice: number; qty: number; side: OrderSide }]
  'batch-take-profit': [payload: { blocks: LadderBuyBlock[]; profitPct: number }]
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
interface SavedViewportState {
  zoom: number
  panOffsetRatio: number
}

const savedViewportByPair = useLocalStorage<Record<string, SavedViewportState>>(
  'trading_ladder_viewport_by_pair',
  {}
)

const MAX_PAN_RATIO = 12

const loadSavedViewport = (pair: string): SavedViewportState => {
  const saved = savedViewportByPair.value[pair]
  const z = Number(saved?.zoom)
  const p = Number(saved?.panOffsetRatio)
  return {
    zoom: Number.isFinite(z) ? Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, z)) : 1,
    panOffsetRatio: Number.isFinite(p) ? Math.min(MAX_PAN_RATIO, Math.max(-MAX_PAN_RATIO, p)) : 0,
  }
}

const initialViewport = loadSavedViewport(props.pair)
const zoom = ref(initialViewport.zoom)
const panOffsetRatio = ref(initialViewport.panOffsetRatio)
const viewportAnchor = ref<PriceViewportAnchor | null>(null)
let persistViewportTimer: ReturnType<typeof setTimeout> | undefined

const persistCurrentViewport = (immediate = false) => {
  const pair = props.pair
  if (!pair) return
  const snapshot: SavedViewportState = {
    zoom: Number(zoom.value.toFixed(3)),
    panOffsetRatio: Number(panOffsetRatio.value.toFixed(5)),
  }
  const write = () => {
    savedViewportByPair.value = {
      ...savedViewportByPair.value,
      [pair]: snapshot,
    }
  }
  if (persistViewportTimer) clearTimeout(persistViewportTimer)
  if (immediate) {
    persistViewportTimer = undefined
    write()
  } else {
    persistViewportTimer = setTimeout(() => {
      persistViewportTimer = undefined
      write()
    }, 120)
  }
}
const expandedBlockId = ref<string | null>(null)
const hoveredBlockId = ref<string | null>(null)
const hoveredOrderId = ref<string | null>(null)
const hoveredTriggerId = ref<string | null>(null)
const isHoveringAxis = ref(false)
const selectedBlockIds = ref<string[]>([])
const showLayersMenu = ref(false)
const batchTpPct = ref(3)
const confirmBatchSellArmed = ref(false)
let confirmBatchSellTimer: ReturnType<typeof setTimeout> | undefined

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
  { mergeDefaults: true }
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
  }
  if ((key === 'buyOrders' && !layers.value.buyOrders) || (key === 'sellOrders' && !layers.value.sellOrders)) {
    hoveredOrderId.value = null
  }
}

const getRuleKey = (rule: LadderAutoSellRule) => {
  return rule.id || `${rule.blockId}::${rule.mode}::${rule.targetPrice}`
}

const cancelAutoRuleFromLine = (payload: { blockId: string; ruleId?: string }) => {
  if (payload.ruleId && hoveredTriggerId.value === payload.ruleId) {
    hoveredTriggerId.value = null
  } else if (!payload.ruleId) {
    hoveredTriggerId.value = null
  }
  emit('cancel-auto-rule', payload)
}

const cancelOrderFromLine = (orderId: string) => {
  if (hoveredOrderId.value === orderId) hoveredOrderId.value = null
  emit('cancel-order', orderId)
}

const openBuyFromToolbar = () => {
  showLayersMenu.value = false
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
const draggingTrigger = ref<{ rule: LadderAutoSellRule; startY: number; currentPrice: number; moved: boolean } | null>(null)

// Dragging on the right price axis vertically to zoom in/out (TradingView-style)
const draggingAxisZoom = ref<{ startY: number; startZoom: number } | null>(null)

// Dragging a Buy Block onto another Buy Block to merge
const draggingMergeBlockId = ref<string | null>(null)
const dropTargetBlockId = ref<string | null>(null)

let resizeObserver: ResizeObserver | undefined

const symbolLabel = computed(() => props.pair.replace('/', ''))
const selectedBlockIdSet = computed(() => new Set(selectedBlockIds.value))

const activeServerTriggerRules = computed(() => {
  const list: LadderAutoSellRule[] = []
  for (const rules of Object.values(props.autoSellRules)) {
    for (const rule of rules ?? []) {
      if (rule.enabled && (rule.mode === 'auto' || rule.mode === 'trailing') && rule.targetPrice > 0) {
        list.push(rule)
      }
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

const captureViewportAnchor = () => {
  const { blocks: anchorBlocks, orders: anchorOrders } = getVisibleAnchorItems()
  if (props.currentPrice <= 0 && anchorBlocks.length === 0 && anchorOrders.length === 0) return
  viewportAnchor.value = createPriceViewportAnchor({
    currentPrice: props.currentPrice,
    blocks: anchorBlocks,
    orders: anchorOrders,
  })
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, zoom.value)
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

const visibleBlocks = computed(() => {
  const pad = viewport.value.span * 0.08
  return props.blocks.filter(
    block => block.entryPrice >= viewport.value.minPrice - pad && block.entryPrice <= viewport.value.maxPrice + pad
  )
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

const isTriggerHighlighted = (rule: LadderAutoSellRule) => {
  const ruleKey = getRuleKey(rule)
  if (hoveredTriggerId.value === ruleKey) return true
  if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === ruleKey) return true
  const activeBlockId = hoveredBlockId.value ?? expandedBlockId.value
  return Boolean(activeBlockId && rule.blockId === activeBlockId)
}

const highlightedBlockIdSet = computed(() => {
  const ids = new Set<string>()
  if (layers.value.triggers && hoveredTriggerId.value) {
    const hoveredRule = activeServerTriggerRules.value.find(r => getRuleKey(r) === hoveredTriggerId.value)
    if (hoveredRule) ids.add(hoveredRule.blockId)
  }
  if (draggingTrigger.value) ids.add(draggingTrigger.value.rule.blockId)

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

const blockLayout = computed(() => {
  return computeBlockLayoutPositions(
    visibleBlocks.value,
    viewport.value.minPrice,
    viewport.value.maxPrice,
    canvasHeight.value,
    30
  )
})

const visibleBlockYs = computed(() => {
  if (!layers.value.blocks) return [] as number[]
  return Object.values(blockLayout.value).map(pos => pos.displayY)
})

const isYBlockedByBlock = (yPx: number) => {
  return visibleBlockYs.value.some(blockY => Math.abs(blockY - yPx) < 22)
}

const shouldShowTriggerBadge = (rule: LadderAutoSellRule) => {
  if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule)) return true
  if (isTriggerHighlighted(rule)) return true
  const yPct = priceToPercentY(getRuleDisplayPrice(rule), viewport.value.minPrice, viewport.value.maxPrice)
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
    })),
    highlightedIds: highlightedOrderIdSet.value,
    // Never pass hoveredOrderId here: reprioritizing on hover would shift a nudged chip out from under the cursor!
    priorityOrderId: draggingOrder.value?.order.id ?? null,
    blockYPositions: visibleBlockYs.value,
    avoidY,
    canvasHeightPx: canvasHeight.value,
  })
})

const selectedBlocks = computed(() => {
  return props.blocks.filter(block => selectedBlockIdSet.value.has(block.id))
})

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

const getRuleLinePrice = (rule: LadderAutoSellRule) => {
  if (rule.mode === 'trailing' && rule.armed && rule.trailStopPrice && rule.trailStopPrice > 0) {
    return rule.trailStopPrice
  }
  return rule.targetPrice
}

const getRuleDisplayPrice = (rule: LadderAutoSellRule) => {
  if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule)) {
    return draggingTrigger.value.currentPrice
  }
  return getRuleLinePrice(rule)
}

const getRuleDisplayLabel = (rule: LadderAutoSellRule) => {
  if (draggingTrigger.value && getRuleKey(draggingTrigger.value.rule) === getRuleKey(rule)) {
    const newPrice = draggingTrigger.value.currentPrice
    const baseEntry = rule.targetPrice / (1 + rule.profitPct / 100)
    const livePct = baseEntry > 0 ? ((newPrice - baseEntry) / baseEntry) * 100 : rule.profitPct
    const prefix = rule.mode === 'trailing' ? 'TRL' : 'AUTO'
    return `${prefix} ${livePct >= 0 ? '+' : ''}${trimFixed(livePct, 1)}% · ${formatQty(rule.qty)}`
  }
  if (rule.mode === 'trailing') {
    return rule.armed
      ? `TRAIL STOP · ${formatQty(rule.qty)}`
      : `TRL +${trimFixed(rule.profitPct, 1)}% (−${trimFixed(rule.trailPct ?? 1.5, 1)}%) · ${formatQty(rule.qty)}`
  }
  return `AUTO +${trimFixed(rule.profitPct, 1)}% · ${formatQty(rule.qty)}`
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

const isBlockInLowerHalf = (blockId: string) => {
  const y = blockLayout.value[blockId]?.displayY ?? 0
  return y > canvasHeight.value * 0.52
}

const toggleExpand = (blockId: string) => {
  showLayersMenu.value = false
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
  confirmBatchSellArmed.value = false
  if (confirmBatchSellTimer) clearTimeout(confirmBatchSellTimer)
}

const confirmMerge = () => {
  if (selectedBlocks.value.length < 2) return
  const allSourceOrderIds = selectedBlocks.value.flatMap(block => block.sourceOrderIds)
  emit('merge', allSourceOrderIds)
  clearSelection()
  expandedBlockId.value = null
}

const confirmBatchTp = () => {
  const pct = Number(batchTpPct.value)
  if (selectedBlocks.value.length < 2 || !Number.isFinite(pct) || pct <= 0) return
  emit('batch-take-profit', { blocks: [...selectedBlocks.value], profitPct: pct })
  clearSelection()
}

const confirmBatchCancel = () => {
  if (selectedBlocks.value.length < 2 || selectedCancellableCount.value === 0) return
  emit('batch-cancel', [...selectedBlocks.value])
  clearSelection()
}

const confirmBatchSell = () => {
  if (selectedBlocks.value.length < 2) return
  if (!confirmBatchSellArmed.value) {
    confirmBatchSellArmed.value = true
    if (confirmBatchSellTimer) clearTimeout(confirmBatchSellTimer)
    confirmBatchSellTimer = setTimeout(() => {
      confirmBatchSellArmed.value = false
    }, 3500)
    return
  }
  emit('batch-market-sell', [...selectedBlocks.value])
  clearSelection()
}

const handleEscape = (): boolean => {
  if (showLayersMenu.value) {
    showLayersMenu.value = false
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
    return Math.min(MAX_PAN_RATIO, Math.max(-MAX_PAN_RATIO, nextPan))
  }
  const clampedZoom = Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, targetZoom))
  const span = anchor.baseSpan / clampedZoom
  const minPan = Math.max(-MAX_PAN_RATIO, (span * 0.501 - anchor.baseCenter) / anchor.baseSpan)
  return Math.min(MAX_PAN_RATIO, Math.max(minPan, nextPan))
}

const zoomIn = () => {
  const nextZoom = Math.min(LADDER_MAX_ZOOM, Number((zoom.value * 1.25).toFixed(3)))
  zoom.value = nextZoom
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
  persistCurrentViewport(true)
}

const zoomOut = () => {
  const nextZoom = Math.max(LADDER_MIN_ZOOM, Number((zoom.value / 1.25).toFixed(3)))
  zoom.value = nextZoom
  panOffsetRatio.value = clampPanOffsetRatio(panOffsetRatio.value, nextZoom)
  persistCurrentViewport(true)
}

const resetViewport = () => {
  zoom.value = 1
  panOffsetRatio.value = 0
  captureViewportAnchor()
  persistCurrentViewport(true)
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
  clearHoverStates()
  draggingAxisZoom.value = {
    startY: event.clientY,
    startZoom: zoom.value,
  }
  canvasRef.value?.setPointerCapture?.(event.pointerId)
}

const startDragOrder = (order: OrderData, event: PointerEvent) => {
  if (event.button !== 0) return
  cancelHoverTimers()
  syncCanvasRect()
  draggingOrder.value = {
    order,
    startY: event.clientY,
    currentPrice: order.price,
    moved: false,
  }
  canvasRef.value?.setPointerCapture?.(event.pointerId)
}

const startDragTrigger = (rule: LadderAutoSellRule, event: PointerEvent) => {
  if (event.button !== 0) return
  if (rule.mode === 'trailing' && rule.armed) return
  cancelHoverTimers()
  syncCanvasRect()
  draggingTrigger.value = {
    rule,
    startY: event.clientY,
    currentPrice: getRuleLinePrice(rule),
    moved: false,
  }
  canvasRef.value?.setPointerCapture?.(event.pointerId)
}

const startDragMerge = ({ blockId, event }: { blockId: string; event: PointerEvent }) => {
  if (event.button !== 0) return
  syncCanvasRect()
  expandedBlockId.value = null
  draggingMergeBlockId.value = blockId
  dropTargetBlockId.value = null
  canvasRef.value?.setPointerCapture?.(event.pointerId)
}

const updateHoverFromEvent = (event: PointerEvent) => {
  if (cachedCanvasHeight <= 0) syncCanvasRect()
  if (cachedCanvasHeight <= 0) return null
  const localY = event.clientY - cachedCanvasTop
  const ratio = Math.min(1, Math.max(0, localY / cachedCanvasHeight))
  hoverYPct.value = ratio * 100
  hoverPrice.value = yRatioToPrice(ratio, viewport.value.minPrice, viewport.value.maxPrice)
  return { ratio, localY }
}

const onPointerDown = (event: PointerEvent) => {
  if (event.button !== 0) return
  syncCanvasRect()
  isDragging.value = true
  pointerMoved.value = false
  dragStartX.value = event.clientX
  dragStartY.value = event.clientY
  dragStartPan.value = panOffsetRatio.value
  ;(event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId)
}

const onPointerMove = (event: PointerEvent) => {
  const pos = updateHoverFromEvent(event)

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
      const hoveredRule = visibleServerTriggerRules.value.find(r => getRuleKey(r) === hoveredTriggerId.value)
      const ruleY = hoveredRule
        ? (priceToPercentY(getRuleDisplayPrice(hoveredRule), viewport.value.minPrice, viewport.value.maxPrice) / 100) * canvasHeight.value
        : -999
      if (Math.abs(pos.localY - ruleY) > 26) {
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
    }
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

  const panDelta = (deltaY / canvasHeight.value) / zoom.value
  panOffsetRatio.value = clampPanOffsetRatio(dragStartPan.value + panDelta)
}

const onPointerUp = (event: PointerEvent) => {
  if (draggingAxisZoom.value) {
    draggingAxisZoom.value = null
    canvasRef.value?.releasePointerCapture?.(event.pointerId)
    persistCurrentViewport(true)
    return
  }

  if (draggingOrder.value) {
    const dragged = draggingOrder.value
    draggingOrder.value = null
    clearHoverStates()
    canvasRef.value?.releasePointerCapture?.(event.pointerId)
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
    canvasRef.value?.releasePointerCapture?.(event.pointerId)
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
    canvasRef.value?.releasePointerCapture?.(event.pointerId)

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
    } else if (expandedBlockId.value) {
      expandedBlockId.value = null
    } else if (hoverPrice.value && hoverPrice.value > 0) {
      emit('open-buy', hoverPrice.value)
    }
  } else {
    persistCurrentViewport(true)
  }
  ;(event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId)
}

const onPointerCancel = (event: PointerEvent) => {
  // Never commit live order edits, trigger moves, or block merges on an aborted pointer gesture
  draggingAxisZoom.value = null
  draggingOrder.value = null
  draggingTrigger.value = null
  draggingMergeBlockId.value = null
  dropTargetBlockId.value = null
  isDragging.value = false
  pointerMoved.value = false
  hoverPrice.value = null
  clearHoverStates()
  try {
    canvasRef.value?.releasePointerCapture?.(event.pointerId)
  } catch {
    // Ignore if pointer capture was already released
  }
}

const onPointerLeave = () => {
  if (!draggingAxisZoom.value && !draggingOrder.value && !draggingTrigger.value && !draggingMergeBlockId.value) {
    hoverPrice.value = null
    clearHoverStates()
  }
}

watch(
  [() => props.pair, () => props.dayFilter],
  ([nextPair], [prevPair]) => {
    showLayersMenu.value = false
    expandedBlockId.value = null
    clearHoverStates()
    selectedBlockIds.value = []
    if (nextPair !== prevPair) {
      viewportAnchor.value = null
      const saved = loadSavedViewport(nextPair)
      zoom.value = saved.zoom
      panOffsetRatio.value = saved.panOffsetRatio
    }
  }
)

watch(
  [() => props.loading, () => props.currentPrice, () => props.blocks.length],
  ([isLoading]) => {
    if (!isLoading && !viewportAnchor.value && (props.currentPrice > 0 || props.blocks.length > 0)) {
      captureViewportAnchor()
    }
  },
  { immediate: true }
)

watch(
  () => props.blocks,
  (nextBlocks) => {
    const validIds = new Set(nextBlocks.map(block => block.id))
    selectedBlockIds.value = selectedBlockIds.value.filter(id => validIds.has(id))
    if (expandedBlockId.value && !validIds.has(expandedBlockId.value)) {
      expandedBlockId.value = null
    }
    if (hoveredBlockId.value && !validIds.has(hoveredBlockId.value)) {
      hoveredBlockId.value = null
    }
  }
)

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
})

watch(visibleServerTriggerRules, (nextRules) => {
  if (hoveredTriggerId.value && !nextRules.some(rule => getRuleKey(rule) === hoveredTriggerId.value)) {
    hoveredTriggerId.value = null
  }
})

onMounted(() => {
  if (!canvasRef.value) return
  syncCanvasRect()
  resizeObserver = new ResizeObserver(() => {
    syncCanvasRect()
  })
  resizeObserver.observe(canvasRef.value)
})

onBeforeUnmount(() => {
  if (persistViewportTimer) {
    clearTimeout(persistViewportTimer)
    persistViewportTimer = undefined
    persistCurrentViewport(true)
  }
  resizeObserver?.disconnect()
  cancelHoverTimers()
  if (confirmBatchSellTimer) clearTimeout(confirmBatchSellTimer)
})

defineExpose({
  handleEscape,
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
  z-index: 25;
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

.ladder-auto-line {
  flex: 1 1 auto;
  border-top: 1px dashed rgba(59, 130, 246, 0.72);
}

.ladder-auto-target.is-trailing .ladder-auto-line {
  border-color: rgba(168, 85, 247, 0.78);
}

.ladder-auto-target.is-armed .ladder-auto-line {
  border-color: rgba(32, 178, 108, 0.9);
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
  cursor: ns-resize;
}

.ladder-auto-target:hover,
.ladder-auto-target.is-trigger-hovered {
  z-index: 38;
}

.ladder-auto-target.is-trigger-dragging {
  z-index: 48;
}

.ladder-auto-target.is-trigger-highlighted {
  z-index: 30;
}

.ladder-auto-target.is-trigger-highlighted .ladder-auto-badge {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.65), 0 0 10px rgba(96, 165, 250, 0.55);
}

.ladder-auto-target.is-trailing .ladder-auto-badge {
  background: #29193f;
  border-color: rgba(168, 85, 247, 0.65);
  color: #e9d5ff;
}

.ladder-auto-target.is-armed .ladder-auto-badge {
  background: #123325;
  border-color: rgba(32, 178, 108, 0.72);
  color: #6ee7b7;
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

.ladder-auto-target.is-trailing .ladder-auto-axis {
  background: #341f4d;
  color: #f3e8ff;
}

.ladder-auto-target.is-armed .ladder-auto-axis {
  background: #133c2a;
  color: #d1fae5;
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

.ladder-order-row:hover,
.ladder-order-row.is-order-hovered {
  z-index: 38;
}

.ladder-order-row.is-order-dragging {
  z-index: 48;
}

.ladder-order-row.is-order-highlighted {
  z-index: 30;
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
  cursor: ns-resize;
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
}

.ladder-anchor-dot.is-profit {
  background: var(--color-brand-green);
}

.ladder-anchor-dot.is-loss {
  background: var(--color-brand-red);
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
  height: 22px;
  padding-left: 4px;
  border-radius: 5px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.12);
  overflow: hidden;
}

.batch-tp-prefix,
.batch-tp-suffix {
  font-size: 9px;
  font-weight: 700;
  color: #fcd34d;
}

.batch-tp-input {
  width: 28px;
  height: 100%;
  background: transparent;
  color: #fef3c7;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
}

.batch-tp-btn {
  height: 100%;
  margin-left: 2px;
  padding: 0 6px;
  background: rgba(245, 158, 11, 0.28);
  color: #fde68a;
  font-size: 9px;
  font-weight: 800;
  cursor: pointer;
}

.batch-tp-btn:hover:not(:disabled) {
  background: rgba(245, 158, 11, 0.42);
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
