import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, spawnSync } from 'bun'
import { afterEach, test } from 'bun:test'
import { registerServerExchange } from '../server/exchanges/index.ts'
import { BybitServerExchange, bybitStorageId } from '../server/exchanges/bybit/adapter.ts'
import {
  clearFinishedServerTriggers, getServerTriggerById, getTriggersFilePath, listServerTriggers,
  removeServerTriggerById, removeServerTriggersByIds, saveServerTrigger, upsertServerTrigger,
} from '../server/utils/autoTriggerStore.ts'
import { executeMarket, recoverPendingOrders, runWithBlockSellLock } from '../server/utils/marketExecution.ts'
import { isAmendableSpotOrder, isExpectedRemainingQtyMatch } from '../server/utils/orderValidation.ts'
import { attachSellSources, rememberSellSources } from '../server/utils/sellSources.ts'
import { isTelegramNotifyConfigured, notifyTelegram } from '../server/utils/telegramNotify.ts'
import { getTriggerChecks, normalizeTriggerTarget, validateTriggerQty } from '../server/utils/instrumentRules.ts'

const pair = 'MOCK/USDT'
const symbol = 'MOCKUSDT'
const instrument = { pair, symbol, tickSize: '0.001', qtyStep: '0.01', minOrderAmt: 5, maxMarketOrderQty: 3, maxOrderQty: 100 }
const base = { id: 'sale', pair, blockId: 'order-A', sourceOrderIds: ['order-A'], mode: 'auto', entryPrice: 100, qty: 1, blockQty: 2, profitPct: 5 }
const filled = (qty = 1, status = 'filled') => ({
  status, orderId: 'first', filledQty: qty, filledValue: qty * 107, avgPrice: 107, updatedAt: Date.now(),
})
const scopes = []
const fixture = () => {
  const scope = 'zztest_' + crypto.randomUUID()
  scopes.push(scope)
  const calls = []
  const exchange = {
    id: scope, storageId: scope, displayName: 'Mock', isConfigured: () => true,
    fetchSpotInstrument: async () => instrument,
    createMarketOrder: async order => { calls.push(order); return { orderId: 'first' } },
    getOrderState: async () => filled(),
  }
  const save = (input = {}) => upsertServerTrigger({ ...base, ...input, exchangeId: scope })
  const read = (id = 'sale') => getServerTriggerById(id, scope)
  return { exchange, save, read, scope, calls }
}
afterEach(() => {
  for (const scope of scopes.splice(0)) {
    fs.rmSync(getTriggersFilePath(scope), { force: true })
    fs.rmSync(path.join('.data', 'executions-cache', scope), { recursive: true, force: true })
  }
})

