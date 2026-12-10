import { normalizeLegacyPair, OrderSide } from '~/utils/constants'
import {
  decodeBlockOrderLinkId,
  MATCHING_QTY_EPSILON,
  matchTradeHistory,
  sourceIdMatchesOrderLink,
  type TradeMatchingMethod,
} from '~/utils/tradeMatchingEngine'

export const LADDER_QTY_EPSILON = MATCHING_QTY_EPSILON
const LADDER_DUST_USD_THRESHOLD = 0.05

/**
 * Treats sub-qtyStep (literally 0 sellable steps on Bybit) or sub-5-cent fee/rounding
 * remainders after a full sell as closed dust so ghost "0 BTC" blocks never linger on the ladder.
 */
export const isDustOpenLot = (qty: number, entryPrice: number, qtyStep?: string): boolean => {
  if (!Number.isFinite(qty) || qty <= LADDER_QTY_EPSILON) return true
  const parsedStep = qtyStep ? Number(qtyStep) : 0
  if (Number.isFinite(parsedStep) && parsedStep > 0 && qty < parsedStep * (1 - 1e-9)) {
    return true
  }
  if (Number.isFinite(entryPrice) && entryPrice > 0 && qty * entryPrice < LADDER_DUST_USD_THRESHOLD) {
    return true
  }
  return false
}

export type AutoSellMode = 'limit' | 'auto' | 'trailing'

export interface LadderTradeLike {
  id: string
  orderId?: string
  orderLinkId?: string
  type: string
  price: number
  qty: number
  amount?: number
  timestamp: number
}

export interface LadderOrderLike {
  id: string
  type: OrderSide | string
  price: number
  qty: number
  orderLinkId?: string
}

export interface LadderOpenLot {
  sourceOrderId: string
  entryPrice: number
  qty: number
  timestamp: number
}

export interface LadderMergedGroup {
  id: string
  sourceOrderIds: string[]
  createdAt: number
}

export interface LadderSellAttribution {
  id: string
  sourceOrderIds: string[]
  qty: number
  createdAt: number
}

export interface LadderAutoSellRule {
  id?: string
  blockId: string
  mode: AutoSellMode
  profitPct: number
  trailPct?: number
  qty: number
  targetPrice: number
  armed?: boolean
  highWater?: number
  trailStopPrice?: number
  status?: 'active' | 'triggered' | 'failed'
  lastError?: string
  enabled: boolean
  createdAt: number
}

export interface GridBuyLevel {
  index: number
  price: number
  qty: number
  usdt: number
}

export interface BlockOrderCoverage {
  blockId: string
  limitOrderQty: number
  triggerQty: number
  rawTriggerQty: number
  totalCoveredQty: number
  rawTotalCoveredQty: number
  freeQty: number
  limitPct: number
  triggerPct: number
  coveredPct: number
  rawCoveredPct: number
  isOverAllocated: boolean
  linkedOrderIds: string[]
  linkedOrderAllocations?: Record<string, number>
}

/**
 * Allocates active Bybit SELL limit orders and active server Auto/Trailing triggers
 * across open buy blocks so each block visually shows how much of its volume is already
 * covered by orders vs free.
 */
const toRuleList = (entry?: LadderAutoSellRule | LadderAutoSellRule[]): LadderAutoSellRule[] => {
  if (!entry) return []
  return Array.isArray(entry) ? entry : [entry]
}

const blockMatchesOrderLink = (
  block: LadderBuyBlock,
  decoded: { kind: 'single' | 'merged'; sourceSuffix: string } | null
): boolean => {
  if (!decoded) return false
  return block.sourceOrderIds.some(sourceId => sourceIdMatchesOrderLink(sourceId, decoded))
}

