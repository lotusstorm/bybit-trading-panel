import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import { calculateTargetPrice } from '../utils/autoTriggerMath.ts'
import {
  applyLivePriceToBlocks,
  areSavedViewportsEqual,
  buildGridBuyOrders,
  buildPriceLadderBlocks,
  computeAxisCollapseMeta,
  computeBlockLayoutPositions,
  computeBlockOrderCoverage,
  computeCategoryRebalancePlan,
  computeMergedPreview,
  computeOrderDisplayMeta,
  computeOrderLinkEstimates,
  computePriceViewport,
  computeSimulatedBreakEven,
  createPriceViewportAnchor,
  generateNicePriceTicks,
  getUnsyncedExpectedExecutions,
  groupCoincidentArmedTriggers,
  mergeSavedViewportEntry,
  normalizeSavedPriceViewport,
  parseSavedViewportMap,
  planEmergencySellCancellations,
  priceToPercentY,
  validateLimitToMarketConversion,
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

  test('applies targeted partial sell sourceOrderIds to the sold merged block', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 115,
      trades: [
        { id: '1', orderId: 'old', type: 'BUY', price: 80, qty: 2, timestamp: 1000 },
        { id: '2', orderId: 'm-a', type: 'BUY', price: 100, qty: 2, timestamp: 2000 },
        { id: '3', orderId: 'm-b', type: 'BUY', price: 110, qty: 2, timestamp: 3000 },
        { id: '4', orderId: 's1', sourceOrderIds: ['order-m-a', 'order-m-b'], type: 'SELL', price: 115, qty: 1.5, timestamp: 5000 },
      ],
      mergedGroups: [
        { id: 'm1', sourceOrderIds: ['order-m-a', 'order-m-b'], createdAt: 4000 },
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
    const target = calculateTargetPrice(100, 3.5)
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

    // Steep stepPct truncating levels below 5% still allocates 100% of totalUsdt evenly across surviving levels
    const steep = buildGridBuyOrders({
      startPrice: 100,
      stepPct: 20,
      levels: 6,
      totalUsdt: 300,
    })
    assert.equal(steep.length, 5)
    assert.equal(steep[0].usdt, 60)
    assert.ok(Math.abs(steep.reduce((sum, l) => sum + l.usdt, 0) - 300) < 1e-9)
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
    assert.equal(meta.o1.axisCount, 3)
    assert.deepEqual(meta.o1.collapsedOrderIds, ['o2', 'o3'])

    assert.equal(meta.o2.showChip, true)
    assert.equal(meta.o2.showAxis, false)
    assert.equal(meta.o2.axisCount, 0)
    assert.ok(Math.abs(meta.o2.chipOffsetY) >= 20)

    assert.equal(meta.o3.showChip, false)
    assert.equal(meta.o3.showAxis, false)
    assert.equal(meta.o3.axisCount, 0)

    assert.equal(meta.o4.showChip, false)
    assert.equal(meta.o4.showAxis, true)
    assert.equal(meta.o4.axisCount, 1)

    assert.equal(meta.o5.showChip, false)
    assert.equal(meta.o5.showAxis, true)
    assert.equal(meta.o5.axisCount, 1)

    assert.equal(meta.o6.showChip, true)
    assert.equal(meta.o6.showAxis, true)
    assert.equal(meta.o6.axisCount, 1)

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

  test('normalizes, merges, and compares saved per-pair viewports across windows without losing precision or sibling pairs', () => {
    const legacy = normalizeSavedPriceViewport({ zoom: 2.5, panOffsetRatio: -0.25 })
    assert.deepEqual(legacy, { zoom: 2.5, panOffsetRatio: -0.25 })

    const tinyPrice = normalizeSavedPriceViewport({
      zoom: 3.1234,
      panOffsetRatio: 0.123456,
      baseCenter: 0.000791234567,
      baseSpan: 0.0001425,
    })
    assert.ok(tinyPrice)
    assert.equal(tinyPrice.zoom, 3.123)
    assert.equal(tinyPrice.panOffsetRatio, 0.12346)
    assert.equal(tinyPrice.baseCenter, 0.000791234567)
    assert.equal(tinyPrice.baseSpan, 0.0001425)

    // Invalid anchor fields drop only the invalid anchor while clamping zoom/pan
    const clamped = normalizeSavedPriceViewport({ zoom: 99, panOffsetRatio: -99, baseCenter: 0, baseSpan: -5 })
    assert.deepEqual(clamped, { zoom: 16, panOffsetRatio: -12 })
    assert.equal(normalizeSavedPriceViewport({}), null)

    // Legacy TON/USDT normalizes to GRAM/USDT, and merging SOL/USDT preserves GRAM/USDT
    const initialJson = JSON.stringify({
      'TON/USDT': { zoom: 2, panOffsetRatio: 0.1, baseCenter: 0.79, baseSpan: 0.25 },
    })
    const parsed = parseSavedViewportMap(initialJson)
    assert.ok(parsed['GRAM/USDT'])
    assert.equal(parsed['TON/USDT'], undefined)

    const merged = mergeSavedViewportEntry(initialJson, 'SOL/USDT', {
      zoom: 1.75,
      panOffsetRatio: -0.3,
      baseCenter: 60.5,
      baseSpan: 14.2,
    })
    assert.deepEqual(merged['GRAM/USDT'], { zoom: 2, panOffsetRatio: 0.1, baseCenter: 0.79, baseSpan: 0.25 })
    assert.deepEqual(merged['SOL/USDT'], { zoom: 1.75, panOffsetRatio: -0.3, baseCenter: 60.5, baseSpan: 14.2 })

    assert.equal(
      areSavedViewportsEqual(merged['SOL/USDT'], { zoom: 1.75, panOffsetRatio: -0.3, baseCenter: 60.5, baseSpan: 14.2 }),
      true
    )
    assert.equal(
      areSavedViewportsEqual(merged['SOL/USDT'], { zoom: 1.8, panOffsetRatio: -0.3, baseCenter: 60.5, baseSpan: 14.2 }),
      false
    )
    assert.equal(
      areSavedViewportsEqual(merged['SOL/USDT'], { zoom: 1.75, panOffsetRatio: -0.3 }),
      false
    )
    // Legacy entries with matching zoom/pan stay equal when current anchor is preserved
    assert.equal(
      areSavedViewportsEqual(
        { zoom: 2, panOffsetRatio: -0.25, baseCenter: 60.5, baseSpan: 14.2 },
        { zoom: 2, panOffsetRatio: -0.25, baseCenter: 60.5 + 1e-13, baseSpan: 14.2 }
      ),
      true
    )
    // Malformed JSON never throws
    assert.deepEqual(parseSavedViewportMap('{bad json'), {})
  })

  test('keeps block entry-point layout centered, translation-invariant on scroll, and never clamps offscreen bottom blocks upward', () => {
    const blocks = [
      { id: 'top-1', entryPrice: 51000 },
      { id: 'top-2', entryPrice: 50995 }, // collides with top-1 -> symmetric spread
      { id: 'mid', entryPrice: 50500 },   // isolated -> exact anchorY (nudged = false)
      { id: 'offscreen-bottom', entryPrice: 49400 }, // below minPrice=49500 -> stays below canvas, never shoved up!
    ]

    const layoutA = computeBlockLayoutPositions(blocks, 49500, 51500, 500, 30)
    // Isolated block stays exact with zero nudge
    assert.equal(layoutA.mid.nudged, false)
    assert.ok(Math.abs(layoutA.mid.displayY - layoutA.mid.anchorY) < 1e-9)

    // Offscreen bottom block stays at its true anchorY (> 500), never clamped to 482 to shove visible blocks up
    assert.ok(layoutA['offscreen-bottom'].anchorY > 500)
    assert.equal(layoutA['offscreen-bottom'].displayY, layoutA['offscreen-bottom'].anchorY)
    assert.equal(layoutA['offscreen-bottom'].nudged, false)

    // Colliding cluster spreads symmetrically around its mean anchorY with exact 30px spacing
    const clusterMeanAnchor = (layoutA['top-1'].anchorY + layoutA['top-2'].anchorY) / 2
    const clusterMeanDisplay = (layoutA['top-1'].displayY + layoutA['top-2'].displayY) / 2
    assert.ok(Math.abs(clusterMeanDisplay - clusterMeanAnchor) < 1e-9)
    assert.ok(Math.abs((layoutA['top-2'].displayY - layoutA['top-1'].displayY) - 30) < 1e-9)

    // Scrolling viewport upward by +200 shifts every block by exact deltaY = (+200/2000)*500 = +50px with identical nudged flags
    const layoutB = computeBlockLayoutPositions(blocks, 49700, 51700, 500, 30)
    for (const block of blocks) {
      assert.ok(Math.abs((layoutB[block.id].displayY - layoutA[block.id].displayY) - 50) < 1e-9)
      assert.equal(layoutB[block.id].nudged, layoutA[block.id].nudged)
    }
  })

  test('groups armed trailing stops that share the same stop price while keeping unarmed draggable triggers separate', () => {
    const rules = [
      { id: 't1', mode: 'trailing', armed: true, targetPrice: 49172, trailStopPrice: 48496.57 },
      { id: 't2', mode: 'trailing', armed: true, targetPrice: 48905, trailStopPrice: 48496.57 },
      { id: 't3', mode: 'trailing', armed: true, targetPrice: 48565, trailStopPrice: 48496.57 },
      { id: 't4', mode: 'trailing', armed: true, targetPrice: 49000, trailStopPrice: 47900.0 },
      { id: 'u1', mode: 'trailing', armed: false, targetPrice: 50000, trailStopPrice: 0 },
      { id: 'u2', mode: 'trailing', armed: false, targetPrice: 50000, trailStopPrice: 0 },
      { id: 'b1', mode: 'trailing_buy', armed: true, targetPrice: 48000, trailStopPrice: 48496.57 },
    ]

    const groups = groupCoincidentArmedTriggers(rules, r => r.id)
    assert.equal(groups.length, 5)
    assert.equal(groups[0].rules.length, 3)
    assert.deepEqual(groups[0].rules.map(r => r.id), ['t1', 't2', 't3'])
    assert.equal(groups[1].rules.length, 1)
    assert.equal(groups[1].rules[0].id, 't4')
    // Unarmed rules at identical targetPrice remain separate so each can be dragged independently
    assert.equal(groups[2].rules.length, 1)
    assert.equal(groups[3].rules.length, 1)
    // Armed trailing_buy does not merge with armed trailing sell even at the same price
    assert.equal(groups[4].mode, 'trailing_buy')
    assert.equal(groups[4].rules.length, 1)

    // Invalid/zero stop prices never collapse into a bogus merged group
    const invalidGroups = groupCoincidentArmedTriggers(
      [
        { id: 'z1', mode: 'trailing', armed: true, targetPrice: 0, trailStopPrice: 0 },
        { id: 'z2', mode: 'trailing', armed: true, targetPrice: 0, trailStopPrice: 0 },
      ],
      r => r.id
    )
    assert.equal(invalidGroups.length, 2)
    assert.equal(invalidGroups[0].armed, false)

    // Updating one stop's trailPct moves it cleanly out of its old group into a matching/standalone group
    const afterTrailEdit = groupCoincidentArmedTriggers(
      rules.map(r => (r.id === 't2' ? { ...r, trailStopPrice: 47900.0 } : r)),
      r => r.id
    )
    assert.deepEqual(afterTrailEdit[0].rules.map(r => r.id), ['t1', 't3'])
    assert.deepEqual(afterTrailEdit[1].rules.map(r => r.id), ['t2', 't4'])
  })

  test('drops unsellable sub-qtyStep or sub-5-cent dust lots left behind after a full sell', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 48500,
      qtyStep: '0.000001',
      trades: [
        // Real Bybit case: 0.0019973982 bought (after 0.1% base fee), 0.001997 sold (floored to qtyStep) -> 0.0000003982 dust
        { id: 'b1', orderId: 'o1', type: 'BUY', price: 41966.84, qty: 0.0019973982, timestamp: 1000 },
        { id: 's1', orderId: 's1', type: 'SELL', price: 48502.5, qty: 0.001997, timestamp: 2000 },
        // Real open block remains visible
        { id: 'b2', orderId: 'o2', type: 'BUY', price: 47504, qty: 0.001998, timestamp: 3000 },
      ],
    })

    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].id, 'order-o2')
    assert.equal(blocks[0].entryPrice, 47504)
  })

  test('computeBlockOrderCoverage flags over-allocated trigger stacks while clamping visual bar to 100%', () => {
    const blocks = buildPriceLadderBlocks({
      currentPrice: 50800,
      trades: [
        { id: 'b1', orderId: 'o1', type: 'BUY', price: 47504, qty: 0.001998, timestamp: 1000 },
      ],
    })
    const blockId = blocks[0].id
    const cov = computeBlockOrderCoverage({
      blocks,
      orders: [],
      autoSellRules: {
        [blockId]: [1, 2, 3, 4].map(n => ({
          id: `trl-${n}`,
          blockId,
          mode: 'trailing',
          profitPct: 5 + n,
          trailPct: 1.5,
          qty: 0.001998,
          targetPrice: 50000 + n * 500,
          enabled: true,
          createdAt: n * 1000,
        })),
      },
    })[blockId]

    assert.equal(cov.isOverAllocated, true)
    assert.ok(Math.abs(cov.rawTriggerQty - 0.007992) < 1e-12)
    assert.ok(Math.abs(cov.rawCoveredPct - 400) < 1e-6)
    assert.equal(cov.coveredPct, 100)
    assert.equal(cov.freeQty, 0)
  })

  test('computeBlockOrderCoverage keeps orderLinkId Limit Sell on its owning block even when triggers already fill 100%', async () => {
    const { encodeBlockOrderLinkId } = await import('../utils/tradeMatchingEngine.ts')
    const blocks = buildPriceLadderBlocks({
      currentPrice: 50800,
      trades: [
        { id: 'b1', orderId: '1111111111', type: 'BUY', price: 47504, qty: 0.002, timestamp: 1000 },
        { id: 'b2', orderId: '2222222222', type: 'BUY', price: 48000, qty: 0.002, timestamp: 2000 },
      ],
    })
    const b1Id = 'order-1111111111'
    const b2Id = 'order-2222222222'
    const linkId = encodeBlockOrderLinkId([b1Id])

    const coverage = computeBlockOrderCoverage({
      blocks,
      orders: [
        // Priced close to b2, explicitly tagged via orderLinkId to b1 while b1 already has a 100% trigger
        { id: 'sell-lim-b1', type: 'SELL', price: 49500, qty: 0.002, orderLinkId: linkId },
      ],
      autoSellRules: {
        [b1Id]: [{
          id: 'trl-1',
          blockId: b1Id,
          mode: 'trailing',
          profitPct: 6,
          trailPct: 1.5,
          qty: 0.002,
          targetPrice: 50354,
          enabled: true,
          createdAt: 3000,
        }],
      },
    })

    // b1 owns both the tagged limit sell and the 100% trigger => 200% over-allocated
    assert.equal(coverage[b1Id].limitOrderQty, 0.002)
    assert.equal(coverage[b1Id].rawTriggerQty, 0.002)
    assert.ok(Math.abs(coverage[b1Id].rawCoveredPct - 200) < 1e-6)
    assert.equal(coverage[b1Id].isOverAllocated, true)
    assert.deepEqual(coverage[b1Id].linkedOrderIds, ['sell-lim-b1'])

    // Neighbor b2 must NOT inherit b1's tagged Limit Sell order
    assert.equal(coverage[b2Id].limitOrderQty, 0)
    assert.equal(coverage[b2Id].freeQty, 0.002)
    assert.equal(coverage[b2Id].isOverAllocated, false)

    // Duplicate single-lot blk_ Limit Sells on b1 BOTH stay on b1 (200%) without hijacking b2,
    // while an unmerged mrg_ order overflows its excess cleanly onto sibling b2
    const linkId2 = encodeBlockOrderLinkId([b1Id])
    const dupCov = computeBlockOrderCoverage({
      blocks,
      orders: [
        { id: 'lim-1', type: 'SELL', price: 49500, qty: 0.002, orderLinkId: linkId },
        { id: 'lim-2', type: 'SELL', price: 49600, qty: 0.002, orderLinkId: linkId2 },
      ],
    })
    assert.equal(dupCov[b1Id].limitOrderQty, 0.004)
    assert.ok(Math.abs(dupCov[b1Id].rawCoveredPct - 200) < 1e-6)
    assert.equal(dupCov[b1Id].isOverAllocated, true)
    assert.equal(dupCov[b2Id].limitOrderQty, 0)

    const mergedLink = encodeBlockOrderLinkId([b1Id, b2Id])
    const unmergedCov = computeBlockOrderCoverage({
      blocks,
      orders: [
        { id: 'lim-mrg', type: 'SELL', price: 49500, qty: 0.004, orderLinkId: mergedLink },
      ],
    })
    assert.equal(unmergedCov[b1Id].limitOrderQty, 0.002)
    assert.equal(unmergedCov[b2Id].limitOrderQty, 0.002)
    assert.equal(unmergedCov[b1Id].isOverAllocated, false)
    assert.equal(unmergedCov[b2Id].isOverAllocated, false)
  })

  test('floorQtyToStep handles floating-point multiples, scientific notation steps, and sub-step dust', async () => {
    const { floorQtyToStep, formatSignedCurrency, formatSignedPercent, trimFixed } = await import('../utils/numberFormat.ts')
    assert.equal(floorQtyToStep(0.0019986, '0.000001'), 0.001998)
    assert.equal(floorQtyToStep(0.3, '0.1'), 0.3)
    assert.equal(floorQtyToStep(0.019, '0.01'), 0.01)
    assert.equal(floorQtyToStep(0.0000004, '1e-6'), 0)
    assert.equal(floorQtyToStep(12.9, '1'), 12)
    assert.equal(trimFixed(-0.0000001, 2), '0')
    assert.equal(formatSignedCurrency(-0.001), '+0')
    assert.equal(formatSignedCurrency(Number.NaN), '+0')
    assert.equal(formatSignedPercent(-0.001, 1), '+0.0%')
    assert.equal(formatSignedPercent(Number.NaN, 1), '+0.0%')
  })

  test('planEmergencySellCancellations cancels only conflicting orders/triggers on partial sell and all on full sell', () => {
    const linkedOrders = [
      { id: 'lim-near', qty: 4, price: 65 },
      { id: 'lim-far', qty: 2, price: 72 },
    ]
    const activeTriggers = [
      { id: 'trl-armed', qty: 2, targetPrice: 63, armed: true },
      { id: 'trl-wait', qty: 1, targetPrice: 68, armed: false },
    ]

    // 1. Full sell (10/10) -> closes block, cancels ALL linked orders & active triggers
    const full = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 10,
      qtyStep: '0.01',
      linkedOrders,
      activeTriggers,
    })
    assert.equal(full.closesBlock, true)
    assert.deepEqual(full.orderIdsToCancel, ['lim-near', 'lim-far'])
    assert.deepEqual(full.triggerIdsToCancel, ['trl-armed', 'trl-wait'])
    assert.equal(full.cancelledLimitQty, 6)
    assert.equal(full.cancelledTriggerQty, 3)

    // 2. Partial sell within free qty (1 SOL free out of 10) -> cancels NOTHING
    const withinFree = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 1,
      qtyStep: '0.01',
      linkedOrders,
      activeTriggers,
    })
    assert.equal(withinFree.closesBlock, false)
    assert.deepEqual(withinFree.orderIdsToCancel, [])
    assert.deepEqual(withinFree.triggerIdsToCancel, [])

    // 3. Partial sell of 5 SOL (remaining = 5):
    //    - Limits (6) exceed remaining (5) -> cancels farthest limit (lim-far: 2) leaving lim-near (4)
    //    - Trigger budget = 5 - 4 = 1; Triggers (3) exceed 1 -> cancels unarmed trl-wait (1) then trl-armed (2)
    //      Actually after cancelling trl-wait (1), remaining triggers = 2 > 1 -> must also cancel trl-armed (2)
    const partial5 = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 5,
      qtyStep: '0.01',
      linkedOrders,
      activeTriggers,
    })
    assert.equal(partial5.closesBlock, false)
    assert.deepEqual(partial5.orderIdsToCancel, ['lim-far'])
    assert.deepEqual(partial5.triggerIdsToCancel, ['trl-wait', 'trl-armed'])
    assert.equal(partial5.cancelledLimitQty, 2)
    assert.equal(partial5.cancelledTriggerQty, 3)

    // 4. Partial sell of 2 SOL (remaining = 8):
    //    - Limits (6) <= 8 -> all limits stay!
    //    - Trigger budget = 8 - 6 = 2; Triggers (3) exceed 2 -> cancels ONLY unarmed trl-wait (1), keeping trl-armed (2)!
    const partial2 = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 2,
      qtyStep: '0.01',
      linkedOrders,
      activeTriggers,
    })
    assert.equal(partial2.closesBlock, false)
    assert.deepEqual(partial2.orderIdsToCancel, [])
    assert.deepEqual(partial2.triggerIdsToCancel, ['trl-wait'])
    assert.equal(partial2.cancelledTriggerQty, 1)

    // 5. Partial sell leaving sub-qtyStep dust closes the whole block and cancels everything
    const dustClose = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 9.995,
      qtyStep: '0.01',
      linkedOrders,
      activeTriggers,
    })
    assert.equal(dustClose.closesBlock, true)
    assert.deepEqual(dustClose.orderIdsToCancel, ['lim-near', 'lim-far'])
    assert.deepEqual(dustClose.triggerIdsToCancel, ['trl-armed', 'trl-wait'])

    // 6. Extreme edge cases: duplicate IDs, zero/NaN/negative qty, missing trigger id, floating-point drift (0.1 + 0.2)
    const zeroSell = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: 0,
      linkedOrders,
      activeTriggers,
    })
    assert.equal(zeroSell.closesBlock, false)
    assert.deepEqual(zeroSell.orderIdsToCancel, [])
    assert.deepEqual(zeroSell.triggerIdsToCancel, [])

    const nanSell = planEmergencySellCancellations({
      blockQty: 10,
      entryPrice: 60,
      sellQty: Number.NaN,
      linkedOrders,
      activeTriggers,
    })
    assert.deepEqual(nanSell.orderIdsToCancel, [])
    assert.deepEqual(nanSell.triggerIdsToCancel, [])

    const dupPlan = planEmergencySellCancellations({
      blockQty: 0.3,
      entryPrice: 50000,
      sellQty: 0.1,
      qtyStep: '0.01',
      linkedOrders: [
        { id: 'o1', qty: 0.1, price: 55000 },
        { id: 'o1', qty: 0.1, price: 55000 }, // duplicate ID must be ignored
        { id: '', qty: 0.1, price: 56000 },
        { id: 'o-zero', qty: 0, price: 57000 },
      ],
      activeTriggers: [
        { id: 't1', qty: 0.1, targetPrice: 54000, armed: false },
        { id: 't1', qty: 0.1, targetPrice: 54000, armed: false }, // duplicate ID must be ignored
        { id: undefined, qty: 0.1, targetPrice: 58000, armed: false },
      ],
    })
    // Remaining = 0.3 - 0.1 = 0.2; unique limit (0.1) + unique trigger (0.1) = 0.2 <= 0.2 (0.1+0.2 float drift safe!)
    assert.equal(dupPlan.closesBlock, false)
    assert.deepEqual(dupPlan.orderIdsToCancel, [])
    assert.deepEqual(dupPlan.triggerIdsToCancel, [])

    // 7. Property check across varied allocations (including over-allocated stacks):
    //    After cancellations, remaining limits + triggers NEVER exceed remaining block qty, and closesBlock cancels 100%.
    let seed = 42
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    for (let i = 0; i < 200; i++) {
      const blockQty = Number((0.01 + nextRand() * 100).toFixed(4))
      const sellQty = Number((0.001 + nextRand() * blockQty * 1.05).toFixed(4))
      const orders = Array.from({ length: Math.floor(nextRand() * 4) }, (_, idx) => ({
        id: `ord-${idx}`,
        qty: Number((0.001 + nextRand() * blockQty * 0.7).toFixed(4)),
        price: 50 + idx * 5 + nextRand() * 3,
      }))
      const triggers = Array.from({ length: Math.floor(nextRand() * 4) }, (_, idx) => ({
        id: `trg-${idx}`,
        qty: Number((0.001 + nextRand() * blockQty * 0.7).toFixed(4)),
        targetPrice: 52 + idx * 4 + nextRand() * 2,
        armed: nextRand() > 0.5,
      }))

      const plan = planEmergencySellCancellations({
        blockQty,
        entryPrice: 50,
        sellQty,
        qtyStep: '0.0001',
        linkedOrders: orders,
        activeTriggers: triggers,
      })

      assert.equal(new Set(plan.orderIdsToCancel).size, plan.orderIdsToCancel.length)
      assert.equal(new Set(plan.triggerIdsToCancel).size, plan.triggerIdsToCancel.length)

      const cancelledOrders = new Set(plan.orderIdsToCancel)
      const cancelledTriggers = new Set(plan.triggerIdsToCancel)
      const remainingLimitQty = orders.filter(o => !cancelledOrders.has(o.id)).reduce((s, o) => s + o.qty, 0)
      const remainingTriggerQty = triggers.filter(t => !cancelledTriggers.has(t.id)).reduce((s, t) => s + t.qty, 0)
      const remainingAfterSell = Math.max(0, blockQty - sellQty)
      const tol = Math.max(1e-8, blockQty * 1e-9)

      if (plan.closesBlock) {
        assert.equal(remainingLimitQty, 0)
        assert.equal(remainingTriggerQty, 0)
      } else {
        assert.ok(remainingLimitQty <= remainingAfterSell + tol)
        assert.ok(remainingLimitQty + remainingTriggerQty <= remainingAfterSell + tol)
      }
    }

    // 8. Shared untagged Limit Sell order spanning two blocks:
    //    Block A (10 SOL) has 5 SOL allocated from shared 10-SOL order + 5 SOL free.
    //    Partial sell of 2 SOL fits inside free volume (remaining 8 >= 5) -> keeps shared order!
    //    Partial sell of 6 SOL exceeds free volume (remaining 4 < 5) -> cancels shared order and unlocks full 10 SOL!
    const sharedBlocks = buildPriceLadderBlocks({
      currentPrice: 62,
      trades: [
        { id: 'bA', orderId: 'oA', type: 'BUY', price: 60, qty: 10, timestamp: 1000 },
        { id: 'bB', orderId: 'oB', type: 'BUY', price: 61, qty: 5, timestamp: 2000 },
      ],
    })
    const sharedCov = computeBlockOrderCoverage({
      blocks: sharedBlocks,
      orders: [{ id: 'ord-shared', type: 'SELL', price: 68, qty: 10 }],
    })
    const blockA = sharedBlocks.find(b => b.id === 'order-oA')
    assert.ok(blockA)
    assert.equal(sharedCov[blockA.id].linkedOrderAllocations['ord-shared'], 5)

    const keepShared = planEmergencySellCancellations({
      blockQty: blockA.qty,
      entryPrice: blockA.entryPrice,
      sellQty: 2,
      qtyStep: '0.01',
      linkedOrders: [{ id: 'ord-shared', qty: 10, allocatedQty: sharedCov[blockA.id].linkedOrderAllocations['ord-shared'], price: 68 }],
    })
    assert.deepEqual(keepShared.orderIdsToCancel, [])
    assert.equal(keepShared.cancelledLimitQty, 0)

    const cancelShared = planEmergencySellCancellations({
      blockQty: blockA.qty,
      entryPrice: blockA.entryPrice,
      sellQty: 6,
      qtyStep: '0.01',
      linkedOrders: [{ id: 'ord-shared', qty: 10, allocatedQty: sharedCov[blockA.id].linkedOrderAllocations['ord-shared'], price: 68 }],
    })
    assert.deepEqual(cancelShared.orderIdsToCancel, ['ord-shared'])
    assert.equal(cancelShared.cancelledLimitQty, 10)
  })
})

