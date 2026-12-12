import { OrderSide } from '~/utils/constants'

export const MATCHING_QTY_EPSILON = 1e-12
const GRID_MIN_PROFIT_RATIO = 1.003 // Prefer buys at least +0.3% below sell price

export type TradeMatchingMethod = 'grid' | 'lifo' | 'fifo'

interface MatchableTrade {
  id: string
  orderId?: string
  orderLinkId?: string
  sourceOrderIds?: string[]
  type: string
  price: number
  qty: number
  amount?: number
  timestamp: number
}

interface TargetedSellAttribution {
  id: string
  sourceOrderIds: string[]
  qty: number
  createdAt: number
}

interface MatchedOpenLot {
  sourceOrderId: string
  entryPrice: number
  qty: number
  timestamp: number
}

export interface MatchedClosedDeal {
  id: string
  timestamp: number
  sellPrice: number
  avgEntryPrice: number
  qty: number
  proceeds: number
  cost: number
  pnlUsd: number
  pnlPct: number
  matchSource: 'link' | 'attribution' | TradeMatchingMethod
}

export interface TradeMatchingResult {
  openLots: MatchedOpenLot[]
  closedDeals: MatchedClosedDeal[]
}

const getTradeSourceOrderId = (trade: { id: string; orderId?: string }) => {
  return trade.orderId ? `order-${trade.orderId}` : `exec-${trade.id}`
}

/**
 * Encodes a compact Bybit orderLinkId (<= 36 chars) that permanently tags a Sell order
 * with the originating Buy lot on Bybit itself.
 */
const SINGLE_LINK_SUFFIX_MAX = 18
const MERGED_LINK_SUFFIX_MAX = 14

export const encodeBlockOrderLinkId = (sourceOrderIds: string[]): string | undefined => {
  if (!sourceOrderIds || sourceOrderIds.length === 0) return undefined
  const first = sourceOrderIds[0] ?? ''
  const clean = first.replace(/^(order|exec)-/, '').replace(/[^A-Za-z0-9]/g, '')
  if (!clean) return undefined

  const rnd = crypto.randomUUID().replaceAll('-', '').slice(0, 13)
  if (sourceOrderIds.length === 1) {
    return `blk_${clean.slice(-SINGLE_LINK_SUFFIX_MAX)}_${rnd}`.slice(0, 36)
  }
  return `mrg_${clean.slice(-MERGED_LINK_SUFFIX_MAX)}_${rnd}`.slice(0, 36)
}

export const decodeBlockOrderLinkId = (
  orderLinkId?: string
): { kind: 'single' | 'merged'; sourceSuffix: string } | null => {
  if (!orderLinkId || typeof orderLinkId !== 'string') return null
  const singleMatch = /^blk_([A-Za-z0-9]+)_[A-Za-z0-9]+$/.exec(orderLinkId.trim())
  if (singleMatch?.[1]) {
    return { kind: 'single', sourceSuffix: singleMatch[1] }
  }
  const mergedMatch = /^mrg_([A-Za-z0-9]+)_[A-Za-z0-9]+$/.exec(orderLinkId.trim())
  if (mergedMatch?.[1]) {
    return { kind: 'merged', sourceSuffix: mergedMatch[1] }
  }
  return null
}

/**
 * Matches a lot sourceOrderId against a decoded orderLinkId tag without false suffix
 * collisions on short IDs (e.g. "order-11" must not match "blk_1_...").
 */
export const sourceIdMatchesOrderLink = (
  sourceOrderId: string,
  decoded: { kind: 'single' | 'merged'; sourceSuffix: string }
): boolean => {
  const clean = sourceOrderId.replace(/^(order|exec)-/, '').replace(/[^A-Za-z0-9]/g, '')
  if (!clean || !decoded.sourceSuffix) return false
  const maxLen = decoded.kind === 'single' ? SINGLE_LINK_SUFFIX_MAX : MERGED_LINK_SUFFIX_MAX
  return decoded.sourceSuffix.length < maxLen
    ? clean === decoded.sourceSuffix
    : clean.endsWith(decoded.sourceSuffix)
}

