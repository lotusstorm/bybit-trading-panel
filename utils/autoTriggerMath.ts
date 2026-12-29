import type { SpotKlineCandle, SpotVolatilitySnapshot } from '~/types'
import { floorQtyToStep, getStepDecimals } from '~/utils/numberFormat'

export type ServerTriggerMode = 'auto' | 'trailing' | 'trailing_buy'
type ServerTriggerSide = 'sell' | 'buy'
type ServerTriggerStatus = 'active' | 'pending' | 'triggered' | 'failed'
export type TrailStrategy = 'fixed' | 'atr'
export type AtrTrailPreset = 'tight' | 'balanced' | 'wide'

export interface AutoCoverConfig {
  limitPct: number
  limitSharePct: number
  trlPct: number
  atrPreset?: AtrTrailPreset
}

export const DEFAULT_AUTO_COVER_CONFIG: AutoCoverConfig = {
  limitPct: 3.5,
  limitSharePct: 60,
  trlPct: 6.5,
  atrPreset: 'balanced',
}

const AUTO_COVER_MIN_PROFIT_PCT = 0.5
const AUTO_COVER_MAX_PROFIT_PCT = 500

export const ATR_PERIOD = 14
export const ATR_INTERVAL_MINUTES = 15
export const ATR_CONFIRM_DELAY_MS = 4_000
export const ATR_KNIFE_CONFIRM_DELAY_MS = 10_000
const ATR_PROFIT_TIGHTEN_CAP_PCT = 12
const ATR_HARD_STOP_EXTRA_MULT = 0.6
const ATR_HARD_STOP_FALLBACK_PCT = 0.5
const ATR_KNIFE_BODY_MULT = 2.2
const ATR_KNIFE_TWO_BAR_MULT = 2.8
const ATR_KNIFE_FORMING_MULT = 2.5
export const ATR_KNIFE_BOUNCE_MULT = 1.15

interface AtrPresetConfig {
  id: AtrTrailPreset
  label: string
  shortLabel: string
  baseMultiplier: number
  minMultiplier: number
  minPct: number
  maxPct: number
}

export const ATR_TRAIL_PRESETS: Record<AtrTrailPreset, AtrPresetConfig> = {
  tight: {
    id: 'tight',
    label: 'Узкий',
    shortLabel: 'Узк',
    baseMultiplier: 1.5,
    minMultiplier: 0.8,
    minPct: 0.35,
    maxPct: 6,
  },
  balanced: {
    id: 'balanced',
    label: 'Баланс',
    shortLabel: 'Бал',
    baseMultiplier: 2.2,
    minMultiplier: 1.1,
    minPct: 0.5,
    maxPct: 9,
  },
  wide: {
    id: 'wide',
    label: 'Широкий',
    shortLabel: 'Шир',
    baseMultiplier: 3.0,
    minMultiplier: 2.0,
    minPct: 0.8,
    maxPct: 14,
  },
}

export const ATR_PRESET_LIST: AtrPresetConfig[] = [
  ATR_TRAIL_PRESETS.tight,
  ATR_TRAIL_PRESETS.balanced,
  ATR_TRAIL_PRESETS.wide,
]

export const resolveAtrPreset = (value: unknown): AtrTrailPreset => {
  if (value === 'tight' || value === 'balanced' || value === 'wide') return value
  return 'balanced'
}

export const normalizeAutoCoverConfig = (value: unknown): AutoCoverConfig | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const readNum = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim().length > 0) ? Number(v) : Number.NaN)
  const limitPct = readNum(raw.limitPct)
  const trlPct = readNum(raw.trlPct)
  const limitSharePct = raw.limitSharePct === undefined ? DEFAULT_AUTO_COVER_CONFIG.limitSharePct : readNum(raw.limitSharePct)
  if (
    !Number.isFinite(limitPct) || limitPct < AUTO_COVER_MIN_PROFIT_PCT || limitPct > AUTO_COVER_MAX_PROFIT_PCT
    || !Number.isFinite(trlPct) || trlPct < AUTO_COVER_MIN_PROFIT_PCT || trlPct > AUTO_COVER_MAX_PROFIT_PCT
    || !Number.isFinite(limitSharePct) || limitSharePct < 0 || limitSharePct > 100
  ) {
    return undefined
  }
  return {
    limitPct: Math.round(limitPct * 100) / 100,
    limitSharePct: Math.round(limitSharePct),
    trlPct: Math.round(trlPct * 100) / 100,
    atrPreset: resolveAtrPreset(raw.atrPreset),
  }
}

const ceilPriceToTick = (price: number, tickSize?: string): number => {
  const step = Number(tickSize)
  if (!Number.isFinite(step) || step <= 0) return price
  const decimals = Math.min(18, Math.max(0, getStepDecimals(tickSize, 0)))
  const quotient = price / step
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(quotient)) * 8
  return Number((Math.ceil(quotient - epsilon) * step).toFixed(decimals))
}

export interface AutoCoverLegPlan {
  limitQty: number
  limitPrice: number
  trlQty: number
  trlPrice: number
  atrPreset: AtrTrailPreset
}

/**
 * Splits a newly filled buy quantity into a maker Limit Sell leg and a 24/7 ATR Trailing Sell leg,
 * falling back cleanly to a single full leg if either split would breach exchange minimums.
 */
