import fs from 'node:fs'
import path from 'node:path'
import type { ExchangeId } from '~/types'
import {
  calculateTargetPrice,
  createTriggerId,
  isQuoteBuyTrigger,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  resolveAtrPreset,
  type AtrTrailPreset,
  type ServerAutoTriggerRule,
  type ServerTriggerMode,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'

const DATA_DIR = path.join(process.cwd(), '.data')
const DEFAULT_EXCHANGE_ID: ExchangeId = 'bybit'

const cacheByExchange = new Map<string, ServerAutoTriggerRule[]>()
const deferredTimerByExchange = new Map<string, ReturnType<typeof setTimeout>>()
const mutationListeners = new Set<() => void>()
const executingTriggerIds = new Set<string>()
const MAX_LIVE_PRICE_ENTRIES = 250
const latestLivePriceByKey = new Map<string, { price: number; at: number }>()

export const isTriggerExecuting = (id: string): boolean => executingTriggerIds.has(id)
export const markTriggerExecuting = (id: string) => { executingTriggerIds.add(id) }
export const unmarkTriggerExecuting = (id: string) => { executingTriggerIds.delete(id) }

export const recordTriggerLivePrice = (symbol: string, price: number, exchangeId?: ExchangeId) => {
  if (!symbol || !Number.isFinite(price) || price <= 0) return
  const key = `${resolveExchangeKey(exchangeId)}:${symbol.trim().toUpperCase()}`
  latestLivePriceByKey.delete(key)
  latestLivePriceByKey.set(key, { price, at: Date.now() })
  while (latestLivePriceByKey.size > MAX_LIVE_PRICE_ENTRIES) {
    const oldest = latestLivePriceByKey.keys().next().value
    if (oldest === undefined) break
    latestLivePriceByKey.delete(oldest)
  }
}

export const getRecentTriggerLivePrice = (
  symbol: string,
  exchangeId?: ExchangeId,
  maxAgeMs = 5_000
): number => {
  if (!symbol) return 0
  const key = `${resolveExchangeKey(exchangeId)}:${symbol.trim().toUpperCase()}`
  const entry = latestLivePriceByKey.get(key)
  if (!entry || Date.now() - entry.at > maxAgeMs) return 0
  return entry.price
}

const resolveExchangeKey = (exchangeId?: ExchangeId): string => {
  let raw = exchangeId
  if (!raw && typeof useRuntimeConfig === 'function') {
    try {
      const config = useRuntimeConfig() as { exchangeProvider?: string }
      raw = config.exchangeProvider
    } catch {
      // Fallback outside Nitro request/plugin context (e.g. standalone unit tests)
    }
  }
  const cleaned = (raw || DEFAULT_EXCHANGE_ID).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  return cleaned || DEFAULT_EXCHANGE_ID
}

export const getTriggersFilePath = (exchangeId?: ExchangeId): string => {
  const key = resolveExchangeKey(exchangeId)
  // The unscoped legacy file is reserved for explicit migration.
  return key === DEFAULT_EXCHANGE_ID
    ? path.join(DATA_DIR, 'auto-triggers.json')
    : path.join(DATA_DIR, `auto-triggers-${key}.json`)
}

export const onServerTriggersMutated = (listener: () => void): (() => void) => {
  mutationListeners.add(listener)
  return () => {
    mutationListeners.delete(listener)
  }
}

const notifyMutated = () => {
  for (const listener of mutationListeners) {
    try {
      listener()
    } catch {
      // Ignore listener errors
    }
  }
}

// One-time opt-in is bound to the exact scope selected by the operator.
// Only the new watcher can consume it, after the previous worker has flushed its stops.
const migrateApprovedStore = (file: string) => {
  const approval = file + '.migrate'
  const legacy = getTriggersFilePath(DEFAULT_EXCHANGE_ID)
  if (file === legacy || fs.existsSync(file)) return
  if (!fs.existsSync(approval)) {
    if (fs.existsSync(legacy)) {
      console.warn(
        `[auto-trigger] Found unmigrated legacy store "${path.basename(legacy)}" while loading "${path.basename(file)}". `
        + `Create "${path.basename(approval)}" and restart to migrate existing rules safely.`
      )
    }
    return
  }
  const rules = JSON.parse(fs.readFileSync(legacy, 'utf8'))
  if (!Array.isArray(rules) || !rules.every(rule => rule?.id && rule.pair && rule.symbol && Array.isArray(rule.sourceOrderIds))) {
    throw new Error('Неверный формат старого файла правил')
  }
  const backup = legacy + '.bak'
  if (!fs.existsSync(backup)) fs.copyFileSync(legacy, backup, fs.constants.COPYFILE_EXCL)
  else if (!fs.readFileSync(backup).equals(fs.readFileSync(legacy))) throw new Error('Резервная копия уже существует')
  fs.renameSync(legacy, file)
  fs.unlinkSync(approval)
}

const ensureLoaded = (exchangeId?: ExchangeId): ServerAutoTriggerRule[] => {
  const key = resolveExchangeKey(exchangeId)
  const cached = cacheByExchange.get(key)
  if (cached !== undefined) return cached

  const file = getTriggersFilePath(key)
  try {
    migrateApprovedStore(file)
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const list = parsed.filter(
          (item): item is ServerAutoTriggerRule => Boolean(
            item
            && typeof item === 'object'
            && typeof (item as ServerAutoTriggerRule).id === 'string'
            && typeof (item as ServerAutoTriggerRule).pair === 'string'
            && typeof (item as ServerAutoTriggerRule).symbol === 'string'
          )
        )
        cacheByExchange.set(key, list)
        return list
      }
      throw new Error('Invalid trigger store format')
    }
  } catch (error) {
    throw new Error('Не удалось прочитать файл триггеров', { cause: error })
  }

  const empty: ServerAutoTriggerRule[] = []
  cacheByExchange.set(key, empty)
  return empty
}

