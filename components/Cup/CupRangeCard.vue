<template>
  <section :id="`cup-${range.id}`" class="cup-range-card">
    <header class="cup-range-header">
      <div class="min-w-0">
        <div class="cup-range-title">
          <span>{{ range.label }}</span>
          <span class="cup-status" :class="statusClass">{{ range.status }}</span>
          <span
            v-for="issue in titleHealthIssues"
            :key="issue.id"
            class="cup-status cup-health-status"
            :class="healthToneClass(issue.tone)"
            :title="issue.detail">
            {{ issue.label }}
          </span>
        </div>
        <div class="cup-range-subtitle" aria-label="Фильтры строк стакана">
          <button
            v-for="filter in rowFilterButtons"
            :key="filter.id"
            type="button"
            class="cup-row-filter"
            :class="{ 'cup-row-filter-active': isFilterActive(filter.id) }"
            :disabled="filter.count === 0"
            :data-filter="filter.id"
            :title="filter.title"
            @click="toggleRowFilter(filter.id)">
            <span>{{ filter.label }}</span>
            <strong>{{ filter.count }}</strong>
          </button>
          <span v-if="range.cappedVirtualQty > 0" class="cup-range-subtitle-note">{{ qty(range.cappedVirtualQty) }} capped</span>
        </div>
      </div>
      <div class="cup-range-side">
        <div class="cup-range-pnl" :class="toneClass(range.totalPnl)">
          {{ signedCurrency(range.totalPnl) }}
        </div>
        <div v-if="actionableRangeOrderCount > 0" class="cup-range-actions">
          <button
            type="button"
            title="Переставить реальные sell orders и создать реальные orders из virtual по текущей цене."
            :disabled="!canExecuteRangeNow"
            @click="previewRangeAction(CUP_RANGE_ACTION.EXECUTE)">
            Now
          </button>
          <button
            type="button"
            title="Отменить реальные и virtual sell orders этого стакана."
            :disabled="Boolean(busyRangeAction)"
            @click="previewRangeAction(CUP_RANGE_ACTION.CANCEL)">
            Cancel
          </button>
        </div>
      </div>
    </header>

    <div class="cup-range-metrics">
      <div title="Сколько куплено в этом стакане и какая часть капитала уже возвращена продажами.">
        <span>Buy / Returned</span>
        <strong>{{ compactAmount(range.buyCost) }} / {{ range.returnedCapitalPct.toFixed(0) }}%</strong>
      </div>
      <div title="Количество монет, купленных в стакане, и сколько монет уже продано из него. Помогает увидеть, не перекрывают ли продажи объем покупок.">
        <span>Qty B/S</span>
        <strong>{{ metricQty(range.buyQty) }} / {{ metricQty(range.sellQty) }}</strong>
      </div>
      <div title="Открытый остаток стакана: количество монет и себестоимость открытой части.">
        <span>Open</span>
        <strong>{{ qty(range.openQty) }}</strong>
      </div>
      <div title="Средняя цена покупки открытого диапазона.">
        <span>Avg Buy</span>
        <strong>{{ price(range.avgBuyPrice) }}</strong>
      </div>
      <div title="Цена безубыточности стакана с учетом уже выполненных продаж.">
        <span>BE</span>
        <strong>{{ price(range.breakEvenPrice) }}</strong>
      </div>
      <div
        v-if="range.cappedVirtualQty > 0"
        title="Часть virtual sell plan неактивна: доступного свободного объема монеты не хватает после уже выставленных реальных sell orders.">
        <span>Capped</span>
        <strong class="text-brand-red">{{ qty(range.cappedVirtualQty) }}</strong>
      </div>
      <div title="Потенциальный PnL открытого остатка стакана, если закрыть его по текущей цене.">
        <span>Now PnL</span>
        <strong :class="toneClass(range.currentExitPnl)">{{ signedCurrency(range.currentExitPnl) }}</strong>
      </div>
    </div>

    <div class="cup-progress" title="Покрытие открытого остатка реальными sell orders и virtual sell plan.">
      <div class="cup-progress-fill" :class="progressClass" :style="{ width: `${range.coveragePct}%` }" />
    </div>

    <div class="cup-row-head">
      <span>Action</span>
      <span>Price</span>
      <span>Qty</span>
      <span>PnL / Status</span>
    </div>

    <div v-if="visibleRows.length > 0" class="cup-rows custom-scrollbar">
      <template v-for="row in visibleRows" :key="row.id">
        <OrderItem
          v-if="isOrderRow(row)"
          :order="row.order"
          class="cup-order-item"
          :class="[rowClass(row.kind), virtualPlanClass(row)]"
          :price-step="instrumentRules?.tickSize"
          :qty-step="instrumentRules?.qtyStep"
          :min-qty="instrumentRules?.minOrderQty"
          :display-price="price(row.order.price)"
          :display-qty="qty(row.qty)"
          :validation-message="getOrderValidationMessage(row)"
          :disable-fast-action="isFastActionDisabled(row)"
          :hide-cancel="isDirtyRealOrder(row.order)"
          :readonly-qty="isAllocatedOrderRow(row)"
          @select-order="selectOrder"
          @update-price="(_order, event) => updateRowPrice(row, event)"
          @update-qty="(_order, event) => updateRowQty(row, event)"
          @cancel-order="() => cancelRowOrder(row)"
          @fast-action="() => executeRowFastAction(row)">
          <template #type>
            <span class="cup-order-action-label">{{ row.label }}</span>
            <span v-if="rowActionMeta(row)" class="cup-order-action-meta">
              {{ rowActionMeta(row) }}
            </span>
          </template>
          <template #profit>
            <div class="cup-order-profit-inline">
              <span :class="toneClass(row.pnl)">{{ signedCurrency(row.pnl) }}</span>
              <small>{{ row.status }}</small>
            </div>
          </template>
          <template #actions>
            <template v-if="isDirtyRealOrder(row.order)">
              <button
                class="cup-row-action-text text-text-dim hover:text-text-primary"
                type="button"
                @click="cancelEdit(row.order, originalOrder, true)">
                ESC
              </button>
              <button
                class="cup-row-action-text text-brand-green hover:text-white"
                type="button"
                :disabled="Boolean(getOrderValidationMessage(row))"
                @click="saveRealOrder(row.order)">
                SAVE
              </button>
            </template>
          </template>
        </OrderItem>

        <div v-else class="ui-order-row border cup-static-order-row" :class="rowClass(row.kind)">
          <div class="ui-order-action cup-order-action cup-static-order-action">
            <span>{{ row.label }}</span>
          </div>
          <div class="ui-order-cell">
            <span class="cup-static-order-value">{{ price(row.price) }}</span>
          </div>
          <div class="ui-order-cell">
            <span class="cup-static-order-value">{{ qty(row.qty) }}</span>
          </div>
          <div class="ui-order-profit">
            <div class="cup-order-profit-inline">
              <span :class="toneClass(row.pnl)">{{ signedCurrency(row.pnl) }}</span>
              <button
                v-if="row.kind === CUP_ORDER_ROW_KIND.MISSING"
                class="cup-plan-button"
                type="button"
                title="Создать virtual sell plan для непокрытого остатка этого buy-lot"
                @click="createMissingPlan(row)">
                Plan
              </button>
              <small v-else>{{ row.status }}</small>
            </div>
          </div>
        </div>
      </template>
    </div>

    <div v-else class="cup-empty">
      {{ activeRowFilters.length > 0 ? 'No rows for selected filters' : 'No remaining orders for this range' }}
    </div>
  </section>

  <ConfirmModal
    :is-open="Boolean(pendingRangeAction)"
    :title="rangeActionPreviewTitle"
    :message="rangeActionPreviewMessage"
    :confirm-text="pendingRangeAction === CUP_RANGE_ACTION.EXECUTE ? 'Выполнить' : 'Отменить'"
    :is-destructive="pendingRangeAction === CUP_RANGE_ACTION.CANCEL"
    @confirm="confirmRangeAction"
    @cancel="pendingRangeAction = ''">
    <div v-if="rangeActionPreview" class="cup-action-preview">
      <div class="cup-action-preview-head">
        <span :class="rangeActionPreview.tone === 'green' ? 'text-brand-green' : 'text-brand-red'">
          {{ rangeActionPreview.actionLabel }}
        </span>
        <strong>{{ rangeActionPreview.rangeLabel }}</strong>
      </div>
      <p>{{ rangeActionPreview.actionLine }}</p>
      <div class="cup-action-preview-grid">
        <div>
          <span>Total</span>
          <strong>{{ rangeActionPreview.totalCount }}</strong>
          <small>{{ rangeActionPreview.totalQtyLabel }}</small>
        </div>
        <div>
          <span>Real</span>
          <strong>{{ rangeActionPreview.realCount }}</strong>
          <small>{{ rangeActionPreview.realQtyLabel }}</small>
        </div>
        <div>
          <span>Virtual</span>
          <strong>{{ rangeActionPreview.virtualCount }}</strong>
          <small>{{ rangeActionPreview.virtualQtyLabel }}</small>
        </div>
        <div>
          <span>{{ pendingRangeAction === CUP_RANGE_ACTION.EXECUTE ? 'Action PnL' : 'Free qty' }}</span>
          <strong>{{ rangeActionPreview.actionPnlLabel }}</strong>
          <small>Now {{ rangeActionPreview.nowPnlLabel }}</small>
        </div>
      </div>
      <div class="cup-action-preview-scope">
        <span>{{ rangeActionPreview.exchangeCountLabel }}</span>
        <span>{{ rangeActionPreview.localCountLabel }}</span>
      </div>
      <p class="cup-action-preview-foot">{{ rangeActionPreview.exchangeLine }}</p>
    </div>
  </ConfirmModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import ConfirmModal from '~/components/ConfirmModal/ConfirmModal.vue'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import { useTradingProvider } from '~/services/api'
