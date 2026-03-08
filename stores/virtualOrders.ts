import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { OrderData } from '~/types'
import { OrderSide } from '~/utils/constants'

export const useVirtualOrdersStore = defineStore('virtualOrders', () => {
    const orders = ref<Record<string, OrderData[]>>({})

    const defaultOrder: OrderData = {
        id: Math.random().toString(),
        type: OrderSide.BUY,
        price: 0,
        qty: 0,
        estProfit: 0,
    }

    const getOrdersForPair = (pair: string) => {
        if (!orders.value[pair]) {
            orders.value[pair] = [{ ...defaultOrder, id: Math.random().toString() }]
        }
        return orders.value[pair]
    }

    const addOrder = (pair: string, order: OrderData) => {
        if (!orders.value[pair]) {
            orders.value[pair] = []
        }
        orders.value[pair].unshift(order)
    }

    const removeOrder = (pair: string, id: string) => {
        if (orders.value[pair]) {
            orders.value[pair] = orders.value[pair].filter(o => o.id !== id)
        }
    }

    const updateOrderPrice = (pair: string, id: string, price: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.price = price
        }
    }

    const updateOrderQty = (pair: string, id: string, qty: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.qty = qty
        }
    }

    return {
        orders,
        getOrdersForPair,
        addOrder,
        removeOrder,
        updateOrderPrice,
        updateOrderQty,
        defaultOrder
    }
})