test('regrouping keeps the lot already used by a separate limit out of the merged allocation', () => {
  const trades = ['A', 'B', 'C'].map((id, i) => ({
    id, orderId: id, type: 'BUY', qty: 1, price: 100 + i, timestamp: 1000 + i,
  }))
  const orders = [
    { id: 'group', type: 'SELL', price: 110, qty: 1, sourceOrderIds: ['order-A', 'order-B'], orderLinkId: 'mrg_A_first' },
    { id: 'single', type: 'SELL', price: 120, qty: 1, orderLinkId: 'blk_A_second' },
  ]
  for (const mergedGroups of [[], [{ id: 'merge-ac', sourceOrderIds: ['order-A', 'order-C'] }]]) {
    const blocks = buildPriceLadderBlocks({ currentPrice: 105, trades, mergedGroups })
    const coverage = computeBlockOrderCoverage({ blocks, orders })
    assert.equal(coverage['order-B'].freeQty, 0)
    assert.deepEqual(coverage['order-B'].linkedOrderIds, ['group'])
    assert.equal(coverage[mergedGroups.length ? 'merge-ac' : 'order-C'].freeQty, 1)
  }
})

test('buildPriceLadderBlocks marks manual, bot, and mixed buyOrigin and preserves it across live price updates', () => {
  const trades = [
    { id: '1', orderId: 'man1', orderLinkId: '179545580001', type: 'BUY', price: 100, qty: 1, timestamp: 1000 },
    { id: '2', orderId: 'bot1', orderLinkId: 'tb_deadbeef', type: 'BUY', price: 95, qty: 1, timestamp: 2000 },
    { id: '3', orderId: 'bot2', orderLinkId: 'tbuy_legacy', type: 'BUY', price: 90, qty: 1, timestamp: 3000 },
    { id: '4', orderId: 'man2', orderLinkId: '2de06b2c-1111-2222-3333-444455556666', type: 'BUY', price: 85, qty: 1, timestamp: 4000 },
  ]
  const blocks = buildPriceLadderBlocks({
    currentPrice: 102,
    trades,
    mergedGroups: [
      { id: 'merge-mixed', sourceOrderIds: ['order-bot2', 'order-man2'], createdAt: 5000 },
    ],
  })
  assert.equal(blocks.find(b => b.id === 'order-man1')?.buyOrigin, 'manual')
  assert.equal(blocks.find(b => b.id === 'order-bot1')?.buyOrigin, 'bot')
  assert.equal(blocks.find(b => b.id === 'merge-mixed')?.buyOrigin, 'mixed')

  const updated = applyLivePriceToBlocks(blocks, 105)
  assert.equal(updated.find(b => b.id === 'order-bot1')?.buyOrigin, 'bot')
  assert.equal(updated.find(b => b.id === 'merge-mixed')?.buyOrigin, 'mixed')
})

