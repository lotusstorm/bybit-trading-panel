import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { OrderSide } from '../utils/constants.ts'
import {
  buildCupRangeActionPreview,
  buildCupRangeActionPreviewSummary,
} from '../utils/cupRangeActionPreview.ts'
import { buildCupRangeHealth } from '../utils/cupRangeHealth.ts'
import { buildCupRanges, CUP_RANGE_STATUS } from '../utils/cupRangeModel.ts'

const approx = (actual, expected, epsilon = 0.000001) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`
  )
}

const buy = (id, price, qty, timestamp, orderId) => ({
  id,
  orderId,
  type: OrderSide.BUY,
  price,
  qty,
  timestamp,
})

const sell = (id, price, qty, timestamp) => ({
  id,
  type: OrderSide.SELL,
  price,
  qty,
  timestamp,
})

const activeSell = (id, price, qty, status = 'New') => ({
  id,
  type: OrderSide.SELL,
  price,
  qty,
  estProfit: 0,
  status,
})

const virtualSell = (id, sourceOrderId, price, qty, signal = 'ready') => ({
  id,
  type: OrderSide.SELL,
  price,
  qty,
  estProfit: 0,
  virtual: {
    strategy: 'fixed-tp-sell',
    sourceOrderId,
    entryPrice: 100,
    activationPrice: price,
    profitPct: 3,
    trailPct: 2,
    splitFixedSellPct: 50,
    highWater: price,
    triggerPrice: price,
    armed: true,
    signal,
    createdAt: 10,
    updatedAt: 10,
  },
})

const rangeFixture = (patch = {}) => ({
  id: '7d-0',
  label: 'Jun 07 - Jun 13',
  fromTimestamp: Date.UTC(2026, 5, 7),
  toTimestamp: Date.UTC(2026, 5, 13),
  buyQty: 1,
  openQty: 1,
  buyCost: 100,
  sellQty: 0,
  sellProceeds: 0,
  realizedPnl: 0,
  unrealizedPnl: 0,
  totalPnl: 0,
  currentExitPnl: 0,
  avgBuyPrice: 100,
  breakEvenPrice: 100,
  distanceToBreakEvenPct: 0,
  returnedCapitalPct: 0,
  coveragePct: 100,
  missingQty: 0,
  cappedVirtualQty: 0,
  realOrderCount: 0,
  virtualOrderCount: 0,
  filledSellCount: 0,
  status: CUP_RANGE_STATUS.AVG,
  rows: [],
  ...patch,
})

const rowFixture = (patch = {}) => ({
  id: 'row-a',
  kind: 'real',
  action: 'SELL',
  label: 'REAL',
  bucketId: '7d-0',
  sourceOrderId: 'buy-a',
  entryPrice: 100,
  price: 103,
  qty: 1,
  pnl: 3,
  status: 'new',
  createdAt: 10,
  ...patch,
})

const allocatedQtyForOrder = (ranges, orderId) => {
  return ranges
    .flatMap(range => range.rows)
    .filter(row => row.order?.id === orderId)
    .reduce((total, row) => total + row.qty, 0)
}

const activeCoverageQty = (range) => {
  return range.rows
    .filter(row => row.kind === 'real' || row.kind === 'virtual')
    .reduce((total, row) => total + row.qty, 0)
}

describe('CUP range model', () => {
  it('creates a missing sell row for uncovered open buy lots', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-a', 100, 2, startedAt, 'buy-a'),
        sell('sell-a', 120, 0.5, startedAt + 1_000),
      ],
      realOrders: [],
      virtualOrders: [],
      currentPrice: 90,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: startedAt + 2_000,
    })

    assert.equal(ranges.length, 1)
    assert.equal(ranges[0].status, CUP_RANGE_STATUS.MISSING)
    assert.equal(ranges[0].id, '2026-01')
    approx(ranges[0].openQty, 1.5)
    approx(ranges[0].realizedPnl, 10)
    approx(ranges[0].currentExitPnl, -15)
    approx(ranges[0].breakEvenPrice, 93.33333333333333)
    approx(ranges[0].missingQty, 1.5)
    assert.equal(ranges[0].coveragePct, 0)
    assert.equal(ranges[0].rows.some(row => row.kind === 'missing'), true)
  })

  it('prices missing virtual sell plans from the CUP average buy price', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-low', 100, 1, startedAt, 'buy-low'),
        buy('buy-high', 200, 1, startedAt + 1_000, 'buy-high'),
      ],
      realOrders: [],
      virtualOrders: [],
      currentPrice: 150,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: startedAt + 2_000,
    })

    const range = ranges[0]
    const missingRows = range.rows.filter(row => row.kind === 'missing')
    const lowRow = missingRows.find(row => row.sourceOrderId === 'order-buy-low')
    const highRow = missingRows.find(row => row.sourceOrderId === 'order-buy-high')

    assert.equal(missingRows.length, 2)
    assert.ok(lowRow)
    assert.ok(highRow)
    approx(range.avgBuyPrice, 150)

    for (const row of missingRows) {
      approx(row.planEntryPrice, 150)
      approx(row.price, 154.5)
    }

    approx(lowRow.entryPrice, 100)
    approx(highRow.entryPrice, 200)
    approx(lowRow.pnl, 54.5)
    approx(highRow.pnl, -45.5)
  })

  it('keeps open average, cash break-even, realized and unrealized PnL consistent after partial sells', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-low', 100, 1, startedAt, 'buy-low'),
        buy('buy-high', 200, 1, startedAt + 1_000, 'buy-high'),
        sell('sell-low', 150, 1, startedAt + 2_000),
      ],
      realOrders: [],
      virtualOrders: [],
      currentPrice: 180,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: startedAt + 3_000,
    })

    assert.equal(ranges.length, 1)
    approx(ranges[0].openQty, 1)
    approx(ranges[0].avgBuyPrice, 200)
    approx(ranges[0].breakEvenPrice, 150)
    approx(ranges[0].realizedPnl, 50)
    approx(ranges[0].currentExitPnl, -20)
    approx(ranges[0].totalPnl, 30)
    approx(ranges[0].returnedCapitalPct, 50)
  })

  it('counts real and virtual sell orders as range coverage', () => {
    const sourceOrderId = 'order-buy-a'
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 2, startedAt, 'buy-a')],
      realOrders: [activeSell('real-a', 106, 1)],
      virtualOrders: [virtualSell('virtual-a', sourceOrderId, 108, 1)],
      currentPrice: 99,
      now: startedAt + 2_000,
    })

    const range = ranges[0]

    assert.equal(range.status, CUP_RANGE_STATUS.AVG)
    assert.equal(range.realOrderCount, 1)
    assert.equal(range.virtualOrderCount, 1)
    assert.equal(range.missingQty, 0)
    assert.equal(range.coveragePct, 100)
    assert.deepEqual(range.rows.map(row => row.kind), ['real', 'virtual'])
    approx(range.rows[0].pnl, 6)
    approx(range.rows[1].pnl, 8)
  })

  it('does not let virtual sell plans double-cover qty already reserved by real orders', () => {
    const sourceOrderId = 'order-buy-a'
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 1, startedAt, 'buy-a')],
      realOrders: [activeSell('real-a', 103, 1)],
      virtualOrders: [virtualSell('virtual-a', sourceOrderId, 103, 1)],
      currentPrice: 100,
      now: startedAt + 2_000,
    })

    const range = ranges.find(range => range.id === '2026-01')
    const orphan = ranges.find(range => range.id === 'orphan')

    assert.ok(range)
    assert.ok(orphan)
    assert.deepEqual(range.rows.map(row => row.kind), ['real'])
    assert.equal(range.realOrderCount, 1)
    assert.equal(range.virtualOrderCount, 0)
    assert.equal(range.missingQty, 0)
    assert.equal(range.coveragePct, 100)
    assert.equal(orphan.virtualOrderCount, 1)
    approx(orphan.openQty, 1)
  })

  it('caps virtual sell rows by wallet balance after real sell reservations', () => {
    const sourceOrderId = 'order-buy-a'
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 2, startedAt, 'buy-a')],
      realOrders: [activeSell('real-a', 106, 1)],
      virtualOrders: [virtualSell('virtual-a', sourceOrderId, 108, 1)],
      currentPrice: 100,
      baseWalletQty: 1.5,
      now: startedAt + 2_000,
    })

    const range = ranges.find(range => range.id === '2026-01')

    assert.ok(range)
    assert.equal(range.status, CUP_RANGE_STATUS.CAPPED)
    assert.deepEqual(range.rows.map(row => row.kind), ['real', 'virtual', 'capped'])
    approx(range.rows.find(row => row.kind === 'virtual').qty, 0.5)
    approx(range.rows.find(row => row.kind === 'capped').qty, 0.5)
    approx(range.coveragePct, 75)
    approx(range.cappedVirtualQty, 0.5)
    approx(range.missingQty, 0)
  })

  it('splits oversized virtual plans between the source range and orphan remainder', () => {
    const sourceOrderId = 'order-buy-a'
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 1, startedAt, 'buy-a')],
      realOrders: [],
      virtualOrders: [virtualSell('virtual-a', sourceOrderId, 103, 1.5)],
      currentPrice: 100,
      now: startedAt + 2_000,
    })

    const range = ranges.find(range => range.id === '2026-01')
    const orphan = ranges.find(range => range.id === 'orphan')

    assert.ok(range)
    assert.ok(orphan)
    assert.deepEqual(range.rows.map(row => row.kind), ['virtual'])
    approx(range.rows[0].qty, 1)
    assert.equal(range.coveragePct, 100)
    assert.equal(range.missingQty, 0)
    approx(orphan.openQty, 0.5)
  })

  it('keeps an edited virtual sell plan attached to its source range', () => {
    const sourceOrderId = 'order-buy-a'
    const startedAt = Date.UTC(2026, 0, 1)
    const editedVirtual = virtualSell('virtual-a', sourceOrderId, 111, 1)
    editedVirtual.virtual.activationPrice = 111
    editedVirtual.virtual.highWater = 111
    editedVirtual.virtual.triggerPrice = 111

    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 1, startedAt, 'buy-a')],
      realOrders: [],
      virtualOrders: [editedVirtual],
      currentPrice: 100,
      now: startedAt + 2_000,
    })

    const range = ranges.find(range => range.id === '2026-01')
    const orphan = ranges.find(range => range.id === 'orphan')

    assert.ok(range)
    assert.equal(orphan, undefined)
    assert.deepEqual(range.rows.map(row => row.kind), ['virtual'])
    approx(range.rows[0].price, 111)
    approx(range.rows[0].pnl, 11)
  })

  it('assigns real sell orders to the closest bucket target instead of FIFO', () => {
    const january = Date.UTC(2026, 0, 1)
    const february = Date.UTC(2026, 1, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-jan', 100, 1, january, 'buy-jan'),
        buy('buy-feb', 200, 1, february, 'buy-feb'),
      ],
      realOrders: [activeSell('real-near-feb', 206, 1)],
      virtualOrders: [],
      currentPrice: 150,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: february + 2_000,
    })

    const februaryRange = ranges.find(range => range.id === '2026-02')
    const januaryRange = ranges.find(range => range.id === '2026-01')

    assert.ok(februaryRange)
    assert.ok(januaryRange)
    assert.deepEqual(februaryRange.rows.map(row => row.kind), ['real'])
    assert.deepEqual(januaryRange.rows.map(row => row.kind), ['missing'])
    approx(februaryRange.rows[0].pnl, 6)
  })

  it('keeps oversized real orders as one row in the closest bucket', () => {
    const january = Date.UTC(2026, 0, 1)
    const february = Date.UTC(2026, 1, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-jan', 100, 1, january, 'buy-jan'),
        buy('buy-feb', 200, 1, february, 'buy-feb'),
      ],
      realOrders: [activeSell('real-split', 206, 1.5)],
      virtualOrders: [],
      currentPrice: 150,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: february + 2_000,
    })

    const realRows = ranges
      .flatMap(range => range.rows)
      .filter(row => row.order?.id === 'real-split')

    assert.equal(realRows.length, 1)

    const febRow = realRows.find(row => row.sourceOrderId === 'order-buy-feb')
    const januaryRange = ranges.find(range => range.id === '2026-01')

    assert.ok(febRow)
    assert.ok(januaryRange)
    approx(febRow.qty, 1.5)
    approx(febRow.pnl, 9)
    approx(januaryRange.missingQty, 1)
  })

  it('puts missing coverage rows before active orders in a partially covered range', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [buy('buy-a', 100, 2, startedAt, 'buy-a')],
      realOrders: [activeSell('real-a', 103, 1)],
      virtualOrders: [],
      currentPrice: 100,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: startedAt + 2_000,
    })

    const range = ranges.find(range => range.id === '2026-01')

    assert.ok(range)
    assert.deepEqual(range.rows.map(row => row.kind), ['missing', 'real'])
    approx(range.missingQty, 1)
  })

  it('keeps active row allocation inside source order qty and open bucket qty', () => {
    const january = Date.UTC(2026, 0, 1)
    const february = Date.UTC(2026, 1, 1)
    const realOrder = activeSell('real-near-feb', 206, 0.75)
    const virtualOrder = virtualSell('virtual-near-jan', 'buy-jan', 106, 0.5)
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-jan', 100, 1, january, 'buy-jan'),
        buy('buy-feb', 200, 1, february, 'buy-feb'),
      ],
      realOrders: [realOrder],
      virtualOrders: [virtualOrder],
      currentPrice: 150,
      settingsByPair: {
        'SOL/USDT': { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 },
      },
      now: february + 2_000,
    })

    approx(allocatedQtyForOrder(ranges, realOrder.id), realOrder.qty)
    approx(allocatedQtyForOrder(ranges, virtualOrder.id), virtualOrder.qty)

    for (const range of ranges.filter(range => range.id !== 'orphan')) {
      assert.ok(activeCoverageQty(range) <= range.openQty + 0.000001)
      assert.ok(range.coveragePct >= 0)
      assert.ok(range.coveragePct <= 100)
    }
  })

  it('uses day filters as CUP bucket size without dropping older trades', () => {
    const now = Date.UTC(2026, 5, 13, 12)
    const recentBuy = Date.UTC(2026, 5, 12)
    const olderBuy = Date.UTC(2026, 4, 25)

    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-recent', 100, 1, recentBuy, 'buy-recent'),
        buy('buy-older', 80, 2, olderBuy, 'buy-older'),
      ],
      realOrders: [],
      virtualOrders: [],
      currentPrice: 90,
      bucketSizeDays: 7,
      now,
    })

    assert.deepEqual(ranges.map(range => range.id), ['7d-0', '7d-2'])
    assert.equal(ranges[0].label, 'Jun 07 - Jun 13')
    assert.equal(ranges[1].label, 'May 24 - May 30')
    approx(ranges[0].openQty, 1)
    approx(ranges[1].openQty, 2)
  })

  it('keeps row-level virtual suppression scoped to the selected time bucket', () => {
    const now = Date.UTC(2026, 5, 13, 12)
    const recentBuy = Date.UTC(2026, 5, 12)
    const olderBuy = Date.UTC(2026, 4, 25)
    const sourceOrderId = 'order-shared-buy'
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [
        buy('buy-older', 80, 1, olderBuy, 'shared-buy'),
        buy('buy-recent', 100, 1, recentBuy, 'shared-buy'),
      ],
      realOrders: [],
      virtualOrders: [virtualSell('virtual-shared', sourceOrderId, 103, 1)],
      currentPrice: 90,
      bucketSizeDays: 7,
      suppressedVirtualOrderRows: {
        'virtual-shared:7d-2': 1,
      },
      now,
    })

    const recentRange = ranges.find(range => range.id === '7d-0')
    const olderRange = ranges.find(range => range.id === '7d-2')

    assert.ok(recentRange)
    assert.ok(olderRange)
    assert.deepEqual(recentRange.rows.map(row => row.kind), ['virtual'])
    assert.deepEqual(olderRange.rows.map(row => row.kind), ['missing'])
  })

  it('keeps unassigned real and virtual sell orders in an orphan range', () => {
    const ranges = buildCupRanges({
      pair: 'SOL/USDT',
      trades: [],
      realOrders: [activeSell('real-a', 110, 1)],
      virtualOrders: [virtualSell('virtual-a', 'order-missing-buy', 105, 0.5)],
      currentPrice: 100,
      now: Date.UTC(2026, 0, 1),
    })

    assert.equal(ranges.length, 1)
    assert.equal(ranges[0].id, 'orphan')
    assert.equal(ranges[0].status, CUP_RANGE_STATUS.ORPHAN)
    assert.equal(ranges[0].realOrderCount, 1)
    assert.equal(ranges[0].virtualOrderCount, 1)
    approx(ranges[0].openQty, 1.5)
    assert.deepEqual(ranges[0].rows.map(row => row.kind), ['orphan', 'orphan'])
  })

  it('returns no CUP health issues for balanced ranges', () => {
    const issues = buildCupRangeHealth(rangeFixture({
      rows: [rowFixture()],
    }))

    assert.deepEqual(issues, [])
  })

  it('does not duplicate orphan status as a CUP health issue', () => {
    const issues = buildCupRangeHealth(rangeFixture({
      status: CUP_RANGE_STATUS.ORPHAN,
      openQty: 1,
      breakEvenPrice: 0,
      rows: [
        rowFixture({ id: 'orphan-a', kind: 'orphan', label: 'ORPHAN', qty: 1 }),
      ],
    }))

    assert.deepEqual(issues, [])
  })

  it('flags missing, capped, over-sold and over-covered CUP health issues', () => {
    const issues = buildCupRangeHealth(rangeFixture({
      status: CUP_RANGE_STATUS.ORPHAN,
      buyQty: 1,
      sellQty: 1.4,
      openQty: 1,
      missingQty: 0.25,
      cappedVirtualQty: 0.5,
      rows: [
        rowFixture({ id: 'orphan-a', kind: 'orphan', label: 'ORPHAN', qty: 0.4 }),
        rowFixture({ id: 'real-a', kind: 'real', label: 'REAL', qty: 1 }),
      ],
    }))

    assert.ok(issues.some(issue => issue.id === 'missing'))
    assert.ok(issues.some(issue => issue.id === 'capped'))
    assert.ok(issues.some(issue => issue.id === 'oversold'))
    assert.ok(issues.some(issue => issue.id === 'overcovered'))
  })

  it('builds a range action preview before executing or cancelling CUP orders', () => {
    const realOrder = activeSell('real-a', 110, 1)
    const virtualOrder = virtualSell('virtual-a', 'buy-a', 120, 0.5)
    const virtualRow = rowFixture({
      id: 'virtual-row-a',
      kind: 'virtual',
      label: 'TP',
      price: 120,
      qty: 0.5,
      pnl: 10,
      order: virtualOrder,
    })
    const range = rangeFixture({
      label: 'May 31 - Jun 06',
      currentExitPnl: 12,
      rows: [rowFixture({ order: realOrder }), virtualRow],
    })
    const formatPrice = value => value.toFixed(2)
    const formatQty = value => value.toFixed(3)
    const formatCurrency = value => `${value.toFixed(2)} USDT`

    const executePreview = buildCupRangeActionPreview({
      action: 'execute',
      range,
      currentPrice: 115,
      realOrders: [realOrder],
      virtualRows: [virtualRow],
      formatPrice,
      formatQty,
      formatCurrency,
    })
    const executePreviewSummary = buildCupRangeActionPreviewSummary({
      action: 'execute',
      range,
      currentPrice: 115,
      realOrders: [realOrder],
      virtualRows: [virtualRow],
      formatPrice,
      formatQty,
      formatCurrency,
    })
    const cancelPreview = buildCupRangeActionPreview({
      action: 'cancel',
      range,
      currentPrice: 115,
      realOrders: [],
      virtualRows: [virtualRow],
      formatPrice,
      formatQty,
      formatCurrency,
    })

    assert.match(executePreview, /NOW: May 31 - Jun 06/)
    assert.match(executePreview, /Действий: 2 · real 1 \/ virtual 1/)
    assert.match(executePreview, /Qty: 1.500 · real 1.000 \/ virtual 0.500/)
    assert.match(executePreview, /Real orders отправят запросы к бирже/)
    assert.match(cancelPreview, /CANCEL: May 31 - Jun 06/)
    assert.match(cancelPreview, /Биржевых запросов нет/)
    assert.equal(executePreviewSummary.totalCount, 2)
    assert.equal(executePreviewSummary.realCount, 1)
    assert.equal(executePreviewSummary.virtualCount, 1)
    assert.equal(executePreviewSummary.totalQtyLabel, '1.500')
    assert.equal(executePreviewSummary.nowPnlLabel, '12.00 USDT')
  })
})
