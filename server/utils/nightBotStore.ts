import fs from 'node:fs'
import path from 'node:path'
import type { ExchangeId } from '~/types'
import {
  computeNightModeEndsAt,
  createDefaultNightBotConfig,
  isNightModeExpired,
  NIGHT_BOT_MAX_EVENTS,
  sanitizeNightBotConfig,
  type NightBotConfig,
  type NightBotEvent,
  type NightBotState,
} from '~/utils/nightBotModel'

const DATA_DIR = path.join(process.cwd(), '.data')
const DEFAULT_EXCHANGE_ID: ExchangeId = 'bybit'
const MAX_CACHED_EXCHANGES = 20

const cacheByExchange = new Map<string, NightBotState>()
const mutationListeners = new Set<() => void>()

const resolveExchangeKey = (exchangeId?: ExchangeId): string => {
  let raw = exchangeId
  if (!raw && typeof useRuntimeConfig === 'function') {
    try {
      const config = useRuntimeConfig() as { exchangeProvider?: string }
      raw = config.exchangeProvider
    } catch {
      // Outside Nitro context (e.g. unit tests)
    }
  }
  const cleaned = (raw || DEFAULT_EXCHANGE_ID).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
  return cleaned || DEFAULT_EXCHANGE_ID
}

const resolveBaseExchangeId = (exchangeId?: ExchangeId): string => {
  const key = resolveExchangeKey(exchangeId)
  const dash = key.indexOf('-')
  return dash > 0 ? key.slice(0, dash) : key
}

export const getNightBotFilePath = (exchangeId?: ExchangeId): string => {
  const key = resolveExchangeKey(exchangeId)
  return key === DEFAULT_EXCHANGE_ID
    ? path.join(DATA_DIR, 'night-bot.json')
    : path.join(DATA_DIR, `night-bot-${key}.json`)
}

const setCache = (key: string, state: NightBotState) => {
  cacheByExchange.delete(key)
  cacheByExchange.set(key, state)
  while (cacheByExchange.size > MAX_CACHED_EXCHANGES) {
    const oldest = cacheByExchange.keys().next().value
    if (oldest === undefined) break
    cacheByExchange.delete(oldest)
  }
}

const createInitialState = (): NightBotState => ({
  enabled: false,
  startedAt: null,
  endsAt: null,
  lastCycleAt: null,
  lastError: null,
  config: createDefaultNightBotConfig(),
  events: [],
})

const sanitizeEvents = (raw: unknown): NightBotEvent[] => {
  if (!Array.isArray(raw)) return []
  const list: NightBotEvent[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const at = Number(obj.at)
    const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 240) : ''
    const kind = obj.kind === 'action' || obj.kind === 'warn' || obj.kind === 'error' ? obj.kind : 'info'
    if (!Number.isFinite(at) || at <= 0 || !text) continue
    list.push({
      at,
      ...(typeof obj.pair === 'string' && obj.pair.trim() ? { pair: obj.pair.trim().slice(0, 32) } : {}),
      kind,
      text,
    })
  }
  return list.slice(-NIGHT_BOT_MAX_EVENTS)
}

const persistState = (state: NightBotState, exchangeId?: ExchangeId) => {
  const key = resolveExchangeKey(exchangeId)
  setCache(key, state)
  const file = getNightBotFilePath(key)
  let tmp = ''
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
    tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (error) {
    if (tmp) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* ignore cleanup error */ }
    }
    console.error(`[night-bot] Failed persisting state for ${key}:`, error)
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

export const onNightBotMutated = (listener: () => void): (() => void) => {
  mutationListeners.add(listener)
  return () => {
    mutationListeners.delete(listener)
  }
}

