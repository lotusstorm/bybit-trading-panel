import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  computeUpdatedTrailPctRule,
  createTriggerId,
  evaluateTriggerRule,
  getBlockSellOverAllocationError,
  getTriggerEditConflict,
  isBuyTriggerRule,
  isDuplicateOrderLinkError,
  isQuoteBuyTrigger,
  isTransientExecutionError,
  reconcileSiblingSellTriggersAfterExecution,
} from '../utils/autoTriggerMath.ts'

describe('server auto-trigger and trailing math', () => {
  const baseRule = {
    id: 'BTC/USDT::b1',
    pair: 'BTC/USDT',
    symbol: 'BTCUSDT',
    blockId: 'b1',
    sourceOrderIds: ['order-1'],
    mode: 'auto',
    entryPrice: 100,
    qty: 2,
    profitPct: 5,
    targetPrice: 105,
    trailPct: 0,
    armed: false,
    highWater: 0,
    trailStopPrice: 0,
    status: 'active',
    createdAt: 1000,
    updatedAt: 1000,
  }

  test('auto mode triggers immediately once price reaches targetPrice', () => {
    const r1 = evaluateTriggerRule(baseRule, 104.9, 2000)
    assert.equal(r1.shouldExecute, false)

    const r2 = evaluateTriggerRule(baseRule, 105.0, 3000)
    assert.equal(r2.shouldExecute, true)
  })

  test('trailing mode arms at target, ratchets highWater up, and executes on pullback', () => {
    const trailingRule = {
      ...baseRule,
      mode: 'trailing',
      trailPct: 2,
    }

    // Below activation -> stays unarmed
    const step1 = evaluateTriggerRule(trailingRule, 104, 2000)
    assert.equal(step1.rule.armed, false)
    assert.equal(step1.shouldExecute, false)

    // Hits +5% -> arms at 105, trailStop = 105 * 0.98 = 102.9
    const step2 = evaluateTriggerRule(step1.rule, 105, 3000)
    assert.equal(step2.changed, true)
    assert.equal(step2.rule.armed, true)
    assert.equal(step2.rule.highWater, 105)
    assert.ok(Math.abs(step2.rule.trailStopPrice - 102.9) < 1e-9)
    assert.equal(step2.shouldExecute, false)

    // Price rallies to 120 -> highWater = 120, trailStop = 117.6
    const step3 = evaluateTriggerRule(step2.rule, 120, 4000)
    assert.equal(step3.changed, true)
    assert.equal(step3.rule.highWater, 120)
    assert.ok(Math.abs(step3.rule.trailStopPrice - 117.6) < 1e-9)
    assert.equal(step3.shouldExecute, false)

    // Small dip to 118 -> still above trailStop (117.6)
    const step4 = evaluateTriggerRule(step3.rule, 118, 5000)
    assert.equal(step4.shouldExecute, false)
    assert.equal(step4.rule.highWater, 120)

    // Pullback hits 117.5 -> executes market sell!
    const step5 = evaluateTriggerRule(step4.rule, 117.5, 6000)
    assert.equal(step5.shouldExecute, true)

    // Corrupted persisted armed trailing sell with trailStopPrice=0 and livePrice < highWater self-heals instead of stalling
    const healedSell = evaluateTriggerRule(
      { ...trailingRule, armed: true, highWater: 110, trailStopPrice: 0 },
      100,
      7000
    )
    assert.equal(healedSell.changed, true)
    assert.equal(healedSell.rule.highWater, 110)
    assert.ok(Math.abs(healedSell.rule.trailStopPrice - 110 * 0.98) < 1e-9)
  })

  test('trailing_buy mode arms on drop <= target, ratchets lowWater down, and executes on bounce up', () => {
    const buyRule = {
      ...baseRule,
      id: 'SOL/USDT::buy_trailing::trailing_buy::1',
      side: 'buy',
      mode: 'trailing_buy',
      blockId: 'buy_trailing',
      sourceOrderIds: [],
      entryPrice: 55,
      targetPrice: 55,
      qty: 0,
      quoteAmount: 100,
      profitPct: 0,
      trailPct: 2,
      lowWater: 0,
    }

    // Above activation (56 > 55) -> stays unarmed
    const step1 = evaluateTriggerRule(buyRule, 56, 2000)
    assert.equal(step1.rule.armed, false)
    assert.equal(step1.shouldExecute, false)

    // Drops to 55 -> arms at lowWater 55, trailStop = 55 * 1.02 = 56.1
    const step2 = evaluateTriggerRule(step1.rule, 55, 3000)
    assert.equal(step2.changed, true)
    assert.equal(step2.rule.armed, true)
    assert.equal(step2.rule.lowWater, 55)
    assert.ok(Math.abs(step2.rule.trailStopPrice - 56.1) < 1e-9)
    assert.equal(step2.shouldExecute, false)

    // Keeps falling to 50 -> lowWater ratchets down to 50, trailStop = 50 * 1.02 = 51
    const step3 = evaluateTriggerRule(step2.rule, 50, 4000)
    assert.equal(step3.changed, true)
    assert.equal(step3.rule.lowWater, 50)
    assert.ok(Math.abs(step3.rule.trailStopPrice - 51) < 1e-9)
    assert.equal(step3.shouldExecute, false)

    // Small bounce to 50.8 -> still below trailStop (51)
    const step4 = evaluateTriggerRule(step3.rule, 50.8, 5000)
    assert.equal(step4.shouldExecute, false)
    assert.equal(step4.rule.lowWater, 50)

    // Reversal hits 51.0 -> executes market buy!
    const step5 = evaluateTriggerRule(step4.rule, 51.0, 6000)
    assert.equal(step5.shouldExecute, true)
  })

  test('trailing_buy arms immediately on first tick when activation >= livePrice', () => {
    const buyRule = {
      ...baseRule,
      side: 'buy',
      mode: 'trailing_buy',
      entryPrice: 60,
      targetPrice: 60,
      qty: 0,
      quoteAmount: 50,
      profitPct: 0,
      trailPct: 1.5,
      lowWater: 0,
    }
    const armed = evaluateTriggerRule(buyRule, 59.5, 2000)
    assert.equal(armed.changed, true)
    assert.equal(armed.rule.armed, true)
    assert.equal(armed.rule.lowWater, 59.5)
    assert.ok(Math.abs(armed.rule.trailStopPrice - 59.5 * 1.015) < 1e-9)
    assert.equal(armed.shouldExecute, false)
    assert.equal(isBuyTriggerRule(buyRule), true)
    assert.equal(isQuoteBuyTrigger(buyRule), true)
    assert.equal(isQuoteBuyTrigger({ ...buyRule, qty: 1, quoteAmount: undefined }), false)
    assert.equal(isBuyTriggerRule(baseRule), false)
    assert.equal(isQuoteBuyTrigger(baseRule), false)

    // Finished rules must never fire again
    const finished = evaluateTriggerRule({ ...armed.rule, status: 'triggered' }, 100, 3000)
    assert.equal(finished.shouldExecute, false)
    assert.equal(finished.changed, false)

    // Corrupted persisted armed trailing_buy with trailStopPrice=0 self-heals instead of stalling forever
    const healed = evaluateTriggerRule(
      { ...buyRule, armed: true, lowWater: 0, trailStopPrice: 0 },
      62,
      4000
    )
    assert.equal(healed.changed, true)
    assert.equal(healed.rule.lowWater, 60)
    assert.ok(Math.abs(healed.rule.trailStopPrice - 60 * 1.015) < 1e-9)
  })

  test('createTriggerId generates distinct IDs so Auto and Trailing legs coexist on the same block', () => {
    const idAuto = createTriggerId('SOL/USDT', 'order-1', 'auto')
    const idTrail = createTriggerId('SOL/USDT', 'order-1', 'trailing')
    assert.notEqual(idAuto, idTrail)
    assert.ok(idAuto.startsWith('SOL/USDT::order-1::auto::'))
    assert.ok(idTrail.startsWith('SOL/USDT::order-1::trailing::'))
  })

  test('isTransientExecutionError retries network/rate-limit glitches but fails fast on balance/auth errors', () => {
    assert.equal(isTransientExecutionError('Bybit HTTP 502 Bad Gateway'), true)
    assert.equal(isTransientExecutionError('Bybit HTTP 429 Too Many Requests'), true)
    assert.equal(isTransientExecutionError('10006: Too many visits'), true)
    assert.equal(isTransientExecutionError('fetch failed: ECONNRESET'), true)
    assert.equal(isTransientExecutionError('The operation was aborted due to timeout'), true)

    assert.equal(isTransientExecutionError('170131: Insufficient balance'), false)
    assert.equal(isTransientExecutionError('110072: OrderLinkedID is duplicate'), false)
    assert.equal(isTransientExecutionError('10005: Invalid API-key, IP, or permissions for action.'), false)
    assert.equal(isTransientExecutionError('qty is too small for Bybit step 0.01'), false)
    assert.equal(isTransientExecutionError(''), false)

    assert.equal(isDuplicateOrderLinkError('110072: OrderLinkedID is duplicate'), true)
    assert.equal(isDuplicateOrderLinkError('Duplicate clientOrderId rejected'), true)
    assert.equal(isDuplicateOrderLinkError('170131: Insufficient balance'), false)
    assert.equal(isDuplicateOrderLinkError(''), false)
  })

  test('getTriggerEditConflict blocks editing armed, finished, or deleted triggers', () => {
    assert.equal(getTriggerEditConflict({ status: 'active', armed: false }), null)
    assert.ok(getTriggerEditConflict({ status: 'active', armed: true }))
    assert.ok(getTriggerEditConflict({ status: 'triggered', armed: true }))
    assert.ok(getTriggerEditConflict({ status: 'failed', armed: false }))
    assert.ok(getTriggerEditConflict(null))
  })

  test('getBlockSellOverAllocationError blocks stacking triggers beyond block volume while allowing valid splits and edits', () => {
    const active = [
      { ...baseRule, id: 'r1', pair: 'BTC/USDT', blockId: 'b1', qty: 0.001, status: 'active' },
      { ...baseRule, id: 'r2', pair: 'BTC/USDT', blockId: 'b2', qty: 0.002, status: 'active' },
    ]

    // 0.001 + 0.001 === 0.002 -> allowed (50% + 50% split)
    assert.equal(
      getBlockSellOverAllocationError(active, {
        pair: 'BTC/USDT',
        blockId: 'b1',
        newQty: 0.001,
        blockQty: 0.002,
      }),
      null
    )

    // 0.001 + 0.0015 > 0.002 -> blocked
    assert.ok(
      getBlockSellOverAllocationError(active, {
        pair: 'BTC/USDT',
        blockId: 'b1',
        newQty: 0.0015,
        blockQty: 0.002,
      })
    )

    // Editing r1 itself (excluding its own id) to 0.002 -> allowed
    assert.equal(
      getBlockSellOverAllocationError(active, {
        pair: 'BTC/USDT',
        blockId: 'b1',
        excludeRuleId: 'r1',
        newQty: 0.002,
        blockQty: 0.002,
      }),
      null
    )

    // Even if caller omits blockQty, cap is inferred from existing active siblings that recorded blockQty
    const activeWithCap = [
      { ...baseRule, id: 'r1', pair: 'BTC/USDT', blockId: 'b1', qty: 0.0015, blockQty: 0.002, status: 'active' },
    ]
    assert.ok(
      getBlockSellOverAllocationError(activeWithCap, {
        pair: 'BTC/USDT',
        blockId: 'b1',
        newQty: 0.001,
      })
    )
  })

  test('reconcileSiblingSellTriggersAfterExecution cancels duplicate 100% legacy triggers and preserves valid splits', () => {
    // 1. Exact over-allocated legacy case (4 x 0.001998 BTC on one block without blockQty)
    const legacy4 = [1, 2, 3, 4].map(n => ({
      ...baseRule,
      id: `BTC/USDT::47504::trailing::${n}`,
      pair: 'BTC/USDT',
      blockId: 'order-47504',
      mode: 'trailing',
      qty: 0.001998,
      armed: n === 2 || n === 4,
      createdAt: n * 1000,
    }))
    const unrelated = {
      ...baseRule,
      id: 'BTC/USDT::other::trailing::9',
      pair: 'BTC/USDT',
      blockId: 'order-other',
      mode: 'trailing',
      qty: 0.002,
    }
    const executedLegacy = { ...legacy4[3], status: 'triggered' }
    const recLegacy = reconcileSiblingSellTriggersAfterExecution(executedLegacy, [...legacy4.slice(0, 3), unrelated])
    assert.deepEqual(recLegacy.toCancelIds.toSorted(), [legacy4[0].id, legacy4[1].id, legacy4[2].id].toSorted())
    assert.equal(recLegacy.toUpdate.length, 0)

    // 2. Legitimate 50% + 50% split (blockQty = 0.004): executing Leg 1 leaves Leg 2 intact with updated cap 0.002
    const leg1 = { ...baseRule, id: 'split-1', blockId: 'b-split', qty: 0.002, blockQty: 0.004, status: 'triggered' }
    const leg2 = { ...baseRule, id: 'split-2', blockId: 'b-split', qty: 0.002, blockQty: 0.004, status: 'active' }
    const recSplit = reconcileSiblingSellTriggersAfterExecution(leg1, [leg2], { now: 9999 })
    assert.equal(recSplit.toCancelIds.length, 0)
    assert.equal(recSplit.toUpdate.length, 1)
    assert.equal(recSplit.toUpdate[0].qty, 0.002)
    assert.equal(recSplit.toUpdate[0].blockQty, 0.002)

    // 3. Partial over-allocation (6 + 7 on blockQty 10): executing 6 trims sibling from 7 -> 4
    const p1 = { ...baseRule, id: 'p-1', blockId: 'b-part', qty: 6, blockQty: 10, status: 'triggered' }
    const p2 = { ...baseRule, id: 'p-2', blockId: 'b-part', qty: 7, blockQty: 10, status: 'active', targetPrice: 105 }
    const recTrim = reconcileSiblingSellTriggersAfterExecution(p1, [p2], { minOrderQty: 1, minOrderAmt: 5, now: 8888 })
    assert.equal(recTrim.toCancelIds.length, 0)
    assert.equal(recTrim.toUpdate.length, 1)
    assert.equal(recTrim.toUpdate[0].qty, 4)
    assert.equal(recTrim.toUpdate[0].blockQty, 4)

    // 4. Trimmed remainder below minOrderAmt ($5) gets cancelled instead of leaving dead dust trigger
    const tiny1 = { ...baseRule, id: 't-1', blockId: 'b-tiny', qty: 9.99, blockQty: 10, status: 'triggered' }
    const tiny2 = { ...baseRule, id: 't-2', blockId: 'b-tiny', qty: 5, blockQty: 10, status: 'active', targetPrice: 100 }
    const recDust = reconcileSiblingSellTriggersAfterExecution(tiny1, [tiny2], { minOrderQty: 0.001, minOrderAmt: 5 })
    assert.deepEqual(recDust.toCancelIds, ['t-2'])
    assert.equal(recDust.toUpdate.length, 0)

    // 5. Trimmed remainder below exchange qtyStep gets cancelled even when minOrderQty/minOrderAmt are 0
    const step1 = { ...baseRule, id: 's-1', blockId: 'b-step', qty: 0.001999, blockQty: 0.0019994, status: 'triggered' }
    const step2 = { ...baseRule, id: 's-2', blockId: 'b-step', qty: 0.001, blockQty: 0.0019994, status: 'active', targetPrice: 50000 }
    const recStepDust = reconcileSiblingSellTriggersAfterExecution(step1, [step2], { qtyStep: '0.000001' })
    assert.deepEqual(recStepDust.toCancelIds, ['s-2'])
    assert.equal(recStepDust.toUpdate.length, 0)

    // 6. Trimmed remainder that exceeds $5 BEFORE qtyStep floor (0.019 * 400 = $7.60)
    //    but drops below $5 AFTER qtyStep='0.01' floor (0.01 * 400 = $4.00) must be cancelled upfront!
    const floor1 = { ...baseRule, id: 'f-1', blockId: 'b-floor', qty: 0.081, blockQty: 0.1, status: 'triggered' }
    const floor2 = { ...baseRule, id: 'f-2', blockId: 'b-floor', qty: 0.05, blockQty: 0.1, status: 'active', targetPrice: 400 }
    const recFlooredMin = reconcileSiblingSellTriggersAfterExecution(floor1, [floor2], {
      qtyStep: '0.01',
      minOrderQty: 0.01,
      minOrderAmt: 5,
    })
    assert.deepEqual(recFlooredMin.toCancelIds, ['f-2'])
    assert.equal(recFlooredMin.toUpdate.length, 0)
  })

  test('computeUpdatedTrailPctRule updates unarmed and armed TRL rules safely and blocks instant-trigger crossings', () => {
    const unarmedSell = {
      ...baseRule,
      id: 'BTC/USDT::b1::trailing::1',
      mode: 'trailing',
      trailPct: 1.5,
      armed: false,
      highWater: 0,
      trailStopPrice: 0,
    }
    const u1 = computeUpdatedTrailPctRule(unarmedSell, 2.5, { now: 5000 })
    assert.equal(u1.ok, true)
    if (u1.ok) {
      assert.equal(u1.rule.trailPct, 2.5)
      assert.equal(u1.rule.armed, false)
      assert.equal(u1.rule.trailStopPrice, 0)
      assert.equal(u1.rule.updatedAt, 5000)
    }

    // Armed trailing sell: highWater=120, livePrice=119 (drawdown 0.833%)
    const armedSell = {
      ...unarmedSell,
      armed: true,
      highWater: 120,
      trailStopPrice: 118.2,
    }
    // Widen to 3% -> stop = 120 * 0.97 = 116.4 (< 119) -> allowed
    const widened = computeUpdatedTrailPctRule(armedSell, 3, { livePrice: 119, now: 6000 })
    assert.equal(widened.ok, true)
    if (widened.ok) {
      assert.equal(widened.rule.armed, true)
      assert.equal(widened.rule.highWater, 120)
      assert.equal(widened.rule.trailPct, 3)
      assert.ok(Math.abs(widened.rule.trailStopPrice - 116.4) < 1e-9)
    }

    // Tighten to 0.5% -> stop = 120 * 0.995 = 119.4 >= 119 -> blocked with safe min hint
    const tooTight = computeUpdatedTrailPctRule(armedSell, 0.5, { livePrice: 119, now: 6100 })
    assert.equal(tooTight.ok, false)
    if (!tooTight.ok) {
      assert.equal(tooTight.statusCode, 400)
      assert.ok((tooTight.minSafeTrailPct ?? 0) >= 0.9)
    }

    // If livePrice just hit a new high (125 > 120), highWater ratchets to 125
    const freshHigh = computeUpdatedTrailPctRule(armedSell, 2, { livePrice: 125, now: 6200 })
    assert.equal(freshHigh.ok, true)
    if (freshHigh.ok) {
      assert.equal(freshHigh.rule.highWater, 125)
      assert.ok(Math.abs(freshHigh.rule.trailStopPrice - 122.5) < 1e-9)
    }

    // Armed trailing_buy: lowWater=50, livePrice=50.5 (bounce 1.0%)
    const armedBuy = {
      ...baseRule,
      id: 'SOL/USDT::buy_trailing::trailing_buy::1',
      side: 'buy',
      mode: 'trailing_buy',
      targetPrice: 55,
      entryPrice: 55,
      qty: 0,
      quoteAmount: 100,
      profitPct: 0,
      trailPct: 2,
      armed: true,
      lowWater: 50,
      trailStopPrice: 51,
    }
    const buyWide = computeUpdatedTrailPctRule(armedBuy, 3, { livePrice: 50.5, now: 7000 })
    assert.equal(buyWide.ok, true)
    if (buyWide.ok) {
      assert.equal(buyWide.rule.lowWater, 50)
      assert.ok(Math.abs(buyWide.rule.trailStopPrice - 51.5) < 1e-9)
    }

    const buyTooTight = computeUpdatedTrailPctRule(armedBuy, 0.8, { livePrice: 50.5, now: 7100 })
    assert.equal(buyTooTight.ok, false)
    if (!buyTooTight.ok) {
      assert.equal(buyTooTight.statusCode, 400)
      assert.ok((buyTooTight.minSafeTrailPct ?? 0) >= 1.1)
    }

    // Rejects auto mode, out-of-range pct, finished or missing rules
    assert.equal(computeUpdatedTrailPctRule(baseRule, 2).ok, false)
    assert.equal(computeUpdatedTrailPctRule(unarmedSell, 0.1).ok, false)
    assert.equal(computeUpdatedTrailPctRule(unarmedSell, 31).ok, false)
    assert.equal(computeUpdatedTrailPctRule(unarmedSell, Number.NaN).ok, false)
    const finishedRes = computeUpdatedTrailPctRule({ ...armedSell, status: 'triggered' }, 2)
    assert.equal(finishedRes.ok, false)
    if (!finishedRes.ok) assert.equal(finishedRes.statusCode, 409)
    assert.equal(computeUpdatedTrailPctRule(null, 2).ok, false)

    // 2-decimal precision & rounding
    const fine = computeUpdatedTrailPctRule(unarmedSell, 1.256, { now: 8000 })
    assert.equal(fine.ok, true)
    if (fine.ok) assert.equal(fine.rule.trailPct, 1.26)

    // Exact boundary (newTrailStopPrice === livePrice) must be blocked to avoid immediate execution
    const exactBoundarySell = computeUpdatedTrailPctRule(
      { ...armedSell, highWater: 100, trailStopPrice: 98 },
      0.2,
      { livePrice: 99.8, now: 8100 }
    )
    assert.equal(exactBoundarySell.ok, false)
    if (!exactBoundarySell.ok) assert.equal(exactBoundarySell.minSafeTrailPct, 0.3)

    // Unrecoverable >= 30% drawdown/bounce omits minSafeTrailPct instead of promising an impossible 30%
    const unrecSell = computeUpdatedTrailPctRule(
      { ...armedSell, highWater: 100, trailStopPrice: 95 },
      10,
      { livePrice: 70, now: 8200 }
    )
    assert.equal(unrecSell.ok, false)
    if (!unrecSell.ok) assert.equal(unrecSell.minSafeTrailPct, undefined)

    const unrecBuy = computeUpdatedTrailPctRule(
      { ...armedBuy, lowWater: 50, trailStopPrice: 51 },
      10,
      { livePrice: 65, now: 8300 }
    )
    assert.equal(unrecBuy.ok, false)
    if (!unrecBuy.ok) assert.equal(unrecBuy.minSafeTrailPct, undefined)

    // IEEE-754 exact ±30% boundary (57.3 * 1.3 and 57.3 * 0.7) must NEVER return a bogus minSafeTrailPct=30
    const ieeeBuy30 = computeUpdatedTrailPctRule(
      { ...armedBuy, lowWater: 57.3, trailStopPrice: 58 },
      5,
      { livePrice: 57.3 * 1.3, now: 8310 }
    )
    assert.equal(ieeeBuy30.ok, false)
    if (!ieeeBuy30.ok) assert.equal(ieeeBuy30.minSafeTrailPct, undefined)

    const ieeeSell30 = computeUpdatedTrailPctRule(
      { ...armedSell, highWater: 57.3, trailStopPrice: 56 },
      5,
      { livePrice: 57.3 * 0.7, now: 8320 }
    )
    assert.equal(ieeeSell30.ok, false)
    if (!ieeeSell30.ok) assert.equal(ieeeSell30.minSafeTrailPct, undefined)

    // Armed trailing_buy ratchets lowWater downward if livePrice dropped below recorded lowWater
    const freshLowBuy = computeUpdatedTrailPctRule(armedBuy, 2, { livePrice: 48, now: 8400 })
    assert.equal(freshLowBuy.ok, true)
    if (freshLowBuy.ok) {
      assert.equal(freshLowBuy.rule.lowWater, 48)
      assert.ok(Math.abs(freshLowBuy.rule.trailStopPrice - 48 * 1.02) < 1e-9)
    }

    // Corrupted armed highWater=0 / lowWater=0 falls back to targetPrice cleanly
    const corruptSell = computeUpdatedTrailPctRule(
      { ...armedSell, highWater: 0, targetPrice: 105, trailStopPrice: 0 },
      2,
      { livePrice: 104, now: 8500 }
    )
    assert.equal(corruptSell.ok, true)
    if (corruptSell.ok) {
      assert.equal(corruptSell.rule.highWater, 105)
      assert.ok(Math.abs(corruptSell.rule.trailStopPrice - 105 * 0.98) < 1e-9)
    }
  })

  test('property check: accepted trailPct never triggers immediately and suggested minSafeTrailPct is always safe', () => {
    let seed = 424242
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }

    const scales = [1e-6, 0.0042, 0.79, 55, 50_000, 120_000]
    for (let i = 0; i < 200; i++) {
      const mode = i % 2 === 0 ? 'trailing' : 'trailing_buy'
      const extreme = scales[i % scales.length] * (0.5 + nextRand() * 2)
      const movePct = nextRand() * 35 // includes > 30% unrecoverable crashes/pumps
      const livePrice = mode === 'trailing'
        ? extreme * (1 - movePct / 100)
        : extreme * (1 + movePct / 100)
      const candidatePct = Number((0.2 + nextRand() * 29.8).toFixed(2))

      const rule = {
        ...baseRule,
        id: `fuzz-${i}`,
        side: mode === 'trailing_buy' ? 'buy' : 'sell',
        mode,
        targetPrice: extreme,
        entryPrice: extreme,
        trailPct: 1.5,
        armed: true,
        highWater: mode === 'trailing' ? extreme : 0,
        lowWater: mode === 'trailing_buy' ? extreme : undefined,
        trailStopPrice: mode === 'trailing' ? extreme * 0.985 : extreme * 1.015,
      }

      const res = computeUpdatedTrailPctRule(rule, candidatePct, { livePrice, now: 10_000 + i })
      if (res.ok) {
        const evalAfter = evaluateTriggerRule(res.rule, livePrice, 10_001 + i)
        assert.equal(
          evalAfter.shouldExecute,
          false,
          `Accepted ${mode} trailPct=${candidatePct} triggered immediately at movePct=${movePct}`
        )
      } else if (res.minSafeTrailPct !== undefined) {
        const retry = computeUpdatedTrailPctRule(rule, res.minSafeTrailPct, { livePrice, now: 10_002 + i })
        assert.equal(
          retry.ok,
          true,
          `Suggested minSafeTrailPct=${res.minSafeTrailPct} failed for ${mode} at movePct=${movePct}`
        )
        if (retry.ok) {
          const evalRetry = evaluateTriggerRule(retry.rule, livePrice, 10_003 + i)
          assert.equal(evalRetry.shouldExecute, false)
        }
      }
    }
  })
})
