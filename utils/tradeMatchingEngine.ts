import { OrderSide } from '~/utils/constants'

export const MATCHING_QTY_EPSILON = 1e-12
const GRID_MIN_PROFIT_RATIO = 1.003 // Prefer buys at least +0.3% below sell price

export type TradeMatchingMethod = 'grid' | 'lifo' | 'fifo'
export type BuyOrigin = 'manual' | 'bot' | 'mixed'

const BOT_BUY_ORDER_LINK_RE = /^(?:tb|tbuy|tbuym)_[A-Za-z0-9_-]+$/

/**
 * Detects whether a BUY execution was placed by our 24/7 trailing-buy bot
 * (current `tb_*` and legacy `tbuy_*` / `tbuym_*` orderLinkId prefixes).
 */
export const isBotBuyOrderLinkId = (orderLinkId?: string): boolean => {
  return Boolean(orderLinkId && BOT_BUY_ORDER_LINK_RE.test(orderLinkId.trim()))
}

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

interface MatchedOpenLot {
  sourceOrderId: string
  entryPrice: number
  qty: number
  timestamp: number
  isBotBuy?: boolean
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
  matchSource: 'link' | TradeMatchingMethod
  buyOrigin?: BuyOrigin
}

export interface TradeMatchingResult {
  openLots: MatchedOpenLot[]
  closedDeals: MatchedClosedDeal[]
}

export const getTradeSourceOrderId = (trade: { id: string; orderId?: string }) => {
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
 * 1) Explicit Bybit orderLinkId / server-recorded sourceOrderIds
 * 2) Selected matching strategy: 'grid' (Nearest-Below, default), 'lifo', or 'fifo'.
 */
export const matchTradeHistory = ({
  trades,
  method = 'grid',
}: {
  trades: MatchableTrade[]
  method?: TradeMatchingMethod
}): TradeMatchingResult => {
  const sorted = trades.toSorted((a, b) => a.timestamp - b.timestamp)
  const lots: MatchedOpenLot[] = []
  const closedDeals: MatchedClosedDeal[] = []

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
    let consumedBotQty = 0

    for (let i = 0; i < lots.length && remaining > MATCHING_QTY_EPSILON; i++) {
      const lot = lots[i]
      if (!lot || lot.qty <= MATCHING_QTY_EPSILON || !predicate(lot)) continue

      const take = Math.min(lot.qty, remaining)
      lot.qty -= take
      remaining -= take
      consumedQty += take
      consumedCost += take * lot.entryPrice
      if (lot.isBotBuy) consumedBotQty += take
    }

    purgeEmptyLots()
    return { remaining, consumedQty, consumedCost, consumedBotQty }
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
      const tradeIsBotBuy = isBotBuyOrderLinkId(trade.orderLinkId)
      const existing = lots.find(lot => lot.sourceOrderId === sourceOrderId)

      if (existing) {
        const nextQty = existing.qty + trade.qty
        existing.entryPrice = (existing.entryPrice * existing.qty + effectivePrice * trade.qty) / nextQty
        existing.qty = nextQty
        existing.timestamp = Math.min(existing.timestamp, trade.timestamp)
        if (tradeIsBotBuy) existing.isBotBuy = true
      } else {
        lots.push({
          sourceOrderId,
          entryPrice: effectivePrice,
          qty: trade.qty,
          timestamp: trade.timestamp,
          ...(tradeIsBotBuy ? { isBotBuy: true } : {}),
        })
      }
      continue
    }

    if (trade.type !== OrderSide.SELL && trade.type !== 'SELL') continue

    let remainingSellQty = trade.qty
    let matchedQty = 0
    let matchedCost = 0
    let botMatchedQty = 0
    let matchSource: MatchedClosedDeal['matchSource'] = method

    // 1. Exchange-persisted orderLinkId match (single lot)
    const decodedLink = decodeBlockOrderLinkId(trade.orderLinkId)
    if (trade.sourceOrderIds?.length) {
      const sources = new Set(trade.sourceOrderIds)
      const res = consumeFiltered(remainingSellQty, lot => sources.has(lot.sourceOrderId))
      remainingSellQty -= res.consumedQty
      matchedQty += res.consumedQty
      matchedCost += res.consumedCost
      botMatchedQty += res.consumedBotQty
      if (res.consumedQty > MATCHING_QTY_EPSILON) matchSource = 'link'
    } else if (decodedLink?.kind === 'single' && remainingSellQty > MATCHING_QTY_EPSILON) {
      const res = consumeFiltered(remainingSellQty, lot => sourceIdMatchesOrderLink(lot.sourceOrderId, decodedLink))
      if (res.consumedQty > MATCHING_QTY_EPSILON) {
        remainingSellQty -= res.consumedQty
        matchedQty += res.consumedQty
        matchedCost += res.consumedCost
        botMatchedQty += res.consumedBotQty
        matchSource = 'link'
      }
    }

    // 2. Selected strategy (Grid-Match / LIFO / FIFO)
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
      if (lot.isBotBuy) botMatchedQty += take

      if (lot.qty <= MATCHING_QTY_EPSILON) {
        lots.splice(idx, 1)
      }
    }

    if (matchedQty > MATCHING_QTY_EPSILON) {
      const proceeds = tradeAmount * (matchedQty / trade.qty)
      const pnlUsd = proceeds - matchedCost
      const avgEntryPrice = matchedCost / matchedQty
      const pnlPct = matchedCost > 0 ? (pnlUsd / matchedCost) * 100 : 0
      const buyOrigin: BuyOrigin | undefined = botMatchedQty > MATCHING_QTY_EPSILON
        ? (botMatchedQty + Math.max(MATCHING_QTY_EPSILON, matchedQty * 1e-9) >= matchedQty ? 'bot' : 'mixed')
        : undefined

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
        ...(buyOrigin ? { buyOrigin } : {}),
      })
    }
  }

  return {
    openLots: lots.filter(lot => lot.qty > MATCHING_QTY_EPSILON),
    closedDeals,
  }
}
