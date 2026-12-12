// Runs in a child with a temporary cwd. All HTTP, WS and exchange effects are synthetic.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { plugin, sleep } from 'bun'
import { mock } from 'bun:test'
import { computed, ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { createError } from 'h3'
import { registerServerExchange } from '../../server/exchanges/index.ts'
import { listServerTriggers, saveServerTrigger } from '../../server/utils/autoTriggerStore.ts'
import { loadSellOrders } from '../../server/utils/sellGuard.ts'
import { sellOrderSignature } from '../../utils/sellSnapshot.ts'
import { buildPriceLadderBlocks, computeBlockOrderCoverage } from '../../utils/priceLadderModel.ts'

const scenario = process.argv[2]
const scope = 'zztest_panel'
const pair = 'SOL/USDT'
const symbol = 'SOLUSDT'
const blockId = 'order-A'
const rules = () => listServerTriggers(pair, scope)
const buys = ['A', 'B', 'C'].map((id, i) => ({
  id, orderId: id, price: 100.01 - i, qty: 1, timestamp: Date.now() - 5000 + i, type: 'BUY',
}))
const instrument = { symbol, pair, tickSize: '0.01', qtyStep: '0.01', minOrderAmt: 5 }
const orders = []
const sales = []
const exchange = {
  id: scope, storageId: scope,
  fetchSpotInstrument: async () => instrument,
  fetchSpotTickers: async () => ({ [symbol]: { price: 100 } }),
  fetchTradeHistoryRange: async () => [...buys],
  getActiveOrders: async () => [...orders],
  createMarketOrder: async request => {
    sales.push(request)
    return { orderId: 'market-1' }
  },
  getOrderState: async () => ({
    orderId: 'market-1', status: 'filled', filledQty: 1, avgPrice: 100, updatedAt: Date.now(),
  }),
  createLimitOrder: async request => {
    const id = 'L' + orders.length
    orders.push({ id, type: 'SELL', qty: Number(request.qty), price: Number(request.price), orderLinkId: request.orderLinkId })
    return { orderId: id }
  },
}
registerServerExchange(scope, () => exchange)
Object.assign(globalThis, {
  computed, createError,
  defineEventHandler: fn => fn, readBody: async event => event,
  useRuntimeConfig: () => ({ exchangeProvider: scope, public: { exchange: 'bybit' } }),
  fetch: () => { throw Error('Network disabled') },
  WebSocket: class { constructor() { throw Error('Network disabled') } },
})
mock.module('~/server/utils/jwt', () => ({ checkAuth() {} }))
const { default: post } = await import('../../server/api/triggers/index.post.ts')
const { default: create } = await import('../../server/api/exchange/create-order.post.ts')
const leg = { pair, blockId, mode: 'auto', sourceOrderIds: [blockId], entryPrice: 100.01, profitPct: 5, qty: 1, blockQty: 1 }
const snapshot = { blockId, blockQty: 1, lockedQty: 0, method: 'grid', sourceOrderIds: [blockId], orders: '[]', triggers: '[]' }
const input = { symbol, qty: 1, price: 110, orderType: 'Limit', orderLinkId: 'blk_A_unique', side: 'SELL', snapshot }
const conflict = err => err.statusCode === 409

async function run() {
  if (scenario === 'order source mismatch') {
    await assert.rejects(create({ ...input, orderLinkId: 'blk_B_first' }), conflict)
    await assert.rejects(create({ ...input, snapshot: { ...snapshot, blockId: 'order-B' } }), conflict)
    assert.equal(orders.length, 0)
    return
  }
  if (scenario === 'concurrent limit reservations') {
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    let sent = 0
    exchange.createLimitOrder = async () => {
      sent++
      entered.resolve()
      await resume.promise
      return { orderId: 'L' }
    }
    const first = create(input)
    await entered.promise
    const duplicate = () => create({ ...input, orderLinkId: 'blk_A_again' })
    await assert.rejects(duplicate(), conflict)
    resume.resolve()
    await first
    await assert.rejects(duplicate(), conflict)
    await assert.rejects(post(leg), conflict)
    assert.equal(sent, 1)
    assert.equal(rules()[0].status, 'pending')
    orders.push({ id: 'L', type: 'SELL', price: 110, qty: 1, orderLinkId: input.orderLinkId })
    await loadSellOrders(exchange, symbol)
    assert.equal(rules().length, 0)
    return
  }
  if (scenario === 'sale during trigger validation') {
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const fetch = exchange.fetchSpotTickers
    exchange.fetchSpotTickers = async () => {
      entered.resolve()
      await resume.promise
      return fetch()
    }
    const pending = post(leg)
    await entered.promise
    exchange.fetchSpotTickers = fetch
    await create({ ...input, orderType: 'Market' })
    resume.resolve()
    await assert.rejects(pending, conflict)
    assert.equal(sales.length, 1)
    assert.equal(rules().filter(r => r.status === 'active').length, 0)
    return
  }
  if (scenario === 'open merged limit after unmerge') {
    const sourceOrderIds = [blockId, 'order-B']
    buys[2].price = 119
    await create({ ...input, orderLinkId: 'mrg_A_first', qty: 2, price: 120,
      snapshot: { ...snapshot, blockId: 'merge-f', blockQty: 2, sourceOrderIds } })
    const open = await loadSellOrders(exchange, symbol)
    const blocks = buildPriceLadderBlocks({ currentPrice: 110, trades: buys, mergedGroups: [] })
    const coverage = computeBlockOrderCoverage({ blocks, orders: open })
    assert.deepEqual(open[0].sourceOrderIds, sourceOrderIds)
    assert.equal(coverage['order-B'].freeQty, 0)
    assert.equal(coverage['order-C'].freeQty, 1)
    const stale = { ...snapshot, blockId: 'order-B', sourceOrderIds: ['order-B'], orders: sellOrderSignature(open) }
    await assert.rejects(create({ ...input, orderType: 'Market', orderLinkId: 'blk_B_again', snapshot: stale }), conflict)
    assert.equal(sales.length, 0)
    return
  }

  // Load the actual setup handlers in memory without mounting a DOM or starting sockets.
  plugin({
    name: 'test-panel-setup',
    setup(build) {
      build.onLoad({ filter: /pages\/index\.vue$/ }, ({ path }) => {
        const source = fs.readFileSync(path, 'utf8').split('<script setup lang="ts">')[1].split('</script>')[0]
        const code = source.replace(/^import .*\.vue'$/gm, '')
        return { loader: 'ts', contents: code + '\nexport {auth,market,ordersStore,baseMatchedBlocks,ladderStore,fetchServerTriggers,handlePlaceGridBuyOrders,handleBatchTakeProfit,handleBatchCancel,notifications,blockOrderCoverage,trackManualSale,submitLimit,orderUpdates}' }
      })
    },
  })
  setActivePinia(createPinia())
  mock.module('~/services/realtime', () => ({ useExchangeStream: () => ({
    publicStatus: ref('OPEN'), balanceUpdates: ref([]), orderUpdates: ref([]),
  }) }))
  mock.module('~/composables/useTradeAlerts', () => ({ useTradeAlerts: () => ({ notifyTradeEvent() {} }) }))
  mock.module('~/composables/usePairSwipe', () => ({ usePairSwipe: () => ({}) }))
  const page = await import('../../pages/index.vue')
  const setSession = name => page.auth.setToken('fixture.' + btoa(JSON.stringify({ scope: name })) + '.fixture')
  const accounts = []
  const deletions = []
  let triggered = null
  globalThis.useApiFetch = async (url, opt = {}) => {
    if (url.startsWith('/api/triggers')) {
      if (opt.method === 'DELETE') {
        deletions.push(url)
        return { success: true, removed: true }
      }
      return triggered ?? rules()
    }
    if (url.includes('create-order')) {
      accounts.push(page.auth.storageId)
      if (scenario === 'grid session change') {
        setSession('fixture_b')
        return { success: true, orderId: 'old-session' }
      }
      if (scenario === 'batch partial error' && accounts.length === 2) throw createError({ statusCode: 409, statusMessage: 'conflict' })
      const result = await create(opt.body)
      if (scenario === 'limit stream before ack') {
        page.ordersStore.upsertOrder({ ...orders[0], qty: 0.4, status: 'PartiallyFilled' })
        page.orderUpdates.value = []
      }
      return result
    }
    if (url.includes('orders?')) return loadSellOrders(exchange, symbol)
    if (url.includes('history?')) return [...buys]
    if (url.includes('volatility')) return null
    if (url.includes('balance')) return 0
    throw Error('Unexpected mock request')
  }
  page.market.setActivePair(pair)
  page.market.updateTicker({ price: 100 })
  page.market.availablePairRules = { [pair]: instrument }
  setSession('fixture_a')
  await sleep(5)
  const blocks = page.baseMatchedBlocks.value.slice(0, 2)
  assert.equal(blocks.length, 2)
  if (scenario === 'grid session change') {
    await page.handlePlaceGridBuyOrders([{ qty: 1, price: 91 }, { qty: 1, price: 90 }])
    assert.deepEqual(accounts, ['fixture_a'])
    assert.ok(!page.ordersStore.activeOrders.some(o => o.id === 'old-session'))
  } else if (scenario === 'limit stream before ack') {
    const merged = { ...snapshot, blockId: 'merge-ab', sourceOrderIds: [blockId, 'order-B'], blockQty: 2 }
    assert.equal(await page.submitLimit(pair, 'SELL', 1, 111, merged), true)
    const order = page.ordersStore.activeOrders[0]
    assert.equal(order.qty, 0.4)
    assert.equal(order.status, 'PartiallyFilled')
    assert.deepEqual([...order.sourceOrderIds], merged.sourceOrderIds)
  } else if (scenario.startsWith('batch ')) {
    await page.handleBatchTakeProfit({ blocks, mode: 'limit', profitPct: 5 })
    assert.equal(orders[0].price, 105.02)
    if (scenario === 'batch partial error') {
      assert.match(page.notifications.value[0].message, /1\/2.*conflict/)
      assert.equal(page.notifications.value[0].tone, 'error')
    } else {
      assert.equal(orders.length, 2)
      assert.equal(orders[1].price, 103.97)
    }
  } else if (scenario === 'overlapping groups') {
    page.ladderStore.mergeBlocks(pair, ['order-A', 'order-B'])
    await post(leg)
    await page.fetchServerTriggers()
    assert.equal(page.blockOrderCoverage.value[blockId].freeQty, 0)
    await assert.rejects(post({ ...leg, blockId: 'merge-f', sourceOrderIds: [blockId, 'order-B'], qty: 2, blockQty: 2 }), conflict)
  } else if (scenario === 'independent batch cancellation') {
    const { rule } = await post(leg)
    await post({ ...leg, blockId: 'order-B', sourceOrderIds: ['order-B'] })
    saveServerTrigger({ ...rule, status: 'pending', orderLinkId: 'blk_A_q' }, { exchangeId: scope })
    await page.fetchServerTriggers()
    await page.handleBatchCancel(blocks)
    assert.equal(deletions.length, 0)
    await page.handleBatchCancel(page.baseMatchedBlocks.value.filter(b => b.id !== blockId))
    assert.equal(deletions.length, 1)
  } else if (scenario.startsWith('notification ')) {
    const orderLinkId = 'blk_A_late'
    triggered = [{ ...leg, id: 'late', orderLinkId, manual: true, status: 'triggered', qty: 1 }]
    const stream = () => {
      page.orderUpdates.value = [{ symbol, orderLinkId, side: 'SELL', qty: 1, avgPrice: 103, isFilled: true }]
    }
    if (scenario === 'notification stream before poll') stream()
    await page.fetchServerTriggers()
    stream()
    assert.equal(page.notifications.value.length, 1)
    assert.equal(deletions.length, 1)
  } else if (scenario === 'late manual notification') {
    triggered = [{ ...leg, id: 'late', orderLinkId: 'blk_A_late', manual: true, status: 'triggered', partial: true, qty: 0.4 }]
    await page.fetchServerTriggers()
    await page.fetchServerTriggers()
    assert.equal(page.notifications.value.length, 1)
    assert.match(page.notifications.value[0].message, /Частично.*0.4/)
    await page.trackManualSale('blk_A_seen', async () => true)
    triggered = [{ ...triggered[0], id: 'seen', orderLinkId: 'blk_A_seen' }]
    await page.fetchServerTriggers()
    assert.equal(page.notifications.value.length, 1)
  } else throw Error('Unknown scenario')
}
await run()
process.exit(0)
