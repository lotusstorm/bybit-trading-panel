import { HttpTradingProvider } from '~/services/api/HttpTradingProvider'
import type { ExchangeId, ITradingProvider } from '~/types'

export type ClientTradingProviderFactory = (options: {
  exchangeId: ExchangeId
  exchangeName: string
}) => ITradingProvider

const EXCHANGE_LABELS: Record<string, string> = {
  bybit: 'Bybit',
  binance: 'Binance',
  coinbase: 'Coinbase',
  okx: 'OKX',
  kraken: 'Kraken',
}

export const resolveExchangeDisplayName = (exchangeId: string, explicitName?: string): string => {
  const trimmed = explicitName?.trim()
  if (trimmed) return trimmed
  const key = exchangeId.trim().toLowerCase()
  return EXCHANGE_LABELS[key] ?? (key ? `${key[0]!.toUpperCase()}${key.slice(1)}` : 'Exchange')
}

const customFactories = new Map<string, ClientTradingProviderFactory>()

/**
 * Optionally override the client-side ITradingProvider implementation for a specific exchange id.
 * By default, all exchanges share HttpTradingProvider backed by /api/exchange/*.
 */
export const registerTradingProvider = (exchangeId: ExchangeId, factory: ClientTradingProviderFactory) => {
  customFactories.set(exchangeId.trim().toLowerCase(), factory)
}

export const useTradingProvider = (): ITradingProvider => {
  const config = useRuntimeConfig()
  const exchangeId = (config.public.exchange || 'bybit').trim().toLowerCase()
  const exchangeName = resolveExchangeDisplayName(exchangeId, config.public.exchangeName)
  const customFactory = customFactories.get(exchangeId)
  if (customFactory) {
    return customFactory({ exchangeId, exchangeName })
  }
  return new HttpTradingProvider({ exchangeId, exchangeName })
}
