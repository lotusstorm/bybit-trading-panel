import type { BybitExecutionItem, BybitRestClient } from './client'
import type { TradeData } from '~/types'
import { MS_PER_DAY, OrderSide } from '~/utils/constants'

const BYBIT_EXECUTION_RANGE_DAYS = 7
const MAX_BYBIT_RANGE = BYBIT_EXECUTION_RANGE_DAYS * MS_PER_DAY
const EXECUTION_PAGE_LIMIT = 100
const BYBIT_PAGE_DELAY_MS = 80
const QUOTE_CURRENCIES = new Set(['USDT', 'USDC', 'USD', 'EUR', 'DAI', 'USDE'])

export type BybitExecution = BybitExecutionItem

export function mapBybitExecutionsToTrades(rawTrades: BybitExecution[]): TradeData[] {
  return rawTrades.map((t) => {
    const rawQty = parseFloat(t.execQty)
    const rawValue = parseFloat(t.execValue)
    const rawFee = Math.abs(parseFloat(t.execFee) || 0)
    const feeCurrency = t.feeCurrency?.trim().toUpperCase()
    const isQuoteFee = feeCurrency ? QUOTE_CURRENCIES.has(feeCurrency) : t.side === 'Sell'

    let qty = rawQty
    let amount = rawValue

    if (t.side === 'Buy') {
      if (isQuoteFee) {
        // Fee paid in quote currency (e.g., USDT) increases effective USDT cost
        amount = rawValue + rawFee
      } else if (rawFee > 0 && rawFee < rawQty) {
        // Standard Bybit spot Buy: fee is deducted from bought base coin qty
        qty = rawQty - rawFee
      }
    } else if (isQuoteFee) {
      // Standard Bybit spot Sell: fee is deducted from received quote proceeds
      amount = Math.max(0, rawValue - rawFee)
    }

    return {
      id: t.execId,
      orderId: t.orderId,
      orderLinkId: t.orderLinkId || undefined,
      type: t.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
      price: parseFloat(t.execPrice),
      qty,
      amount,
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
    const seenCursors = new Set<string>()

    do {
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
      }

      const nextCursor = response.result?.nextPageCursor || undefined
      cursor = nextCursor && !seenCursors.has(nextCursor) ? nextCursor : undefined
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

  return mapBybitExecutionsToTrades(allTrades)
}
