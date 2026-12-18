import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'bun:test'
import { BybitServerExchange } from '../server/exchanges/bybit/adapter.ts'
import { mapBybitExecutionsToTrades } from '../server/exchanges/bybit/executions.ts'
import { normalizeSpotLimitOrder, normalizeSpotMarketOrder } from '../server/utils/instrumentRules.ts'
import { attachSellSources, rememberSellSources } from '../server/utils/sellSources.ts'
import { getCachedTradeHistory, planExecutionFetchRanges } from '../server/utils/tradeHistoryStore.ts'
import { mapSpotOrderUpdates } from '../services/realtime/BybitRealtimeStream.ts'
import { buildPriceLadderBlocks, computeBlockOrderCoverage, computeOrderLinkEstimates } from '../utils/priceLadderModel.ts'
import { encodeBlockOrderLinkId, matchTradeHistory } from '../utils/tradeMatchingEngine.ts'

test('spot normalization uses separate market and limit maxima including the exact boundary', async () => {
  const exchange = new BybitServerExchange({ testnet: true })
  const symbol = 'MOCKUSDT'
  exchange.client.getInstrumentsInfo = async () => ({ retCode: 0, result: { list: [{
    symbol, baseCoin: 'MOCK', quoteCoin: 'USDT', status: 'Trading', priceFilter: { tickSize: '0.01' },
    lotSizeFilter: { basePrecision: '0.01', minOrderAmt: '5', maxLimitOrderQty: '83', maxMarketOrderQty: '41.5' },
  }] } })
  const rules = await exchange.fetchSpotInstrument(symbol)
  const order = { symbol, side: 'Sell', qty: 50, price: 100 }
  assert.equal(Number(normalizeSpotLimitOrder(order, rules).qty), 50)
  assert.throws(() => normalizeSpotMarketOrder(order, rules))
  assert.equal(Number(normalizeSpotMarketOrder({ ...order, qty: 41.5 }, rules).qty), 41.5)
})

test('other categories never enter the spot stream and a partially cancelled order closes with its fill', () => {
  const row = { orderStatus: 'PartiallyFilledCanceled', side: 'Sell', qty: '1', cumExecQty: '0.4', leavesQty: '0' }
  const updates = mapSpotOrderUpdates(['linear', 'inverse', 'spot', 'option'].map(category => ({ ...row, category })))
  assert.equal(updates.length, 1)
  assert.equal(updates[0].qty, 0.4)
  assert.equal(updates[0].isClosed, true)
  assert.equal(updates[0].isPartiallyFilled, true)
})

test('merged fills survive offline observation, splitting and one remaining constituent', () => {
  const scope = 'zztest_' + crypto.randomUUID()
  const sourceOrderIds = ['order-A', 'order-B']
  const link = encodeBlockOrderLinkId(sourceOrderIds)
  const buys = [100, 110, 119].map((price, i) => ({ id: 'ABC'[i], orderId: 'ABC'[i], type: 'BUY', qty: 1, price, timestamp: i + 1 }))
  const sells = [0.6, 0.4].map((qty, index) => ({
    id: 'S' + index, orderId: 'S', orderLinkId: link, type: 'SELL', qty, price: 120, timestamp: 200000 + index,
  }))
  try {
    rememberSellSources(scope, link, sourceOrderIds)
    assert.equal(attachSellSources(scope + '_other', sells)[0].sourceOrderIds, undefined)
    const trades = attachSellSources(scope, [...buys, ...sells])
    const { closedDeals, openLots } = matchTradeHistory({ trades })
    assert.equal(closedDeals.reduce((sum, deal) => sum + deal.pnlUsd, 0), 20)
    assert.ok(closedDeals.every(deal => deal.matchSource === 'link'))
    const blocks = buildPriceLadderBlocks({
      trades, currentPrice: 120, prematchedOpenLots: openLots, mergedGroups: [{ id: 'M', sourceOrderIds }],
    })
    const coverage = computeBlockOrderCoverage({ blocks, orders: [], autoSellRules: { M: [{ enabled: true, mode: 'trailing', qty: 1 }] } })
    assert.equal(coverage.M.freeQty, 0)
    assert.deepEqual(blocks.find(block => block.id === 'M').sourceOrderIds, ['order-B'])
  } finally {
    fs.rmSync(path.join('.data', 'sell-sources', scope), { recursive: true, force: true })
  }
})

test('shared limit estimates weight the actual allocations of each order', () => {
  const blocks = [{ id: 'A', entryPrice: 100, sourceOrderIds: ['order-A'], qty: 10 },
    { id: 'B', entryPrice: 80, sourceOrderIds: ['order-B'], qty: 1 }]
  const orders = [{ id: 's1', type: 'SELL', qty: 9, price: 110 }, { id: 's2', type: 'SELL', qty: 2, price: 120 }]
  const coverage = computeBlockOrderCoverage({ blocks, orders })
  assert.equal(computeOrderLinkEstimates({ blocks, orders, coverage }).s2.avgEntryPrice, 90)
})

