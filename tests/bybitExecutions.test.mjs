import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { mapExecutionsToTrades, mergeUniqueTrades } from '../server/utils/bybitExecutions.ts'

describe('bybit executions mapping and cache merge', () => {
  test('deducts base-coin fee from bought qty without adding coins to USDT cost', () => {
    const trades = mapExecutionsToTrades([
      {
        execId: 'e1',
        orderId: 'o1',
        orderLinkId: 'blk_123_abc',
        side: 'Buy',
        execPrice: '2.0',
        execQty: '100',
        execValue: '200',
        execFee: '0.1',
        feeCurrency: 'TON',
        execTime: '1700000000000',
      },
    ])

    assert.equal(trades.length, 1)
    assert.equal(trades[0].qty, 99.9)
    assert.equal(trades[0].amount, 200)
    assert.equal(trades[0].orderLinkId, 'blk_123_abc')
  })

  test('applies quote-coin (USDT) fee to Buy cost and Sell proceeds', () => {
    const trades = mapExecutionsToTrades([
      {
        execId: 'e1',
        orderId: 'o1',
        side: 'Buy',
        execPrice: '100',
        execQty: '2',
        execValue: '200',
        execFee: '0.2',
        feeCurrency: 'USDT',
        execTime: '1700000000000',
      },
      {
        execId: 'e2',
        orderId: 'o2',
        side: 'Sell',
        execPrice: '110',
        execQty: '2',
        execValue: '220',
        execFee: '0.22',
        feeCurrency: 'USDT',
        execTime: '1700000010000',
      },
    ])

    assert.equal(trades[0].qty, 2)
    assert.equal(trades[0].amount, 200.2)
    assert.equal(trades[1].qty, 2)
    assert.ok(Math.abs(trades[1].amount - 219.78) < 1e-9)
  })

  test('deduplicates executions by execId and drops entries older than cutoff', () => {
    const merged = mergeUniqueTrades(
      [
        { id: 'old', type: 'BUY', price: 90, qty: 1, timestamp: 100 },
        { id: 'keep', type: 'BUY', price: 100, qty: 1, timestamp: 500 },
      ],
      [
        { id: 'keep', type: 'BUY', price: 100, qty: 1, timestamp: 500 },
        { id: 'new', type: 'SELL', price: 110, qty: 1, timestamp: 900 },
      ],
      200
    )

    assert.equal(merged.length, 2)
    assert.equal(merged[0].id, 'new')
    assert.equal(merged[1].id, 'keep')
  })
})
