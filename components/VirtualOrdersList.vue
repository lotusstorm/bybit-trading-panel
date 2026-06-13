<template>
    <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden p-1">
        <div class="flex items-center justify-between px-1 mb-1">
            <div class="flex items-center gap-1.5">
                <span class="text-[10px] uppercase font-bold" :class="headerClass">{{ headerTitle }}</span>
                <UIButton
v-if="showAiButton" :loading="isAnalyzing" :variant="UI_VARIANT.SUCCESS" :size="UI_SIZE.XS"
                    @click="askAI">
                    Ask AI 🤖
                </UIButton>
            </div>
            <div v-if="props.sideFilter === OrderSide.SELL" class="flex min-w-0 items-center gap-1">
                <span
                    class="sell-plan-status"
                    :class="sellPlanStatusClass"
                    :title="sellPlanStatusTitle">
                    {{ sellPlanStatusLabel }}
                </span>
                <button
                    class="sell-plan-sync"
                    :disabled="!canSyncSellPlan"
                    :title="sellPlanSyncTitle"
                    type="button"
                    @click="syncSellPlan">
                    Sync
                </button>
                <button
                    v-if="canCleanOrphaned"
                    class="sell-plan-sync sell-plan-clean"
                    :title="sellPlanCleanTitle"
                    type="button"
                    @click="openCleanConfirm">
                    Clean
                </button>
                <button
                    v-if="canUndoOrphanCleanup"
                    class="sell-plan-sync sell-plan-undo"
                    :title="sellPlanUndoTitle"
                    type="button"
                    @click="restoreOrphanedSellPlan">
                    Undo
                </button>
            </div>
            <span v-else class="text-[9px] text-text-dim italic">{{ headerHint }}</span>
        </div>

        <div
            v-if="showCleanConfirm && canCleanOrphaned"
            class="sell-plan-confirm"
            role="alert">
            <span class="min-w-0 flex-1 truncate">
                Clean {{ orphanedLegCount }} orphan leg{{ orphanedLegCount === 1 ? '' : 's' }}?
            </span>
            <button class="sell-plan-confirm-action" type="button" @click="showCleanConfirm = false">
                Cancel
            </button>
            <button class="sell-plan-confirm-action sell-plan-confirm-clean" type="button" @click="cleanOrphanedSellPlan">
                Clean
            </button>
        </div>

        <div
v-if="aiReason"
            class="text-[10px] text-text-dim bg-bg-surface p-1.5 rounded-[8px] mb-1 border border-border-subtle">
            {{ aiReason }}
        </div>

        <div v-if="props.sideFilter === OrderSide.SELL" class="grid grid-cols-3 gap-1 px-1">
            <label class="sell-plan-control" title="Цель прибыли для фиксированной части тейк-профита (TP) и активации трейлинга.">
                <span>TP</span>
                <input
                  v-model.number="sellProfitPct"
                  type="number"
                  :min="BACKTEST_SETTINGS_LIMITS.minPct"
                  :max="BACKTEST_SETTINGS_LIMITS.maxPct"
                  :step="BACKTEST_SETTINGS_INPUT_STEP.pct">
            </label>
            <label class="sell-plan-control" title="Дистанция трейлинга после активации TP.">
                <span>Trail</span>
                <input
                  v-model.number="sellTrailPct"
                  type="number"
                  :min="BACKTEST_SETTINGS_LIMITS.minPct"
                  :max="BACKTEST_SETTINGS_LIMITS.maxPct"
                  :step="BACKTEST_SETTINGS_INPUT_STEP.pct">
            </label>
            <label class="sell-plan-control" title="Процент каждой исполненной покупки, который продается фиксированным TP; остаток идет по трейлингу.">
                <span>Split</span>
                <input
                  v-model.number="sellSplitPct"
                  type="number"
                  :min="BACKTEST_SETTINGS_LIMITS.minSplitPct"
                  :max="BACKTEST_SETTINGS_LIMITS.maxSplitPct"
                  :step="BACKTEST_SETTINGS_INPUT_STEP.splitPct">
            </label>
        </div>

        <!-- Order Rows -->
        <ul class="flex min-h-0 flex-1 flex-col gap-[1px] overflow-y-auto custom-scrollbar pr-1 pb-1">
            <OrderItem
