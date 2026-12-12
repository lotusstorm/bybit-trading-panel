import crypto from 'node:crypto'
import { BybitServerExchange } from './bybit/adapter'
import type { IServerExchange, ServerExchangeFactory, ServerExchangeRuntimeConfig } from './types'
import type { ExchangeId } from '~/types'

export * from './types'

const DEFAULT_EXCHANGE_ID: ExchangeId = 'bybit'

const computeConfigFingerprint = (exchangeId: string, config: ServerExchangeRuntimeConfig): string => {
  const parts = Object.entries(config)
    .filter(([key, val]) => (
      (typeof val === 'string' || typeof val === 'boolean' || typeof val === 'number')
      && /(exchange|testnet|apikey|apisecret|passphrase)/i.test(key)
    ))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => `${key}=${String(val)}`)
    .join('&')
  const digest = parts ? crypto.createHash('sha256').update(parts).digest('hex').slice(0, 16) : ''
  return `${exchangeId}:${digest}`
}

const createUnsupportedExchangeError = (statusMessage: string) => {
  if (typeof createError === 'function') {
    return createError({ statusCode: 500, statusMessage })
  }
  return Object.assign(new Error(statusMessage), { statusCode: 500, statusMessage })
}

export const createServerExchangeRegistry = () => {
  const factories = new Map<string, ServerExchangeFactory>()
  let cached: { fingerprint: string; instance: IServerExchange } | null = null

  const register = (id: ExchangeId, factory: ServerExchangeFactory) => {
    const key = id.trim().toLowerCase()
    factories.set(key, factory)
    if (cached && cached.instance.id === key) {
      cached = null
    }
  }

  const resolve = (config: ServerExchangeRuntimeConfig = {}): IServerExchange => {
    const exchangeId = (config.exchangeProvider || DEFAULT_EXCHANGE_ID).trim().toLowerCase()
    const factory = factories.get(exchangeId)
    if (!factory) {
      const supported = [...factories.keys()].join(', ') || 'none'
      throw createUnsupportedExchangeError(
        `Unsupported exchange provider "${exchangeId}". Registered providers: ${supported}`
      )
    }

    const fingerprint = computeConfigFingerprint(exchangeId, config)
    if (cached && cached.fingerprint === fingerprint) {
      return cached.instance
    }

    const instance = factory(config)
    if (!instance.storageId || !/^[a-z0-9_-]+$/.test(instance.storageId) || instance.storageId === 'bybit') {
      throw createUnsupportedExchangeError('Для адаптера не задан отдельный ключ хранения')
    }
    cached = { fingerprint, instance }
    return instance
  }

  return { register, resolve }
}

const defaultRegistry = createServerExchangeRegistry()

// Register built-in exchange adapters here (add Binance, Coinbase, OKX, etc. without touching app code)
defaultRegistry.register('bybit', config => new BybitServerExchange({
  apiKey: typeof config.bybitApiKey === 'string' ? config.bybitApiKey : '',
  apiSecret: typeof config.bybitApiSecret === 'string' ? config.bybitApiSecret : '',
  testnet: Boolean(config.bybitTestnet),
}))

export const registerServerExchange = defaultRegistry.register

export const useServerExchange = (): IServerExchange => {
  const config = useRuntimeConfig() as unknown as ServerExchangeRuntimeConfig
  return defaultRegistry.resolve(config)
}
