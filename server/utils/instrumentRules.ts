import type { IServerExchange } from '~/server/exchanges/types'
import { getRecentTriggerLivePrice } from '~/server/utils/autoTriggerStore'
import type { ValidatedOrder } from '~/server/utils/orderValidation'
import type { InstrumentRules } from '~/types'
import { getStepDecimals } from '~/utils/numberFormat'

type RoundingMode = 'floor' | 'ceil' | 'nearest'

type NormalizedSpotOrder = Omit<ValidatedOrder, 'qty' | 'price'> & {
  qty: string
  price: string
}

interface NormalizedSpotMarketOrder {
  symbol: string
  side: 'Buy' | 'Sell'
  orderType: 'Market'
  qty: string
}

type SpotInstrumentRules = Omit<InstrumentRules, 'pair'>
type PublicSpotInstrumentRules = InstrumentRules

type InstrumentExchangePort = Pick<IServerExchange, 'id' | 'fetchSpotInstruments' | 'fetchSpotInstrument' | 'storageId'>

const httpError = (statusCode: number, statusMessage: string) => {
  if (typeof createError === 'function') {
    return createError({ statusCode, statusMessage })
  }
  return Object.assign(new Error(statusMessage), { statusCode, statusMessage })
}

const badRequest = (statusMessage: string) => httpError(400, statusMessage)

const readPositiveFilterNumber = (value: unknown, fallback = 0) => {
  const numberValue = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback
}

const formatByStep = (value: number, step: string) => {
  const decimals = Math.min(18, Math.max(0, getStepDecimals(step, 0)))
  const text = value.toFixed(decimals)
  const trimmed = text.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
  return trimmed === '-0' ? '0' : trimmed
}

const roundToStep = (value: number, step: string, mode: RoundingMode) => {
  const stepValue = readPositiveFilterNumber(step)
  if (stepValue <= 0) return value

  const quotient = value / stepValue
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(quotient)) * 8
  const units = mode === 'ceil'
    ? Math.ceil(quotient - epsilon)
    : mode === 'nearest'
      ? Math.round(quotient)
      : Math.floor(quotient + epsilon)

  const rounded = units * stepValue
  return Number(formatByStep(rounded, step))
}

const assertRange = (value: number, min: number, max: number, field: string) => {
  if (min > 0 && value < min) {
    throw badRequest(`${field} is below exchange minimum ${min}`)
  }

  if (max > 0 && value > max) {
    throw badRequest(`${field} is above exchange maximum ${max}`)
  }
}

const INSTRUMENT_RULES_TTL_MS = 10 * 60_000
const MAX_SINGLE_RULE_CACHE = 200

const allSpotRulesCache = new Map<string, {
  fetchedAt: number
  rules: PublicSpotInstrumentRules[]
  bySymbol: Map<string, PublicSpotInstrumentRules>
}>()
const allSpotRulesInFlight = new Map<string, Promise<PublicSpotInstrumentRules[]>>()
const singleRuleCache = new Map<string, { fetchedAt: number; rules: PublicSpotInstrumentRules }>()

const setSingleRuleCache = (key: string, entry: { fetchedAt: number; rules: PublicSpotInstrumentRules }) => {
  singleRuleCache.delete(key)
  singleRuleCache.set(key, entry)
  while (singleRuleCache.size > MAX_SINGLE_RULE_CACHE) {
    const oldest = singleRuleCache.keys().next().value
    if (oldest === undefined) break
    singleRuleCache.delete(oldest)
  }
}

export const getAllSpotInstrumentRules = async (
  exchange: InstrumentExchangePort,
  quoteCoin = 'USDT'
): Promise<PublicSpotInstrumentRules[]> => {
  const exchangeKey = exchange.storageId ?? exchange.id
  const now = Date.now()
  const cached = allSpotRulesCache.get(exchangeKey)
  if (cached && now - cached.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
    return cached.rules.filter(item => item.quoteCoin === quoteCoin)
  }

  const inflight = allSpotRulesInFlight.get(exchangeKey)
  if (inflight) {
    const all = await inflight
    return all.filter(item => item.quoteCoin === quoteCoin)
  }

  const task = (async () => {
    try {
      const rules = (await exchange.fetchSpotInstruments())
        .toSorted((a, b) => a.pair.localeCompare(b.pair))

      const bySymbol = new Map<string, PublicSpotInstrumentRules>()
      for (const rule of rules) bySymbol.set(rule.symbol, rule)

      allSpotRulesCache.set(exchangeKey, { fetchedAt: Date.now(), rules, bySymbol })
      if (allSpotRulesCache.size > 20) allSpotRulesCache.delete(allSpotRulesCache.keys().next().value!)
      return rules
    } finally {
      allSpotRulesInFlight.delete(exchangeKey)
    }
  })()

  allSpotRulesInFlight.set(exchangeKey, task)
  const all = await task
  return all.filter(item => item.quoteCoin === quoteCoin)
}

