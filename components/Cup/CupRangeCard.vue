<template>
  <section :id="`cup-${range.id}`" class="cup-range-card">
    <header class="cup-range-header">
      <div class="min-w-0">
        <div class="cup-range-title">
          <span>{{ range.label }}</span>
          <span class="cup-status" :class="statusClass">{{ range.status }}</span>
        </div>
        <div class="cup-range-subtitle">
          {{ dateRange }} · {{ range.realOrderCount }} real / {{ range.virtualOrderCount }} virtual / {{ range.filledSellCount }} filled
        </div>
      </div>
      <div class="cup-range-side">
        <div class="cup-range-pnl" :class="toneClass(range.totalPnl)">
          {{ signedCurrency(range.totalPnl) }}
        </div>
        <div v-if="uniqueRangeOrders.length > 0" class="cup-range-actions">
          <button
            type="button"
            title="Переставить реальные sell orders и создать реальные orders из virtual по текущей цене."
            :disabled="!canExecuteRangeNow"
            @click="executeRangeNow">
            Now
          </button>
          <button
            type="button"
            title="Отменить реальные и virtual sell orders этого стакана."
            :disabled="Boolean(busyRangeAction)"
            @click="cancelRangeOrders">
            Cancel
          </button>
        </div>
      </div>
    </header>

    <div class="cup-range-metrics">
      <div title="Сколько USDT куплено в этом стакане и какая часть капитала уже возвращена продажами.">
        <span>Buy / Returned</span>
        <strong>{{ currency(range.buyCost) }} / {{ range.returnedCapitalPct.toFixed(0) }}%</strong>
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

    <div v-if="range.rows.length > 0" class="cup-rows custom-scrollbar">
      <template v-for="row in range.rows" :key="row.id">
        <OrderItem
          v-if="isOrderRow(row)"
          :order="row.order"
          class="cup-order-item"
          :class="rowClass(row.kind)"
          :price-step="instrumentRules?.tickSize"
          :qty-step="instrumentRules?.qtyStep"
          :min-qty="instrumentRules?.minOrderQty"
          :display-price="price(row.order.price)"
          :display-qty="qty(row.order.qty)"
          :validation-message="getOrderValidationMessage(row)"
          :disable-fast-action="isFastActionDisabled(row)"
          @select-order="selectOrder"
          @update-price="(_order, event) => updateRowPrice(row, event)"
          @update-qty="(_order, event) => updateRowQty(row, event)"
          @cancel-order="() => cancelRowOrder(row)"
          @fast-action="() => executeRowFastAction(row)">
          <template #type>
            <span>{{ row.label }}</span>
            <span v-if="rowActionMeta(row)" class="font-sans text-[8px]">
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

        <div v-else class="cup-order-row" :class="rowClass(row.kind)">
          <div class="cup-order-action">
            <span>{{ row.label }}</span>
          </div>
          <div class="cup-order-cell">{{ price(row.price) }}</div>
          <div class="cup-order-cell">{{ qty(row.qty) }}</div>
          <div class="cup-order-profit">
            <span :class="toneClass(row.pnl)">{{ signedCurrency(row.pnl) }}</span>
            <button
              v-if="row.kind === 'missing'"
              class="cup-plan-button"
              type="button"
              title="Создать virtual sell plan для непокрытого остатка этого buy-lot"
              @click="createMissingPlan(row)">
              Plan
            </button>
            <small v-else>{{ row.status }}</small>
          </div>
        </div>
      </template>
    </div>

    <div v-else class="cup-empty">
      No remaining orders for this range
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import { useTradingProvider } from '~/services/api'
import { useOrdersStore } from '~/stores/orders'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import type { InstrumentRules, OrderData } from '~/types'
import type { CupOrderRow, CupOrderRowKind, CupRangeBucket } from '~/utils/cupRangeModel'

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
const busyRangeAction = ref<'execute' | 'cancel' | ''>('')

const formatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
})

const getStepDecimals = (step?: string, fallback = 2) => {
  const normalized = step?.trim()
  if (!normalized) return fallback

  if (normalized.toLowerCase().includes('e-')) {
    const exponent = Number(normalized.toLowerCase().split('e-')[1])
    return Number.isFinite(exponent) ? exponent : fallback
  }

  const [, decimalPart = ''] = normalized.split('.')
  return decimalPart.replace(/0+$/, '').length
}

const trimFixed = (value: number, decimals: number) => {
  if (!Number.isFinite(value)) return '0'

  return value
    .toFixed(decimals)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
}

const priceDecimals = (value: number) => {
  const tickDecimals = getStepDecimals(props.instrumentRules?.tickSize, value >= 1 ? 2 : 4)

  if (value >= 100) return 2
  if (value >= 1) return Math.min(4, Math.max(2, tickDecimals))
  return Math.min(8, Math.max(4, tickDecimals))
}