import { useOrdersStore } from '~/stores/orders'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import type { InstrumentRules, OrderData } from '~/types'
import {
  buildCupRangeActionPreview,
  buildCupRangeActionPreviewSummary,
  CUP_RANGE_ACTION,
  type CupRangeActionKind,
} from '~/utils/cupRangeActionPreview'
import { buildCupRangeHealth, type CupHealthTone } from '~/utils/cupRangeHealth'
import {
  CUP_ORDER_ROW_FILTER,
  CUP_ORDER_ROW_KIND,
  CUP_RANGE_STATUS,
  type CupOrderRow,
  type CupOrderRowFilter,
  type CupOrderRowKind,
  type CupRangeBucket,
} from '~/utils/cupRangeModel'
import {
  compactNumberFormatter,
  formatAdaptivePrice,
  formatAdaptiveQty,
  formatSignedCurrency,
  trimFixed,
} from '~/utils/numberFormat'

const props = defineProps<{
  range: CupRangeBucket
  activePair: string
  currentPrice: number
  avgBuyPrice: number
  instrumentRules?: InstrumentRules
}>()

const emit = defineEmits<{
  refresh: []
}>()

const provider = useTradingProvider()
const ordersStore = useOrdersStore()
const virtualOrdersStore = useVirtualOrdersStore()
const originalOrder = ref<OrderData | null>(null)
const busyOrderId = ref('')
const busyRangeAction = ref<CupRangeActionKind | ''>('')
const pendingRangeAction = ref<CupRangeActionKind | ''>('')
const activeRowFilters = ref<CupOrderRowFilter[]>([])

