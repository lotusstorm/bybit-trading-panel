import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { getSpotInstrumentRules, normalizeSpotLimitOrder, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedOrder } from '~/server/utils/orderValidation'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const validatedOrder = readValidatedOrder(body, exchange.id)

  try {
    const rules = await getSpotInstrumentRules(exchange, validatedOrder.symbol)

    const { orderId } = validatedOrder.orderType === 'Market'
      ? await (() => {
          const normalizedMarket = normalizeSpotMarketOrder(validatedOrder, rules)
          return exchange.createMarketOrder({
            symbol: normalizedMarket.symbol,
            side: normalizedMarket.side,
            qty: normalizedMarket.qty,
            marketUnit: 'baseCoin',
            orderLinkId: validatedOrder.orderLinkId,
          })
        })()
      : await (() => {
          const normalizedOrder = normalizeSpotLimitOrder(validatedOrder, rules)
          return exchange.createLimitOrder({
            symbol: normalizedOrder.symbol,
            side: normalizedOrder.side,
            qty: normalizedOrder.qty,
            price: normalizedOrder.price,
            takeProfit: normalizedOrder.takeProfit,
            stopLoss: normalizedOrder.stopLoss,
            orderLinkId: validatedOrder.orderLinkId,
          })
        })()

    invalidateTradeHistoryCache(validatedOrder.symbol, exchange.id)

    return { success: true, orderId }
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to create order'),
    })
  }
})