test('legacy rules need explicit scope approval and do not cross networks or accounts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-scope-'))
  const scope = bybitStorageId('sample', false)
  const other = [bybitStorageId('sample', true), bybitStorageId('second', false)]
  const data = path.join(tmp, '.data')
  fs.mkdirSync(data)
  const legacy = path.join(data, 'auto-triggers.json')
  const target = path.join(data, 'auto-triggers-' + scope + '.json')
  const raw = JSON.stringify([{ ...base, symbol, status: 'active' }])
  const store = path.resolve('server/utils/autoTriggerStore.ts')
  const count = key => {
    const result = spawnSync([process.execPath, '--no-env-file', '-e',
      `import {listActiveServerTriggers} from ${JSON.stringify(store)}; console.log(listActiveServerTriggers('${key}').length)`],
    { cwd: tmp })
    assert.equal(result.exitCode, 0, result.stderr.toString())
    return Number(result.stdout.toString())
  }
  try {
    fs.writeFileSync(legacy, raw)
    assert.equal(count(scope), 0)
    fs.writeFileSync(target + '.migrate', '')
    for (const key of other) assert.equal(count(key), 0)
    assert.equal(count(scope), 1)
    assert.equal(count(scope), 1)
    assert.equal(fs.readFileSync(legacy + '.bak', 'utf8'), raw)
    assert.equal(fs.readFileSync(target, 'utf8'), raw)
    assert.equal(fs.existsSync(legacy), false)
    assert.equal(fs.existsSync(target + '.migrate'), false)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('failed rename aborts deletion and prevents submission before durable pending state', async () => {
  const { exchange, save, scope, calls, read } = fixture()
  const rule = save()
  const rename = fs.renameSync
  fs.renameSync = (from, to) => {
    if (to === getTriggersFilePath(scope)) throw new Error('Simulated write error')
    return rename(from, to)
  }
  try {
    assert.throws(() => removeServerTriggerById(rule.id, scope))
    await assert.rejects(executeMarket(exchange, rule, 110))
    assert.equal(read().status, 'active')
    assert.equal(calls.length, 0)
    assert.equal(JSON.parse(fs.readFileSync(getTriggersFilePath(scope)))[0].status, 'active')
  } finally {
    fs.renameSync = rename
  }
})

test('lost response leaves one durable pending order, restart reconciles without a second submission', async () => {
  const { exchange, save, scope, read } = fixture()
  const rule = save()
  let sent = 0
  exchange.createMarketOrder = async order => {
    const persisted = JSON.parse(fs.readFileSync(getTriggersFilePath(scope)))[0]
    assert.equal(persisted.orderLinkId, order.orderLinkId)
    assert.equal(persisted.status, 'pending')
    sent++
    throw new Error('timeout')
  }
  exchange.getOrderState = async () => { throw new Error('offline') }
  assert.equal((await executeMarket(exchange, rule, 110)).status, 'pending')
  assert.equal(removeServerTriggerById('sale', scope), false)
  clearFinishedServerTriggers(pair, scope)
  assert.equal(read().status, 'pending')
  await executeMarket(exchange, rule, 110)
  assert.equal(sent, 1)

  const module = path.resolve('server/utils/marketExecution.ts')
  const result = spawnSync([process.execPath, '--no-env-file', '-e', `
    import {recoverPendingOrders} from ${JSON.stringify(module)}
    await recoverPendingOrders({
      id: '${scope}', storageId: '${scope}',
      fetchSpotInstrument: async () => (${JSON.stringify(instrument)}),
      createMarketOrder: () => process.exit(2),
      getOrderState: async q => q.orderLinkId === '${read().orderLinkId}' ? ${JSON.stringify(filled())} : null,
    })`])
  assert.equal(result.exitCode, 0, result.stderr.toString())
  const settled = JSON.parse(fs.readFileSync(getTriggersFilePath(scope)))[0]
  assert.equal(settled.status, 'triggered')
  assert.equal(settled.triggeredPrice, 107)
})

for (const qty of [0, 0.4, 1]) {
  test(`market ACK alone never changes siblings, settlement uses actual quantity ${qty}`, async () => {
    const { exchange, save, read, calls } = fixture()
    save({ id: 'other', qty: 2 })
    const rule = save()
    exchange.getOrderState = async () => { throw new Error('disconnected') }
    await executeMarket(exchange, rule, 110)
    assert.equal(read().status, 'pending')
    assert.equal(read('other').qty, 2)
    exchange.getOrderState = async () => filled(qty, qty === 1 ? 'filled' : 'cancelled')
    await recoverPendingOrders(exchange)
    assert.equal(read().status, qty ? 'triggered' : 'failed')
    if (qty) {
      assert.equal(read().qty, qty)
      assert.equal(read().partial, qty < 1)
      assert.equal(read().triggeredPrice, 107)
    }
    assert.equal(read('other').qty, 2 - qty)
    assert.equal(calls.length, 1)
  })
}

test('duplicate client ID is looked up once without re-submission', async () => {
  const { exchange, save } = fixture()
  let attempts = 0
  exchange.createMarketOrder = async () => {
    attempts++
    throw Object.assign(new Error('110072: duplicate'), { statusCode: 400 })
  }
  assert.equal((await executeMarket(exchange, save(), 110)).status, 'triggered')
  assert.equal(attempts, 1)
})

test('atomic multi-delete refuses a missing or executing member', () => {
  const { save, scope } = fixture()
  save()
  save({ id: 'two' })
  assert.equal(removeServerTriggersByIds(['sale', 'missing'], scope), false)
  assert.equal(listServerTriggers(pair, scope).length, 2)
  assert.equal(removeServerTriggersByIds(['sale', 'two'], scope), true)
  assert.equal(listServerTriggers(pair, scope).length, 0)
})

test('runWithBlockSellLock blocks concurrent overlapping sells and releases lock on completion or error', async () => {
  const { scope } = fixture()
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const first = runWithBlockSellLock(scope, symbol, pair, { blockId: 'order-A', sourceOrderIds: ['order-A'] }, async () => {
    entered.resolve()
    await release.promise
    return 'ok'
  })
  await entered.promise
  await assert.rejects(
    runWithBlockSellLock(scope, symbol, pair, { blockId: 'merge-ab', sourceOrderIds: ['order-A', 'order-B'] }, async () => 'dup'),
    { statusCode: 409 }
  )
  release.resolve()
  assert.equal(await first, 'ok')
  assert.equal(await runWithBlockSellLock(scope, symbol, pair, { blockId: 'order-A', sourceOrderIds: ['order-A'] }, async () => 'after'), 'after')
})

test('price moves retain sub-percent precision, reject crossed targets, invalid notional and missing filters', async () => {
  const { exchange } = fixture()
  assert.equal(normalizeTriggerTarget(101.004, 'Sell', instrument, 101.001, true), 101.004)
  assert.equal(normalizeTriggerTarget(101.0041, 'Sell', instrument, 101.001, true), 101.005)
  assert.throws(() => normalizeTriggerTarget(101.004, 'Sell', instrument, 101.004, true))
  assert.throws(() => validateTriggerQty(symbol, 'Sell', 0.05, instrument, 99, 110))
  assert.throws(() => validateTriggerQty(symbol, 'Sell', 0.05, instrument, 110, 98))
  assert.throws(() => validateTriggerQty(symbol, 'Sell', 4, instrument, 110))
  exchange.fetchSpotInstrument = async () => { throw new Error('timeout') }
  await assert.rejects(getTriggerChecks(exchange, symbol), { statusCode: 503 })
})

test('spot order lookup checks symbol and client ID, then reads partial cancellation from history', async () => {
  const exchange = new BybitServerExchange({ apiKey: 'fixture', apiSecret: 'fixture', testnet: true })
  exchange.client.lookupOrder = async (_, history) => ({ retCode: 0, result: { list: [{
    orderId: 'remote', symbol, orderLinkId: history ? 'wanted' : 'wrong', orderStatus: 'PartiallyFilledCanceled',
    qty: '1', cumExecQty: '0.4', cumExecValue: '40', avgPrice: '', updatedTime: '50',
  }] } })
  const result = await exchange.getOrderState({ symbol, orderLinkId: 'wanted' })
  assert.equal(result.status, 'cancelled')
  assert.equal(result.filledQty, 0.4)
  assert.equal(result.avgPrice, 100)
})

test('stale REST response cannot trigger a new or previously existing rule after a WS tick', async () => {
  await withWatcher(async ({ exchange, tick, poll, save, calls, read }) => {
    save()
    let release
    exchange.fetchSpotTickers = () => new Promise(resolve => { release = resolve })
    poll()
    tick(99)
    save({ id: 'new' })
    release({ [symbol]: { price: 108 } })
    await sleep(10)
    assert.equal(calls.length, 0)
    assert.equal(read('new').status, 'active')
  })
})

for (const reversed of [false, true]) {
  test(`both sell legs observe 110 → 104 with delayed acknowledgement, reversed=${reversed}`, async () => {
    await withWatcher(async ({ exchange, tick, save, calls, read }) => {
      const trailing = { id: 'trail', mode: 'trailing', trailPct: 1, profitPct: 6 }
      save(reversed ? base : trailing)
      save(reversed ? trailing : base)
      let release
      exchange.createMarketOrder = async order => {
        calls.push(order)
        if (calls.length === 1) await new Promise(resolve => { release = resolve })
        return { orderId: 'first' }
      }
      tick(110)
      await sleep(5)
      assert.equal(read('trail').armed, true)
      tick(104)
      assert.equal(calls.length, 1)
      release()
      await sleep(15)
      assert.equal(calls.length, 2)
      assert.equal(read('trail').status, 'triggered')
    })
  })
}

async function withWatcher(run) {
  const f = fixture()
  const { exchange, scope } = f
  let handlers, close, poll
  const previous = [globalThis.defineNitroPlugin, globalThis.useRuntimeConfig, globalThis.setInterval]
  try {
    globalThis.defineNitroPlugin = fn => fn
    globalThis.useRuntimeConfig = () => ({ exchangeProvider: scope })
    globalThis.setInterval = (fn, time) => {
      if (time === 2000) poll = fn
      return { unref() {} }
    }
    exchange.openPublicTickerStream = h => {
      handlers = h
      return { isOpen: () => true, isSubscribed: () => true, setSymbols() {}, close() {} }
    }
    registerServerExchange(scope, () => exchange)
    const { default: watcher } = await import('../server/plugins/auto-trigger-watcher.ts')
    watcher({ hooks: { hook(_, fn) { close = fn } } })
    await run({ ...f, tick: price => handlers.onTick(symbol, price), poll: () => poll() })
  } finally {
    close?.()
    ;[globalThis.defineNitroPlugin, globalThis.useRuntimeConfig, globalThis.setInterval] = previous
  }
}

test('rapid WS ticks do not duplicate getTriggerChecks while a trigger drain is in flight', async () => {
  await withWatcher(async ({ exchange, save, tick, calls }) => {
    save()
    let instrumentFetches = 0
    const releaseInstrument = Promise.withResolvers()
    exchange.fetchSpotInstrument = async () => {
      instrumentFetches++
      await releaseInstrument.promise
      return instrument
    }
    tick(110)
    tick(111)
    tick(112)
    await sleep(10)
    assert.equal(instrumentFetches, 1)
    releaseInstrument.resolve()
    await sleep(15)
    assert.equal(calls.length, 1)
  })
})

test('sellSources persists into a single cached index.json and survives a corrupted legacy file', () => {
  const scope = 'zztest_' + crypto.randomUUID()
  const dir = path.join('.data', 'sell-sources', scope)
  try {
    rememberSellSources(scope, 'mrg_one', ['order-1', 'order-2'])
    assert.equal(fs.existsSync(path.join(dir, 'index.json')), true)
    assert.deepEqual(attachSellSources(scope, [{ orderLinkId: 'mrg_one' }])[0].sourceOrderIds, ['order-1', 'order-2'])
    // Duplicate link ID is still rejected
    assert.throws(() => rememberSellSources(scope, 'mrg_one', ['order-1', 'order-2']))
    // Corrupted legacy file does not crash history/orders loading
    const corruptHash = 'a'.repeat(64)
    fs.writeFileSync(path.join(dir, `${corruptHash}.json`), '{broken')
    assert.deepEqual(attachSellSources(scope, [{ orderLinkId: 'mrg_missing' }])[0].sourceOrderIds, undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('stored overlapping groups cannot both execute on one tick', async () => {
  await withWatcher(async ({ save, tick, calls }) => {
    save({ blockQty: 1 })
    save({ id: 'group', blockId: 'merge-ab', sourceOrderIds: ['order-A', 'order-B'], qty: 2 })
    tick(110)
    await sleep(10)
    assert.equal(calls.length, 0)
  })
})

test('buy trigger still executes after acquiring its own lock', async () => {
  const { save, exchange, calls } = fixture()
  const rule = save({ mode: 'trailing_buy', targetPrice: 98, blockId: 'buy_trailing', sourceOrderIds: [] })
  const result = await executeMarket(exchange, rule, 100)
  assert.equal(result.status, 'triggered')
  assert.equal(calls[0].side, 'Buy')
})

test('a queued take-profit loses eligibility below target and can execute on a new crossing', async () => {
  await withWatcher(async ({ exchange, save, tick, calls, read }) => {
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    save({ id: 'second', targetPrice: 112, qty: 0.1, blockQty: 0.2 })
    save({ qty: 0.1, blockQty: 0.2 })
    exchange.getOrderState = async () => {
      entered.resolve()
      await resume.promise
      return { ...filled(0.1), avgPrice: 113 }
    }
    tick(113)
    await entered.promise
    tick(40)
    resume.resolve()
    await sleep(10)
    assert.equal(calls.length, 1)
    assert.equal(read('second').status, 'active')
    tick(114)
    await sleep(10)
    assert.equal(calls.length, 2)
  })
})

test('an undersized trailing remainder is reported immediately on settlement', async () => {
  const { exchange, save, read } = fixture()
  save({ id: 'stop', mode: 'trailing', trailPct: 10, targetPrice: 105, blockQty: 1 })
  exchange.getOrderState = async () => ({ ...filled(0.95), avgPrice: 100 })
  const manual = { ...read('stop'), id: 'manual', mode: 'auto', manual: true, qty: 0.95 }
  await executeMarket(exchange, manual, 100)
  assert.equal(read('stop').status, 'failed')
  assert.match(read('stop').lastError, /минимума/)
})

test('stopping during a known rejection releases the pending reservation, including after restart', async () => {
  const { exchange, save, read, scope } = fixture()
  let closed = false
  let attempts = 0
  exchange.createMarketOrder = async () => {
    attempts++
    closed = true
    throw Object.assign(new Error('10006: rate limit'), { statusCode: 400 })
  }
  await executeMarket(exchange, save(), 110, () => closed)
  assert.equal(read().status, 'failed')
  const other = save({ id: 'restart' })
  saveServerTrigger({ ...other, status: 'pending', retryRejected: true, orderLinkId: 'blk_A_retry' }, { exchangeId: scope })
  await recoverPendingOrders(exchange)
  assert.equal(read('restart').status, 'failed')
  assert.equal(attempts, 1)
})

test('an explicit retry reuses the link ID and clears the rejection marker before sending', async () => {
  const { exchange, save, read, calls } = fixture()
  exchange.fetchSpotTickers = async () => ({ [symbol]: { price: 110 } })
  exchange.createMarketOrder = async order => {
    calls.push(order)
    if (calls.length === 1) throw Object.assign(new Error('10006: rate limit'), { statusCode: 400 })
    assert.ok(!read().retryRejected)
    return { orderId: 'first' }
  }
  const result = await executeMarket(exchange, save(), 110)
  assert.equal(result.status, 'triggered')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].orderLinkId, calls[1].orderLinkId)
})

test('a rate-limit phrase inside a network error does not authorize resubmission', async () => {
  const { exchange, save, read, calls } = fixture()
  exchange.createMarketOrder = async order => {
    calls.push(order)
    throw new Error('HTTP 503: unknown upstream status, rate limit suspected')
  }
  exchange.getOrderState = async () => { throw new Error('unavailable') }
  await executeMarket(exchange, save(), 110)
  assert.equal(calls.length, 1)
  assert.equal(read().status, 'pending')
  assert.ok(!read().retryRejected)
})

test('a trailing remainder at or above the minimum stop notional remains active', async () => {
  for (const targetPrice of [125, 126]) {
    const { exchange, save, read } = fixture()
    save({ id: 'stop', mode: 'trailing', trailPct: 20, targetPrice, blockQty: 1 })
    exchange.getOrderState = async () => ({ ...filled(0.95), avgPrice: 105 })
    const manual = { ...read('stop'), id: 'manual', mode: 'auto', manual: true, qty: 0.95 }
    await executeMarket(exchange, manual, 105)
    assert.equal(read('stop').status, 'active')
    assert.equal(read('stop').qty, 0.05)
  }
})

test('unacked pending order absent on exchange fails after 2 min while fresh, acked, open, and offline stay pending', async () => {
  const { exchange, save, read, scope } = fixture()
  const now = Date.now()

  const staleUnacked = save({ id: 'stale-unacked' })
  saveServerTrigger({ ...staleUnacked, status: 'pending', orderLinkId: 'link-1', submittedAt: now - 130_000 }, { exchangeId: scope })

  const freshUnacked = save({ id: 'fresh-unacked' })
  saveServerTrigger({ ...freshUnacked, status: 'pending', orderLinkId: 'link-2', submittedAt: now - 10_000 }, { exchangeId: scope })

  const staleAcked = save({ id: 'stale-acked' })
  saveServerTrigger({ ...staleAcked, status: 'pending', orderId: 'ex-123', orderLinkId: 'link-3', submittedAt: now - 130_000 }, { exchangeId: scope })

  const staleOpen = save({ id: 'stale-open' })
  saveServerTrigger({ ...staleOpen, status: 'pending', orderLinkId: 'link-4', submittedAt: now - 130_000 }, { exchangeId: scope })

  const staleOffline = save({ id: 'stale-offline' })
  saveServerTrigger({ ...staleOffline, status: 'pending', orderLinkId: 'link-5', submittedAt: now - 130_000 }, { exchangeId: scope })

  exchange.getOrderState = async query => {
    if (query.orderLinkId === 'link-4') return { status: 'open', orderId: 'open-4', orderedQty: 1, filledQty: 0, filledValue: 0, avgPrice: 0, updatedAt: now }
    if (query.orderLinkId === 'link-5') throw new Error('network down')
    return null
  }

  await recoverPendingOrders(exchange)

  assert.equal(read('stale-unacked').status, 'failed')
  assert.match(read('stale-unacked').lastError, /не найдена на бирже/i)
  assert.equal(read('fresh-unacked').status, 'pending')
  assert.equal(read('stale-acked').status, 'pending')
  assert.equal(read('stale-open').status, 'pending')
  assert.equal(read('stale-open').orderId, 'open-4')
  assert.equal(read('stale-offline').status, 'pending')
})

test('cancel-order remaining qty check tolerates IEEE-754 rounding on large GRAM orders and rejects real mismatch', () => {
  assert.equal(isExpectedRemainingQtyMatch(150000.3, 50000.1, 100000.2), true)
  assert.equal(isExpectedRemainingQtyMatch(150000.3, 50000.1, 100000.1), false)
  assert.equal(isExpectedRemainingQtyMatch(1, 0.25, 0.75), true)
  assert.equal(isExpectedRemainingQtyMatch(1, 0.25, Number.NaN), false)
})

test('edit-order guard allows plain limit orders and blocks conditional, takeProfit, missing, or wrong-side orders', () => {
  assert.equal(isAmendableSpotOrder({ type: 'SELL' }, 'Sell'), true)
  assert.equal(isAmendableSpotOrder({ type: 'BUY' }, 'Buy'), true)
  assert.equal(isAmendableSpotOrder({ type: 'SELL', conditional: true }, 'Sell'), false)
  assert.equal(isAmendableSpotOrder({ type: 'BUY', takeProfit: 105 }, 'Buy'), false)
  assert.equal(isAmendableSpotOrder({ type: 'BUY' }, 'Sell'), false)
  assert.equal(isAmendableSpotOrder(undefined, 'Sell'), false)
})

test('notifyTelegram is a no-op when unconfigured, sends alerts when configured, and absorbs failures', async () => {
  const prevEnv = [process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID, process.env.GUARD_TELEGRAM_TOKEN, process.env.GUARD_TELEGRAM_CHAT]
  const prevFetch = globalThis.fetch
  const sent = []
  try {
    delete process.env.TELEGRAM_BOT_TOKEN
    delete process.env.TELEGRAM_CHAT_ID
    delete process.env.GUARD_TELEGRAM_TOKEN
    delete process.env.GUARD_TELEGRAM_CHAT
    assert.equal(isTelegramNotifyConfigured(), false)
    globalThis.fetch = async (...args) => { sent.push(args); return new Response('ok') }
    await notifyTelegram('ignored')
    assert.equal(sent.length, 0)

    process.env.TELEGRAM_BOT_TOKEN = 'test-token'
    process.env.TELEGRAM_CHAT_ID = '99999'
    assert.equal(isTelegramNotifyConfigured(), true)
    await notifyTelegram('SOL/USDT filled')
    assert.equal(sent.length, 1)
    assert.equal(sent[0][0], 'https://api.telegram.org/bottest-token/sendMessage')
    assert.deepEqual(JSON.parse(sent[0][1].body), { chat_id: '99999', text: 'SOL/USDT filled' })

    globalThis.fetch = async () => new Response('err', { status: 500 })
    await assert.doesNotReject(() => notifyTelegram('resilient'))
  } finally {
    globalThis.fetch = prevFetch
    for (const [key, val] of [['TELEGRAM_BOT_TOKEN', prevEnv[0]], ['TELEGRAM_CHAT_ID', prevEnv[1]], ['GUARD_TELEGRAM_TOKEN', prevEnv[2]], ['GUARD_TELEGRAM_CHAT', prevEnv[3]]]) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  }
})

test('trailing_buy with autoCover places 60% limit sell + 40% ATR trailing sell using netFilledQty and survives limit failure', async () => {
  const { exchange, scope } = fixture()
  const limitCalls = []
  exchange.createLimitOrder = async order => {
    limitCalls.push(order)
    return { orderId: 'lim-1' }
  }
  exchange.getOrderState = async () => ({
    status: 'filled',
    orderId: 'buy-777',
    orderedQty: 100,
    filledQty: 2.0,
    netFilledQty: 1.99, // e.g. after 0.5% base-coin fee
    filledValue: 100,
    avgPrice: 50,
    updatedAt: Date.now(),
  })

  const buyRule = upsertServerTrigger({
    id: 'buy-autocover-1',
    exchangeId: scope,
    pair,
    blockId: 'buy_trailing',
    sourceOrderIds: [],
    mode: 'trailing_buy',
    entryPrice: 50,
    targetPrice: 50,
    qty: 0,
    quoteAmount: 100,
    profitPct: 0,
    trailPct: 1.5,
    trailStrategy: 'atr',
    atrPreset: 'balanced',
    autoCover: { limitPct: 5.5, limitSharePct: 60, trlPct: 10.5, atrPreset: 'balanced' },
  })

  const settled = await executeMarket(exchange, buyRule, 50)
  assert.equal(settled.status, 'triggered')
  assert.equal(limitCalls.length, 1)
  assert.equal(limitCalls[0].side, 'Sell')
  assert.equal(limitCalls[0].qty, '1.19') // floor(1.99 * 0.6, 0.01)
  assert.equal(limitCalls[0].price, '52.75') // 50 * 1.055
  assert.ok(limitCalls[0].orderLinkId?.startsWith('blk_buy777_'))

  const allAfter = listServerTriggers(pair, scope)
  const trlCover = allAfter.find(r => r.status === 'active' && r.mode === 'trailing' && r.blockId === 'order-buy-777')
  assert.ok(trlCover, 'expected 40% ATR trailing sell rule to be created')
  assert.equal(trlCover.qty, 0.8) // 1.99 - 1.19 = 0.80
  assert.equal(trlCover.blockQty, 1.99)
  assert.equal(trlCover.targetPrice, 55.25) // 50 * 1.105
  assert.equal(trlCover.trailStrategy, 'atr')
  assert.equal(trlCover.atrPreset, 'balanced')
  assert.deepEqual(trlCover.sourceOrderIds, ['order-buy-777'])

  // Limit order failure must not undo buy fill or prevent TRL leg creation
  exchange.createLimitOrder = async () => { throw new Error('simulated limit fail') }
  exchange.getOrderState = async () => ({
    status: 'filled',
    orderId: 'buy-888',
    orderedQty: 100,
    filledQty: 2.0,
    netFilledQty: 1.98,
    filledValue: 100,
    avgPrice: 50,
    updatedAt: Date.now(),
  })
  const buyRule2 = upsertServerTrigger({
    id: 'buy-autocover-2',
    exchangeId: scope,
    pair,
    blockId: 'buy_trailing',
    sourceOrderIds: [],
    mode: 'trailing_buy',
    entryPrice: 50,
    targetPrice: 50,
    qty: 0,
    quoteAmount: 100,
    profitPct: 0,
    trailPct: 1.5,
    autoCover: { limitPct: 5.5, limitSharePct: 60, trlPct: 10.5, atrPreset: 'balanced' },
  })
  const settled2 = await executeMarket(exchange, buyRule2, 50)
  assert.equal(settled2.status, 'triggered')
  const trlCover2 = listServerTriggers(pair, scope).find(r => r.status === 'active' && r.blockId === 'order-buy-888')
  assert.ok(trlCover2, 'TRL leg should still be created even if Limit leg fails')
})

test('BybitServerExchange.getOrderState deducts base-coin buy fee into netFilledQty', async () => {
  const adapter = new BybitServerExchange({ apiKey: 'k', apiSecret: 's', testnet: true })
  adapter.client.lookupOrder = async () => ({
    retCode: 0,
    retMsg: 'OK',
    result: {
      list: [{
        orderId: '999',
        orderLinkId: 'tb_1',
        symbol: 'BTCUSDT',
        side: 'Buy',
        price: '0',
        qty: '100',
        orderStatus: 'Filled',
        cumExecQty: '0.002000',
        cumExecValue: '90',
        avgPrice: '45000',
        cumFeeDetail: { BTC: '0.000002' },
        updatedTime: '1700000000000',
      }],
    },
  })
  const state = await adapter.getOrderState({ symbol: 'BTCUSDT', orderId: '999' })
  assert.ok(state)
  assert.equal(state.filledQty, 0.002)
  assert.ok(Math.abs(state.netFilledQty - 0.001998) < 1e-12)

  // Non-base fee token in cumFeeDetail (e.g. MNT) must NOT fall back to subtracting cumExecFee from base qty
  adapter.client.lookupOrder = async () => ({
    retCode: 0,
    retMsg: 'OK',
    result: {
      list: [{
        orderId: '1000',
        orderLinkId: 'tb_2',
        symbol: 'SOLUSDT',
        side: 'Buy',
        price: '0',
        qty: '100',
        orderStatus: 'Filled',
        cumExecQty: '2.0',
        cumExecValue: '100',
        cumExecFee: '0.15',
        cumFeeDetail: { MNT: '0.15' },
        avgPrice: '50',
        updatedTime: '1700000000000',
      }],
    },
  })
  const mntState = await adapter.getOrderState({ symbol: 'SOLUSDT', orderId: '1000' })
  assert.ok(mntState)
  assert.equal(mntState.netFilledQty, 2.0)
})

test('HTTP 4xx exchange rejection fails fast without 120s pending deadlock while 5xx stays uncertain', async () => {
  const { exchange, save, read } = fixture()
  const rule403 = save({ id: 'err-403' })
  exchange.createMarketOrder = async () => {
    throw Object.assign(new Error('Bybit HTTP 403 Forbidden'), { statusCode: 403 })
  }
  const res403 = await executeMarket(exchange, rule403, 110)
  assert.equal(res403.status, 'failed')
  assert.equal(read('err-403').status, 'failed')

  const rule503 = save({ id: 'err-503' })
  exchange.createMarketOrder = async () => {
    throw Object.assign(new Error('Bybit HTTP 503 Service Unavailable'), { statusCode: 503 })
  }
  exchange.getOrderState = async () => null
  const res503 = await executeMarket(exchange, rule503, 110)
  assert.equal(res503.status, 'pending')
})

test('sellSources negative-cache misses never evict persisted merged-sell attributions from index.json', () => {
  const scope = 'zztest_' + crypto.randomUUID()
  scopes.push(scope)
  const dir = path.join('.data', 'sell-sources', scope)
  try {
    rememberSellSources(scope, 'mrg_real_1', ['order-1', 'order-2'])
    const misses = Array.from({ length: 520 }, (_, i) => ({ orderLinkId: `mrg_miss_${i}` }))
    attachSellSources(scope, misses)
    rememberSellSources(scope, 'mrg_real_2', ['order-3', 'order-4'])
    const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))
    assert.deepEqual(persisted.mrg_real_1, ['order-1', 'order-2'])
    assert.deepEqual(persisted.mrg_real_2, ['order-3', 'order-4'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('PATCH /api/triggers edits trailing_buy quoteAmount/qty safely while rejecting sell or ambiguous size patches', async () => {
  const { exchange, save, read, scope } = fixture()
  exchange.fetchSpotTickers = async () => ({ [symbol]: { price: 96 } })
  const buyRule = save({
    id: 'buy-size-1',
    mode: 'trailing_buy',
    blockId: 'buy_trailing',
    sourceOrderIds: [],
    entryPrice: 98,
    targetPrice: 98,
    qty: 0,
    quoteAmount: 30,
    profitPct: 0,
    trailPct: 2,
    autoCover: { limitSharePct: 60, limitPct: 2, trlPct: 4 },
  })
  saveServerTrigger({ ...buyRule, armed: true, lowWater: 95, trailStopPrice: 96.9 }, { exchangeId: scope })
  save({ id: 'sell-trl-1', mode: 'trailing', targetPrice: 110, qty: 0.4, blockQty: 1, trailPct: 2 })
  save({ id: 'sell-auto-1', mode: 'auto', targetPrice: 108, qty: 0.3, blockQty: 1, trailPct: 0 })

  const prev = [
    globalThis.defineEventHandler,
    globalThis.readBody,
    globalThis.getHeader,
    globalThis.createError,
    globalThis.useRuntimeConfig,
  ]
  try {
    let currentBody = {}
    globalThis.defineEventHandler = fn => fn
    globalThis.readBody = async () => currentBody
    globalThis.createError = e => Object.assign(new Error(e.statusMessage || 'error'), e)
    globalThis.useRuntimeConfig = () => ({ exchangeProvider: scope, jwtSecret: 'unit-test-secret-key-for-patch-123' })
    registerServerExchange(scope, () => exchange)
    const { signToken } = await import('../server/utils/jwt.ts')
    const bearer = `Bearer ${signToken({ user: 'admin', scope })}`
    globalThis.getHeader = () => bearer
    const { default: patchHandler } = await import('../server/api/triggers/index.patch.ts')

    // 1. Edit quoteAmount on armed trailing_buy preserves armed/lowWater/autoCover
    currentBody = { id: 'buy-size-1', trailPct: 2, trailStrategy: 'fixed', quoteAmount: 55.5 }
    const res1 = await patchHandler({})
    assert.equal(res1.rule.quoteAmount, 55.5)
    assert.equal(res1.rule.qty, 0)
    assert.equal(res1.rule.armed, true)
    assert.equal(res1.rule.lowWater, 95)
    assert.deepEqual(res1.rule.autoCover, { limitSharePct: 60, limitPct: 2, trlPct: 4 })
    assert.equal(read('buy-size-1').quoteAmount, 55.5)

    // 2. Switch trailing_buy from quoteAmount to base coin qty
    currentBody = { id: 'buy-size-1', trailPct: 2, trailStrategy: 'fixed', qty: 0.5 }
    const res2 = await patchHandler({})
    assert.equal(res2.rule.qty, 0.5)
    assert.equal(res2.rule.quoteAmount, undefined)
    assert.equal(read('buy-size-1').qty, 0.5)

    // 3. Reject both quoteAmount and qty together
    currentBody = { id: 'buy-size-1', trailPct: 2, trailStrategy: 'fixed', quoteAmount: 50, qty: 0.5 }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)

    // 4. Reject quoteAmount on sell trailing trigger, allow qty-only rebalance on sell trailing & auto
    currentBody = { id: 'sell-trl-1', trailPct: 2, trailStrategy: 'fixed', quoteAmount: 50 }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)

    currentBody = { id: 'sell-trl-1', qty: 0.65 }
    const resSellTrl = await patchHandler({})
    assert.equal(resSellTrl.rule.qty, 0.65)
    assert.equal(resSellTrl.rule.trailPct, 2)

    currentBody = { id: 'sell-auto-1', qty: 0.35 }
    const resSellAuto = await patchHandler({})
    assert.equal(resSellAuto.rule.qty, 0.35)

    // 5. Reject sell trigger qty patch that would exceed blockQty (0.65 + 0.5 > 1.0)
    currentBody = { id: 'sell-auto-1', qty: 0.5 }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 409)

    // 5b. Armed trailing sell validates qty against livePrice & trailStopPrice (not stale lower targetPrice)
    const armedSell = save({ id: 'sell-armed-1', mode: 'trailing', blockId: 'b-armed', targetPrice: 20, qty: 0.2, blockQty: 1, trailPct: 2 })
    saveServerTrigger({ ...armedSell, armed: true, highWater: 100, trailStopPrice: 98 }, { exchangeId: scope })
    currentBody = { id: 'sell-armed-1', qty: 0.08 } // 0.08 * 96 = $7.68 >= $5, while stale 0.08 * 20 = $1.60 < $5
    const resArmedSell = await patchHandler({})
    assert.equal(resArmedSell.rule.qty, 0.08)
    assert.equal(resArmedSell.rule.armed, true)
    assert.equal(resArmedSell.rule.highWater, 100)

    // 6. Reject quoteAmount below exchange minimum ($5)
    currentBody = { id: 'buy-size-1', trailPct: 2, trailStrategy: 'fixed', quoteAmount: 2 }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)

    // 7. Instant arm (armNow: true) arms an unarmed Sell TRL at livePrice (96), blocks double-arm, non-trailing, conflicts, and dust
    const armRes = await (async () => {
      currentBody = { id: 'sell-trl-1', armNow: true }
      return patchHandler({})
    })()
    assert.equal(armRes.rule.armed, true)
    assert.equal(armRes.rule.targetPrice, 96)
    assert.equal(armRes.rule.highWater, 96)
    assert.ok(Math.abs(armRes.rule.trailStopPrice - 96 * 0.98) < 1e-9)
    assert.equal(read('sell-trl-1').armed, true)

    // Double-arm returns 409
    currentBody = { id: 'sell-trl-1', armNow: true }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 409)

    // 7b. Instant arm (armNow: true) also arms an unarmed Buy TRL at livePrice (96), preserves autoCover, blocks double-arm & dust
    save({
      id: 'buy-arm-1',
      mode: 'trailing_buy',
      side: 'buy',
      blockId: 'buy_trailing',
      entryPrice: 90,
      targetPrice: 90,
      qty: 0,
      quoteAmount: 50,
      trailPct: 2,
      autoCover: { limitSharePct: 60, limitPct: 3, trlPct: 6 },
    })
    currentBody = { id: 'buy-arm-1', armNow: true }
    const armBuyRes = await patchHandler({})
    assert.equal(armBuyRes.rule.armed, true)
    assert.equal(armBuyRes.rule.entryPrice, 96)
    assert.equal(armBuyRes.rule.targetPrice, 96)
    assert.equal(armBuyRes.rule.lowWater, 96)
    assert.ok(Math.abs(armBuyRes.rule.trailStopPrice - 96 * 1.02) < 1e-9)
    assert.deepEqual(armBuyRes.rule.autoCover, { limitSharePct: 60, limitPct: 3, trlPct: 6 })
    assert.equal(read('buy-arm-1').armed, true)

    // Double-arm on armed trailing_buy returns 409 (both newly armed & pre-armed buy-size-1)
    currentBody = { id: 'buy-arm-1', armNow: true }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 409)
    currentBody = { id: 'buy-size-1', armNow: true }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 409)

    // armNow rejects dust quote & dust base-qty trailing_buy below $5 exchange minimum
    save({
      id: 'buy-arm-dust',
      mode: 'trailing_buy',
      side: 'buy',
      blockId: 'buy_trailing',
      entryPrice: 90,
      targetPrice: 90,
      qty: 0,
      quoteAmount: 2,
      trailPct: 2,
    })
    currentBody = { id: 'buy-arm-dust', armNow: true }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)
    assert.equal(read('buy-arm-dust').armed, false)

    save({
      id: 'buy-arm-qty-dust',
      mode: 'trailing_buy',
      side: 'buy',
      blockId: 'buy_trailing',
      entryPrice: 200,
      targetPrice: 200,
      qty: 0.04,
      trailPct: 2,
    })
    currentBody = { id: 'buy-arm-qty-dust', armNow: true } // 0.04 * 96 = $3.84 < $5
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)
    assert.equal(read('buy-arm-qty-dust').armed, false)

    // armNow on ATR trailing_buy hydrates live volatility + Anti-Knife flag through PATCH
    const baseTs = Date.now() - 25 * 15 * 60_000
    exchange.fetchSpotKlines = async () => Array.from({ length: 18 }, (_, i) => {
      const isKnifeBar = i >= 16
      const open = isKnifeBar ? (i === 16 ? 100 : 98) : 100
      const close = isKnifeBar ? (i === 16 ? 98 : 96) : 100
      return {
        timestamp: baseTs + i * 15 * 60_000,
        open,
        high: open + 0.5,
        low: close - 0.5,
        close,
      }
    })
    save({
      id: 'buy-arm-atr',
      mode: 'trailing_buy',
      side: 'buy',
      blockId: 'buy_trailing',
      entryPrice: 90,
      targetPrice: 90,
      qty: 0,
      quoteAmount: 50,
      trailPct: 1.5,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
    })
    currentBody = { id: 'buy-arm-atr', armNow: true }
    const armBuyAtrRes = await patchHandler({})
    assert.equal(armBuyAtrRes.rule.armed, true)
    assert.equal(armBuyAtrRes.rule.lowWater, 96)
    assert.equal(armBuyAtrRes.rule.antiKnifeActive, true)
    assert.ok((armBuyAtrRes.rule.atrPct ?? 0) > 0)
    assert.ok(armBuyAtrRes.rule.trailStopPrice > 96)

    // armNow on auto / conflicting payload returns 400
    currentBody = { id: 'sell-auto-1', armNow: true }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)
    const armConflictRule = save({ id: 'sell-arm-conflict', mode: 'trailing', blockId: 'b-arm2', targetPrice: 120, qty: 0.2, blockQty: 1, trailPct: 2 })
    assert.equal(armConflictRule.armed, false)
    currentBody = { id: 'sell-arm-conflict', armNow: true, trailPct: 3 }
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)

    // armNow rejects dust trigger whose notional at livePrice/stop is below $5 exchange minimum
    save({ id: 'sell-arm-dust', mode: 'trailing', blockId: 'b-arm3', targetPrice: 200, qty: 0.04, blockQty: 1, trailPct: 2 })
    currentBody = { id: 'sell-arm-dust', armNow: true } // 0.04 * 96 = $3.84 < $5
    await assert.rejects(() => patchHandler({}), err => err.statusCode === 400)
    assert.equal(read('sell-arm-dust').armed, false)
  } finally {
    ;[
      globalThis.defineEventHandler,
      globalThis.readBody,
      globalThis.getHeader,
      globalThis.createError,
      globalThis.useRuntimeConfig,
    ] = prev
  }
})
