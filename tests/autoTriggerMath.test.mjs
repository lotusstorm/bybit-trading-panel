import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  createTriggerId,
  evaluateTriggerRule,
  getTriggerEditConflict,
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  isTransientExecutionError,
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
  })

  test('getTriggerEditConflict blocks editing armed, finished, or deleted triggers', () => {
    assert.equal(getTriggerEditConflict({ status: 'active', armed: false }), null)
    assert.ok(getTriggerEditConflict({ status: 'active', armed: true }))
    assert.ok(getTriggerEditConflict({ status: 'triggered', armed: true }))
    assert.ok(getTriggerEditConflict({ status: 'failed', armed: false }))
    assert.ok(getTriggerEditConflict(null))
  })
})
