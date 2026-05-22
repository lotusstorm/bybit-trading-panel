import type { ValidatedOrder } from '~/server/utils/orderValidation'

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

export interface SpotInstrumentRules {
    symbol: string
    baseCoin: string
    quoteCoin: string
    status: string
    qtyStep: string
    tickSize: string
    minOrderQty: number
    maxOrderQty: number
    minOrderAmt: number
    maxOrderAmt: number
}

export interface PublicSpotInstrumentRules extends SpotInstrumentRules {
    pair: string
}

const readPositiveFilterNumber = (value: unknown, fallback = 0) => {
    const numberValue = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback
}

const getStepDecimals = (step: string) => {
    const normalized = step.trim()
    if (!normalized.includes('.')) return 0

    const decimals = normalized.split('.')[1]?.replace(/0+$/, '') ?? ''
    return decimals.length
}

const formatByStep = (value: number, step: string) => {
    const decimals = getStepDecimals(step)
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

export const getSpotInstrumentRules = async (client: ReturnType<typeof useBybitClient>, symbol: string) => {
    const response = await client.getInstrumentsInfo({
        category: 'spot',
        symbol,
    })

    if (response.retCode !== 0) {
        throw createError({
            statusCode: 400,
            statusMessage: response.retMsg,
        })
    }

    const instrument = (response.result.list as SpotInstrument[]).find(item => item.symbol === symbol)
    const rules = instrument ? mapSpotInstrumentRules(instrument) : null

    if (!rules) {
        throw createError({
            statusCode: 400,
            statusMessage: `Symbol ${symbol} is not available for spot trading`,
        })
    }

    return rules
}

export const normalizeSpotLimitOrder = (order: ValidatedOrder, rules: SpotInstrumentRules): NormalizedSpotOrder => {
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
        qty: formatByStep(qty, rules.qtyStep),
        price: formatByStep(price, rules.tickSize),
        takeProfit: takeProfit === undefined ? undefined : formatByStep(takeProfit, rules.tickSize),
        stopLoss: stopLoss === undefined ? undefined : formatByStep(stopLoss, rules.tickSize),
    }
}
