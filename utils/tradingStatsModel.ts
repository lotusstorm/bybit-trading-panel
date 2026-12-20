import { MS_PER_DAY, OrderSide } from '~/utils/constants'
import {
  LADDER_QTY_EPSILON,
  type LadderBuyBlock,
  type LadderTradeLike,
} from '~/utils/priceLadderModel'
import {
  matchTradeHistory,
  type MatchedClosedDeal,
  type TradeMatchingMethod,
  type TradeMatchingResult,
} from '~/utils/tradeMatchingEngine'

type ClosedDealStat = MatchedClosedDeal

interface DailyPnlBar {
  dateKey: string
  label: string
  pnlUsd: number
  count: number
  qty: number
  volumeUsd: number
}

interface EquityPoint {
  timestamp: number
  cumulativePnl: number
  deltaPnl: number
  qty: number
  volumeUsd: number
  sellPrice: number
}

interface WalletReconciliation {
  status: 'synced' | 'extra_wallet' | 'missing_wallet' | 'unknown'
  walletQty: number | null
  historyOpenQty: number
  deltaQty: number
}

export interface TradingStatsSummary {
  matchingMethod: TradeMatchingMethod
  realizedPnl: number
  unrealizedPnl: number
  totalPnl: number
  totalRoiPct: number

  openQty: number
  openCost: number
  openValue: number
  avgOpenPrice: number
  breakEvenPrice: number
  distanceToBePct: number
  openBlockCount: number
  inProfitBlockCount: number
  inLossBlockCount: number

  buyCount: number
  sellCount: number
  closedSellCount: number
  winningSellCount: number
  losingSellCount: number
  winratePct: number
  profitFactor: number
  grossProfit: number
  grossLoss: number
  avgWinUsd: number
  avgLossUsd: number
  bestTradePnl: number
  worstTradePnl: number

  totalBuyVolume: number
  totalSellVolume: number
  totalTurnover: number
  avgBuyPrice: number
  avgSellPrice: number
  returnedCapitalPct: number

  walletReconciliation: WalletReconciliation

  equityCurve: EquityPoint[]
  dailyPnlBars: DailyPnlBar[]
  recentClosedDeals: ClosedDealStat[]
  allClosedDeals: ClosedDealStat[]
}

/**
 * Computes trading statistics by running trade matching over the FULL loaded history (e.g. 180d)
 * so sells always find their true purchase lot, and then slicing closed deals / volumes to
 * `windowDays` (7d / 30d / 60d / 90d / 180d) for display.
 */