const ROW_FILTER_BUTTONS = [
  { id: CUP_ORDER_ROW_FILTER.REAL, label: 'REAL', title: 'Показать или скрыть реальные sell orders этого стакана.' },
  { id: CUP_ORDER_ROW_FILTER.VIRTUAL, label: 'VIRTUAL', title: 'Показать или скрыть virtual sell plan rows этого стакана.' },
  { id: CUP_ORDER_ROW_FILTER.FILLED, label: 'FILLED', title: 'Показать или скрыть уже исполненные sells этого стакана.' },
] as const

const ROW_CLASS_BY_KIND = {
  [CUP_ORDER_ROW_KIND.REAL]: 'cup-row-real',
  [CUP_ORDER_ROW_KIND.VIRTUAL]: 'cup-row-virtual',
  [CUP_ORDER_ROW_KIND.FILLED]: 'cup-row-filled',
  [CUP_ORDER_ROW_KIND.MISSING]: 'cup-row-missing',
  [CUP_ORDER_ROW_KIND.CAPPED]: 'cup-row-capped',
  [CUP_ORDER_ROW_KIND.ORPHAN]: 'cup-row-orphan',
} satisfies Record<CupOrderRowKind, string>

const RANGE_STATUS_ISSUE_IDS: Partial<Record<string, string>> = {
  [CUP_RANGE_STATUS.MISSING]: 'missing',
  [CUP_RANGE_STATUS.CAPPED]: 'capped',
}

const statusClass = computed(() => {
  if (props.range.status === CUP_RANGE_STATUS.READY || props.range.status === CUP_RANGE_STATUS.PAID) return 'cup-status-green'
  if (
    props.range.status === CUP_RANGE_STATUS.MISSING
    || props.range.status === CUP_RANGE_STATUS.CAPPED
    || props.range.status === CUP_RANGE_STATUS.ORPHAN
  ) return 'cup-status-red'
  if (props.range.status === CUP_RANGE_STATUS.CLOSED) return 'cup-status-muted'
  return 'cup-status-blue'
})

const progressClass = computed(() => {
  if (props.range.cappedVirtualQty > 0) return 'cup-progress-red'
  if (props.range.missingQty > 0) return 'cup-progress-red'
  if (props.range.coveragePct >= 99) return 'cup-progress-green'
  return 'cup-progress-blue'
})

const compactAmount = (value: number) => compactNumberFormatter.format(value)
const price = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)
const qty = (value: number) => formatAdaptiveQty(value, props.instrumentRules?.qtyStep)
const metricQty = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1) return compactNumberFormatter.format(value)
  if (value >= 0.01) return trimFixed(value, 3)
  if (value >= 0.001) return trimFixed(value, 4)
  if (value >= 0.0001) return trimFixed(value, 5)
  return '<0.0001'
}
const signedCurrency = formatSignedCurrency
const toneClass = (value: number) => value >= 0 ? 'text-brand-green' : 'text-brand-red'

