import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useTradingProvider } from '~/services/api'
import type { InstrumentRules, TickerData } from '~/types'
import { DEFAULT_PAIR, DEFAULT_PINNED_PAIRS, normalizeLegacyPair } from '~/utils/constants'

const createEmptyTicker = (): TickerData => ({
  price: 0,
  priceUsd: 0,
  change24h: 0,
  high24h: 0,
  low24h: 0,
})

export const useMarketStore = defineStore('market', () => {
  const currentTicker = ref<TickerData>(createEmptyTicker())
  const currentTickerPair = ref('')

  // Persist last active pair for new windows/reloads without hijacking other open windows
  const activePair = useLocalStorage<string>('trading_active_pair', DEFAULT_PAIR, {
    listenToStorageChanges: false,
  })
  const availablePairs = ref<string[]>([])
  const availablePairRules = ref<Record<string, InstrumentRules>>({})
  const pinnedPairs = useLocalStorage<string[]>('trading_pinned_pairs', DEFAULT_PINNED_PAIRS)

  const config = useRuntimeConfig()
  const exchangeId = (config.public.exchange || 'bybit').trim().toLowerCase()
  const normalizePair = (pair: string) => normalizeLegacyPair(pair, exchangeId)

  // Migrate persisted legacy exchange tickers (e.g. Bybit TON/USDT -> GRAM/USDT) in localStorage
  const migratedActive = normalizePair(activePair.value)
  if (migratedActive !== activePair.value) {
    activePair.value = migratedActive
  }
  const migratedPinned = [...new Set(pinnedPairs.value.map(normalizePair))]
  if (
    migratedPinned.length !== pinnedPairs.value.length
    || migratedPinned.some((pair, idx) => pair !== pinnedPairs.value[idx])
  ) {
    pinnedPairs.value = migratedPinned
  }

  const activePairRules = computed(() => availablePairRules.value[activePair.value])

  const resetTicker = () => {
    currentTickerPair.value = ''
    currentTicker.value = createEmptyTicker()
  }

  const updateTicker = (data: Partial<TickerData>, pair = activePair.value) => {
    const normalized = normalizePair(pair)
    if (normalized !== activePair.value) return
    const curr = currentTicker.value
    if (
      currentTickerPair.value === normalized
      && (data.price === undefined || data.price === curr.price)
      && (data.priceUsd === undefined || data.priceUsd === curr.priceUsd)
      && (data.change24h === undefined || data.change24h === curr.change24h)
      && (data.high24h === undefined || data.high24h === curr.high24h)
      && (data.low24h === undefined || data.low24h === curr.low24h)
    ) {
      return
    }
    currentTickerPair.value = normalized
    currentTicker.value = { ...curr, ...data }
  }

  const setActivePair = (pair: string) => {
    const normalized = normalizePair(pair)
    if (activePair.value !== normalized) {
      resetTicker()
    }
    activePair.value = normalized
  }

  watch(activePair, (next, prev) => {
    if (next !== prev) {
      resetTicker()
    }
  })

  const unpinPair = (pair: string) => {
    const normalized = normalizePair(pair)
    pinnedPairs.value = pinnedPairs.value.filter(p => normalizePair(p) !== normalized)
  }

  const setPinnedPairs = (pairs: string[]) => {
    pinnedPairs.value = [...new Set(pairs.map(normalizePair))]
  }

  let inFlightPairsFetch: Promise<void> | null = null

  const fetchAvailablePairs = async () => {
    if (inFlightPairsFetch) return inFlightPairsFetch
    inFlightPairsFetch = (async () => {
      try {
        const rules = await useTradingProvider().getInstrumentRules()
        if (rules && rules.length > 0) {
          availablePairs.value = rules.map(item => item.pair)
          availablePairRules.value = Object.fromEntries(rules.map(item => [item.pair, item]))
        }
      } catch (e) {
        console.error('Failed to fetch available pairs:', e)
      } finally {
        inFlightPairsFetch = null
      }
    })()
    return inFlightPairsFetch
  }

  const syncSharedFromStorage = () => {
    if (!import.meta.client) return
    try {
      const raw = window.localStorage.getItem('trading_pinned_pairs')
      if (!raw || raw === JSON.stringify(pinnedPairs.value)) return
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return
      const next = [...new Set(parsed.filter((p): p is string => typeof p === 'string' && p.length > 0).map(normalizePair))]
      if (next.length !== pinnedPairs.value.length || next.some((pair, idx) => pair !== pinnedPairs.value[idx])) {
        pinnedPairs.value = next
      }
    } catch {
      // Ignore malformed storage entries
    }
  }

  return {
    currentTicker,
    currentTickerPair,
    activePair,
    availablePairs,
    availablePairRules,
    activePairRules,
    pinnedPairs,
    updateTicker,
    setActivePair,
    unpinPair,
    setPinnedPairs,
    syncSharedFromStorage,
    fetchAvailablePairs,
  }
})
