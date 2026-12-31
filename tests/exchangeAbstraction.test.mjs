import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'bun:test'

import { createServerExchangeRegistry } from '../server/exchanges/index.ts'
import {
  applySiblingTriggerReconciliation,
  clearFinishedServerTriggers,
  flushServerTriggersStore,
  getRecentTriggerLivePrice,
  getServerTriggerById,
  getTriggersFilePath,
  isTriggerExecuting,
  listServerTriggers,
  markTriggerExecuting,
  recordTriggerLivePrice,
  removeServerTriggerById,
  saveServerTrigger,
  unmarkTriggerExecuting,
  upsertServerTrigger,
} from '../server/utils/autoTriggerStore.ts'
import { getAllSpotInstrumentRules, getSpotInstrumentRules, normalizeSpotLimitOrder, normalizeSpotMarketOrder } from '../server/utils/instrumentRules.ts'
import { getCachedTradeHistory, invalidateTradeHistoryCache } from '../server/utils/tradeHistoryStore.ts'
import { clearSpotVolatilityCache, getSpotVolatility } from '../server/utils/volatilityCache.ts'
import { resolveExchangeDisplayName } from '../services/api/index.ts'
import { mapBybitOrderPayload } from '../services/realtime/BybitRealtimeStream.ts'
import { computeUpdatedTrailPctRule, evaluateTriggerRule, isTransientExecutionError } from '../utils/autoTriggerMath.ts'
import { normalizeLegacyCoin, normalizeLegacyPair, normalizeLegacySymbol } from '../utils/constants.ts'

