import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { MS_PER_DAY } from '../utils/constants.ts'
import { buildPriceLadderBlocks } from '../utils/priceLadderModel.ts'
import {
  decodeBlockOrderLinkId,
  encodeBlockOrderLinkId,
  isBotBuyOrderLinkId,
  matchTradeHistory,
} from '../utils/tradeMatchingEngine.ts'
import { buildTradingStats } from '../utils/tradingStatsModel.ts'

describe('trade matching engine (Grid / LIFO / FIFO + orderLinkId + window split)', () => {
  test('Grid-Match pairs a bounce sell with the lower grid buy instead of the older top buy', () => {
    const trades = [
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 95, qty: 1, timestamp: 1000 },
      { id: 'b2', orderId: 'o2', type: 'BUY', price: 80, qty: 1, timestamp: 2000 },
      { id: 's1', orderId: 's1', type: 'SELL', price: 83, qty: 1, timestamp: 3000 },
    ]

    const grid = matchTradeHistory({ trades, method: 'grid' })
    assert.equal(grid.closedDeals.length, 1)
    assert.equal(grid.closedDeals[0].avgEntryPrice, 80)
    assert.equal(grid.closedDeals[0].pnlUsd, 3)
    assert.equal(grid.openLots.length, 1)
    assert.equal(grid.openLots[0].entryPrice, 95)

    // Compare with FIFO: FIFO pairs 83 against 95 -> -12 loss and leaves 80 open!
    const fifo = matchTradeHistory({ trades, method: 'fifo' })
    assert.equal(fifo.closedDeals[0].avgEntryPrice, 95)
    assert.equal(fifo.closedDeals[0].pnlUsd, -12)
    assert.equal(fifo.openLots[0].entryPrice, 80)
  })

  test('orderLinkId encodes and decodes single lot tags and overrides heuristic matching', () => {
    const linkId = encodeBlockOrderLinkId(['order-998877665544332211'])
    assert.ok(linkId && linkId.length <= 36)
    const decoded = decodeBlockOrderLinkId(linkId)
    assert.equal(decoded?.kind, 'single')
    assert.ok(decoded?.sourceSuffix)

    const trades = [
      { id: 'b1', orderId: '998877665544332211', type: 'BUY', price: 100, qty: 1, timestamp: 1000 },
      { id: 'b2', orderId: '112233445566778899', type: 'BUY', price: 104, qty: 1, timestamp: 2000 },
      // Even though 104 is closer to 108, orderLinkId explicitly tags the 100 lot!
      { id: 's1', orderId: 'sell1', orderLinkId: linkId, type: 'SELL', price: 108, qty: 1, timestamp: 3000 },
    ]

    const res = matchTradeHistory({ trades, method: 'grid' })
    assert.equal(res.closedDeals[0].matchSource, 'link')
    assert.equal(res.closedDeals[0].avgEntryPrice, 100)
    assert.equal(res.closedDeals[0].pnlUsd, 8)
    assert.equal(res.openLots[0].entryPrice, 104)
  })

  test('partial single-lot orderLinkId sell leaves remaining lots intact for subsequent grid sells', () => {
    const linkA = encodeBlockOrderLinkId(['order-1111111111'])
    const trades = [
      { id: 'b1', orderId: '1111111111', type: 'BUY', price: 2.0, qty: 10, timestamp: 1000 },
      { id: 'b2', orderId: '2222222222', type: 'BUY', price: 3.0, qty: 10, timestamp: 2000 },
      // Partial 50% sell of lot A tagged via orderLinkId
      { id: 's1', orderId: 'sell1', orderLinkId: linkA, type: 'SELL', price: 2.5, qty: 5, timestamp: 3000 },
      // Later manual untagged sell @ 3.20 should match lot B (@ 3.0), NOT lot A (@ 2.0)!
      { id: 's2', orderId: 'sell2', type: 'SELL', price: 3.2, qty: 5, timestamp: 4000 },
    ]

    const res = matchTradeHistory({
      trades,
      method: 'grid',
    })

    assert.equal(res.closedDeals.length, 2)
    assert.equal(res.closedDeals[0].matchSource, 'link')
    assert.equal(res.closedDeals[0].avgEntryPrice, 2.0)
    assert.equal(res.closedDeals[1].matchSource, 'grid')
    assert.equal(res.closedDeals[1].avgEntryPrice, 3.0)

    const lotA = res.openLots.find(l => l.sourceOrderId === 'order-1111111111')
    const lotB = res.openLots.find(l => l.sourceOrderId === 'order-2222222222')
    assert.equal(lotA?.qty, 5)
    assert.equal(lotB?.qty, 5)
  })

  test('windowDays filters stats to recent closed deals while preserving 180d buy matching', () => {
    const now = 200 * MS_PER_DAY
    const trades = [
      // Bought 25 days ago @ 80
      { id: 'b1', orderId: 'o1', type: 'BUY', price: 80, qty: 2, timestamp: now - 25 * MS_PER_DAY },
      // Sold 2 days ago @ 90 -> inside 7d window, matched with 25d-old buy!
      { id: 's1', orderId: 's1', type: 'SELL', price: 90, qty: 1, timestamp: now - 2 * MS_PER_DAY },
    ]

    const blocks = buildPriceLadderBlocks({ trades, currentPrice: 92, matchingMethod: 'grid' })
    const stats7d = buildTradingStats({
      trades,
      blocks,
      currentPrice: 92,
      matchingMethod: 'grid',
      windowDays: 7,
      walletBaseBalance: 1.5,
      now,
    })

    assert.equal(stats7d.closedSellCount, 1)
    assert.equal(stats7d.realizedPnl, 10)
    assert.equal(stats7d.winratePct, 100)
    assert.equal(stats7d.walletReconciliation.status, 'extra_wallet')
    assert.equal(stats7d.walletReconciliation.deltaQty, 0.5)
  })

  test('short order IDs never suffer false suffix collision in orderLinkId matching while 19-digit snowflakes still match', () => {
    const shortLink = encodeBlockOrderLinkId(['order-1'])
    const trades = [
      { id: 'b11', orderId: '11', type: 'BUY', price: 100, qty: 1, timestamp: 1000 },
      { id: 'b1', orderId: '1', type: 'BUY', price: 120, qty: 1, timestamp: 2000 },
      // Tagged specifically to order-1 (@ 120); must NOT match order-11 (@ 100) even though "11".endsWith("1")
      { id: 's1', orderId: 's1', orderLinkId: shortLink, type: 'SELL', price: 125, qty: 1, timestamp: 3000 },
    ]
    const res = matchTradeHistory({ trades, method: 'fifo' })
    assert.equal(res.closedDeals.length, 1)
    assert.equal(res.closedDeals[0].matchSource, 'link')
    assert.equal(res.closedDeals[0].avgEntryPrice, 120)
    assert.equal(res.openLots.length, 1)
    assert.equal(res.openLots[0].sourceOrderId, 'order-11')

    // 19-digit Bybit snowflake (>18 chars) still matches via its 18-char suffix
    const longId = '2134567890123456789'
    const longLink = encodeBlockOrderLinkId([`order-${longId}`])
    const longRes = matchTradeHistory({
      trades: [
        { id: 'bl', orderId: longId, type: 'BUY', price: 50, qty: 2, timestamp: 1000 },
        { id: 'sl', orderId: 's2', orderLinkId: longLink, type: 'SELL', price: 55, qty: 2, timestamp: 2000 },
      ],
      method: 'grid',
    })
    assert.equal(longRes.closedDeals[0].matchSource, 'link')
    assert.equal(longRes.openLots.length, 0)
  })

  test('detects bot buy orderLinkId prefixes and tracks buyOrigin across open lots and closed deals', () => {
    assert.equal(isBotBuyOrderLinkId('tb_28e9f8a1b2c3'), true)
    assert.equal(isBotBuyOrderLinkId('tbuy_SOLUSDT_buy_trailing_1'), true)
    assert.equal(isBotBuyOrderLinkId('tbuym_abc123'), true)
    assert.equal(isBotBuyOrderLinkId('17954558123456'), false)
    assert.equal(isBotBuyOrderLinkId('2de06b2c-1234-4567-89ab-cdef01234567'), false)
    assert.equal(isBotBuyOrderLinkId('mb_manualmarket'), false)
    assert.equal(isBotBuyOrderLinkId('blk_12345_abc'), false)
    assert.equal(isBotBuyOrderLinkId(''), false)

    const trades = [
      { id: 'b-man', orderId: 'm1', orderLinkId: '179545580001', type: 'BUY', price: 100, qty: 1, timestamp: 1000 },
      { id: 'b-bot1', orderId: 'bot1', orderLinkId: 'tb_abc123', type: 'BUY', price: 90, qty: 1, timestamp: 2000 },
      { id: 'b-bot2', orderId: 'bot2', orderLinkId: 'tbuy_legacy1', type: 'BUY', price: 80, qty: 1, timestamp: 3000 },
      { id: 'b-open', orderId: 'm2', orderLinkId: '179545580002', type: 'BUY', price: 70, qty: 1, timestamp: 3500 },
      // Sells bot2 cleanly -> buyOrigin: 'bot'
      { id: 's1', orderId: 's1', type: 'SELL', price: 85, qty: 1, timestamp: 4000 },
      // Sells across m1 (1) + bot1 (1) -> buyOrigin: 'mixed'
      { id: 's2', orderId: 's2', type: 'SELL', price: 110, qty: 2, timestamp: 5000 },
    ]
    const res = matchTradeHistory({ trades, method: 'grid' })
    assert.equal(res.closedDeals[0].buyOrigin, 'bot')
    assert.equal(res.closedDeals[1].buyOrigin, 'mixed')
    assert.equal(res.openLots.length, 1)
    assert.equal(res.openLots[0].isBotBuy, undefined)
  })
})
