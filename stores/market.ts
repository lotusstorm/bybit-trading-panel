import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { TickerData } from '../types'

export const useMarketStore = defineStore('market', () => {
    const currentTicker = ref<TickerData>({
        price: '0.00',
        priceUsd: '0.00',
        change24h: '0.00%',
        high24h: '0.00',
        low24h: '0.00'
    })

    const updateTicker = (data: Partial<TickerData>) => {
        currentTicker.value = { ...currentTicker.value, ...data }
    }

    return { currentTicker, updateTicker }
})
