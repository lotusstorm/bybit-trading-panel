import fs from 'node:fs'
import path from 'node:path'
import type { BybitRestClient } from '~/server/utils/bybit'
import { MS_PER_DAY, OrderSide } from '~/utils/constants'
import type { TradeData } from '~/types'

const BYBIT_EXECUTION_RANGE_DAYS = 7
const MAX_BYBIT_RANGE = BYBIT_EXECUTION_RANGE_DAYS * MS_PER_DAY
const EXECUTION_PAGE_LIMIT = 100
const BYBIT_PAGE_DELAY_MS = 80
const INCREMENTAL_OVERLAP_MS = 5 * 60_000
const CACHE_FRESH_TTL_MS = 15_000
const CACHE_DIR = path.join(process.cwd(), '.data', 'executions-cache')

export interface BybitExecution {
  execId: string
  orderId: string
  orderLinkId?: string
  side: 'Buy' | 'Sell'
  execPrice: string
  execQty: string
  execValue: string
  execFee: string
  feeCurrency?: string
  execTime: string
}

interface SymbolExecutionCache {
  symbol: string
  coveredDays: number
  coveredFromMs: number
  lastFetchedAt: number
  trades: TradeData[]
}

const memoryCache = new Map<string, SymbolExecutionCache>()
const inFlightFetches = new Map<string, Promise<TradeData[]>>()

const getCacheFilePath = (symbol: string) => {
  const safe = symbol.replace(/[^A-Z0-9_-]/gi, '').toUpperCase()
  return path.join(CACHE_DIR, `${safe}.json`)
}

const readDiskCache = (symbol: string): SymbolExecutionCache | null => {
  const mem = memoryCache.get(symbol)
  if (mem) return mem

  try {
    const file = getCacheFilePath(symbol)
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as SymbolExecutionCache
      if (parsed && Array.isArray(parsed.trades)) {
        memoryCache.set(symbol, parsed)
        return parsed
      }
    }
  } catch (error) {
    console.error(`[executions-cache] Failed reading cache for ${symbol}:`, error)
  }
  return null
}

const writeDiskCache = (entry: SymbolExecutionCache) => {
  memoryCache.set(entry.symbol, entry)
  let tmp = ''
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true })
    const file = getCacheFilePath(entry.symbol)
    tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8')
    fs.renameSync(tmp, file)
  } catch (error) {
    if (tmp) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* ignore cleanup error */ }
    }
    console.error(`[executions-cache] Failed writing cache for ${entry.symbol}:`, error)
  }
}

export async function fetchExecutionsRange(
  client: BybitRestClient,
  symbol: string,
  startTimestamp: number,
  endTimestamp: number
): Promise<BybitExecution[]> {
  const allTrades: BybitExecution[] = []
  let currentEndTime = endTimestamp

  while (currentEndTime > startTimestamp) {
    const currentStartTime = Math.max(currentEndTime - MAX_BYBIT_RANGE, startTimestamp)
    let cursor: string | undefined
    const seenCursors = new Set<string>()

    do {
      const response = await client.getExecutionList({
        category: 'spot',
        symbol,
        startTime: currentStartTime,
        endTime: currentEndTime,
        limit: EXECUTION_PAGE_LIMIT,
        cursor,
      })

      if (response.retCode !== 0) {
        throw createError({ statusCode: 400, statusMessage: response.retMsg })
      }

      const trades = (response.result?.list ?? []) as BybitExecution[]
      if (trades.length > 0) {
        allTrades.push(...trades)
      }

      const nextCursor = response.result?.nextPageCursor || undefined
      cursor = nextCursor && !seenCursors.has(nextCursor) ? nextCursor : undefined
      if (cursor) {
        seenCursors.add(cursor)
        await new Promise(resolve => setTimeout(resolve, BYBIT_PAGE_DELAY_MS))
      }
    } while (cursor)

    currentEndTime = currentStartTime
    if (currentEndTime > startTimestamp) {
      await new Promise(resolve => setTimeout(resolve, BYBIT_PAGE_DELAY_MS))
    }
  }

  return allTrades
}

const QUOTE_CURRENCIES = new Set(['USDT', 'USDC', 'USD', 'EUR', 'DAI', 'USDE'])

