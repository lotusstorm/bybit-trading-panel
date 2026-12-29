import { useServerExchange } from '~/server/exchanges'
import {
  getServerTriggerById,
  isTriggerExecuting,
  listServerTriggers,
  saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import { getTriggerChecks, normalizeSpotMarketBuyQuote, validateTriggerQty } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { readBoundedPositive, TRIGGER_ID_RE } from '~/server/utils/orderValidation'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  computeArmedTrailingRule,
  computeUpdatedTrailPctRule,
  getBlockSellOverAllocationError,
  isAtrTrailRule,
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  resolveAtrPreset,
  type AtrTrailPreset,
  type ServerAutoTriggerRule,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'

const parseTrailPctInput = (value: unknown): number => {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim().length > 0) return Number(value)
  return Number.NaN
}

const getValidationFloorPrice = (rule: ServerAutoTriggerRule): number => {
  if (rule.armed && rule.trailStopPrice > 0) return rule.trailStopPrice
  return isBuyTriggerRule(rule)
    ? rule.targetPrice * (1 + rule.trailPct / 100)
    : rule.targetPrice * (1 - rule.trailPct / 100)
}

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody<Record<string, unknown>>(event)
  const exchange = useServerExchange()

  const rawId = typeof body?.id === 'string' ? body.id.trim() : ''
  if (!rawId || !TRIGGER_ID_RE.test(rawId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid trigger id is required' })
  }

  const hasArmNow = body?.armNow === true
  const hasQuotePatch = body?.quoteAmount !== undefined && body?.quoteAmount !== null && body?.quoteAmount !== ''
  const hasQtyPatch = body?.qty !== undefined && body?.qty !== null && body?.qty !== ''
  const hasTrailPatch = body?.trailPct !== undefined || body?.trailStrategy !== undefined || body?.atrPreset !== undefined

  if (hasArmNow && (hasTrailPatch || hasQtyPatch || hasQuotePatch)) {
    throw createError({ statusCode: 400, statusMessage: 'Активацию трейлинга нужно выполнять отдельным действием' })
  }
  if (hasQuotePatch && hasQtyPatch) {
    throw createError({ statusCode: 400, statusMessage: 'Укажи либо quoteAmount, либо qty' })
  }

  const trailStrategy: TrailStrategy = body?.trailStrategy === 'atr' ? 'atr' : 'fixed'
  const atrPreset: AtrTrailPreset | undefined = trailStrategy === 'atr'
    ? resolveAtrPreset(body?.atrPreset)
    : undefined
  const rawTrailPct = parseTrailPctInput(body?.trailPct)
  if (hasTrailPatch && trailStrategy === 'fixed' && (!Number.isFinite(rawTrailPct) || rawTrailPct < MIN_TRAIL_PCT || rawTrailPct > MAX_TRAIL_PCT)) {
    throw createError({
      statusCode: 400,
      statusMessage: `trailPct must be between ${MIN_TRAIL_PCT} and ${MAX_TRAIL_PCT}`,
    })
  }
  if (!hasArmNow && !hasTrailPatch && !hasQtyPatch && !hasQuotePatch) {
    throw createError({ statusCode: 400, statusMessage: 'Не указаны поля для обновления триггера' })
  }

  if (isTriggerExecuting(rawId)) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
  }

  const existing = getServerTriggerById(rawId, exchange.storageId)
  if (!existing || existing.status !== 'active') {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  if (hasArmNow) {
    if (existing.mode !== 'trailing' && existing.mode !== 'trailing_buy') {
      throw createError({ statusCode: 400, statusMessage: 'Мгновенная активация доступна только для TRL-ордеров' })
    }
    if (existing.armed) {
      throw createError({ statusCode: 409, statusMessage: 'Трейлинг уже активирован и сопровождает цену' })
    }
  }
  if (hasTrailPatch && existing.mode !== 'trailing' && existing.mode !== 'trailing_buy') {
    throw createError({ statusCode: 400, statusMessage: 'Процент трейлинг-стопа можно менять только у TRL триггеров' })
  }
  if (hasQuotePatch && !isBuyTriggerRule(existing)) {
    throw createError({ statusCode: 400, statusMessage: 'Сумму в котируемой валюте можно менять только у TRL BUY триггеров' })
  }
  const requestedQuoteAmount = hasQuotePatch ? readBoundedPositive(body.quoteAmount, 'quoteAmount', 1e9) : undefined
  const requestedQty = hasQtyPatch ? readBoundedPositive(body.qty, 'qty', 1e12) : undefined

  const needsVolatility = (hasTrailPatch && trailStrategy === 'atr') || (hasArmNow && isAtrTrailRule(existing))
  const volatility = needsVolatility
    ? await getSpotVolatility(exchange, existing.symbol)
    : null
  const updateOptions = {
    trailStrategy,
    atrPreset,
    atrValue: volatility?.atr,
    atrPct: volatility?.atrPct,
    antiKnifeActive: trailStrategy === 'atr' && isBuyTriggerRule(existing)
      ? (volatility ? Boolean(volatility.fallingKnife) : undefined)
      : undefined,
  }
  const fallbackPct = Number.isFinite(rawTrailPct) && rawTrailPct > 0 ? rawTrailPct : existing.trailPct

  const { rules, livePrice } = await getTriggerChecks(exchange, existing.symbol)
  const latest = getServerTriggerById(rawId, exchange.storageId)
  if (isTriggerExecuting(rawId)) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
  }
  if (!latest || latest.status !== 'active') {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }

  let rule: ServerAutoTriggerRule
  if (hasArmNow) {
    const armCheck = computeArmedTrailingRule(latest, livePrice, {
      atrValue: volatility?.atr,
      atrPct: volatility?.atrPct,
      antiKnifeActive: volatility ? Boolean(volatility.fallingKnife) : undefined,
    })
    if (!armCheck.ok) {
      throw createError({ statusCode: armCheck.statusCode, statusMessage: armCheck.error })
    }
    rule = armCheck.rule
  } else if (hasTrailPatch) {
    const finalCheck = computeUpdatedTrailPctRule(latest, fallbackPct, { livePrice, ...updateOptions })
    if (!finalCheck.ok) {
      throw createError({ statusCode: finalCheck.statusCode, statusMessage: finalCheck.error })
    }
    rule = finalCheck.rule
  } else {
    rule = { ...latest, updatedAt: Date.now() }
  }

  const isBuy = isBuyTriggerRule(rule)
  if (requestedQuoteAmount !== undefined) {
    const normalizedQuote = Number(normalizeSpotMarketBuyQuote({ symbol: rule.symbol, quoteAmount: requestedQuoteAmount }, rules).qty)
    rule = { ...rule, quoteAmount: normalizedQuote, qty: 0 }
  } else if (requestedQty !== undefined) {
    const floorPrice = rule.mode === 'auto' ? rule.targetPrice : getValidationFloorPrice(rule)
    const checkPrices = rule.armed ? [livePrice, floorPrice] : [livePrice, rule.targetPrice, floorPrice]
    const normalizedQty = validateTriggerQty(rule.symbol, isBuy ? 'Buy' : 'Sell', requestedQty, rules, ...checkPrices)
    if (!isBuy) {
      const overAllocError = getBlockSellOverAllocationError(listServerTriggers(rule.pair, exchange.storageId), {
        pair: rule.pair,
        blockId: rule.blockId,
        excludeRuleId: rule.id,
        newQty: normalizedQty,
        blockQty: rule.blockQty,
      })
      if (overAllocError) {
        throw createError({ statusCode: 409, statusMessage: overAllocError })
      }
    }
    rule = { ...rule, qty: normalizedQty, quoteAmount: undefined }
  } else if (isQuoteBuyTrigger(rule)) {
    normalizeSpotMarketBuyQuote({ symbol: rule.symbol, quoteAmount: rule.quoteAmount! }, rules)
  } else {
    const floorPrice = rule.mode === 'auto' ? rule.targetPrice : getValidationFloorPrice(rule)
    const qty = validateTriggerQty(rule.symbol, isBuy ? 'Buy' : 'Sell', rule.qty, rules, livePrice, floorPrice)
    if (qty !== rule.qty) throw createError({ statusCode: 409, statusMessage: 'Изменился шаг объёма инструмента' })
  }

  const saved = saveServerTrigger(rule, { exchangeId: exchange.storageId })
  if (!saved) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  return { success: true, rule }
})
