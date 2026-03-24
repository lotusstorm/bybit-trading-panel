import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { TickerData } from '~/types'

export const useMarketStore = defineStore('market', () => {
    const currentTicker = ref<TickerData>({
        price: 0,
        priceUsd: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0
    })

    const activePair = ref<string>('SOL/USDT')
    const availablePairs = ref<string[]>([])
    const klineInterval = ref<string>('15')
    const pinnedPairs = ref<string[]>(['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'])

    const updateTicker = (data: Partial<TickerData>) => {
        currentTicker.value = { ...currentTicker.value, ...data }
    }

    const setActivePair = (pair: string) => {
        activePair.value = pair
    }

    const setKlineInterval = (interval: string) => {
        klineInterval.value = interval
    }

    const unpinPair = (pair: string) => {
        pinnedPairs.value = pinnedPairs.value.filter(p => p !== pair)
    }

    const fetchAvailablePairs = async () => {
        try {
            const pairs = await useApiFetch<string[]>('/api/bybit/symbols')
            if (pairs && pairs.length > 0) {
                availablePairs.value = pairs
            }
        } catch (e) {
            console.error('Failed to fetch available pairs:', e)
        }
    }

    return {
        currentTicker,
        activePair,
        availablePairs,
        klineInterval,
        pinnedPairs,
        updateTicker,
        setActivePair,
        setKlineInterval,
        unpinPair,
        fetchAvailablePairs
    }
})
