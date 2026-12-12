import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { getSpotInstrumentRules, normalizeSpotLimitOrder, normalizeSpotPrice } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedOrderEdit } from '~/server/utils/orderValidation'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const { orderId, symbol, side, price, qty } = readValidatedOrderEdit(body, exchange.id)

  try {
    const rules = await getSpotInstrumentRules(exchange, symbol)
    const amendPayload = qty !== undefined
      ? (() => {
          const normalizedOrder = normalizeSpotLimitOrder({ symbol, side, qty, price }, rules)
          return {
            symbol: normalizedOrder.symbol,
            orderId,
            side,
            price: normalizedOrder.price,
            qty: normalizedOrder.qty,
          }
        })()
      : {
          symbol,
          orderId,
          side,
          price: normalizeSpotPrice(price, side, rules),
        }

    const original = (await exchange.getActiveOrders(symbol)).find(o => o.id === orderId)
    if (!original || original.conditional || original.takeProfit || original.type !== side.toUpperCase()) {
      throw createError({ statusCode: 409, statusMessage: 'Ордер изменён или управляется биржей' })
    }

    const result = await exchange.amendOrder(amendPayload)
    // An amended price can cross the spread and execute immediately — invalidate trade history TTL
    invalidateTradeHistoryCache(symbol, exchange.storageId)

    return { success: true, orderId: result.orderId || orderId }
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to edit order'),
    })
  }
})
