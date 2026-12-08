import type { ValidatedOrder } from '~/server/utils/orderValidation'
import type { InstrumentRules } from '~/types'
import { getStepDecimals } from '~/utils/numberFormat'

type SpotInstrument = {
    symbol?: string
    baseCoin?: string
    quoteCoin?: string
    status?: string
    lotSizeFilter?: {
        basePrecision?: string
        minOrderQty?: string
        maxOrderQty?: string
        minOrderAmt?: string
        maxOrderAmt?: string
        maxLimitOrderQty?: string
    }
    priceFilter?: {
        tickSize?: string
    }
}

type RoundingMode = 'floor' | 'ceil' | 'nearest'

export type NormalizedSpotOrder = Omit<ValidatedOrder, 'qty' | 'price' | 'takeProfit' | 'stopLoss'> & {
    qty: string
    price: string
    takeProfit?: string
    stopLoss?: string
}

export type SpotInstrumentRules = Omit<InstrumentRules, 'pair'>
export type PublicSpotInstrumentRules = InstrumentRules

const readPositiveFilterNumber = (value: unknown, fallback = 0) => {
    const numberValue = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback
}

const formatByStep = (value: number, step: string) => {
    const decimals = getStepDecimals(step, 0)
    const text = value.toFixed(decimals)
    return text.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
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
        throw createError({
            statusCode: 400,
            statusMessage: `${field} is below Bybit minimum ${min}`,
        })
    }

    if (max > 0 && value > max) {
        throw createError({
            statusCode: 400,
            statusMessage: `${field} is above Bybit maximum ${max}`,
        })
    }
}

export const mapSpotInstrumentRules = (item: SpotInstrument): PublicSpotInstrumentRules | null => {
    if (!item.symbol || !item.baseCoin || !item.quoteCoin || item.status !== 'Trading') return null

    const lotSizeFilter = item.lotSizeFilter ?? {}
    const priceFilter = item.priceFilter ?? {}
    const qtyStep = lotSizeFilter.basePrecision || lotSizeFilter.minOrderQty || '1'
    const tickSize = priceFilter.tickSize || '0.01'

    return {
        symbol: item.symbol,
        pair: `${item.baseCoin}/${item.quoteCoin}`,
        baseCoin: item.baseCoin,
        quoteCoin: item.quoteCoin,
        status: item.status,
        qtyStep,
        tickSize,
        minOrderQty: readPositiveFilterNumber(lotSizeFilter.minOrderQty),
        maxOrderQty: readPositiveFilterNumber(lotSizeFilter.maxLimitOrderQty || lotSizeFilter.maxOrderQty),
        minOrderAmt: readPositiveFilterNumber(lotSizeFilter.minOrderAmt),
        maxOrderAmt: readPositiveFilterNumber(lotSizeFilter.maxOrderAmt),
    }
}

const INSTRUMENT_RULES_TTL_MS = 10 * 60_000

let allSpotRulesCache: {
    fetchedAt: number
    rules: PublicSpotInstrumentRules[]
    bySymbol: Map<string, PublicSpotInstrumentRules>
} | null = null
let allSpotRulesInFlight: Promise<PublicSpotInstrumentRules[]> | null = null
const singleRuleCache = new Map<string, { fetchedAt: number; rules: PublicSpotInstrumentRules }>()

