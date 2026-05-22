<template>
    <div class="flex flex-col gap-1.5 p-1.5">
        <div class="flex items-center justify-between px-1 mb-2">
            <div class="flex items-center gap-2">
                <span class="text-[10px] uppercase font-bold text-brand-green">Virtual Suggestions (Bot)</span>
                <UIButton @click="askAI" :loading="isAnalyzing" :variant="UI_VARIANT.SUCCESS" :size="UI_SIZE.XS">
                    Ask AI 🤖
                </UIButton>
            </div>
            <span class="text-[9px] text-text-dim italic">Click to edit & create</span>
        </div>

        <div v-if="aiReason"
            class="text-[10px] text-text-dim bg-bg-surface p-2.5 rounded-[8px] mb-2 border border-border-subtle">
            {{ aiReason }}
        </div>

        <!-- Order Rows -->
        <ul class="flex flex-col gap-[1px]">
            <OrderItem v-for="order in virtualOrders" :key="order.id" :order="order"
                :price-step="instrumentRules?.tickSize" :qty-step="instrumentRules?.qtyStep"
                :min-qty="instrumentRules?.minOrderQty" :validation-message="getOrderValidationMessage(order)"
                :disable-fast-action="!order.price || !order.qty || isCreating || Boolean(getOrderValidationMessage(order))"
                @cancel-order="cancelOrder" @update-price="updatePrice" @update-qty="updateQty"
                @fast-action="createRealOrder">
                <template #type>
                    <span>CREATE</span>
                </template>
                <template #profit>
                    <div class="text-[10px] font-medium font-sans truncate mr-1"
                        :class="getProfit(order).startsWith('+') ? 'text-brand-green' : 'text-brand-red'">
                        {{ getProfit(order) }}
                    </div>
                </template>
            </OrderItem>
        </ul>
        <!-- Empty State / Placeholder if no suggestions -->
        <div v-if="virtualOrders.length === 0"
            class="py-4 border border-dashed border-border-subtle rounded flex items-center justify-center text-[10px] text-text-dim italic">
            Waiting for bot signals...
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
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
}>()

const provider = useTradingProvider()
const isCreating = ref(false)
const isAnalyzing = ref(false)
const aiReason = ref('')
const virtualOrdersStore = useVirtualOrdersStore()

const virtualOrders = computed(() => virtualOrdersStore.getOrdersForPair(props.activePair))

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
        aiReason.value = '❌ AI Analysis failed. Make sure Ollama is running locally.'
    } finally {
        isAnalyzing.value = false
    }
}

const cancelOrder = (id: string) => {
    virtualOrdersStore.removeOrder(props.activePair, id)
}

const updatePrice = (order: OrderData, event: Event) => {
    const newPrice = Number((event.target as HTMLInputElement).value)
    virtualOrdersStore.updateOrderPrice(props.activePair, order.id, newPrice)
}

const updateQty = (order: OrderData, event: Event) => {
    const newQty = Number((event.target as HTMLInputElement).value)
    virtualOrdersStore.updateOrderQty(props.activePair, order.id, newQty)
}

const getOrderValidationMessage = (order: OrderData) => {
    const rules = props.instrumentRules
    if (!rules || !order.qty || !order.price) return ''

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

const createRealOrder = async (order: OrderData) => {
    if (!order.price || !order.qty) return
    if (getOrderValidationMessage(order)) return

    isCreating.value = true
    try {
        const success = await provider.createOrder(props.activePair, order.type, order.qty, order.price, order.takeProfit, order.stopLoss)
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

// Expose methods for testing/bot integration
defineExpose({ addSuggestion })

// Initialize with a suggestion based on current price if needed
// This is just a placeholder to show the UI
onMounted(() => {
    // virtualOrders.value = [{ price: 130.5, qty: 1 }]
})
</script>
