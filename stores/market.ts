import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { InstrumentRules, TickerData } from '~/types'
import { MARKET_CANDLE_INTERVAL } from '~/utils/analysisConfig'
import { DEFAULT_PAIR, DEFAULT_PINNED_PAIRS, TIME_FILTERS, OrderSide, type TimeFilter } from '~/utils/constants'

export const useMarketStore = defineStore('market', () => {
    const currentTicker = ref<TickerData>({
        price: 0,
        priceUsd: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0
    })

    const activePair = useLocalStorage<string>('trading_active_pair', DEFAULT_PAIR)
    const availablePairs = ref<string[]>([])
    const availablePairRules = ref<Record<string, InstrumentRules>>({})
    const klineInterval = useLocalStorage<string>('trading_kline_interval', MARKET_CANDLE_INTERVAL)
    const pinnedPairs = useLocalStorage<string[]>('trading_pinned_pairs', DEFAULT_PINNED_PAIRS)
    const activeTimeFilter = useLocalStorage<TimeFilter>('trading_active_time_filter', TIME_FILTERS[1])
    const activeTab = useLocalStorage<OrderSide>('trading_active_tab', OrderSide.BUY)
    const activePairRules = computed(() => availablePairRules.value[activePair.value])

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
            const rules = await useApiFetch<InstrumentRules[]>('/api/bybit/symbols?details=true')
            if (rules && rules.length > 0) {
                availablePairs.value = rules.map(item => item.pair)
                availablePairRules.value = Object.fromEntries(rules.map(item => [item.pair, item]))
            }
        } catch (e) {
            console.error('Failed to fetch available pairs:', e)
        }
    }

    return {
        currentTicker,
        activePair,
        availablePairs,
        availablePairRules,
        activePairRules,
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