export const computeBlockOrderCoverage = ({
  blocks,
  orders,
  autoSellRules = {},
}: {
  blocks: LadderBuyBlock[]
  orders: LadderOrderLike[]
  autoSellRules?: Record<string, LadderAutoSellRule | LadderAutoSellRule[]>
}): Record<string, BlockOrderCoverage> => {
  const stateById = new Map<string, {
    block: LadderBuyBlock
    limitOrderQty: number
    triggerQty: number
    rawTriggerQty: number
    linkedOrderIds: Set<string>
    linkedOrderAllocations: Record<string, number>
  }>()

  for (const block of blocks) {
    stateById.set(block.id, {
      block,
      limitOrderQty: 0,
      triggerQty: 0,
      rawTriggerQty: 0,
      linkedOrderIds: new Set<string>(),
      linkedOrderAllocations: {},
    })
  }

  const realSellOrders = orders
    .filter(order => (order.type === OrderSide.SELL || order.type === 'SELL') && order.qty > LADDER_QTY_EPSILON && order.price > 0)
    .map(order => ({ ...order, remainingQty: order.qty }))
    .sort((a, b) => a.price - b.price)

  // 1. Allocate ALL active server Auto / Trailing triggers directly to their owning block
  for (const block of blocks) {
    const rules = toRuleList(autoSellRules[block.id])
    let triggerSum = 0
    for (const rule of rules) {
      if (!rule?.enabled || (rule.mode !== 'auto' && rule.mode !== 'trailing')) continue
      triggerSum += Math.max(0, rule.qty)
    }
    if (triggerSum > LADDER_QTY_EPSILON) {
      const entry = stateById.get(block.id)!
      entry.rawTriggerQty = triggerSum
      entry.triggerQty = Math.min(block.qty, triggerSum)
    }
  }

  const remainingCapacity = (blockId: string) => {
    const entry = stateById.get(blockId)
    if (!entry) return 0
    return Math.max(0, entry.block.qty - entry.limitOrderQty - entry.triggerQty)
  }

  // 2a. Exact match by exchange orderLinkId tag (100% deterministic for panel-created Limit Sell orders).
  // Single-lot tags (blk_...) always stay on their owning block even if triggers or duplicate limit orders
  // already exceed 100%, so tagged orders never leak onto neighbor blocks and over-allocation is surfaced.
  // Merged-group tags (mrg_...) cap at block.qty - limitOrderQty so unmerged groups distribute remainder cleanly.
  for (const sellOrder of realSellOrders) {
    if (sellOrder.remainingQty <= LADDER_QTY_EPSILON || !sellOrder.orderLinkId) continue
    const decoded = decodeBlockOrderLinkId(sellOrder.orderLinkId)
    if (!decoded) continue
    const matchingBlock = blocks.find((block) => {
      if (!blockMatchesOrderLink(block, decoded)) return false
      if (decoded.kind === 'single') return true
      const entry = stateById.get(block.id)
      return Boolean(entry && entry.block.qty - entry.limitOrderQty > LADDER_QTY_EPSILON)
    })
    if (!matchingBlock) continue
    const entry = stateById.get(matchingBlock.id)!
    const take = decoded.kind === 'single'
      ? sellOrder.remainingQty
      : Math.min(sellOrder.remainingQty, Math.max(0, entry.block.qty - entry.limitOrderQty))
    if (take > LADDER_QTY_EPSILON) {
      entry.limitOrderQty += take
      entry.linkedOrderIds.add(sellOrder.id)
      entry.linkedOrderAllocations[sellOrder.id] = (entry.linkedOrderAllocations[sellOrder.id] ?? 0) + take
      sellOrder.remainingQty -= take
    }
  }

  // 2b. Next match real SELL orders to blocks that have an explicit limit rule targeting that price
  for (const sellOrder of realSellOrders) {
    if (sellOrder.remainingQty <= LADDER_QTY_EPSILON) continue

    let bestBlockId: string | null = null
    let bestRelDiff = 0.015

    for (const block of blocks) {
      if (remainingCapacity(block.id) <= LADDER_QTY_EPSILON) continue
      const limitRules = toRuleList(autoSellRules[block.id]).filter(
        rule => rule?.enabled && rule.mode === 'limit' && rule.targetPrice > 0
      )
      for (const rule of limitRules) {
        const relDiff = Math.abs(sellOrder.price - rule.targetPrice) / Math.max(rule.targetPrice, 1e-8)
        if (relDiff <= bestRelDiff) {
          bestRelDiff = relDiff
          bestBlockId = block.id
        }
      }
    }

    if (bestBlockId) {
      const entry = stateById.get(bestBlockId)!
      const cap = remainingCapacity(bestBlockId)
      const take = Math.min(sellOrder.remainingQty, cap)
      if (take > LADDER_QTY_EPSILON) {
        entry.limitOrderQty += take
        entry.linkedOrderIds.add(sellOrder.id)
        entry.linkedOrderAllocations[sellOrder.id] = (entry.linkedOrderAllocations[sellOrder.id] ?? 0) + take
        sellOrder.remainingQty -= take
      }
    }
  }

  // 3. Allocate remaining real SELL orders to uncovered blocks:
  // prefer blocks below the sell order price (profitable sells), nearest entryPrice first
  for (const sellOrder of realSellOrders) {
    while (sellOrder.remainingQty > LADDER_QTY_EPSILON) {
      const candidates = blocks.filter(block => remainingCapacity(block.id) > LADDER_QTY_EPSILON)
      if (candidates.length === 0) break

      const belowOrder = candidates.filter(block => block.entryPrice <= sellOrder.price + 1e-8)
      const pool = belowOrder.length > 0 ? belowOrder : candidates

      pool.sort((a, b) => {
        const distA = Math.abs(sellOrder.price - a.entryPrice)
        const distB = Math.abs(sellOrder.price - b.entryPrice)
        return distA - distB
      })

      const chosen = pool[0]
      if (!chosen) break

      const entry = stateById.get(chosen.id)!
      const cap = remainingCapacity(chosen.id)
      const take = Math.min(sellOrder.remainingQty, cap)
      if (take <= LADDER_QTY_EPSILON) break

      entry.limitOrderQty += take
      entry.linkedOrderIds.add(sellOrder.id)
      entry.linkedOrderAllocations[sellOrder.id] = (entry.linkedOrderAllocations[sellOrder.id] ?? 0) + take
      sellOrder.remainingQty -= take
    }
  }

  const result: Record<string, BlockOrderCoverage> = {}
  for (const [blockId, entry] of stateById.entries()) {
    const qty = entry.block.qty
    const rawTotalCoveredQty = entry.limitOrderQty + entry.rawTriggerQty
    const totalCoveredQty = Math.min(qty, entry.limitOrderQty + entry.triggerQty)
    const freeQty = Math.max(0, qty - totalCoveredQty)
    const limitPct = qty > LADDER_QTY_EPSILON ? Math.min(100, (entry.limitOrderQty / qty) * 100) : 0
    const triggerPct = qty > LADDER_QTY_EPSILON ? Math.min(100 - limitPct, (entry.triggerQty / qty) * 100) : 0
    const coveredPct = Math.min(100, limitPct + triggerPct)
    const rawCoveredPct = qty > LADDER_QTY_EPSILON ? (rawTotalCoveredQty / qty) * 100 : 0
    const isOverAllocated = qty > LADDER_QTY_EPSILON && rawTotalCoveredQty > qty * 1.001 + LADDER_QTY_EPSILON

    result[blockId] = {
      blockId,
      limitOrderQty: entry.limitOrderQty,
      triggerQty: entry.triggerQty,
      rawTriggerQty: entry.rawTriggerQty,
      totalCoveredQty,
      rawTotalCoveredQty,
      freeQty,
      limitPct,
      triggerPct,
      coveredPct,
      rawCoveredPct,
      isOverAllocated,
      linkedOrderIds: [...entry.linkedOrderIds],
      linkedOrderAllocations: entry.linkedOrderAllocations,
    }
  }

  return result
}

