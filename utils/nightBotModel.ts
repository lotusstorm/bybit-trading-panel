import {
  planAutoCoverLegs,
  resolveAtrPreset,
  type AtrTrailPreset,
  type AutoCoverConfig,
} from '~/utils/autoTriggerMath'
import { normalizeLegacyPair } from '~/utils/constants'
import { floorQtyToStep } from '~/utils/numberFormat'

export interface NightBotPairConfig {
  enabled: boolean
  limitPct: number
  trlPct: number
  buyQuote: number
  maxActiveBuys: number
}

export interface NightBotConfig {
  durationHours: number
  intervalSec: number
  reserveRatioPct: number
  minReserveUsd: number
  maxMutationsPerHour: number
  autoCoverEnabled: boolean
  autoCoverLimitSharePct: number
  autoCoverAtrPreset: AtrTrailPreset
  slidingBuyEnabled: boolean
  buyGapPct: number
  buyTargetDropPct: number
  tailSlideDepthPct: number
  staleTailDepthPct: number
  liftGapPct: number
  liftDropPct: number
  pairs: Record<string, NightBotPairConfig>
}

export interface NightBotEvent {
  at: number
  pair?: string
  kind: 'info' | 'action' | 'warn' | 'error'
  text: string
}

export interface NightBotState {
  enabled: boolean
  startedAt: number | null
  endsAt: number | null
  lastCycleAt: number | null
  lastError: string | null
  config: NightBotConfig
  events: NightBotEvent[]
}

export const NIGHT_BOT_DURATION_PRESETS = [6, 9, 12, 0] as const
export const NIGHT_BOT_MAX_EVENTS = 60
export const NIGHT_BOT_MAX_PAIRS = 20
export const NIGHT_BOT_SELL_COOLDOWN_MS = 3 * 60_000
export const NIGHT_BOT_UNCOVERED_MIN_CYCLES = 2
export const NIGHT_BOT_BUY_ADD_COOLDOWN_MS = 20 * 60_000
export const NIGHT_BOT_BUY_NEW_SLOT_COOLDOWN_MS = 2 * 60 * 60_000
export const NIGHT_BOT_BUY_LIFT_COOLDOWN_MS = 30 * 60_000

const PAIR_KEY_RE = /^[A-Z0-9]{2,15}\/[A-Z0-9]{2,10}$/

const DEFAULT_PAIR_PRESETS: Record<string, NightBotPairConfig> = {
  'BTC/USDT': { enabled: true, limitPct: 3.0, trlPct: 5.8, buyQuote: 80, maxActiveBuys: 10 },
  'SOL/USDT': { enabled: true, limitPct: 3.5, trlPct: 6.5, buyQuote: 50, maxActiveBuys: 10 },
  'ETH/USDT': { enabled: true, limitPct: 3.5, trlPct: 6.5, buyQuote: 40, maxActiveBuys: 10 },
  'GRAM/USDT': { enabled: true, limitPct: 4.0, trlPct: 7.5, buyQuote: 40, maxActiveBuys: 10 },
}

export const createDefaultPairConfig = (pair = ''): NightBotPairConfig => {
  const key = pair.trim().toUpperCase()
  const preset = DEFAULT_PAIR_PRESETS[key]
  if (preset) return { ...preset }
  return {
    enabled: false,
    limitPct: 3.5,
    trlPct: 6.5,
    buyQuote: 40,
    maxActiveBuys: 10,
  }
}

export const createDefaultNightBotConfig = (
  pinnedPairs?: string[],
  exchangeId = 'bybit'
): NightBotConfig => {
  const pairs: Record<string, NightBotPairConfig> = {}
  if (Array.isArray(pinnedPairs)) {
    for (const rawPair of pinnedPairs) {
      if (typeof rawPair !== 'string') continue
      const canonical = normalizeLegacyPair(rawPair, exchangeId)
      if (!PAIR_KEY_RE.test(canonical)) continue
      if (!(canonical in pairs) && Object.keys(pairs).length >= NIGHT_BOT_MAX_PAIRS) break
      pairs[canonical] = createDefaultPairConfig(canonical)
    }
  } else {
    for (const [pair, cfg] of Object.entries(DEFAULT_PAIR_PRESETS)) {
      pairs[pair] = { ...cfg }
    }
  }

  return {
    durationHours: 9,
    intervalSec: 45,
    reserveRatioPct: 35,
    minReserveUsd: 200,
    maxMutationsPerHour: 24,
    autoCoverEnabled: true,
    autoCoverLimitSharePct: 60,
    autoCoverAtrPreset: 'balanced',
    slidingBuyEnabled: true,
    buyGapPct: 6,
    buyTargetDropPct: 3,
    tailSlideDepthPct: 32,
    staleTailDepthPct: 42,
    liftGapPct: 11,
    liftDropPct: 5.5,
    pairs,
  }
}

const parseFiniteNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const clampNumber = (value: unknown, fallback: number, min: number, max: number, decimals = 2): number => {
  const parsed = parseFiniteNumber(value)
  if (parsed === null) return fallback
  const clamped = Math.min(max, Math.max(min, parsed))
  const factor = 10 ** decimals
  return Math.round(clamped * factor) / factor
}

const clampInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = parseFiniteNumber(value)
  if (parsed === null) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

const sanitizeNightBotPairConfig = (
  raw: unknown,
  fallbackPair = ''
): NightBotPairConfig => {
  const defaults = createDefaultPairConfig(fallbackPair)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults
  const obj = raw as Record<string, unknown>
  const limitPct = clampNumber(obj.limitPct, defaults.limitPct, 0.5, 50, 2)
  const trlPct = clampNumber(obj.trlPct, defaults.trlPct, Math.max(0.5, limitPct), 100, 2)
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : defaults.enabled,
    limitPct,
    trlPct,
    buyQuote: clampNumber(obj.buyQuote, defaults.buyQuote, 6, 100_000, 2),
    maxActiveBuys: clampInt(obj.maxActiveBuys, defaults.maxActiveBuys, 1, 30),
  }
}

export const sanitizeNightBotConfig = (
  raw: unknown,
  exchangeId = 'bybit',
  baseConfig?: NightBotConfig
): NightBotConfig => {
  const base = baseConfig ?? createDefaultNightBotConfig()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...base,
      pairs: Object.fromEntries(Object.entries(base.pairs).map(([k, v]) => [k, { ...v }])),
    }
  }
  const obj = raw as Record<string, unknown>

  const buyGapPct = clampNumber(obj.buyGapPct, base.buyGapPct, 1, 50, 2)
  const buyTargetDropPct = clampNumber(obj.buyTargetDropPct, base.buyTargetDropPct, 0.5, Math.max(0.5, buyGapPct), 2)
  const tailSlideDepthPct = clampNumber(obj.tailSlideDepthPct, base.tailSlideDepthPct, 10, 80, 1)
  const staleTailDepthPct = clampNumber(obj.staleTailDepthPct, base.staleTailDepthPct, tailSlideDepthPct, 90, 1)
  const liftGapPct = clampNumber(obj.liftGapPct, base.liftGapPct, 3, 60, 1)
  const liftDropPct = clampNumber(obj.liftDropPct, base.liftDropPct, 1, Math.max(1, liftGapPct - 0.5), 1)

  const pairs: Record<string, NightBotPairConfig> = {}
  const rawPairs = obj.pairs && typeof obj.pairs === 'object' && !Array.isArray(obj.pairs)
    ? (obj.pairs as Record<string, unknown>)
    : null

  if (rawPairs) {
    for (const [rawKey, val] of Object.entries(rawPairs)) {
      const canonical = normalizeLegacyPair(rawKey, exchangeId)
      if (!PAIR_KEY_RE.test(canonical)) continue
      if (!(canonical in pairs) && Object.keys(pairs).length >= NIGHT_BOT_MAX_PAIRS) break
      pairs[canonical] = sanitizeNightBotPairConfig(val, canonical)
    }
  } else {
    for (const [pair, cfg] of Object.entries(base.pairs)) {
      pairs[pair] = { ...cfg }
    }
  }

  return {
    durationHours: clampNumber(obj.durationHours, base.durationHours, 0, 72, 1),
    intervalSec: clampInt(obj.intervalSec, base.intervalSec, 15, 300),
    reserveRatioPct: clampNumber(obj.reserveRatioPct, base.reserveRatioPct, 0, 90, 1),
    minReserveUsd: clampNumber(obj.minReserveUsd, base.minReserveUsd, 0, 1_000_000, 0),
    maxMutationsPerHour: clampInt(obj.maxMutationsPerHour, base.maxMutationsPerHour, 4, 100),
    autoCoverEnabled: typeof obj.autoCoverEnabled === 'boolean' ? obj.autoCoverEnabled : base.autoCoverEnabled,
    autoCoverLimitSharePct: clampInt(obj.autoCoverLimitSharePct, base.autoCoverLimitSharePct, 0, 100),
    autoCoverAtrPreset: resolveAtrPreset(obj.autoCoverAtrPreset ?? base.autoCoverAtrPreset),
    slidingBuyEnabled: typeof obj.slidingBuyEnabled === 'boolean' ? obj.slidingBuyEnabled : base.slidingBuyEnabled,
    buyGapPct,
    buyTargetDropPct,
    tailSlideDepthPct,
    staleTailDepthPct,
    liftGapPct,
    liftDropPct,
    pairs,
  }
}

