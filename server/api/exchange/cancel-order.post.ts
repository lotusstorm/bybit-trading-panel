import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedOrderCancel } from '~/server/utils/orderValidation'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const { orderId, symbol } = readValidatedOrderCancel(body, exchange.id)

  try {
    await exchange.cancelOrder({ symbol, orderId })
    return { success: true }
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to cancel order'),
    })
  }
})