export interface EmergencySellCancelPlan {
  closesBlock: boolean
  orderIdsToCancel: string[]
  triggerIdsToCancel: string[]
  cancelledLimitQty: number
  cancelledTriggerQty: number
}

/**
 * Determines the minimal set of linked Limit Sell orders and active server triggers
 * on a block that must be force-cancelled before an emergency Market Sell of `sellQty`
 * so exchange-locked coins are freed and remaining allocations never exceed what is left.
 */
export const planEmergencySellCancellations = ({
  blockQty,
  entryPrice,
  sellQty,
  qtyStep,
  linkedOrders = [],
  activeTriggers = [],
}: {
  blockQty: number
  entryPrice: number
  sellQty: number
  qtyStep?: string
  linkedOrders?: Array<{ id: string; qty: number; allocatedQty?: number; price: number }>
  activeTriggers?: Array<{ id?: string; qty: number; targetPrice: number; armed?: boolean }>
}): EmergencySellCancelPlan => {
  if (!Number.isFinite(blockQty) || blockQty <= LADDER_QTY_EPSILON || !Number.isFinite(sellQty) || sellQty <= LADDER_QTY_EPSILON) {
    return {
      closesBlock: false,
      orderIdsToCancel: [],
      triggerIdsToCancel: [],
      cancelledLimitQty: 0,
      cancelledTriggerQty: 0,
    }
  }

  const uniqueOrders: Array<{ id: string; qty: number; allocatedQty: number; price: number }> = []
  const seenOrderIds = new Set<string>()
  for (const order of linkedOrders) {
    if (!order.id || seenOrderIds.has(order.id)) continue
    const qty = Number.isFinite(order.qty) ? Math.max(0, order.qty) : 0
    if (qty <= LADDER_QTY_EPSILON) continue
    const rawAlloc = order.allocatedQty !== undefined && Number.isFinite(order.allocatedQty)
      ? Math.max(0, Math.min(qty, order.allocatedQty))
      : qty
    const allocatedQty = rawAlloc > LADDER_QTY_EPSILON ? rawAlloc : qty
    seenOrderIds.add(order.id)
    uniqueOrders.push({ id: order.id, qty, allocatedQty, price: Number.isFinite(order.price) ? order.price : 0 })
  }

  const uniqueTriggers: Array<{ id: string; qty: number; targetPrice: number; armed?: boolean }> = []
  const seenTriggerIds = new Set<string>()
  for (const trigger of activeTriggers) {
    if (!trigger.id || seenTriggerIds.has(trigger.id)) continue
    const qty = Number.isFinite(trigger.qty) ? Math.max(0, trigger.qty) : 0
    if (qty <= LADDER_QTY_EPSILON) continue
    seenTriggerIds.add(trigger.id)
    uniqueTriggers.push({
      id: trigger.id,
      qty,
      targetPrice: Number.isFinite(trigger.targetPrice) ? trigger.targetPrice : 0,
      armed: trigger.armed,
    })
  }

  const remainingAfterSell = Math.max(0, blockQty - sellQty)
  const closesBlock = sellQty >= blockQty * 0.995
    || isDustOpenLot(remainingAfterSell, entryPrice, qtyStep)

  if (closesBlock) {
    return {
      closesBlock: true,
      orderIdsToCancel: uniqueOrders.map(o => o.id),
      triggerIdsToCancel: uniqueTriggers.map(t => t.id),
      cancelledLimitQty: uniqueOrders.reduce((sum, o) => sum + o.qty, 0),
      cancelledTriggerQty: uniqueTriggers.reduce((sum, t) => sum + t.qty, 0),
    }
  }

  const tol = Math.max(1e-8, blockQty * 1e-9)
  const orderIdsToCancel: string[] = []
  const triggerIdsToCancel: string[] = []
  let cancelledLimitQty = 0
  let cancelledTriggerQty = 0

  // 1. Free exchange-locked Limit Sell orders (farthest/highest price first) until remaining block-allocated limits fit inside remainingAfterSell
  let remainingLimitQty = uniqueOrders.reduce((sum, o) => sum + o.allocatedQty, 0)
  if (remainingLimitQty > remainingAfterSell + tol) {
    const ordersByPriority = uniqueOrders.toSorted((a, b) => b.price - a.price)
    for (const order of ordersByPriority) {
      if (remainingLimitQty <= remainingAfterSell + tol) break
      orderIdsToCancel.push(order.id)
      cancelledLimitQty += order.qty
      remainingLimitQty = Math.max(0, remainingLimitQty - order.allocatedQty)
    }
  }

  // 2. Cancel conflicting server triggers (unarmed & farthest target first) so limits + triggers <= remainingAfterSell
  const triggerBudget = Math.max(0, remainingAfterSell - remainingLimitQty)
  let remainingTriggerQty = uniqueTriggers.reduce((sum, t) => sum + t.qty, 0)
  if (remainingTriggerQty > triggerBudget + tol) {
    const triggersByPriority = uniqueTriggers.toSorted((a, b) => {
      if (Boolean(a.armed) !== Boolean(b.armed)) return a.armed ? 1 : -1
      return b.targetPrice - a.targetPrice
    })
    for (const trigger of triggersByPriority) {
      if (remainingTriggerQty <= triggerBudget + tol) break
      triggerIdsToCancel.push(trigger.id)
      cancelledTriggerQty += trigger.qty
      remainingTriggerQty = Math.max(0, remainingTriggerQty - trigger.qty)
    }
  }

  return {
    closesBlock: false,
    orderIdsToCancel,
    triggerIdsToCancel,
    cancelledLimitQty,
    cancelledTriggerQty,
  }
}

