import type { OrderData } from '~/types'
import { OrderSide } from './constants'
import { isBuyTriggerRule, type ServerAutoTriggerRule } from './autoTriggerMath'
import type { TradeMatchingMethod } from './tradeMatchingEngine'

export interface SellSnapshot {
  blockId: string
  sourceOrderIds: string[]
  blockQty: number
  lockedQty: number
  method: TradeMatchingMethod
  orders: string
  triggers: string
}

type SellSources = Pick<SellSnapshot, 'blockId' | 'sourceOrderIds'>

export const sharesSellSources = (a: SellSources, b: SellSources) =>
  a.blockId === b.blockId || a.sourceOrderIds.includes(b.blockId) || b.sourceOrderIds.includes(a.blockId)
  || a.sourceOrderIds.some(id => b.sourceOrderIds.includes(id))

export const blocksSale = (rule: ServerAutoTriggerRule, selected: SellSources) =>
  !isBuyTriggerRule(rule) && (rule.status === 'pending' || (rule.status === 'active' && rule.blockId !== selected.blockId))
  && (sharesSellSources(rule, selected) || (!rule.sourceOrderIds.length && !rule.blockId.startsWith('order-')))

export const sellOrderSignature = (orders: OrderData[]) => JSON.stringify(orders
  .filter(order => order.type === OrderSide.SELL)
  .map(order => [order.id, order.qty, order.price])
  .toSorted(([a], [b]) => String(a).localeCompare(String(b))))

export const sellTriggerSignature = (rules: ServerAutoTriggerRule[], pair: string, blockId: string) =>
  JSON.stringify(rules.filter(rule => rule.pair === pair && rule.blockId === blockId && !isBuyTriggerRule(rule)
    && (rule.status === 'active' || rule.status === 'pending'))
    .map(rule => [rule.id, rule.status, rule.qty, rule.targetPrice, rule.trailPct, rule.armed])
    .toSorted(([a], [b]) => String(a).localeCompare(String(b))))