export const buildTradingStats = ({
  trades,
  blocks,
  currentPrice,
  matchingMethod = 'grid',
  windowDays,
  walletBaseBalance = null,
  now = Date.now(),
  prematched,
}: {
  trades: Array<LadderTradeLike & { amount?: number }>
  blocks: LadderBuyBlock[]
  currentPrice: number
  matchingMethod?: TradeMatchingMethod
  windowDays?: number
  walletBaseBalance?: number | null
  now?: number
  prematched?: TradeMatchingResult
}): TradingStatsSummary => {
  // 1. Run matching on FULL history (or reuse precomputed matching result)
  const matched = prematched ?? matchTradeHistory({
    trades,
    method: matchingMethod,
  })

  // 2. Apply display window ONLY to closed deals & period volumes
  const windowStartMs = windowDays && windowDays > 0 ? now - windowDays * MS_PER_DAY : 0
  const windowClosedDeals = windowStartMs > 0
    ? matched.closedDeals.filter(deal => deal.timestamp >= windowStartMs)
    : matched.closedDeals

  let buyCount = 0
  let sellCount = 0
  let totalBuyQty = 0
  let totalSellQty = 0
  let totalBuyVolume = 0
  let totalSellVolume = 0
  let fullBuyVolume = 0
  let fullSellVolume = 0

  for (const trade of trades) {
    if (!Number.isFinite(trade.qty) || trade.qty <= LADDER_QTY_EPSILON || !Number.isFinite(trade.price) || trade.price <= 0) {
      continue
    }
    const amt = trade.amount && Number.isFinite(trade.amount) && trade.amount > 0
      ? trade.amount
      : trade.price * trade.qty

    if (trade.type === OrderSide.BUY || trade.type === 'BUY') {
      fullBuyVolume += amt
      if (trade.timestamp >= windowStartMs) {
        buyCount += 1
        totalBuyQty += trade.qty
        totalBuyVolume += amt
      }
    } else if (trade.type === OrderSide.SELL || trade.type === 'SELL') {
      fullSellVolume += amt
      if (trade.timestamp >= windowStartMs) {
        sellCount += 1
        totalSellQty += trade.qty
        totalSellVolume += amt
      }
    }
  }

  let realizedPnl = 0
  let closedSellCount = 0
  let winningSellCount = 0
  let losingSellCount = 0
  let grossProfit = 0
  let grossLoss = 0
  let bestTradePnl = 0
  let worstTradePnl = 0

  const equityCurve: EquityPoint[] = []

  for (const deal of windowClosedDeals) {
    realizedPnl += deal.pnlUsd
    closedSellCount += 1

    if (deal.pnlUsd > LADDER_QTY_EPSILON) {
      winningSellCount += 1
      grossProfit += deal.pnlUsd
    } else if (deal.pnlUsd < -LADDER_QTY_EPSILON) {
      losingSellCount += 1
      grossLoss += Math.abs(deal.pnlUsd)
    }

    if (closedSellCount === 1 || deal.pnlUsd > bestTradePnl) bestTradePnl = deal.pnlUsd
    if (closedSellCount === 1 || deal.pnlUsd < worstTradePnl) worstTradePnl = deal.pnlUsd

    equityCurve.push({
      timestamp: deal.timestamp,
      cumulativePnl: realizedPnl,
      deltaPnl: deal.pnlUsd,
      qty: deal.qty,
      volumeUsd: deal.proceeds,
      sellPrice: deal.sellPrice,
    })
  }

  const openQty = blocks.reduce((sum, block) => sum + block.qty, 0)
  const openCost = blocks.reduce((sum, block) => sum + block.cost, 0)
  const effectivePrice = currentPrice > 0 ? currentPrice : (blocks[0]?.entryPrice ?? 0)
  const openValue = openQty * effectivePrice
  const unrealizedPnl = blocks.reduce((sum, block) => sum + block.pnlUsd, 0)
  const avgOpenPrice = openQty > LADDER_QTY_EPSILON ? openCost / openQty : 0

  const historyOpenQty = matched.openLots.reduce((sum, lot) => sum + lot.qty, 0)

  // Cash BE uses full history cash flow over active open qty (returns 0 if only unsellable dust remains)
  const netCashOutlay = fullBuyVolume - fullSellVolume
  const breakEvenPrice = openQty > LADDER_QTY_EPSILON && netCashOutlay > 0
    ? netCashOutlay / openQty
    : avgOpenPrice
  const distanceToBePct = breakEvenPrice > 0 && currentPrice > 0
    ? ((currentPrice - breakEvenPrice) / breakEvenPrice) * 100
    : 0

  const totalPnl = realizedPnl + unrealizedPnl
  const roiBase = Math.max(totalBuyVolume, openCost)
  const totalRoiPct = roiBase > LADDER_QTY_EPSILON ? (totalPnl / roiBase) * 100 : 0

  const inProfitBlockCount = blocks.filter(block => block.pnlUsd >= 0).length
  const inLossBlockCount = blocks.length - inProfitBlockCount

  const winratePct = closedSellCount > 0 ? (winningSellCount / closedSellCount) * 100 : 0
  const profitFactor = grossLoss > LADDER_QTY_EPSILON
    ? grossProfit / grossLoss
    : grossProfit > LADDER_QTY_EPSILON
      ? Number.POSITIVE_INFINITY
      : 0

  const avgWinUsd = winningSellCount > 0 ? grossProfit / winningSellCount : 0
  const avgLossUsd = losingSellCount > 0 ? -(grossLoss / losingSellCount) : 0
  const avgBuyPrice = totalBuyQty > LADDER_QTY_EPSILON ? totalBuyVolume / totalBuyQty : 0
  const avgSellPrice = totalSellQty > LADDER_QTY_EPSILON ? totalSellVolume / totalSellQty : 0
  const returnedCapitalPct = totalBuyVolume > LADDER_QTY_EPSILON
    ? (totalSellVolume / totalBuyVolume) * 100
    : 0

  // Wallet reconciliation against full 180d open lots
  let walletReconciliation: WalletReconciliation = {
    status: 'unknown',
    walletQty: walletBaseBalance,
    historyOpenQty,
    deltaQty: 0,
  }
  if (typeof walletBaseBalance === 'number' && Number.isFinite(walletBaseBalance)) {
    const deltaQty = walletBaseBalance - historyOpenQty
    const tolerance = Math.max(1e-6, Math.max(walletBaseBalance, historyOpenQty) * 0.015)
    walletReconciliation = {
      status: Math.abs(deltaQty) <= tolerance
        ? 'synced'
        : deltaQty > 0
          ? 'extra_wallet'
          : 'missing_wallet',
      walletQty: walletBaseBalance,
      historyOpenQty,
      deltaQty,
    }
  }

  const dailyMap = new Map<string, DailyPnlBar>()
  for (const deal of windowClosedDeals) {
    const dt = new Date(deal.timestamp)
    const year = dt.getFullYear()
    const month = String(dt.getMonth() + 1).padStart(2, '0')
    const day = String(dt.getDate()).padStart(2, '0')
    const dateKey = `${year}-${month}-${day}`
    const existing = dailyMap.get(dateKey)
    if (existing) {
      existing.pnlUsd += deal.pnlUsd
      existing.count += 1
      existing.qty += deal.qty
      existing.volumeUsd += deal.proceeds
    } else {
      dailyMap.set(dateKey, {
        dateKey,
        label: `${day}.${month}`,
        pnlUsd: deal.pnlUsd,
        count: 1,
        qty: deal.qty,
        volumeUsd: deal.proceeds,
      })
    }
  }
  const dailyPnlBars = [...dailyMap.values()]
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    .slice(-21)

  const allClosedDeals = windowClosedDeals.toReversed()

  return {
    matchingMethod,
    realizedPnl,
    unrealizedPnl,
    totalPnl,
    totalRoiPct,

    openQty,
    openCost,
    openValue,
    avgOpenPrice,
    breakEvenPrice,
    distanceToBePct,
    openBlockCount: blocks.length,
    inProfitBlockCount,
    inLossBlockCount,

    buyCount,
    sellCount,
    closedSellCount,
    winningSellCount,
    losingSellCount,
    winratePct,
    profitFactor,
    grossProfit,
    grossLoss,
    avgWinUsd,
    avgLossUsd,
    bestTradePnl,
    worstTradePnl,

    totalBuyVolume,
    totalSellVolume,
    totalTurnover: totalBuyVolume + totalSellVolume,
    avgBuyPrice,
    avgSellPrice,
    returnedCapitalPct,

    walletReconciliation,

    equityCurve,
    dailyPnlBars,
    recentClosedDeals: allClosedDeals.slice(0, 20),
    allClosedDeals,
  }
}