const isOrderRow = (row: CupOrderRow): row is CupOrderRow & { order: OrderData } => Boolean(row.order)
const rowOrderQty = (row: CupOrderRow & { order: OrderData }) => row.order.virtual ? row.qty : row.order.qty
const isAllocatedOrderRow = (row: CupOrderRow & { order: OrderData }) => {
  return Math.abs(row.order.qty - row.qty) > 1e-10
}

const rangeOrderRows = computed(() => props.range.rows.filter(isOrderRow))
const virtualRangeRows = computed(() => rangeOrderRows.value.filter(row => row.order.virtual))

const uniqueRealRangeOrders = computed(() => {
  const ordersById = new Map<string, OrderData>()

  for (const row of rangeOrderRows.value) {
    if (row.order.virtual) continue
    ordersById.set(row.order.id, row.order)
  }

  return [...ordersById.values()]
})

const actionableRangeOrderCount = computed(() => uniqueRealRangeOrders.value.length + virtualRangeRows.value.length)
const canExecuteRangeNow = computed(() => {
  return props.currentPrice > 0 && actionableRangeOrderCount.value > 0 && !busyRangeAction.value
})
const healthIssues = computed(() => buildCupRangeHealth(props.range))
const titleHealthIssues = computed(() => {
  const duplicateIssueId = RANGE_STATUS_ISSUE_IDS[props.range.status]
  return healthIssues.value.filter(issue => issue.id !== duplicateIssueId)
})
const rowFilterKind = (row: CupOrderRow): CupOrderRowFilter | null => {
  if (row.kind === CUP_ORDER_ROW_KIND.REAL) return CUP_ORDER_ROW_FILTER.REAL
  if (row.kind === CUP_ORDER_ROW_KIND.VIRTUAL || row.kind === CUP_ORDER_ROW_KIND.CAPPED) return CUP_ORDER_ROW_FILTER.VIRTUAL
  if (row.kind === CUP_ORDER_ROW_KIND.FILLED) return CUP_ORDER_ROW_FILTER.FILLED
  if (row.kind === CUP_ORDER_ROW_KIND.ORPHAN && row.order?.virtual) return CUP_ORDER_ROW_FILTER.VIRTUAL
  if (row.kind === CUP_ORDER_ROW_KIND.ORPHAN && row.order) return CUP_ORDER_ROW_FILTER.REAL
  return null
}

const rowFilterButtons = computed(() => {
  const countRows = (filter: CupOrderRowFilter) => props.range.rows.filter(row => rowFilterKind(row) === filter).length

  return ROW_FILTER_BUTTONS.map(filter => ({
    ...filter,
    count: countRows(filter.id),
  }))
})

const isFilterActive = (filter: CupOrderRowFilter) => activeRowFilters.value.includes(filter)
const toggleRowFilter = (filter: CupOrderRowFilter) => {
  activeRowFilters.value = isFilterActive(filter)
    ? activeRowFilters.value.filter(item => item !== filter)
    : [...activeRowFilters.value, filter]
}

const visibleRows = computed(() => {
  if (activeRowFilters.value.length === 0) return props.range.rows

  return props.range.rows.filter((row) => {
    const filter = rowFilterKind(row)
    return Boolean(filter && activeRowFilters.value.includes(filter))
  })
})

const rangeActionPreviewTitle = computed(() => {
  if (pendingRangeAction.value === CUP_RANGE_ACTION.EXECUTE) return 'Preview: NOW'
  if (pendingRangeAction.value === CUP_RANGE_ACTION.CANCEL) return 'Preview: CANCEL'
  return ''
})

const rangeActionPreviewMessage = computed(() => {
  if (!pendingRangeAction.value) return ''

  return buildCupRangeActionPreview({
    action: pendingRangeAction.value,
    range: props.range,
    currentPrice: props.currentPrice,
    realOrders: uniqueRealRangeOrders.value,
    virtualRows: virtualRangeRows.value,
    formatPrice: price,
    formatQty: qty,
    formatCurrency: signedCurrency,
  })
})

const rangeActionPreview = computed(() => {
  if (!pendingRangeAction.value) return null

  return buildCupRangeActionPreviewSummary({
    action: pendingRangeAction.value,
    range: props.range,
    currentPrice: props.currentPrice,
    realOrders: uniqueRealRangeOrders.value,
    virtualRows: virtualRangeRows.value,
    formatPrice: price,
    formatQty: qty,
    formatCurrency: signedCurrency,
  })
})

const rowClass = (kind: CupOrderRowKind) => {
  return ROW_CLASS_BY_KIND[kind]
}