export const planAutoCoverLegs = ({
  entryPrice,
  qty,
  livePrice,
  config,
  tickSize,
  qtyStep,
  minOrderQty = 0,
  minOrderAmt = 0,
  estimatedTrailPct = 1.5,
}: {
  entryPrice: number
  qty: number
  livePrice?: number
  config: AutoCoverConfig
  tickSize?: string
  qtyStep?: string
  minOrderQty?: number
  minOrderAmt?: number
  estimatedTrailPct?: number
}): AutoCoverLegPlan => {
  const atrPreset = resolveAtrPreset(config.atrPreset)
  const empty: AutoCoverLegPlan = { limitQty: 0, limitPrice: 0, trlQty: 0, trlPrice: 0, atrPreset }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(qty) || qty <= 0) return empty

  const fullQty = floorQtyToStep(qty, qtyStep)
  if (!(fullQty > 0) || (minOrderQty > 0 && fullQty < minOrderQty)) return empty

  const refLive = Number.isFinite(livePrice) && livePrice! > 0 ? livePrice! : entryPrice
  const limitPrice = ceilPriceToTick(Math.max(entryPrice * (1 + config.limitPct / 100), refLive * 1.002), tickSize)
  const trlPrice = ceilPriceToTick(Math.max(entryPrice * (1 + config.trlPct / 100), refLive * 1.005), tickSize)
  const safeTrailPct = Number.isFinite(estimatedTrailPct) && estimatedTrailPct > 0 ? Math.min(MAX_TRAIL_PCT, estimatedTrailPct) : 1.5
  const estStopPrice = trlPrice * (1 - safeTrailPct / 100)
  // Small 1% buffer above minOrderAmt prevents float boundary rejections
  const minNotional = minOrderAmt > 0 ? minOrderAmt * 1.01 : 0

  const isLimitValid = (q: number) =>
    q > 0 && (minOrderQty <= 0 || q >= minOrderQty) && (minNotional <= 0 || q * limitPrice >= minNotional)
  const isTrlValid = (q: number) =>
    q > 0
    && (minOrderQty <= 0 || q >= minOrderQty)
    && (minNotional <= 0 || (q * refLive >= minNotional && q * trlPrice >= minNotional && q * estStopPrice >= minNotional))

  if (config.limitSharePct >= 100) {
    return isLimitValid(fullQty) ? { limitQty: fullQty, limitPrice, trlQty: 0, trlPrice, atrPreset } : empty
  }
  if (config.limitSharePct <= 0) {
    return isTrlValid(fullQty) ? { limitQty: 0, limitPrice, trlQty: fullQty, trlPrice, atrPreset } : empty
  }

  const splitLimit = floorQtyToStep(fullQty * (config.limitSharePct / 100), qtyStep)
  const splitTrl = floorQtyToStep(fullQty - splitLimit, qtyStep)
  if (isLimitValid(splitLimit) && isTrlValid(splitTrl)) {
    return { limitQty: splitLimit, limitPrice, trlQty: splitTrl, trlPrice, atrPreset }
  }
  if (isLimitValid(fullQty)) {
    return { limitQty: fullQty, limitPrice, trlQty: 0, trlPrice, atrPreset }
  }
  return empty
}

export interface ServerAutoTriggerRule {
  id: string
  pair: string
  symbol: string
  side?: ServerTriggerSide
  blockId: string
  sourceOrderIds: string[]
  mode: ServerTriggerMode
  entryPrice: number
  qty: number
  blockQty?: number
  quoteAmount?: number
  profitPct: number
  targetPrice: number
  trailPct: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
  atrValue?: number
  atrPct?: number
  antiKnifeActive?: boolean
  autoCover?: AutoCoverConfig
  breachStartedAt?: number
  armed: boolean
  highWater: number
  lowWater?: number
  trailStopPrice: number
  status: ServerTriggerStatus
  lastError?: string
  triggeredPrice?: number
  triggeredAt?: number
  orderId?: string
  orderLinkId?: string
  submittedAt?: number
  requestedQty?: number
  retryRejected?: boolean
  partial?: boolean
  manual?: boolean
  acknowledged?: boolean
  createdAt: number
  updatedAt: number
}

export const isBuyTriggerRule = (rule: Pick<ServerAutoTriggerRule, 'mode' | 'side'>): boolean => {
  return rule.mode === 'trailing_buy' || rule.side === 'buy'
}

export const isAtrTrailRule = (rule: Pick<ServerAutoTriggerRule, 'mode' | 'trailStrategy'>): boolean => {
  return (rule.mode === 'trailing' || rule.mode === 'trailing_buy') && rule.trailStrategy === 'atr'
}

export const isQuoteBuyTrigger = (
  rule: Pick<ServerAutoTriggerRule, 'mode' | 'side' | 'quoteAmount'>
): boolean => {
  return isBuyTriggerRule(rule) && Number.isFinite(rule.quoteAmount) && (rule.quoteAmount ?? 0) > 0
}

export interface SellBlockSource {
  blockId: string
  sourceOrderIds: string[]
}

export const sharesSellSources = (a: SellBlockSource, b: SellBlockSource): boolean =>
  a.blockId === b.blockId || a.sourceOrderIds.includes(b.blockId) || b.sourceOrderIds.includes(a.blockId)
  || a.sourceOrderIds.some(id => b.sourceOrderIds.includes(id))

export const blocksSale = (rule: ServerAutoTriggerRule, selected: SellBlockSource): boolean =>
  !isBuyTriggerRule(rule) && (rule.status === 'pending' || (rule.status === 'active' && rule.blockId !== selected.blockId))
  && (sharesSellSources(rule, selected) || (!rule.sourceOrderIds.length && !rule.blockId.startsWith('order-')))

export const MIN_TRAIL_PCT = 0.2
export const MAX_TRAIL_PCT = 30

/**
 * Computes the adaptive trailing pullback/bounce percentage from 15m ATR%
 * with smooth progressive tightening as price moves further into profit (sell)
 * or further below activation (buy).
 */
export const computeAdaptiveTrailPct = ({
  atrPct,
  preset = 'balanced',
  progressPct = 0,
  fallbackPct = 1.5,
  knifeBounceMultiplier = 1,
}: {
  atrPct?: number
  preset?: AtrTrailPreset
  progressPct?: number
  fallbackPct?: number
  knifeBounceMultiplier?: number
}): number => {
  const cfg = ATR_TRAIL_PRESETS[resolveAtrPreset(preset)]
  const safeProgress = Number.isFinite(progressPct) && progressPct > 0 ? progressPct : 0
  const tightenRatio = Math.min(1, safeProgress / ATR_PROFIT_TIGHTEN_CAP_PCT)
  const multiplier = cfg.baseMultiplier - (cfg.baseMultiplier - cfg.minMultiplier) * tightenRatio
  const safeKnifeMult = Number.isFinite(knifeBounceMultiplier) && knifeBounceMultiplier > 1
    ? Math.min(2.5, knifeBounceMultiplier)
    : 1

  if (!Number.isFinite(atrPct) || !(atrPct! > 0)) {
    const safeFallback = Number.isFinite(fallbackPct) && fallbackPct > 0 ? fallbackPct : 1.5
    return Math.round(Math.min(MAX_TRAIL_PCT, Math.max(MIN_TRAIL_PCT, safeFallback * safeKnifeMult)) * 100) / 100
  }

  const rawPct = atrPct! * multiplier * safeKnifeMult
  const maxBound = Math.min(MAX_TRAIL_PCT, cfg.maxPct * safeKnifeMult)
  const clamped = Math.min(maxBound, Math.max(cfg.minPct, rawPct))
  return Math.round(clamped * 100) / 100
}

