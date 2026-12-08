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
