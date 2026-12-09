import { floorQtyToStep } from '~/utils/numberFormat'

export type ServerTriggerMode = 'auto' | 'trailing' | 'trailing_buy'
export type ServerTriggerSide = 'sell' | 'buy'
export type ServerTriggerStatus = 'active' | 'triggered' | 'failed'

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
  armed: boolean
  highWater: number
  lowWater?: number
  trailStopPrice: number
  status: ServerTriggerStatus
  lastError?: string
  triggeredPrice?: number
  triggeredAt?: number
  orderId?: string
  createdAt: number
  updatedAt: number
}

export const isBuyTriggerRule = (rule: Pick<ServerAutoTriggerRule, 'mode' | 'side'>): boolean => {
  return rule.mode === 'trailing_buy' || rule.side === 'buy'
}

export const isQuoteBuyTrigger = (
  rule: Pick<ServerAutoTriggerRule, 'mode' | 'side' | 'quoteAmount'>
): boolean => {
  return isBuyTriggerRule(rule) && Number.isFinite(rule.quoteAmount) && (rule.quoteAmount ?? 0) > 0
}

export const MIN_TRAIL_PCT = 0.2
export const MAX_TRAIL_PCT = 30

export type TrailPctUpdateResult =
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

  if (!Number.isFinite(rawTrailPct) || rawTrailPct < MIN_TRAIL_PCT || rawTrailPct > MAX_TRAIL_PCT) {
    return {
      ok: false,
      statusCode: 400,
      error: `Откат трейлинга должен быть от ${MIN_TRAIL_PCT}% до ${MAX_TRAIL_PCT}%`,
    }
  }

  const trailPct = Math.round(rawTrailPct * 100) / 100
  const now = options?.now ?? Date.now()
  const livePrice = options?.livePrice && Number.isFinite(options.livePrice) && options.livePrice > 0
    ? options.livePrice
    : 0

  if (!rule.armed) {
    return {
      ok: true,
      newTrailStopPrice: 0,
      rule: {
        ...rule,
        trailPct,
        updatedAt: now,
      },
    }
  }

  if (rule.mode === 'trailing_buy') {
    const existingLow = rule.lowWater && rule.lowWater > 0 ? rule.lowWater : rule.targetPrice
    const lowWater = livePrice > 0 && (existingLow <= 0 || livePrice < existingLow) ? livePrice : existingLow
    if (!(lowWater > 0)) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Некорректная цена минимума трейл-покупки',
      }
    }

    const newTrailStopPrice = lowWater * (1 + trailPct / 100)
    if (livePrice > 0 && newTrailStopPrice <= livePrice) {
      const recoverable = lowWater * (1 + MAX_TRAIL_PCT / 100) > livePrice
      let minSafeTrailPct: number | undefined
      if (recoverable) {
        const exactBouncePct = ((livePrice - lowWater) / lowWater) * 100
        let candidate = Math.min(MAX_TRAIL_PCT, Math.max(MIN_TRAIL_PCT, Math.ceil((exactBouncePct + 0.05) * 10) / 10))
        while (candidate < MAX_TRAIL_PCT && lowWater * (1 + candidate / 100) <= livePrice) {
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
          ? `Новый стоп уже ≤ текущей цены — укажи отскок от ${minSafeTrailPct}%`
          : `Цена уже выше максимального отскока ${MAX_TRAIL_PCT}%`,
      }
    }

    return {
      ok: true,
      newTrailStopPrice,
      rule: {
        ...rule,
        lowWater,
        trailPct,
        trailStopPrice: newTrailStopPrice,
        updatedAt: now,
      },
    }
  }

  const existingHigh = rule.highWater > 0 ? rule.highWater : rule.targetPrice
  const highWater = livePrice > existingHigh ? livePrice : existingHigh
  if (!(highWater > 0)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Некорректная цена пика трейлинга',
    }
  }

  const newTrailStopPrice = highWater * (1 - trailPct / 100)
  if (livePrice > 0 && newTrailStopPrice >= livePrice) {
    const recoverable = highWater * (1 - MAX_TRAIL_PCT / 100) < livePrice
    let minSafeTrailPct: number | undefined
    if (recoverable) {
      const exactDrawdownPct = ((highWater - livePrice) / highWater) * 100
      let candidate = Math.min(MAX_TRAIL_PCT, Math.max(MIN_TRAIL_PCT, Math.ceil((exactDrawdownPct + 0.05) * 10) / 10))
      while (candidate < MAX_TRAIL_PCT && highWater * (1 - candidate / 100) >= livePrice) {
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
        ? `Новый стоп уже ≥ текущей цены — укажи откат от ${minSafeTrailPct}%`
        : `Цена уже ниже максимального отката ${MAX_TRAIL_PCT}%`,
    }
  }

  return {
    ok: true,
    newTrailStopPrice,
    rule: {
      ...rule,
      highWater,
      trailPct,
      trailStopPrice: newTrailStopPrice,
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
    if (rule.status !== 'active' || isBuyTriggerRule(rule)) continue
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

export interface SiblingTriggerReconciliation {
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
    const effectivePrice = sibling.armed && sibling.trailStopPrice > 0
      ? sibling.trailStopPrice
      : (sibling.targetPrice > 0 ? sibling.targetPrice : livePrice)
    const belowMinAmt = minOrderAmt > 0 && effectivePrice > 0 && nextQty * effectivePrice < minOrderAmt

    if (nextQty <= QTY_TOLERANCE || belowStep || belowMinQty || belowMinAmt) {
      toCancelIds.push(sibling.id)
      continue
    }

    remainingBudget = Math.max(0, remainingBudget - nextQty)
    const qtyChanged = Math.abs(nextQty - sibling.qty) > QTY_TOLERANCE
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

  return { toCancelIds, toUpdate }
}

export interface TriggerEvaluationResult {
  rule: ServerAutoTriggerRule
  changed: boolean
  shouldExecute: boolean
}

export const buildTriggerId = (pair: string, blockId: string) => `${pair.trim().toUpperCase()}::${blockId}`

export const createTriggerId = (pair: string, blockId: string, mode: ServerTriggerMode) => {
  const rnd = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  return `${pair.trim().toUpperCase()}::${blockId}::${mode}::${rnd}`
}

export const calculateTargetPrice = (entryPrice: number, profitPct: number) => {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0
  if (!Number.isFinite(profitPct) || profitPct <= 0) return entryPrice
  return entryPrice * (1 + profitPct / 100)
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

  // Trailing buy mode: arms when price drops <= targetPrice, tracks lowWater downward, executes market buy when price bounces +trailPct% from lowWater
  if (rule.mode === 'trailing_buy') {
    const trailPct = Number.isFinite(rule.trailPct) && rule.trailPct > 0 ? rule.trailPct : 1.5

    if (!rule.armed) {
      if (livePrice <= rule.targetPrice) {
        const lowWater = Math.min(livePrice, rule.targetPrice)
        const trailStopPrice = lowWater * (1 + trailPct / 100)
        return {
          rule: {
            ...rule,
            armed: true,
            lowWater,
            trailStopPrice,
            updatedAt: now,
          },
          changed: true,
          shouldExecute: false,
        }
      }
      return { rule, changed: false, shouldExecute: false }
    }

    const currentLow = rule.lowWater && rule.lowWater > 0 ? rule.lowWater : rule.targetPrice
    if (!(rule.trailStopPrice > 0)) {
      const lowWater = Math.min(livePrice, currentLow > 0 ? currentLow : livePrice)
      const trailStopPrice = lowWater * (1 + trailPct / 100)
      return {
        rule: {
          ...rule,
          lowWater,
          trailStopPrice,
          updatedAt: now,
        },
        changed: true,
        shouldExecute: false,
      }
    }
    if (livePrice < currentLow) {
      const lowWater = livePrice
      const trailStopPrice = lowWater * (1 + trailPct / 100)
      return {
        rule: {
          ...rule,
          lowWater,
          trailStopPrice,
          updatedAt: now,
        },
        changed: true,
        shouldExecute: false,
      }
    }

    if (rule.trailStopPrice > 0 && livePrice >= rule.trailStopPrice) {
      return { rule, changed: false, shouldExecute: true }
    }

    return { rule, changed: false, shouldExecute: false }
  }

  // Trailing sell mode: arms at targetPrice (+profitPct%), tracks highWater, executes when price drops -trailPct% from highWater
  const trailPct = Number.isFinite(rule.trailPct) && rule.trailPct > 0 ? rule.trailPct : 1.5

  if (!rule.armed) {
    if (livePrice >= rule.targetPrice) {
      const highWater = Math.max(livePrice, rule.targetPrice)
      const trailStopPrice = highWater * (1 - trailPct / 100)
      return {
        rule: {
          ...rule,
          armed: true,
          highWater,
          trailStopPrice,
          updatedAt: now,
        },
        changed: true,
        shouldExecute: false,
      }
    }
    return { rule, changed: false, shouldExecute: false }
  }

  if (!(rule.trailStopPrice > 0)) {
    const highWater = Math.max(livePrice, rule.highWater > 0 ? rule.highWater : rule.targetPrice)
    const trailStopPrice = highWater * (1 - trailPct / 100)
    return {
      rule: {
        ...rule,
        highWater,
        trailStopPrice,
        updatedAt: now,
      },
      changed: true,
      shouldExecute: false,
    }
  }

  if (livePrice > rule.highWater) {
    const highWater = livePrice
    const trailStopPrice = highWater * (1 - trailPct / 100)
    return {
      rule: {
        ...rule,
        highWater,
        trailStopPrice,
        updatedAt: now,
      },
      changed: true,
      shouldExecute: false,
    }
  }

  if (rule.trailStopPrice > 0 && livePrice <= rule.trailStopPrice) {
    return { rule, changed: false, shouldExecute: true }
  }

  return { rule, changed: false, shouldExecute: false }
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
