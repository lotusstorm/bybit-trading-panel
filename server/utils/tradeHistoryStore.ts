import fs from 'node:fs'
import path from 'node:path'
import type { IServerExchange } from '~/server/exchanges/types'
import type { ExchangeId, TradeData } from '~/types'
import { MS_PER_DAY } from '~/utils/constants'

const INCREMENTAL_OVERLAP_MS = 5 * 60_000
const CACHE_FRESH_TTL_MS = 3 * 60_000
const CACHE_DIR = path.join(process.cwd(), '.data', 'executions-cache')
const DEFAULT_EXCHANGE_ID: ExchangeId = 'bybit'

type TradeHistoryExchangePort = Pick<IServerExchange, 'id' | 'fetchTradeHistoryRange'> & { storageId?: string }

interface SymbolExecutionCache {
  symbol: string
  coveredDays: number
  coveredFromMs: number
  lastFetchedAt: number
  trades: TradeData[]
}

const MAX_MEMORY_SYMBOLS = 20
const MAX_INVALIDATION_KEYS = 100
const memoryCache = new Map<string, SymbolExecutionCache>()
const inFlightFetches = new Map<string, Promise<TradeData[]>>()
const invalidationVersions = new Map<string, number>()

const bumpInvalidationVersion = (cacheKey: string) => {
  const next = (invalidationVersions.get(cacheKey) ?? 0) + 1
  invalidationVersions.delete(cacheKey)
  invalidationVersions.set(cacheKey, next)
  while (invalidationVersions.size > MAX_INVALIDATION_KEYS) {
    const oldest = invalidationVersions.keys().next().value
    if (oldest === undefined) break
    invalidationVersions.delete(oldest)
  }
}

const normalizeExchangeKey = (exchangeId?: ExchangeId) => {
  const cleaned = (exchangeId || DEFAULT_EXCHANGE_ID).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  return cleaned || DEFAULT_EXCHANGE_ID
}

const getCacheKey = (symbol: string, exchangeId?: ExchangeId) => {
  return `${normalizeExchangeKey(exchangeId)}:${symbol.trim().toUpperCase()}`
}

export const tradeHistoryVersion = (symbol: string, scope: string) =>
  invalidationVersions.get(getCacheKey(symbol, scope)) ?? 0

const setMemoryCache = (cacheKey: string, entry: SymbolExecutionCache) => {
  memoryCache.delete(cacheKey)
  memoryCache.set(cacheKey, entry)
  while (memoryCache.size > MAX_MEMORY_SYMBOLS) {
    const oldest = memoryCache.keys().next().value
    if (oldest === undefined) break
    memoryCache.delete(oldest)
  }
}

const getCacheFilePath = (symbol: string, exchangeId?: ExchangeId) => {
  const safeSymbol = symbol.replace(/[^A-Z0-9_-]/gi, '').toUpperCase()
  const ex = normalizeExchangeKey(exchangeId)
  // Legacy path is never selected by a scoped adapter.
  return ex === DEFAULT_EXCHANGE_ID
    ? path.join(CACHE_DIR, `${safeSymbol}.json`)
    : path.join(CACHE_DIR, ex, `${safeSymbol}.json`)
}

const readDiskCache = (symbol: string, exchangeId?: ExchangeId): SymbolExecutionCache | null => {
  const cacheKey = getCacheKey(symbol, exchangeId)
  const mem = memoryCache.get(cacheKey)
  if (mem) {
    setMemoryCache(cacheKey, mem)
    return mem
  }

  try {
    const file = getCacheFilePath(symbol, exchangeId)
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as SymbolExecutionCache
      if (parsed && Array.isArray(parsed.trades)) {
        setMemoryCache(cacheKey, parsed)
        return parsed
      }
    }
  } catch (error) {
    console.error(`[executions-cache] Failed reading cache for ${cacheKey}:`, error)
  }
  return null
}

const writeDiskCache = (entry: SymbolExecutionCache, exchangeId?: ExchangeId) => {
  const cacheKey = getCacheKey(entry.symbol, exchangeId)
  setMemoryCache(cacheKey, entry)
  let tmp = ''
  try {
    const file = getCacheFilePath(entry.symbol, exchangeId)
    const dir = path.dirname(file)
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(entry), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (error) {
    if (tmp) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* ignore cleanup error */ }
    }
    console.error(`[executions-cache] Failed writing cache for ${cacheKey}:`, error)
  }
}

export const mergeUniqueTrades = (existing: TradeData[], incoming: TradeData[], cutoffMs = 0): TradeData[] => {
  const byId = new Map<string, TradeData>()
  for (const item of existing) {
    if (cutoffMs <= 0 || item.timestamp >= cutoffMs) byId.set(item.id, item)
  }
  for (const item of incoming) {
    if (cutoffMs <= 0 || item.timestamp >= cutoffMs) byId.set(item.id, item)
  }
  return [...byId.values()].sort((a, b) => b.timestamp - a.timestamp)
}

interface ExecutionFetchPlan {
  ranges: Array<{ start: number; end: number }>
  isFreshHit: boolean
}

/**
 * Computes the minimal missing [start, end] time ranges needed from the active exchange.
 * Past executions are immutable, so we only backfill an older gap (when extending the window)
 * and/or fetch the forward delta since lastFetchedAt.
 */
