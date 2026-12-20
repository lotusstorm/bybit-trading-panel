import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { applyLivePriceToBlocks, buildPriceLadderBlocks } from '../utils/priceLadderModel.ts'
import { matchTradeHistory } from '../utils/tradeMatchingEngine.ts'
import { applyLivePriceToStats, buildClosedDealsCsv, buildTradingStats } from '../utils/tradingStatsModel.ts'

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
})
