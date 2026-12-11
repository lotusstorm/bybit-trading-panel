import { useServerExchange } from '~/server/exchanges'
import { getSpotInstrumentRules, normalizeSpotMarketBuyQuote, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { getServerTriggerById, isTriggerExecuting, listActiveServerTriggers, upsertServerTrigger } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  ATR_KNIFE_BOUNCE_MULT,
  calculateTargetPrice,
  computeAdaptiveTrailPct,
  getBlockSellOverAllocationError,
  getTriggerEditConflict,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  resolveAtrPreset,
  type AtrTrailPreset,
  type ServerTriggerMode,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { isHttpStatusCode } from '~/utils/httpErrors'

const BLOCK_ID_RE = /^[A-Za-z0-9_:-]{1,80}$/
const TRIGGER_ID_RE = /^[A-Za-z0-9_:/-]{1,160}$/

const assertEditableTrigger = (triggerId: string, exchangeId: string) => {
  if (!triggerId) return
  if (isTriggerExecuting(triggerId)) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
  }
  const conflict = getTriggerEditConflict(getServerTriggerById(triggerId, exchangeId))
  if (conflict) {
    throw createError({ statusCode: 409, statusMessage: conflict })
  }
}

const readBoundedRange = (val: unknown, name: string, min: number, max: number) => {
  const num = Number(val)
  if (!Number.isFinite(num) || num < min || num > max) {
    throw createError({ statusCode: 400, statusMessage: `${name} must be between ${min} and ${max}` })
  }
  return num
}