export const getAtrPresetPreviewPct = (
  preset: AtrTrailPreset,
  atrPct?: number,
  isKnife = false
): number => {
  const fallbackPct = preset === 'tight' ? 1 : preset === 'wide' ? 2.5 : 1.5
  return computeAdaptiveTrailPct({
    atrPct,
    preset,
    progressPct: 0,
    fallbackPct,
    knifeBounceMultiplier: isKnife ? ATR_KNIFE_BOUNCE_MULT : 1,
  })
}

/**
 * Detects a sharp spot selloff ("falling knife") from recent 15m candles + ATR so
 * ATR Trailing Buy automatically widens its required bounce (×1.15) and extends
 * bounce confirmation to 10s against dead-cat bounces.
 */
export const detectFallingKnife = (
  closedBars: SpotKlineCandle[],
  atr: number,
  formingBar?: SpotKlineCandle | null
): { active: boolean; dropAtr: number } => {
  if (!Number.isFinite(atr) || atr <= 0 || closedBars.length === 0) {
    return { active: false, dropAtr: 0 }
  }

  const isFiniteBar = (bar: SpotKlineCandle | null | undefined): bar is SpotKlineCandle => Boolean(
    bar
    && Number.isFinite(bar.open) && bar.open > 0
    && Number.isFinite(bar.high) && bar.high > 0
    && Number.isFinite(bar.low) && bar.low > 0
    && Number.isFinite(bar.close) && bar.close > 0
    && bar.high >= bar.low
  )

  let maxRatio = 0
  let active = false

  const lastClosed = closedBars[closedBars.length - 1]
  if (isFiniteBar(lastClosed) && lastClosed.close < lastClosed.open) {
    const bodyAtr = (lastClosed.open - lastClosed.close) / atr
    const highToCloseAtr = (lastClosed.high - lastClosed.close) / atr
    const range = Math.max(lastClosed.high - lastClosed.low, 1e-12)
    const closeNearBottom = (lastClosed.close - lastClosed.low) / range <= 0.3
    maxRatio = Math.max(maxRatio, bodyAtr, closeNearBottom ? highToCloseAtr : 0)
    if (bodyAtr >= ATR_KNIFE_BODY_MULT || (closeNearBottom && highToCloseAtr >= ATR_KNIFE_FORMING_MULT)) {
      active = true
    }
  }

  if (closedBars.length >= 2) {
    const prevClosed = closedBars[closedBars.length - 2]
    if (isFiniteBar(prevClosed) && isFiniteBar(lastClosed) && prevClosed.close < prevClosed.open && lastClosed.close < lastClosed.open) {
      const twoBarDropAtr = (prevClosed.open - lastClosed.close) / atr
      maxRatio = Math.max(maxRatio, twoBarDropAtr)
      if (twoBarDropAtr >= ATR_KNIFE_TWO_BAR_MULT) {
        active = true
      }
    }
  }

  if (isFiniteBar(formingBar) && formingBar.close < formingBar.open) {
    const formingBodyAtr = (formingBar.open - formingBar.close) / atr
    const formingHighAtr = (formingBar.high - formingBar.close) / atr
    maxRatio = Math.max(maxRatio, formingBodyAtr)
    if (formingBodyAtr >= ATR_KNIFE_FORMING_MULT || formingHighAtr >= ATR_KNIFE_TWO_BAR_MULT) {
      active = true
    }
  }

  return {
    active,
    dropAtr: Number.isFinite(maxRatio) ? Math.round(maxRatio * 10) / 10 : 0,
  }
}

/**
 * Computes Wilder's ATR(14) from ascending spot OHLC candles, dropping an
 * incomplete currently-forming candle when enough closed bars exist.
 */
export const computeAtrFromCandles = (
  candles: SpotKlineCandle[],
  options?: {
    symbol?: string
    period?: number
    intervalMinutes?: number
    now?: number
  }
): SpotVolatilitySnapshot | null => {
  const period = options?.period && options.period >= 2 ? Math.floor(options.period) : ATR_PERIOD
  const intervalMs = (options?.intervalMinutes ?? ATR_INTERVAL_MINUTES) * 60_000
  const now = options?.now ?? Date.now()

  const valid = candles
    .filter(c => (
      Number.isFinite(c.timestamp) && c.timestamp > 0
      && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close)
      && c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0 && c.high >= c.low
    ))
    .toSorted((a, b) => a.timestamp - b.timestamp)

  if (valid.length === 0) return null

  const last = valid[valid.length - 1]!
  const isForming = now - last.timestamp >= 0 && now - last.timestamp < intervalMs
  const formingBar = isForming && valid.length >= period + 2 ? last : null
  const bars = formingBar ? valid.slice(0, -1) : valid

  const refBar = bars[bars.length - 1]!
  const closePrice = refBar.close
  if (!(closePrice > 0)) return null

  let atr: number
  if (bars.length === 1) {
    atr = refBar.high - refBar.low
  } else {
    const trueRanges: number[] = []
    for (let i = 1; i < bars.length; i++) {
      const cur = bars[i]!
      const prevClose = bars[i - 1]!.close
      const tr = Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prevClose),
        Math.abs(cur.low - prevClose)
      )
      if (Number.isFinite(tr) && tr >= 0) trueRanges.push(tr)
    }
    if (trueRanges.length === 0) return null
    if (trueRanges.length <= period) {
      atr = trueRanges.reduce((sum, v) => sum + v, 0) / trueRanges.length
    } else {
      atr = trueRanges.slice(0, period).reduce((sum, v) => sum + v, 0) / period
      for (let i = period; i < trueRanges.length; i++) {
        atr = (atr * (period - 1) + trueRanges[i]!) / period
      }
    }
  }

  if (!Number.isFinite(atr) || atr <= 0) return null
  const atrPct = Math.max(0.001, Math.round(((atr / closePrice) * 100) * 1000) / 1000)
  const knife = detectFallingKnife(bars, atr, formingBar)

  return {
    symbol: (options?.symbol ?? '').trim().toUpperCase(),
    atr,
    atrPct,
    fetchedAt: now,
    fallingKnife: knife.active,
    knifeDropAtr: knife.dropAtr,
  }
}