export interface OrderLinkEstimate {
  orderId: string
  avgEntryPrice: number
  linkedBlockIds: string[]
}

/**
 * Computes the weighted-average buy entry price and linked block IDs for each active SELL order
 * using the block-to-order coverage map, enabling live expected PnL display and reverse hover highlight.
 */
export const computeOrderLinkEstimates = ({
  blocks,
  orders,
  coverage,
}: {
  blocks: LadderBuyBlock[]
  orders: LadderOrderLike[]
  coverage: Record<string, BlockOrderCoverage>
}): Record<string, OrderLinkEstimate> => {
  const blockById = new Map(blocks.map(b => [b.id, b]))
  const agg = new Map<string, { cost: number; weight: number; blockIds: Set<string> }>()

  for (const [blockId, cov] of Object.entries(coverage)) {
    const block = blockById.get(blockId)
    if (!block || block.entryPrice <= 0 || cov.linkedOrderIds.length === 0) continue
    const weight = Math.max(cov.limitOrderQty, LADDER_QTY_EPSILON) / cov.linkedOrderIds.length
    for (const orderId of cov.linkedOrderIds) {
      const existing = agg.get(orderId) ?? { cost: 0, weight: 0, blockIds: new Set<string>() }
      existing.cost += block.entryPrice * weight
      existing.weight += weight
      existing.blockIds.add(blockId)
      agg.set(orderId, existing)
    }
  }

  const result: Record<string, OrderLinkEstimate> = {}
  for (const order of orders) {
    if (order.type !== OrderSide.SELL && order.type !== 'SELL') continue
    const entry = agg.get(order.id)
    if (!entry || entry.weight <= 0) continue
    result[order.id] = {
      orderId: order.id,
      avgEntryPrice: entry.cost / entry.weight,
      linkedBlockIds: [...entry.blockIds],
    }
  }

  return result
}

export const computeSimulatedBreakEven = ({
  currentOpenQty,
  currentBreakEvenPrice,
  plannedBuys,
}: {
  currentOpenQty: number
  currentBreakEvenPrice: number
  plannedBuys: Array<{ price: number; qty: number }>
}): { nextBePrice: number; deltaPct: number; addedQty: number; addedUsdt: number } | null => {
  let addedQty = 0
  let addedUsdt = 0
  for (const buy of plannedBuys) {
    if (!Number.isFinite(buy.price) || buy.price <= 0 || !Number.isFinite(buy.qty) || buy.qty <= 0) continue
    addedQty += buy.qty
    addedUsdt += buy.price * buy.qty
  }
  if (addedQty <= LADDER_QTY_EPSILON || addedUsdt <= 0) return null

  const safeOpenQty = Number.isFinite(currentOpenQty) && currentOpenQty > LADDER_QTY_EPSILON ? currentOpenQty : 0
  const safeBe = Number.isFinite(currentBreakEvenPrice) && currentBreakEvenPrice > 0 ? currentBreakEvenPrice : 0
  const currentCost = safeOpenQty * safeBe
  const totalQty = safeOpenQty + addedQty
  if (totalQty <= LADDER_QTY_EPSILON) return null

  const nextBePrice = (currentCost + addedUsdt) / totalQty
  const deltaPct = safeBe > 0 ? ((nextBePrice - safeBe) / safeBe) * 100 : 0

  return {
    nextBePrice,
    deltaPct,
    addedQty,
    addedUsdt,
  }
}

export const buildGridBuyOrders = ({
  startPrice,
  stepPct,
  levels,
  totalUsdt,
}: {
  startPrice: number
  stepPct: number
  levels: number
  totalUsdt: number
}): GridBuyLevel[] => {
  if (!Number.isFinite(startPrice) || startPrice <= 0) return []
  if (!Number.isFinite(totalUsdt) || totalUsdt <= 0) return []

  const count = Math.max(1, Math.min(8, Math.floor(levels)))
  const clampedStep = Math.max(0.1, Math.min(25, Number.isFinite(stepPct) ? stepPct : 2))
  const factors: number[] = []
  for (let i = 0; i < count; i++) {
    const factor = 1 - (clampedStep / 100) * i
    if (factor <= 0.05) break
    factors.push(factor)
  }
  if (factors.length === 0) return []

  const usdtPerLevel = totalUsdt / factors.length
  return factors.map((factor, i) => {
    const price = startPrice * factor
    return {
      index: i + 1,
      price,
      qty: usdtPerLevel / price,
      usdt: usdtPerLevel,
    }
  })
}

export interface LadderBuyBlock {
  id: string
  sourceOrderIds: string[]
  entryPrice: number
  qty: number
  cost: number
  currentValue: number
  pnlUsd: number
  pnlPct: number
  timestamp: number
  isMerged: boolean
  mergedCount: number
  constituentLots: LadderOpenLot[]
}

export interface PriceViewport {
  minPrice: number
  maxPrice: number
  span: number
  centerPrice: number
}

export interface PriceTick {
  price: number
  yPct: number
}

export interface BlockLayoutPosition {
  id: string
  anchorY: number
  displayY: number
  nudged: boolean
}

export const calculateAutoSellTargetPrice = (entryPrice: number, profitPct: number) => {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return 0
  if (!Number.isFinite(profitPct) || profitPct <= 0) return entryPrice
  return entryPrice * (1 + profitPct / 100)
}