const escapeCsvField = (value: string | number) => {
  const raw = String(value)
  // Neutralize spreadsheet formula injection (Excel/Sheets)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`
  return safe
}

/**
 * Formats closed deals as a UTF-8 BOM CSV string ready for Excel / Google Sheets.
 */
export const buildClosedDealsCsv = (deals: ClosedDealStat[], pair: string): string => {
  const header = [
    'Pair',
    'TimestampUTC',
    'EntryPrice',
    'SellPrice',
    'Qty',
    'CostUSDT',
    'ProceedsUSDT',
    'PnlUSDT',
    'PnlPct',
    'MatchSource',
  ].join(',')

  const rows = deals.map(deal => [
    escapeCsvField(pair),
    escapeCsvField(new Date(deal.timestamp).toISOString()),
    deal.avgEntryPrice.toFixed(6),
    deal.sellPrice.toFixed(6),
    deal.qty.toFixed(6),
    deal.cost.toFixed(4),
    deal.proceeds.toFixed(4),
    deal.pnlUsd.toFixed(4),
    deal.pnlPct.toFixed(2),
    escapeCsvField(deal.matchSource),
  ].join(','))

  return `\uFEFF${[header, ...rows].join('\r\n')}\r\n`
}

/**
 * Updates only the live-price-dependent fields of an already-built TradingStatsSummary
 * while preserving array references (equityCurve, dailyPnlBars, recentClosedDeals)
 * so charts and deal rows do not recompute on every WebSocket price tick.
 */
export const applyLivePriceToStats = (
  baseStats: TradingStatsSummary,
  liveBlocks: LadderBuyBlock[],
  currentPrice: number
): TradingStatsSummary => {
  const effectivePrice = currentPrice > 0 ? currentPrice : (liveBlocks[0]?.entryPrice ?? 0)
  const openValue = baseStats.openQty * effectivePrice
  let unrealizedPnl = 0
  let inProfitBlockCount = 0
  for (const block of liveBlocks) {
    unrealizedPnl += block.pnlUsd
    if (block.pnlUsd >= 0) inProfitBlockCount += 1
  }
  const inLossBlockCount = liveBlocks.length - inProfitBlockCount
  const totalPnl = baseStats.realizedPnl + unrealizedPnl
  const roiBase = Math.max(baseStats.totalBuyVolume, baseStats.openCost)
  const totalRoiPct = roiBase > LADDER_QTY_EPSILON ? (totalPnl / roiBase) * 100 : 0
  const distanceToBePct = baseStats.breakEvenPrice > 0 && currentPrice > 0
    ? ((currentPrice - baseStats.breakEvenPrice) / baseStats.breakEvenPrice) * 100
    : 0

  return {
    ...baseStats,
    openValue,
    unrealizedPnl,
    totalPnl,
    totalRoiPct,
    distanceToBePct,
    inProfitBlockCount,
    inLossBlockCount,
  }
}
