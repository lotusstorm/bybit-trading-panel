<template>
  <UICard :padding="false" class="trade-decision-strip" :title="''">
    <div class="decision-main">
      <div class="decision-dot" :class="decision.dotClass" />
      <div class="min-w-0">
        <div class="decision-title" :class="decision.textClass">{{ decision.label }}</div>
        <div class="decision-reason">{{ decision.reason }}</div>
      </div>
    </div>

    <div class="decision-metrics">
      <div class="decision-metric" :title="`Текущая цена ${formatPrice(currentPrice)}, BE ${formatPrice(effectiveBePrice)}`">
        <span>BE</span>
        <strong :class="beGapClass">{{ signedPct(beGapPct) }}</strong>
      </div>
      <div class="decision-metric" title="Состояние виртуального плана продаж">
        <span>VSELL</span>
        <strong :class="virtualSellClass">{{ virtualSellLabel }}</strong>
      </div>
      <div class="decision-metric" title="Активные реальные ордера покупки/продажи">
        <span>ORD</span>
        <strong>{{ activeBuyOrders.length }}/{{ activeSellOrders.length }}</strong>
      </div>
      <div class="decision-metric" title="Открытая спотовая позиция по текущей цене">
        <span>POS</span>
        <strong>{{ formatCurrency(openExposure) }}</strong>
      </div>
    </div>
  </UICard>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { OrderData } from '~/types'
import { OrderSide } from '~/utils/constants'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'

const props = defineProps<{
  activePair: string
  currentPrice: number
  bePrice: number
  avgBuyPrice: number
  netCoins: number
  orders: OrderData[]
}>()

const virtualOrdersStore = useVirtualOrdersStore()

const pairVirtualOrders = computed(() => virtualOrdersStore.getOrdersForPair(props.activePair))

const virtualSellOrders = computed(() => pairVirtualOrders.value.filter(order => order.type === OrderSide.SELL && order.virtual))
const sellSignals = computed(() => virtualSellOrders.value.filter(order => order.virtual?.signal === 'sell-signal'))
const trackingSells = computed(() => virtualSellOrders.value.filter(order => order.virtual?.signal === 'tracking'))
const readySells = computed(() => virtualSellOrders.value.filter(order => order.virtual?.signal === 'ready'))
const waitingSells = computed(() => virtualSellOrders.value.filter(order => order.virtual?.signal === 'waiting'))

const activeBuyOrders = computed(() => props.orders.filter(order => order.type === OrderSide.BUY))
const activeSellOrders = computed(() => props.orders.filter(order => order.type === OrderSide.SELL))

const effectiveBePrice = computed(() => {
  if (props.bePrice > 0) return props.bePrice
  if (props.avgBuyPrice > 0) return props.avgBuyPrice
  return 0
})

const beGapPct = computed(() => {
  if (!effectiveBePrice.value || !props.currentPrice) return 0
  return ((props.currentPrice - effectiveBePrice.value) / effectiveBePrice.value) * 100
})

const openExposure = computed(() => Math.max(0, props.netCoins * props.currentPrice))

const beGapClass = computed(() => {
  if (beGapPct.value > 0) return 'text-brand-green'
  if (beGapPct.value < -2) return 'text-brand-red'
  return 'text-text-primary'
})

const virtualSellLabel = computed(() => {
  if (sellSignals.value.length > 0) return `${sellSignals.value.length} SIG`
  if (trackingSells.value.length > 0) return `${trackingSells.value.length} TRK`
  if (readySells.value.length > 0) return `${readySells.value.length} TP`
  if (waitingSells.value.length > 0) return `${waitingSells.value.length} ARM`
  return 'NONE'
})

const virtualSellClass = computed(() => {
  if (sellSignals.value.length > 0) return 'text-brand-red'
  if (trackingSells.value.length > 0 || readySells.value.length > 0) return 'text-brand-green'
  if (waitingSells.value.length > 0) return 'text-text-primary'
  return 'text-text-muted'
})

const decision = computed(() => {
  if (sellSignals.value.length > 0) {
    return {
      label: 'SELL SIGNAL',
      reason: `${sellSignals.value.length} virtual order hit trailing stop`,
      dotClass: 'bg-brand-red',
      textClass: 'text-brand-red',
    }
  }

  if (trackingSells.value.length > 0) {
    return {
      label: 'LET IT RUN',
      reason: `${trackingSells.value.length} trailing sell is tracking high`,
      dotClass: 'bg-brand-green',
      textClass: 'text-brand-green',
    }
  }

  if (readySells.value.length > 0) {
    return {
      label: 'TP READY',
      reason: `${readySells.value.length} fixed take-profit can be placed`,
      dotClass: 'bg-brand-green',
      textClass: 'text-brand-green',
    }
  }

  if (props.netCoins > 0 && beGapPct.value < -3) {
    return {
      label: 'HOLD BELOW BE',
      reason: `price is ${signedPct(beGapPct.value)} vs BE; sell only with a recovery plan`,
      dotClass: 'bg-brand-red',
      textClass: 'text-brand-red',
    }
  }

  if (waitingSells.value.length > 0) {
    return {
      label: 'WAIT ARM',
      reason: `${waitingSells.value.length} virtual sell waits for profit trigger`,
      dotClass: 'bg-text-muted',
      textClass: 'text-text-primary',
    }
  }

  if (activeBuyOrders.value.length > 0) {
    return {
      label: 'WAIT FILLS',
      reason: `${activeBuyOrders.value.length} buy orders are active`,
      dotClass: 'bg-brand-blue',
      textClass: 'text-brand-blue',
    }
  }

  return {
    label: props.netCoins > 0 ? 'HOLD RANGE' : 'BUILD GRID',
    reason: props.netCoins > 0 ? 'no sell signal; keep monitoring BE and trail' : 'no open spot position detected',
    dotClass: 'bg-text-muted',
    textClass: 'text-text-primary',
  }
})

const formatPrice = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '--'
  if (value >= 1000) return value.toFixed(1)
  if (value >= 10) return value.toFixed(2)
  return value.toFixed(4)
}

const formatCurrency = (value: number) => {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 10000) return `${Math.round(value / 1000)}k`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return value.toFixed(0)
}

const signedPct = (value: number) => {
  if (!Number.isFinite(value)) return '0.0%'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`
}
</script>

<style scoped>
.trade-decision-strip {
  display: flex;
  min-height: 38px;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-gap);
  padding: 5px 8px;
}

.decision-main {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.decision-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 9999px;
}

.decision-title {
  font-size: 10px;
  font-weight: 800;
  line-height: 1.1;
}

.decision-reason {
  max-width: 160px;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.decision-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(34px, auto));
  gap: 1px;
}

.decision-metric {
  min-width: 0;
  padding-left: 6px;
  border-left: 1px solid var(--color-border-subtle);
}

.decision-metric span {
  display: block;
  color: var(--color-text-muted);
  font-size: 7px;
  font-weight: 800;
  line-height: 1;
}

.decision-metric strong {
  display: block;
  margin-top: 2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  line-height: 1;
}
</style>