/**
 * Extracts open buy lots from trade history using the unified matching engine
 * (Grid-Match by default, or LIFO / FIFO).
 */
export const getAttributedOpenBuyLots = (
  trades: LadderTradeLike[],
  attributions: LadderSellAttribution[] = [],
  method: TradeMatchingMethod = 'grid'
): LadderOpenLot[] => {
  return matchTradeHistory({
    trades,
    method,
    sellAttributions: attributions,
  }).openLots
}

/**
 * Builds price ladder blocks from full trade history, applying persisted user merge groups
 * (moving merged blocks to their weighted average purchase price).
 */
export const buildPriceLadderBlocks = ({
  trades,
  currentPrice,
  mergedGroups = [],
  sellAttributions = [],
  matchingMethod = 'grid',
  prematchedOpenLots,
  qtyStep,
}: {
  trades: LadderTradeLike[]
  currentPrice: number
  mergedGroups?: LadderMergedGroup[]
  sellAttributions?: LadderSellAttribution[]
  matchingMethod?: TradeMatchingMethod
  prematchedOpenLots?: LadderOpenLot[]
  qtyStep?: string
}): LadderBuyBlock[] => {
  const rawOpenLots = prematchedOpenLots ?? getAttributedOpenBuyLots(trades, sellAttributions, matchingMethod)
  const openLots = rawOpenLots.filter(lot => !isDustOpenLot(lot.qty, lot.entryPrice, qtyStep))
  if (openLots.length === 0) return []

  const lotById = new Map(openLots.map(lot => [lot.sourceOrderId, lot]))
  const consumedLotIds = new Set<string>()
  const blocks: LadderBuyBlock[] = []

  const createBlock = (id: string, constituentLots: LadderOpenLot[], isMerged: boolean): LadderBuyBlock => {
    const qty = constituentLots.reduce((sum, lot) => sum + lot.qty, 0)
    const cost = constituentLots.reduce((sum, lot) => sum + lot.entryPrice * lot.qty, 0)
    const entryPrice = qty > 0 ? cost / qty : 0
    const effectivePrice = currentPrice > 0 ? currentPrice : entryPrice
    const currentValue = effectivePrice * qty
    const pnlUsd = (effectivePrice - entryPrice) * qty
    const pnlPct = entryPrice > 0 ? ((effectivePrice - entryPrice) / entryPrice) * 100 : 0
    const timestamp = constituentLots.reduce((minTs, lot) => Math.min(minTs, lot.timestamp), constituentLots[0]?.timestamp ?? 0)

    return {
      id,
      sourceOrderIds: constituentLots.map(lot => lot.sourceOrderId),
      entryPrice,
      qty,
      cost,
      currentValue,
      pnlUsd,
      pnlPct,
      timestamp,
      isMerged,
      mergedCount: constituentLots.length,
      constituentLots,
    }
  }

  for (const group of mergedGroups) {
    const matchingLots: LadderOpenLot[] = []
    for (const sourceOrderId of group.sourceOrderIds) {
      if (consumedLotIds.has(sourceOrderId)) continue
      const lot = lotById.get(sourceOrderId)
      if (!lot) continue
      matchingLots.push(lot)
      consumedLotIds.add(sourceOrderId)
    }

    if (matchingLots.length >= 2) {
      blocks.push(createBlock(group.id, matchingLots, true))
    } else if (matchingLots.length === 1 && matchingLots[0]) {
      // Single remaining open lot from a merged group falls back to normal block
      blocks.push(createBlock(matchingLots[0].sourceOrderId, [matchingLots[0]], false))
    }
  }

  for (const lot of openLots) {
    if (consumedLotIds.has(lot.sourceOrderId)) continue
    blocks.push(createBlock(lot.sourceOrderId, [lot], false))
  }

  // Highest price first (matches top-to-bottom price ladder)
  return blocks.sort((a, b) => b.entryPrice - a.entryPrice)
}

/**
 * Lightweight O(K) live-price update for already-matched blocks so WebSocket
 * price ticks never re-run 180d trade matching or merge group assembly.
 */
export const applyLivePriceToBlocks = (blocks: LadderBuyBlock[], currentPrice: number): LadderBuyBlock[] => {
  if (blocks.length === 0) return blocks
  return blocks.map((block) => {
    const effectivePrice = currentPrice > 0 ? currentPrice : block.entryPrice
    const currentValue = effectivePrice * block.qty
    const pnlUsd = (effectivePrice - block.entryPrice) * block.qty
    const pnlPct = block.entryPrice > 0 ? ((effectivePrice - block.entryPrice) / block.entryPrice) * 100 : 0
    return {
      ...block,
      currentValue,
      pnlUsd,
      pnlPct,
    }
  })
}

export const computeMergedPreview = (blocks: LadderBuyBlock[]) => {
  const qty = blocks.reduce((sum, block) => sum + block.qty, 0)
  const cost = blocks.reduce((sum, block) => sum + block.entryPrice * block.qty, 0)
  const avgPrice = qty > 0 ? cost / qty : 0
  return {
    count: blocks.length,
    qty,
    cost,
    avgPrice,
  }
}

export interface PriceViewportAnchor {
  baseCenter: number
  baseSpan: number
}

export interface SavedPriceViewport {
  zoom: number
  panOffsetRatio: number
  baseCenter?: number
  baseSpan?: number
}

export const LADDER_MIN_ZOOM = 0.15
export const LADDER_MAX_ZOOM = 16
export const LADDER_MAX_PAN_RATIO = 12

const toStoredPrecision = (value: number) => Number(value.toPrecision(12))

