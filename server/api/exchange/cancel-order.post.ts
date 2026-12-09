import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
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
      statusMessage: getErrorMessage(error, 'Failed to cancel order'),
    })
  }
})