export const getAllSpotInstrumentRules = async (
    client: ReturnType<typeof useBybitClient>,
    quoteCoin = 'USDT'
): Promise<PublicSpotInstrumentRules[]> => {
    const now = Date.now()
    if (allSpotRulesCache && now - allSpotRulesCache.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
        return allSpotRulesCache.rules.filter(item => item.quoteCoin === quoteCoin)
    }
    if (allSpotRulesInFlight) {
        const all = await allSpotRulesInFlight
        return all.filter(item => item.quoteCoin === quoteCoin)
    }

    allSpotRulesInFlight = (async () => {
        try {
            const response = await client.getInstrumentsInfo({ category: 'spot' })
            if (response.retCode !== 0) {
                throw createError({
                    statusCode: 400,
                    statusMessage: response.retMsg,
                })
            }

            const rules = ((response.result?.list ?? []) as SpotInstrument[])
                .map(mapSpotInstrumentRules)
                .filter((item): item is PublicSpotInstrumentRules => Boolean(item))
                .sort((a, b) => a.pair.localeCompare(b.pair))

            const bySymbol = new Map<string, PublicSpotInstrumentRules>()
            for (const rule of rules) bySymbol.set(rule.symbol, rule)

            allSpotRulesCache = { fetchedAt: Date.now(), rules, bySymbol }
            return rules
        } finally {
            allSpotRulesInFlight = null
        }
    })()

    const all = await allSpotRulesInFlight
    return all.filter(item => item.quoteCoin === quoteCoin)
}

export const getSpotInstrumentRules = async (client: ReturnType<typeof useBybitClient>, symbol: string) => {
    const normalizedSymbol = symbol.trim().toUpperCase()
    const now = Date.now()

    if (allSpotRulesCache && now - allSpotRulesCache.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
        const hit = allSpotRulesCache.bySymbol.get(normalizedSymbol)
        if (hit) return hit
    }

    const singleHit = singleRuleCache.get(normalizedSymbol)
    if (singleHit && now - singleHit.fetchedAt < INSTRUMENT_RULES_TTL_MS) {
        return singleHit.rules
    }

    const response = await client.getInstrumentsInfo({
        category: 'spot',
        symbol: normalizedSymbol,
    })

    if (response.retCode !== 0) {
        throw createError({
            statusCode: 400,
            statusMessage: response.retMsg,
        })
    }

    const instrument = ((response.result?.list ?? []) as SpotInstrument[]).find(item => item.symbol === normalizedSymbol)
    const rules = instrument ? mapSpotInstrumentRules(instrument) : null

    if (!rules) {
        throw createError({
            statusCode: 400,
            statusMessage: `Symbol ${normalizedSymbol} is not available for spot trading`,
        })
    }

    singleRuleCache.set(normalizedSymbol, { fetchedAt: Date.now(), rules })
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
        throw createError({
            statusCode: 400,
            statusMessage: `price is too small for Bybit tick ${rules.tickSize}`,
        })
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
    const takeProfit = order.takeProfit === undefined ? undefined : roundToStep(order.takeProfit, rules.tickSize, 'nearest')
    const stopLoss = order.stopLoss === undefined ? undefined : roundToStep(order.stopLoss, rules.tickSize, 'nearest')

    if (qty <= 0) {
        throw createError({
            statusCode: 400,
            statusMessage: `qty is too small for Bybit step ${rules.qtyStep}`,
        })
    }

    if (price <= 0) {
        throw createError({
            statusCode: 400,
            statusMessage: `price is too small for Bybit tick ${rules.tickSize}`,
        })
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
        takeProfit: takeProfit === undefined ? undefined : formatByStep(takeProfit, rules.tickSize),
        stopLoss: stopLoss === undefined ? undefined : formatByStep(stopLoss, rules.tickSize),
    }
}

export interface NormalizedSpotMarketOrder {
    symbol: string
    side: 'Buy' | 'Sell'
    orderType: 'Market'
    qty: string
}

export const normalizeSpotMarketOrder = (order: ValidatedOrder, rules: SpotInstrumentRules): NormalizedSpotMarketOrder => {
    const qty = roundToStep(order.qty, rules.qtyStep, 'floor')

    if (qty <= 0) {
        throw createError({
            statusCode: 400,
            statusMessage: `qty is too small for Bybit step ${rules.qtyStep}`,
        })
    }

    assertRange(qty, rules.minOrderQty, rules.maxOrderQty, 'qty')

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