export const getEffectiveRuleTrailPct = (
  rule: Pick<ServerAutoTriggerRule, 'mode' | 'trailPct' | 'trailStrategy' | 'atrPreset' | 'atrPct' | 'antiKnifeActive' | 'targetPrice' | 'highWater' | 'lowWater'>,
  anchorPrice?: number
): number => {
  const fixedFallback = Number.isFinite(rule.trailPct) && rule.trailPct > 0 ? rule.trailPct : 1.5
  if (!isAtrTrailRule(rule)) return fixedFallback

  let progressPct = 0
  if (rule.mode === 'trailing_buy') {
    const low = anchorPrice && anchorPrice > 0
      ? anchorPrice
      : (rule.lowWater && rule.lowWater > 0 ? rule.lowWater : rule.targetPrice)
    if (rule.targetPrice > 0 && low > 0 && low < rule.targetPrice) {
      progressPct = ((rule.targetPrice - low) / rule.targetPrice) * 100
    }
  } else {
    const high = Math.max(anchorPrice ?? 0, rule.highWater ?? 0, rule.targetPrice ?? 0)
    if (rule.targetPrice > 0 && high > rule.targetPrice) {
      progressPct = ((high - rule.targetPrice) / rule.targetPrice) * 100
    }
  }

  const knifeBounceMultiplier = rule.mode === 'trailing_buy' && rule.antiKnifeActive
    ? ATR_KNIFE_BOUNCE_MULT
    : 1

  return computeAdaptiveTrailPct({
    atrPct: rule.atrPct,
    preset: rule.atrPreset,
    progressPct,
    fallbackPct: fixedFallback,
    knifeBounceMultiplier,
  })
}

export const getHardStopPrice = (
  rule: Pick<ServerAutoTriggerRule, 'mode' | 'armed' | 'trailStopPrice' | 'atrValue'>
): number => {
  if (!rule.armed || !(rule.trailStopPrice > 0)) return 0
  const fallbackExtra = rule.trailStopPrice * (ATR_HARD_STOP_FALLBACK_PCT / 100)
  const atrExtra = rule.atrValue && Number.isFinite(rule.atrValue) && rule.atrValue > 0
    ? rule.atrValue * ATR_HARD_STOP_EXTRA_MULT
    : 0
  const extra = Math.max(fallbackExtra, atrExtra)
  return rule.mode === 'trailing_buy'
    ? rule.trailStopPrice + extra
    : Math.max(0, rule.trailStopPrice - extra)
}

/**
 * Applies a fresh 15m ATR snapshot to an active ATR trailing rule.
 * Monotonic Chandelier guarantee: trailStopPrice only tightens in the profitable direction
 * and NEVER crosses livePrice purely due to a candle refresh.
 */
export const applyAtrRefreshToTriggerRule = (
  rule: ServerAutoTriggerRule,
  snapshot: Pick<SpotVolatilitySnapshot, 'atr' | 'atrPct' | 'fallingKnife'> | null | undefined,
  livePrice = 0,
  now = Date.now()
): { rule: ServerAutoTriggerRule; changed: boolean } => {
  if (rule.status !== 'active' || !isAtrTrailRule(rule) || !snapshot || !(snapshot.atrPct > 0) || !(snapshot.atr > 0)) {
    return { rule, changed: false }
  }

  const preset = resolveAtrPreset(rule.atrPreset)
  const nextAntiKnife = rule.mode === 'trailing_buy' ? Boolean(snapshot.fallingKnife) : undefined
  const nextBaseRule: ServerAutoTriggerRule = {
    ...rule,
    atrPreset: preset,
    atrValue: snapshot.atr,
    atrPct: snapshot.atrPct,
    antiKnifeActive: nextAntiKnife,
  }
  const nextTrailPct = getEffectiveRuleTrailPct(nextBaseRule)
  const safeLive = Number.isFinite(livePrice) && livePrice > 0 ? livePrice : 0
  const knifeChanged = Boolean(rule.antiKnifeActive) !== Boolean(nextAntiKnife)

  if (!rule.armed) {
    const changed = nextTrailPct !== rule.trailPct
      || knifeChanged
      || Math.abs((rule.atrPct ?? 0) - snapshot.atrPct) > 1e-6
      || Math.abs((rule.atrValue ?? 0) - snapshot.atr) > 1e-12
    return {
      rule: {
        ...nextBaseRule,
        trailPct: nextTrailPct,
        updatedAt: changed ? now : rule.updatedAt,
      },
      changed,
    }
  }

  let nextStop = rule.trailStopPrice
  let stopMoved = false
  const isBuy = rule.mode === 'trailing_buy'
  const rawAnchor = isBuy ? rule.lowWater : rule.highWater
  const anchor = rawAnchor && rawAnchor > 0 ? rawAnchor : rule.targetPrice
  if (anchor > 0) {
    const candidate = anchor * (1 + ((isBuy ? 1 : -1) * nextTrailPct) / 100)
    const tightensSafely = safeLive > 0 && (isBuy ? (candidate < nextStop && candidate > safeLive) : (candidate > nextStop && candidate < safeLive))
    if (nextStop <= 0 || tightensSafely) {
      nextStop = candidate
      stopMoved = true
    }
  }

  const effectiveDisplayedTrailPct = stopMoved ? nextTrailPct : rule.trailPct
  const changed = Math.abs(nextStop - rule.trailStopPrice) > 1e-12
    || effectiveDisplayedTrailPct !== rule.trailPct
    || knifeChanged
    || Math.abs((rule.atrPct ?? 0) - snapshot.atrPct) > 1e-6
    || Math.abs((rule.atrValue ?? 0) - snapshot.atr) > 1e-12

  return {
    rule: {
      ...nextBaseRule,
      trailPct: effectiveDisplayedTrailPct,
      trailStopPrice: nextStop,
      updatedAt: changed ? now : rule.updatedAt,
    },
    changed,
  }
}

type TrailPctUpdateResult =
  | {
      ok: true
      rule: ServerAutoTriggerRule
      newTrailStopPrice: number
    }
  | {
      ok: false
      statusCode: 400 | 409
      error: string
      minSafeTrailPct?: number
      previewStopPrice?: number
    }

/**
 * Computes an in-place trailPct update for an active trailing sell or trailing buy rule.
 * Preserves armed state and highWater/lowWater, recalculating trailStopPrice while blocking
 * values that would cross livePrice and fire an unintended immediate market order.
 */