export const getSpotInstrumentRules = async (
  exchange: InstrumentExchangePort,
  symbol: string
): Promise<PublicSpotInstrumentRules> => {
  const exchangeKey = exchange.storageId ?? exchange.id
  const normalizedSymbol = symbol.trim().toUpperCase()
  const now = Date.now()

  const cachedAll = allSpotRulesCache.get(exchangeKey)
  if (cachedAll && now - cachedAll.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
    const hit = cachedAll.bySymbol.get(normalizedSymbol)
    if (hit) return hit
  }

  const singleKey = `${exchangeKey}:${normalizedSymbol}`
  const singleHit = singleRuleCache.get(singleKey)
  if (singleHit && now - singleHit.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
    return singleHit.rules
  }

  const rules = await exchange.fetchSpotInstrument(normalizedSymbol)
  if (!rules) {
    throw badRequest(`Symbol ${normalizedSymbol} is not available for spot trading`)
  }

  setSingleRuleCache(singleKey, { fetchedAt: Date.now(), rules })
  return rules
}

export const normalizeSpotPrice = (
  priceValue: number,
  side: 'Buy' | 'Sell',
  rules: SpotInstrumentRules
): string => {
  const priceMode = side === 'Sell' ? 'ceil' : 'floor'
  const price = roundToStep(priceValue, rules.tickSize, priceMode)
  if (price <= 0) {
    throw badRequest(`price is too small for exchange tick ${rules.tickSize}`)
  }
  return formatByStep(price, rules.tickSize)
}

export const normalizeSpotLimitOrder = (
  order: Omit<ValidatedOrder, 'orderType'> & { orderType?: ValidatedOrder['orderType'] },
  rules: SpotInstrumentRules
): NormalizedSpotOrder => {
  const priceMode = order.side === 'Sell' ? 'ceil' : 'floor'
  const qty = roundToStep(order.qty, rules.qtyStep, 'floor')
  const price = roundToStep(order.price, rules.tickSize, priceMode)

  if (qty <= 0) {
    throw badRequest(`qty is too small for exchange step ${rules.qtyStep}`)
  }

  if (price <= 0) {
    throw badRequest(`price is too small for exchange tick ${rules.tickSize}`)
  }

  assertRange(qty, rules.minOrderQty, rules.maxOrderQty, 'qty')

  const orderAmount = qty * price
  assertRange(orderAmount, rules.minOrderAmt, rules.maxOrderAmt, 'order amount')

  return {
    symbol: order.symbol,
    side: order.side,
    orderType: 'Limit',
    qty: formatByStep(qty, rules.qtyStep),
    price: formatByStep(price, rules.tickSize),
  }
}

export const normalizeSpotMarketOrder = (
  order: ValidatedOrder,
  rules: SpotInstrumentRules
): NormalizedSpotMarketOrder => {
  const qty = roundToStep(order.qty, rules.qtyStep, 'floor')

  if (qty <= 0) {
    throw badRequest(`qty is too small for exchange step ${rules.qtyStep}`)
  }

  assertRange(qty, rules.minOrderQty, rules.maxMarketOrderQty ?? rules.maxOrderQty, 'qty')

  if (order.price > 0) {
    const estimatedAmount = qty * order.price
    assertRange(estimatedAmount, rules.minOrderAmt, rules.maxOrderAmt, 'order amount')
  }

  return {
    symbol: order.symbol,
    side: order.side,
    orderType: 'Market',
    qty: formatByStep(qty, rules.qtyStep),
  }
}

export const normalizeSpotMarketBuyQuote = (
  order: { symbol: string; quoteAmount: number },
  rules: SpotInstrumentRules
): NormalizedSpotMarketOrder => {
  const quoteStep = rules.quotePrecision || '0.01'
  const amount = roundToStep(order.quoteAmount, quoteStep, 'floor')

  if (amount <= 0) {
    throw badRequest(`quoteAmount is too small for exchange precision ${quoteStep}`)
  }

  assertRange(amount, rules.minOrderAmt, rules.maxOrderAmt, 'order amount')

  return {
    symbol: order.symbol,
    side: 'Buy',
    orderType: 'Market',
    qty: formatByStep(amount, quoteStep),
  }
}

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
    throw httpError(503, 'Не удалось проверить цену и ограничения инструмента')
  }
}

export const normalizeTriggerTarget = (
  value: number, side: 'Buy' | 'Sell', rules: PublicSpotInstrumentRules, livePrice: number, requireFuture: boolean
) => {
  const price = Number(normalizeSpotPrice(value, side, rules))
  if (requireFuture && (side === 'Sell' ? price <= livePrice : price >= livePrice)) {
    throw badRequest('Цена активации уже достигнута. Уточните цель')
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
