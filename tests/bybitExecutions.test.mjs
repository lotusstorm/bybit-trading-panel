import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'bun:test'

import { mapBybitExecutionsToTrades as mapExecutionsToTrades } from '../server/exchanges/bybit/executions.ts'
import {
  getCachedTradeHistory,
  invalidateTradeHistoryCache,
  mergeUniqueTrades,
  planExecutionFetchRanges,
} from '../server/utils/tradeHistoryStore.ts'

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
    assert.ok(Math.abs((trades[0].feeUsd ?? 0) - 0.2) < 1e-9)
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
    assert.equal(trades[0].feeUsd, 0.2)
    assert.equal(trades[1].qty, 2)
    assert.ok(Math.abs(trades[1].amount - 219.78) < 1e-9)
    assert.equal(trades[1].feeUsd, 0.22)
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

    // With cutoffMs = 0 (default), all immutable past trades are preserved forever
    const retained = mergeUniqueTrades(
      [{ id: 'ancient', type: 'BUY', price: 10, qty: 1, timestamp: 1 }],
      [{ id: 'recent', type: 'SELL', price: 20, qty: 1, timestamp: 999 }],
      0
    )
    assert.equal(retained.length, 2)
  })

  test('planExecutionFetchRanges fetches only missing older gap and/or forward delta without re-fetching cached middle', () => {
    const now = 1_000_000_000
    const freshTtlMs = 180_000
    const overlapMs = 300_000

    // 1. Cold start -> single full range
    const cold = planExecutionFetchRanges({
      cached: null,
      requestedStartMs: now - 10_000_000,
      now,
      freshTtlMs,
      overlapMs,
    })
    assert.equal(cold.isFreshHit, false)
    assert.deepEqual(cold.ranges, [{ start: now - 10_000_000, end: now }])

    // 2. Fresh hit inside TTL -> zero API calls
    const fresh = planExecutionFetchRanges({
      cached: { coveredFromMs: now - 10_000_000, lastFetchedAt: now - 60_000 },
      requestedStartMs: now - 5_000_000,
      now,
      freshTtlMs,
      overlapMs,
    })
    assert.equal(fresh.isFreshHit, true)
    assert.deepEqual(fresh.ranges, [])

    // 3. Stale TTL -> forward delta only (never re-fetches old history)
    const forwardOnly = planExecutionFetchRanges({
      cached: { coveredFromMs: now - 10_000_000, lastFetchedAt: now - 400_000 },
      requestedStartMs: now - 10_000_000,
      now,
      freshTtlMs,
      overlapMs,
    })
    assert.equal(forwardOnly.isFreshHit, false)
    assert.deepEqual(forwardOnly.ranges, [{ start: now - 700_000, end: now }])

    // 4. Extending window further into the past while fresh -> older gap only!
    const olderGapOnly = planExecutionFetchRanges({
      cached: { coveredFromMs: now - 10_000_000, lastFetchedAt: now - 30_000 },
      requestedStartMs: now - 20_000_000,
      now,
      freshTtlMs,
      overlapMs,
    })
    assert.equal(olderGapOnly.isFreshHit, false)
    assert.deepEqual(olderGapOnly.ranges, [{ start: now - 20_000_000, end: now - 10_000_000 + overlapMs }])

    // 5. Extending window + forceRefresh -> older gap + forward tail, skipping cached middle
    const both = planExecutionFetchRanges({
      cached: { coveredFromMs: now - 10_000_000, lastFetchedAt: now - 500_000 },
      requestedStartMs: now - 20_000_000,
      now,
      forceRefresh: true,
      freshTtlMs,
      overlapMs,
    })
    assert.equal(both.isFreshHit, false)
    assert.deepEqual(both.ranges, [
      { start: now - 20_000_000, end: now - 10_000_000 + overlapMs },
      { start: now - 500_000 - overlapMs, end: now },
    ])
  })

  test('invalidateTradeHistoryCache persists invalidated lastFetchedAt to disk', () => {
    const cacheDir = path.join(process.cwd(), '.data', 'executions-cache')
    const symbol = 'ZZTEST_INV_USDT'
    const cacheFile = path.join(cacheDir, `${symbol}.json`)
    fs.mkdirSync(cacheDir, { recursive: true })
    const freshNow = Date.now()
    try {
      fs.writeFileSync(
        cacheFile,
        JSON.stringify({
          symbol,
          coveredDays: 180,
          coveredFromMs: freshNow - 86_400_000,
          lastFetchedAt: freshNow,
          trades: [],
        }),
        'utf8'
      )

      invalidateTradeHistoryCache(symbol)

      const persisted = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
      assert.ok(persisted.lastFetchedAt < freshNow - 180_000, 'disk lastFetchedAt should be older than 3m fresh TTL')
    } finally {
      fs.rmSync(cacheFile, { force: true })
    }
  })

  test('leaves base qty untouched for third-party fee tokens (e.g. MNT) and credits negative maker rebates', () => {
    const trades = mapExecutionsToTrades([
      {
        execId: 'e-mnt',
        orderId: 'o1',
        side: 'Buy',
        execPrice: '50000',
        execQty: '0.01',
        execValue: '500',
        execFee: '0.5',
        feeCurrency: 'MNT',
        execTime: '1700000000000',
      },
      {
        execId: 'e-rebate',
        orderId: 'o2',
        side: 'Sell',
        execPrice: '51000',
        execQty: '0.01',
        execValue: '510',
        execFee: '-0.05',
        feeCurrency: 'USDT',
        execTime: '1700000010000',
      },
    ], 'BTCUSDT')

    // MNT fee must NOT be subtracted from 0.01 BTC
    assert.equal(trades[0].qty, 0.01)
    assert.equal(trades[0].amount, 500)
    assert.equal(trades[0].feeUsd, 0)
    // Negative maker rebate credits +0.05 USDT to sell proceeds
    assert.ok(Math.abs(trades[1].amount - 510.05) < 1e-9)
    assert.equal(trades[1].feeUsd, -0.05)
  })

  test('in-flight getCachedTradeHistory preserves mid-flight invalidateTradeHistoryCache so new fills are never hidden for 3m', async () => {
    const exchangeId = 'zztest_inflight_inv'
    const symbol = 'BTCUSDT'
    const cacheDir = path.join(process.cwd(), '.data', 'executions-cache', exchangeId)
    let calls = 0
    const now = Date.now()

    const mockExchange = {
      id: exchangeId,
      fetchTradeHistoryRange: async () => {
        calls += 1
        if (calls === 1) {
          // Simulate an order executing mid-flight while history fetch #1 is awaiting the exchange
          invalidateTradeHistoryCache(symbol, exchangeId)
          return [{ id: 'old-1', orderId: 'o1', type: 'BUY', price: 50000, qty: 0.01, amount: 500, timestamp: now - 10_000 }]
        }
        return [{ id: 'new-2', orderId: 'o2', type: 'SELL', price: 51000, qty: 0.01, amount: 510, timestamp: now }]
      },
    }

    try {
      const first = await getCachedTradeHistory(mockExchange, symbol, 7, false)
      assert.equal(first.length, 1)
      assert.equal(calls, 1)

      // Because invalidateTradeHistoryCache ran mid-flight, next non-force call MUST re-fetch instead of returning stale 3m cache!
      const second = await getCachedTradeHistory(mockExchange, symbol, 7, false)
      assert.equal(calls, 2)
      assert.equal(second.length, 2)
      assert.equal(second[0].id, 'new-2')
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})
