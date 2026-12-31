import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { applyLivePriceToBlocks, buildPriceLadderBlocks } from '../utils/priceLadderModel.ts'
import { matchTradeHistory } from '../utils/tradeMatchingEngine.ts'
import { applyLivePriceToStats, buildBuyDealsCsv, buildClosedDealsCsv, buildTradingStats } from '../utils/tradingStatsModel.ts'

describe('trading stats model', () => {
  test('computes realized/unrealized PnL, winrate, profit factor, BE, and equity curve', () => {
    const trades = [
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 100, qty: 2, timestamp: 1000 },
      { id: 'b2', orderId: 'o2', type: 'BUY', price: 120, qty: 1, timestamp: 2000 },
      { id: 's1', orderId: 's1', type: 'SELL', price: 115, qty: 1, timestamp: 3000 }, // +15
      { id: 's2', orderId: 's2', type: 'SELL', price: 95, qty: 1, timestamp: 4000 },  // -5
    ]

    const blocks = buildPriceLadderBlocks({ trades, currentPrice: 110 })
    const stats = buildTradingStats({ trades, blocks, currentPrice: 110 })

    assert.equal(stats.buyCount, 2)
    assert.equal(stats.sellCount, 2)
    assert.equal(stats.closedSellCount, 2)
    assert.equal(stats.winningSellCount, 1)
    assert.equal(stats.losingSellCount, 1)
    assert.equal(stats.winratePct, 50)
    assert.equal(stats.realizedPnl, 10)
    assert.equal(stats.profitFactor, 3)
    assert.equal(stats.bestTradePnl, 15)
    assert.equal(stats.worstTradePnl, -5)

    // Remaining open lot: 1 @ 120, current price 110 -> unrealized = -10, total = 0
    assert.equal(stats.openQty, 1)
    assert.equal(stats.unrealizedPnl, -10)
    assert.equal(stats.totalPnl, 0)
    // Cash BE: (320 - 210) / 1 = 110
    assert.equal(stats.breakEvenPrice, 110)
    assert.equal(stats.equityCurve.length, 2)
    assert.equal(stats.equityCurve[0].volumeUsd, 115)
    assert.equal(stats.equityCurve[0].qty, 1)
    assert.equal(stats.equityCurve[0].sellPrice, 115)
    assert.equal(stats.equityCurve[1].cumulativePnl, 10)
    assert.equal(stats.equityCurve[1].volumeUsd, 95)
    assert.equal(stats.dailyPnlBars.length, 1)
    assert.equal(stats.dailyPnlBars[0].volumeUsd, 210)
    assert.equal(stats.dailyPnlBars[0].qty, 2)
    assert.equal(stats.recentClosedDeals.length, 2)
    assert.equal(stats.recentClosedDeals[0].id, 's2')
  })

  test('returns Infinity profit factor when all closed sells are profitable', () => {
    const trades = [
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 50, qty: 2, timestamp: 1000 },
      { id: 's1', orderId: 's1', type: 'SELL', price: 60, qty: 1, timestamp: 2000 },
    ]
    const blocks = buildPriceLadderBlocks({ trades, currentPrice: 60 })
    const stats = buildTradingStats({ trades, blocks, currentPrice: 60 })

    assert.equal(stats.winratePct, 100)
    assert.equal(stats.profitFactor, Number.POSITIVE_INFINITY)
    assert.equal(stats.realizedPnl, 10)
    assert.equal(stats.unrealizedPnl, 10)
    assert.equal(stats.totalPnl, 20)
  })

  test('incremental live-price overlay matches full rebuild and preserves chart array identities', () => {
    const trades = [
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 100, qty: 2, timestamp: 1000 },
      { id: 'b2', orderId: 'o2', type: 'BUY', price: 120, qty: 1, timestamp: 2000 },
      { id: 's1', orderId: 's1', type: 'SELL', price: 115, qty: 1, timestamp: 3000 },
    ]
    const matched = matchTradeHistory({ trades, method: 'grid' })
    const baseBlocks = buildPriceLadderBlocks({
      trades,
      currentPrice: 0,
      prematchedOpenLots: matched.openLots,
    })
    const baseStats = buildTradingStats({
      trades,
      blocks: baseBlocks,
      currentPrice: 0,
      prematched: matched,
    })

    const liveBlocks = applyLivePriceToBlocks(baseBlocks, 130)
    const fastStats = applyLivePriceToStats(baseStats, liveBlocks, 130)

    const fullBlocks = buildPriceLadderBlocks({ trades, currentPrice: 130 })
    const fullStats = buildTradingStats({ trades, blocks: fullBlocks, currentPrice: 130 })

    assert.deepEqual(liveBlocks, fullBlocks)
    assert.deepEqual(fastStats, fullStats)
    // Chart and recent-deal arrays keep identical object references across price ticks
    assert.equal(fastStats.equityCurve, baseStats.equityCurve)
    assert.equal(fastStats.dailyPnlBars, baseStats.dailyPnlBars)
    assert.equal(fastStats.recentClosedDeals, baseStats.recentClosedDeals)
  })

  test('exports closed deals as UTF-8 BOM CSV with headers and rows', () => {
    const csv = buildClosedDealsCsv([
      {
        id: 'd1',
        timestamp: Date.UTC(2026, 0, 15, 12, 30, 0),
        sellPrice: 115,
        avgEntryPrice: 100,
        qty: 2,
        proceeds: 230,
        cost: 200,
        pnlUsd: 30,
        pnlPct: 15,
        matchSource: 'link',
      },
    ], 'SOL/USDT')

    assert.ok(csv.startsWith('\uFEFFPair,TimestampUTC,EntryPrice,SellPrice'))
    assert.ok(csv.includes('SOL/USDT,2026-01-15T12:30:00.000Z,100.000000,115.000000,2.000000,200.0000,230.0000,30.0000,15.00,link'))

    const formulaCsv = buildClosedDealsCsv([
      {
        id: 'd2',
        timestamp: Date.UTC(2026, 0, 15, 12, 30, 0),
        sellPrice: 115,
        avgEntryPrice: 100,
        qty: 1,
        proceeds: 115,
        cost: 100,
        pnlUsd: 15,
        pnlPct: 15,
        matchSource: 'grid',
      },
    ], '=HYPERLINK("http://evil")')
    assert.ok(formulaCsv.includes(`"'=HYPERLINK(""http://evil"")"`))
  })

  test('returns breakEvenPrice 0 when only unsellable dust remains while preserving wallet reconciliation', () => {
    const trades = [
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 41966.84, qty: 0.0019973982, amount: 83.8245, timestamp: 1000 },
      { id: 's1', orderId: 's1', type: 'SELL', price: 41000, qty: 0.001997, amount: 81.877, timestamp: 2000 },
    ]
    const matched = matchTradeHistory({ trades, method: 'grid' })
    const blocks = buildPriceLadderBlocks({
      trades,
      currentPrice: 48500,
      prematchedOpenLots: matched.openLots,
      qtyStep: '0.000001',
    })
    assert.equal(blocks.length, 0)

    const stats = buildTradingStats({
      trades,
      blocks,
      currentPrice: 48500,
      walletBaseBalance: 0.0000003982,
      prematched: matched,
    })

    assert.equal(stats.openBlockCount, 0)
    assert.equal(stats.openQty, 0)
    assert.equal(stats.breakEvenPrice, 0)
    assert.equal(stats.walletReconciliation.status, 'synced')
    assert.ok(Math.abs(stats.walletReconciliation.historyOpenQty - 0.0000003982) < 1e-12)
  })

  test('computes buy/sell/total paid fees and effective fee rate from explicit feeUsd and cached amount-vs-gross fallback', () => {
    const now = 20 * 86_400_000 + 12 * 3_600_000
    const trades = [
      // Outside 7d window -> must be excluded from window fee totals
      { id: 'old-buy', orderId: 'ob', type: 'BUY', price: 100, qty: 0.999, amount: 100, timestamp: now - 15 * 86_400_000 },
      // Cached legacy Buy (no feeUsd): 1000 USDT spent, 0.1% base fee deducted -> qty=9.99 @ 100 -> feeUsd = 1.0
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 100, qty: 9.99, amount: 1000, timestamp: now - 2 * 86_400_000 },
      // Cached legacy Sell (no feeUsd): 5 @ 110 = 550 gross, 0.18% quote fee (0.99) -> amount = 549.01
      { id: 's1', orderId: 'o2', type: 'SELL', price: 110, qty: 5, amount: 549.01, timestamp: now - 86_400_000 },
      // Explicit feeUsd (including negative maker rebate) overrides fallback
      { id: 's2', orderId: 'o3', type: 'SELL', price: 120, qty: 2, amount: 240.05, feeUsd: -0.05, timestamp: now - 10_000 },
    ]
    const blocks = buildPriceLadderBlocks({ trades, currentPrice: 115 })
    const stats = buildTradingStats({ trades, blocks, currentPrice: 115, windowDays: 7, now })

    assert.ok(Math.abs(stats.buyFeesUsd - 1.0) < 1e-9)
    assert.ok(Math.abs(stats.sellFeesUsd - 0.94) < 1e-9) // 0.99 - 0.05
    assert.ok(Math.abs(stats.totalFeesUsd - 1.94) < 1e-9)
    const expectedTurnover = 1000 + 549.01 + 240.05
    assert.ok(Math.abs(stats.totalTurnover - expectedTurnover) < 1e-9)
    assert.ok(Math.abs(stats.effectiveFeePct - (1.94 / expectedTurnover) * 100) < 1e-9)

    // Equity curve tracks cumulative fees up to each closed sell; daily bars track daily buy+sell fees
    assert.equal(stats.equityCurve.length, 2)
    assert.ok(Math.abs(stats.equityCurve[0].cumulativeFeeUsd - 1.99) < 1e-9) // b1 (1.0) + s1 (0.99)
    assert.ok(Math.abs(stats.equityCurve[1].cumulativeFeeUsd - 1.94) < 1e-9) // + s2 (-0.05 rebate)
    assert.equal(stats.dailyPnlBars.length, 2)
    assert.ok(Math.abs(stats.dailyPnlBars[0].feeUsd - 0.99) < 1e-9) // s1 day
    assert.ok(Math.abs(stats.dailyPnlBars[1].feeUsd - (-0.05)) < 1e-9) // s2 day

    // Live-price overlay preserves fee totals cleanly
    const liveStats = applyLivePriceToStats(stats, blocks, 125)
    assert.equal(liveStats.totalFeesUsd, stats.totalFeesUsd)
    assert.equal(liveStats.effectiveFeePct, stats.effectiveFeePct)
    assert.equal(liveStats.allBuyDeals, stats.allBuyDeals)
  })

  test('groups partial buy fills by orderId, tracks open/partial/closed status ignoring dust, and exports buy CSV', () => {
    const now = 20 * 86_400_000
    const trades = [
      // Outside 7d window -> excluded from allBuyDeals
      { id: 'old', orderId: 'o0', type: 'BUY', price: 90, qty: 1, amount: 90, timestamp: now - 10 * 86_400_000 },
      // Two partial fills of the same bot buy order -> merged into 1 row, partially sold (50% left)
      { id: 'b1a', orderId: 'o1', orderLinkId: 'tb_abc123', type: 'BUY', price: 100, qty: 1, amount: 100.1, feeUsd: 0.1, timestamp: now - 3 * 86_400_000 },
      { id: 'b1b', orderId: 'o1', orderLinkId: 'tb_abc123', type: 'BUY', price: 102, qty: 1, amount: 102.1, feeUsd: 0.1, timestamp: now - 3 * 86_400_000 + 500 },
      // Fully sold buy leaving unsellable dust (< $0.05 & < 1%) -> status must be 'closed'
      { id: 'b2', orderId: 'o2', type: 'BUY', price: 110, qty: 1.0001, amount: 110.011, timestamp: now - 2 * 86_400_000 },
      // Still 100% open buy (above sell prices)
      { id: 'b3', orderId: 'o3', type: 'BUY', price: 125, qty: 2, amount: 250, timestamp: now - 1 * 86_400_000 },
      // Sell 1 from o2 (grid matches nearest below 120 -> o2, leaving 0.0001 dust = $0.011)
      { id: 's1', orderId: 'os1', type: 'SELL', price: 120, qty: 1, amount: 120, timestamp: now - 12 * 3_600_000 },
      // Sell 1 linked directly to o1 (leaving 1 of 2 remaining -> status 'partial')
      { id: 's2', orderId: 'os2', orderLinkId: 'blk_o1_xyz123456', type: 'SELL', price: 115, qty: 1, amount: 115, timestamp: now - 6 * 3_600_000 },
    ]
    const matched = matchTradeHistory({ trades, method: 'grid' })
    const blocks = buildPriceLadderBlocks({ trades, currentPrice: 115, prematchedOpenLots: matched.openLots })
    const stats = buildTradingStats({ trades, blocks, currentPrice: 115, windowDays: 7, now, prematched: matched })

    // Sorted newest first: o3 (open), o2 (closed despite 0.0001 dust), o1 (merged partial bot buy)
    assert.equal(stats.allBuyDeals.length, 3)
    assert.equal(stats.allBuyDeals[0].id, 'order-o3')
    assert.equal(stats.allBuyDeals[0].status, 'open')
    assert.equal(stats.allBuyDeals[0].remainingQty, 2)

    assert.equal(stats.allBuyDeals[1].id, 'order-o2')
    assert.equal(stats.allBuyDeals[1].status, 'closed')
    assert.equal(stats.allBuyDeals[1].remainingQty, 0)

    assert.equal(stats.allBuyDeals[2].id, 'order-o1')
    assert.equal(stats.allBuyDeals[2].status, 'partial')
    assert.equal(stats.allBuyDeals[2].qty, 2)
    assert.equal(stats.allBuyDeals[2].price, 101)
    assert.ok(Math.abs(stats.allBuyDeals[2].cost - 202.2) < 1e-9)
    assert.ok(Math.abs(stats.allBuyDeals[2].feeUsd - 0.2) < 1e-9)
    assert.equal(stats.allBuyDeals[2].remainingQty, 1)
    assert.equal(stats.allBuyDeals[2].buyOrigin, 'bot')

    const csv = buildBuyDealsCsv(stats.allBuyDeals, 'ETH/USDT')
    assert.ok(csv.startsWith('\uFEFFPair,TimestampUTC,BuyPrice,Qty,CostUSDT,FeeUSDT,RemainingQty,Status,Origin'))
    assert.ok(csv.includes('101.000000,2.000000,202.2000,0.2000,1.000000,partial,bot'))

    const formulaCsv = buildBuyDealsCsv([stats.allBuyDeals[0]], '=CMD()')
    assert.ok(formulaCsv.includes("'=CMD()"))
  })
})
