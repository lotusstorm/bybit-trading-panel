import { OrderSide, normalizeLegacyCoin, normalizeLegacyPair, normalizeLegacySymbol } from '~/utils/constants'

type RawOrderSide = OrderSide | 'Buy' | 'Sell' | 'BUY' | 'SELL'

type SpotOrderType = 'Limit' | 'Market'

export interface ValidatedOrder {
    symbol: string
    side: 'Buy' | 'Sell'
    orderType: SpotOrderType
    qty: number
    price: number
    orderLinkId?: string
}

export const BLOCK_ID_RE = /^[A-Za-z0-9_:-]{1,80}$/
export const TRIGGER_ID_RE = /^[A-Za-z0-9_:/-]{1,160}$/

const SYMBOL_RE = /^[A-Z0-9]{2,40}$/
const COIN_RE = /^[A-Z0-9]{1,20}$/
const PAIR_RE = /^[A-Z0-9]{1,20}\/[A-Z0-9]{1,20}$/
const ORDER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/
const ORDER_LINK_ID_RE = /^[A-Za-z0-9_-]{1,36}$/

const asRecord = (body: unknown) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid request body' })
    }

    return body as Record<string, unknown>
}

const readSymbol = (value: unknown, exchangeId?: string) => {
    if (typeof value !== 'string') {
        throw createError({ statusCode: 400, statusMessage: 'Symbol is required' })
    }

    const symbol = normalizeLegacySymbol(value, exchangeId)
    if (!SYMBOL_RE.test(symbol)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid symbol' })
    }

    return symbol
}

const readOrderId = (value: unknown) => {
    if (typeof value !== 'string' || !ORDER_ID_RE.test(value)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid orderId' })
    }

    return value
}

const readPositiveNumber = (value: unknown, field: string) => {
    const numberValue = typeof value === 'number' ? value : Number(value)

    if (!Number.isFinite(numberValue) || numberValue <= 0) {
        throw createError({ statusCode: 400, statusMessage: `${field} must be a positive number` })
    }

    return numberValue
}

const readOptionalPositiveNumber = (value: unknown, field: string) => {
    if (value === undefined || value === null || value === '') return undefined
    return readPositiveNumber(value, field)
}

const readSide = (value: unknown): 'Buy' | 'Sell' => {
    if (value === OrderSide.BUY || value === 'BUY' || value === 'Buy') return 'Buy'
    if (value === OrderSide.SELL || value === 'SELL' || value === 'Sell') return 'Sell'

    throw createError({ statusCode: 400, statusMessage: 'Invalid order side' })
}

const readOrderType = (value: unknown): SpotOrderType => {
    if (value === undefined || value === null || value === '' || value === 'Limit' || value === 'LIMIT') return 'Limit'
    if (value === 'Market' || value === 'MARKET') return 'Market'

    throw createError({ statusCode: 400, statusMessage: 'Invalid orderType' })
}

const readOptionalOrderLinkId = (value: unknown): string | undefined => {
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value !== 'string' || !ORDER_LINK_ID_RE.test(value)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid orderLinkId' })
    }
    return value
}

export const readValidatedOrder = (body: unknown, exchangeId?: string): ValidatedOrder => {
    const record = asRecord(body)
    const orderType = readOrderType(record.orderType)
    const price = orderType === 'Market'
        ? (readOptionalPositiveNumber(record.price, 'price') ?? 0)
        : readPositiveNumber(record.price, 'price')

    return {
        symbol: readSymbol(record.symbol, exchangeId),
        side: readSide(record.side as RawOrderSide),
        orderType,
        qty: readPositiveNumber(record.qty, 'qty'),
        price,
        orderLinkId: readOptionalOrderLinkId(record.orderLinkId),
    }
}

export const readValidatedOrderEdit = (body: unknown, exchangeId?: string) => {
    const record = asRecord(body)

    return {
        orderId: readOrderId(record.orderId),
        symbol: readSymbol(record.symbol, exchangeId),
        side: readSide(record.side as RawOrderSide),
        qty: readOptionalPositiveNumber(record.qty, 'qty'),
        price: readPositiveNumber(record.price, 'price'),
    }
}

export const readValidatedOrderCancel = (body: unknown, exchangeId?: string) => {
    const record = asRecord(body)

    return {
        orderId: readOrderId(record.orderId),
        symbol: readSymbol(record.symbol, exchangeId),
    }
}

export const readValidatedSymbolQuery = (value: unknown, fallback: string, exchangeId?: string) => {
    if (value === undefined || value === null || value === '') return readSymbol(fallback, exchangeId)
    return readSymbol(value, exchangeId)
}

export const readValidatedCoinQuery = (value: unknown, fallback = 'USDT', exchangeId?: string) => {
    const raw = (value === undefined || value === null || value === '') ? fallback : value
    if (typeof raw !== 'string') {
        throw createError({ statusCode: 400, statusMessage: 'Invalid coin' })
    }
    const coin = normalizeLegacyCoin(raw, exchangeId)
    if (!COIN_RE.test(coin)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid coin' })
    }
    return coin
}

export const readBoundedRange = (val: unknown, name: string, min: number, max: number) => {
    const num = Number(val)
    if (!Number.isFinite(num) || num < min || num > max) {
        throw createError({ statusCode: 400, statusMessage: `${name} must be between ${min} and ${max}` })
    }
    return num
}

export const readBoundedPositive = (val: unknown, name: string, max: number) => {
    const num = Number(val)
    if (!Number.isFinite(num) || num <= 0 || num > max) {
        throw createError({ statusCode: 400, statusMessage: `${name} must be between 0 and ${max}` })
    }
    return num
}

export const isExpectedRemainingQtyMatch = (
    orderedQty: number,
    filledQty: number,
    expectedRemainingQty: unknown
): boolean => {
    const expected = Number(expectedRemainingQty)
    if (!Number.isFinite(expected) || !Number.isFinite(orderedQty) || !Number.isFinite(filledQty)) return false
    const remaining = orderedQty - filledQty
    const eps = Math.max(1e-12, Math.abs(orderedQty) * 1e-11)
    return Math.abs(remaining - expected) <= eps
}

export const isAmendableSpotOrder = (
    order: { conditional?: boolean; takeProfit?: number; type: string } | undefined,
    side: 'Buy' | 'Sell'
): boolean => Boolean(order && !order.conditional && !order.takeProfit && order.type === side.toUpperCase())

export const readValidatedPair = (value: unknown, exchangeId?: string) => {
    if (typeof value !== 'string') {
        throw createError({ statusCode: 400, statusMessage: 'Invalid pair' })
    }
    const pair = normalizeLegacyPair(value, exchangeId)
    if (!PAIR_RE.test(pair)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid pair format (expected BASE/QUOTE)' })
    }
    return pair
}