test('computeCategoryRebalancePlan distributes proportionally with shrink-first ordering and $5 minimum water-filling', () => {
  const rules = { qtyStep: '0.001', minOrderQty: 0.001, minOrderAmt: 5, maxOrderQty: 100, maxOrderAmt: 100000 }

  // 1. Shift LIM 60% -> 30% and TRL 40% -> 70% on a 1.0 ETH @ $1000 block -> LIM decrease runs BEFORE TRL increase
  const shiftToTrl = computeCategoryRebalancePlan({
    blockQty: 1,
    livePrice: 1000,
    rules,
    categories: [
      { key: 'limit', targetQty: 0.3, legs: [{ id: 'lim-1', kind: 'limit', qty: 0.6, price: 1050, floorPrice: 1050 }] },
      { key: 'trailing', targetQty: 0.7, legs: [{ id: 'trl-1', kind: 'trigger', qty: 0.4, price: 1080, floorPrice: 1060 }] },
    ],
  })
  assert.equal(shiftToTrl.valid, true)
  assert.equal(shiftToTrl.operations.length, 2)
  assert.equal(shiftToTrl.operations[0].id, 'lim-1')
  assert.equal(shiftToTrl.operations[0].direction, 'decrease')
  assert.equal(shiftToTrl.operations[0].newQty, 0.3)
  assert.equal(shiftToTrl.operations[1].id, 'trl-1')
  assert.equal(shiftToTrl.operations[1].direction, 'increase')
  assert.equal(shiftToTrl.operations[1].newQty, 0.7)

  // 2. Multi-leg category water-filling keeps small leg >= $5 when total category qty >= sum of leg minimums
  const multiLeg = computeCategoryRebalancePlan({
    blockQty: 0.1,
    livePrice: 1000,
    rules,
    categories: [
      {
        key: 'limit',
        targetQty: 0.012, // $12 total across 2 legs: each needs >= 0.005 ($5)
        legs: [
          { id: 'lim-big', kind: 'limit', qty: 0.04, price: 1000, floorPrice: 1000 },
          { id: 'lim-small', kind: 'limit', qty: 0.01, price: 1000, floorPrice: 1000 },
        ],
      },
    ],
  })
  assert.equal(multiLeg.valid, true)
  assert.ok(multiLeg.legsById['lim-small'].newQty >= 0.005)
  assert.ok(multiLeg.legsById['lim-big'].newQty >= 0.005)
  assert.ok(Math.abs(multiLeg.legsById['lim-big'].newQty + multiLeg.legsById['lim-small'].newQty - 0.012) < 1e-9)

  // 3. Rejects target below $5 leg minimum or total > blockQty
  const belowMin = computeCategoryRebalancePlan({
    blockQty: 1,
    livePrice: 1000,
    rules,
    categories: [
      { key: 'limit', targetQty: 0.002, legs: [{ id: 'lim-1', kind: 'limit', qty: 0.5, price: 1000, floorPrice: 1000 }] },
    ],
  })
  assert.equal(belowMin.valid, false)
  assert.match(belowMin.error, /минимум/)

  const overBlock = computeCategoryRebalancePlan({
    blockQty: 0.5,
    livePrice: 1000,
    rules,
    categories: [
      { key: 'limit', targetQty: 0.3, legs: [{ id: 'lim-1', kind: 'limit', qty: 0.2, price: 1000, floorPrice: 1000 }] },
      { key: 'trailing', targetQty: 0.3, legs: [{ id: 'trl-1', kind: 'trigger', qty: 0.2, price: 1050, floorPrice: 1030 }] },
    ],
  })
  assert.equal(overBlock.valid, false)
  assert.match(overBlock.error, /превышает объём блока/)
})

