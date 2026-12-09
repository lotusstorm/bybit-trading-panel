import { createSharedComposable, useIntervalFn } from '@vueuse/core'
import { ref, watch } from 'vue'
import { resolveExchangeDisplayName, useTradingProvider } from '~/services/api'
import { createBybitRealtimeStream } from '~/services/realtime/BybitRealtimeStream'
import { useMarketStore } from '~/stores/market'
import type {
  BalanceUpdate,
  ExchangeId,
  IExchangeRealtimeStream,
  OrderStreamUpdate,
  StreamConnectionStatus,
} from '~/types'

export type RealtimeStreamFactory = (options: {
  exchangeId: ExchangeId
  exchangeName: string
  testnet: boolean
}) => IExchangeRealtimeStream

const streamFactories = new Map<string, RealtimeStreamFactory>()

/**
 * Register a client-side realtime WebSocket adapter for a specific exchange id
 * (e.g. 'bybit', 'binance', 'coinbase').
 */
export const registerRealtimeStream = (exchangeId: ExchangeId, factory: RealtimeStreamFactory) => {
  streamFactories.set(exchangeId.trim().toLowerCase(), factory)
}

registerRealtimeStream('bybit', ({ exchangeName, testnet }) => createBybitRealtimeStream({
  exchangeName,
  testnet,
}))

/**
 * Exchange-agnostic REST polling fallback used when a server adapter is registered
 * without a dedicated browser WebSocket adapter yet. Keeps live prices and PnL flowing
 * automatically through /api/exchange/tickers without requiring any frontend code.
 */
const createRestPollingStream = (exchangeId: ExchangeId, exchangeName: string): IExchangeRealtimeStream => {
  const market = useMarketStore()
  const provider = useTradingProvider()
  const publicStatus = ref<StreamConnectionStatus>('CONNECTING')
  const privateStatus = ref<StreamConnectionStatus>('CLOSED')
  const balanceUpdates = ref<BalanceUpdate[]>([])
  const orderUpdates = ref<OrderStreamUpdate[]>([])
  let polling = false

  const pollOnce = async () => {
    if (polling || (typeof document !== 'undefined' && document.hidden)) return
    const pair = market.activePair
    if (!pair) return
    polling = true
    try {
      const tickers = await provider.getTickers([pair])
      const symbol = pair.replace('/', '').toUpperCase()
      const hit = tickers[symbol]
      if (hit && Number.isFinite(hit.price) && hit.price > 0) {
        market.updateTicker({
          price: hit.price,
          priceUsd: hit.price,
          change24h: hit.change24h,
        }, pair)
      }
      publicStatus.value = 'OPEN'
    } catch {
      publicStatus.value = 'CLOSED'
    } finally {
      polling = false
    }
  }

  useIntervalFn(() => {
    void pollOnce()
  }, 4_000, { immediate: true })

  watch(() => market.activePair, () => {
    void pollOnce()
  })

  return {
    exchangeId,
    exchangeName,
    publicStatus,
    privateStatus,
    balanceUpdates,
    orderUpdates,
    ensureConnected: () => {
      void pollOnce()
    },
  }
}

const createActiveRealtimeStream = (): IExchangeRealtimeStream => {
  const config = useRuntimeConfig()
  const exchangeId = (config.public.exchange || 'bybit').trim().toLowerCase()
  const exchangeName = resolveExchangeDisplayName(exchangeId, config.public.exchangeName)
  const testnet = Boolean(config.public.exchangeTestnet || config.public.bybitTestnet)

  const factory = streamFactories.get(exchangeId)
  if (!factory) {
    console.info(`[WS] No custom browser WS adapter for "${exchangeId}"; using automatic REST ticker polling.`)
    return createRestPollingStream(exchangeId, exchangeName)
  }
  return factory({ exchangeId, exchangeName, testnet })
}

export const useExchangeStream = createSharedComposable(createActiveRealtimeStream)