export const computeUpdatedTrailPctRule = (
  rule: ServerAutoTriggerRule | null | undefined,
  rawTrailPct: number,
  options?: {
    livePrice?: number
    now?: number
    trailStrategy?: TrailStrategy
    atrPreset?: AtrTrailPreset
    atrValue?: number
    atrPct?: number
    antiKnifeActive?: boolean
  }
): TrailPctUpdateResult => {
  if (!rule || rule.status !== 'active') {
    return {
      ok: false,
      statusCode: 409,
      error: 'Триггер уже сработал или был удалён',
    }
  }

  if (rule.mode !== 'trailing' && rule.mode !== 'trailing_buy') {
    return {
      ok: false,
      statusCode: 400,
      error: 'Процент трейлинг-стопа можно менять только у TRL триггеров',
    }
  }

  const nextStrategy: TrailStrategy = options?.trailStrategy === 'atr' ? 'atr' : 'fixed'
  const nextPreset: AtrTrailPreset | undefined = nextStrategy === 'atr'
    ? resolveAtrPreset(options?.atrPreset ?? rule.atrPreset)
    : undefined
  const nextAtrValue = nextStrategy === 'atr'
    ? (options?.atrValue && options.atrValue > 0 ? options.atrValue : rule.atrValue)
    : undefined
  const nextAtrPct = nextStrategy === 'atr'
    ? (options?.atrPct && options.atrPct > 0 ? options.atrPct : rule.atrPct)
    : undefined
  const nextAntiKnife = nextStrategy === 'atr' && rule.mode === 'trailing_buy'
    ? (options?.antiKnifeActive !== undefined ? Boolean(options.antiKnifeActive) : Boolean(rule.antiKnifeActive))
    : undefined

  const effectiveInputPct = nextStrategy === 'atr'
    ? getEffectiveRuleTrailPct({
        ...rule,
        trailStrategy: 'atr',
        atrPreset: nextPreset,
        atrPct: nextAtrPct,
        antiKnifeActive: nextAntiKnife,
        trailPct: Number.isFinite(rawTrailPct) && rawTrailPct > 0 ? rawTrailPct : rule.trailPct,
      })
    : rawTrailPct

  if (!Number.isFinite(effectiveInputPct) || effectiveInputPct < MIN_TRAIL_PCT || effectiveInputPct > MAX_TRAIL_PCT) {
    return {
      ok: false,
      statusCode: 400,
      error: `Откат трейлинга должен быть от ${MIN_TRAIL_PCT}% до ${MAX_TRAIL_PCT}%`,
    }
  }

  const trailPct = Math.round(effectiveInputPct * 100) / 100
  const now = options?.now ?? Date.now()
  const livePrice = options?.livePrice && Number.isFinite(options.livePrice) && options.livePrice > 0
    ? options.livePrice
    : 0

  const strategyPatch: Partial<ServerAutoTriggerRule> = nextStrategy === 'atr' && nextPreset
    ? {
        trailStrategy: 'atr',
        atrPreset: nextPreset,
        atrValue: nextAtrValue,
        atrPct: nextAtrPct,
        antiKnifeActive: nextAntiKnife,
        breachStartedAt: 0,
      }
    : {
        trailStrategy: 'fixed',
        atrPreset: undefined,
        atrValue: undefined,
        atrPct: undefined,
        antiKnifeActive: undefined,
        breachStartedAt: 0,
      }

  if (!rule.armed) {
    return {
      ok: true,
      newTrailStopPrice: 0,
      rule: {
        ...rule,
        ...strategyPatch,
        trailPct,
        updatedAt: now,
      },
    }
  }

  const isBuy = rule.mode === 'trailing_buy'
  const dir = isBuy ? 1 : -1
  const rawAnchor = isBuy ? rule.lowWater : rule.highWater
  const existingAnchor = rawAnchor && rawAnchor > 0 ? rawAnchor : rule.targetPrice
  const anchor = livePrice > 0 && (existingAnchor <= 0 || (isBuy ? livePrice < existingAnchor : livePrice > existingAnchor))
    ? livePrice
    : existingAnchor
  if (!(anchor > 0)) {
    return {
      ok: false,
      statusCode: 400,
      error: isBuy ? 'Некорректная цена минимума трейл-покупки' : 'Некорректная цена пика трейлинга',
    }
  }

  const anchorPatch = isBuy ? { lowWater: anchor } : { highWater: anchor }
  const effectivePct = nextStrategy === 'atr'
    ? getEffectiveRuleTrailPct({ ...rule, ...strategyPatch, ...anchorPatch, trailPct }, anchor)
    : trailPct
  const newTrailStopPrice = anchor * (1 + (dir * effectivePct) / 100)
  const crossesLive = livePrice > 0 && (isBuy ? newTrailStopPrice <= livePrice : newTrailStopPrice >= livePrice)

  if (crossesLive) {
    const maxStop = anchor * (1 + (dir * MAX_TRAIL_PCT) / 100)
    const recoverable = isBuy ? maxStop > livePrice : maxStop < livePrice
    let minSafeTrailPct: number | undefined
    if (recoverable) {
      const exactGapPct = ((dir * (livePrice - anchor)) / anchor) * 100
      let candidate = Math.min(MAX_TRAIL_PCT, Math.max(MIN_TRAIL_PCT, Math.ceil((exactGapPct + 0.05) * 10) / 10))
      while (candidate < MAX_TRAIL_PCT) {
        const stop = anchor * (1 + (dir * candidate) / 100)
        if (isBuy ? stop > livePrice : stop < livePrice) break
        candidate = Math.min(MAX_TRAIL_PCT, Math.round((candidate + 0.1) * 10) / 10)
      }
      minSafeTrailPct = candidate
    }
    return {
      ok: false,
      statusCode: 400,
      minSafeTrailPct,
      previewStopPrice: newTrailStopPrice,
      error: recoverable
        ? (isBuy
            ? `Новый стоп уже ≤ текущей цены — укажи отскок от ${minSafeTrailPct}%`
            : `Новый стоп уже ≥ текущей цены — укажи откат от ${minSafeTrailPct}%`)
        : (isBuy
            ? `Цена уже выше максимального отскока ${MAX_TRAIL_PCT}%`
            : `Цена уже ниже максимального отката ${MAX_TRAIL_PCT}%`),
    }
  }

  return {
    ok: true,
    newTrailStopPrice,
    rule: {
      ...rule,
      ...strategyPatch,
      ...anchorPatch,
      trailPct: effectivePct,
      trailStopPrice: newTrailStopPrice,
      updatedAt: now,
    },
  }
}

