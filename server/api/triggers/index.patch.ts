import { useServerExchange } from '~/server/exchanges'
import {
  getRecentTriggerLivePrice,
  getServerTriggerById,
  isTriggerExecuting,
  recordTriggerLivePrice,
  saveServerTrigger,
} from '~/server/utils/autoTriggerStore'
import {
  getSpotInstrumentRules,
  normalizeSpotMarketOrder,
  type PublicSpotInstrumentRules,
} from '~/server/utils/instrumentRules'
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
import { isHttpStatusCode } from '~/utils/httpErrors'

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

  const existing = getServerTriggerById(rawId, exchange.id)
  if (!existing || existing.status !== 'active') {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  if (existing.mode !== 'trailing' && existing.mode !== 'trailing_buy') {
    throw createError({ statusCode: 400, statusMessage: 'Процент трейлинг-стопа можно менять только у TRL триггеров' })
  }

  const fetchLivePriceForArmed = async (symbol: string): Promise<number> => {
    try {
      const tickers = await exchange.fetchSpotTickers([symbol])
      const fetched = tickers[symbol.toUpperCase()]?.price ?? 0
      if (Number.isFinite(fetched) && fetched > 0) {
        recordTriggerLivePrice(symbol, fetched, exchange.id)
        return fetched
      }
    } catch {
      // Handled by caller when livePrice remains 0
    }
    return 0
  }

  let livePrice = getRecentTriggerLivePrice(existing.symbol, exchange.id)
  if (existing.armed && !(livePrice > 0)) {
    livePrice = await fetchLivePriceForArmed(existing.symbol)
    if (!(livePrice > 0)) {
      throw createError({
        statusCode: 503,
        statusMessage: 'Не удалось получить текущую цену для безопасного пересчёта активного стопа',
      })
    }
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

  const initial = computeUpdatedTrailPctRule(existing, fallbackPct, { livePrice, ...updateOptions })
  if (!initial.ok) {
    throw createError({ statusCode: initial.statusCode, statusMessage: initial.error })
  }

  // Validate base-coin sell & base-coin trailing_buy against exchange min/max notional rules
  let fetchedRules: PublicSpotInstrumentRules | null = null
  if (!isQuoteBuyTrigger(existing)) {
    try {
      fetchedRules = await getSpotInstrumentRules(exchange, existing.symbol)
      normalizeSpotMarketOrder(
        {
          symbol: existing.symbol,
          side: isBuyTriggerRule(existing) ? 'Buy' : 'Sell',
          orderType: 'Market',
          qty: existing.qty,
          price: getValidationFloorPrice(initial.rule),
        },
        fetchedRules
      )
    } catch (error) {
      if (isHttpStatusCode(error, 400)) {
        throw error
      }
    }
  }

  // Re-verify synchronously after async calls so state transitions (arming, ratcheting, sibling qty trim, execution) have zero TOCTOU gap
  let latest = getServerTriggerById(rawId, exchange.id)
  let latestLivePrice = getRecentTriggerLivePrice(latest?.symbol ?? existing.symbol, exchange.id) || livePrice
  if (latest?.armed && !(latestLivePrice > 0)) {
    latestLivePrice = await fetchLivePriceForArmed(latest.symbol)
    if (!(latestLivePrice > 0)) {
      throw createError({
        statusCode: 503,
        statusMessage: 'Не удалось получить текущую цену для безопасного пересчёта активного стопа',
      })
    }
    latest = getServerTriggerById(rawId, exchange.id)
  }

  if (isTriggerExecuting(rawId)) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
  }

  const finalCheck = computeUpdatedTrailPctRule(latest, fallbackPct, { livePrice: latestLivePrice, ...updateOptions })
  if (!finalCheck.ok) {
    throw createError({ statusCode: finalCheck.statusCode, statusMessage: finalCheck.error })
  }

  // Re-check notional synchronously on the latest rule qty/stop in case a sibling trigger trimmed latest.qty mid-await
  if (fetchedRules && !isQuoteBuyTrigger(finalCheck.rule)) {
    normalizeSpotMarketOrder(
      {
        symbol: finalCheck.rule.symbol,
        side: isBuyTriggerRule(finalCheck.rule) ? 'Buy' : 'Sell',
        orderType: 'Market',
        qty: finalCheck.rule.qty,
        price: getValidationFloorPrice(finalCheck.rule),
      },
      fetchedRules
    )
  }

  const saved = saveServerTrigger(finalCheck.rule, { exchangeId: exchange.id })
  if (!saved) {
    throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал или был удалён' })
  }
  return { success: true, rule: finalCheck.rule }
})