export const getNightBotState = (exchangeId?: ExchangeId): NightBotState => {
  const key = resolveExchangeKey(exchangeId)
  const cached = cacheByExchange.get(key)
  if (cached) {
    setCache(key, cached)
    return cached
  }

  const file = getNightBotFilePath(key)
  let state = createInitialState()
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const config = sanitizeNightBotConfig(parsed.config, resolveBaseExchangeId(key))
        const startedAt = Number.isFinite(Number(parsed.startedAt)) && Number(parsed.startedAt) > 0
          ? Number(parsed.startedAt)
          : null
        const endsAt = Number.isFinite(Number(parsed.endsAt)) && Number(parsed.endsAt) > 0
          ? Number(parsed.endsAt)
          : null
        const lastCycleAt = Number.isFinite(Number(parsed.lastCycleAt)) && Number(parsed.lastCycleAt) > 0
          ? Number(parsed.lastCycleAt)
          : null
        state = {
          enabled: parsed.enabled === true,
          startedAt,
          endsAt,
          lastCycleAt,
          lastError: typeof parsed.lastError === 'string' && parsed.lastError ? parsed.lastError.slice(0, 240) : null,
          config,
          events: sanitizeEvents(parsed.events),
        }
        if (isNightModeExpired(state)) {
          state = {
            ...state,
            enabled: false,
            endsAt: null,
            events: [
              ...state.events,
              { at: Date.now(), kind: 'info' as const, text: 'Ночной режим завершён по таймеру' },
            ].slice(-NIGHT_BOT_MAX_EVENTS),
          }
          persistState(state, key)
          return state
        }
      }
    }
  } catch (error) {
    console.error(`[night-bot] Failed reading state for ${key}:`, error)
  }

  setCache(key, state)
  return state
}

export const updateNightBotConfig = (
  patch: unknown,
  exchangeId?: ExchangeId
): NightBotState => {
  const key = resolveExchangeKey(exchangeId)
  const current = getNightBotState(key)
  const nextConfig: NightBotConfig = sanitizeNightBotConfig(patch, resolveBaseExchangeId(key), current.config)
  const nextEndsAt = current.enabled && current.startedAt
    ? computeNightModeEndsAt(current.startedAt, nextConfig.durationHours)
    : current.endsAt

  let next: NightBotState = {
    ...current,
    endsAt: nextEndsAt,
    config: nextConfig,
  }
  if (isNightModeExpired(next)) {
    next = {
      ...next,
      enabled: false,
      endsAt: null,
      events: [
        ...next.events,
        { at: Date.now(), kind: 'info' as const, text: 'Ночной режим завершён по таймеру' },
      ].slice(-NIGHT_BOT_MAX_EVENTS),
    }
  }
  persistState(next, key)
  notifyMutated()
  return next
}

export const setNightBotEnabled = (
  enabled: boolean,
  exchangeId?: ExchangeId,
  reasonText?: string
): NightBotState => {
  const key = resolveExchangeKey(exchangeId)
  const current = getNightBotState(key)
  const now = Date.now()

  if (enabled) {
    const endsAt = computeNightModeEndsAt(now, current.config.durationHours)
    const durationLabel = current.config.durationHours > 0 ? `${current.config.durationHours}ч` : 'без лимита'
    const text = reasonText || `Ночной режим включён (${durationLabel}, резерв ${current.config.reserveRatioPct}%)`
    const next: NightBotState = {
      ...current,
      enabled: true,
      startedAt: now,
      endsAt,
      lastError: null,
      events: [...current.events, { at: now, kind: 'info' as const, text }].slice(-NIGHT_BOT_MAX_EVENTS),
    }
    persistState(next, key)
    notifyMutated()
    return next
  }

  const text = reasonText || 'Ночной режим остановлен'
  const next: NightBotState = {
    ...current,
    enabled: false,
    endsAt: null,
    events: current.enabled || reasonText
      ? [...current.events, { at: now, kind: 'info' as const, text }].slice(-NIGHT_BOT_MAX_EVENTS)
      : current.events,
  }
  persistState(next, key)
  notifyMutated()
  return next
}

export const clearNightBotEvents = (exchangeId?: ExchangeId): NightBotState => {
  const key = resolveExchangeKey(exchangeId)
  const current = getNightBotState(key)
  const next: NightBotState = {
    ...current,
    events: [],
  }
  persistState(next, key)
  return next
}

export const recordNightBotCycle = (
  exchangeId: ExchangeId,
  patch: { lastCycleAt?: number; lastError?: string | null; appendEvents?: NightBotEvent[] }
): NightBotState => {
  const key = resolveExchangeKey(exchangeId)
  const current = getNightBotState(key)
  const events = patch.appendEvents?.length
    ? [...current.events, ...patch.appendEvents].slice(-NIGHT_BOT_MAX_EVENTS)
    : current.events
  const next: NightBotState = {
    ...current,
    lastCycleAt: patch.lastCycleAt ?? current.lastCycleAt,
    lastError: patch.lastError !== undefined ? patch.lastError : current.lastError,
    events,
  }
  persistState(next, key)
  return next
}
