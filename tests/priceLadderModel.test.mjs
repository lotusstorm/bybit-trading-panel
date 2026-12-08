import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  buildGridBuyOrders,
  buildPriceLadderBlocks,
  calculateAutoSellTargetPrice,
  computeBlockLayoutPositions,
  computeBlockOrderCoverage,
  computeMergedPreview,
  computeOrderDisplayMeta,
  computeOrderLinkEstimates,
  computePriceViewport,
  computeSimulatedBreakEven,
  createPriceViewportAnchor,
  generateNicePriceTicks,
  priceToPercentY,
  yRatioToPrice,
} from '../utils/priceLadderModel.ts'

describe('price ladder model', () => {
  test('builds open buy blocks sorted highest price first with live PnL', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 105,
      trades: [
        { id: '1', orderId: 'o1', type: 'BUY', price: 100, qty: 2, timestamp: 1000 },
        { id: '2', orderId: 'o2', type: 'BUY', price: 110, qty: 1, timestamp: 2000 },
      ],
    })

    assert.equal(blocks.length, 2)
    assert.equal(blocks[0].entryPrice, 110)
    assert.equal(blocks[0].pnlUsd, -5)
    assert.equal(blocks[1].entryPrice, 100)
    assert.equal(blocks[1].pnlUsd, 10)
    assert.equal(blocks[1].pnlPct, 5)
  })

  test('merges blocks to their weighted average purchase price', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 105,
      trades: [
        { id: '1', orderId: 'o1', type: 'BUY', price: 100, qty: 2, timestamp: 1000 },
        { id: '2', orderId: 'o2', type: 'BUY', price: 120, qty: 1, timestamp: 2000 },
        { id: '3', orderId: 'o3', type: 'BUY', price: 90, qty: 1, timestamp: 3000 },
      ],
      mergedGroups: [
        { id: 'm1', sourceOrderIds: ['order-o1', 'order-o2'], createdAt: 4000 },
      ],
    })

    assert.equal(blocks.length, 2)
    const merged = blocks.find(b => b.id === 'm1')
    assert.ok(merged)
    assert.equal(merged.isMerged, true)
    assert.equal(merged.mergedCount, 2)
    assert.equal(merged.qty, 3)
    assert.ok(Math.abs(merged.entryPrice - (320 / 3)) < 1e-9)
  })

  test('applies targeted partial sell attribution to the sold merged block', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 115,
      trades: [
        { id: '1', orderId: 'old', type: 'BUY', price: 80, qty: 2, timestamp: 1000 },
        { id: '2', orderId: 'm-a', type: 'BUY', price: 100, qty: 2, timestamp: 2000 },
        { id: '3', orderId: 'm-b', type: 'BUY', price: 110, qty: 2, timestamp: 3000 },
        { id: '4', orderId: 's1', type: 'SELL', price: 115, qty: 1.5, timestamp: 5000 },
      ],
      mergedGroups: [
        { id: 'm1', sourceOrderIds: ['order-m-a', 'order-m-b'], createdAt: 4000 },
      ],
      sellAttributions: [
        { id: 'attr-1', sourceOrderIds: ['order-m-a', 'order-m-b'], qty: 1.5, createdAt: 4950 },
      ],
    })

    const oldBlock = blocks.find(b => b.id === 'order-old')
    const mergedBlock = blocks.find(b => b.id === 'm1')

    assert.ok(oldBlock)
    assert.equal(oldBlock.qty, 2)
    assert.ok(mergedBlock)
    assert.equal(mergedBlock.qty, 2.5)
  })

  test('computes merged preview weighted average', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 100,
      trades: [
        { id: '1', orderId: 'a', type: 'BUY', price: 90, qty: 3, timestamp: 1000 },
        { id: '2', orderId: 'b', type: 'BUY', price: 110, qty: 1, timestamp: 2000 },
      ],
    })

    const preview = computeMergedPreview(blocks)
    assert.equal(preview.count, 2)
    assert.equal(preview.qty, 4)
    assert.equal(preview.avgPrice, 95)
  })

  test('calculates auto-sell target price', () => {
    const target = calculateAutoSellTargetPrice(100, 3.5)
    assert.ok(Math.abs(target - 103.5) < 1e-9)
  })

  test('maps price viewport, ticks, inverse Y coordinates, and collision layout', () => {
    const viewport = computePriceViewport({
      currentPrice: 61957.3,
      blocks: [{ entryPrice: 60000 }, { entryPrice: 64000 }],
      zoom: 1,
      panOffsetRatio: 0,
    })

    assert.ok(viewport.minPrice < 60000)
    assert.ok(viewport.maxPrice > 64000)

    const ticks = generateNicePriceTicks(viewport.minPrice, viewport.maxPrice, 10)
    assert.ok(ticks.length >= 4)

    const yPct = priceToPercentY(61957.3, viewport.minPrice, viewport.maxPrice)
    const back = yRatioToPrice(yPct / 100, viewport.minPrice, viewport.maxPrice)
    assert.ok(Math.abs(back - 61957.3) < 1e-6)

    const layout = computeBlockLayoutPositions(
      [
        { id: 'a', entryPrice: 62000 },
        { id: 'b', entryPrice: 62001 },
      ],
      viewport.minPrice,
      viewport.maxPrice,
      500,
      30
    )
    assert.ok(Math.abs(layout.a.displayY - layout.b.displayY) >= 29.9)
  })

  test('keeps viewport rock-steady across live ticks and new orders when anchor is locked', () => {
    const anchor = createPriceViewportAnchor({
      currentPrice: 61957.3,
      blocks: [{ entryPrice: 60000 }, { entryPrice: 64000 }],
    })

    const vp1 = computePriceViewport({
      currentPrice: 61957.3,
      blocks: [{ entryPrice: 60000 }, { entryPrice: 64000 }],
      anchor,
    })

    const vp2 = computePriceViewport({
      currentPrice: 66500,
      blocks: [{ entryPrice: 60000 }, { entryPrice: 64000 }],
      orders: [{ price: 50000 }],
      autoSellTargets: [70000],
      anchor,
    })

    assert.equal(vp1.minPrice, vp2.minPrice)
    assert.equal(vp1.maxPrice, vp2.maxPrice)
    assert.equal(vp1.span, vp2.span)
  })

  test('builds evenly funded grid buy orders stepping downward by stepPct', () => {
    const grid = buildGridBuyOrders({
      startPrice: 100,
      stepPct: 2,
      levels: 3,
      totalUsdt: 300,
    })

    assert.equal(grid.length, 3)
    assert.equal(grid[0].price, 100)
    assert.equal(grid[1].price, 98)
    assert.equal(grid[2].price, 96)
    assert.equal(grid[0].usdt, 100)
    assert.ok(Math.abs(grid[0].qty - 1) < 1e-9)
    assert.ok(Math.abs(grid[1].qty - (100 / 98)) < 1e-9)
  })

  test('computes per-block sell order and server trigger coverage percentages', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 105,
      trades: [
        { id: '1', orderId: 'low', type: 'BUY', price: 100, qty: 2, timestamp: 1000 },
        { id: '2', orderId: 'high', type: 'BUY', price: 110, qty: 4, timestamp: 2000 },
      ],
    })

    const coverage = computeBlockOrderCoverage({
      blocks,
      orders: [
        { id: 'sell-1', type: 'SELL', price: 104, qty: 1 },
        { id: 'sell-2', type: 'SELL', price: 115, qty: 2 },
        { id: 'buy-1', type: 'BUY', price: 95, qty: 3 },
      ],
      autoSellRules: {
        'order-high': {
          blockId: 'order-high',
          mode: 'trailing',
          profitPct: 4,
          trailPct: 1.5,
          qty: 1,
          targetPrice: 114.4,
          enabled: true,
          createdAt: 3000,
        },
      },
    })

    // low block (qty 2): covered by sell-1 (qty 1 @ 104) => 50% limit, 50% free
    assert.equal(coverage['order-low'].limitOrderQty, 1)
    assert.equal(coverage['order-low'].freeQty, 1)
    assert.equal(coverage['order-low'].limitPct, 50)
    assert.deepEqual(coverage['order-low'].linkedOrderIds, ['sell-1'])

    // high block (qty 4): 1 in trailing trigger (25%) + 2 in sell-2 (50%) => 75% covered, 1 free
    assert.equal(coverage['order-high'].triggerQty, 1)
    assert.equal(coverage['order-high'].limitOrderQty, 2)
    assert.equal(coverage['order-high'].freeQty, 1)
    assert.equal(coverage['order-high'].triggerPct, 25)
    assert.equal(coverage['order-high'].limitPct, 50)
    assert.equal(coverage['order-high'].coveredPct, 75)
    assert.deepEqual(coverage['order-high'].linkedOrderIds, ['sell-2'])

    const estimates = computeOrderLinkEstimates({
      blocks,
      orders: [
        { id: 'sell-1', type: 'SELL', price: 104, qty: 1 },
        { id: 'sell-2', type: 'SELL', price: 115, qty: 2 },
      ],
      coverage,
    })
    assert.equal(estimates['sell-1']?.avgEntryPrice, 100)
    assert.deepEqual(estimates['sell-1']?.linkedBlockIds, ['order-low'])
    assert.equal(estimates['sell-2']?.avgEntryPrice, 110)
    assert.deepEqual(estimates['sell-2']?.linkedBlockIds, ['order-high'])
  })

  test('simulates new Break-Even price when averaging down with single or grid buys', () => {
    // Existing: 2 coins with BE = 100 ($200). Add 2 coins @ 80 ($160) => BE = 360 / 4 = 90 (-10%)
    const sim = computeSimulatedBreakEven({
      currentOpenQty: 2,
      currentBreakEvenPrice: 100,
      plannedBuys: [
        { price: 85, qty: 1 },
        { price: 75, qty: 1 },
      ],
    })
    assert.ok(sim)
    assert.equal(sim.nextBePrice, 90)
    assert.equal(sim.deltaPct, -10)
    assert.equal(sim.addedQty, 2)
    assert.equal(sim.addedUsdt, 160)

    // Empty position: BE equals weighted avg of planned buys
    const fresh = computeSimulatedBreakEven({
      currentOpenQty: 0,
      currentBreakEvenPrice: 0,
      plannedBuys: [{ price: 50, qty: 3 }],
    })
    assert.ok(fresh)
    assert.equal(fresh.nextBePrice, 50)
    assert.equal(fresh.deltaPct, 0)
  })

  test('declutters dense order chips and axis pills while nudging colliding highlighted chips', () => {
    const meta = computeOrderDisplayMeta({
      orders: [
        { id: 'o1', yPx: 100 },
        { id: 'o2', yPx: 105 }, // too close to o1 (both highlighted -> nudged)
        { id: 'o3', yPx: 108 }, // regular order near highlighted -> axis & chip hidden
        { id: 'o4', yPx: 160 }, // regular order right behind a buy block at y=162 -> chip hidden, axis shown
        { id: 'o5', yPx: 177 }, // regular order in 4px crack between stacked blocks (dist 15 < 22) -> chip hidden, axis shown
        { id: 'o6', yPx: 220 }, // clear regular order -> both shown
      ],
      highlightedIds: new Set(['o1', 'o2']),
      blockYPositions: [162],
    })

    assert.equal(meta.o1.showChip, true)
    assert.equal(meta.o1.showAxis, true)
    assert.equal(meta.o1.chipOffsetY, 0)

    assert.equal(meta.o2.showChip, true)
    assert.equal(meta.o2.showAxis, false)
    assert.ok(Math.abs(meta.o2.chipOffsetY) >= 20)

    assert.equal(meta.o3.showChip, false)
    assert.equal(meta.o3.showAxis, false)

    assert.equal(meta.o4.showChip, false)
    assert.equal(meta.o4.showAxis, true)

    assert.equal(meta.o5.showChip, false)
    assert.equal(meta.o5.showAxis, true)

    assert.equal(meta.o6.showChip, true)
    assert.equal(meta.o6.showAxis, true)

    // Highlighted order at the exact same Y as the hovered Buy Block must nudge clear of the block
    const samePriceMeta = computeOrderDisplayMeta({
      orders: [{ id: 'sell-at-block', yPx: 180 }],
      highlightedIds: new Set(['sell-at-block']),
      blockYPositions: [180],
      avoidY: 180,
      canvasHeightPx: 480,
    })
    assert.equal(samePriceMeta['sell-at-block'].showChip, true)
    assert.ok(Math.abs(samePriceMeta['sell-at-block'].chipOffsetY) >= 24)

    // Bottom-edge highlighted order stays inside canvas bounds instead of overflowing below canvasHeightPx
    const bottomEdgeMeta = computeOrderDisplayMeta({
      orders: [
        { id: 'b1', yPx: 468 },
        { id: 'b2', yPx: 472 },
      ],
      highlightedIds: new Set(['b1', 'b2']),
      avoidY: 470,
      canvasHeightPx: 480,
    })
    assert.ok(468 + bottomEdgeMeta.b1.chipOffsetY <= 466)
    assert.ok(472 + bottomEdgeMeta.b2.chipOffsetY <= 466)
  })

  test('supports simultaneous Limit + Auto + Trailing sell allocations on the same block with exact orderLinkId matching', async () => {
    const { encodeBlockOrderLinkId } = await import('../utils/tradeMatchingEngine.ts')
    const blocks = [
      {
        id: 'order-1234567890',
        sourceOrderIds: ['order-1234567890'],
        entryPrice: 60,
        qty: 10,
        cost: 600,
        currentValue: 620,
        pnlUsd: 20,
        pnlPct: 3.33,
        timestamp: 1000,
        isMerged: false,
        mergedCount: 1,
      },
      {
        id: 'order-9999999999',
        sourceOrderIds: ['order-9999999999'],
        entryPrice: 65,
        qty: 5,
        cost: 325,
        currentValue: 310,
        pnlUsd: -15,
        pnlPct: -4.6,
        timestamp: 2000,
        isMerged: false,
        mergedCount: 1,
      },
    ]

    const linkId = encodeBlockOrderLinkId(['order-1234567890'])
    const coverage = computeBlockOrderCoverage({
      blocks,
      orders: [
        // Priced closer to block 2 (65) than block 1 (60), but tagged via orderLinkId to block 1!
        { id: 'sell-lim-1', type: 'SELL', price: 66, qty: 2.5, orderLinkId: linkId },
      ],
      autoSellRules: {
        'order-1234567890': [
          {
            id: 'SOL/USDT::order-1234567890::auto::1',
            blockId: 'order-1234567890',
            mode: 'auto',
            profitPct: 10,
            qty: 3,
            targetPrice: 66,
            enabled: true,
            createdAt: 1,
          },
          {
            id: 'SOL/USDT::order-1234567890::trailing::2',
            blockId: 'order-1234567890',
            mode: 'trailing',
            profitPct: 15,
            trailPct: 1.5,
            qty: 2,
            targetPrice: 69,
            enabled: true,
            createdAt: 2,
          },
        ],
      },
    })

    const b1 = coverage['order-1234567890']
    assert.ok(b1)
    assert.equal(b1.limitOrderQty, 2.5)
    assert.equal(b1.triggerQty, 5)
    assert.equal(b1.totalCoveredQty, 7.5)
    assert.equal(b1.freeQty, 2.5)
    assert.deepEqual(b1.linkedOrderIds, ['sell-lim-1'])

    const b2 = coverage['order-9999999999']
    assert.ok(b2)
    assert.equal(b2.limitOrderQty, 0)
    assert.equal(b2.freeQty, 5)
  })

  test('ignores far-away moonbag outlier orders when computing default viewport anchor', () => {
    const anchor = createPriceViewportAnchor({
      currentPrice: 0.79,
      blocks: [{ entryPrice: 0.63 }, { entryPrice: 0.85 }],
      orders: [
        { price: 0.52 },
        { price: 1.05 },
        { price: 2.206 },
        { price: 8.0 },
      ],
    })

    // Default span stays tightly focused around active range (0.52..1.05), NOT stretched to 8.0!
    assert.ok(anchor.baseSpan < 1.2, `expected tight span < 1.2, got ${anchor.baseSpan}`)
    assert.ok(anchor.baseCenter > 0.6 && anchor.baseCenter < 1.0, `expected center near 0.79, got ${anchor.baseCenter}`)
  })
})
