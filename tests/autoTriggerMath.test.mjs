import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  applyAtrRefreshToTriggerRule,
  ATR_CONFIRM_DELAY_MS,
  ATR_KNIFE_BOUNCE_MULT,
  ATR_KNIFE_CONFIRM_DELAY_MS,
  computeAdaptiveTrailPct,
  computeArmedTrailingRule,
  computeAtrFromCandles,
  computeTrailingPreviewStop,
  computeUpdatedTrailPctRule,
  createTriggerId,
  detectFallingKnife,
  evaluateTriggerRule,
  getAtrPresetPreviewPct,
  getBlockSellOverAllocationError,
  getHardStopPrice,
  getTriggerEditConflict,
  isAtrTrailRule,
  isBuyTriggerRule,
  isDuplicateOrderLinkError,
  isQuoteBuyTrigger,
  isTransientExecutionError,
  normalizeAutoCoverConfig,
  planAutoCoverLegs,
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

  test('computeAtrFromCandles calculates Wilder ATR(14), drops forming candle, and orders presets monotonically', () => {
    const intervalMs = 15 * 60_000
    const startTs = 1_700_000_000_000
    // 16 closed bars with steady $2 range around $100 (TR = 2 -> ATR = 2 -> ATR% = 2%) + 1 tiny forming bar
    const candles = []
    for (let i = 0; i < 16; i++) {
      candles.push({
        timestamp: startTs + i * intervalMs,
        open: 100,
        high: 101,
        low: 99,
        close: 100,
      })
    }
    // Forming incomplete candle 2 minutes into the 15m window with tiny 0.01 range
    candles.push({
      timestamp: startTs + 16 * intervalMs,
      open: 100,
      high: 100.01,
      low: 100.0,
      close: 100,
    })

    const now = startTs + 16 * intervalMs + 2 * 60_000
    // Feed in reverse order (Bybit returns newest-first) with an invalid bar mixed in
    const snap = computeAtrFromCandles(
      [...candles.toReversed(), { timestamp: 0, open: 0, high: 0, low: 0, close: 0 }],
      { symbol: 'SOLUSDT', now }
    )
    assert.ok(snap)
    assert.equal(snap.symbol, 'SOLUSDT')
    assert.ok(Math.abs(snap.atr - 2) < 1e-6)
    assert.ok(Math.abs(snap.atrPct - 2) < 1e-3)
    assert.ok(getAtrPresetPreviewPct('tight', snap.atrPct) <= getAtrPresetPreviewPct('balanced', snap.atrPct))
    assert.ok(getAtrPresetPreviewPct('balanced', snap.atrPct) <= getAtrPresetPreviewPct('wide', snap.atrPct))

    // Short history (e.g. brand-new listing with 4 bars) still returns valid ATR
    const shortSnap = computeAtrFromCandles(candles.slice(0, 4), { symbol: 'NEWUSDT', now: startTs + 20 * intervalMs })
    assert.ok(shortSnap)
    assert.ok(Math.abs(shortSnap.atr - 2) < 1e-6)

    // Empty/invalid returns null
    assert.equal(computeAtrFromCandles([]), null)
  })

  test('computeAdaptiveTrailPct adapts to coin volatility, clamps bounds, and tightens monotonically in profit', () => {
    // Calm BTC (0.25% 15m ATR) vs volatile GRAM (3.5% 15m ATR)
    const btcBalanced = computeAdaptiveTrailPct({ atrPct: 0.25, preset: 'balanced', progressPct: 0 })
    const gramBalanced = computeAdaptiveTrailPct({ atrPct: 3.5, preset: 'balanced', progressPct: 0 })
    assert.ok(btcBalanced >= 0.5 && btcBalanced <= 0.65)
    assert.ok(gramBalanced > 6 && gramBalanced <= 9)

    // Extreme volatility clamps cleanly to preset caps; ultra-calm clamps to preset floors
    assert.equal(computeAdaptiveTrailPct({ atrPct: 20, preset: 'tight' }), 6)
    assert.equal(computeAdaptiveTrailPct({ atrPct: 20, preset: 'balanced' }), 9)
    assert.equal(computeAdaptiveTrailPct({ atrPct: 20, preset: 'wide' }), 14)
    assert.equal(computeAdaptiveTrailPct({ atrPct: 0.01, preset: 'tight' }), 0.35)
    assert.equal(computeAdaptiveTrailPct({ atrPct: 0.01, preset: 'balanced' }), 0.5)
    assert.equal(computeAdaptiveTrailPct({ atrPct: 0.01, preset: 'wide' }), 0.8)

    // Progressive profit-tightening: strictly non-increasing from 0% to 15% progress
    let prev = Infinity
    for (const progressPct of [0, 2, 4, 6, 9, 12, 18]) {
      const pct = computeAdaptiveTrailPct({ atrPct: 1.2, preset: 'balanced', progressPct })
      assert.ok(pct <= prev, `Expected tightening at progress=${progressPct}: ${pct} <= ${prev}`)
      prev = pct
    }
    assert.ok(prev < computeAdaptiveTrailPct({ atrPct: 1.2, preset: 'balanced', progressPct: 0 }))

    // Offline / missing ATR falls back safely
    assert.equal(computeAdaptiveTrailPct({ atrPct: undefined, preset: 'balanced', fallbackPct: 1.75 }), 1.75)
  })

  test('ATR trailing sell: progressive profit-tightening, 4s anti-wick confirmation, wick recovery, and instant hard-stop', () => {
    const atrSell = {
      ...baseRule,
      id: 'SOL/USDT::b1::trailing::atr1',
      mode: 'trailing',
      entryPrice: 100,
      targetPrice: 105,
      trailPct: 2.2,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.0,
      atrPct: 1.0, // balanced starts at 2.2x = 2.2%, tightens down to 1.1x = 1.1% at +12% above target
      breachStartedAt: 0,
    }
    assert.equal(isAtrTrailRule(atrSell), true)

    // 1. Arm at 105 -> stop = 105 * (1 - 2.2%) = 102.69
    const s1 = evaluateTriggerRule(atrSell, 105, 10_000)
    assert.equal(s1.rule.armed, true)
    assert.equal(s1.rule.trailPct, 2.2)
    assert.ok(Math.abs(s1.rule.trailStopPrice - 105 * 0.978) < 1e-9)

    // 2. Price rallies +12% above target to 117.6 -> multiplier tightens to 1.1% -> stop = 117.6 * 0.989
    const s2 = evaluateTriggerRule(s1.rule, 117.6, 20_000)
    assert.equal(s2.rule.highWater, 117.6)
    assert.equal(s2.rule.trailPct, 1.1)
    const stopAtPeak = s2.rule.trailStopPrice
    assert.ok(Math.abs(stopAtPeak - 117.6 * 0.989) < 1e-9)

    // 3. Brief flash-wick just below stop (above hardStop) -> starts 4s confirmation, does NOT execute!
    const hardStop = getHardStopPrice(s2.rule)
    assert.ok(hardStop < stopAtPeak)
    const softBreachPrice = (stopAtPeak + hardStop) / 2
    const s3 = evaluateTriggerRule(s2.rule, softBreachPrice, 21_000)
    assert.equal(s3.shouldExecute, false)
    assert.equal(s3.changed, true)
    assert.equal(s3.rule.breachStartedAt, 21_000)

    // 4. Wick recovers above stop at t+2s -> resets breachStartedAt cleanly!
    const s4 = evaluateTriggerRule(s3.rule, stopAtPeak + 0.2, 23_000)
    assert.equal(s4.shouldExecute, false)
    assert.equal(s4.changed, true)
    assert.equal(s4.rule.breachStartedAt, 0)

    // 5. Real breakdown below stop sustained for full 4s -> waits at 3.9s, executes at 4.0s!
    const s5a = evaluateTriggerRule(s4.rule, softBreachPrice, 30_000)
    assert.equal(s5a.shouldExecute, false)
    assert.equal(s5a.rule.breachStartedAt, 30_000)
    const s5b = evaluateTriggerRule(s5a.rule, softBreachPrice, 33_900)
    assert.equal(s5b.shouldExecute, false)
    const s5c = evaluateTriggerRule(s5b.rule, softBreachPrice, 34_000)
    assert.equal(s5c.shouldExecute, true)

    // 6. Sharp crash straight through hardStop -> executes IMMEDIATELY at t=0 without waiting 4s!
    const sHard = evaluateTriggerRule(s4.rule, hardStop - 0.01, 40_000)
    assert.equal(sHard.shouldExecute, true)
  })

  test('ATR trailing buy: tightens on deeper dip, confirms soft bounce after 4s, and executes instantly on sharp breakout', () => {
    const atrBuy = {
      ...baseRule,
      id: 'SOL/USDT::buy_trailing::atr1',
      side: 'buy',
      mode: 'trailing_buy',
      blockId: 'buy_trailing',
      sourceOrderIds: [],
      entryPrice: 100,
      targetPrice: 100,
      qty: 0,
      quoteAmount: 100,
      profitPct: 0,
      trailPct: 2.2,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.0,
      atrPct: 1.0,
      lowWater: 0,
      breachStartedAt: 0,
    }

    // 1. Arm at 100 -> stop = 102.2
    const b1 = evaluateTriggerRule(atrBuy, 100, 10_000)
    assert.equal(b1.rule.armed, true)
    assert.equal(b1.rule.trailPct, 2.2)

    // 2. Deep dip -12% to 88 -> bounce step tightens to 1.1%, stop = 88 * 1.011 = 88.968
    const b2 = evaluateTriggerRule(b1.rule, 88, 20_000)
    assert.equal(b2.rule.lowWater, 88)
    assert.equal(b2.rule.trailPct, 1.1)
    assert.ok(Math.abs(b2.rule.trailStopPrice - 88 * 1.011) < 1e-9)

    // 3. Soft bounce slightly above stop -> starts 4s confirmation
    const hardStop = getHardStopPrice(b2.rule)
    assert.ok(hardStop > b2.rule.trailStopPrice)
    const softBounce = (b2.rule.trailStopPrice + hardStop) / 2
    const b3 = evaluateTriggerRule(b2.rule, softBounce, 21_000)
    assert.equal(b3.shouldExecute, false)
    assert.equal(b3.rule.breachStartedAt, 21_000)

    // 4. Sustained 4s bounce executes
    const b4 = evaluateTriggerRule(b3.rule, softBounce, 25_000)
    assert.equal(b4.shouldExecute, true)

    // 5. Sharp V-shaped spike past hardStop executes immediately at t=0
    const bHard = evaluateTriggerRule(b2.rule, hardStop + 0.01, 22_000)
    assert.equal(bHard.shouldExecute, true)
  })

  test('applyAtrRefreshToTriggerRule is strictly monotonic and never crosses livePrice on candle refresh', () => {
    const armedSell = {
      ...baseRule,
      mode: 'trailing',
      entryPrice: 100,
      targetPrice: 105,
      trailPct: 2.2,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.0,
      atrPct: 1.0,
      armed: true,
      highWater: 110,
      trailStopPrice: 110 * (1 - 2.2 / 100), // 107.58
    }

    // 1. Volatility spike (ATR doubles to 2.0%) -> stop MUST NOT loosen backward!
    const spiked = applyAtrRefreshToTriggerRule(armedSell, { atr: 2.0, atrPct: 2.0 }, 109, 50_000)
    assert.equal(spiked.rule.trailStopPrice, armedSell.trailStopPrice)
    assert.equal(spiked.rule.trailPct, armedSell.trailPct)
    assert.equal(spiked.rule.atrPct, 2.0)

    // 2. Calm volatility (ATR drops to 0.5%, candidate stop = 108.95) while livePrice=109.5 (> candidate) -> tightens safely!
    const calmedSafe = applyAtrRefreshToTriggerRule(armedSell, { atr: 0.5, atrPct: 0.5 }, 109.5, 60_000)
    assert.ok(calmedSafe.rule.trailStopPrice > armedSell.trailStopPrice)
    assert.ok(calmedSafe.rule.trailStopPrice < 109.5)

    // 3. Calm volatility while livePrice=108.0 (< candidate 108.95) -> MUST NOT cross livePrice!
    const calmedUnsafe = applyAtrRefreshToTriggerRule(armedSell, { atr: 0.5, atrPct: 0.5 }, 108.0, 61_000)
    assert.equal(calmedUnsafe.rule.trailStopPrice, armedSell.trailStopPrice)
    assert.equal(evaluateTriggerRule(calmedUnsafe.rule, 108.0, 61_001).shouldExecute, false)

    // 4. Switching armed rule between fixed and ATR via computeUpdatedTrailPctRule
    const switchedToAtr = computeUpdatedTrailPctRule(
      { ...armedSell, trailStrategy: 'fixed', atrPreset: undefined, atrPct: undefined },
      2.2,
      { livePrice: 109.5, trailStrategy: 'atr', atrPreset: 'wide', atrValue: 0.8, atrPct: 0.8, now: 70_000 }
    )
    assert.equal(switchedToAtr.ok, true)
    if (switchedToAtr.ok) {
      assert.equal(switchedToAtr.rule.trailStrategy, 'atr')
      assert.equal(switchedToAtr.rule.atrPreset, 'wide')
      assert.ok(switchedToAtr.rule.trailStopPrice < 109.5)
    }

    const switchedToFixed = computeUpdatedTrailPctRule(armedSell, 3, {
      livePrice: 109.5,
      trailStrategy: 'fixed',
      now: 71_000,
    })
    assert.equal(switchedToFixed.ok, true)
    if (switchedToFixed.ok) {
      assert.equal(switchedToFixed.rule.trailStrategy, 'fixed')
      assert.equal(switchedToFixed.rule.atrPreset, undefined)
      assert.equal(switchedToFixed.rule.trailPct, 3)
    }
  })

  test('property check: ATR trailing stop is strictly monotonic across 200 randomized price & ATR refresh sequences', () => {
    let seed = 919191
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }

    for (const mode of ['trailing', 'trailing_buy']) {
      let rule = {
        ...baseRule,
        id: `prop-atr-${mode}`,
        side: mode === 'trailing_buy' ? 'buy' : 'sell',
        mode,
        entryPrice: 100,
        targetPrice: 100,
        trailPct: 2.2,
        trailStrategy: 'atr',
        atrPreset: 'balanced',
        atrValue: 1.0,
        atrPct: 1.0,
        armed: false,
        highWater: 0,
        lowWater: 0,
        trailStopPrice: 0,
      }

      let price = 100
      let now = 100_000
      // Arm on first tick
      rule = evaluateTriggerRule(rule, price, now).rule
      assert.equal(rule.armed, true)

      for (let step = 0; step < 200; step++) {
        now += 1_000
        // Keep price strictly on the safe side of stop to test monotonic ratchet + refreshes
        if (mode === 'trailing') {
          const floor = rule.trailStopPrice * 1.002
          price = Math.max(floor, price * (0.992 + nextRand() * 0.025))
        } else {
          const ceil = rule.trailStopPrice * 0.998
          price = Math.min(ceil, price * (0.985 + nextRand() * 0.02))
        }

        const prevStop = rule.trailStopPrice
        const evalRes = evaluateTriggerRule(rule, price, now)
        assert.equal(evalRes.shouldExecute, false)
        if (mode === 'trailing') {
          assert.ok(evalRes.rule.trailStopPrice >= prevStop - 1e-12, 'Sell ATR stop loosened backward!')
        } else {
          assert.ok(evalRes.rule.trailStopPrice <= prevStop + 1e-12, 'Buy ATR stop loosened backward!')
        }
        rule = evalRes.rule

        // Every 5th step simulate a random 15m ATR candle refresh (volatility swing 0.1%..8%)
        if (step % 5 === 0) {
          const atrPct = 0.1 + nextRand() * 7.9
          const refreshed = applyAtrRefreshToTriggerRule(
            rule,
            { atr: (price * atrPct) / 100, atrPct },
            price,
            now + 100
          )
          if (mode === 'trailing') {
            assert.ok(refreshed.rule.trailStopPrice >= rule.trailStopPrice - 1e-12)
            assert.ok(refreshed.rule.trailStopPrice < price, 'ATR refresh crossed livePrice on sell!')
          } else {
            assert.ok(refreshed.rule.trailStopPrice <= rule.trailStopPrice + 1e-12)
            assert.ok(refreshed.rule.trailStopPrice > price, 'ATR refresh crossed livePrice on buy!')
          }
          rule = refreshed.rule
        }
      }
    }
  })

  test('detectFallingKnife and Anti-Knife ATR Trailing Buy widen bounce ×1.15 and extend confirmation to 10s while keeping Chandelier monotonic', () => {
    const intervalMs = 15 * 60_000
    const startTs = 1_700_000_000_000
    // 15 calm candles with ATR = 2 around $100
    const calmCandles = Array.from({ length: 15 }, (_, i) => ({
      timestamp: startTs + i * intervalMs,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }))
    assert.equal(detectFallingKnife(calmCandles, 2).active, false)

    // 1. Sharp closed dump candle (-5 = 2.5x ATR) triggers fallingKnife
    const closedDump = [
      ...calmCandles,
      { timestamp: startTs + 15 * intervalMs, open: 100, high: 100.2, low: 94.8, close: 95 },
    ]
    const dumpSnap = computeAtrFromCandles(closedDump, { symbol: 'SOLUSDT', now: startTs + 17 * intervalMs })
    assert.ok(dumpSnap)
    assert.equal(dumpSnap.fallingKnife, true)
    assert.ok((dumpSnap.knifeDropAtr ?? 0) >= 2.2)
    assert.ok(getAtrPresetPreviewPct('balanced', dumpSnap.atrPct, true) > getAtrPresetPreviewPct('balanced', dumpSnap.atrPct, false))

    // 2. Two consecutive red candles summing >= 2.8x ATR trigger fallingKnife even if each bar is < 2.2x
    const twoBarDump = [
      ...calmCandles,
      { timestamp: startTs + 15 * intervalMs, open: 100, high: 100.2, low: 96.8, close: 97 },
      { timestamp: startTs + 16 * intervalMs, open: 97, high: 97.2, low: 93.8, close: 94 },
    ]
    assert.equal(detectFallingKnife(twoBarDump, 2).active, true)

    // 3. Live forming crash candle triggers fallingKnife immediately without waiting for 15m close
    const liveCrashForming = {
      timestamp: startTs + 15 * intervalMs,
      open: 100,
      high: 100.1,
      low: 94.2,
      close: 94.5,
    }
    const formingSnap = computeAtrFromCandles(
      [...calmCandles, calmCandles[14], liveCrashForming].map((c, idx) => ({ ...c, timestamp: startTs + idx * intervalMs })),
      { symbol: 'SOLUSDT', now: startTs + 16 * intervalMs + 3 * 60_000 }
    )
    assert.ok(formingSnap)
    assert.equal(formingSnap.fallingKnife, true)

    // 4. Bullish pump candle is NOT a falling knife
    const pump = [
      ...calmCandles,
      { timestamp: startTs + 15 * intervalMs, open: 100, high: 108, low: 99.8, close: 107.5 },
    ]
    assert.equal(detectFallingKnife(pump, 2).active, false)

    // 5. Unarmed ATR trailing_buy widens trailPct ×1.15 when knife activates; armed trailing_buy stays monotonic until new low
    const buyRule = {
      ...baseRule,
      id: 'SOL/USDT::buy_trailing::knife',
      side: 'buy',
      mode: 'trailing_buy',
      targetPrice: 100,
      entryPrice: 100,
      qty: 0,
      quoteAmount: 100,
      profitPct: 0,
      trailPct: 2.2,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.0,
      atrPct: 1.0,
      armed: false,
      lowWater: 0,
      trailStopPrice: 0,
    }
    const refreshedUnarmed = applyAtrRefreshToTriggerRule(
      buyRule,
      { atr: 1.0, atrPct: 1.0, fallingKnife: true, knifeDropAtr: 2.6 },
      102,
      10_000
    )
    assert.equal(refreshedUnarmed.rule.antiKnifeActive, true)
    assert.equal(refreshedUnarmed.rule.trailPct, Number((2.2 * ATR_KNIFE_BOUNCE_MULT).toFixed(2)))

    // Armed trailing_buy with stop=102.2 at lowWater=100: when knife triggers, stop NEVER loosens backward,
    // and on a deeper low (95) it ratchets down WITH the widened ×1.15 bounce step!
    const armedBuy = evaluateTriggerRule(buyRule, 100, 11_000).rule
    const stopBeforeKnife = armedBuy.trailStopPrice
    const armedKnife = applyAtrRefreshToTriggerRule(
      armedBuy,
      { atr: 1.0, atrPct: 1.0, fallingKnife: true, knifeDropAtr: 2.8 },
      100.5,
      12_000
    )
    assert.equal(armedKnife.rule.antiKnifeActive, true)
    assert.equal(armedKnife.rule.trailStopPrice, stopBeforeKnife)
    // Tiny 1-tick new low while anti-knife widens targetPct to 3.08%: stop stays monotonic at 102.2 AND displayed trailPct matches real distance (~2.21%), not theoretical 3.08%!
    const tinyNewLow = evaluateTriggerRule(armedKnife.rule, 99.99, 12_500)
    assert.equal(tinyNewLow.rule.trailStopPrice, stopBeforeKnife)
    assert.ok(Math.abs(tinyNewLow.rule.trailPct - 2.21) < 0.02)
    const deeperLow = evaluateTriggerRule(tinyNewLow.rule, 95, 13_000)
    assert.equal(deeperLow.rule.lowWater, 95)
    assert.ok(deeperLow.rule.trailStopPrice < stopBeforeKnife)
    // Hard-breach flag is true ONLY on sharp hard-stop breakout, not on soft confirmation.
    // While antiKnifeActive is true, soft bounce confirmation extends from 4s -> 10s against dead-cat wicks!
    const hardStop = getHardStopPrice(deeperLow.rule)
    const soft = evaluateTriggerRule(deeperLow.rule, deeperLow.rule.trailStopPrice + 0.01, 14_000)
    assert.equal(soft.shouldExecute, false)
    const notYetAt4s = evaluateTriggerRule(soft.rule, deeperLow.rule.trailStopPrice + 0.01, 14_000 + ATR_CONFIRM_DELAY_MS)
    assert.equal(notYetAt4s.shouldExecute, false)
    const softConfirm = evaluateTriggerRule(soft.rule, deeperLow.rule.trailStopPrice + 0.01, 14_000 + ATR_KNIFE_CONFIRM_DELAY_MS)
    assert.equal(softConfirm.shouldExecute, true)
    const sharp = evaluateTriggerRule(deeperLow.rule, hardStop + 0.01, 14_500)
    assert.equal(sharp.shouldExecute, true)
  })

  test('extreme edge cases: unknown livePrice ATR refresh, backward clock jump, ultra-calm stablecoin ATR, and corrupt candles', () => {
    // 1. ATR refresh on armed rule with unknown livePrice (0) MUST NOT blindly tighten stop (could cross hidden market price)
    const armedSell = {
      ...baseRule,
      mode: 'trailing',
      entryPrice: 100,
      targetPrice: 105,
      trailPct: 3.0,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.4,
      atrPct: 1.4,
      armed: true,
      highWater: 110,
      trailStopPrice: 106.7, // 110 * 0.97
    }
    const refreshNoLive = applyAtrRefreshToTriggerRule(armedSell, { atr: 0.3, atrPct: 0.3 }, 0, 50_000)
    assert.equal(refreshNoLive.rule.trailStopPrice, 106.7)
    assert.equal(refreshNoLive.rule.atrPct, 0.3)

    const armedBuy = {
      ...baseRule,
      side: 'buy',
      mode: 'trailing_buy',
      entryPrice: 100,
      targetPrice: 100,
      trailPct: 3.0,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 1.4,
      atrPct: 1.4,
      armed: true,
      lowWater: 95,
      trailStopPrice: 97.85,
    }
    const refreshBuyNoLive = applyAtrRefreshToTriggerRule(armedBuy, { atr: 0.3, atrPct: 0.3, fallingKnife: true }, 0, 50_000)
    assert.equal(refreshBuyNoLive.rule.trailStopPrice, 97.85)
    assert.equal(refreshBuyNoLive.rule.antiKnifeActive, true)

    // 2. Backward system clock jump while breachStartedAt is in the future re-anchors instead of freezing forever
    const breachedWithFutureClock = {
      ...armedSell,
      breachStartedAt: 200_000, // ahead of current clock 100_000
    }
    const reanchored = evaluateTriggerRule(breachedWithFutureClock, 106.5, 100_000)
    assert.equal(reanchored.shouldExecute, false)
    assert.equal(reanchored.changed, true)
    assert.equal(reanchored.rule.breachStartedAt, 100_000)
    const confirmedAfterJump = evaluateTriggerRule(reanchored.rule, 106.5, 100_000 + ATR_CONFIRM_DELAY_MS)
    assert.equal(confirmedAfterJump.shouldExecute, true)

    // 3. Ultra-calm stablecoin candles (0.0001% range) never round atrPct down to 0
    const intervalMs = 15 * 60_000
    const baseTs = 1_700_000_000_000
    const stableCandles = Array.from({ length: 16 }, (_, i) => ({
      timestamp: baseTs + i * intervalMs,
      open: 1.0,
      high: 1.000001,
      low: 0.999999,
      close: 1.0,
    }))
    const stableSnap = computeAtrFromCandles(stableCandles, { symbol: 'USDCUSDT', now: baseTs + 20 * intervalMs })
    assert.ok(stableSnap)
    assert.ok(stableSnap.atrPct >= 0.001)
    assert.equal(getAtrPresetPreviewPct('balanced', stableSnap.atrPct), 0.5) // cleanly clamps to balanced minPct, not 1.5% fallback

    // 4. Corrupt candles (open: Infinity / 0 / NaN) never produce Infinity knifeDropAtr or crash
    const corruptCandles = [
      ...stableCandles,
      { timestamp: baseTs + 16 * intervalMs, open: Number.POSITIVE_INFINITY, high: 1.1, low: 0.9, close: 0.95 },
      { timestamp: baseTs + 17 * intervalMs, open: 0, high: 1.1, low: 0.9, close: 0.95 },
    ]
    const cleanSnap = computeAtrFromCandles(corruptCandles, { symbol: 'USDCUSDT', now: baseTs + 20 * intervalMs })
    assert.ok(cleanSnap)
    assert.equal(Number.isFinite(cleanSnap.knifeDropAtr), true)
    assert.equal(cleanSnap.fallingKnife, false)
    const directCorruptKnife = detectFallingKnife(
      [{ timestamp: 1, open: Number.POSITIVE_INFINITY, high: 2, low: 1, close: 1 }],
      0.5
    )
    assert.equal(directCorruptKnife.active, false)
    assert.equal(directCorruptKnife.dropAtr, 0)

    // 5. Micro-price (1e-7) & macro-price (200_000) scale invariance for hard stop + monotonic ATR evaluation
    for (const scale of [1e-7, 200_000]) {
      let rule = {
        ...armedBuy,
        targetPrice: scale,
        entryPrice: scale,
        armed: false,
        lowWater: 0,
        trailStopPrice: 0,
        atrValue: scale * 0.015,
        atrPct: 1.5,
        antiKnifeActive: true,
      }
      rule = evaluateTriggerRule(rule, scale * 0.99, 10_000).rule
      assert.equal(rule.armed, true)
      const hard = getHardStopPrice(rule)
      assert.ok(Number.isFinite(hard) && hard > rule.trailStopPrice)
      // Soft breach waits full 10s because antiKnifeActive is true
      const b0 = evaluateTriggerRule(rule, rule.trailStopPrice * 1.0001, 20_000)
      assert.equal(b0.shouldExecute, false)
      assert.equal(evaluateTriggerRule(b0.rule, rule.trailStopPrice * 1.0001, 24_000).shouldExecute, false)
      assert.equal(evaluateTriggerRule(b0.rule, rule.trailStopPrice * 1.0001, 30_000).shouldExecute, true)
    }
  })

  test('normalizeAutoCoverConfig validates profit bounds and share ratios', () => {
    assert.deepEqual(
      normalizeAutoCoverConfig({ limitPct: 5.5, trlPct: 10.5 }),
      { limitPct: 5.5, limitSharePct: 60, trlPct: 10.5, atrPreset: 'balanced' }
    )
    assert.deepEqual(
      normalizeAutoCoverConfig({ limitPct: 4, limitSharePct: 50, trlPct: 12, atrPreset: 'tight' }),
      { limitPct: 4, limitSharePct: 50, trlPct: 12, atrPreset: 'tight' }
    )
    assert.equal(normalizeAutoCoverConfig(null), undefined)
    assert.equal(normalizeAutoCoverConfig({ limitPct: 0.1, trlPct: 10 }), undefined)
    assert.equal(normalizeAutoCoverConfig({ limitPct: 5, trlPct: 600 }), undefined)
    assert.equal(normalizeAutoCoverConfig({ limitPct: 5, limitSharePct: 120, trlPct: 10 }), undefined)
    assert.equal(normalizeAutoCoverConfig({ limitPct: 5, limitSharePct: null, trlPct: 10 }), undefined)
    assert.equal(normalizeAutoCoverConfig({ limitPct: 5, limitSharePct: '', trlPct: 10 }), undefined)
  })

  test('planAutoCoverLegs splits 60/40 cleanly and falls back to single leg or empty below exchange minimums', () => {
    const config = { limitPct: 5.5, limitSharePct: 60, trlPct: 10.5, atrPreset: 'balanced' }
    const split = planAutoCoverLegs({
      entryPrice: 56.0,
      qty: 1.0,
      livePrice: 56.1,
      config,
      tickSize: '0.01',
      qtyStep: '0.001',
      minOrderQty: 0.01,
      minOrderAmt: 5,
      estimatedTrailPct: 1.5,
    })
    assert.equal(split.limitQty, 0.6)
    assert.equal(split.trlQty, 0.4)
    assert.equal(split.limitPrice, 59.08)
    assert.equal(split.trlPrice, 61.88)
    assert.equal(split.atrPreset, 'balanced')

    // Small block ($9): 40% leg ($3.60) is below $5 minOrderAmt -> single full Limit leg for faster turnover
    const small = planAutoCoverLegs({
      entryPrice: 56.0,
      qty: 0.16,
      livePrice: 56.0,
      config,
      tickSize: '0.01',
      qtyStep: '0.001',
      minOrderQty: 0.01,
      minOrderAmt: 5,
      estimatedTrailPct: 1.5,
    })
    assert.equal(small.limitQty, 0.16)
    assert.equal(small.trlQty, 0)

    // Explicit 0% limit share still routes 100% to TRL
    const trlOnly = planAutoCoverLegs({
      entryPrice: 56.0,
      qty: 0.16,
      livePrice: 56.0,
      config: { ...config, limitSharePct: 0 },
      tickSize: '0.01',
      qtyStep: '0.001',
      minOrderQty: 0.01,
      minOrderAmt: 5,
      estimatedTrailPct: 1.5,
    })
    assert.equal(trlOnly.limitQty, 0)
    assert.equal(trlOnly.trlQty, 0.16)

    // Dust block ($3): below $5 minOrderAmt -> no legs
    const dust = planAutoCoverLegs({
      entryPrice: 56.0,
      qty: 0.05,
      livePrice: 56.0,
      config,
      tickSize: '0.01',
      qtyStep: '0.001',
      minOrderQty: 0.01,
      minOrderAmt: 5,
    })
    assert.equal(dust.limitQty, 0)
    assert.equal(dust.trlQty, 0)

    // Scientific notation tickSize (meme coins, e.g. '1e-7') must preserve precision instead of rounding to 0
    const meme = planAutoCoverLegs({
      entryPrice: 0.00001,
      qty: 2_000_000,
      livePrice: 0.00001,
      config,
      tickSize: '1e-7',
      qtyStep: '100',
      minOrderQty: 1000,
      minOrderAmt: 5,
    })
    assert.equal(meme.limitQty, 1_200_000)
    assert.equal(meme.trlQty, 800_000)
    assert.ok(Math.abs(meme.limitPrice - 0.0000106) < 1e-12)
    assert.ok(Math.abs(meme.trlPrice - 0.0000111) < 1e-12)
  })

  test('computeArmedTrailingRule arms unarmed Sell & Buy TRL at current price (fixed & ATR) and rejects invalid targets', () => {
    const unarmedFixed = {
      ...baseRule,
      id: 'arm-fixed-1',
      mode: 'trailing',
      entryPrice: 100,
      targetPrice: 106.5,
      profitPct: 6.5,
      trailPct: 2,
      trailStrategy: 'fixed',
      armed: false,
      highWater: 0,
      trailStopPrice: 0,
    }

    // 1. Fixed Sell TRL arms at livePrice = 102 (below old 106.5 target), computes profitPct +2% and stop 99.96
    const resFixed = computeArmedTrailingRule(unarmedFixed, 102, { now: 50_000 })
    assert.equal(resFixed.ok, true)
    if (resFixed.ok) {
      assert.equal(resFixed.rule.armed, true)
      assert.equal(resFixed.rule.targetPrice, 102)
      assert.equal(resFixed.rule.highWater, 102)
      assert.equal(resFixed.rule.profitPct, 2)
      assert.equal(resFixed.rule.trailPct, 2)
      assert.ok(Math.abs(resFixed.rule.trailStopPrice - 99.96) < 1e-9)
      assert.equal(resFixed.rule.breachStartedAt, 0)
      assert.equal(resFixed.rule.updatedAt, 50_000)

      // Subsequent upward tick ratchets highWater & stop cleanly
      const nextTick = evaluateTriggerRule(resFixed.rule, 105, 51_000)
      assert.equal(nextTick.shouldExecute, false)
      assert.equal(nextTick.rule.highWater, 105)
      assert.ok(Math.abs(nextTick.rule.trailStopPrice - 102.9) < 1e-9)
    }

    // 2. ATR Sell TRL uses fresh ATR snapshot and allows arming below entryPrice (negative profitPct)
    const unarmedAtr = {
      ...baseRule,
      id: 'arm-atr-1',
      mode: 'trailing',
      entryPrice: 100,
      targetPrice: 106.5,
      profitPct: 6.5,
      trailPct: 1.5,
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 0.5,
      atrPct: 0.5,
      armed: false,
      highWater: 0,
      trailStopPrice: 0,
    }
    const resAtr = computeArmedTrailingRule(unarmedAtr, 98, { atrValue: 0.98, atrPct: 1.0, now: 60_000 })
    assert.equal(resAtr.ok, true)
    if (resAtr.ok) {
      assert.equal(resAtr.rule.armed, true)
      assert.equal(resAtr.rule.targetPrice, 98)
      assert.equal(resAtr.rule.highWater, 98)
      assert.equal(resAtr.rule.profitPct, -2)
      assert.equal(resAtr.rule.atrPct, 1.0)
      assert.equal(resAtr.rule.trailPct, 2.2) // balanced = 2.2 * 1.0% ATR at progressPct = 0
      assert.ok(Math.abs(resAtr.rule.trailStopPrice - 98 * (1 - 0.022)) < 1e-9)
    }

    // 3. Fixed & ATR (+ Anti-Knife) Buy TRL arms at livePrice, sets lowWater & stop above livePrice, and ratchets down on dips
    const unarmedBuyFixed = {
      ...baseRule,
      id: 'arm-buy-fixed-1',
      mode: 'trailing_buy',
      side: 'buy',
      entryPrice: 90,
      targetPrice: 90,
      qty: 0,
      quoteAmount: 50,
      profitPct: 0,
      trailPct: 1.5,
      trailStrategy: 'fixed',
      armed: false,
      highWater: 0,
      lowWater: 0,
      trailStopPrice: 0,
    }
    const resBuyFixed = computeArmedTrailingRule(unarmedBuyFixed, 96, { now: 70_000 })
    assert.equal(resBuyFixed.ok, true)
    if (resBuyFixed.ok) {
      assert.equal(resBuyFixed.rule.armed, true)
      assert.equal(resBuyFixed.rule.entryPrice, 96)
      assert.equal(resBuyFixed.rule.targetPrice, 96)
      assert.equal(resBuyFixed.rule.lowWater, 96)
      assert.equal(resBuyFixed.rule.profitPct, 0)
      assert.equal(resBuyFixed.rule.trailPct, 1.5)
      assert.ok(Math.abs(resBuyFixed.rule.trailStopPrice - 96 * 1.015) < 1e-9)

      // Subsequent dip ratchets lowWater & trailStopPrice downward cleanly
      const dipTick = evaluateTriggerRule(resBuyFixed.rule, 94, 71_000)
      assert.equal(dipTick.shouldExecute, false)
      assert.equal(dipTick.rule.lowWater, 94)
      assert.ok(Math.abs(dipTick.rule.trailStopPrice - 94 * 1.015) < 1e-9)

      // Bounce above trailStopPrice executes buy
      const bounceTick = evaluateTriggerRule(dipTick.rule, 94 * 1.016, 72_000)
      assert.equal(bounceTick.shouldExecute, true)
    }

    const unarmedBuyAtr = {
      ...unarmedBuyFixed,
      id: 'arm-buy-atr-1',
      trailStrategy: 'atr',
      atrPreset: 'balanced',
      atrValue: 0.5,
      atrPct: 0.5,
    }
    const resBuyAtrKnife = computeArmedTrailingRule(unarmedBuyAtr, 96, {
      atrValue: 0.96,
      atrPct: 1.0,
      antiKnifeActive: true,
      now: 80_000,
    })
    assert.equal(resBuyAtrKnife.ok, true)
    if (resBuyAtrKnife.ok) {
      assert.equal(resBuyAtrKnife.rule.armed, true)
      assert.equal(resBuyAtrKnife.rule.lowWater, 96)
      assert.equal(resBuyAtrKnife.rule.antiKnifeActive, true)
      const expectedKnifePct = Math.round(2.2 * ATR_KNIFE_BOUNCE_MULT * 100) / 100
      assert.equal(resBuyAtrKnife.rule.trailPct, expectedKnifePct)
      assert.ok(Math.abs(resBuyAtrKnife.rule.trailStopPrice - 96 * (1 + expectedKnifePct / 100)) < 1e-9)
    }

    // 4. Rejects already armed (sell & buy), non-trailing (auto), inactive, and invalid livePrice
    const alreadyArmed = computeArmedTrailingRule({ ...unarmedFixed, armed: true, highWater: 102, trailStopPrice: 99.96 }, 103)
    assert.equal(alreadyArmed.ok, false)
    if (!alreadyArmed.ok) assert.equal(alreadyArmed.statusCode, 409)

    const alreadyArmedBuy = computeArmedTrailingRule({ ...unarmedBuyFixed, armed: true, lowWater: 96, trailStopPrice: 97.44 }, 95)
    assert.equal(alreadyArmedBuy.ok, false)
    if (!alreadyArmedBuy.ok) assert.equal(alreadyArmedBuy.statusCode, 409)

    const autoMode = computeArmedTrailingRule({ ...unarmedFixed, mode: 'auto' }, 102)
    assert.equal(autoMode.ok, false)
    if (!autoMode.ok) assert.equal(autoMode.statusCode, 400)

    const inactive = computeArmedTrailingRule({ ...unarmedFixed, status: 'triggered' }, 102)
    assert.equal(inactive.ok, false)
    if (!inactive.ok) assert.equal(inactive.statusCode, 409)

    const badPrice = computeArmedTrailingRule(unarmedFixed, 0)
    assert.equal(badPrice.ok, false)
    if (!badPrice.ok) assert.equal(badPrice.statusCode, 503)
  })

  test('computeTrailingPreviewStop calculates pullback/bounce execution level for sell & buy trailing rules', () => {
    assert.ok(Math.abs(computeTrailingPreviewStop('trailing_buy', 100, 0.6) - 100.6) < 1e-9)
    assert.ok(Math.abs(computeTrailingPreviewStop('trailing', 100, 1.5) - 98.5) < 1e-9)
    assert.equal(computeTrailingPreviewStop('auto', 100, 1.5), 0)
    assert.equal(computeTrailingPreviewStop('trailing', 0, 1.5), 0)
    assert.equal(computeTrailingPreviewStop('trailing_buy', 100, 0), 0)
    assert.equal(computeTrailingPreviewStop('trailing', 100, 100), 0)
  })
})