export const normalizeSavedPriceViewport = (raw: unknown): SavedPriceViewport | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const z = Number(record.zoom)
  const p = Number(record.panOffsetRatio)
  const hasZoom = record.zoom !== undefined && Number.isFinite(z)
  const hasPan = record.panOffsetRatio !== undefined && Number.isFinite(p)
  const baseCenter = Number(record.baseCenter)
  const baseSpan = Number(record.baseSpan)
  const hasAnchor = Number.isFinite(baseCenter) && baseCenter > 0 && Number.isFinite(baseSpan) && baseSpan > 0

  if (!hasZoom && !hasPan && !hasAnchor) return null

  const normalized: SavedPriceViewport = {
    zoom: hasZoom
      ? Number(Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, z)).toFixed(3))
      : 1,
    panOffsetRatio: hasPan
      ? Number(Math.min(LADDER_MAX_PAN_RATIO, Math.max(-LADDER_MAX_PAN_RATIO, p)).toFixed(5))
      : 0,
  }

  if (hasAnchor) {
    normalized.baseCenter = toStoredPrecision(baseCenter)
    normalized.baseSpan = toStoredPrecision(baseSpan)
  }

  return normalized
}

export const parseSavedViewportMap = (
  rawJson: string | null | undefined,
  exchangeId = 'bybit'
): Record<string, SavedPriceViewport> => {
  if (!rawJson) return {}
  try {
    const parsed = JSON.parse(rawJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, SavedPriceViewport> = {}
    for (const [pair, value] of Object.entries(parsed as Record<string, unknown>)) {
      const normalized = normalizeSavedPriceViewport(value)
      if (!normalized) continue
      const canonical = normalizeLegacyPair(pair, exchangeId)
      if (!(canonical in out) || canonical === pair) {
        out[canonical] = normalized
      }
    }
    return out
  } catch {
    return {}
  }
}

export const mergeSavedViewportEntry = (
  rawJson: string | null | undefined,
  pair: string,
  entry: SavedPriceViewport,
  exchangeId = 'bybit'
): Record<string, SavedPriceViewport> => {
  const map = parseSavedViewportMap(rawJson, exchangeId)
  const canonical = normalizeLegacyPair(pair, exchangeId)
  const normalized = normalizeSavedPriceViewport(entry)
  if (!canonical || !normalized) return map
  return {
    ...map,
    [canonical]: normalized,
  }
}

const isApproxEqual = (a: number | undefined, b: number | undefined, relTol = 1e-9, absTol = 1e-12) => {
  if (a === undefined && b === undefined) return true
  if (a === undefined || b === undefined) return false
  return Math.abs(a - b) <= Math.max(absTol, Math.max(Math.abs(a), Math.abs(b)) * relTol)
}

export const areSavedViewportsEqual = (a: SavedPriceViewport | null, b: SavedPriceViewport | null): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  return (
    isApproxEqual(a.zoom, b.zoom, 1e-6, 1e-4)
    && isApproxEqual(a.panOffsetRatio, b.panOffsetRatio, 1e-6, 1e-6)
    && isApproxEqual(a.baseCenter, b.baseCenter, 1e-9, 1e-12)
    && isApproxEqual(a.baseSpan, b.baseSpan, 1e-9, 1e-12)
  )
}

export const createPriceViewportAnchor = ({
  currentPrice,
  blocks,
  orders = [],
}: {
  currentPrice: number
  blocks: Array<{ entryPrice: number }>
  orders?: Array<{ price: number }>
}): PriceViewportAnchor => {
  const validBlocks = blocks.map(b => b.entryPrice).filter(p => Number.isFinite(p) && p > 0)
  const validOrders = orders.map(o => o.price).filter(p => Number.isFinite(p) && p > 0)

  const refPrice = currentPrice > 0
    ? currentPrice
    : (validBlocks[0] ?? validOrders[0] ?? 100)

  // Build core range from live price + open buy blocks (excluding extreme >4x historical outliers when nearby blocks exist)
  const nearBlocks = currentPrice > 0
    ? validBlocks.filter(p => p >= currentPrice * 0.25 && p <= currentPrice * 4)
    : validBlocks
  const corePrices: number[] = []
  if (currentPrice > 0) corePrices.push(currentPrice)
  corePrices.push(...(nearBlocks.length > 0 ? nearBlocks : validBlocks))

  const coreMin = corePrices.length > 0 ? Math.min(...corePrices) : refPrice * 0.92
  const coreMax = corePrices.length > 0 ? Math.max(...corePrices) : refPrice * 1.08
  const coreSpan = Math.max(coreMax - coreMin, refPrice * 0.12)

  // Only include nearby orders in the default anchor so far-away moonbag orders (e.g. +200%)
  // do not crush the active trading range into a tiny sliver of the canvas
  const bandLow = Math.max(refPrice * 0.45, coreMin - coreSpan * 1.2)
  const bandHigh = Math.min(refPrice * 1.75, coreMax + coreSpan * 1.2)
  const includedOrders = validOrders.filter(p => p >= bandLow && p <= bandHigh)

  const prices = [...corePrices, ...includedOrders]
  if (prices.length === 0 && validOrders.length > 0) {
    prices.push(...validOrders)
  }

  const dataMin = prices.length > 0 ? Math.min(...prices) : refPrice * 0.92
  const dataMax = prices.length > 0 ? Math.max(...prices) : refPrice * 1.08

  const minNaturalSpan = refPrice * 0.14
  const dataSpan = Math.max(dataMax - dataMin, 0)
  const baseSpan = Math.max(dataSpan * 1.35, minNaturalSpan)
  const baseCenter = prices.length > 1
    ? (dataMax + dataMin) / 2
    : refPrice

  return {
    baseCenter,
    baseSpan,
  }
}

