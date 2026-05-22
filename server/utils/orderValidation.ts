import { OrderSide } from '~/utils/constants'

type RawOrderSide = OrderSide | 'Buy' | 'Sell' | 'BUY' | 'SELL'

export interface ValidatedOrder {
    symbol: string
    side: 'Buy' | 'Sell'
    qty: number
    price: number
    takeProfit?: number
    stopLoss?: number
}

const SYMBOL_RE = /^[A-Z0-9]{2,40}$/
const ORDER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/

const asRecord = (body: unknown) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw createError({ statusCode: 400, statusMessage: 'Invalid request body' })
    }

    return body as Record<string, unknown>
}

const readSymbol = (value: unknown) => {
    if (typeof value !== 'string') {
        throw createError({ statusCode: 400, statusMessage: 'Symbol is required' })
    }

    const symbol = value.replace('/', '').trim().toUpperCase()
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

export const readValidatedOrder = (body: unknown): ValidatedOrder => {
    const record = asRecord(body)

    return {
        symbol: readSymbol(record.symbol),
        side: readSide(record.side as RawOrderSide),
        qty: readPositiveNumber(record.qty, 'qty'),
        price: readPositiveNumber(record.price, 'price'),
        takeProfit: readOptionalPositiveNumber(record.takeProfit, 'takeProfit'),
        stopLoss: readOptionalPositiveNumber(record.stopLoss, 'stopLoss'),
    }
}

export const readValidatedOrderEdit = (body: unknown) => {
    const record = asRecord(body)

    return {
        orderId: readOrderId(record.orderId),
        symbol: readSymbol(record.symbol),
        side: readSide(record.side as RawOrderSide),
        qty: readPositiveNumber(record.qty, 'qty'),
        price: readPositiveNumber(record.price, 'price'),
    }
}

export const readValidatedOrderCancel = (body: unknown) => {
    const record = asRecord(body)

    return {
        orderId: readOrderId(record.orderId),
        symbol: readSymbol(record.symbol),
    }
}

export const readValidatedSymbolBody = (body: unknown) => {
    const record = asRecord(body)

    return {
        symbol: readSymbol(record.symbol),
    }
}
