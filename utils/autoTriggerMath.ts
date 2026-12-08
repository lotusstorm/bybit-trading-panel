export type ServerTriggerMode = 'auto' | 'trailing'
export type ServerTriggerStatus = 'active' | 'triggered' | 'failed'

export interface ServerAutoTriggerRule {
  id: string
  pair: string
  symbol: string
  blockId: string
  sourceOrderIds: string[]
  mode: ServerTriggerMode
  entryPrice: number
  qty: number
  profitPct: number
  targetPrice: number
  trailPct: number
  armed: boolean
  highWater: number
  trailStopPrice: number
  status: ServerTriggerStatus
  lastError?: string
  triggeredPrice?: number
  triggeredAt?: number
  orderId?: string
  createdAt: number
  updatedAt: number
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

  // Trailing mode: arms at targetPrice (+profitPct%), tracks highWater, executes when price drops -trailPct% from highWater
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

const PERMANENT_ERROR_RE = /insufficient|balance|invalid api|permission|10003|10004|10005|110072|170131|170137|170140|minOrder|too small|exceeds maximum|not available for spot/i
const TRANSIENT_ERROR_RE = /timeout|timed out|abort|econn|enotfound|fetch failed|network|socket|http 5\d\d|http 429|10002|10006|10016|too many|rate limit|temporarily|service unavailable/i

/**
 * Classifies Bybit order execution errors so transient network/rate-limit glitches
 * are retried quickly while permanent balance/validation errors fail fast.
 */
export const isTransientExecutionError = (message: string): boolean => {
  if (!message) return false
  if (PERMANENT_ERROR_RE.test(message)) return false
  return TRANSIENT_ERROR_RE.test(message)
}