export const computePriceViewport = ({
  currentPrice,
  blocks,
  orders = [],
  autoSellTargets = [],
  anchor,
  zoom = 1,
  panOffsetRatio = 0,
}: {
  currentPrice: number
  blocks: Array<{ entryPrice: number }>
  orders?: Array<{ price: number }>
  autoSellTargets?: number[]
  anchor?: PriceViewportAnchor | null
  zoom?: number
  panOffsetRatio?: number
}): PriceViewport => {
  const resolvedAnchor = anchor && anchor.baseSpan > 0 && anchor.baseCenter > 0
    ? anchor
    : createPriceViewportAnchor({
        currentPrice,
        blocks,
        orders: [
          ...orders,
          ...autoSellTargets.filter(price => price > 0).map(price => ({ price })),
        ],
      })

  const clampedZoom = Math.min(LADDER_MAX_ZOOM, Math.max(LADDER_MIN_ZOOM, zoom))
  const span = resolvedAnchor.baseSpan / clampedZoom
  const shiftedCenter = Math.max(span * 0.501, resolvedAnchor.baseCenter + panOffsetRatio * resolvedAnchor.baseSpan)
  const minPrice = Math.max(0, shiftedCenter - span / 2)
  const maxPrice = minPrice + span

  return {
    minPrice,
    maxPrice,
    span,
    centerPrice: (minPrice + maxPrice) / 2,
  }
}

export const priceToPercentY = (price: number, minPrice: number, maxPrice: number) => {
  const span = maxPrice - minPrice
  if (span <= 0) return 50
  return ((maxPrice - price) / span) * 100
}

export const yRatioToPrice = (ratio: number, minPrice: number, maxPrice: number) => {
  const clamped = Math.min(1, Math.max(0, ratio))
  return maxPrice - clamped * (maxPrice - minPrice)
}

export const generateNicePriceTicks = (minPrice: number, maxPrice: number, targetCount = 10): PriceTick[] => {
  const span = maxPrice - minPrice
  if (!Number.isFinite(span) || span <= 0) return []

  const roughStep = span / Math.max(2, targetCount)
  const exponent = Math.floor(Math.log10(roughStep))
  const magnitude = 10 ** exponent
  const fraction = roughStep / magnitude

  let niceFraction: number
  if (fraction <= 1) niceFraction = 1
  else if (fraction <= 2) niceFraction = 2
  else if (fraction <= 2.5) niceFraction = 2.5
  else if (fraction <= 5) niceFraction = 5
  else niceFraction = 10

  const step = niceFraction * magnitude
  if (step <= 0) return []

  const firstTick = Math.ceil(minPrice / step) * step
  const ticks: PriceTick[] = []
  const maxIterations = 40

  for (let i = 0; i < maxIterations; i++) {
    const price = Number((firstTick + i * step).toPrecision(12))
    if (price > maxPrice + step * 1e-6) break
    if (price < minPrice - step * 1e-6) continue

    const yPct = priceToPercentY(price, minPrice, maxPrice)
    if (yPct >= 1 && yPct <= 99) {
      ticks.push({ price, yPct })
    }
  }

  return ticks
}

/**
 * Prevents collapsed buy blocks at nearly identical prices from overlapping completely
 * while keeping every cluster symmetrically centered on its true price Y coordinates
 * and strictly translation-invariant under vertical scrolling (no edge-clamping jumps).
 */
export const computeBlockLayoutPositions = (
  blocks: Array<{ id: string; entryPrice: number }>,
  minPrice: number,
  maxPrice: number,
  canvasHeightPx: number,
  minGapPx = 30
): Record<string, BlockLayoutPosition> => {
  if (blocks.length === 0 || canvasHeightPx <= 0) return {}

  const items = blocks
    .map((block) => {
      const yPct = priceToPercentY(block.entryPrice, minPrice, maxPrice)
      const anchorY = (yPct / 100) * canvasHeightPx
      return { id: block.id, anchorY, displayY: anchorY }
    })
    .sort((a, b) => a.anchorY - b.anchorY || a.id.localeCompare(b.id))

  // Pool Adjacent Violators (PAVA) minimizes sum((displayY - anchorY)^2) subject to displayY[i] - displayY[i-1] >= minGapPx
  const clusters: Array<{ start: number; end: number; sumW: number; count: number }> = []
  for (let i = 0; i < items.length; i++) {
    clusters.push({
      start: i,
      end: i,
      sumW: items[i]!.anchorY - i * minGapPx,
      count: 1,
    })
    while (clusters.length >= 2) {
      const prev = clusters[clusters.length - 2]!
      const curr = clusters[clusters.length - 1]!
      if (prev.sumW / prev.count > curr.sumW / curr.count) {
        prev.end = curr.end
        prev.sumW += curr.sumW
        prev.count += curr.count
        clusters.pop()
      } else {
        break
      }
    }
  }

  for (const cluster of clusters) {
    const meanW = cluster.sumW / cluster.count
    for (let i = cluster.start; i <= cluster.end; i++) {
      items[i]!.displayY = meanW + i * minGapPx
    }
  }

  return Object.fromEntries(
    items.map(item => [
      item.id,
      {
        id: item.id,
        anchorY: item.anchorY,
        displayY: item.displayY,
        nudged: Math.abs(item.displayY - item.anchorY) > 2,
      },
    ])
  )
}

export interface LadderGroupableTrigger {
  mode: 'auto' | 'trailing' | 'trailing_buy'
  armed?: boolean
  targetPrice: number
  trailStopPrice?: number
}

export interface LadderTriggerGroup<T extends LadderGroupableTrigger> {
  key: string
  mode: T['mode']
  armed: boolean
  price: number
  rules: T[]
}

