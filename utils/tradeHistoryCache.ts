import type { TradeData } from '~/types'
import { normalizeLegacyPair } from '~/utils/constants'

const DB_NAME = 'bybit_trading_panel_cache'
const STORE_NAME = 'trade_history'
const DB_VERSION = 1

interface StoredTradeHistoryEntry {
  pair: string
  updatedAt: number
  trades: TradeData[]
}

const MAX_MEMORY_PAIRS = 12
const memoryByPair = new Map<string, TradeData[]>()
let dbPromise: Promise<IDBDatabase | null> | null = null

const setMemoryCache = (key: string, trades: TradeData[]) => {
  memoryByPair.delete(key)
  memoryByPair.set(key, trades)
  while (memoryByPair.size > MAX_MEMORY_PAIRS) {
    const oldestKey = memoryByPair.keys().next().value
    if (oldestKey === undefined) break
    memoryByPair.delete(oldestKey)
  }
}

const openCacheDb = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'pair' })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onclose = () => { dbPromise = null }
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        dbPromise = null
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

const toPlainTrade = (trade: TradeData): TradeData => ({
  id: trade.id,
  sourceOrderIds: trade.sourceOrderIds,
  orderId: trade.orderId,
  orderLinkId: trade.orderLinkId,
  type: trade.type,
  price: trade.price,
  qty: trade.qty,
  amount: trade.amount,
  ...(trade.feeUsd !== undefined ? { feeUsd: trade.feeUsd } : {}),
  timestamp: trade.timestamp,
})

const toCacheKey = (pair: string, exchangeId = 'bybit') => {
  const normalizedEx = exchangeId.trim().toLowerCase() || 'bybit'
  const canonicalPair = normalizeLegacyPair(pair, normalizedEx)
  return normalizedEx === 'bybit' ? canonicalPair : `${normalizedEx}:${canonicalPair}`
}

export const getCachedPairTradesSync = (pair: string, exchangeId = 'bybit'): TradeData[] | null => {
  const key = toCacheKey(pair, exchangeId)
  const hit = memoryByPair.get(key)
  if (!hit) return null
  setMemoryCache(key, hit)
  return hit
}

export const loadCachedPairTrades = async (pair: string, exchangeId = 'bybit'): Promise<TradeData[] | null> => {
  const key = toCacheKey(pair, exchangeId)
  const mem = memoryByPair.get(key)
  if (mem) {
    setMemoryCache(key, mem)
    return mem
  }

  const db = await openCacheDb()
  if (!db) return null

  return await new Promise<TradeData[] | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly')
      const req = tx.objectStore(STORE_NAME).get(key)
      req.onsuccess = () => {
        const entry = req.result as StoredTradeHistoryEntry | undefined
        if (entry && Array.isArray(entry.trades)) {
          setMemoryCache(key, entry.trades)
          resolve(entry.trades)
        } else {
          resolve(null)
        }
      }
      req.onerror = () => resolve(null)
      tx.onabort = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export const saveCachedPairTrades = async (pair: string, trades: TradeData[], exchangeId = 'bybit'): Promise<void> => {
  const key = toCacheKey(pair, exchangeId)
  const plainTrades = trades.map(toPlainTrade)
  setMemoryCache(key, plainTrades)

  const db = await openCacheDb()
  if (!db) return

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const entry: StoredTradeHistoryEntry = {
        pair: key,
        updatedAt: Date.now(),
        trades: plainTrades,
      }
      tx.objectStore(STORE_NAME).put(entry)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}
