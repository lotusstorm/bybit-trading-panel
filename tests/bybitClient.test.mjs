import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { describe, test } from 'bun:test'

import {
  BybitRestClient,
  serializeBybitQuery,
  signBybitV5Payload,
  stripUndefined,
} from '../server/exchanges/bybit/client.ts'
import { getStatusMessage } from '../utils/httpErrors.ts'
import { normalizeSpotLimitOrder } from '../server/utils/instrumentRules.ts'
import { getStepDecimals } from '../utils/numberFormat.ts'
import { computeAvailableCoinBalance } from '../utils/walletBalance.ts'

describe('native Bybit V5 REST client helpers', () => {
  test('serializes query params omitting undefined/null and URL-encoding cursors without double-encoding', () => {
    const query = serializeBybitQuery({
      category: 'spot',
      symbol: 'SOLUSDT',
      limit: 50,
      cursor: 'abc:123/456',
      empty: undefined,
      nil: null,
    })
    assert.equal(query, 'category=spot&symbol=SOLUSDT&limit=50&cursor=abc%3A123%2F456')

    const preEncodedQuery = serializeBybitQuery({
      category: 'spot',
      symbol: 'SOLUSDT',
      limit: 100,
      cursor: '132766%3A2%2C132766%3A2',
    })
    assert.equal(preEncodedQuery, 'category=spot&symbol=SOLUSDT&limit=100&cursor=132766%3A2%2C132766%3A2')
  })

  test('strips undefined fields from POST bodies without dropping falsy values', () => {
    const cleaned = stripUndefined({
      symbol: 'SOLUSDT',
      openOnly: 0,
      orderLinkId: undefined,
      price: '120.5',
    })
    assert.deepEqual(cleaned, {
      symbol: 'SOLUSDT',
      openOnly: 0,
      price: '120.5',
    })
  })

  test('signs Bybit V5 payload with exact HMAC-SHA256(timestamp + apiKey + recvWindow + payload)', () => {
    const payload = 'category=spot&symbol=SOLUSDT'
    const actual = signBybitV5Payload({
      timestamp: '1700000000000',
      apiKey: 'test-key',
      apiSecret: 'test-secret',
      recvWindow: '5000',
      payload,
    })
    const expected = crypto
      .createHmac('sha256', 'test-secret')
      .update('1700000000000test-key5000category=spot&symbol=SOLUSDT')
      .digest('hex')

    assert.equal(actual, expected)
  })

  test('deduplicates concurrent 10002 time sync retries and surfaces non-2xx retMsg details', async () => {
    const origFetch = globalThis.fetch
    let timeCalls = 0
    let balanceAttempts = 0

    globalThis.fetch = (async (url) => {
      const target = String(url)
      if (target.includes('/v5/market/time')) {
        timeCalls += 1
        await new Promise(resolve => setTimeout(resolve, 15))
        return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: { timeSecond: String(Math.floor(Date.now() / 1000)) } }), { status: 200 })
      }
      if (target.includes('/v5/account/wallet-balance')) {
        balanceAttempts += 1
        if (balanceAttempts <= 2) {
          return new Response(JSON.stringify({ retCode: 10002, retMsg: 'invalid request, please check your server timestamp' }), { status: 200 })
        }
        return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: { list: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({ retCode: 10006, retMsg: 'Too many visits' }), { status: 429, statusText: 'Too Many Requests' })
    })

    try {
      const client = new BybitRestClient({ key: 'k', secret: 's' })
      const [r1, r2] = await Promise.all([
        client.getWalletBalance({ accountType: 'UNIFIED' }),
        client.getWalletBalance({ accountType: 'UNIFIED' }),
      ])
      assert.equal(r1.retCode, 0)
      assert.equal(r2.retCode, 0)
      assert.equal(timeCalls, 1)

      await assert.rejects(
        () => client.getTickers({ category: 'spot' }),
        /Bybit HTTP 429 Too Many Requests \(10006: Too many visits\)/
      )
    } finally {
      globalThis.fetch = origFetch
    }
  })

  test('handles scientific notation step sizes for meme-coin spot order normalization and prefers H3 statusMessage', () => {
    assert.equal(getStepDecimals('1e-7', 0), 7)
    assert.equal(getStepDecimals('2.5e-6', 0), 7)
    assert.equal(getStepDecimals('0.0010', 0), 3)
    assert.equal(getStepDecimals('1', 0), 0)

    const normalized = normalizeSpotLimitOrder(
      {
        symbol: 'PEPEUSDT',
        side: 'Buy',
        qty: 1_500_050,
        price: 0.000012349,
      },
      {
        symbol: 'PEPEUSDT',
        baseCoin: 'PEPE',
        quoteCoin: 'USDT',
        status: 'Trading',
        qtyStep: '100',
        tickSize: '1e-7',
        minOrderQty: 1000,
        maxOrderQty: 1e12,
        minOrderAmt: 1,
        maxOrderAmt: 1e7,
      }
    )

    assert.equal(normalized.price, '0.0000123')
    assert.equal(normalized.qty, '1500000')

    const h3Err = Object.assign(new Error('Internal generic error'), {
      statusCode: 400,
      statusMessage: 'Exact Bybit rejection reason',
    })
    assert.equal(getStatusMessage(h3Err, 'fallback'), 'Exact Bybit rejection reason')
  })

  test('computes free available spot balance excluding locked open orders and IM/bonus', () => {
    // UNIFIED account with open spot orders locked
    assert.equal(
      computeAvailableCoinBalance({
        walletBalance: '2857.01',
        locked: '1950.51',
        free: '',
        totalOrderIM: '0',
        totalPositionIM: '0',
        bonus: '0',
      }),
      906.5
    )

    // UNIFIED account with margin IM + bonus clamps cleanly at 0
    assert.equal(
      computeAvailableCoinBalance({
        walletBalance: '100',
        locked: '80',
        totalOrderIM: '25',
        bonus: '10',
      }),
      0
    )

    // UNIFIED account with deprecated free="0" must still compute walletBalance - locked
    assert.equal(
      computeAvailableCoinBalance(
        {
          walletBalance: '2857.01',
          locked: '2530.15',
          free: '0',
        },
        'UNIFIED'
      ),
      326.86
    )

    // Classic SPOT account provides explicit free field (including 0 when fully locked)
    assert.equal(
      computeAvailableCoinBalance(
        {
          walletBalance: '500',
          free: '320.25',
        },
        'SPOT'
      ),
      320.25
    )
    assert.equal(
      computeAvailableCoinBalance(
        {
          walletBalance: '500',
          free: '0',
        },
        'SPOT'
      ),
      0
    )
  })

  test('maps renamed Bybit TON tickers to GRAM without touching unrelated symbols', async () => {
    const {
      DEFAULT_PINNED_PAIRS,
      normalizeLegacyCoin,
      normalizeLegacyPair,
      normalizeLegacySymbol,
    } = await import('../utils/constants.ts')

    assert.equal(DEFAULT_PINNED_PAIRS.includes('GRAM/USDT'), true)
    assert.equal(DEFAULT_PINNED_PAIRS.includes('TON/USDT'), false)
    assert.equal(normalizeLegacyCoin('ton'), 'GRAM')
    assert.equal(normalizeLegacyCoin('SOL'), 'SOL')
    assert.equal(normalizeLegacyPair('TON/USDT'), 'GRAM/USDT')
    assert.equal(normalizeLegacyPair('ton/usdc'), 'GRAM/USDC')
    assert.equal(normalizeLegacySymbol('TONUSDT'), 'GRAMUSDT')
    assert.equal(normalizeLegacySymbol('TON/USDT'), 'GRAMUSDT')
    assert.equal(normalizeLegacySymbol('TONICUSDT'), 'TONICUSDT')
    assert.equal(normalizeLegacySymbol('SOLUSDT'), 'SOLUSDT')
  })

  test('normalizeSpotPrice rounds Sell prices up and Buy prices down for price-only order amends', async () => {
    const { normalizeSpotPrice } = await import('../server/utils/instrumentRules.ts')
    const rules = {
      qtyStep: '0.01',
      tickSize: '0.01',
      minOrderQty: 0.01,
      maxOrderQty: 10000,
      minOrderAmt: 5,
      maxOrderAmt: 100000,
    }

    assert.equal(normalizeSpotPrice(65.321, 'Sell', rules), '65.33')
    assert.equal(normalizeSpotPrice(65.329, 'Buy', rules), '65.32')
  })

  test('normalizeSpotMarketBuyQuote floors USDT amount to quotePrecision and enforces minOrderAmt', async () => {
    const { normalizeSpotMarketBuyQuote } = await import('../server/utils/instrumentRules.ts')
    const prevCreateError = globalThis.createError
    globalThis.createError = ({ statusCode, statusMessage }) => Object.assign(new Error(statusMessage), { statusCode, statusMessage })
    const rules = {
      qtyStep: '0.01',
      quotePrecision: '0.01',
      tickSize: '0.01',
      minOrderQty: 0.01,
      maxOrderQty: 10000,
      minOrderAmt: 5,
      maxOrderAmt: 100000,
    }
    try {
      const ok = normalizeSpotMarketBuyQuote({ symbol: 'SOLUSDT', quoteAmount: 49.999 }, rules)
      assert.equal(ok.side, 'Buy')
      assert.equal(ok.qty, '49.99')
      assert.throws(
        () => normalizeSpotMarketBuyQuote({ symbol: 'SOLUSDT', quoteAmount: 4.5 }, rules),
        /below exchange minimum 5/
      )
    } finally {
      if (prevCreateError === undefined) delete globalThis.createError
      else globalThis.createError = prevCreateError
    }
  })

  test('BybitPublicTickerStream chunks subscribe and unsubscribe frames to at most 10 topics per frame', async () => {
    const { BybitPublicTickerStream } = await import('../server/exchanges/bybit/tickerStream.ts')
    const sent = []
    const origWS = globalThis.WebSocket
    class FakeWS {
      static OPEN = 1
      readyState = 1
      constructor() { queueMicrotask(() => this.onopen?.()) }
      send(data) { sent.push(JSON.parse(data)) }
      close() { this.readyState = 3 }
    }
    globalThis.WebSocket = FakeWS
    try {
      const stream = new BybitPublicTickerStream(false, { onOpen() {}, onTick() {}, onClose() {} })
      const syms15 = Array.from({ length: 15 }, (_, i) => `COIN${i}USDT`)
      stream.setSymbols(syms15)
      const subFrames = sent.filter(m => m.op === 'subscribe')
      assert.equal(subFrames.length, 2)
      assert.equal(subFrames[0].args.length, 10)
      assert.equal(subFrames[1].args.length, 5)
      assert.equal(stream.isSubscribed(syms15), true)

      sent.length = 0
      stream.setSymbols(syms15.slice(0, 3))
      const unsubFrames = sent.filter(m => m.op === 'unsubscribe')
      assert.equal(unsubFrames.length, 2)
      assert.equal(unsubFrames[0].args.length, 10)
      assert.equal(unsubFrames[1].args.length, 2)
      stream.close()
    } finally {
      globalThis.WebSocket = origWS
    }
  })

  test('BybitRestClient preserves HTTP statusCode on non-2xx responses and BybitPublicTickerStream does not leak heartbeat if onopen send fails', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = async () => new Response(JSON.stringify({ retCode: 10005, retMsg: 'Permission denied' }), { status: 403, statusText: 'Forbidden' })
    try {
      const client = new BybitRestClient({ apiKey: 'k', apiSecret: 's', testnet: true })
      let caught = null
      try {
        await client.getTickers({ category: 'spot', symbol: 'BTCUSDT' })
      } catch (err) {
        caught = err
      }
      assert.ok(caught)
      assert.equal(caught.statusCode, 403)
    } finally {
      globalThis.fetch = origFetch
    }

    const { BybitPublicTickerStream } = await import('../server/exchanges/bybit/tickerStream.ts')
    const origWS = globalThis.WebSocket
    let openCalls = 0
    let closeCalls = 0
    class DropOnSendWS {
      static OPEN = 1
      readyState = 0
      send() { throw new Error('socket closed mid-open') }
      close() { this.readyState = 3 }
    }
    globalThis.WebSocket = DropOnSendWS
    try {
      const stream = new BybitPublicTickerStream(false, {
        onOpen() { openCalls++ },
        onTick() {},
        onClose() { closeCalls++ },
      })
      stream.setSymbols(['BTCUSDT'])
      // Transition from CONNECTING -> OPEN and fire onopen while ws.send throws inside syncSubscriptions()
      stream.ws.readyState = 1
      stream.ws.onopen()
      assert.equal(closeCalls, 1)
      assert.equal(openCalls, 0)
      assert.equal(stream.isOpen(), false)
      assert.equal(stream.heartbeatTimer, undefined)
    } finally {
      globalThis.WebSocket = origWS
    }
  })
})
