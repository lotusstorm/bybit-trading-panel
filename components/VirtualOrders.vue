<template>
    <div class="flex flex-col gap-1.5">
        <div class="flex items-center justify-between px-1">
            <span class="text-[10px] uppercase font-bold text-brand-green/80">Virtual Suggestions (Bot)</span>
            <span class="text-[9px] text-text-secondary italic">Click to edit & create</span>
        </div>

        <div class="flex flex-col gap-[1px]">
            <div v-for="(order, index) in virtualOrders" :key="index"
                class="flex items-stretch border border-border-subtle h-[28px] bg-brand-green-dim/10 group hover:border-brand-green/30 transition-colors rounded-[2px] overflow-hidden">

                <!-- Indicator/Type -->
                <div
                    class="flex items-center justify-center w-[40px] bg-brand-green/10 text-[9px] font-bold text-brand-green uppercase tracking-tighter">
                    BOT
                </div>

                <!-- Price Input -->
                <div class="flex items-center justify-center w-[85px] border-l border-border-strong/20">
                    <input type="number" v-model="order.price"
                        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans focus:bg-white/5 transition-colors"
                        placeholder="Price" />
                </div>

                <!-- Qty Input -->
                <div class="flex items-center justify-center w-[85px] border-l border-border-strong/20">
                    <input type="number" v-model="order.qty"
                        class="bg-transparent text-[11px] text-center w-full outline-none text-text-primary font-sans focus:bg-white/5 transition-colors"
                        placeholder="Qty" />
                </div>

                <!-- Action Button -->
                <div class="flex-1 flex items-center justify-end px-3 border-l border-border-strong/20">
                    <button @click="createRealOrder(order, index)"
                        class="bg-brand-green text-white text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-[3px] shadow-lg shadow-brand-green/20 hover:bg-brand-green/80 transition-all active:scale-95 disabled:opacity-20 disabled:pointer-events-none"
                        :disabled="!order.price || !order.qty || isCreating">
                        Create
                    </button>
                </div>
            </div>

            <!-- Empty State / Placeholder if no suggestions -->
            <div v-if="virtualOrders.length === 0"
                class="py-4 border border-dashed border-[#333] rounded flex items-center justify-center text-[10px] text-text-secondary italic">
                Waiting for bot signals...
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useTradingProvider } from '~/services/api'
import { OrderSide } from '~/utils/constants'

const props = defineProps<{
    activePair: string
}>()

const provider = useTradingProvider()
const isCreating = ref(false)

// Sample virtual orders for demonstration
const virtualOrders = ref([
    { price: 0, qty: 0 } // This will be populated by bot logic later, for now we can have one empty slot
])

// Function to simulate bot finding an order (can be called from parent or internal logic)
const addSuggestion = (price: number, qty: number) => {
    virtualOrders.value.unshift({ price, qty })
}

const createRealOrder = async (order: { price: number, qty: number }, index: number) => {
    if (!order.price || !order.qty) return

    isCreating.value = true
    try {
        const success = await provider.createOrder(props.activePair, OrderSide.BUY, order.qty, order.price)
        if (success) {
            // Remove from virtual list after successful creation
            virtualOrders.value.splice(index, 1)
            // If list is empty, add a fresh empty one for manual entry
            if (virtualOrders.value.length === 0) {
                virtualOrders.value.push({ price: 0, qty: 0 })
            }
        }
    } catch (err) {
        console.error('Failed to create order from virtual:', err)
    } finally {
        isCreating.value = false
    }
}

// Expose methods for testing/bot integration
defineExpose({ addSuggestion })

// Initialize with a suggestion based on current price if needed
// This is just a placeholder to show the UI
onMounted(() => {
    // virtualOrders.value = [{ price: 130.5, qty: 1 }]
})
</script>
