import type { BybitExecutionItem, BybitRestClient } from './client'
import type { TradeData } from '~/types'
import { MS_PER_DAY, OrderSide } from '~/utils/constants'

const BYBIT_EXECUTION_RANGE_DAYS = 7
const MAX_BYBIT_RANGE = BYBIT_EXECUTION_RANGE_DAYS * MS_PER_DAY
const EXECUTION_PAGE_LIMIT = 100
const MAX_PAGES_PER_RANGE = 50
const BYBIT_PAGE_DELAY_MS = 80
const QUOTE_CURRENCIES = new Set(['USDT', 'USDC', 'USD', 'EUR', 'DAI', 'USDE'])

type BybitExecution = BybitExecutionItem

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'USDE', 'USD', 'EUR', 'DAI', 'BTC', 'ETH'] as const

export const extractBaseCoin = (symbol: string): string => {
  const upper = symbol.trim().toUpperCase()
  for (const quote of QUOTE_SUFFIXES) {
    if (upper.endsWith(quote) && upper.length > quote.length) {
      return upper.slice(0, -quote.length)
    }
  }
  return upper
}

const isFeeInBaseCoin = (feeCurrency: string | undefined, symbol?: string): boolean => {
  if (!feeCurrency) return true
  if (!symbol) return true
  return extractBaseCoin(symbol) === feeCurrency
}

export function mapBybitExecutionsToTrades(rawTrades: BybitExecution[], symbol?: string): TradeData[] {
  return rawTrades.map((t) => {
    const rawQty = parseFloat(t.execQty)
    const rawValue = parseFloat(t.execValue)
    const parsedFee = parseFloat(t.execFee)
    const signedFee = Number.isFinite(parsedFee) ? parsedFee : 0
    const feeCurrency = t.feeCurrency?.trim().toUpperCase()
    const quote = symbol ? symbol.toUpperCase().slice(extractBaseCoin(symbol).length) : ''
    const isQuoteFee = feeCurrency
      ? (quote ? feeCurrency === quote : QUOTE_CURRENCIES.has(feeCurrency))
      : t.side === 'Sell'
    const isBaseFee = !isQuoteFee && isFeeInBaseCoin(feeCurrency, symbol)

    const parsedPrice = parseFloat(t.execPrice)
    let qty = rawQty
    let amount = rawValue
    let feeUsd = 0

    if (t.side === 'Buy') {
      if (isQuoteFee) {
        // Positive fee in quote currency (e.g., USDT) increases cost; negative maker rebate reduces cost
        amount = Math.max(0, rawValue + signedFee)
        feeUsd = signedFee
      } else if (isBaseFee && signedFee !== 0 && signedFee < rawQty) {
        // Standard Bybit spot Buy: base-coin fee deducted from bought qty (or rebate credited); third-party fee tokens (e.g. MNT) leave base qty untouched
        qty = rawQty - signedFee
        feeUsd = Number.isFinite(parsedPrice) && parsedPrice > 0 ? signedFee * parsedPrice : 0
      }
    } else if (isQuoteFee) {
      // Standard Bybit spot Sell: quote fee deducted from proceeds (negative rebate credited)
      amount = Math.max(0, rawValue - signedFee)
      feeUsd = signedFee
    } else if (isBaseFee) {
      qty = rawQty + signedFee
      feeUsd = Number.isFinite(parsedPrice) && parsedPrice > 0 ? signedFee * parsedPrice : 0
    }

    return {
      id: t.execId,
      orderId: t.orderId,
      orderLinkId: t.orderLinkId || undefined,
      type: t.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
      price: parsedPrice,
      qty,
      amount,
      feeUsd: Number.isFinite(feeUsd) ? feeUsd : 0,
      timestamp: parseInt(t.execTime, 10),
    }
  })
}

export async function fetchBybitExecutionsRange(
  client: BybitRestClient,
  symbol: string,
  startTimestamp: number,
  endTimestamp: number
): Promise<TradeData[]> {
  const allTrades: BybitExecution[] = []
  let currentEndTime = endTimestamp

  while (currentEndTime > startTimestamp) {
    const currentStartTime = Math.max(currentEndTime - MAX_BYBIT_RANGE, startTimestamp)
    let cursor: string | undefined
    let pages = 0
    const seenCursors = new Set<string>()

    do {
      pages += 1
      const response = await client.getExecutionList({
        category: 'spot',
        symbol,
        startTime: currentStartTime,
        endTime: currentEndTime,
        limit: EXECUTION_PAGE_LIMIT,
        cursor,
      })

      if (response.retCode !== 0) {
        throw createError({ statusCode: 400, statusMessage: response.retMsg })
      }

      const trades = response.result?.list ?? []
      if (trades.length > 0) {
        allTrades.push(...trades)
      } else {
        break
      }

      const nextCursor = response.result?.nextPageCursor || undefined
      if (nextCursor && (pages >= MAX_PAGES_PER_RANGE || seenCursors.has(nextCursor))) {
        throw new Error('Не удалось получить полную историю исполнений')
      }
      cursor = nextCursor
      if (cursor) {
        seenCursors.add(cursor)
        await new Promise(resolve => setTimeout(resolve, BYBIT_PAGE_DELAY_MS))
      }
    } while (cursor)

    currentEndTime = currentStartTime
    if (currentEndTime > startTimestamp) {
      await new Promise(resolve => setTimeout(resolve, BYBIT_PAGE_DELAY_MS))
    }
  }

  return mapBybitExecutionsToTrades(allTrades, symbol)
}