export function mapExecutionsToTrades(rawTrades: BybitExecution[]): TradeData[] {
  return rawTrades.map((t) => {
    const rawQty = parseFloat(t.execQty)
    const rawValue = parseFloat(t.execValue)
    const rawFee = Math.abs(parseFloat(t.execFee) || 0)
    const feeCurrency = t.feeCurrency?.trim().toUpperCase()
    const isQuoteFee = feeCurrency ? QUOTE_CURRENCIES.has(feeCurrency) : t.side === 'Sell'

    let qty = rawQty
    let amount = rawValue

    if (t.side === 'Buy') {
      if (isQuoteFee) {
        // Fee paid in quote currency (e.g., USDT) increases effective USDT cost
        amount = rawValue + rawFee
      } else if (rawFee > 0 && rawFee < rawQty) {
        // Standard Bybit spot Buy: fee is deducted from bought base coin qty
        qty = rawQty - rawFee
      }
    } else if (isQuoteFee) {
      // Standard Bybit spot Sell: fee is deducted from received quote proceeds
      amount = Math.max(0, rawValue - rawFee)
    }

    return {
      id: t.execId,
      orderId: t.orderId,
      orderLinkId: t.orderLinkId || undefined,
      type: t.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
      price: parseFloat(t.execPrice),
      qty,
      amount,
      timestamp: parseInt(t.execTime, 10),
    }
  })
}

export const mergeUniqueTrades = (existing: TradeData[], incoming: TradeData[], cutoffMs: number): TradeData[] => {
  const byId = new Map<string, TradeData>()
  for (const item of existing) {
    if (item.timestamp >= cutoffMs) byId.set(item.id, item)
  }
  for (const item of incoming) {
    if (item.timestamp >= cutoffMs) byId.set(item.id, item)
  }
  return [...byId.values()].sort((a, b) => b.timestamp - a.timestamp)
}

/**
 * Invalidates the short fresh-TTL for a symbol after order execution so the next
 * history read performs an immediate incremental delta fetch from Bybit.
 */
export const invalidateTradeHistoryCache = (symbol: string) => {
  const normalized = symbol.trim().toUpperCase()
  const entry = readDiskCache(normalized)
  if (!entry) return
  entry.lastFetchedAt = Math.max(1, Math.min(entry.lastFetchedAt, Date.now() - CACHE_FRESH_TTL_MS - 1_000))
  memoryCache.set(normalized, entry)
}

/**
 * Fetches trade history using a persistent incremental cache.
 * First request loads the full requested window (e.g. 180d); subsequent requests only fetch
 * newly arrived executions since the last fetch.
 */
export async function getCachedTradeHistory(
  client: BybitRestClient,
  symbol: string,
  daysBack: number,
  forceRefresh = false
): Promise<TradeData[]> {
  const normalizedSymbol = symbol.trim().toUpperCase()
  const now = Date.now()
  const requestedStartMs = now - daysBack * MS_PER_DAY
  const cached = readDiskCache(normalizedSymbol)

  if (
    !forceRefresh
    && cached
    && cached.coveredDays >= daysBack
    && now - cached.lastFetchedAt < CACHE_FRESH_TTL_MS
  ) {
    return cached.trades.filter(t => t.timestamp >= requestedStartMs)
  }

  const inflightKey = `${normalizedSymbol}:${daysBack}`
  const existingFlight = inFlightFetches.get(inflightKey)
  if (existingFlight) return existingFlight

  const task = (async () => {
    try {
      let mergedTrades: TradeData[]
      let coveredFromMs = requestedStartMs
      let coveredDays = daysBack

      if (cached && cached.coveredDays >= daysBack && cached.lastFetchedAt > 0) {
        // Fast incremental fetch: only pull executions since last fetch (with 5m overlap)
        const deltaStart = Math.max(requestedStartMs, cached.lastFetchedAt - INCREMENTAL_OVERLAP_MS)
        const deltaRaw = await fetchExecutionsRange(client, normalizedSymbol, deltaStart, now)
        const deltaTrades = mapExecutionsToTrades(deltaRaw)
        const retentionCutoff = now - Math.max(cached.coveredDays, daysBack) * MS_PER_DAY
        mergedTrades = mergeUniqueTrades(cached.trades, deltaTrades, retentionCutoff)
        coveredDays = Math.max(cached.coveredDays, daysBack)
        coveredFromMs = retentionCutoff
      } else {
        // Initial full backfill for this window
        const fullRaw = await fetchExecutionsRange(client, normalizedSymbol, requestedStartMs, now)
        const fullTrades = mapExecutionsToTrades(fullRaw)
        mergedTrades = mergeUniqueTrades(cached?.trades ?? [], fullTrades, requestedStartMs)
      }

      writeDiskCache({
        symbol: normalizedSymbol,
        coveredDays,
        coveredFromMs,
        lastFetchedAt: now,
        trades: mergedTrades,
      })

      return mergedTrades.filter(t => t.timestamp >= requestedStartMs)
    } finally {
      inFlightFetches.delete(inflightKey)
    }
  })()

  inFlightFetches.set(inflightKey, task)
  return task
}
