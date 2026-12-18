import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

const MAX_SCOPES = 20
const MAX_ENTRIES_PER_SCOPE = 500
const cacheByScope = new Map<string, Map<string, string[]>>()
const missingLegacyByScope = new Map<string, Set<string>>()

const scopeDir = (scope: string) => path.join(process.cwd(), '.data', 'sell-sources', scope)
const storePath = (scope: string) => path.join(scopeDir(scope), 'index.json')
const legacyPath = (scope: string, orderLinkId: string) =>
  path.join(scopeDir(scope), createHash('sha256').update(orderLinkId).digest('hex') + '.json')

const setScopeCache = (scope: string, map: Map<string, string[]>) => {
  if (cacheByScope.has(scope)) cacheByScope.delete(scope)
  cacheByScope.set(scope, map)
  while (cacheByScope.size > MAX_SCOPES) {
    const oldest = cacheByScope.keys().next().value
    if (oldest === undefined) break
    cacheByScope.delete(oldest)
    missingLegacyByScope.delete(oldest)
  }
}

const getMissingSet = (scope: string): Set<string> => {
  let set = missingLegacyByScope.get(scope)
  if (!set) {
    set = new Set<string>()
    missingLegacyByScope.set(scope, set)
  }
  return set
}

const loadScopeMap = (scope: string): Map<string, string[]> => {
  const cached = cacheByScope.get(scope)
  if (cached) return cached

  const map = new Map<string, string[]>()
  const file = storePath(scope)
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (Array.isArray(v) && v.every(item => typeof item === 'string')) {
            map.set(k, v)
          }
        }
      }
    }
  } catch (error) {
    console.warn(`[sell-sources] Failed reading store for ${scope}:`, error)
  }
  setScopeCache(scope, map)
  return map
}

const persistScopeMap = (scope: string, map: Map<string, string[]>) => {
  const file = storePath(scope)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

// Persist before submit so late, split and offline executions keep their original source lots.
export const rememberSellSources = (scope: string, orderLinkId: string, sources: string[]) => {
  if (sources.length < 2) return
  const map = loadScopeMap(scope)
  if (map.get(orderLinkId)) throw new Error('Повторный идентификатор заявки')
  const next = new Map(map)
  next.set(orderLinkId, [...sources])
  while (next.size > MAX_ENTRIES_PER_SCOPE) {
    const oldest = next.keys().next().value
    if (oldest === undefined) break
    next.delete(oldest)
  }
  persistScopeMap(scope, next)
  setScopeCache(scope, next)
  missingLegacyByScope.get(scope)?.delete(orderLinkId)
}

export const attachSellSources = <T extends { orderLinkId?: string }>(scope: string, trades: T[]): T[] => {
  const map = loadScopeMap(scope)
  const missing = getMissingSet(scope)
  return trades.map((trade) => {
    const key = trade.orderLinkId
    if (!key?.startsWith('mrg_')) return trade
    if (!map.has(key) && !missing.has(key)) {
      // One-time read-through fallback for legacy per-order files created prior to index.json
      let loaded: string[] | null = null
      const oldFile = legacyPath(scope, key)
      if (fs.existsSync(oldFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(oldFile, 'utf8'))
          if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) {
            loaded = parsed
          }
        } catch (error) {
          console.warn(`[sell-sources] Ignoring corrupted legacy file for ${scope}:`, error)
        }
      }
      if (loaded) {
        map.set(key, loaded)
        while (map.size > MAX_ENTRIES_PER_SCOPE) {
          const oldest = map.keys().next().value
          if (oldest === undefined) break
          map.delete(oldest)
        }
      } else {
        missing.add(key)
        while (missing.size > MAX_ENTRIES_PER_SCOPE) {
          const oldest = missing.values().next().value
          if (oldest === undefined) break
          missing.delete(oldest)
        }
      }
    }
    const sources = map.get(key)
    return sources ? { ...trade, sourceOrderIds: sources } : trade
  })
}
