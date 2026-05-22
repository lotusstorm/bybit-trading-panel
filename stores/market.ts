import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { TickerData } from '~/types'
import { TIME_FILTERS, OrderSide, type TimeFilter } from '~/utils/constants'

export const useMarketStore = defineStore('market', () => {
    const currentTicker = ref<TickerData>({
        price: 0,
        priceUsd: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0
    })

    const activePair = useLocalStorage<string>('trading_active_pair', 'SOL/USDT')
    const availablePairs = ref<string[]>([])
    const klineInterval = useLocalStorage<string>('trading_kline_interval', '15')
    const pinnedPairs = useLocalStorage<string[]>('trading_pinned_pairs', ['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'])
    const activeTimeFilter = useLocalStorage<TimeFilter>('trading_active_time_filter', TIME_FILTERS[1])
    const activeTab = useLocalStorage<OrderSide>('trading_active_tab', OrderSide.BUY)

    const updateTicker = (data: Partial<TickerData>) => {
        currentTicker.value = { ...currentTicker.value, ...data }
    }

    const setActivePair = (pair: string) => {
        activePair.value = pair
    }

    const setKlineInterval = (interval: string) => {
        klineInterval.value = interval
    }

    const setActiveTimeFilter = (filter: TimeFilter) => {
        activeTimeFilter.value = filter
    }

    const setActiveTab = (tab: OrderSide) => {
        activeTab.value = tab
    }

    const unpinPair = (pair: string) => {
        pinnedPairs.value = pinnedPairs.value.filter(p => p !== pair)
    }

    const setPinnedPairs = (pairs: string[]) => {
        pinnedPairs.value = [...new Set(pairs)]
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
        activeTimeFilter,
        activeTab,
        updateTicker,
        setActivePair,
        setKlineInterval,
        setActiveTimeFilter,
        setActiveTab,
        unpinPair,
        setPinnedPairs,
        fetchAvailablePairs
    }
})