const pickNextLotIndex = (
  lots: MatchedOpenLot[],
  sellPrice: number,
  method: TradeMatchingMethod
): number => {
  if (lots.length === 0) return -1
  if (method === 'fifo') return 0
  if (method === 'lifo') return lots.length - 1

  // Grid-Match (Nearest-Below):
  // 1. Prefer open buy lots at least +0.3% below sell price, choosing the closest below (highest entryPrice).
  // 2. Fallback to any open buy lot below sell price, choosing highest entryPrice.
  // 3. If selling at a loss below all buys, pick the nearest lot above sell price (lowest entryPrice).
  const targetThreshold = sellPrice / GRID_MIN_PROFIT_RATIO
  let bestComfortIdx = -1
  let bestComfortPrice = -1

  let bestBelowIdx = -1
  let bestBelowPrice = -1

  let bestAboveIdx = -1
  let bestAbovePrice = Number.POSITIVE_INFINITY

  for (let i = 0; i < lots.length; i++) {
    const lot = lots[i]
    if (!lot || lot.qty <= MATCHING_QTY_EPSILON) continue

    if (lot.entryPrice <= targetThreshold) {
      if (lot.entryPrice > bestComfortPrice) {
        bestComfortPrice = lot.entryPrice
        bestComfortIdx = i
      }
    }

    if (lot.entryPrice < sellPrice) {
      if (lot.entryPrice > bestBelowPrice) {
        bestBelowPrice = lot.entryPrice
        bestBelowIdx = i
      }
    } else if (lot.entryPrice < bestAbovePrice) {
      bestAbovePrice = lot.entryPrice
      bestAboveIdx = i
    }
  }

  if (bestComfortIdx !== -1) return bestComfortIdx
  if (bestBelowIdx !== -1) return bestBelowIdx
  return bestAboveIdx !== -1 ? bestAboveIdx : 0
}

/**
 * Matches BUY and SELL executions across the full loaded history using:
 * 1) Explicit Bybit orderLinkId tag (100% exchange-persisted ground truth)
 * 2) Local targeted sell attributions (for merged blocks)
 * 3) Selected matching strategy: 'grid' (Nearest-Below, default), 'lifo', or 'fifo'.
 */