test('computeAxisCollapseMeta conserves total weights and assigns collapsed items to nearest surviving pill', () => {
  const meta = computeAxisCollapseMeta([
    { id: 't1', yPx: 100, priority: 2, weight: 2 },
    { id: 't2', yPx: 118, priority: 2, weight: 1 },
    { id: 't3', yPx: 114, priority: 2, weight: 1 }, // closer to t2 (dist 4) than t1 (dist 14)
    { id: 't4', yPx: 102, priority: 0, weight: 1 }, // priority 0 (dragging) wins over t1/t3
  ], 15)

  assert.equal(meta.t4.showAxis, true)
  assert.equal(meta.t1.showAxis, false) // absorbed by t4 (dist 2)
  assert.equal(meta.t2.showAxis, true) // dist 16 from t4 -> survives
  assert.equal(meta.t3.showAxis, false) // dist 4 from t2 < dist 12 from t4 -> absorbed by t2
  assert.equal(meta.t4.axisCount, 3) // t4(1) + t1(2)
  assert.equal(meta.t2.axisCount, 2) // t2(1) + t3(1)
  assert.deepEqual(meta.t4.collapsedIds, ['t1'])
  assert.deepEqual(meta.t2.collapsedIds, ['t3'])
  // Total conservation check
  const totalVisible = Object.values(meta).filter(m => m.showAxis).reduce((s, m) => s + m.axisCount, 0)
  assert.equal(totalVisible, 5)

  // Distinct buckets (e.g. BUY vs SELL) never collapse into each other even at identical Y
  const split = computeAxisCollapseMeta([
    { id: 'sell-1', yPx: 100, bucket: 'sell' },
    { id: 'sell-2', yPx: 104, bucket: 'sell' },
    { id: 'buy-1', yPx: 102, bucket: 'buy' },
  ], 15)
  assert.equal(split['sell-1'].showAxis, true)
  assert.equal(split['sell-1'].axisCount, 2)
  assert.equal(split['sell-2'].showAxis, false)
  assert.equal(split['buy-1'].showAxis, true)
  assert.equal(split['buy-1'].axisCount, 1)
})