const virtualPlanKey = (row: CupOrderRow) => {
  if (row.kind !== CUP_ORDER_ROW_KIND.VIRTUAL || !row.order?.virtual?.sourceOrderId) return ''
  return `${row.bucketId ?? 'bucket'}:${row.order.virtual.sourceOrderId}`
}

const virtualPlanGroups = computed(() => {
  const groups = new Map<string, CupOrderRow[]>()

  for (const row of props.range.rows) {
    const key = virtualPlanKey(row)
    if (!key) continue

    groups.set(key, [...(groups.get(key) ?? []), row])
  }

  return groups
})

const virtualPlanClass = (row: CupOrderRow) => {
  const key = virtualPlanKey(row)
  if (!key) return ''

  const group = virtualPlanGroups.value.get(key) ?? []
  if (group.length <= 1) return ''

  const index = group.findIndex(item => item.id === row.id)
  const isFirst = index === 0
  const isLast = index === group.length - 1

  return {
    'cup-virtual-plan-row': true,
    'cup-virtual-plan-first': isFirst,
    'cup-virtual-plan-last': isLast,
    'cup-virtual-plan-middle': !isFirst && !isLast,
  }
}

const healthToneClass = (tone: CupHealthTone) => {
  if (tone === 'red') return 'cup-health-red'
  return 'cup-health-amber'
}

const rowActionMeta = (row: CupOrderRow) => {
  const order = row.order
  if (!order) return ''

  if (order.virtual?.strategy === 'fixed-tp-sell') return `+${order.virtual.profitPct}%`
  if (order.virtual?.signal === 'sell-signal') return 'SELL'
  if (order.virtual?.signal === 'tracking') return `-${order.virtual.trailPct}%`
  if (order.virtual?.signal === 'waiting') return `+${order.virtual.profitPct}%`

  if (row.kind === CUP_ORDER_ROW_KIND.REAL && Math.abs(order.qty - row.qty) > 1e-10) {
    return `part ${qty(row.qty)}`
  }

  return ''
}

const selectOrder = (order: OrderData) => {
  if (order.virtual) return
  if (originalOrder.value?.id !== order.id) {
    originalOrder.value = { ...order, virtual: undefined }
  }
}

const isDirtyRealOrder = (order: OrderData) => {
  if (order.virtual || !originalOrder.value) return false
  return originalOrder.value.id === order.id && (originalOrder.value.price !== order.price || originalOrder.value.qty !== order.qty)
}

const cancelEdit = (order: OrderData, prevOrder: OrderData | null, clean = false) => {
  if (!prevOrder) return
  order.price = prevOrder.price
  order.qty = prevOrder.qty
  if (clean) originalOrder.value = null
}

const updateRowPrice = (row: CupOrderRow & { order: OrderData }, event: Event) => {
  const newPrice = Number((event.target as HTMLInputElement).value)

  if (row.order.virtual) {
    virtualOrdersStore.updateOrderPrice(props.activePair, row.order.id, newPrice)
    return
  }

  selectOrder(row.order)
  row.order.price = newPrice
}

const updateRowQty = (row: CupOrderRow & { order: OrderData }, event: Event) => {
  const newQty = Number((event.target as HTMLInputElement).value)

  if (row.order.virtual) {
    virtualOrdersStore.updateOrderQty(props.activePair, row.order.id, newQty)
    return
  }

  selectOrder(row.order)
  row.order.qty = newQty
}

const getOrderValidationMessage = (row: CupOrderRow & { order: OrderData }) => {
  const order = row.order
  const rules = props.instrumentRules
  const effectiveQty = rowOrderQty(row)

  if (order.virtual?.strategy === 'trailing-sell' && order.virtual.signal !== 'sell-signal') {
    return order.virtual.signal === 'waiting'
      ? `Активация на ${price(order.virtual.activationPrice)}`
      : `Трейлинг-стоп ${price(order.virtual.triggerPrice)}`
  }

  if (!rules || !effectiveQty || !order.price) return ''

  if (rules.minOrderQty > 0 && effectiveQty < rules.minOrderQty) {
    return `Минимальное количество ${rules.minOrderQty}`
  }

  if (rules.maxOrderQty > 0 && effectiveQty > rules.maxOrderQty) {
    return `Максимальное количество ${rules.maxOrderQty}`
  }

  const amount = effectiveQty * order.price
  if (rules.minOrderAmt > 0 && amount < rules.minOrderAmt) {
    return `Минимальная сумма ордера ${rules.minOrderAmt} ${rules.quoteCoin}`
  }

  if (rules.maxOrderAmt > 0 && amount > rules.maxOrderAmt) {
    return `Максимальная сумма ордера ${rules.maxOrderAmt} ${rules.quoteCoin}`
  }

  return ''
}