const qtyDecimals = (value: number) => {
  const stepDecimals = getStepDecimals(props.instrumentRules?.qtyStep, value >= 1 ? 4 : 6)

  if (value >= 100) return Math.min(2, stepDecimals)
  if (value >= 1) return Math.min(4, Math.max(0, stepDecimals))
  return Math.min(6, Math.max(2, stepDecimals))
}

const dateRange = computed(() => {
  const from = new Date(props.range.fromTimestamp)
  const to = new Date(props.range.toTimestamp)
  const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' })
  if (props.range.fromTimestamp === props.range.toTimestamp) return format.format(from)
  return `${format.format(from)} - ${format.format(to)}`
})

const statusClass = computed(() => {
  if (props.range.status === 'READY' || props.range.status === 'PAID') return 'cup-status-green'
  if (props.range.status === 'MISSING' || props.range.status === 'ORPHAN') return 'cup-status-red'
  if (props.range.status === 'CLOSED') return 'cup-status-muted'
  return 'cup-status-blue'
})

const progressClass = computed(() => {
  if (props.range.missingQty > 0) return 'cup-progress-red'
  if (props.range.coveragePct >= 99) return 'cup-progress-green'
  return 'cup-progress-blue'
})

const currency = (value: number) => `${formatter.format(value)} USDT`
const price = (value: number) => value > 0 ? trimFixed(value, priceDecimals(value)) : '0'
const qty = (value: number) => value > 0 ? trimFixed(value, qtyDecimals(value)) : '0'
const signedCurrency = (value: number) => `${value >= 0 ? '+' : ''}${formatter.format(value)}`
const toneClass = (value: number) => value >= 0 ? 'text-brand-green' : 'text-brand-red'

const isOrderRow = (row: CupOrderRow): row is CupOrderRow & { order: OrderData } => Boolean(row.order)

const uniqueRangeOrders = computed(() => {
  const ordersById = new Map<string, OrderData>()

  for (const row of props.range.rows) {
    if (!isOrderRow(row)) continue
    ordersById.set(row.order.id, row.order)
  }

  return [...ordersById.values()]
})

const uniqueRealRangeOrders = computed(() => uniqueRangeOrders.value.filter(order => !order.virtual))
const uniqueVirtualRangeOrders = computed(() => uniqueRangeOrders.value.filter(order => order.virtual))
const canExecuteRangeNow = computed(() => {
  return props.currentPrice > 0 && uniqueRangeOrders.value.length > 0 && !busyRangeAction.value
})

const rowClass = (kind: CupOrderRowKind) => {
  if (kind === 'real') return 'cup-row-real'
  if (kind === 'virtual') return 'cup-row-virtual'
  if (kind === 'missing') return 'cup-row-missing'
  if (kind === 'orphan') return 'cup-row-orphan'
  return 'cup-row-filled'
}

const rowActionMeta = (row: CupOrderRow) => {
  const order = row.order
  if (!order) return ''

  if (order.virtual?.strategy === 'fixed-tp-sell') return `+${order.virtual.profitPct}%`
  if (order.virtual?.signal === 'sell-signal') return 'SELL'
  if (order.virtual?.signal === 'tracking') return `-${order.virtual.trailPct}%`
  if (order.virtual?.signal === 'waiting') return `+${order.virtual.profitPct}%`

  if (row.kind === 'real' && Math.abs(order.qty - row.qty) > 1e-10) {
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
    virtualOrdersStore.patchOrder(props.activePair, row.order.id, { virtual: undefined, status: 'Manual' })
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

  if (order.virtual?.strategy === 'trailing-sell' && order.virtual.signal !== 'sell-signal') {
    return order.virtual.signal === 'waiting'
      ? `Активация на ${price(order.virtual.activationPrice)}`
      : `Трейлинг-стоп ${price(order.virtual.triggerPrice)}`
  }

  if (!rules || !order.qty || !order.price) return ''

  if (rules.minOrderQty > 0 && order.qty < rules.minOrderQty) {
    return `Минимальное количество ${rules.minOrderQty}`
  }

  if (rules.maxOrderQty > 0 && order.qty > rules.maxOrderQty) {
    return `Максимальное количество ${rules.maxOrderQty}`
  }

  const amount = order.qty * order.price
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
  if (!row.order.price || !row.order.qty) return true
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
    virtualOrdersStore.removeOrder(props.activePair, row.order.id)
    return
  }

  if (!confirm('Cancel order?')) return

  busyOrderId.value = row.order.id
  const success = await provider.cancelOrder(props.activePair, row.order.id)
  busyOrderId.value = ''

  if (success) emit('refresh')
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
      row.order.qty,
      getExecutablePrice(row.order),
      row.order.takeProfit,
      row.order.stopLoss
    )
    if (success) {
      virtualOrdersStore.removeOrder(props.activePair, row.order.id)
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
  if (!row.sourceOrderId || !row.entryPrice || row.qty <= 0) return

  virtualOrdersStore.createTrailingSellFromBuy(props.activePair, {
    sourceOrderId: row.sourceOrderId,
    entryPrice: row.entryPrice,
    qty: row.qty,
    currentPrice: props.currentPrice,
  })
}