test('validateLimitToMarketConversion validates qty/minNotional/maxMarketQty and Buy quote budget before cancel', () => {
  const rules = {
    qtyStep: '0.01',
    minOrderQty: 0.05,
    maxOrderQty: 100,
    maxMarketOrderQty: 10,
    minOrderAmt: 5,
    maxOrderAmt: 5000,
  }

  // Valid sell floors qty to step
  const sellOk = validateLimitToMarketConversion({
    side: 'SELL',
    orderQty: 1.239,
    orderPrice: 65,
    livePrice: 60,
    rules,
  })
  assert.equal(sellOk.ok, true)
  if (sellOk.ok) {
    assert.equal(sellOk.qty, 1.23)
    assert.ok(Math.abs(sellOk.estimatedUsd - 73.8) < 1e-9)
  }

  // Rejects dust notional at livePrice (< $5)
  const dustSell = validateLimitToMarketConversion({
    side: 'SELL',
    orderQty: 0.08,
    orderPrice: 70,
    livePrice: 50, // 0.08 * 50 = $4 < $5
    rules,
  })
  assert.equal(dustSell.ok, false)
  if (!dustSell.ok) assert.match(dustSell.error, /минимум/)

  // Rejects qty above maxMarketOrderQty (10) even when below limit maxOrderQty (100)
  const overMaxMarket = validateLimitToMarketConversion({
    side: 'SELL',
    orderQty: 15,
    orderPrice: 60,
    livePrice: 60,
    rules,
  })
  assert.equal(overMaxMarket.ok, false)
  if (!overMaxMarket.ok) assert.match(overMaxMarket.error, /лимит маркет/)

  // Buy above limit price succeeds when free USDT + unlocked limit USDT covers market cost + 0.5% buffer
  const buyOk = validateLimitToMarketConversion({
    side: 'BUY',
    orderQty: 1,
    orderPrice: 58,
    livePrice: 60, // needs 60 * 1.005 = 60.30; unlocked 58 + free 5 = 63 >= 60.30
    rules,
    availableQuoteBalance: 5,
  })
  assert.equal(buyOk.ok, true)

  // Buy above limit price fails cleanly BEFORE cancel if free USDT + unlocked limit USDT is insufficient
  const buyShort = validateLimitToMarketConversion({
    side: 'BUY',
    orderQty: 1,
    orderPrice: 58,
    livePrice: 62, // needs 62.31; unlocked 58 + free 1 = 59 < 62.31
    rules,
    availableQuoteBalance: 1,
  })
  assert.equal(buyShort.ok, false)
  if (!buyShort.ok) assert.match(buyShort.error, /Недостаточно/)
})