const isFastActionDisabled = (row: CupOrderRow & { order: OrderData }) => {
  if (busyRangeAction.value) return true
  if (busyOrderId.value === row.order.id) return true
  if (!row.order.price || !rowOrderQty(row)) return true
  if (row.order.virtual?.strategy === 'trailing-sell' && row.order.virtual.signal !== 'sell-signal') return true
  if (row.order.virtual?.strategy === 'fixed-tp-sell' && row.order.virtual.signal !== 'ready') return true
  return Boolean(getOrderValidationMessage(row))
}

const saveRealOrder = async (order: OrderData) => {
  if (!originalOrder.value || originalOrder.value.id !== order.id) return

  busyOrderId.value = order.id
  const success = await provider.editOrder(props.activePair, order.id, order.price, order.qty, order.type)
  busyOrderId.value = ''

  if (success) {
    originalOrder.value = null
    emit('refresh')
  } else {
    cancelEdit(order, originalOrder.value, true)
  }
}

const cancelRowOrder = async (row: CupOrderRow & { order: OrderData }) => {
  if (row.order.virtual) {
    virtualOrdersStore.suppressVirtualOrderQty(props.activePair, row.order.id, row.qty, row.bucketId)
    return
  }

  if (!confirm('Cancel order?')) return

  busyOrderId.value = row.order.id
  const success = await provider.cancelOrder(props.activePair, row.order.id)
  busyOrderId.value = ''

  if (success) {
    ordersStore.removeOrder(row.order.id)
    emit('refresh')
  }
}

const getExecutablePrice = (order: OrderData) => {
  if (order.virtual?.signal === 'sell-signal' && props.currentPrice > 0) return props.currentPrice
  return order.price
}

const executeRowFastAction = async (row: CupOrderRow & { order: OrderData }) => {
  if (isFastActionDisabled(row)) return

  busyOrderId.value = row.order.id
  if (row.order.virtual) {
    const success = await provider.createOrder(
      props.activePair,
      row.order.type,
      row.qty,
      getExecutablePrice(row.order),
      row.order.takeProfit,
      row.order.stopLoss
    )
    if (success) {
      virtualOrdersStore.suppressVirtualOrderQty(props.activePair, row.order.id, row.qty, row.bucketId)
      emit('refresh')
    }
    busyOrderId.value = ''
    return
  }

  if (props.currentPrice <= 0 || !confirm(`Execute ${row.order.type} instantly at market price (${props.currentPrice})?`)) {
    busyOrderId.value = ''
    return
  }

  const success = await provider.editOrder(props.activePair, row.order.id, props.currentPrice, row.order.qty, row.order.type)
  busyOrderId.value = ''
  if (success) emit('refresh')
}

const createMissingPlan = (row: CupOrderRow) => {
  const planEntryPrice = row.planEntryPrice ?? row.entryPrice
  if (!row.sourceOrderId || !planEntryPrice || row.qty <= 0) return

  virtualOrdersStore.clearSuppressedSellPlanSource(props.activePair, row.sourceOrderId)
  virtualOrdersStore.createTrailingSellFromBuy(props.activePair, {
    sourceOrderId: row.sourceOrderId,
    entryPrice: planEntryPrice,
    qty: row.qty,
    currentPrice: props.currentPrice,
  })
}

const previewRangeAction = (action: CupRangeActionKind) => {
  if (action === CUP_RANGE_ACTION.EXECUTE && !canExecuteRangeNow.value) return
  if (action === CUP_RANGE_ACTION.CANCEL && (actionableRangeOrderCount.value === 0 || busyRangeAction.value)) return
  pendingRangeAction.value = action
}

const executeRangeNow = async () => {
  if (!canExecuteRangeNow.value) return
  busyRangeAction.value = CUP_RANGE_ACTION.EXECUTE

  try {
    for (const row of virtualRangeRows.value) {
      const success = await provider.createOrder(
        props.activePair,
        row.order.type,
        row.qty,
        props.currentPrice,
        row.order.takeProfit,
        row.order.stopLoss
      )
      if (success) virtualOrdersStore.suppressVirtualOrderQty(props.activePair, row.order.id, row.qty, row.bucketId)
    }

    for (const order of uniqueRealRangeOrders.value) {
      const success = await provider.editOrder(props.activePair, order.id, props.currentPrice, order.qty, order.type)
      if (success) order.price = props.currentPrice
    }
  } finally {
    busyRangeAction.value = ''
  }
}

const cancelRangeOrders = async () => {
  if (actionableRangeOrderCount.value === 0 || busyRangeAction.value) return
  busyRangeAction.value = CUP_RANGE_ACTION.CANCEL

  try {
    for (const row of virtualRangeRows.value) {
      virtualOrdersStore.suppressVirtualOrderQty(props.activePair, row.order.id, row.qty, row.bucketId)
    }

    for (const order of uniqueRealRangeOrders.value) {
      const success = await provider.cancelOrder(props.activePair, order.id)
      if (success) ordersStore.removeOrder(order.id)
    }
  } finally {
    busyRangeAction.value = ''
  }
}