type ArmTrailingRuleResult =
  | {
      ok: true
      rule: ServerAutoTriggerRule
    }
  | {
      ok: false
      statusCode: 400 | 409 | 503
      error: string
    }

/**
 * Arms an active unarmed Trailing Sell or Trailing Buy rule immediately at the current live price,
 * anchoring targetPrice & highWater/lowWater at livePrice and placing trailStopPrice below/above it.
 */
export const computeArmedTrailingRule = (
  rule: ServerAutoTriggerRule | null | undefined,
  livePrice: number,
  options?: {
    atrValue?: number
    atrPct?: number
    antiKnifeActive?: boolean
    now?: number
  }
): ArmTrailingRuleResult => {
  if (!rule || rule.status !== 'active') {
    return {
      ok: false,
      statusCode: 409,
      error: 'Триггер уже сработал или был удалён',
    }
  }

  if (rule.mode !== 'trailing' && rule.mode !== 'trailing_buy') {
    return {
      ok: false,
      statusCode: 400,
      error: 'Мгновенная активация доступна только для TRL-ордеров',
    }
  }

  if (rule.armed) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Трейлинг уже активирован и сопровождает цену',
    }
  }

  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return {
      ok: false,
      statusCode: 503,
      error: 'Не удалось получить текущую рыночную цену',
    }
  }

  const isBuy = rule.mode === 'trailing_buy'
  const dir = isBuy ? 1 : -1
  const now = options?.now ?? Date.now()
  const isAtr = isAtrTrailRule(rule)
  const nextAtrValue = isAtr
    ? (options?.atrValue && options.atrValue > 0 ? options.atrValue : rule.atrValue)
    : undefined
  const nextAtrPct = isAtr
    ? (options?.atrPct && options.atrPct > 0 ? options.atrPct : rule.atrPct)
    : undefined
  const nextAntiKnife = isAtr && isBuy
    ? (options?.antiKnifeActive !== undefined ? Boolean(options.antiKnifeActive) : Boolean(rule.antiKnifeActive))
    : undefined

  const anchorPatch = isBuy ? { lowWater: livePrice } : { highWater: livePrice }
  const rawTrailPct = getEffectiveRuleTrailPct({
    ...rule,
    targetPrice: livePrice,
    ...anchorPatch,
    atrPct: nextAtrPct,
    antiKnifeActive: nextAntiKnife,
  }, livePrice)

  if (!Number.isFinite(rawTrailPct) || rawTrailPct < MIN_TRAIL_PCT || rawTrailPct > MAX_TRAIL_PCT) {
    return {
      ok: false,
      statusCode: 400,
      error: `${isBuy ? 'Отскок' : 'Откат'} трейлинга должен быть от ${MIN_TRAIL_PCT}% до ${MAX_TRAIL_PCT}%`,
    }
  }

  const trailPct = Math.round(rawTrailPct * 100) / 100
  const trailStopPrice = livePrice * (1 + (dir * trailPct) / 100)
  const invalidStop = !Number.isFinite(trailStopPrice)
    || trailStopPrice <= 0
    || (isBuy ? trailStopPrice <= livePrice : trailStopPrice >= livePrice)
  if (invalidStop) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Не удалось рассчитать корректный трейлинг-стоп',
    }
  }

  const profitPct = !isBuy && rule.entryPrice > 0
    ? Math.round(((livePrice - rule.entryPrice) / rule.entryPrice) * 10_000) / 100
    : 0

  return {
    ok: true,
    rule: {
      ...rule,
      ...(isBuy ? { entryPrice: livePrice } : {}),
      targetPrice: livePrice,
      profitPct,
      armed: true,
      ...anchorPatch,
      trailPct,
      trailStopPrice,
      ...(isAtr ? { atrValue: nextAtrValue, atrPct: nextAtrPct, ...(isBuy ? { antiKnifeActive: nextAntiKnife } : {}) } : {}),
      breachStartedAt: 0,
      updatedAt: now,
    },
  }
}

/**
 * Returns a human-readable conflict message if an existing trigger cannot safely
 * be edited in place (already executed/deleted or already armed and trailing live price).
 */
export const getTriggerEditConflict = (
  existing: Pick<ServerAutoTriggerRule, 'status' | 'armed'> | null | undefined
): string | null => {
  if (!existing || existing.status !== 'active') {
    return 'Триггер уже сработал или был удалён'
  }
  if (existing.armed) {
    return 'Трейлинг уже активирован и сопровождает цену'
  }
  return null
}

const QTY_TOLERANCE = 1e-8

/**
 * Prevents stacking multiple sell triggers on the same block whose combined qty
 * exceeds the owning block's open volume (e.g. 4 x 100% triggers on one block).
 */
export const getBlockSellOverAllocationError = (
  activeRules: Array<Pick<ServerAutoTriggerRule, 'id' | 'pair' | 'blockId' | 'mode' | 'side' | 'qty' | 'blockQty' | 'status'>>,
  input: {
    pair: string
    blockId: string
    excludeRuleId?: string
    newQty: number
    blockQty?: number
  }
): string | null => {
  const pairUpper = input.pair.trim().toUpperCase()
  let existingQty = 0
  let siblingBlockQty = 0
  for (const rule of activeRules) {
    if ((rule.status !== 'active' && rule.status !== 'pending') || isBuyTriggerRule(rule)) continue
    if (rule.pair.trim().toUpperCase() !== pairUpper || rule.blockId !== input.blockId) continue
    if (rule.blockQty && Number.isFinite(rule.blockQty) && rule.blockQty > siblingBlockQty) {
      siblingBlockQty = rule.blockQty
    }
    if (input.excludeRuleId && rule.id === input.excludeRuleId) continue
    existingQty += Math.max(0, rule.qty)
  }

  const effectiveBlockQty = input.blockQty && Number.isFinite(input.blockQty) && input.blockQty > QTY_TOLERANCE
    ? input.blockQty
    : siblingBlockQty
  if (effectiveBlockQty <= QTY_TOLERANCE) {
    return null
  }

  const maxAllowed = effectiveBlockQty * 1.001 + QTY_TOLERANCE
  if (existingQty + input.newQty > maxAllowed) {
    const free = Math.max(0, effectiveBlockQty - existingQty)
    const fmt = (n: number) => Number(n.toFixed(6)).toString()
    return `Превышен объём блока (${fmt(existingQty + input.newQty)} > ${fmt(effectiveBlockQty)}, свободно ${fmt(free)}) — сними лишние триггеры или уменьши объём`
  }

  return null
}

