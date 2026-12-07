import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { OrderData } from '~/types'

export const useOrdersStore = defineStore('orders', () => {
    const activeOrders = ref<OrderData[]>([])

    const setOrders = (orders: OrderData[]) => {
        activeOrders.value = [...orders].sort((a, b) => a.price - b.price)
    }

    const upsertOrder = (order: OrderData) => {
        const index = activeOrders.value.findIndex(o => o.id === order.id)
        if (index !== -1) {
            activeOrders.value[index] = order
        } else {
            activeOrders.value.unshift(order)
        }
    }

    const removeOrder = (orderId: string) => {
        activeOrders.value = activeOrders.value.filter(o => o.id !== orderId)
    }

    return { activeOrders, setOrders, upsertOrder, removeOrder }
})
