import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { OrderData } from '~/types'

export const useOrdersStore = defineStore('orders', () => {
    const activeOrders = ref<OrderData[]>([])

    const setOrders = (orders: OrderData[]) => {
        activeOrders.value = orders.toSorted((a, b) => a.price - b.price)
    }

    const upsertOrder = (order: OrderData) => {
        const previous = activeOrders.value.find(o => o.id === order.id)
        if (previous) {
            const sourceOrderIds = order.sourceOrderIds ?? previous.sourceOrderIds
            const conditional = order.conditional ?? previous.conditional
            if (sourceOrderIds !== order.sourceOrderIds || conditional !== order.conditional) {
                order = { ...order, sourceOrderIds, conditional }
            }
        }
        activeOrders.value = [
            ...activeOrders.value.filter(o => o.id !== order.id),
            order,
        ].sort((a, b) => a.price - b.price)
    }

    const removeOrder = (orderId: string) => {
        activeOrders.value = activeOrders.value.filter(o => o.id !== orderId)
    }

    return { activeOrders, setOrders, upsertOrder, removeOrder }
})
