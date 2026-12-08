import assert from 'node:assert/strict'
import { describe, test } from 'bun:test'

import {
  createTriggerId,
  evaluateTriggerRule,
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
})