interface SiblingTriggerReconciliation {
  belowMinimumIds?: string[]
  toCancelIds: string[]
  toUpdate: ServerAutoTriggerRule[]
}

/**
 * Reconciles remaining active sell triggers on the same (pair, blockId) immediately
 * after one sell trigger executes, guaranteeing a single block can never be oversold
 * by duplicate/over-allocated triggers (including legacy triggers without blockQty).
 */
export const reconcileSiblingSellTriggersAfterExecution = (
  executedRule: ServerAutoTriggerRule,
  activeRules: ServerAutoTriggerRule[],
  options?: {
    livePrice?: number
    qtyStep?: string
    minOrderQty?: number
    minOrderAmt?: number
    now?: number
  }
): SiblingTriggerReconciliation => {
  if (isBuyTriggerRule(executedRule)) {
    return { toCancelIds: [], toUpdate: [] }
  }

  const pairUpper = executedRule.pair.trim().toUpperCase()
  const siblings = activeRules.filter(rule => (
    rule.status === 'active'
    && rule.id !== executedRule.id
    && !isBuyTriggerRule(rule)
    && rule.pair.trim().toUpperCase() === pairUpper
    && rule.blockId === executedRule.blockId
  ))

  if (siblings.length === 0) {
    return { toCancelIds: [], toUpdate: [] }
  }

  const explicitBlockQty = executedRule.blockQty && executedRule.blockQty > 0
    ? executedRule.blockQty
    : siblings.reduce((max, s) => Math.max(max, s.blockQty && s.blockQty > 0 ? s.blockQty : 0), 0)

  const blockCap = explicitBlockQty > 0
    ? explicitBlockQty
    : Math.max(executedRule.qty, ...siblings.map(s => s.qty))

  let remainingBudget = Math.max(0, blockCap - executedRule.qty)

  if (remainingBudget <= QTY_TOLERANCE) {
    return {
      toCancelIds: siblings.map(s => s.id),
      toUpdate: [],
    }
  }

  // Keep armed or older sibling triggers first when trimming an over-allocated block
  const prioritized = siblings.toSorted((a, b) => {
    if (a.armed !== b.armed) return a.armed ? -1 : 1
    return a.createdAt - b.createdAt
  })

  const livePrice = options?.livePrice ?? 0
  const parsedQtyStep = options?.qtyStep ? Number(options.qtyStep) : 0
  const minOrderQty = options?.minOrderQty ?? 0
  const minOrderAmt = options?.minOrderAmt ?? 0
  const now = options?.now ?? Date.now()
  const nextCap = Number(remainingBudget.toFixed(8))

  const toCancelIds: string[] = []
  const toUpdate: ServerAutoTriggerRule[] = []
  const belowMinimumIds: string[] = []

  for (const sibling of prioritized) {
    if (remainingBudget <= QTY_TOLERANCE) {
      toCancelIds.push(sibling.id)
      continue
    }

    const rawNextQty = Number(Math.min(sibling.qty, remainingBudget).toFixed(8))
    const hasStep = Number.isFinite(parsedQtyStep) && parsedQtyStep > 0
    const nextQty = hasStep ? floorQtyToStep(rawNextQty, options?.qtyStep) : rawNextQty
    const belowStep = hasStep && nextQty < parsedQtyStep * (1 - 1e-9)
    const belowMinQty = minOrderQty > 0 && nextQty < minOrderQty
    const target = sibling.targetPrice > 0 ? sibling.targetPrice : livePrice
    const stop = sibling.armed && sibling.trailStopPrice > 0
      ? sibling.trailStopPrice
      : sibling.mode === 'trailing' ? target * (1 - sibling.trailPct / 100) : target
    const qtyChanged = Math.abs(nextQty - sibling.qty) > QTY_TOLERANCE
    // A dip below the minimum cannot invalidate an unchanged future take-profit.
    const prices = qtyChanged ? [livePrice, target, stop] : [target, stop]
    const belowMinAmt = minOrderAmt > 0 && prices.some(price => price > 0 && nextQty * price < minOrderAmt)

    if (nextQty <= QTY_TOLERANCE || belowStep || belowMinQty || belowMinAmt) {
      belowMinimumIds.push(sibling.id)
      toCancelIds.push(sibling.id)
      continue
    }

    remainingBudget = Math.max(0, remainingBudget - nextQty)
    const capChanged = !sibling.blockQty || Math.abs(sibling.blockQty - nextCap) > QTY_TOLERANCE
    if (qtyChanged || capChanged) {
      toUpdate.push({
        ...sibling,
        qty: nextQty,
        blockQty: nextCap,
        updatedAt: now,
      })
    }
  }

  return { toCancelIds, toUpdate, belowMinimumIds }
}

interface TriggerEvaluationResult {
  rule: ServerAutoTriggerRule
  changed: boolean
  shouldExecute: boolean
}

export const createTriggerId = (pair: string, blockId: string, mode: ServerTriggerMode) => {
  const rnd = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  return `${pair.trim().toUpperCase()}::${blockId}::${mode}::${rnd}`
}

export const calculateTargetPrice = (entryPrice: number, profitPct: number) => {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0
  if (!Number.isFinite(profitPct) || profitPct <= 0) return entryPrice
  return entryPrice * (1 + profitPct / 100)
}

/**
 * Computes the expected trailing execution price on immediate reversal/bounce
 * from an unarmed trailing activation price (`+trailPct%` for buy, `-trailPct%` for sell).
 */
export const computeTrailingPreviewStop = (
  mode: ServerTriggerMode,
  anchorPrice: number,
  trailPct: number
): number => {
  if ((mode !== 'trailing' && mode !== 'trailing_buy')
    || !Number.isFinite(anchorPrice) || anchorPrice <= 0
    || !Number.isFinite(trailPct) || trailPct <= 0) {
    return 0
  }
  const dir = mode === 'trailing_buy' ? 1 : -1
  const stop = anchorPrice * (1 + (dir * trailPct) / 100)
  return Number.isFinite(stop) && stop > 0 ? stop : 0
}

