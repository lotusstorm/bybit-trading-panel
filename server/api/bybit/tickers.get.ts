import { usePublicBybitClient } from '~/server/utils/bybit'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { normalizeLegacySymbol } from '~/utils/constants'

const TICKERS_CACHE_TTL_MS = 5_000

interface SpotTickerPrice {
  price: number
  change24h: number
}

let allTickersCache: {
  fetchedAt: number
  bySymbol: Record<string, SpotTickerPrice>
} | null = null
let inFlightTickers: Promise<Record<string, SpotTickerPrice>> | null = null

const fetchAllSpotTickers = async (): Promise<Record<string, SpotTickerPrice>> => {
  const now = Date.now()
  if (allTickersCache && now - allTickersCache.fetchedAt < TICKERS_CACHE_TTL_MS) {
    return allTickersCache.bySymbol
  }
  if (inFlightTickers) return inFlightTickers

  inFlightTickers = (async () => {
    try {
      const client = usePublicBybitClient()
      const response = await client.getTickers({ category: 'spot' })
      if (response.retCode !== 0) {
        throw createError({ statusCode: 400, statusMessage: response.retMsg })
      }

      const bySymbol: Record<string, SpotTickerPrice> = {}
      for (const item of response.result?.list ?? []) {
        const symbol = item.symbol?.trim().toUpperCase()
        const price = Number(item.lastPrice)
        if (!symbol || !Number.isFinite(price) || price <= 0) continue
        const prev = Number(item.prevPrice24h)
        const change24h = Number.isFinite(prev) && prev > 0 ? ((price - prev) / prev) * 100 : 0
        bySymbol[symbol] = { price, change24h }
      }

      allTickersCache = { fetchedAt: Date.now(), bySymbol }
      return bySymbol
    } finally {
      inFlightTickers = null
    }
  })()

  return inFlightTickers
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const rawSymbols = typeof query.symbols === 'string' ? query.symbols : ''
  const requested = rawSymbols
    .split(',')
    .map(s => s.trim().toUpperCase().replace('/', ''))
    .filter(Boolean)

  try {
    const all = await fetchAllSpotTickers()
    if (requested.length === 0) return all

    const filtered: Record<string, SpotTickerPrice> = {}
    for (const sym of requested) {
      const canonical = normalizeLegacySymbol(sym)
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
      statusMessage: getErrorMessage(error, 'Failed to fetch spot tickers'),
    })
  }
})