const readBoundedPositive = (val: unknown, name: string, max: number) => {
  const num = Number(val)
  if (!Number.isFinite(num) || num <= 0 || num > max) {
    throw createError({ statusCode: 400, statusMessage: `${name} must be between 0 and ${max}` })
  }
  return num
}

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody<Record<string, unknown>>(event)
  const exchange = useServerExchange()

  const pair = readValidatedPair(body?.pair, exchange.id)
  const rawId = typeof body?.id === 'string' ? body.id.trim() : ''
  if (rawId && !TRIGGER_ID_RE.test(rawId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid trigger id' })
  }
  assertEditableTrigger(rawId, exchange.id)
  const rawBlockId = typeof body?.blockId === 'string' ? body.blockId.trim() : ''
  const mode: ServerTriggerMode | null = body?.mode === 'trailing'
    ? 'trailing'
    : body?.mode === 'auto'
      ? 'auto'
      : body?.mode === 'trailing_buy'
        ? 'trailing_buy'
        : null

  if (!mode) {
    throw createError({ statusCode: 400, statusMessage: 'Valid mode (auto|trailing|trailing_buy) is required' })
  }

  if (mode === 'trailing_buy') {
    const blockId = rawBlockId || 'buy_trailing'
    if (!BLOCK_ID_RE.test(blockId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid blockId' })
    }
    const existingBuyRule = rawId ? getServerTriggerById(rawId, exchange.id) : null
    const targetPrice = readBoundedPositive(body.targetPrice ?? body.entryPrice, 'targetPrice', 1e9)
    const rawStrategy = body.trailStrategy === 'atr'
      ? 'atr'
      : body.trailStrategy === 'fixed'
        ? 'fixed'
        : (existingBuyRule?.trailStrategy ?? 'fixed')
    const trailStrategy: TrailStrategy = rawStrategy === 'atr' ? 'atr' : 'fixed'
    const atrPreset: AtrTrailPreset | undefined = trailStrategy === 'atr'
      ? resolveAtrPreset(body.atrPreset ?? existingBuyRule?.atrPreset)
      : undefined
    const fallbackTrailPct = Math.round(
      readBoundedRange(body.trailPct ?? existingBuyRule?.trailPct ?? 1.5, 'trailPct', MIN_TRAIL_PCT, MAX_TRAIL_PCT) * 100
    ) / 100
    const rawQty = Number(body.qty)
    const rawQuoteAmount = Number(body.quoteAmount)
    const hasQty = Number.isFinite(rawQty) && rawQty > 0
    const hasQuote = Number.isFinite(rawQuoteAmount) && rawQuoteAmount > 0
    if (hasQty && hasQuote) {
      throw createError({ statusCode: 400, statusMessage: 'Provide either qty or quoteAmount, not both' })
    }

    const symbol = pair.replace('/', '')
    const volatility = trailStrategy === 'atr' ? await getSpotVolatility(exchange, symbol) : null
    const antiKnifeActive = trailStrategy === 'atr'
      ? (volatility ? Boolean(volatility.fallingKnife) : Boolean(existingBuyRule?.antiKnifeActive))
      : false
    const trailPct = trailStrategy === 'atr'
      ? computeAdaptiveTrailPct({
          atrPct: volatility?.atrPct ?? existingBuyRule?.atrPct,
          preset: atrPreset,
          progressPct: 0,
          fallbackPct: fallbackTrailPct,
          knifeBounceMultiplier: antiKnifeActive ? ATR_KNIFE_BOUNCE_MULT : 1,
        })
      : fallbackTrailPct
    let normalizedQty = 0
    let normalizedQuoteAmount: number | undefined

    if (hasQty) {
      normalizedQty = readBoundedPositive(body.qty, 'qty', 1e12)
    } else {
      normalizedQuoteAmount = readBoundedPositive(body.quoteAmount, 'quoteAmount', 1e9)
    }

    try {
      const rules = await getSpotInstrumentRules(exchange, symbol)
      if (hasQty) {
        const normalized = normalizeSpotMarketOrder(
          { symbol, side: 'Buy', orderType: 'Market', qty: normalizedQty, price: targetPrice * (1 + trailPct / 100) },
          rules
        )
        normalizedQty = Number(normalized.qty)
      } else {
        const normalized = normalizeSpotMarketBuyQuote(
          { symbol, quoteAmount: normalizedQuoteAmount! },
          rules
        )
        normalizedQuoteAmount = Number(normalized.qty)
      }
    } catch (error) {
      // Re-throw explicit 400 validation errors (e.g., below Bybit minOrderAmt $5); ignore transient public fetch errors
      if (isHttpStatusCode(error, 400)) {
        throw error
      }
    }

    // Re-check after async rules fetch in case the trigger armed or executed while awaiting exchange rules
    assertEditableTrigger(rawId, exchange.id)

    const rule = upsertServerTrigger({
      id: rawId || undefined,
      exchangeId: exchange.id,
      pair,
      blockId,
      sourceOrderIds: [],
      mode,
      entryPrice: targetPrice,
      targetPrice,
      qty: normalizedQty,
      quoteAmount: normalizedQuoteAmount,
      profitPct: 0,
      trailPct,
      trailStrategy,
      atrPreset,
      atrValue: volatility?.atr,
      atrPct: volatility?.atrPct,
      antiKnifeActive: trailStrategy === 'atr' ? (volatility ? Boolean(volatility.fallingKnife) : existingBuyRule?.antiKnifeActive) : undefined,
    })

    return { success: true, rule }
  }

  if (!BLOCK_ID_RE.test(rawBlockId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid blockId is required' })
  }

  const preExistingRule = rawId ? getServerTriggerById(rawId, exchange.id) : null
  const entryPrice = readBoundedPositive(body.entryPrice, 'entryPrice', 1e9)
  let normalizedQty = readBoundedPositive(body.qty, 'qty', 1e12)
  const rawBlockQty = body.blockQty !== undefined && body.blockQty !== null && body.blockQty !== ''
    ? readBoundedPositive(body.blockQty, 'blockQty', 1e12)
    : undefined
  const profitPct = readBoundedPositive(body.profitPct, 'profitPct', 10_000)
  const trailStrategy: TrailStrategy = mode === 'trailing'
    ? (body.trailStrategy === 'atr'
        ? 'atr'
        : body.trailStrategy === 'fixed'
          ? 'fixed'
          : (preExistingRule?.trailStrategy ?? 'fixed'))
    : 'fixed'
  const atrPreset: AtrTrailPreset | undefined = mode === 'trailing' && trailStrategy === 'atr'
    ? resolveAtrPreset(body.atrPreset ?? preExistingRule?.atrPreset)
    : undefined
  const fallbackTrailPct = mode === 'trailing'
    ? Math.round(readBoundedRange(body.trailPct ?? preExistingRule?.trailPct ?? 1.5, 'trailPct', MIN_TRAIL_PCT, MAX_TRAIL_PCT) * 100) / 100
    : 0
  const sourceOrderIds = Array.isArray(body.sourceOrderIds)
    ? body.sourceOrderIds
        .filter((id): id is string => typeof id === 'string' && BLOCK_ID_RE.test(id))
        .slice(0, 200)
    : []

  const symbol = pair.replace('/', '')
  const volatility = mode === 'trailing' && trailStrategy === 'atr'
    ? await getSpotVolatility(exchange, symbol)
    : null
  const trailPct = mode === 'trailing'
    ? (trailStrategy === 'atr'
        ? computeAdaptiveTrailPct({
            atrPct: volatility?.atrPct ?? preExistingRule?.atrPct,
            preset: atrPreset,
            progressPct: 0,
            fallbackPct: fallbackTrailPct,
          })
        : fallbackTrailPct)
    : 0
  const targetPrice = calculateTargetPrice(entryPrice, profitPct)
  const effectiveFloorPrice = mode === 'trailing'
    ? targetPrice * (1 - trailPct / 100)
    : targetPrice

  try {
    const rules = await getSpotInstrumentRules(exchange, symbol)
    const normalized = normalizeSpotMarketOrder(
      { symbol, side: 'Sell', orderType: 'Market', qty: normalizedQty, price: effectiveFloorPrice },
      rules
    )
    normalizedQty = Number(normalized.qty)
  } catch (error) {
    // Re-throw explicit 400 validation errors (e.g., below exchange minOrderAmt/qtyStep); ignore transient public fetch errors
    if (isHttpStatusCode(error, 400)) {
      throw error
    }
  }

  // Re-verify edit conflict and block sell budget synchronously after async rules fetch (zero TOCTOU gap)
  assertEditableTrigger(rawId, exchange.id)

  const existingRule = rawId ? getServerTriggerById(rawId, exchange.id) : null
  const effectiveBlockQty = rawBlockQty ?? existingRule?.blockQty
  const isPriceOnlyMove = Boolean(
    existingRule
    && existingRule.pair === pair
    && existingRule.blockId === rawBlockId
    && normalizedQty <= existingRule.qty + 1e-8
  )
  if (!isPriceOnlyMove) {
    const overAllocError = getBlockSellOverAllocationError(listActiveServerTriggers(exchange.id), {
      pair,
      blockId: rawBlockId,
      excludeRuleId: rawId || undefined,
      newQty: normalizedQty,
      blockQty: effectiveBlockQty,
    })
    if (overAllocError) {
      throw createError({ statusCode: 400, statusMessage: overAllocError })
    }
  }

  const rule = upsertServerTrigger({
    id: rawId || undefined,
    exchangeId: exchange.id,
    pair,
    blockId: rawBlockId,
    sourceOrderIds,
    mode,
    entryPrice,
    qty: normalizedQty,
    blockQty: effectiveBlockQty,
    profitPct,
    trailPct,
    trailStrategy: mode === 'trailing' ? trailStrategy : undefined,
    atrPreset,
    atrValue: volatility?.atr,
    atrPct: volatility?.atrPct,
  })

  return { success: true, rule }
})
