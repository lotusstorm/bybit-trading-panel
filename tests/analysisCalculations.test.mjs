import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ref } from 'vue'

import { usePerformanceAnalysis } from '../composables/usePerformanceAnalysis.ts'
import { OrderSide } from '../utils/constants.ts'
import { MS_PER_DAY } from '../utils/analysisConfig.ts'
import { calculateGridBasket, calculateSourceBucketLedger } from '../utils/gridBasketCalculator.ts'
import { runTrailingSellBacktestWithCandles } from '../utils/trailingBacktest.ts'

const DAY = MS_PER_DAY
const MINUTE = 60_000

const approx = (actual, expected, epsilon = 0.000001) => {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`
  )
}

const buy = (id, price, qty, timestamp) => ({
  id,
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

const candle = (timestamp, open, high, low, close) => ({
  timestamp,
  open,
  high,
  low,
  close,
  volume: 0,
  turnover: 0,
})

describe('grid basket calculations', () => {
  it('keeps cash BE and total PnL consistent after profitable partial sells', () => {
    const jan = Date.UTC(2026, 0, 1)
    const feb = Date.UTC(2026, 1, 1)
    const basket = calculateGridBasket([
      buy('jan-buy', 100, 1, jan),
      buy('feb-buy', 80, 1, feb),
      sell('partial-sell', 120, 1, feb + DAY),
    ], 90, feb + 10 * DAY)

    approx(basket.buyAmount, 180)
    approx(basket.sellAmount, 120)
    approx(basket.openQty, 1)
    approx(basket.remainingCostBasis, 90)
    approx(basket.realizedPnl, 30)
    approx(basket.unrealizedPnl, 0)
    approx(basket.totalPnl, 30)
    approx(basket.cashBreakEvenPrice, 60)
    approx(basket.returnedCapitalPct, 120 / 180 * 100)
    assert.equal(basket.openBucketCount, 2)
  })

  it('attributes source ledger sells by FIFO while preserving global total PnL', () => {
    const jan = Date.UTC(2026, 0, 1)
    const feb = Date.UTC(2026, 1, 1)
    const ledger = calculateSourceBucketLedger([
      buy('jan-buy', 100, 1, jan),
      buy('feb-buy', 80, 1, feb),
      sell('partial-sell', 120, 1, feb + DAY),
    ], 90, feb + 10 * DAY)
    const janBucket = ledger.buckets.find(bucket => bucket.id === '2026-01')
    const febBucket = ledger.buckets.find(bucket => bucket.id === '2026-02')

    approx(ledger.realizedPnl, 20)
    approx(ledger.unrealizedPnl, 10)
    approx(ledger.totalPnl, 30)
    approx(ledger.cashBreakEvenPrice, 60)
    assert.equal(ledger.openBucketCount, 1)
    assert.equal(janBucket?.openQty, 0)
    approx(janBucket?.realizedPnl ?? 0, 20)
    approx(febBucket?.openQty ?? 0, 1)
    approx(febBucket?.breakEvenPrice ?? 0, 80)
  })

  it('caps oversells to the currently open quantity', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const basket = calculateGridBasket([
      buy('buy', 100, 1, startedAt),
      sell('oversell', 110, 2, startedAt + DAY),
    ], 100, startedAt + 2 * DAY)

    approx(basket.sellQty, 1)
    approx(basket.sellAmount, 110)
    approx(basket.realizedPnl, 10)
    assert.equal(basket.openQty, 0)
    assert.equal(basket.cashBreakEvenPrice, 0)
  })
})

describe('trailing sell candle backtest', () => {
  it('does not activate and stop a trailing lot inside the same candle', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const result = runTrailingSellBacktestWithCandles(
      [buy('buy', 100, 1, startedAt)],
      [candle(startedAt, 100, 110, 90, 104)],
      104,
      5,
      2
    )

    assert.equal(result.trailingSignals, 0)
    assert.equal(result.trackingCount, 1)
    approx(result.trailingUnrealizedPnl, 4)
  })

  it('allows the trailing stop on the next candle after activation', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const result = runTrailingSellBacktestWithCandles(
      [buy('buy', 100, 1, startedAt)],
      [
        candle(startedAt, 100, 110, 90, 104),
        candle(startedAt + 15 * MINUTE, 110, 111, 108, 108),
      ],
      108,
      5,
      2
    )

    assert.equal(result.trailingSignals, 1)
    approx(result.trailingRealizedPnl, 111 * 0.98 - 100)
    assert.equal(result.trackingCount, 0)
  })
})

describe('performance analysis', () => {
  it('calculates realized curve, winrate and profit factor from FIFO closed sells', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const { winrate, totalProfit, profitFactor, chartData } = usePerformanceAnalysis(ref([
      buy('buy-low', 100, 1, startedAt),
      buy('buy-high', 200, 1, startedAt + DAY),
      sell('sell-win', 150, 1, startedAt + 2 * DAY),
      sell('sell-loss', 180, 1, startedAt + 3 * DAY),
    ]))

    approx(winrate.value, 50)
    approx(totalProfit.value, 30)
    approx(profitFactor.value, 2.5)
    approx(chartData.value.datasets[0].data.at(-1), 30)
  })

  it('caps performance oversells to the currently open quantity', () => {
    const startedAt = Date.UTC(2026, 0, 1)
    const { winrate, totalProfit, profitFactor } = usePerformanceAnalysis(ref([
      buy('buy', 100, 1, startedAt),
      sell('oversell', 110, 2, startedAt + DAY),
    ]))

    approx(winrate.value, 100)
    approx(totalProfit.value, 10)
    assert.equal(profitFactor.value, Number.POSITIVE_INFINITY)
  })
})
