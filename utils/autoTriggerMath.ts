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

const PERMANENT_ERROR_RE = /insufficient|balance|invalid api|permission|duplicate|10003|10004|10005|110072|170131|170137|170140|minOrder|too small|below exchange minimum|above exchange maximum|exceeds maximum|not available for spot/i
const TRANSIENT_ERROR_RE = /timeout|timed out|abort|econn|enotfound|fetch failed|network|socket|http 5\d\d|http 429|10002|10006|10016|-1003|too many|rate limit|temporarily|service unavailable/i

/**
 * Classifies exchange order execution errors so transient network/rate-limit glitches
 * are retried quickly while permanent balance/validation/duplicate errors fail fast.
 */
export const isTransientExecutionError = (message: string): boolean => {
  if (!message) return false
  if (PERMANENT_ERROR_RE.test(message)) return false
  return TRANSIENT_ERROR_RE.test(message)
}
