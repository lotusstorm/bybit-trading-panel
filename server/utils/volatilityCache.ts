import type { IServerExchange } from '~/server/exchanges/types'
import type { SpotVolatilitySnapshot } from '~/types'
import { ATR_INTERVAL_MINUTES, ATR_PERIOD, computeAtrFromCandles } from '~/utils/autoTriggerMath'
import { normalizeLegacySymbol } from '~/utils/constants'

const VOLATILITY_CACHE_TTL_MS = 2 * 60_000
const VOLATILITY_STALE_FALLBACK_MS = 15 * 60_000
const MAX_VOLATILITY_CACHE = 100
const KLINE_FETCH_LIMIT = 20

type VolatilityExchangePort = Pick<IServerExchange, 'id' | 'fetchSpotKlines' | 'storageId'>

const cacheByKey = new Map<string, SpotVolatilitySnapshot>()
const inFlightByKey = new Map<string, Promise<SpotVolatilitySnapshot | null>>()

const setCacheEntry = (key: string, snapshot: SpotVolatilitySnapshot) => {
  cacheByKey.delete(key)
  cacheByKey.set(key, snapshot)
  while (cacheByKey.size > MAX_VOLATILITY_CACHE) {
    const oldest = cacheByKey.keys().next().value
    if (oldest === undefined) break
    cacheByKey.delete(oldest)
  }
}

export const getSpotVolatility = async (
  exchange: VolatilityExchangePort,
  rawSymbol: string,
  options?: { force?: boolean }
): Promise<SpotVolatilitySnapshot | null> => {
  if (typeof exchange.fetchSpotKlines !== 'function') return null

  const cleaned = rawSymbol.trim().toUpperCase().replace('/', '')
  if (!cleaned) return null
  const symbol = normalizeLegacySymbol(cleaned, exchange.id)
  const key = `${exchange.storageId ?? exchange.id}:${symbol}`
  const now = Date.now()

  const cached = cacheByKey.get(key)
  if (!options?.force && cached && now - cached.fetchedAt < VOLATILITY_CACHE_TTL_MS) {
    return cached
  }

  const inflight = inFlightByKey.get(key)
  if (inflight) return inflight

  const task = (async () => {
    try {
      const candles = await exchange.fetchSpotKlines!(symbol, ATR_INTERVAL_MINUTES, KLINE_FETCH_LIMIT)
      const snapshot = computeAtrFromCandles(candles, {
        symbol,
        period: ATR_PERIOD,
        intervalMinutes: ATR_INTERVAL_MINUTES,
      })
      if (snapshot) {
        setCacheEntry(key, snapshot)
        return snapshot
      }
      return cached && Date.now() - cached.fetchedAt < VOLATILITY_STALE_FALLBACK_MS ? cached : null
    } catch {
      return cached && Date.now() - cached.fetchedAt < VOLATILITY_STALE_FALLBACK_MS ? cached : null
    } finally {
      inFlightByKey.delete(key)
    }
  })()

  inFlightByKey.set(key, task)
  return task
}

export const clearSpotVolatilityCache = () => {
  cacheByKey.clear()
  inFlightByKey.clear()
}