test('getUnsyncedExpectedExecutions detects missing fills, cumulative partial-fill lag, and Spot Buy base-fee deductions', () => {
  const trades = [
    { orderId: 'sell-1', qty: 0.4 },
    { orderId: 'sell-1', qty: 0.2 }, // two chunks summing to 0.6
    { orderId: 'buy-1', qty: 99.9 }, // 100 bought minus 0.1% base fee
  ]

  // Missing orderId stays unsynced so client retries force-fetch
  const missing = getUnsyncedExpectedExecutions(trades, [
    { orderId: 'sell-2', side: 'SELL', minQty: 0.5 },
  ])
  assert.deepEqual(missing.map(x => x.orderId), ['sell-2'])

  // Multi-chunk sell matching expected cumulative qty is synced
  assert.deepEqual(
    getUnsyncedExpectedExecutions(trades, [{ orderId: 'sell-1', side: 'SELL', minQty: 0.6 }]),
    []
  )

  // Second partial fill raising cumulative qty above observed chunks stays unsynced
  const partialLag = getUnsyncedExpectedExecutions(trades, [
    { orderId: 'sell-1', side: 'SELL', minQty: 0.85 },
  ])
  assert.deepEqual(partialLag.map(x => x.orderId), ['sell-1'])

  // Spot Buy tolerates base-coin fee deduction (~0.1%), while Spot Sell stays strict (0.999)
  assert.deepEqual(
    getUnsyncedExpectedExecutions(trades, [{ orderId: 'buy-1', side: 'BUY', minQty: 100 }]),
    []
  )
  assert.deepEqual(
    getUnsyncedExpectedExecutions(
      [{ orderId: 'sell-short', qty: 99.5 }],
      [{ orderId: 'sell-short', side: 'SELL', minQty: 100 }]
    ).map(x => x.orderId),
    ['sell-short']
  )

  // Presence-only check (minQty omitted) succeeds once any positive fill arrives; empty orderId ignored
  assert.deepEqual(
    getUnsyncedExpectedExecutions(trades, [{ orderId: 'sell-1' }, { orderId: '' }]),
    []
  )
  assert.deepEqual(
    getUnsyncedExpectedExecutions([{ orderId: 'zero-1', qty: 0 }], [{ orderId: 'zero-1' }]).map(x => x.orderId),
    ['zero-1']
  )

  // Empty expected list returns empty
  assert.deepEqual(getUnsyncedExpectedExecutions(trades, []), [])
})
