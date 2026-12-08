import fs from 'node:fs'
import path from 'node:path'
import {
  calculateTargetPrice,
  createTriggerId,
  type ServerAutoTriggerRule,
  type ServerTriggerMode,
} from '~/utils/autoTriggerMath'

const DATA_DIR = path.join(process.cwd(), '.data')
const TRIGGERS_FILE = path.join(DATA_DIR, 'auto-triggers.json')

let cache: ServerAutoTriggerRule[] | null = null
let deferredPersistTimer: ReturnType<typeof setTimeout> | undefined
const mutationListeners = new Set<() => void>()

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

const ensureLoaded = (): ServerAutoTriggerRule[] => {
  if (cache !== null) return cache

  try {
    if (fs.existsSync(TRIGGERS_FILE)) {
      const raw = fs.readFileSync(TRIGGERS_FILE, 'utf8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        cache = parsed as ServerAutoTriggerRule[]
        return cache
      }
    }
  } catch (error) {
    console.error('[auto-triggers] Failed to read triggers store:', error)
  }

  cache = []
  return cache
}

const writeDiskNow = (rules: ServerAutoTriggerRule[]) => {
  let tmpFile = ''
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true })
    }
    tmpFile = `${TRIGGERS_FILE}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmpFile, JSON.stringify(rules, null, 2), 'utf8')
    fs.renameSync(tmpFile, TRIGGERS_FILE)
  } catch (error) {
    if (tmpFile) {
      try { fs.rmSync(tmpFile, { force: true }) } catch { /* ignore */ }
    }
    console.error('[auto-triggers] Failed to persist triggers store:', error)
  }
}

const persist = (rules: ServerAutoTriggerRule[], deferMs = 0) => {
  cache = rules
  if (deferMs > 0) {
    if (!deferredPersistTimer) {
      deferredPersistTimer = setTimeout(() => {
        deferredPersistTimer = undefined
        if (cache) writeDiskNow(cache)
      }, deferMs)
      deferredPersistTimer.unref?.()
    }
    return
  }
  if (deferredPersistTimer) {
    clearTimeout(deferredPersistTimer)
    deferredPersistTimer = undefined
  }
  writeDiskNow(rules)
}

export const flushServerTriggersStore = () => {
  if (deferredPersistTimer) {
    clearTimeout(deferredPersistTimer)
    deferredPersistTimer = undefined
  }
  if (cache) writeDiskNow(cache)
}

export const listServerTriggers = (pair?: string): ServerAutoTriggerRule[] => {
  const all = ensureLoaded()
  if (!pair) return [...all]
  const normalized = pair.trim().toUpperCase()
  return all.filter(rule => rule.pair.toUpperCase() === normalized)
}

export const listActiveServerTriggers = (): ServerAutoTriggerRule[] => {
  return ensureLoaded().filter(rule => rule.status === 'active')
}

export const getActiveServerTrigger = (id: string): ServerAutoTriggerRule | null => {
  return ensureLoaded().find(rule => rule.id === id && rule.status === 'active') ?? null
}

export const upsertServerTrigger = (input: {
  id?: string
  pair: string
  blockId: string
  sourceOrderIds: string[]
  mode: ServerTriggerMode
  entryPrice: number
  qty: number
  profitPct: number
  trailPct?: number
}): ServerAutoTriggerRule => {
  const pair = input.pair.trim().toUpperCase()
  const symbol = pair.replace('/', '')
  const current = ensureLoaded()
  const existingItem = input.id ? current.find(item => item.id === input.id) : undefined
  const id = input.id?.trim() || createTriggerId(pair, input.blockId, input.mode)
  const targetPrice = calculateTargetPrice(input.entryPrice, input.profitPct)
  const trailPct = input.mode === 'trailing'
    ? Math.max(0.2, Math.min(30, Number(input.trailPct) || 1.5))
    : 0
  const now = Date.now()

  const rule: ServerAutoTriggerRule = {
    id,
    pair,
    symbol,
    blockId: input.blockId,
    sourceOrderIds: [...new Set(input.sourceOrderIds.filter(Boolean))],
    mode: input.mode,
    entryPrice: input.entryPrice,
    qty: input.qty,
    profitPct: input.profitPct,
    targetPrice,
    trailPct,
    armed: false,
    highWater: 0,
    trailStopPrice: 0,
    status: 'active',
    createdAt: existingItem?.createdAt ?? now,
    updatedAt: now,
  }

  const others = current.filter(item => item.id !== id)
  persist([rule, ...others])
  notifyMutated()
  return rule
}

export const saveServerTrigger = (
  updated: ServerAutoTriggerRule,
  options?: { deferPersistMs?: number }
) => {
  const current = ensureLoaded()
  if (!current.some(item => item.id === updated.id)) return
  const list = current.map(item => (item.id === updated.id ? updated : item))
  persist(list, options?.deferPersistMs ?? 0)
  if (!options?.deferPersistMs) {
    notifyMutated()
  }
}

export const removeServerTriggerById = (id: string): boolean => {
  const targetId = id.trim()
  if (!targetId) return false
  const current = ensureLoaded()
  const next = current.filter(item => item.id !== targetId)
  if (next.length === current.length) return false
  persist(next)
  notifyMutated()
  return true
}

export const removeServerTrigger = (pair: string, blockId: string): boolean => {
  const normalizedPair = pair.trim().toUpperCase()
  const current = ensureLoaded()
  const next = current.filter(
    item => !(item.pair.toUpperCase() === normalizedPair && item.blockId === blockId)
  )
  if (next.length === current.length) return false
  persist(next)
  notifyMutated()
  return true
}

export const clearFinishedServerTriggers = (pair?: string) => {
  const current = ensureLoaded()
  const normalized = pair?.trim().toUpperCase()
  const next = current.filter((item) => {
    if (item.status === 'active') return true
    if (normalized && item.pair.toUpperCase() !== normalized) return true
    return false
  })
  if (next.length !== current.length) persist(next)
}