/**
 * Merges armed trailing stops that converged to the same stop price (e.g. multiple
 * trailing sells tracking the same market peak) so stacked stops are never hidden
 * pixel-for-pixel behind one another. Unarmed draggable triggers always remain separate.
 */
export const groupCoincidentArmedTriggers = <T extends LadderGroupableTrigger>(
  rules: T[],
  getKey: (rule: T) => string,
  priceToleranceRatio = 0.0005
): Array<LadderTriggerGroup<T>> => {
  const groups: Array<LadderTriggerGroup<T>> = []

  const getEffectivePrice = (rule: T) => {
    if ((rule.mode === 'trailing' || rule.mode === 'trailing_buy') && rule.armed && rule.trailStopPrice && rule.trailStopPrice > 0) {
      return rule.trailStopPrice
    }
    return rule.targetPrice
  }

  for (const rule of rules) {
    const price = getEffectivePrice(rule)
    const isArmedTrailing = Boolean(
      rule.armed
      && (rule.mode === 'trailing' || rule.mode === 'trailing_buy')
      && Number.isFinite(price)
      && price > 0
    )

    if (isArmedTrailing) {
      const match = groups.find(g => (
        g.armed
        && g.mode === rule.mode
        && Math.abs(g.price - price) / Math.max(g.price, price, 1e-12) <= priceToleranceRatio
      ))
      if (match) {
        match.rules.push(rule)
        continue
      }
    }

    groups.push({
      key: isArmedTrailing ? `armed::${rule.mode}::${getKey(rule)}` : getKey(rule),
      mode: rule.mode,
      armed: isArmedTrailing,
      price,
      rules: [rule],
    })
  }

  return groups
}

export interface OrderDisplayMeta {
  showChip: boolean
  showAxis: boolean
  chipOffsetY: number
}

/**
 * Prevents dense open orders from stacking unreadable chips and axis pills on top of each other
 * or peeking halfway out from behind Buy Block bars, while keeping every dashed price line exact.
 */
export const computeOrderDisplayMeta = ({
  orders,
  highlightedIds,
  priorityOrderId = null,
  blockYPositions = [],
  avoidY = null,
  canvasHeightPx = Number.POSITIVE_INFINITY,
  minAxisGapPx = 15,
  minChipGapPx = 20,
  blockClearancePx = 22,
  avoidClearancePx = 24,
}: {
  orders: Array<{ id: string; yPx: number }>
  highlightedIds: Set<string>
  priorityOrderId?: string | null
  blockYPositions?: number[]
  avoidY?: number | null
  canvasHeightPx?: number
  minAxisGapPx?: number
  minChipGapPx?: number
  blockClearancePx?: number
  avoidClearancePx?: number
}): Record<string, OrderDisplayMeta> => {
  const priorityOf = (id: string) => {
    if (id === priorityOrderId) return 0
    if (highlightedIds.has(id)) return 1
    return 2
  }

  const ordered = orders.toSorted((a, b) => {
    const pDiff = priorityOf(a.id) - priorityOf(b.id)
    if (pDiff !== 0) return pDiff
    return a.yPx - b.yPx
  })

  const placedAxisYs: number[] = []
  const placedChipYs: number[] = []
  const result: Record<string, OrderDisplayMeta> = {}
  const maxChipY = Number.isFinite(canvasHeightPx) && canvasHeightPx > 28
    ? canvasHeightPx - 14
    : Number.POSITIVE_INFINITY

  const collidesHighlighted = (y: number) => {
    if (placedChipYs.some(placed => Math.abs(placed - y) < minChipGapPx)) return true
    if (avoidY !== null && Math.abs(avoidY - y) < avoidClearancePx) return true
    return false
  }

  for (const item of ordered) {
    const isPriority = item.id === priorityOrderId
    const isHighlighted = highlightedIds.has(item.id)

    if (isPriority) {
      placedAxisYs.push(item.yPx)
      placedChipYs.push(item.yPx)
      result[item.id] = { showChip: true, showAxis: true, chipOffsetY: 0 }
      continue
    }

    const axisBlocked = placedAxisYs.some(y => Math.abs(y - item.yPx) < minAxisGapPx)
    const showAxis = !axisBlocked
    if (showAxis) placedAxisYs.push(item.yPx)

    if (isHighlighted) {
      let targetY = item.yPx
      if (collidesHighlighted(targetY)) {
        const stepBase = avoidY !== null && Math.abs(avoidY - item.yPx) < avoidClearancePx
          ? avoidClearancePx
          : minChipGapPx
        const candidates: number[] = []
        for (let step = 0; step < 6; step++) {
          const delta = stepBase + step * minChipGapPx
          // Prefer nudging upward first when space exists, keeping both directions within canvas bounds
          if (item.yPx - delta >= 14) candidates.push(item.yPx - delta)
          if (item.yPx + delta <= maxChipY) candidates.push(item.yPx + delta)
        }
        const freeY = candidates.find(candidate => !collidesHighlighted(candidate))
        if (freeY !== undefined) targetY = freeY
      }
      placedChipYs.push(targetY)
      result[item.id] = {
        showChip: true,
        showAxis,
        chipOffsetY: targetY - item.yPx,
      }
      continue
    }

    const chipBlockedByOrder = placedChipYs.some(y => Math.abs(y - item.yPx) < minChipGapPx)
    const chipBlockedByBlock = blockYPositions.some(y => Math.abs(y - item.yPx) < blockClearancePx)
    const showChip = !chipBlockedByOrder && !chipBlockedByBlock
    if (showChip) placedChipYs.push(item.yPx)

    result[item.id] = { showChip, showAxis, chipOffsetY: 0 }
  }

  return result
}