const confirmRangeAction = async () => {
  const action = pendingRangeAction.value
  pendingRangeAction.value = ''

  if (action === CUP_RANGE_ACTION.EXECUTE) {
    await executeRangeNow()
    return
  }

  if (action === CUP_RANGE_ACTION.CANCEL) {
    await cancelRangeOrders()
  }
}
</script>

<style scoped>
.cup-range-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  background: var(--color-bg-surface);
  scroll-margin-top: 8px;
}

.cup-range-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.cup-range-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 800;
  line-height: 1;
}

.cup-range-subtitle {
  display: flex;
  align-items: center;
  gap: 3px;
  overflow-x: auto;
  margin-top: 4px;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
}

.cup-row-filter {
  display: inline-flex;
  height: 18px;
  flex: 0 0 auto;
  align-items: center;
  gap: 3px;
  padding: 0 5px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 4px;
  background: var(--color-bg-base);
  color: var(--color-text-dim);
  line-height: 1;
  transition: border-color 160ms ease, color 160ms ease, background 160ms ease;
}

.cup-row-filter strong {
  color: var(--color-text-primary);
  font-size: 9px;
  font-weight: 900;
}

.cup-row-filter:hover:not(:disabled),
.cup-row-filter-active {
  border-color: color-mix(in srgb, var(--color-brand-blue) 70%, transparent);
  background: color-mix(in srgb, var(--color-brand-blue) 16%, transparent);
  color: var(--color-brand-blue);
}

.cup-row-filter:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.cup-range-subtitle-note {
  flex: 0 0 auto;
  color: var(--color-brand-red);
}

.cup-range-pnl {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 800;
}