test('fees in a stablecoin are charged against the right asset for USDCUSDT', () => {
  const trade = (feeCurrency, side = 'Buy', execFee = '0.1') => {
    const [result] = mapBybitExecutionsToTrades([{
      execId: 'x', orderId: 'A', execQty: '100', execValue: '100', execTime: '1', execPrice: '1', side, execFee, feeCurrency,
    }], 'USDCUSDT')
    return [result.qty, result.amount]
  }
  assert.deepEqual(trade('USDC'), [99.9, 100])
  assert.deepEqual(trade('USDT'), [100, 100.1])
  assert.deepEqual(trade('USDC', 'Sell'), [100.1, 100])
  assert.deepEqual(trade('USDT', 'Sell', '-0.1'), [100, 100.1])
  assert.deepEqual(trade('MNT'), [100, 100])
})

test('short refresh fills the entire gap in a previously wider window after 20 days offline', async () => {
  const scope = 'zztest_' + crypto.randomUUID()
  const now = Date.now()
  const day = 86400000
  const events = [30, 15, 1].map(age => ({ id: String(age), timestamp: now - age * day }))
  const exchange = { id: 'mock', storageId: scope,
    fetchTradeHistoryRange: async (_, start, end) => events.filter(t => t.timestamp >= start && t.timestamp <= end) }
  const clock = Date.now
  try {
    Date.now = () => now - 20 * day
    await getCachedTradeHistory(exchange, 'MOCK', 180)
    Date.now = () => now
    assert.equal((await getCachedTradeHistory(exchange, 'MOCK', 7)).length, 1)
    assert.deepEqual((await getCachedTradeHistory(exchange, 'MOCK', 180)).map(t => t.id), ['1', '15', '30'])
  } finally {
    Date.now = clock
    fs.rmSync(path.join('.data', 'executions-cache', scope), { recursive: true, force: true })
  }
})

test('conditional and takeProfit orders map triggerPrice fallback in REST and WS streams', async () => {
  const exchange = new BybitServerExchange({ apiKey: 'k', apiSecret: 's', testnet: true })
  exchange.client.getActiveOrders = async () => ({
    retCode: 0,
    result: {
      list: [{
        orderId: 'cond-1', side: 'Sell', price: '0', triggerPrice: '91.5', takeProfit: '105',
        qty: '2', leavesQty: '2', orderStatus: 'Untriggered',
      }],
    },
  })
  const orders = await exchange.getActiveOrders('SOLUSDT')
  assert.equal(orders.length, 1)
  assert.equal(orders[0].price, 91.5)
  assert.equal(orders[0].conditional, true)
  assert.equal(orders[0].takeProfit, 105)

  const [wsUpdate] = mapSpotOrderUpdates([{
    category: 'spot', orderId: 'cond-1', symbol: 'SOLUSDT', side: 'Sell',
    price: '0', triggerPrice: '91.5', takeProfit: '105', qty: '2', leavesQty: '2', orderStatus: 'Untriggered',
  }])
  assert.equal(wsUpdate.price, 91.5)
  assert.equal(wsUpdate.conditional, true)
  assert.equal(wsUpdate.takeProfit, 105)
})

test('fetchSpotKlines maps 1440m to daily interval D and caps limit at 1000', async () => {
  const exchange = new BybitServerExchange({ testnet: true })
  let captured
  exchange.client.getKline = async params => {
    captured = params
    return { retCode: 0, result: { list: [['1000', '1', '2', '0.5', '1.5']] } }
  }
  await exchange.fetchSpotKlines('BTCUSDT', 1440, 1500)
  assert.equal(captured.interval, 'D')
  assert.equal(captured.limit, 1000)
})

test('trade history cache keeps local fills older than 365 days and clamps forward delta to 730 days', async () => {
  const scope = 'zztest_' + crypto.randomUUID()
  const now = Date.now()
  const day = 86_400_000
  const oldFill = { id: 'old-400d', timestamp: now - 400 * day, type: 'BUY', price: 50, qty: 1 }
  const recentFill = { id: 'new-1d', timestamp: now - day, type: 'BUY', price: 100, qty: 1 }
  const exchange = {
    id: 'mock',
    storageId: scope,
    fetchTradeHistoryRange: async () => [recentFill],
  }
  try {
    const cacheDir = path.join('.data', 'executions-cache', scope)
    fs.mkdirSync(cacheDir, { recursive: true })
    fs.writeFileSync(path.join(cacheDir, 'MOCKUSDT.json'), JSON.stringify({
      symbol: 'MOCKUSDT',
      coveredDays: 500,
      coveredFromMs: now - 500 * day,
      lastFetchedAt: now - 5 * day,
      trades: [oldFill],
    }))
    await getCachedTradeHistory(exchange, 'MOCKUSDT', 180, true)
    const persisted = JSON.parse(fs.readFileSync(path.join(cacheDir, 'MOCKUSDT.json'), 'utf8'))
    assert.deepEqual(persisted.trades.map(t => t.id), ['new-1d', 'old-400d'])

    const plan = planExecutionFetchRanges({
      cached: { coveredFromMs: now - 800 * day, lastFetchedAt: now - 760 * day },
      requestedStartMs: now - 180 * day,
      now,
      forceRefresh: true,
    })
    assert.equal(plan.ranges.length, 1)
    assert.ok(plan.ranges[0].start >= now - 730 * day)
  } finally {
    fs.rmSync(path.join('.data', 'executions-cache', scope), { recursive: true, force: true })
  }
})