v-for="order in virtualOrders" :key="order.id" :order="order"
                :price-step="instrumentRules?.tickSize" :qty-step="instrumentRules?.qtyStep"
                :min-qty="instrumentRules?.minOrderQty" :validation-message="getOrderValidationMessage(order)"
                :disable-fast-action="isFastActionDisabled(order)"
                @cancel-order="cancelOrder" @update-price="updatePrice" @update-qty="updateQty"
                @fast-action="createRealOrder">
                <template #type="{ value }">
                    <span>{{ getActionLabel(order, value) }}</span>
                    <span v-if="getActionMeta(order)" class="font-sans text-[9px]">
                        {{ getActionMeta(order) }}
                    </span>
                </template>
                <template #profit>
                    <div class="flex flex-col min-w-0">
                        <div
class="text-[10px] font-medium font-sans truncate mr-1"
                            :class="getProfit(order).startsWith('+') ? 'text-brand-green' : 'text-brand-red'">
                            {{ getProfit(order) }}
                        </div>
                        <div
v-if="order.virtual"
                            class="text-[8px] uppercase font-bold truncate"
                            :class="getVirtualStatusClass(order)">
                            {{ getVirtualStatus(order) }}
                        </div>
                    </div>
                </template>
            </OrderItem>
        </ul>
        <!-- Empty State / Placeholder if no suggestions -->
        <div
            v-if="virtualOrders.length === 0"
            class="rounded border border-dashed border-border-subtle bg-bg-base/40 px-2 py-1.5 text-[10px] text-text-dim">
            <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase tracking-[0.04em]" :class="emptyToneClass">{{ emptyText }}</span>
                <span v-if="sellPlanDiagnostics" class="font-mono text-[9px]">
                    {{ sellPlanDiagnostics.openLotCount }}/{{ sellPlanDiagnostics.plannedLegCount }}
                </span>
            </div>
            <div v-if="emptyDetails.length > 0" class="mt-1 space-y-0.5">
                <div v-for="detail in emptyDetails" :key="detail" class="truncate">
                    {{ detail }}
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useTradingProvider } from '~/services/api'
import { BACKTEST_SETTINGS_INPUT_STEP, BACKTEST_SETTINGS_LIMITS, MARKET_CANDLE_INTERVAL } from '~/utils/analysisConfig'
import { OrderSide } from '~/utils/constants'
import {
    clampPercent,
    getSellStrategySettings,
    VIRTUAL_SELL_PLAN_STORAGE_KEY,
    VIRTUAL_SELL_PLAN_DEFAULTS
} from '~/utils/virtualSellPlans'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import type { InstrumentRules, OrderData } from '~/types';
import { UI_SIZE, UI_VARIANT } from '~/types/ui'

const AI_DEFAULT_BTC_QTY = 0.001
const AI_DEFAULT_ALT_QTY = 1

const props = defineProps<{
    activePair: string
    avgBuyPrice: number,
    avgSellPrice: number,
    instrumentRules?: InstrumentRules,
    sideFilter?: OrderSide,
    currentPrice?: number,
}>()

const provider = useTradingProvider()
const isCreating = ref(false)
const isAnalyzing = ref(false)
const showCleanConfirm = ref(false)
const aiReason = ref('')
const virtualOrdersStore = useVirtualOrdersStore()
const sellStrategySettings = useLocalStorage<Record<string, { profitPct: number; trailPct: number; splitFixedSellPct?: number }>>(
    VIRTUAL_SELL_PLAN_STORAGE_KEY,
    {}
)

const virtualOrders = computed(() => {
    return virtualOrdersStore.getOrdersForPair(props.activePair).filter((order) => {
        return !props.sideFilter || order.type === props.sideFilter
    })
})

const headerTitle = computed(() => {
    if (props.sideFilter === OrderSide.SELL) return 'Virtual Sell Plan'
    if (props.sideFilter === OrderSide.BUY) return 'Virtual Buy Ideas'
    return 'Virtual Suggestions'
})

const headerHint = computed(() => {
    if (props.sideFilter === OrderSide.SELL) return 'TP split + trail signals'
    return 'Click to edit & create'
})

const emptyText = computed(() => {
    if (props.sideFilter === OrderSide.SELL) return sellPlanDiagnostics.value?.headline ?? 'No virtual sell plan yet'
    return 'Waiting for AI signals...'
})

