<template>
    <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between px-1">
            <span class="text-[10px] uppercase font-bold text-brand-green">Virtual Suggestions (Bot)</span>
            <span class="text-[9px] text-text-dim italic">Click to edit & create</span>
        </div>

        <!-- Order Rows -->
        <ul class="flex flex-col gap-[1px]">
            <OrderItem v-for="order in virtualOrders" :key="order.id" :order="order" @cancel-order="cancelOrder"
                @update-price="updatePrice" @update-qty="updateQty" @fast-action="createRealOrder"
                :disabled="!order.price || !order.qty || isCreating">
                >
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
import { ref } from 'vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'
import OrderItem from '~/components/OrdersList/OrderItem.vue'
import type { OrderData } from '~/types';

const props = defineProps<{
    activePair: string
    avgBuyPrice: number,
    avgSellPrice: number,
}>()

const provider = useTradingProvider()
const isCreating = ref(false)

const defaultOrder: OrderData = {
    id: Math.random().toString(),
    type: OrderSide.BUY,
    price: 0,
    qty: 0,
    estProfit: 0,
}

// Sample virtual orders for demonstration
const virtualOrders = ref<OrderData[]>([defaultOrder])

// Function to simulate bot finding an order (can be called from parent or internal logic)
const addSuggestion = (price: number, qty: number) => {
    virtualOrders.value.unshift({ ...defaultOrder, price, qty })
}

const cancelOrder = (id: string) => {
    virtualOrders.value = virtualOrders.value.filter(order => order.id !== id)
}

const updatePrice = (order: OrderData, event: Event) => {
    order.price = Number((event.target as HTMLInputElement).value)
}

const updateQty = (order: OrderData, event: Event) => {
    order.qty = Number((event.target as HTMLInputElement).value)
}

const createRealOrder = async (order: OrderData, index: number) => {
    if (!order.price || !order.qty) return

    isCreating.value = true
    try {
        const success = await provider.createOrder(props.activePair, order.type, order.qty, order.price)
        if (success) {
            // Remove from virtual list after successful creation
            virtualOrders.value.splice(index, 1)
            // If list is empty, add a fresh empty one for manual entry
            if (virtualOrders.value.length === 0) {
                virtualOrders.value.push({ ...defaultOrder })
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