const writeDiskNow = (key: string, rules: ServerAutoTriggerRule[]) => {
  let tmpFile = ''
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true })
    }
    const targetFile = getTriggersFilePath(key)
    tmpFile = `${targetFile}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmpFile, JSON.stringify(rules, null, 2), { mode: 0o600 })
    fs.renameSync(tmpFile, targetFile)
  } catch (error) {
    if (tmpFile) {
      try { fs.rmSync(tmpFile, { force: true }) } catch { /* ignore */ }
    }
    throw new Error('Не удалось записать файл триггеров', { cause: error })
  }
}

const persist = (key: string, rules: ServerAutoTriggerRule[], deferMs = 0) => {
  if (deferMs > 0) {
    cacheByExchange.set(key, rules)
    if (!deferredTimerByExchange.has(key)) {
      const timer = setTimeout(() => {
        deferredTimerByExchange.delete(key)
        const latest = cacheByExchange.get(key)
        if (latest) {
          try {
            writeDiskNow(key, latest)
          } catch {
            console.error('[auto-trigger] Не удалось сохранить стопы, повтор через 5 секунд')
            persist(key, latest, 5000)
          }
        }
      }, deferMs)
      timer.unref?.()
      deferredTimerByExchange.set(key, timer)
    }
    return
  }
  writeDiskNow(key, rules)
  cacheByExchange.set(key, rules)
  const existingTimer = deferredTimerByExchange.get(key)
  if (existingTimer) {
    clearTimeout(existingTimer)
    deferredTimerByExchange.delete(key)
  }
}

export const flushServerTriggersStore = () => {
  for (const [key, timer] of deferredTimerByExchange.entries()) {
    clearTimeout(timer)
    deferredTimerByExchange.delete(key)
    const rules = cacheByExchange.get(key)
    if (rules) writeDiskNow(key, rules)
  }
}

export const listServerTriggers = (pair?: string, exchangeId?: ExchangeId): ServerAutoTriggerRule[] => {
  const all = ensureLoaded(exchangeId)
  if (!pair) return [...all]
  const normalized = pair.trim().toUpperCase()
  return all.filter(rule => rule.pair.toUpperCase() === normalized)
}

export const listActiveServerTriggers = (exchangeId?: ExchangeId): ServerAutoTriggerRule[] => {
  return ensureLoaded(exchangeId).filter(rule => rule.status === 'active')
}

export const getServerTriggerById = (id: string, exchangeId?: ExchangeId): ServerAutoTriggerRule | null => {
  const targetId = id.trim()
  if (!targetId) return null
  return ensureLoaded(exchangeId).find(rule => rule.id === targetId) ?? null
}

export const getActiveServerTrigger = (id: string, exchangeId?: ExchangeId): ServerAutoTriggerRule | null => {
  return ensureLoaded(exchangeId).find(rule => rule.id === id && rule.status === 'active') ?? null
}

export const upsertServerTrigger = (input: {
  id?: string
  exchangeId?: ExchangeId
  pair: string
  blockId: string
  sourceOrderIds: string[]
  mode: ServerTriggerMode
  entryPrice: number
  qty: number
  blockQty?: number
  quoteAmount?: number
  profitPct: number
  targetPrice?: number
  trailPct?: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  atrValue?: number
  atrPct?: number
  antiKnifeActive?: boolean
}): ServerAutoTriggerRule => {
  const key = resolveExchangeKey(input.exchangeId)
  const pair = input.pair.trim().toUpperCase()
  const symbol = pair.replace('/', '')
  const current = ensureLoaded(key)
  const existingItem = input.id ? current.find(item => item.id === input.id) : undefined
  const isBuy = input.mode === 'trailing_buy'
  const isTrailing = input.mode === 'trailing' || isBuy
  const id = input.id?.trim() || createTriggerId(pair, input.blockId, input.mode)
  const targetPrice = isBuy
    ? (input.targetPrice && input.targetPrice > 0 ? input.targetPrice : input.entryPrice)
    : (input.targetPrice ?? calculateTargetPrice(input.entryPrice, input.profitPct))
  const rawTrail = Number(input.trailPct)
  const clampedTrail = Math.max(MIN_TRAIL_PCT, Math.min(MAX_TRAIL_PCT, Number.isFinite(rawTrail) && rawTrail > 0 ? rawTrail : 1.5))
  const trailPct = isTrailing
    ? Math.round(clampedTrail * 100) / 100
    : 0
  const now = Date.now()

  const resolvedStrategy: TrailStrategy | undefined = isTrailing
    ? (input.trailStrategy ?? existingItem?.trailStrategy ?? 'fixed')
    : undefined
  const isAtr = resolvedStrategy === 'atr'
  const resolvedAtrPreset = isAtr ? resolveAtrPreset(input.atrPreset ?? existingItem?.atrPreset) : undefined
  const resolvedAtrValue = isAtr
    ? (input.atrValue && Number.isFinite(input.atrValue) && input.atrValue > 0 ? input.atrValue : existingItem?.atrValue)
    : undefined
  const resolvedAtrPct = isAtr
    ? (input.atrPct && Number.isFinite(input.atrPct) && input.atrPct > 0 ? input.atrPct : existingItem?.atrPct)
    : undefined
  const resolvedAntiKnife = isAtr && isBuy
    ? (input.antiKnifeActive !== undefined ? Boolean(input.antiKnifeActive) : Boolean(existingItem?.antiKnifeActive))
    : undefined

  const isQuoteBuy = isQuoteBuyTrigger({ mode: input.mode, quoteAmount: input.quoteAmount })
  const normalizedBlockQty = !isBuy && input.blockQty && Number.isFinite(input.blockQty) && input.blockQty > 0
    ? input.blockQty
    : existingItem?.blockQty
  const rule: ServerAutoTriggerRule = {
    id,
    pair,
    symbol,
    side: isBuy ? 'buy' : 'sell',
    blockId: input.blockId,
    sourceOrderIds: isBuy ? [] : [...new Set(input.sourceOrderIds.filter(Boolean))],
    mode: input.mode,
    entryPrice: isBuy ? targetPrice : input.entryPrice,
    qty: isBuy ? (isQuoteBuy ? 0 : input.qty) : input.qty,
    blockQty: isBuy ? undefined : normalizedBlockQty,
    quoteAmount: isQuoteBuy ? input.quoteAmount : undefined,
    profitPct: isBuy ? 0 : input.profitPct,
    targetPrice,
    trailPct,
    trailStrategy: resolvedStrategy,
    atrPreset: resolvedAtrPreset,
    atrValue: resolvedAtrValue,
    atrPct: resolvedAtrPct,
    antiKnifeActive: resolvedAntiKnife,
    breachStartedAt: 0,
    armed: false,
    highWater: 0,
    lowWater: isBuy ? 0 : undefined,
    trailStopPrice: 0,
    status: 'active',
    createdAt: existingItem?.createdAt ?? now,
    updatedAt: now,
  }

  const others = current.filter(item => item.id !== id)
  persist(key, [rule, ...others])
  notifyMutated()
  return rule
}

export const saveServerTrigger = (
  updated: ServerAutoTriggerRule,
  options?: { deferPersistMs?: number; exchangeId?: ExchangeId }
): boolean => {
  const key = resolveExchangeKey(options?.exchangeId)
  const current = ensureLoaded(key)
  if (!current.some(item => item.id === updated.id)) return false
  const list = current.map(item => (item.id === updated.id ? updated : item))
  persist(key, list, options?.deferPersistMs ?? 0)
  if (!options?.deferPersistMs) {
    notifyMutated()
  }
  return true
}

export const applySiblingTriggerReconciliation = (
  toCancelIds: string[],
  toUpdate: ServerAutoTriggerRule[],
  exchangeId?: ExchangeId
): boolean => {
  if (toCancelIds.length === 0 && toUpdate.length === 0) return false
  const key = resolveExchangeKey(exchangeId)
  const current = ensureLoaded(key)
  const cancelSet = new Set(toCancelIds)
  const updateMap = new Map(toUpdate.map(rule => [rule.id, rule]))

  let changed = false
  const next: ServerAutoTriggerRule[] = []
  for (const item of current) {
    if (cancelSet.has(item.id)) {
      changed = true
      continue
    }
    const replacement = updateMap.get(item.id)
    if (replacement) {
      changed = true
      next.push(replacement)
      continue
    }
    next.push(item)
  }

  if (!changed) return false
  persist(key, next)
  notifyMutated()
  return true
}

export const beginPendingOrder = (rule: ServerAutoTriggerRule, scope: string) => {
  const current = ensureLoaded(scope)
  if (rule.status !== 'pending' || !rule.orderLinkId) throw new Error('Missing pending order identifier')
  if (rule.manual) {
    if (current.some(item => item.id === rule.id)) throw new Error('Duplicate submission')
    persist(scope, [rule, ...current])
  } else {
    const previous = current.find(item => item.id === rule.id)
    if (previous?.status !== 'active' || previous.updatedAt !== rule.updatedAt) return false
    persist(scope, current.map(item => item === previous ? rule : item))
  }
  notifyMutated()
  return true
}

export const releaseOpenLimit = (rule: ServerAutoTriggerRule, scope: string) => {
  const current = ensureLoaded(scope)
  if (!rule.limitPrice || rule.status !== 'pending' || !current.includes(rule) || isTriggerExecuting(rule.id)) return false
  persist(scope, current.filter(item => item !== rule))
  notifyMutated()
  return true
}

export const removeServerTriggersByIds = (ids: string[], exchangeId?: ExchangeId): boolean => {
  const key = resolveExchangeKey(exchangeId)
  const current = ensureLoaded(key)
  const selected = new Set(ids)
  const matches = current.filter(item => selected.has(item.id))
  if (matches.length !== selected.size || matches.length === 0
    || matches.some(item => item.status === 'pending' || item.status === 'triggered' || isTriggerExecuting(item.id))) return false
  persist(key, current.filter(item => !selected.has(item.id)))
  notifyMutated()
  return true
}

export const removeServerTriggerById = (id: string, exchangeId?: ExchangeId) =>
  removeServerTriggersByIds([id.trim()], exchangeId)

export const clearFinishedServerTriggers = (
  pair?: string,
  exchangeId?: ExchangeId,
  onlyIds?: string[]
) => {
  const key = resolveExchangeKey(exchangeId)
  const current = ensureLoaded(key)
  const normalized = pair?.trim().toUpperCase()
  const idSet = onlyIds && onlyIds.length > 0 ? new Set(onlyIds) : null
  const now = Date.now()
  const next = current.map(item => {
    if (item.status === 'triggered' && item.orderId && (!normalized || item.pair === normalized)
      && (!idSet || idSet.has(item.id))) return { ...item, acknowledged: true }
    return item
  }).filter((item) => {
    if (item.acknowledged) return now - item.updatedAt < 180_000
    if (item.status === 'active' || item.status === 'pending') return true
    if (normalized && item.pair.toUpperCase() !== normalized) return true
    if (idSet && !idSet.has(item.id)) return true
    return false
  })
  if (next.length !== current.length || next.some((item, i) => item !== current[i])) persist(key, next)
}