describe('exchange dependency inversion (ports & adapters)', () => {
  test('resolves swapped exchange adapters by config and isolates caches per exchange id', async () => {
    const registry = createServerExchangeRegistry()
    const createFakeExchange = (id, displayName, tickSize) => ({
      id,
      storageId: id,
      displayName,
      isConfigured: () => true,
      getConfigWarnings: () => [],
      fetchSpotInstruments: async () => [
        {
          symbol: 'ETHUSDT',
          pair: 'ETH/USDT',
          baseCoin: 'ETH',
          quoteCoin: 'USDT',
          status: 'Trading',
          qtyStep: '0.0001',
          quotePrecision: '0.01',
          tickSize,
          minOrderQty: 0.001,
          maxOrderQty: 1000,
          minOrderAmt: 5,
          maxOrderAmt: 1_000_000,
        },
      ],
      fetchSpotInstrument: async (symbol) => ({
        symbol,
        pair: 'ETH/USDT',
        baseCoin: 'ETH',
        quoteCoin: 'USDT',
        status: 'Trading',
        qtyStep: '0.0001',
        quotePrecision: '0.01',
        tickSize,
        minOrderQty: 0.001,
        maxOrderQty: 1000,
        minOrderAmt: 5,
        maxOrderAmt: 1_000_000,
      }),
      fetchSpotTickers: async () => ({ ETHUSDT: { price: 2500, change24h: 1.5 } }),
      openPublicTickerStream: () => ({
        isOpen: () => true,
        isSubscribed: () => true,
        setSymbols: () => {},
        close: () => {},
      }),
      getBalance: async () => 100,
      getActiveOrders: async () => [],
      fetchTradeHistoryRange: async () => [],
      createLimitOrder: async () => ({ orderId: `${id}-order-1` }),
      createMarketOrder: async () => ({ orderId: `${id}-mkt-1` }),
      amendOrder: async (req) => ({ orderId: `${id}-replaced-${req.side}-${req.orderId}` }),
      cancelOrder: async () => {},
      createRealtimeAuthPayload: async () => ({ listenKey: `${id}-key` }),
    })

    registry.register('binance-mock', () => createFakeExchange('binance-mock', 'Binance', '0.01'))
    registry.register('coinbase-mock', () => createFakeExchange('coinbase-mock', 'Coinbase', '0.1'))

    const binance = registry.resolve({ exchangeProvider: 'binance-mock' })
    const coinbase = registry.resolve({ exchangeProvider: 'coinbase-mock' })
    assert.equal(binance.displayName, 'Binance')
    assert.equal(coinbase.displayName, 'Coinbase')

    // Instrument rules cache is isolated by exchange.id — Binance and Coinbase never bleed into each other
    const binanceRules = await getAllSpotInstrumentRules(binance, 'USDT')
    const coinbaseRules = await getAllSpotInstrumentRules(coinbase, 'USDT')
    assert.equal(binanceRules[0].tickSize, '0.01')
    assert.equal(coinbaseRules[0].tickSize, '0.1')

    const cbSingle = await getSpotInstrumentRules(coinbase, 'ETHUSDT')
    const normalized = normalizeSpotLimitOrder(
      { symbol: 'ETHUSDT', side: 'Sell', qty: 0.01, price: 2500.01 },
      cbSingle
    )
    assert.equal(normalized.price, '2500.1')

    assert.throws(
      () => registry.resolve({ exchangeProvider: 'unknown-dex' }),
      /Unsupported exchange provider "unknown-dex"/
    )
  })

  test('namespaces incremental trade history cache per exchange adapter without Bybit coupling', async () => {
    const exchangeId = 'zztest_binance'
    const symbol = 'SOLUSDT'
    const cacheDir = path.join(process.cwd(), '.data', 'executions-cache', exchangeId)
    let fetchCalls = 0
    const now = Date.now()

    const mockExchange = {
      id: exchangeId,
      fetchTradeHistoryRange: async () => {
        fetchCalls += 1
        return [
          {
            id: 'bin-exec-1',
            orderId: 'bin-ord-1',
            type: 'BUY',
            price: 150,
            qty: 1,
            amount: 150,
            timestamp: now - 60_000,
          },
        ]
      },
    }

    try {
      const first = await getCachedTradeHistory(mockExchange, symbol, 7, false)
      assert.equal(first.length, 1)
      assert.equal(first[0].id, 'bin-exec-1')
      assert.equal(fetchCalls, 1)

      // Fresh cache hit makes zero exchange requests
      const second = await getCachedTradeHistory(mockExchange, symbol, 7, false)
      assert.equal(second.length, 1)
      assert.equal(fetchCalls, 1)

      // Invalidation forces an incremental refresh on next call
      invalidateTradeHistoryCache(symbol, exchangeId)
      await getCachedTradeHistory(mockExchange, symbol, 7, false)
      assert.equal(fetchCalls, 2)

      assert.ok(fs.existsSync(path.join(cacheDir, `${symbol}.json`)))
    } finally {
      fs.rmSync(cacheDir, { recursive: true, force: true })
    }
  })

  test('normalizes raw Bybit WS order payloads and resolves exchange display names', () => {
    const filled = mapBybitOrderPayload({
      orderId: 'o1',
      symbol: 'BTCUSDT',
      side: 'Buy',
      price: '48000',
      qty: '0.01',
      leavesQty: '0',
      avgPrice: '47990',
      orderStatus: 'Filled',
    })
    assert.equal(filled.side, 'BUY')
    assert.equal(filled.isFilled, true)
    assert.equal(filled.isClosed, true)
    assert.equal(filled.isActive, false)
    assert.equal(filled.avgPrice, 47990)

    // Quote-unit Market Buy (raw.qty is $50 USDT, cumExecQty is 0.001 BTC, raw.price is "0")
    const quoteMarketFill = mapBybitOrderPayload({
      orderId: 'o-mkt-quote',
      symbol: 'BTCUSDT',
      side: 'Buy',
      price: '0',
      qty: '50',
      leavesQty: '0',
      cumExecQty: '0.001',
      avgPrice: '50000',
      orderStatus: 'Filled',
    })
    assert.equal(quoteMarketFill.qty, 0.001)
    assert.equal(quoteMarketFill.filledQty, 0.001)
    assert.equal(quoteMarketFill.avgPrice, 50000)
    assert.equal(quoteMarketFill.price, 0)

    const active = mapBybitOrderPayload({
      orderId: 'o2',
      symbol: 'BTCUSDT',
      side: 'Sell',
      price: '50000',
      qty: '0.02',
      leavesQty: '0.015',
      cumExecQty: '0.005',
      orderStatus: 'PartiallyFilled',
    })
    assert.equal(active.side, 'SELL')
    assert.equal(active.qty, 0.015)
    assert.equal(active.filledQty, 0.005)
    assert.equal(active.isActive, true)
    assert.equal(active.isPartiallyFilled, true)
    assert.equal(active.isClosed, false)

    assert.equal(resolveExchangeDisplayName('bybit'), 'Bybit')
    assert.equal(resolveExchangeDisplayName('binance'), 'Binance')
    assert.equal(resolveExchangeDisplayName('coinbase'), 'Coinbase')
    assert.equal(resolveExchangeDisplayName('kraken', 'Kraken Pro'), 'Kraken Pro')
  })

  test('applies Bybit-only legacy TON->GRAM alias exclusively on bybit while keeping TON on Binance/Coinbase', () => {
    assert.equal(normalizeLegacyCoin('TON', 'bybit'), 'GRAM')
    assert.equal(normalizeLegacyPair('TON/USDT', 'bybit'), 'GRAM/USDT')
    assert.equal(normalizeLegacySymbol('TONUSDT', 'bybit'), 'GRAMUSDT')

    assert.equal(normalizeLegacyCoin('TON', 'binance'), 'TON')
    assert.equal(normalizeLegacyPair('TON/USDT', 'binance'), 'TON/USDT')
    assert.equal(normalizeLegacySymbol('TONUSDT', 'binance'), 'TONUSDT')
    assert.equal(normalizeLegacyPair('TON/USD', 'coinbase'), 'TON/USD')
  })

  test('isolates persisted 24/7 auto-triggers per exchange id and classifies generic duplicate/min errors as permanent', () => {
    const testExchange = 'zztest_binance'
    const file = getTriggersFilePath(testExchange)
    assert.ok(file.endsWith(`auto-triggers-${testExchange}.json`))
    assert.ok(getTriggersFilePath('bybit').endsWith('auto-triggers.json'))

    try {
      const rule = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'TON/USDT',
        blockId: 'order-1',
        sourceOrderIds: ['order-1'],
        mode: 'trailing',
        entryPrice: 5,
        qty: 10,
        profitPct: 4,
        trailPct: 1.5,
      })

      const binanceList = listServerTriggers('TON/USDT', testExchange)
      assert.equal(binanceList.length, 1)
      assert.equal(binanceList[0].id, rule.id)
      assert.equal(removeServerTriggerById(rule.id, testExchange), true)
      assert.equal(listServerTriggers('TON/USDT', testExchange).length, 0)
    } finally {
      fs.rmSync(file, { force: true })
    }

    assert.equal(isTransientExecutionError('Duplicate order sent'), false)
    assert.equal(isTransientExecutionError('order amount is below exchange minimum 5'), false)
    assert.equal(isTransientExecutionError('Binance HTTP 429 (-1003: Too many requests)'), true)
  })

  test('clearFinishedServerTriggers with onlyIds preserves newly failed & active triggers and reconciliation persists atomically', () => {
    const testExchange = 'zztest_store_reconcile'
    const file = getTriggersFilePath(testExchange)
    try {
      const r1 = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'BTC/USDT',
        blockId: 'b1',
        sourceOrderIds: ['order-1'],
        mode: 'trailing',
        entryPrice: 47000,
        qty: 0.002,
        blockQty: 0.004,
        profitPct: 5,
        trailPct: 1.5,
      })
      const r2 = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'BTC/USDT',
        blockId: 'b1',
        sourceOrderIds: ['order-1'],
        mode: 'trailing',
        entryPrice: 47000,
        qty: 0.003,
        blockQty: 0.004,
        profitPct: 7,
        trailPct: 1.5,
      })
      const r3 = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'BTC/USDT',
        blockId: 'b2',
        sourceOrderIds: ['order-2'],
        mode: 'auto',
        entryPrice: 48000,
        qty: 0.002,
        blockQty: 0.002,
        profitPct: 4,
      })

      // Mark r1 triggered, r3 failed concurrently; clear ONLY r1 (must preserve r3 failed alert + r2 active!)
      saveServerTrigger({ ...r1, status: 'triggered' }, { exchangeId: testExchange })
      saveServerTrigger({ ...r3, status: 'failed', lastError: 'Insufficient balance' }, { exchangeId: testExchange })
      clearFinishedServerTriggers(undefined, testExchange, [r1.id])

      const afterSelectiveClear = listServerTriggers(undefined, testExchange)
      assert.deepEqual(afterSelectiveClear.map(r => r.id).toSorted(), [r2.id, r3.id].toSorted())

      // Atomic reconciliation trims r2 and removes r3 in one disk write
      assert.equal(
        applySiblingTriggerReconciliation([r3.id], [{ ...r2, qty: 0.002, blockQty: 0.002 }], testExchange),
        true
      )
      const afterReconcile = listServerTriggers(undefined, testExchange)
      assert.equal(afterReconcile.length, 1)
      assert.equal(afterReconcile[0].id, r2.id)
      assert.equal(afterReconcile[0].qty, 0.002)
      assert.equal(afterReconcile[0].blockQty, 0.002)
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('autoTriggerStore skips corrupted entries on disk instead of crashing the 24/7 watcher', () => {
    const testExchange = 'zztest_corrupt_store'
    const file = getTriggersFilePath(testExchange)
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(
        file,
        JSON.stringify([
          null,
          { bad: true },
          { id: 'ok-1', pair: 'SOL/USDT', symbol: 'SOLUSDT', blockId: 'b1', sourceOrderIds: [], mode: 'auto', entryPrice: 50, qty: 1, profitPct: 5, targetPrice: 52.5, trailPct: 0, armed: false, highWater: 0, trailStopPrice: 0, status: 'active', createdAt: 1, updatedAt: 1 },
        ]),
        'utf8'
      )
      const loaded = listServerTriggers(undefined, testExchange)
      assert.equal(loaded.length, 1)
      assert.equal(loaded[0].id, 'ok-1')
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('autoTriggerStore tracks live prices per exchange with staleness guard and execution locks', () => {
    recordTriggerLivePrice('BTCUSDT', 51234.5, 'zztest_price_a')
    recordTriggerLivePrice('BTCUSDT', 50000.0, 'zztest_price_b')
    recordTriggerLivePrice('BTCUSDT', -10, 'zztest_price_a') // invalid ignored
    recordTriggerLivePrice('BTCUSDT', Number.NaN, 'zztest_price_a') // invalid ignored

    assert.equal(getRecentTriggerLivePrice('btcusdt', 'zztest_price_a'), 51234.5)
    assert.equal(getRecentTriggerLivePrice('BTCUSDT', 'zztest_price_b'), 50000.0)
    assert.equal(getRecentTriggerLivePrice('BTCUSDT', 'zztest_price_a', -1), 0) // expired

    assert.equal(isTriggerExecuting('lock-1'), false)
    markTriggerExecuting('lock-1')
    assert.equal(isTriggerExecuting('lock-1'), true)
    unmarkTriggerExecuting('lock-1')
    assert.equal(isTriggerExecuting('lock-1'), false)

    const testExchange = 'zztest_trail_round'
    const file = getTriggersFilePath(testExchange)
    try {
      const rule = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'SOL/USDT',
        blockId: 'b-round',
        sourceOrderIds: ['o1'],
        mode: 'trailing',
        entryPrice: 50,
        qty: 1,
        profitPct: 5,
        trailPct: 1.256,
      })
      assert.equal(rule.trailPct, 1.26)
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('armed trailPct update flushes deferred highWater write atomically to disk and enforces notional limits', () => {
    const testExchange = 'zztest_trail_patch_flow'
    const file = getTriggersFilePath(testExchange)
    try {
      const created = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'SOL/USDT',
        blockId: 'b-arm',
        sourceOrderIds: ['o-arm'],
        mode: 'trailing',
        entryPrice: 50,
        qty: 0.106,
        blockQty: 0.106,
        profitPct: 4, // target = 52
        trailPct: 1.5,
      })

      // Arm at 52, then ratchet highWater to 55 with a deferred write
      const armed = evaluateTriggerRule(created, 52, 2000)
      assert.equal(saveServerTrigger(armed.rule, { exchangeId: testExchange }), true)
      const ratcheted = evaluateTriggerRule(armed.rule, 55, 3000)
      assert.equal(saveServerTrigger(ratcheted.rule, { deferPersistMs: 1_500, exchangeId: testExchange }), true)

      // Update trailPct to 2.5% while deferred write is pending -> must flush highWater=55 + new stop=53.625 immediately to disk
      const latest = getServerTriggerById(created.id, testExchange)
      const patched = computeUpdatedTrailPctRule(latest, 2.5, { livePrice: 54.5, now: 4000 })
      assert.equal(patched.ok, true)
      if (patched.ok) {
        assert.equal(saveServerTrigger(patched.rule, { exchangeId: testExchange }), true)
        const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
        assert.equal(onDisk.length, 1)
        assert.equal(onDisk[0].armed, true)
        assert.equal(onDisk[0].highWater, 55)
        assert.equal(onDisk[0].trailPct, 2.5)
        assert.ok(Math.abs(onDisk[0].trailStopPrice - 55 * 0.975) < 1e-9)
      }

      // Widening to 20% drops floor notional below $5 (0.106 * 44 = $4.664 < $5) -> rejected by normalizeSpotMarketOrder
      const widened = computeUpdatedTrailPctRule(getServerTriggerById(created.id, testExchange), 20, { livePrice: 54.5, now: 4100 })
      assert.equal(widened.ok, true)
      if (widened.ok) {
        assert.throws(() => {
          normalizeSpotMarketOrder(
            { symbol: 'SOLUSDT', side: 'Sell', orderType: 'Market', qty: widened.rule.qty, price: widened.rule.trailStopPrice },
            { symbol: 'SOLUSDT', baseCoin: 'SOL', quoteCoin: 'USDT', tickSize: '0.01', qtyStep: '0.001', minOrderQty: 0.001, maxOrderQty: 1000, minOrderAmt: 5, maxOrderAmt: 100_000, quotePrecision: '0.01' }
          )
        }, /below exchange minimum/)
      }

      // Deleting trigger causes subsequent saveServerTrigger to return false instead of silently succeeding
      assert.equal(removeServerTriggerById(created.id, testExchange), true)
      assert.equal(saveServerTrigger(ratcheted.rule, { exchangeId: testExchange }), false)
      flushServerTriggersStore()
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('in-flight execution lock prevents concurrent deletion race on single trigger and owning block', async () => {
    const { isTriggerExecuting, markTriggerExecuting, unmarkTriggerExecuting } = await import('../server/utils/autoTriggerStore.ts')
    const testExchange = 'zztest_delete_lock'
    const file = getTriggersFilePath(testExchange)
    try {
      const rule = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'SOL/USDT',
        blockId: 'order-55',
        sourceOrderIds: ['order-55'],
        mode: 'trailing',
        entryPrice: 56,
        qty: 2,
        blockQty: 10,
        profitPct: 10,
        trailPct: 1.5,
      })

      assert.equal(isTriggerExecuting(rule.id), false)
      markTriggerExecuting(rule.id)
      assert.equal(isTriggerExecuting(rule.id), true)
      // Block-level lookup finds the executing trigger so DELETE /api/triggers?pair=...&blockId=... rejects with 409
      const blockExecuting = listServerTriggers('SOL/USDT', testExchange).some(
        r => r.blockId === 'order-55' && isTriggerExecuting(r.id)
      )
      assert.equal(blockExecuting, true)
      unmarkTriggerExecuting(rule.id)
      assert.equal(isTriggerExecuting(rule.id), false)

      // Once a trigger finishes executing (status === 'triggered'), delete guard still detects it so Market Sell cannot double-sell
      saveServerTrigger({ ...rule, status: 'triggered', triggeredPrice: 62, triggeredAt: Date.now() }, { exchangeId: testExchange })
      assert.equal(getServerTriggerById(rule.id, testExchange)?.status, 'triggered')
      const blockTriggered = listServerTriggers('SOL/USDT', testExchange).some(
        r => r.blockId === 'order-55' && r.status === 'triggered'
      )
      assert.equal(blockTriggered, true)
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('volatilityCache isolates ATR snapshots per exchange, normalizes Bybit legacy TON->GRAM, caches hits, and falls back on errors', async () => {
    clearSpotVolatilityCache()
    const intervalMs = 15 * 60_000
    const startTs = Date.now() - 20 * intervalMs
    const makeCandles = (range) => Array.from({ length: 16 }, (_, i) => ({
      timestamp: startTs + i * intervalMs,
      open: 100,
      high: 100 + range / 2,
      low: 100 - range / 2,
      close: 100,
    }))

    let bybitCalls = 0
    let bybitLastSymbol = ''
    let shouldFail = false
    const bybitMock = {
      id: 'bybit',
      fetchSpotKlines: async (symbol) => {
        bybitCalls += 1
        bybitLastSymbol = symbol
        if (shouldFail) throw new Error('network timeout')
        return makeCandles(2) // ATR = 2 -> 2%
      },
    }
    const binanceMock = {
      id: 'binance',
      fetchSpotKlines: async () => makeCandles(1), // ATR = 1 -> 1%
    }

    // Legacy alias TONUSDT -> GRAMUSDT on Bybit only
    const snapBybit = await getSpotVolatility(bybitMock, 'TON/USDT')
    assert.ok(snapBybit)
    assert.equal(bybitLastSymbol, 'GRAMUSDT')
    assert.equal(snapBybit.symbol, 'GRAMUSDT')
    assert.ok(Math.abs(snapBybit.atrPct - 2) < 1e-3)
    assert.equal(bybitCalls, 1)

    // Cache hit makes 0 extra calls
    const cached = await getSpotVolatility(bybitMock, 'GRAMUSDT')
    assert.equal(cached?.atrPct, snapBybit.atrPct)
    assert.equal(bybitCalls, 1)

    // Separate exchange id has isolated cache entry
    const snapBinance = await getSpotVolatility(binanceMock, 'TON/USDT')
    assert.ok(snapBinance)
    assert.equal(snapBinance.symbol, 'TONUSDT')
    assert.ok(Math.abs(snapBinance.atrPct - 1) < 1e-3)

    // Stale fallback on transient kline error when force-refreshing
    shouldFail = true
    const fallback = await getSpotVolatility(bybitMock, 'GRAMUSDT', { force: true })
    assert.ok(fallback)
    assert.equal(fallback.atrPct, snapBybit.atrPct)
    assert.equal(bybitCalls, 2)

    // Adapter without fetchSpotKlines gracefully returns null
    assert.equal(await getSpotVolatility({ id: 'minimal' }, 'BTCUSDT'), null)

    // ATR trigger persistence in autoTriggerStore preserves strategy fields across updates
    const testExchange = 'zztest_atr_persist'
    const file = getTriggersFilePath(testExchange)
    try {
      const rule = upsertServerTrigger({
        exchangeId: testExchange,
        pair: 'SOL/USDT',
        blockId: 'b-atr',
        sourceOrderIds: ['o-atr'],
        mode: 'trailing',
        entryPrice: 60,
        qty: 2,
        blockQty: 2,
        profitPct: 5,
        trailPct: 2.2,
        trailStrategy: 'atr',
        atrPreset: 'wide',
        atrValue: 0.72,
        atrPct: 1.2,
      })
      assert.equal(rule.trailStrategy, 'atr')
      assert.equal(rule.atrPreset, 'wide')
      assert.equal(rule.atrPct, 1.2)

      // Price-only drag update without resending ATR fields preserves ATR config
      const moved = upsertServerTrigger({
        id: rule.id,
        exchangeId: testExchange,
        pair: 'SOL/USDT',
        blockId: 'b-atr',
        sourceOrderIds: ['o-atr'],
        mode: 'trailing',
        entryPrice: 60,
        qty: 2,
        blockQty: 2,
        profitPct: 8,
        trailPct: rule.trailPct,
      })
      assert.equal(moved.trailStrategy, 'atr')
      assert.equal(moved.atrPreset, 'wide')
    } finally {
      fs.rmSync(file, { force: true })
      clearSpotVolatilityCache()
    }
  })
})
