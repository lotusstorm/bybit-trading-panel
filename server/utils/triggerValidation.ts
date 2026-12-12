import { createError } from 'h3'
import type { IServerExchange } from '~/server/exchanges/types'
import { getRecentTriggerLivePrice } from './autoTriggerStore'
import { getSpotInstrumentRules, normalizeSpotMarketOrder, normalizeSpotPrice, type PublicSpotInstrumentRules } from './instrumentRules'

export const getTriggerChecks = async (exchange: IServerExchange, symbol: string) => {
  try {
    const rules = await getSpotInstrumentRules(exchange, symbol)
    if (!(Number(rules.tickSize) > 0 && Number(rules.qtyStep) > 0)) throw new Error('Invalid instrument')
    const recent = () => getRecentTriggerLivePrice(symbol, exchange.storageId, 3000)
    const price = recent() || (await exchange.fetchSpotTickers([symbol]))[symbol]?.price
    const livePrice = recent() || price
    if (!livePrice || !Number.isFinite(livePrice) || livePrice <= 0) throw new Error('Invalid price')
    return { rules, livePrice }
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Не удалось проверить цену и ограничения инструмента' })
  }
}

export const normalizeTriggerTarget = (
  value: number, side: 'Buy' | 'Sell', rules: PublicSpotInstrumentRules, livePrice: number, requireFuture: boolean
) => {
  const price = Number(normalizeSpotPrice(value, side, rules))
  if (requireFuture && (side === 'Sell' ? price <= livePrice : price >= livePrice)) {
    throw createError({ statusCode: 400, statusMessage: 'Цена активации уже достигнута. Уточните цель' })
  }
  return price
}

export const validateTriggerQty = (
  symbol: string, side: 'Buy' | 'Sell', qty: number, rules: PublicSpotInstrumentRules, ...prices: number[]
) => {
  let normalized = qty
  for (const price of prices) {
    normalized = Number(normalizeSpotMarketOrder({ symbol, side, orderType: 'Market', qty, price }, rules).qty)
  }
  return normalized
}