export const planExecutionFetchRanges = ({
  cached,
  requestedStartMs,
  now,
  forceRefresh = false,
  freshTtlMs = CACHE_FRESH_TTL_MS,
  overlapMs = INCREMENTAL_OVERLAP_MS,
}: {
  cached: { coveredFromMs: number; lastFetchedAt: number } | null
  requestedStartMs: number
  now: number
  forceRefresh?: boolean
  freshTtlMs?: number
  overlapMs?: number
}): ExecutionFetchPlan => {
  if (!cached || cached.lastFetchedAt <= 0 || cached.coveredFromMs <= 0) {
    return {
      ranges: [{ start: requestedStartMs, end: now }],
      isFreshHit: false,
    }
  }

  const ranges: Array<{ start: number; end: number }> = []
  const needsOlderBackfill = requestedStartMs < cached.coveredFromMs
  const needsForwardDelta = forceRefresh || (now - cached.lastFetchedAt >= freshTtlMs)

  if (needsOlderBackfill) {
    ranges.push({
      start: requestedStartMs,
      end: Math.min(now, cached.coveredFromMs + overlapMs),
    })
  }

  if (needsForwardDelta) {
    const deltaStart = Math.max(
      now - 730 * MS_PER_DAY + 3_600_000,
      Math.min(requestedStartMs, cached.coveredFromMs),
      cached.lastFetchedAt - overlapMs
    )
    if (deltaStart < now) {
      ranges.push({
        start: deltaStart,
        end: now,
      })
    }
  }

  return {
    ranges,
    isFreshHit: ranges.length === 0,
  }
}

/**
 * Invalidates the short fresh-TTL for a symbol after order execution so the next
 * history read performs an immediate incremental delta fetch from the exchange.
 */
export const invalidateTradeHistoryCache = (symbol: string, exchangeId?: ExchangeId) => {
  const normalized = symbol.trim().toUpperCase()
  const cacheKey = getCacheKey(normalized, exchangeId)
  bumpInvalidationVersion(cacheKey)
  const entry = readDiskCache(normalized, exchangeId)
  if (!entry) return
  entry.lastFetchedAt = Math.max(1, Math.min(entry.lastFetchedAt, Date.now() - CACHE_FRESH_TTL_MS - 1_000))
  writeDiskCache(entry, exchangeId)
}

/**
 * Fetches trade history using a persistent, exchange-agnostic incremental cache.
 * First request loads the full requested window (e.g. 180d); subsequent requests only fetch
 * newly arrived executions since the last fetch.
 */
export async function getCachedTradeHistory(
  exchange: TradeHistoryExchangePort,
  symbol: string,
  daysBack: number,
  forceRefresh = false
): Promise<TradeData[]> {
  const normalizedSymbol = symbol.trim().toUpperCase()
  const exchangeId = exchange.storageId ?? exchange.id
  const now = Date.now()
  const requestedStartMs = now - daysBack * MS_PER_DAY
  const cached = readDiskCache(normalizedSymbol, exchangeId)

  const plan = planExecutionFetchRanges({
    cached,
    requestedStartMs,
    now,
    forceRefresh,
  })

  if (plan.isFreshHit && cached) {
    return cached.trades.filter(t => t.timestamp >= requestedStartMs)
  }

  const inflightKey = `${normalizeExchangeKey(exchangeId)}:${normalizedSymbol}:${daysBack}:${forceRefresh ? '1' : '0'}`
  const existingFlight = inFlightFetches.get(inflightKey)
  if (existingFlight) {
    if (!forceRefresh) return existingFlight
    await existingFlight
    return getCachedTradeHistory(exchange, symbol, daysBack, true)
  }

  const cacheKey = getCacheKey(normalizedSymbol, exchangeId)
  const startInvalidationVersion = invalidationVersions.get(cacheKey) ?? 0

  const task = (async () => {
    try {
      const fetchedTrades: TradeData[] = []
      for (const range of plan.ranges) {
        const chunk = await exchange.fetchTradeHistoryRange(normalizedSymbol, range.start, range.end)
        if (chunk.length > 0) fetchedTrades.push(...chunk)
      }

      const latestCached = readDiskCache(normalizedSymbol, exchangeId) ?? cached
      const merged = mergeUniqueTrades(latestCached?.trades ?? [], fetchedTrades)
      const prevCoveredFrom = latestCached?.coveredFromMs ?? requestedStartMs
      const nextCoveredFrom = Math.min(prevCoveredFrom, requestedStartMs)
      const nextCoveredDays = Math.max(latestCached?.coveredDays ?? 0, daysBack)
      const invalidatedMidFlight = (invalidationVersions.get(cacheKey) ?? 0) !== startInvalidationVersion
      const nextLastFetchedAt = invalidatedMidFlight
        ? Math.max(1, now - CACHE_FRESH_TTL_MS - 1_000)
        : plan.ranges.some(range => range.end === now) ? now : cached!.lastFetchedAt

      const nextEntry: SymbolExecutionCache = {
        symbol: normalizedSymbol,
        coveredDays: nextCoveredDays,
        coveredFromMs: nextCoveredFrom,
        lastFetchedAt: nextLastFetchedAt,
        trades: merged,
      }
      writeDiskCache(nextEntry, exchangeId)

      return merged.filter(t => t.timestamp >= requestedStartMs)
    } finally {
      inFlightFetches.delete(inflightKey)
    }
  })()

  inFlightFetches.set(inflightKey, task)
  return task
}