const executeRangeNow = async () => {
  if (!canExecuteRangeNow.value) return

  const totalCount = uniqueRangeOrders.value.length
  const message = [
    `Переставить/создать ${totalCount} sell orders стакана ${props.range.label} по текущей цене ${price(props.currentPrice)}?`,
    `Real: ${uniqueRealRangeOrders.value.length}, virtual: ${uniqueVirtualRangeOrders.value.length}.`,
    'Это действие отправит запросы к бирже.'
  ].join('\n')

  if (!confirm(message)) return

  busyRangeAction.value = 'execute'

  try {
    for (const order of uniqueRangeOrders.value) {
      if (order.virtual) {
        const success = await provider.createOrder(
          props.activePair,
          order.type,
          order.qty,
          props.currentPrice,
          order.takeProfit,
          order.stopLoss
        )
        if (success) virtualOrdersStore.removeOrder(props.activePair, order.id)
        continue
      }

      const success = await provider.editOrder(props.activePair, order.id, props.currentPrice, order.qty, order.type)
      if (success) order.price = props.currentPrice
    }
  } finally {
    busyRangeAction.value = ''
  }
}

const cancelRangeOrders = async () => {
  if (uniqueRangeOrders.value.length === 0 || busyRangeAction.value) return

  const totalCount = uniqueRangeOrders.value.length
  const message = [
    `Отменить ${totalCount} sell orders стакана ${props.range.label}?`,
    `Real: ${uniqueRealRangeOrders.value.length}, virtual: ${uniqueVirtualRangeOrders.value.length}.`
  ].join('\n')

  if (!confirm(message)) return

  busyRangeAction.value = 'cancel'

  try {
    for (const order of uniqueRangeOrders.value) {
      if (order.virtual) {
        virtualOrdersStore.removeOrder(props.activePair, order.id)
        continue
      }

      const success = await provider.cancelOrder(props.activePair, order.id)
      if (success) ordersStore.removeOrder(order.id)
    }
  } finally {
    busyRangeAction.value = ''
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
  gap: 6px;
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 800;
  line-height: 1;
}

.cup-range-subtitle {
  margin-top: 4px;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  text-transform: uppercase;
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
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
}

.cup-range-metrics div {
  min-width: 0;
  padding: 4px 5px;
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

.cup-order-row {
  display: grid;
  min-height: var(--ui-order-row-height);
  grid-template-columns: 92px 80px 80px minmax(0, 1fr);
  overflow: hidden;
  border: 1px solid var(--color-border-subtle);
  border-radius: 4px;
  background: var(--color-bg-base);
}

.cup-order-action,
.cup-order-cell,
.cup-order-profit {
  display: flex;
  min-width: 0;
  align-items: center;
  padding: 0 8px;
  border-left: 1px solid var(--color-border-subtle);
  font-size: 12px;
  font-weight: 700;
}

.cup-order-action {
  justify-content: center;
  border-left: 0;
  color: white;
  font-size: 11px;
  text-transform: uppercase;
}

.cup-order-cell {
  justify-content: center;
  color: var(--color-text-primary);
  font-variant-numeric: tabular-nums;
}

.cup-order-profit {
  justify-content: space-between;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.cup-order-profit small {
  overflow: hidden;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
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
}

:deep(.cup-order-item .ui-order-cell) {
  width: 80px;
}

:deep(.cup-order-item .ui-order-profit) {
  padding-right: 6px;
}

.cup-row-real .cup-order-action {
  background: var(--color-brand-red);
}

.cup-row-virtual .cup-order-action {
  background: color-mix(in srgb, var(--color-brand-red) 82%, var(--color-brand-blue));
}

.cup-row-missing .cup-order-action {
  background: color-mix(in srgb, #fbbf24 70%, var(--color-brand-red));
}

.cup-row-orphan .cup-order-action {
  background: #9f1239;
}

.cup-row-filled .cup-order-action {
  background: color-mix(in srgb, var(--color-brand-green) 72%, var(--color-bg-surface));
}

.cup-row-missing,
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
</style>
