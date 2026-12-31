import assert from 'node:assert/strict'
import fs from 'node:fs'
import { describe, test } from 'bun:test'

import {
  clearNightBotEvents,
  getNightBotFilePath,
  getNightBotState,
  setNightBotEnabled,
  updateNightBotConfig,
} from '../server/utils/nightBotStore.ts'
import {
  computeNightModeEndsAt,
  createDefaultNightBotConfig,
  hasSellOrderReducedOrGone,
  isNightModeExpired,
  planAutoCoverForBlock,
  planSlidingBuyAction,
  sanitizeNightBotConfig,
} from '../utils/nightBotModel.ts'

describe('night bot domain model and persistence', () => {
  test('sanitizeNightBotConfig clamps out-of-range values, enforces trlPct >= limitPct, and normalizes legacy pairs', () => {
    const cfg = sanitizeNightBotConfig({
      durationHours: 999,
      intervalSec: 5,
      reserveRatioPct: 120,
      minReserveUsd: -50,
      maxMutationsPerHour: 1,
      autoCoverLimitSharePct: 150,
      autoCoverAtrPreset: 'invalid',
      buyGapPct: 4,
      buyTargetDropPct: 10, // must clamp <= buyGapPct
      tailSlideDepthPct: 50,
      staleTailDepthPct: 30, // must clamp >= tailSlideDepthPct
      liftGapPct: 8,
      liftDropPct: 9, // must clamp <= liftGapPct - 0.5
      pairs: {
        'TON/USDT': { enabled: true, limitPct: 5, trlPct: 2, buyQuote: 2, maxActiveBuys: 99 },
        'INVALID PAIR': { enabled: true, limitPct: 3, trlPct: 6, buyQuote: 40, maxActiveBuys: 5 },
      },
    }, 'bybit')

    assert.equal(cfg.durationHours, 72)
    assert.equal(cfg.intervalSec, 15)
    assert.equal(cfg.reserveRatioPct, 90)
    assert.equal(cfg.minReserveUsd, 0)
    assert.equal(cfg.maxMutationsPerHour, 4)
    assert.equal(cfg.autoCoverLimitSharePct, 100)
    assert.equal(cfg.autoCoverAtrPreset, 'balanced')
    assert.equal(cfg.buyTargetDropPct, 4)
    assert.equal(cfg.staleTailDepthPct, 50)
    assert.equal(cfg.liftDropPct, 7.5)

    assert.equal('TON/USDT' in cfg.pairs, false)
    assert.equal('INVALID PAIR' in cfg.pairs, false)
    assert.ok(cfg.pairs['GRAM/USDT'])
    assert.equal(cfg.pairs['GRAM/USDT'].limitPct, 5)
    assert.equal(cfg.pairs['GRAM/USDT'].trlPct, 5) // clamped >= limitPct
    assert.equal(cfg.pairs['GRAM/USDT'].buyQuote, 6) // clamped >= $6
    assert.equal(cfg.pairs['GRAM/USDT'].maxActiveBuys, 30)
  })

  test('sanitizeNightBotConfig ignores empty strings, null, and booleans instead of coercing them to 0', () => {
    const base = createDefaultNightBotConfig()
    const cfg = sanitizeNightBotConfig({
      durationHours: '',
      intervalSec: null,
      reserveRatioPct: '   ',
      minReserveUsd: false,
      maxMutationsPerHour: [],
      autoCoverLimitSharePct: '',
      pairs: {
        'ETH/USDT': { enabled: true, limitPct: '', trlPct: null, buyQuote: ' ', maxActiveBuys: false },
      },
    }, 'bybit', base)

    assert.equal(cfg.durationHours, base.durationHours)
    assert.equal(cfg.intervalSec, base.intervalSec)
    assert.equal(cfg.reserveRatioPct, base.reserveRatioPct)
    assert.equal(cfg.minReserveUsd, base.minReserveUsd)
    assert.equal(cfg.maxMutationsPerHour, base.maxMutationsPerHour)
    assert.equal(cfg.autoCoverLimitSharePct, base.autoCoverLimitSharePct)
    assert.equal(cfg.pairs['ETH/USDT'].limitPct, base.pairs['ETH/USDT'].limitPct)
    assert.equal(cfg.pairs['ETH/USDT'].trlPct, base.pairs['ETH/USDT'].trlPct)
    assert.equal(cfg.pairs['ETH/USDT'].buyQuote, base.pairs['ETH/USDT'].buyQuote)
    assert.equal(cfg.pairs['ETH/USDT'].maxActiveBuys, base.pairs['ETH/USDT'].maxActiveBuys)
  })

  test('createDefaultNightBotConfig scopes pairs strictly to pinnedPairs when provided', () => {
    const cfg = createDefaultNightBotConfig(['BTC/USDT', 'TON/USDT', 'DOGE/USDT'], 'bybit')
    assert.deepEqual(Object.keys(cfg.pairs), ['BTC/USDT', 'GRAM/USDT', 'DOGE/USDT'])
    assert.equal('SOL/USDT' in cfg.pairs, false)
    assert.equal('ETH/USDT' in cfg.pairs, false)
    assert.equal(cfg.pairs['BTC/USDT'].enabled, true)
    assert.equal(cfg.pairs['GRAM/USDT'].enabled, true)
    assert.equal(cfg.pairs['DOGE/USDT'].enabled, false)
  })

  test('updateNightBotConfig immediately stops an active session when shortened duration is already expired', () => {
    const scope = 'zztest_night_bot_shortened_expiry'
    const file = getNightBotFilePath(scope)
    try {
      const pastStarted = Date.now() - 8 * 3_600_000
      fs.writeFileSync(
        file,
        JSON.stringify({
          enabled: true,
          startedAt: pastStarted,
          endsAt: pastStarted + 9 * 3_600_000,
          lastCycleAt: null,
          lastError: null,
          config: createDefaultNightBotConfig(),
          events: [],
        }),
        'utf8'
      )
      const loaded = getNightBotState(scope)
      assert.equal(loaded.enabled, true)

      const shortened = updateNightBotConfig({ durationHours: 6 }, scope)
      assert.equal(shortened.enabled, false)
      assert.equal(shortened.endsAt, null)
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test('planAutoCoverForBlock skips any block that already has a Limit or TRL leg and splits fresh blocks cleanly', () => {
    const baseArgs = {
      entryPrice: 1600,
      freeQty: 0.05,
      hasLimit: false,
      hasTrl: false,
      livePrice: 1600,
      limitPct: 3.5,
      trlPct: 6.5,
      limitSharePct: 60,
      tickSize: '0.01',
      qtyStep: '0.00001',
      minOrderQty: 0.0001,
      minOrderAmt: 5,
    }

    // Existing TRL leg (e.g. right after 60% limit filled!) MUST NOT trigger a duplicate limit order
    assert.equal(planAutoCoverForBlock({ ...baseArgs, hasTrl: true }), null)
    // Existing Limit leg MUST NOT trigger a duplicate TRL
    assert.equal(planAutoCoverForBlock({ ...baseArgs, hasLimit: true }), null)

    // Fresh uncovered block ($80) splits 60/40 into Limit + TRL
    const split = planAutoCoverForBlock(baseArgs)
    assert.ok(split)
    assert.equal(split.limitQty, 0.03)
    assert.equal(split.trlQty, 0.02)
    assert.equal(split.limitPrice, 1656)
    assert.equal(split.trlTarget, 1704)
    assert.equal(split.neededMutations, 2)

    // Small block ($9) where 40% TRL would fall under $5.50 falls back to 100% Limit
    const small = planAutoCoverForBlock({ ...baseArgs, freeQty: 0.0056 })
    assert.ok(small)
    assert.equal(small.limitQty, 0.0056)
    assert.equal(small.trlQty, 0)
    assert.equal(small.neededMutations, 1)
  })

  test('hasSellOrderReducedOrGone detects vanished or partially filled sell limits without flagging unchanged/new orders', () => {
    const prev = new Map([['o1', 0.1], ['o2', 0.2]])
    assert.equal(hasSellOrderReducedOrGone(prev, new Map([['o1', 0.1], ['o2', 0.2], ['o3', 0.05]])), false)
    assert.equal(hasSellOrderReducedOrGone(prev, new Map([['o1', 0.1]])), true) // o2 filled/vanished
    assert.equal(hasSellOrderReducedOrGone(prev, new Map([['o1', 0.06], ['o2', 0.2]])), true) // o1 partial fill
  })

  test('planSlidingBuyAction respects Anti-Knife, reserve floor on tail slide, walk, add, and lift rules', () => {
    const cfg = createDefaultNightBotConfig()
    const pairCfg = cfg.pairs['ETH/USDT']

    // Anti-Knife blocks all sliding buy actions
    assert.equal(
      planSlidingBuyAction({
        livePrice: 1700,
        tickSize: '0.01',
        fallingKnife: true,
        openBuyLimitPrices: [],
        activeBuyTriggers: [{ id: 'r1', blockId: 'buy_trailing', targetPrice: 1000, quoteAmount: 40 }],
        availableToDeploy: 500,
        pairConfig: pairCfg,
        config: cfg,
        addCooldownOk: true,
        newSlotCooldownOk: true,
        liftCooldownOk: true,
      }),
      null
    )

    // Sliding a deep $20 tail when availableToDeploy is only $5 MUST keep $20 (not breach reserve floor up to $40)
    const slideTight = planSlidingBuyAction({
      livePrice: 1700,
      tickSize: '0.01',
      fallingKnife: false,
      openBuyLimitPrices: [],
      activeBuyTriggers: [{ id: 'tail-1', blockId: 'buy_trailing', targetPrice: 950, quoteAmount: 20 }],
      availableToDeploy: 5,
      pairConfig: pairCfg,
      config: cfg,
      addCooldownOk: true,
      newSlotCooldownOk: true,
      liftCooldownOk: true,
    })
    assert.ok(slideTight && slideTight.kind === 'slide')
    assert.equal(slideTight.quoteAmount, 20)
    assert.equal(slideTight.targetPrice, 1649)

    // Sliding a deep $60 tail when pairCfg.buyQuote is $40 shrinks cleanly to $40 even with negative availableToDeploy
    const slideShrink = planSlidingBuyAction({
      livePrice: 1700,
      tickSize: '0.01',
      fallingKnife: false,
      openBuyLimitPrices: [],
      activeBuyTriggers: [{ id: 'tail-2', blockId: 'buy_trailing', targetPrice: 950, quoteAmount: 60 }],
      availableToDeploy: -100,
      pairConfig: pairCfg,
      config: cfg,
      addCooldownOk: true,
      newSlotCooldownOk: true,
      liftCooldownOk: true,
    })
    assert.ok(slideShrink && slideShrink.kind === 'slide')
    assert.equal(slideShrink.quoteAmount, 40)

    // Fresh add when gap >= 6%, under maxActiveBuys, and budget available
    const addFresh = planSlidingBuyAction({
      livePrice: 1700,
      tickSize: '0.01',
      fallingKnife: false,
      openBuyLimitPrices: [1500],
      activeBuyTriggers: [],
      availableToDeploy: 100,
      pairConfig: pairCfg,
      config: cfg,
      addCooldownOk: true,
      newSlotCooldownOk: true,
      liftCooldownOk: true,
    })
    assert.ok(addFresh && addFresh.kind === 'add')
    assert.equal(addFresh.targetPrice, 1649)
    assert.equal(addFresh.quoteAmount, 40)
  })

  test('isNightModeExpired and atomic nightBotStore persistence work per exchange scope', () => {
    const scope = 'zztest_night_bot_store'
    const file = getNightBotFilePath(scope)
    try {
      const initial = getNightBotState(scope)
      assert.equal(initial.enabled, false)

      const updated = updateNightBotConfig({ durationHours: 6, reserveRatioPct: 40 }, scope)
      assert.equal(updated.config.durationHours, 6)
      assert.equal(updated.config.reserveRatioPct, 40)

      const enabled = setNightBotEnabled(true, scope)
      assert.equal(enabled.enabled, true)
      assert.ok(enabled.startedAt && enabled.endsAt)
      assert.equal(enabled.endsAt, computeNightModeEndsAt(enabled.startedAt, 6))
      assert.equal(isNightModeExpired(enabled, enabled.startedAt + 1_000), false)
      assert.equal(isNightModeExpired(enabled, enabled.endsAt + 1), true)
      assert.ok(fs.existsSync(file))

      const stopped = setNightBotEnabled(false, scope)
      assert.equal(stopped.enabled, false)
      assert.equal(stopped.endsAt, null)
      assert.ok(stopped.events.length >= 2)

      const cleared = clearNightBotEvents(scope)
      assert.equal(cleared.events.length, 0)
    } finally {
      fs.rmSync(file, { force: true })
    }
  })
})