export const isNightModeExpired = (state: Pick<NightBotState, 'enabled' | 'endsAt'>, now = Date.now()): boolean => {
  return Boolean(state.enabled && state.endsAt && state.endsAt > 0 && now >= state.endsAt)
}

export const computeNightModeEndsAt = (startedAt: number, durationHours: number): number | null => {
  if (!Number.isFinite(durationHours) || durationHours <= 0) return null
  return startedAt + Math.round(durationHours * 3_600_000)
}

/**
 * Detects whether any previously open SELL Limit order disappeared or shrank (partial fill),
 * signalling the runner to pause auto-cover until exchange execution history catches up.
 */
export const hasSellOrderReducedOrGone = (
  prevOrders: ReadonlyMap<string, number>,
  curOrders: ReadonlyMap<string, number>
): boolean => {
  for (const [orderId, prevQty] of prevOrders.entries()) {
    const curQty = curOrders.get(orderId)
    if (curQty === undefined || curQty < prevQty - Math.max(1e-12, prevQty * 1e-9)) {
      return true
    }
  }
  return false
}

interface PlannedBlockCover {
  limitQty: number
  limitPrice: number
  trlQty: number
  trlTarget: number
  neededMutations: number
}

/**
 * Plans auto-cover Limit + Trailing legs for a completely uncovered buy block.
 * Never touches blocks that already have any Limit or Trigger leg to prevent post-sell duplicates.
 */
export const planAutoCoverForBlock = ({
  entryPrice,
  freeQty,
  hasLimit,
  hasTrl,
  livePrice,
  limitPct,
  trlPct,
  limitSharePct,
  tickSize,
  qtyStep,
  minOrderQty,
  minOrderAmt,
  estimatedTrailPct = 1.5,
}: {
  entryPrice: number
  freeQty: number
  hasLimit: boolean
  hasTrl: boolean
  livePrice: number
  limitPct: number
  trlPct: number
  limitSharePct: number
  tickSize: string
  qtyStep: string
  minOrderQty: number
  minOrderAmt: number
  estimatedTrailPct?: number
}): PlannedBlockCover | null => {
  if (hasLimit || hasTrl) return null
  if (!(entryPrice > 0) || !(livePrice > 0)) return null

  const legs = planAutoCoverLegs({
    entryPrice,
    qty: freeQty,
    livePrice,
    config: { limitPct, trlPct, limitSharePct },
    tickSize,
    qtyStep,
    minOrderQty,
    // Keep a ~$5.50 safety floor above Bybit's $5 minOrderAmt (planAutoCoverLegs applies 1.01x buffer)
    minOrderAmt: Math.max(minOrderAmt || 5, 5.45),
    estimatedTrailPct,
  })

  const neededMutations = (legs.limitQty > 0 ? 1 : 0) + (legs.trlQty > 0 ? 1 : 0)
  if (neededMutations === 0) return null

  return {
    limitQty: legs.limitQty,
    limitPrice: legs.limitPrice,
    trlQty: legs.trlQty,
    trlTarget: legs.trlPrice,
    neededMutations,
  }
}

interface SlidingBuyRuleLike {
  id: string
  blockId: string
  targetPrice: number
  quoteAmount?: number
  armed?: boolean
  trailPct?: number
  trailStrategy?: 'fixed' | 'atr'
  atrPreset?: AtrTrailPreset
  autoCover?: AutoCoverConfig
}

type PlannedSlidingBuyAction =
  | { kind: 'walk'; rule: SlidingBuyRuleLike; targetPrice: number; quoteAmount: number }
  | { kind: 'slide'; rule: SlidingBuyRuleLike; targetPrice: number; quoteAmount: number; tailDepthPct: number }
  | { kind: 'add'; targetPrice: number; quoteAmount: number }
  | { kind: 'lift'; rule: SlidingBuyRuleLike; targetPrice: number; quoteAmount: number }

