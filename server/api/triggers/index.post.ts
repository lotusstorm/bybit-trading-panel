import { useServerExchange } from '~/server/exchanges'
import { normalizeSpotMarketBuyQuote } from '~/server/utils/instrumentRules'
import { prepareSellCheck } from '~/server/utils/sellGuard'
import type { SellSnapshot } from '~/utils/sellSnapshot'
import { checkAuth } from '~/server/utils/jwt'
import { getServerTriggerById, isTriggerExecuting, listServerTriggers, upsertServerTrigger } from '~/server/utils/autoTriggerStore'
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
import { getTriggerChecks, normalizeTriggerTarget, validateTriggerQty } from '~/server/utils/triggerValidation'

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
  assertEditableTrigger(rawId, exchange.storageId)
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

  const original = rawId ? getServerTriggerById(rawId, exchange.storageId) : null
  const verifyEdit = () => {
    assertEditableTrigger(rawId, exchange.storageId)
    if (original && (original !== getServerTriggerById(rawId, exchange.storageId)
      || original.pair !== pair || original.mode !== mode || original.blockId !== rawBlockId)) {
      throw createError({ statusCode: 409, statusMessage: 'Параметры правила изменились' })
    }
  }

  if (mode === 'trailing_buy') {
    const blockId = rawBlockId || 'buy_trailing'
    if (!BLOCK_ID_RE.test(blockId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid blockId' })
    }
    const existingBuyRule = original
    const rawTarget = readBoundedPositive(body.targetPrice ?? body.entryPrice, 'targetPrice', 1e9)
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

    const { rules, livePrice } = await getTriggerChecks(exchange, symbol)
    const targetPrice = normalizeTriggerTarget(rawTarget, 'Buy', rules, livePrice, Boolean(rawId))
    if (hasQty) {
      normalizedQty = validateTriggerQty(symbol, 'Buy', normalizedQty, rules, livePrice, targetPrice, targetPrice * (1 + trailPct / 100))
    } else {
      normalizedQuoteAmount = Number(normalizeSpotMarketBuyQuote({ symbol, quoteAmount: normalizedQuoteAmount! }, rules).qty)
    }
    verifyEdit()

    const rule = upsertServerTrigger({
      id: rawId || undefined,
      exchangeId: exchange.storageId,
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

  const preExistingRule = original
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
  if (Array.isArray(body.sourceOrderIds) && (body.sourceOrderIds.length > 200
    || body.sourceOrderIds.some(id => typeof id !== 'string' || !BLOCK_ID_RE.test(id)))) {
    throw createError({ statusCode: 400, statusMessage: 'Некорректный состав блока' })
  }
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
  const snapshot = body.snapshot as SellSnapshot | undefined
  if (snapshot && (snapshot.blockId !== rawBlockId || snapshot.blockQty !== rawBlockQty
    || !Array.isArray(snapshot.sourceOrderIds) || snapshot.sourceOrderIds.join() !== sourceOrderIds.join())) {
    throw createError({ statusCode: 409, statusMessage: 'Состав блока изменился' })
  }
  const check = original ? undefined : await prepareSellCheck(exchange, symbol, pair, snapshot ?? {
    blockId: rawBlockId, sourceOrderIds, blockQty: rawBlockQty ?? 0, lockedQty: 0,
    method: 'grid', orders: '[]', triggers: '[]',
  }, { qty: normalizedQty })
  const { rules, livePrice } = await getTriggerChecks(exchange, symbol)
  const targetPrice = normalizeTriggerTarget(
    readBoundedPositive(body.targetPrice ?? calculateTargetPrice(entryPrice, profitPct), 'targetPrice', 1e9),
    'Sell', rules, livePrice, mode === 'auto' || Boolean(rawId)
  )
  if (targetPrice <= entryPrice) {
    throw createError({ statusCode: 400, statusMessage: 'Цель должна быть выше цены входа' })
  }
  const stop = mode === 'trailing' ? targetPrice * (1 - trailPct / 100) : targetPrice
  normalizedQty = validateTriggerQty(symbol, 'Sell', normalizedQty, rules, livePrice, targetPrice, stop)
  verifyEdit()

  const existingRule = original
  const active = listServerTriggers(pair, exchange.storageId)
  if (active.some(item => item.status === 'pending' && item.blockId === rawBlockId)) {
    throw createError({ statusCode: 409, statusMessage: 'Дождитесь сверки заявки по блоку' })
  }
  if (existingRule && (existingRule.qty !== normalizedQty || existingRule.entryPrice !== entryPrice
    || existingRule.sourceOrderIds.join() !== sourceOrderIds.join())) {
    throw createError({ statusCode: 409, statusMessage: 'Объём или состав правила изменился' })
  }
  check?.()
  const effectiveBlockQty = existingRule?.blockQty ?? rawBlockQty
  if (!existingRule) {
    const overAllocError = getBlockSellOverAllocationError(active, {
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
    exchangeId: exchange.storageId,
    pair,
    blockId: rawBlockId,
    sourceOrderIds,
    mode,
    entryPrice,
    qty: normalizedQty,
    blockQty: effectiveBlockQty,
    profitPct: (targetPrice / entryPrice - 1) * 100,
    targetPrice,
    trailPct,
    trailStrategy: mode === 'trailing' ? trailStrategy : undefined,
    atrPreset,
    atrValue: volatility?.atr,
    atrPct: volatility?.atrPct,
  })

  return { success: true, rule }
})
