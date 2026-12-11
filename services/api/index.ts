import { HttpTradingProvider } from '~/services/api/HttpTradingProvider'
import type { ITradingProvider } from '~/types'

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

export const useTradingProvider = (): ITradingProvider => {
  const config = useRuntimeConfig()
  const exchangeId = (config.public.exchange || 'bybit').trim().toLowerCase()
  const exchangeName = resolveExchangeDisplayName(exchangeId, config.public.exchangeName)
  return new HttpTradingProvider({ exchangeId, exchangeName })
}