const sellPlanDiagnostics = computed(() => {
    if (props.sideFilter !== OrderSide.SELL) return undefined
    return virtualOrdersStore.getSellPlanDiagnostics(props.activePair)
})

const sellPlanSyncState = computed(() => {
    if (props.sideFilter !== OrderSide.SELL) return undefined
    return virtualOrdersStore.getSellPlanSyncState(props.activePair)
})

const lastOrphanCleanup = computed(() => {
    if (props.sideFilter !== OrderSide.SELL) return undefined
    return virtualOrdersStore.getLastOrphanCleanup(props.activePair)
})

const canSyncSellPlan = computed(() => {
    return props.sideFilter === OrderSide.SELL && virtualOrdersStore.hasSellPlanTradeHistory(props.activePair)
})

const canCleanOrphaned = computed(() => {
    return props.sideFilter === OrderSide.SELL && orphanedLegCount.value > 0
})

const canUndoOrphanCleanup = computed(() => {
    return props.sideFilter === OrderSide.SELL && (lastOrphanCleanup.value?.orders.length ?? 0) > 0
})

const orphanedLegCount = computed(() => {
    return sellPlanDiagnostics.value?.orphanedLegCount ?? 0
})

const formatSyncTime = (timestamp: number) => {
    if (!timestamp) return ''
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const sellPlanStatusLabel = computed(() => {
    const diagnostics = sellPlanDiagnostics.value
    const syncState = sellPlanSyncState.value

    if (diagnostics?.status === 'orphaned') return `Orphan ${diagnostics.orphanedLegCount}`
    if (diagnostics?.status === 'ready') return `Missing ${diagnostics.missingLegCount}`
    if (diagnostics?.status === 'blocked') return 'No history'
    if (syncState) return `Synced ${formatSyncTime(syncState.syncedAt)}`
    return 'No sync'
})

const sellPlanStatusClass = computed(() => {
    const diagnostics = sellPlanDiagnostics.value
    if (diagnostics?.status === 'orphaned') return 'text-amber-300 border-amber-300/30 bg-amber-300/10'
    if (diagnostics?.status === 'ready') return 'text-brand-red border-brand-red/30 bg-brand-red/10'
    if (diagnostics?.status === 'synced') return 'text-brand-green border-brand-green/30 bg-brand-green/10'
    return 'text-text-muted border-border-subtle bg-bg-base'
})

const sellPlanStatusTitle = computed(() => {
    const diagnostics = sellPlanDiagnostics.value
    const syncState = sellPlanSyncState.value

    if (!diagnostics) return 'План продаж еще не синхронизировался в этой сессии.'

    const syncInfo = syncState
        ? `Последняя синхронизация ${formatSyncTime(syncState.syncedAt)}: сделок ${syncState.tradeCount}, создано ${syncState.createdCount}, пересобрано ${syncState.rebuiltCount}.`
        : 'Метаданных синхронизации пока нет.'

    return [diagnostics.headline, ...diagnostics.details, syncInfo].join('\n')
})

const sellPlanSyncTitle = computed(() => {
    if (canSyncSellPlan.value) return 'Пересобрать виртуальный план продаж из последней загруженной истории сделок.'
    return 'Сначала загрузи историю сделок; приложение кеширует ее после обновления.'
})

const sellPlanCleanTitle = computed(() => {
    const count = sellPlanDiagnostics.value?.orphanedLegCount ?? 0
    return `Удалить ${count} локальных частей виртуального плана продаж, которые не подтверждены открытыми лотами покупки в последней загруженной истории. Последнюю очистку можно откатить.`
})

const sellPlanUndoTitle = computed(() => {
    const cleanup = lastOrphanCleanup.value
    if (!cleanup) return 'Вернуть части виртуального плана продаж из последней очистки.'

    return `Вернуть ${cleanup.orders.length} частей виртуального плана продаж, очищенных в ${formatSyncTime(cleanup.cleanedAt)}.`
})

const emptyDetails = computed(() => {
    if (props.sideFilter !== OrderSide.SELL) return []
    return sellPlanDiagnostics.value?.details.slice(0, 2) ?? ['Waiting for executed buy history to sync.']
})

const emptyToneClass = computed(() => {
    if (sellPlanDiagnostics.value?.status === 'ready') return 'text-brand-red'
    if (sellPlanDiagnostics.value?.status === 'synced') return 'text-brand-green'
    return 'text-text-muted'
})

const headerClass = computed(() => props.sideFilter === OrderSide.SELL ? 'text-brand-red' : 'text-brand-green')
const showAiButton = computed(() => props.sideFilter !== OrderSide.SELL)

const activeSellSettings = computed(() => {
    return getSellStrategySettings(props.activePair, sellStrategySettings.value)
})

const updateSellSettings = (patch: Partial<{ profitPct: number; trailPct: number; splitFixedSellPct: number }>) => {
    sellStrategySettings.value = {
        ...sellStrategySettings.value,
        [props.activePair]: getSellStrategySettings(props.activePair, sellStrategySettings.value, patch)
    }
}

const sellProfitPct = computed({
    get: () => clampPercent(
        activeSellSettings.value.profitPct,
        BACKTEST_SETTINGS_LIMITS.minPct,
        BACKTEST_SETTINGS_LIMITS.maxPct,
        VIRTUAL_SELL_PLAN_DEFAULTS.profitPct
    ),
    set: (value) => updateSellSettings({ profitPct: value })
})

const sellTrailPct = computed({
    get: () => clampPercent(
        activeSellSettings.value.trailPct,
        BACKTEST_SETTINGS_LIMITS.minPct,
        BACKTEST_SETTINGS_LIMITS.maxPct,
        VIRTUAL_SELL_PLAN_DEFAULTS.trailPct
    ),
    set: (value) => updateSellSettings({ trailPct: value })
})

const sellSplitPct = computed({
    get: () => clampPercent(
        activeSellSettings.value.splitFixedSellPct ?? VIRTUAL_SELL_PLAN_DEFAULTS.splitFixedSellPct,
        BACKTEST_SETTINGS_LIMITS.minSplitPct,
        BACKTEST_SETTINGS_LIMITS.maxSplitPct,
        VIRTUAL_SELL_PLAN_DEFAULTS.splitFixedSellPct
    ),
    set: (value) => updateSellSettings({ splitFixedSellPct: value })
})

const syncSellPlan = () => {
    if (!canSyncSellPlan.value) return
    showCleanConfirm.value = false
    virtualOrdersStore.resyncSellPlansFromCache(props.activePair, props.currentPrice)
}

const openCleanConfirm = () => {
    if (!canCleanOrphaned.value) return
    showCleanConfirm.value = true
}

const cleanOrphanedSellPlan = () => {
    if (!canCleanOrphaned.value) return
    virtualOrdersStore.cleanOrphanedSellPlanOrders(props.activePair)
    showCleanConfirm.value = false
}

const restoreOrphanedSellPlan = () => {
    if (!canUndoOrphanCleanup.value) return
    virtualOrdersStore.restoreLastOrphanCleanup(props.activePair)
    showCleanConfirm.value = false
}

const askAI = async () => {
    if (!props.activePair) return
    isAnalyzing.value = true
    aiReason.value = ''
    try {
        const response = await provider.askAI(props.activePair, MARKET_CANDLE_INTERVAL)

        if (response.success && response.signals && Array.isArray(response.signals)) {
            let addedCount = 0;
            for (const sig of response.signals) {
                const orderType = sig.action === 'BUY' ? OrderSide.BUY : (sig.action === 'SELL' ? OrderSide.SELL : null)

                if (orderType && sig.price) {
                    const qtyVal = props.activePair.includes('BTC') ? AI_DEFAULT_BTC_QTY : AI_DEFAULT_ALT_QTY;
                    virtualOrdersStore.addOrder(props.activePair, {
                        id: Math.random().toString(),
                        type: orderType,
                        price: sig.price,
                        qty: qtyVal,
                        takeProfit: sig.takeProfit,
                        stopLoss: sig.stopLoss,
                        estProfit: 0
                    })
                    addedCount++;
                }
            }

            if (addedCount > 0) {
                aiReason.value = `🤖 AI (${addedCount} orders): ${response.reason || ''}`
            } else {
                aiReason.value = `🤖 AI says HOLD. Reason: ${response.reason || 'No clear setup'}`
            }
        }
    } catch (e) {
        console.error('AI Analysis Error:', e)
        aiReason.value = 'AI analysis failed. Check AI_PROVIDER and API key/server settings.'
    } finally {
        isAnalyzing.value = false
    }
}

const cancelOrder = (id: string) => {
    virtualOrdersStore.suppressVirtualOrderQty(props.activePair, id)
}

const updatePrice = (order: OrderData, event: Event) => {
    const newPrice = Number((event.target as HTMLInputElement).value)
    if (order.virtual) {
        virtualOrdersStore.patchOrder(props.activePair, order.id, { virtual: undefined, status: 'Manual' })
    }
    virtualOrdersStore.updateOrderPrice(props.activePair, order.id, newPrice)
}

const updateQty = (order: OrderData, event: Event) => {
    const newQty = Number((event.target as HTMLInputElement).value)
    virtualOrdersStore.updateOrderQty(props.activePair, order.id, newQty)
}

const getOrderValidationMessage = (order: OrderData) => {
    const rules = props.instrumentRules
    if (!rules || !order.qty || !order.price) return ''

    if (order.virtual?.strategy === 'trailing-sell' && order.virtual.signal !== 'sell-signal') {
        return order.virtual.signal === 'waiting'
            ? `Активация на ${order.virtual.activationPrice.toFixed(2)}`
            : `Трейлинг-стоп ${order.virtual.triggerPrice.toFixed(2)}`
    }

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

const getExecutablePrice = (order: OrderData) => {
    if (order.virtual?.signal === 'sell-signal' && props.currentPrice && props.currentPrice > 0) {
        return props.currentPrice
    }

    return order.price
}

const isFastActionDisabled = (order: OrderData) => {
    if (!order.price || !order.qty || isCreating.value) return true
    if (order.virtual?.strategy === 'trailing-sell' && order.virtual.signal !== 'sell-signal') return true
    if (order.virtual?.strategy === 'fixed-tp-sell' && order.virtual.signal !== 'ready') return true
    return Boolean(getOrderValidationMessage(order))
}

const createRealOrder = async (order: OrderData) => {
    if (!order.price || !order.qty) return
    if (getOrderValidationMessage(order)) return

    isCreating.value = true
    try {
        const price = getExecutablePrice(order)
        const success = await provider.createOrder(props.activePair, order.type, order.qty, price, order.takeProfit, order.stopLoss)
        if (success) {
            // Remove from virtual list after successful creation
            virtualOrdersStore.suppressVirtualOrderQty(props.activePair, order.id)
            // If list is empty, add a fresh empty one for manual entry
            if (virtualOrders.value.length === 0) {
                virtualOrdersStore.addOrder(props.activePair, { ...virtualOrdersStore.defaultOrder, id: Math.random().toString() })
            }
        }
    } catch (err) {
        console.error('Failed to create order from virtual:', err)
    } finally {
        isCreating.value = false
    }
}

const getProfit = (order: OrderData) => {
    if (order.price === 0 || order.qty === 0) return '+0.00'
    let profit = 0

    if (order.type === OrderSide.SELL) {
        profit = (order.price - props.avgBuyPrice) * order.qty
    } else {
        profit = (props.avgSellPrice - order.price) * order.qty
    }

    return `${profit >= 0 ? '+' : ''}${profit.toFixed(2)}`
}

const getActionLabel = (order: OrderData, fallback: OrderSide) => {
    if (order.virtual?.strategy === 'fixed-tp-sell') return 'TP'
    if (order.virtual?.signal === 'sell-signal') return 'SIGNAL'
    if (order.virtual?.signal === 'tracking') return 'TRACK'
    if (order.virtual?.signal === 'waiting') return 'ARM'
    return fallback === OrderSide.SELL ? 'CREATE' : 'CREATE'
}

const getActionMeta = (order: OrderData) => {
    if (!order.virtual) return ''
    if (order.virtual.strategy === 'fixed-tp-sell') return `+${order.virtual.profitPct}%`
    if (order.virtual.signal === 'waiting') return `+${order.virtual.profitPct}%`
    if (order.virtual.signal === 'tracking') return `-${order.virtual.trailPct}%`
    return 'SELL'
}

const getVirtualStatus = (order: OrderData) => {
    if (!order.virtual) return ''
    if (order.virtual.strategy === 'fixed-tp-sell') return `limit ${order.virtual.activationPrice.toFixed(2)}`
    if (order.virtual.signal === 'waiting') return `wait ${order.virtual.activationPrice.toFixed(2)}`
    if (order.virtual.signal === 'tracking') return `high ${order.virtual.highWater.toFixed(2)}`
    return 'sell signal'
}

const getVirtualStatusClass = (order: OrderData) => {
    if (order.virtual?.strategy === 'fixed-tp-sell') return 'text-brand-green'
    if (order.virtual?.signal === 'sell-signal') return 'text-brand-red'
    if (order.virtual?.signal === 'tracking') return 'text-brand-green'
    return 'text-text-muted'
}

watch(
    () => [props.activePair, props.currentPrice] as const,
    ([pair, price]) => {
        if (price && price > 0) {
            virtualOrdersStore.syncTrailingSellOrders(pair, price)
        }
    },
    { immediate: true }
)

watch(
    () => [
        props.sideFilter,
        props.activePair,
        sellProfitPct.value,
        sellTrailPct.value,
        sellSplitPct.value,
    ] as const,
    ([sideFilter, pair]) => {
        if (sideFilter !== OrderSide.SELL) return
        virtualOrdersStore.rebuildExistingSellPlan(pair, props.currentPrice)
    },
    { flush: 'post' }
)

watch(
    () => [props.activePair, props.sideFilter, orphanedLegCount.value] as const,
    ([, sideFilter, orphanedCount]) => {
        if (sideFilter !== OrderSide.SELL || orphanedCount <= 0) {
            showCleanConfirm.value = false
        }
    }
)

</script>

<style scoped>
.sell-plan-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
    padding: 3px 5px;
    background: var(--color-bg-base);
    border: 1px solid var(--color-border-subtle);
    border-radius: 5px;
}

.sell-plan-control span {
    color: var(--color-text-dim);
    font-size: 8px;
    font-weight: 700;
    line-height: 1;
    text-transform: uppercase;
}

.sell-plan-control input {
    width: 34px;
    background: transparent;
    color: var(--color-text-primary);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 10px;
    font-weight: 700;
    outline: none;
}

.sell-plan-confirm {
    display: flex;
    align-items: center;
    gap: 5px;
    margin: 0 4px 2px;
    padding: 4px 5px;
    border: 1px solid color-mix(in srgb, var(--color-brand-red) 32%, transparent);
    border-radius: 6px;
    background: color-mix(in srgb, var(--color-brand-red) 8%, var(--color-bg-base));
    color: var(--color-text-primary);
    font-size: 9px;
    font-weight: 800;
    line-height: 1;
    text-transform: uppercase;
}

.sell-plan-confirm-action {
    flex: 0 0 auto;
    padding: 2px 5px;
    border: 1px solid var(--color-border-subtle);
    border-radius: 5px;
    background: var(--color-bg-base);
    color: var(--color-text-dim);
    font-size: 8px;
    font-weight: 900;
    line-height: 1;
    text-transform: uppercase;
}

.sell-plan-confirm-action:hover {
    color: var(--color-text-primary);
    border-color: var(--color-brand-blue);
}

.sell-plan-confirm-clean {
    color: var(--color-brand-red);
    border-color: color-mix(in srgb, var(--color-brand-red) 38%, transparent);
}

.sell-plan-status {
    max-width: 86px;
    overflow: hidden;
    padding: 2px 5px;
    border: 1px solid;
    border-radius: 999px;
    font-size: 8px;
    font-weight: 800;
    line-height: 1;
    text-overflow: ellipsis;
    text-transform: uppercase;
    white-space: nowrap;
}

.sell-plan-sync {
    padding: 2px 5px;
    border: 1px solid var(--color-border-subtle);
    border-radius: 5px;
    background: var(--color-bg-base);
    color: var(--color-text-dim);
    font-size: 8px;
    font-weight: 800;
    line-height: 1;
    text-transform: uppercase;
}

.sell-plan-sync:disabled {
    cursor: not-allowed;
    opacity: 0.45;
}

.sell-plan-sync:not(:disabled):hover {
    color: var(--color-text-primary);
    border-color: var(--color-brand-blue);
}

.sell-plan-clean {
    color: var(--color-brand-red);
    border-color: color-mix(in srgb, var(--color-brand-red) 35%, transparent);
}

.sell-plan-undo {
    color: var(--color-brand-blue);
    border-color: color-mix(in srgb, var(--color-brand-blue) 40%, transparent);
}
</style>
