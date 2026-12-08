import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { InstrumentRules, TickerData } from '~/types'
import { DEFAULT_PAIR, DEFAULT_PINNED_PAIRS, normalizeLegacyPair } from '~/utils/constants'

export const useMarketStore = defineStore('market', () => {
  const currentTicker = ref<TickerData>({
    price: 0,
    priceUsd: 0,
    change24h: 0,
    high24h: 0,
    low24h: 0,
  })

  const activePair = useLocalStorage<string>('trading_active_pair', DEFAULT_PAIR)
  const availablePairs = ref<string[]>([])
  const availablePairRules = ref<Record<string, InstrumentRules>>({})
  const pinnedPairs = useLocalStorage<string[]>('trading_pinned_pairs', DEFAULT_PINNED_PAIRS)

  // Migrate persisted legacy Bybit tickers (e.g. TON/USDT -> GRAM/USDT) in localStorage
  const migratedActive = normalizeLegacyPair(activePair.value)
  if (migratedActive !== activePair.value) {
    activePair.value = migratedActive
  }
  const migratedPinned = [...new Set(pinnedPairs.value.map(normalizeLegacyPair))]
  if (
    migratedPinned.length !== pinnedPairs.value.length
    || migratedPinned.some((pair, idx) => pair !== pinnedPairs.value[idx])
  ) {
    pinnedPairs.value = migratedPinned
  }

  const activePairRules = computed(() => availablePairRules.value[activePair.value])

  const updateTicker = (data: Partial<TickerData>) => {
    const curr = currentTicker.value
    if (
      (data.price === undefined || data.price === curr.price)
      && (data.priceUsd === undefined || data.priceUsd === curr.priceUsd)
      && (data.change24h === undefined || data.change24h === curr.change24h)
      && (data.high24h === undefined || data.high24h === curr.high24h)
      && (data.low24h === undefined || data.low24h === curr.low24h)
    ) {
      return
    }
    currentTicker.value = { ...curr, ...data }
  }

  const setActivePair = (pair: string) => {
    const normalized = normalizeLegacyPair(pair)
    if (activePair.value !== normalized) {
      currentTicker.value = {
        price: 0,
        priceUsd: 0,
        change24h: 0,
        high24h: 0,
        low24h: 0,
      }
    }
    activePair.value = normalized
  }

  const unpinPair = (pair: string) => {
    const normalized = normalizeLegacyPair(pair)
    pinnedPairs.value = pinnedPairs.value.filter(p => normalizeLegacyPair(p) !== normalized)
  }

  const setPinnedPairs = (pairs: string[]) => {
    pinnedPairs.value = [...new Set(pairs.map(normalizeLegacyPair))]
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
    pinnedPairs,
    updateTicker,
    setActivePair,
    unpinPair,
    setPinnedPairs,
    fetchAvailablePairs,
  }
})
