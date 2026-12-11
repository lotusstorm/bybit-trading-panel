import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import type { SpotTickerPrice } from '~/types'
import { normalizeLegacySymbol } from '~/utils/constants'

const TICKERS_CACHE_TTL_MS = 5_000

const tickersCacheByExchange = new Map<string, {
  fetchedAt: number
  bySymbol: Record<string, SpotTickerPrice>
}>()
const inFlightTickersByExchange = new Map<string, Promise<Record<string, SpotTickerPrice>>>()

const fetchAllSpotTickers = async (): Promise<Record<string, SpotTickerPrice>> => {
  const exchange = useServerExchange()
  const key = exchange.id
  const now = Date.now()
  const cached = tickersCacheByExchange.get(key)
  if (cached && now - cached.fetchedAt < TICKERS_CACHE_TTL_MS) {
    return cached.bySymbol
  }
  const existingFlight = inFlightTickersByExchange.get(key)
  if (existingFlight) return existingFlight

  const task = (async () => {
    try {
      const bySymbol = await exchange.fetchSpotTickers()
      tickersCacheByExchange.set(key, { fetchedAt: Date.now(), bySymbol })
      return bySymbol
    } finally {
      inFlightTickersByExchange.delete(key)
    }
  })()

  inFlightTickersByExchange.set(key, task)
  return task
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const rawSymbols = typeof query.symbols === 'string' ? query.symbols : ''
  const requested = rawSymbols
    .split(',')
    .map(s => s.trim().toUpperCase().replace('/', ''))
    .filter(Boolean)

  try {
    const exchange = useServerExchange()
    const all = await fetchAllSpotTickers()
    if (requested.length === 0) return all

    const filtered: Record<string, SpotTickerPrice> = {}
    for (const sym of requested) {
      const canonical = normalizeLegacySymbol(sym, exchange.id)
      const ticker = all[canonical] ?? all[sym]
      if (ticker) {
        filtered[canonical] = ticker
        if (sym !== canonical) filtered[sym] = ticker
      }
    }
    return filtered
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch spot tickers'),
    })
  }
})