export const evaluateTriggerRule = (
  rule: ServerAutoTriggerRule,
  livePrice: number,
  now = Date.now()
): TriggerEvaluationResult => {
  if (rule.status !== 'active' || !Number.isFinite(livePrice) || livePrice <= 0) {
    return { rule, changed: false, shouldExecute: false }
  }

  if (rule.mode === 'auto') {
    if (livePrice >= rule.targetPrice) {
      return { rule, changed: false, shouldExecute: true }
    }
    return { rule, changed: false, shouldExecute: false }
  }

  const evaluateBreachConfirmation = (breached: boolean): TriggerEvaluationResult => {
    const confirmDelayMs = isAtrTrailRule(rule)
      ? (rule.mode === 'trailing_buy' && rule.antiKnifeActive ? ATR_KNIFE_CONFIRM_DELAY_MS : ATR_CONFIRM_DELAY_MS)
      : 0

    if (!breached) {
      if (rule.breachStartedAt && rule.breachStartedAt > 0) {
        return {
          rule: { ...rule, breachStartedAt: 0, updatedAt: now },
          changed: true,
          shouldExecute: false,
        }
      }
      return { rule, changed: false, shouldExecute: false }
    }

    if (confirmDelayMs <= 0) {
      return { rule, changed: false, shouldExecute: true }
    }

    const hardStop = getHardStopPrice(rule)
    const isHardBreach = rule.mode === 'trailing_buy'
      ? (hardStop > 0 && livePrice >= hardStop)
      : (hardStop > 0 && livePrice <= hardStop)
    if (isHardBreach) {
      return { rule, changed: false, shouldExecute: true }
    }

    if (!(rule.breachStartedAt && rule.breachStartedAt > 0) || rule.breachStartedAt > now) {
      return {
        rule: { ...rule, breachStartedAt: now, updatedAt: now },
        changed: true,
        shouldExecute: false,
      }
    }

    if (now - rule.breachStartedAt >= confirmDelayMs) {
      return { rule, changed: false, shouldExecute: true }
    }

    return { rule, changed: false, shouldExecute: false }
  }

  // Unified trailing buy (lowWater, +pct%) and trailing sell (highWater, -pct%) evaluation
  const isBuy = rule.mode === 'trailing_buy'
  const dir = isBuy ? 1 : -1
  const isAtr = isAtrTrailRule(rule)
  const buildAnchorPatch = (anchor: number) => (isBuy ? { lowWater: anchor } : { highWater: anchor })

  if (!rule.armed) {
    const reachedTarget = isBuy ? livePrice <= rule.targetPrice : livePrice >= rule.targetPrice
    if (!reachedTarget) return { rule, changed: false, shouldExecute: false }
    const anchor = isBuy ? Math.min(livePrice, rule.targetPrice) : Math.max(livePrice, rule.targetPrice)
    const trailPct = getEffectiveRuleTrailPct(rule, anchor)
    const trailStopPrice = anchor * (1 + (dir * trailPct) / 100)
    return {
      rule: { ...rule, armed: true, ...buildAnchorPatch(anchor), trailPct, trailStopPrice, breachStartedAt: 0, updatedAt: now },
      changed: true,
      shouldExecute: false,
    }
  }

  const rawAnchor = isBuy ? rule.lowWater : rule.highWater
  const currentAnchor = rawAnchor && rawAnchor > 0 ? rawAnchor : rule.targetPrice
  if (!(rule.trailStopPrice > 0)) {
    const fallback = currentAnchor > 0 ? currentAnchor : livePrice
    const anchor = isBuy ? Math.min(livePrice, fallback) : Math.max(livePrice, fallback)
    const trailPct = getEffectiveRuleTrailPct(rule, anchor)
    const trailStopPrice = anchor * (1 + (dir * trailPct) / 100)
    return {
      rule: { ...rule, ...buildAnchorPatch(anchor), trailPct, trailStopPrice, breachStartedAt: 0, updatedAt: now },
      changed: true,
      shouldExecute: false,
    }
  }

  const newExtreme = isBuy ? livePrice < currentAnchor : livePrice > (rule.highWater ?? 0)
  if (newExtreme) {
    const anchor = livePrice
    const targetPct = getEffectiveRuleTrailPct(rule, anchor)
    const candidateStop = anchor * (1 + (dir * targetPct) / 100)
    const trailStopPrice = isAtr
      ? (isBuy ? Math.min(rule.trailStopPrice, candidateStop) : Math.max(rule.trailStopPrice, candidateStop))
      : candidateStop
    const trailPct = isAtr && trailStopPrice !== candidateStop && anchor > 0
      ? Math.min(MAX_TRAIL_PCT, Math.max(MIN_TRAIL_PCT, Math.round(((dir * (trailStopPrice - anchor)) / anchor) * 10_000) / 100))
      : targetPct
    return {
      rule: { ...rule, ...buildAnchorPatch(anchor), trailPct, trailStopPrice, breachStartedAt: 0, updatedAt: now },
      changed: true,
      shouldExecute: false,
    }
  }

  const breached = rule.trailStopPrice > 0 && (isBuy ? livePrice >= rule.trailStopPrice : livePrice <= rule.trailStopPrice)
  return evaluateBreachConfirmation(breached)
}

const DUPLICATE_ORDER_LINK_RE = /110072|orderlinkedid|duplicate.*order.?link|duplicate.*client.?order/i
const PERMANENT_ERROR_RE = /insufficient|balance|invalid api|permission|duplicate|10003|10004|10005|110072|170131|170137|170140|minOrder|too small|below exchange minimum|above exchange maximum|exceeds maximum|not available for spot/i
const TRANSIENT_ERROR_RE = /timeout|timed out|abort|econn|enotfound|fetch failed|network|socket|http 5\d\d|http 429|10002|10006|10016|-1003|too many|rate limit|temporarily|service unavailable/i

/**
 * Identifies exchange errors confirming our idempotent orderLinkId was already
 * accepted on an earlier timed-out attempt (e.g. Bybit 110072).
 */
export const isDuplicateOrderLinkError = (message: string): boolean => {
  return Boolean(message) && DUPLICATE_ORDER_LINK_RE.test(message)
}

/**
 * Classifies exchange order execution errors so transient network/rate-limit glitches
 * are retried quickly while permanent balance/validation/duplicate errors fail fast.
 */
export const isTransientExecutionError = (message: string): boolean => {
  if (!message) return false
  if (PERMANENT_ERROR_RE.test(message)) return false
  return TRANSIENT_ERROR_RE.test(message)
}