.cup-range-side {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.cup-range-actions {
  display: flex;
  gap: 3px;
}

.cup-range-actions button {
  height: 18px;
  padding: 0 6px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 5px;
  background: var(--color-bg-base);
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 900;
  line-height: 1;
  text-transform: uppercase;
  transition: border-color 160ms ease, color 160ms ease;
}

.cup-range-actions button:first-child {
  color: var(--color-brand-green);
}

.cup-range-actions button:last-child {
  color: var(--color-brand-red);
}

.cup-range-actions button:hover:not(:disabled) {
  border-color: currentColor;
  color: var(--color-text-primary);
}

.cup-range-actions button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cup-status {
  padding: 2px 5px;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-transform: uppercase;
}

.cup-status-green {
  color: var(--color-brand-green);
  background: color-mix(in srgb, var(--color-brand-green) 10%, transparent);
}

.cup-status-red {
  color: var(--color-brand-red);
  background: color-mix(in srgb, var(--color-brand-red) 10%, transparent);
}

.cup-status-blue {
  color: var(--color-brand-blue);
  background: color-mix(in srgb, var(--color-brand-blue) 10%, transparent);
}

.cup-status-muted {
  color: var(--color-text-dim);
  background: var(--color-bg-base);
}

.cup-range-metrics {
  display: flex;
  align-items: stretch;
  gap: 4px;
  overflow: hidden;
}

.cup-range-metrics div {
  flex: 0 1 max-content;
  min-width: 46px;
  max-width: 108px;
  padding: 4px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  background: var(--color-bg-base);
}

.cup-range-metrics span {
  display: block;
  overflow: hidden;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.cup-range-metrics strong {
  display: block;
  overflow: hidden;
  margin-top: 3px;
  color: var(--color-text-primary);
  font-size: 9px;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cup-range-metrics strong.text-brand-green {
  color: var(--color-brand-green);
}

.cup-range-metrics strong.text-brand-red {
  color: var(--color-brand-red);
}

.cup-progress {
  height: 5px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--color-bg-base);
}

.cup-progress-fill {
  height: 100%;
  min-width: 6%;
}

.cup-progress-green {
  background: var(--color-brand-green);
}

.cup-progress-red {
  background: var(--color-brand-red);
}

.cup-progress-blue {
  background: var(--color-brand-blue);
}

.cup-health-amber {
  color: #fbbf24;
  background: color-mix(in srgb, #fbbf24 8%, transparent);
}

.cup-health-red {
  color: var(--color-brand-red);
  background: color-mix(in srgb, var(--color-brand-red) 8%, transparent);
}

.cup-row-head {
  display: grid;
  grid-template-columns: 92px 80px 80px minmax(0, 1fr);
  gap: 1px;
  padding: 0 2px;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 800;
  text-transform: uppercase;
}

.cup-rows {
  display: flex;
  max-height: 142px;
  min-height: 0;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  padding-right: 2px;
}

.cup-rows :deep(.ui-order-row),
.cup-rows > .ui-order-row {
  flex: 0 0 var(--ui-order-row-height);
  min-height: var(--ui-order-row-height);
}

.cup-static-order-row {
  overflow: hidden;
  border-color: var(--color-border-subtle);
}

.cup-static-order-action {
  color: white;
  cursor: default;
}

.cup-static-order-value {
  overflow: hidden;
  width: 100%;
  color: var(--color-text-primary);
  font-size: 11px;
  font-weight: 400;
  line-height: 1;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.cup-static-order-row .cup-order-profit-inline {
  padding-right: 0;
}

.cup-order-profit-inline {
  display: flex;
  min-width: 0;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  padding-right: 16px;
  font-size: 10px;
}

.cup-order-profit-inline small {
  overflow: hidden;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.cup-row-action-text {
  font-size: 8px;
  font-weight: 800;
  text-transform: uppercase;
  transition: color 160ms ease;
}

.cup-plan-button {
  padding: 2px 5px;
  border: 1px solid color-mix(in srgb, var(--color-brand-blue) 45%, transparent);
  border-radius: 4px;
  color: var(--color-brand-blue);
  font-size: 8px;
  font-weight: 900;
  text-transform: uppercase;
}

:deep(.cup-order-item .ui-order-action) {
  width: 92px;
  gap: 5px;
  justify-content: flex-start;
}

:deep(.cup-order-item .ui-order-cell) {
  width: 80px;
}

:deep(.cup-order-item .ui-order-profit) {
  padding-right: 6px;
}

.cup-order-action-label {
  flex: 0 0 auto;
}

.cup-order-action-meta {
  display: block;
  max-width: 42px;
  margin-left: auto;
  overflow: hidden;
  font-family: var(--font-sans);
  font-size: 7px;
  font-weight: 900;
  line-height: 0.95;
  text-align: right;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: normal;
}

.cup-row-real .cup-order-action {
  background: var(--color-brand-red);
}

.cup-row-virtual .cup-order-action {
  background: color-mix(in srgb, var(--color-brand-red) 82%, var(--color-brand-blue));
}

.cup-virtual-plan-row {
  border-color: color-mix(in srgb, var(--color-brand-blue) 50%, var(--color-brand-red)) !important;
  background: color-mix(in srgb, var(--color-brand-blue) 10%, var(--color-bg-surface));
}

.cup-virtual-plan-row:not(.cup-virtual-plan-first) {
  margin-top: -2px;
}

.cup-virtual-plan-row::before {
  position: absolute;
  top: -1px;
  bottom: -1px;
  left: 0;
  z-index: 3;
  width: 4px;
  background: color-mix(in srgb, var(--color-brand-blue) 68%, var(--color-brand-red));
  content: '';
}

.cup-virtual-plan-first {
  border-top-left-radius: 0;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  border-bottom-left-radius: 0;
}

.cup-virtual-plan-middle {
  border-radius: 0;
}

.cup-virtual-plan-last {
  border-top-left-radius: 0;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  border-bottom-left-radius: 0;
}

.cup-row-missing .cup-order-action {
  background: color-mix(in srgb, #fbbf24 70%, var(--color-brand-red));
}

.cup-row-capped .cup-order-action {
  background: color-mix(in srgb, var(--color-brand-red) 70%, #fbbf24);
}

.cup-row-orphan .cup-order-action {
  background: #9f1239;
}

.cup-row-filled .cup-order-action {
  background: color-mix(in srgb, var(--color-brand-green) 72%, var(--color-bg-surface));
}

.cup-row-missing,
.cup-row-capped,
.cup-row-orphan {
  border-color: color-mix(in srgb, var(--color-brand-red) 55%, transparent);
}

.cup-empty {
  padding: 10px;
  border: 1px dashed var(--color-border-subtle);
  border-radius: 6px;
  color: var(--color-text-dim);
  font-size: 10px;
  font-weight: 700;
  text-align: center;
  text-transform: uppercase;
}

.cup-action-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--color-text-dim);
  font-size: 12px;
}

.cup-action-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 800;
}

.cup-action-preview-head span {
  font-weight: 900;
}

.cup-action-preview p {
  margin: 0;
  line-height: 1.35;
}

.cup-action-preview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.cup-action-preview-grid div {
  min-width: 0;
  padding: 7px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  background: var(--color-bg-base);
}

.cup-action-preview-grid span,
.cup-action-preview-grid small {
  display: block;
  overflow: hidden;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 800;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.cup-action-preview-grid strong {
  display: block;
  overflow: hidden;
  margin-top: 3px;
  color: var(--color-text-primary);
  font-size: 13px;
  line-height: 1.15;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cup-action-preview-scope {
  display: flex;
  gap: 6px;
}

.cup-action-preview-scope span {
  padding: 4px 6px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
}

.cup-action-preview-foot {
  color: var(--color-text-dim);
  font-size: 11px;
}
</style>