export const matchTradeHistory = ({
  trades,
  method = 'grid',
  sellAttributions = [],
}: {
  trades: MatchableTrade[]
  method?: TradeMatchingMethod
  sellAttributions?: TargetedSellAttribution[]
}): TradeMatchingResult => {
  const sorted = trades.toSorted((a, b) => a.timestamp - b.timestamp)
  const lots: MatchedOpenLot[] = []
  const closedDeals: MatchedClosedDeal[] = []

  const pendingAttributions = sellAttributions
    .filter(item => item.qty > MATCHING_QTY_EPSILON && item.sourceOrderIds.length > 0)
    .map(item => ({
      sourceOrderIds: new Set(item.sourceOrderIds),
      remainingQty: item.qty,
      createdAt: item.createdAt,
    }))
    .sort((a, b) => a.createdAt - b.createdAt)

  const purgeEmptyLots = () => {
    for (let i = lots.length - 1; i >= 0; i--) {
      if ((lots[i]?.qty ?? 0) <= MATCHING_QTY_EPSILON) {
        lots.splice(i, 1)
      }
    }
  }

  const consumeFiltered = (qtyToConsume: number, predicate: (lot: MatchedOpenLot) => boolean) => {
    let remaining = qtyToConsume
    let consumedQty = 0
    let consumedCost = 0
    const consumedSourceIds = new Set<string>()

    for (let i = 0; i < lots.length && remaining > MATCHING_QTY_EPSILON; i++) {
      const lot = lots[i]
      if (!lot || lot.qty <= MATCHING_QTY_EPSILON || !predicate(lot)) continue

      const take = Math.min(lot.qty, remaining)
      lot.qty -= take
      remaining -= take
      consumedQty += take
      consumedCost += take * lot.entryPrice
      consumedSourceIds.add(lot.sourceOrderId)
    }

    purgeEmptyLots()
    return { remaining, consumedQty, consumedCost, consumedSourceIds }
  }

  for (const trade of sorted) {
    if (!Number.isFinite(trade.qty) || trade.qty <= MATCHING_QTY_EPSILON || !Number.isFinite(trade.price) || trade.price <= 0) {
      continue
    }

    const tradeAmount = trade.amount && Number.isFinite(trade.amount) && trade.amount > 0
      ? trade.amount
      : trade.price * trade.qty

    if (trade.type === OrderSide.BUY || trade.type === 'BUY') {
      const sourceOrderId = getTradeSourceOrderId(trade)
      const effectivePrice = tradeAmount / trade.qty
      const existing = lots.find(lot => lot.sourceOrderId === sourceOrderId)

      if (existing) {
        const nextQty = existing.qty + trade.qty
        existing.entryPrice = (existing.entryPrice * existing.qty + effectivePrice * trade.qty) / nextQty
        existing.qty = nextQty
        existing.timestamp = Math.min(existing.timestamp, trade.timestamp)
      } else {
        lots.push({
          sourceOrderId,
          entryPrice: effectivePrice,
          qty: trade.qty,
          timestamp: trade.timestamp,
        })
      }
      continue
    }

    if (trade.type !== OrderSide.SELL && trade.type !== 'SELL') continue

    let remainingSellQty = trade.qty
    let matchedQty = 0
    let matchedCost = 0
    let matchSource: MatchedClosedDeal['matchSource'] = method

    // 1. Exchange-persisted orderLinkId match (single lot)
    const decodedLink = decodeBlockOrderLinkId(trade.orderLinkId)
    if (trade.sourceOrderIds?.length) {
      const sources = new Set(trade.sourceOrderIds)
      const res = consumeFiltered(remainingSellQty, lot => sources.has(lot.sourceOrderId))
      remainingSellQty -= res.consumedQty
      matchedQty += res.consumedQty
      matchedCost += res.consumedCost
      if (res.consumedQty > MATCHING_QTY_EPSILON) matchSource = 'link'
    } else if (decodedLink?.kind === 'single' && remainingSellQty > MATCHING_QTY_EPSILON) {
      const res = consumeFiltered(remainingSellQty, lot => sourceIdMatchesOrderLink(lot.sourceOrderId, decodedLink))
      if (res.consumedQty > MATCHING_QTY_EPSILON) {
        remainingSellQty -= res.consumedQty
        matchedQty += res.consumedQty
        matchedCost += res.consumedCost
        matchSource = 'link'

        // Also retire any matching local attribution for the same lot so it cannot
        // later hijack an unrelated untagged sell.
        let toRetire = res.consumedQty
        for (const attr of pendingAttributions) {
          if (toRetire <= MATCHING_QTY_EPSILON) break
          if (attr.remainingQty <= MATCHING_QTY_EPSILON) continue
          if (trade.timestamp + 60_000 < attr.createdAt) continue
          const overlaps = [...res.consumedSourceIds].some(id => attr.sourceOrderIds.has(id))
          if (!overlaps) continue
          const deduct = Math.min(attr.remainingQty, toRetire)
          attr.remainingQty -= deduct
          toRetire -= deduct
        }
      }
    }

    // 2. Targeted sell attribution match (merged blocks sold from panel)
    for (const attr of pendingAttributions) {
      if (remainingSellQty <= MATCHING_QTY_EPSILON) break
      if (attr.remainingQty <= MATCHING_QTY_EPSILON) continue
      if (trade.timestamp + 60_000 < attr.createdAt) continue

      const toApply = Math.min(remainingSellQty, attr.remainingQty)
      const res = consumeFiltered(toApply, lot => attr.sourceOrderIds.has(lot.sourceOrderId))
      if (res.consumedQty > MATCHING_QTY_EPSILON) {
        attr.remainingQty -= res.consumedQty
        remainingSellQty -= res.consumedQty
        matchedQty += res.consumedQty
        matchedCost += res.consumedCost
        if (matchSource === method) matchSource = 'attribution'
      }
    }

    // 3. Selected strategy (Grid-Match / LIFO / FIFO)
    while (remainingSellQty > MATCHING_QTY_EPSILON && lots.length > 0) {
      const idx = pickNextLotIndex(lots, trade.price, method)
      if (idx < 0) break
      const lot = lots[idx]
      if (!lot) break

      const take = Math.min(lot.qty, remainingSellQty)
      lot.qty -= take
      remainingSellQty -= take
      matchedQty += take
      matchedCost += take * lot.entryPrice

      if (lot.qty <= MATCHING_QTY_EPSILON) {
        lots.splice(idx, 1)
      }
    }

    if (matchedQty > MATCHING_QTY_EPSILON) {
      const proceeds = tradeAmount * (matchedQty / trade.qty)
      const pnlUsd = proceeds - matchedCost
      const avgEntryPrice = matchedCost / matchedQty
      const pnlPct = matchedCost > 0 ? (pnlUsd / matchedCost) * 100 : 0

      closedDeals.push({
        id: trade.id,
        timestamp: trade.timestamp,
        sellPrice: trade.price,
        avgEntryPrice,
        qty: matchedQty,
        proceeds,
        cost: matchedCost,
        pnlUsd,
        pnlPct,
        matchSource,
      })
    }
  }

  return {
    openLots: lots.filter(lot => lot.qty > MATCHING_QTY_EPSILON),
    closedDeals,
  }
}
