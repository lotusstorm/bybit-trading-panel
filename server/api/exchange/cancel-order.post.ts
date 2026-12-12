import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { waitForOrder } from '~/server/utils/marketExecution'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import { checkAuth } from '~/server/utils/jwt'
import { isExpectedRemainingQtyMatch, readValidatedOrderCancel } from '~/server/utils/orderValidation'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const { orderId, symbol } = readValidatedOrderCancel(body, exchange.id)

  try {
    await exchange.cancelOrder({ symbol, orderId })
    const state = await waitForOrder(exchange, { symbol, orderId })
    invalidateTradeHistoryCache(symbol, exchange.storageId)
    if (!state || state.status !== 'cancelled') {
      throw createError({ statusCode: 409, statusMessage: 'Отмена не подтверждена. Обновите ордера' })
    }
    if (body.expectedRemainingQty !== undefined && !isExpectedRemainingQtyMatch(state.orderedQty, state.filledQty, body.expectedRemainingQty)) {
      throw createError({ statusCode: 409, statusMessage: 'Ордер изменился при отмене. Перепроверьте остаток' })
    }
    return { success: true, filledQty: state.filledQty }
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to cancel order'),
    })
  }
})
