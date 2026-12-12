import { useServerExchange } from '~/server/exchanges'
import {
  getServerTriggerById,
  isTriggerExecuting,
  saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import { normalizeSpotMarketBuyQuote } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { getSpotVolatility } from '~/server/utils/volatilityCache'
import {
  computeUpdatedTrailPctRule,
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  MAX_TRAIL_PCT,
  MIN_TRAIL_PCT,
  resolveAtrPreset,
  type AtrTrailPreset,
  type ServerAutoTriggerRule,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { getTriggerChecks, validateTriggerQty } from '~/server/utils/triggerValidation'

const TRIGGER_ID_RE = /^[A-Za-z0-9_:/-]{1,160}$/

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

  const trailStrategy: TrailStrategy = body?.trailStrategy === 'atr' ? 'atr' : 'fixed'
  const atrPreset: AtrTrailPreset | undefined = trailStrategy === 'atr'
    ? resolveAtrPreset(body?.atrPreset)
    : undefined
  const rawTrailPct = parseTrailPctInput(body?.trailPct)
  if (trailStrategy === 'fixed' && (!Number.isFinite(rawTrailPct) || rawTrailPct < MIN_TRAIL_PCT || rawTrailPct > MAX_TRAIL_PCT)) {
    throw createError({
      statusCode: 400,
      statusMessage: `trailPct must be between ${MIN_TRAIL_PCT} and ${MAX_TRAIL_PCT}`,
    })
  }

  if (isTriggerExecuting(rawId)) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
  }

  const existing = getServerTriggerById(rawId, exchange.storageId)
  if (!existing || existing.status !== 'active') {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  if (existing.mode !== 'trailing' && existing.mode !== 'trailing_buy') {
    throw createError({ statusCode: 400, statusMessage: 'Процент трейлинг-стопа можно менять только у TRL триггеров' })
  }

  const volatility = trailStrategy === 'atr' ? await getSpotVolatility(exchange, existing.symbol) : null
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

  const finalCheck = computeUpdatedTrailPctRule(latest, fallbackPct, { livePrice, ...updateOptions })
  if (!finalCheck.ok) {
    throw createError({ statusCode: finalCheck.statusCode, statusMessage: finalCheck.error })
  }

  const rule = finalCheck.rule
  if (isQuoteBuyTrigger(rule)) {
    normalizeSpotMarketBuyQuote({ symbol: rule.symbol, quoteAmount: rule.quoteAmount! }, rules)
  } else {
    const qty = validateTriggerQty(rule.symbol, isBuyTriggerRule(rule) ? 'Buy' : 'Sell', rule.qty, rules, livePrice, getValidationFloorPrice(rule))
    if (qty !== rule.qty) throw createError({ statusCode: 409, statusMessage: 'Изменился шаг объёма инструмента' })
  }

  const saved = saveServerTrigger(finalCheck.rule, { exchangeId: exchange.storageId })
  if (!saved) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  return { success: true, rule: finalCheck.rule }
})
