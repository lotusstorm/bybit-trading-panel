<template>
    <div class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden p-1.5">
        <div class="flex items-center justify-between px-1 mb-2">
            <div class="flex items-center gap-2">
                <span class="text-[10px] uppercase font-bold" :class="headerClass">{{ headerTitle }}</span>
                <UIButton
v-if="showAiButton" :loading="isAnalyzing" :variant="UI_VARIANT.SUCCESS" :size="UI_SIZE.XS"
                    @click="askAI">
                    Ask AI 🤖
                </UIButton>
            </div>
            <span class="text-[9px] text-text-dim italic">{{ headerHint }}</span>
        </div>

        <div
v-if="aiReason"
            class="text-[10px] text-text-dim bg-bg-surface p-2.5 rounded-[8px] mb-2 border border-border-subtle">
            {{ aiReason }}
        </div>

        <div v-if="props.sideFilter === OrderSide.SELL" class="grid grid-cols-3 gap-1 px-1">
            <label class="sell-plan-control" title="Profit target for the fixed TP leg and trailing activation.">
                <span>TP</span>
                <input v-model.number="sellProfitPct" type="number" min="0.5" max="20" step="0.5">
            </label>
            <label class="sell-plan-control" title="Trailing distance after TP activation.">
                <span>Trail</span>
                <input v-model.number="sellTrailPct" type="number" min="0.5" max="20" step="0.5">
            </label>
            <label class="sell-plan-control" title="Percent of each filled buy sold as fixed TP; the rest follows trailing.">
                <span>Split</span>
                <input v-model.number="sellSplitPct" type="number" min="0" max="100" step="5">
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
            class="py-4 border border-dashed border-border-subtle rounded flex items-center justify-center text-[10px] text-text-dim italic">
            {{ emptyText }}
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import type { InstrumentRules, OrderData } from '~/types';
import { UI_SIZE, UI_VARIANT } from '~/types/ui'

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
const aiReason = ref('')
const virtualOrdersStore = useVirtualOrdersStore()
const sellStrategySettings = useLocalStorage<Record<string, { profitPct: number; trailPct: number; splitFixedSellPct?: number }>>(
    'grid_trailing_backtest_settings',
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
    if (props.sideFilter === OrderSide.SELL) return 'No virtual sell plan yet'
    return 'Waiting for AI signals...'
})

const headerClass = computed(() => props.sideFilter === OrderSide.SELL ? 'text-brand-red' : 'text-brand-green')
const showAiButton = computed(() => props.sideFilter !== OrderSide.SELL)

const clampPercent = (value: number, min: number, max: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback
    return Math.min(max, Math.max(min, value))
}

const activeSellSettings = computed(() => {
    return sellStrategySettings.value[props.activePair] ?? { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 }
})

const updateSellSettings = (patch: Partial<{ profitPct: number; trailPct: number; splitFixedSellPct: number }>) => {
    const current = activeSellSettings.value
    sellStrategySettings.value = {
        ...sellStrategySettings.value,
        [props.activePair]: {
            profitPct: clampPercent(patch.profitPct ?? current.profitPct, 0.5, 20, 3),
            trailPct: clampPercent(patch.trailPct ?? current.trailPct, 0.5, 20, 2),
            splitFixedSellPct: clampPercent(patch.splitFixedSellPct ?? current.splitFixedSellPct ?? 50, 0, 100, 50),
        }
    }
}

const sellProfitPct = computed({
    get: () => clampPercent(activeSellSettings.value.profitPct, 0.5, 20, 3),
    set: (value) => updateSellSettings({ profitPct: value })
})

const sellTrailPct = computed({
    get: () => clampPercent(activeSellSettings.value.trailPct, 0.5, 20, 2),
    set: (value) => updateSellSettings({ trailPct: value })
})

const sellSplitPct = computed({
    get: () => clampPercent(activeSellSettings.value.splitFixedSellPct ?? 50, 0, 100, 50),
    set: (value) => updateSellSettings({ splitFixedSellPct: value })
})

// Function to simulate bot finding an order (can be called from parent or internal logic)
const addSuggestion = (price: number, qty: number) => {
    virtualOrdersStore.addOrder(props.activePair, { ...virtualOrdersStore.defaultOrder, id: Math.random().toString(), price, qty })
}

const askAI = async () => {
    if (!props.activePair) return
    isAnalyzing.value = true
    aiReason.value = ''
    try {
        const response = await provider.askAI(props.activePair, '15')

        if (response.success && response.signals && Array.isArray(response.signals)) {
            let addedCount = 0;
            for (const sig of response.signals) {
                const orderType = sig.action === 'BUY' ? OrderSide.BUY : (sig.action === 'SELL' ? OrderSide.SELL : null)

                if (orderType && sig.price) {
                    const qtyVal = props.activePair.includes('BTC') ? 0.001 : 1;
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
    virtualOrdersStore.removeOrder(props.activePair, id)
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
            ? `Arms at ${order.virtual.activationPrice.toFixed(2)}`
            : `Trail stop ${order.virtual.triggerPrice.toFixed(2)}`
    }

    if (rules.minOrderQty > 0 && order.qty < rules.minOrderQty) {
        return `Min qty ${rules.minOrderQty}`
    }

    if (rules.maxOrderQty > 0 && order.qty > rules.maxOrderQty) {
        return `Max qty ${rules.maxOrderQty}`
    }

    const amount = order.qty * order.price
    if (rules.minOrderAmt > 0 && amount < rules.minOrderAmt) {
        return `Min order ${rules.minOrderAmt} ${rules.quoteCoin}`
    }

    if (rules.maxOrderAmt > 0 && amount > rules.maxOrderAmt) {
        return `Max order ${rules.maxOrderAmt} ${rules.quoteCoin}`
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
            virtualOrdersStore.removeOrder(props.activePair, order.id)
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

// Expose methods for testing/bot integration
defineExpose({ addSuggestion })

// Initialize with a suggestion based on current price if needed
// This is just a placeholder to show the UI
onMounted(() => {
    // virtualOrders.value = [{ price: 130.5, qty: 1 }]
})
</script>

<style scoped>
.sell-plan-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
    padding: 4px 6px;
    background: var(--color-bg-base);
    border: 1px solid var(--color-border-subtle);
    border-radius: 6px;
}

.sell-plan-control span {
    color: var(--color-text-dim);
    font-size: 8px;
    font-weight: 700;
    line-height: 1;
    text-transform: uppercase;
}

.sell-plan-control input {
    width: 38px;
    background: transparent;
    color: var(--color-text-primary);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 10px;
    font-weight: 700;
    outline: none;
}
</style>