/**
 * Pure decision function for maintaining the sliding TRL BUY ladder during rallies:
 * WALK recent top slot, SLIDE deep tail (respecting reserve floor), ADD fresh slot, or LIFT stalled ladder.
 */
export const planSlidingBuyAction = ({
  livePrice,
  tickSize,
  fallingKnife,
  openBuyLimitPrices,
  activeBuyTriggers,
  availableToDeploy,
  pairConfig,
  config,
  addCooldownOk,
  newSlotCooldownOk,
  liftCooldownOk,
  recentTopBuyId,
}: {
  livePrice: number
  tickSize: string
  fallingKnife: boolean
  openBuyLimitPrices: number[]
  activeBuyTriggers: SlidingBuyRuleLike[]
  availableToDeploy: number
  pairConfig: NightBotPairConfig
  config: Pick<
    NightBotConfig,
    'buyGapPct' | 'buyTargetDropPct' | 'tailSlideDepthPct' | 'staleTailDepthPct' | 'liftGapPct' | 'liftDropPct'
  >
  addCooldownOk: boolean
  newSlotCooldownOk: boolean
  liftCooldownOk: boolean
  recentTopBuyId?: string
}): PlannedSlidingBuyAction | null => {
  if (fallingKnife || !(livePrice > 0)) return null

  const highestBuyLevel = Math.max(
    0,
    ...openBuyLimitPrices.filter(p => Number.isFinite(p) && p > 0),
    ...activeBuyTriggers.map(r => r.targetPrice).filter(p => Number.isFinite(p) && p > 0)
  )
  const gapFromTopPct = highestBuyLevel > 0 ? ((livePrice - highestBuyLevel) / livePrice) * 100 : 100

  const unarmedByPriceAsc = activeBuyTriggers
    .filter(r => !r.armed && Number(r.quoteAmount) > 0)
    .toSorted((a, b) => a.targetPrice - b.targetPrice)
  const deepestTail = unarmedByPriceAsc[0]
  const deepestDepthPct = deepestTail ? ((livePrice - deepestTail.targetPrice) / livePrice) * 100 : 0
  const canAddFresh = activeBuyTriggers.length < pairConfig.maxActiveBuys && availableToDeploy >= pairConfig.buyQuote
  const shouldSlideTail = Boolean(
    deepestTail
    && (
      deepestDepthPct > config.staleTailDepthPct
      || (!canAddFresh && deepestDepthPct > config.tailSlideDepthPct)
    )
  )

  const recentTopBuyRule = recentTopBuyId
    ? unarmedByPriceAsc.find(r => r.id === recentTopBuyId)
    : undefined

  if (addCooldownOk && gapFromTopPct >= config.buyGapPct) {
    const newTarget = floorQtyToStep(livePrice * (1 - config.buyTargetDropPct / 100), tickSize)
    if (newTarget > 0 && newTarget < livePrice) {
      if (!newSlotCooldownOk && recentTopBuyRule && newTarget > recentTopBuyRule.targetPrice) {
        return {
          kind: 'walk',
          rule: recentTopBuyRule,
          targetPrice: newTarget,
          quoteAmount: Number(recentTopBuyRule.quoteAmount),
        }
      }
      if (shouldSlideTail && deepestTail && newSlotCooldownOk) {
        const tailQuote = Number(deepestTail.quoteAmount) || 0
        const slideQuote = pairConfig.buyQuote <= tailQuote || availableToDeploy >= pairConfig.buyQuote - tailQuote
          ? pairConfig.buyQuote
          : tailQuote
        return {
          kind: 'slide',
          rule: deepestTail,
          targetPrice: newTarget,
          quoteAmount: slideQuote,
          tailDepthPct: deepestDepthPct,
        }
      }
      if (canAddFresh && newSlotCooldownOk) {
        return {
          kind: 'add',
          targetPrice: newTarget,
          quoteAmount: pairConfig.buyQuote,
        }
      }
    }
  } else if (liftCooldownOk && gapFromTopPct >= config.liftGapPct && unarmedByPriceAsc.length > 0) {
    const topRule = unarmedByPriceAsc[unarmedByPriceAsc.length - 1]
    if (topRule) {
      const liftedTarget = floorQtyToStep(livePrice * (1 - config.liftDropPct / 100), tickSize)
      if (liftedTarget > topRule.targetPrice && liftedTarget < livePrice) {
        return {
          kind: 'lift',
          rule: topRule,
          targetPrice: liftedTarget,
          quoteAmount: Number(topRule.quoteAmount),
        }
      }
    }
  }

  return null
}
