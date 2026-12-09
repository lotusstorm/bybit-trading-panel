import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation'
import { DEFAULT_SYMBOL } from '~/utils/constants'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchange = useServerExchange()
  const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL, exchange.id)

  try {
    return await exchange.getActiveOrders(symbol)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to fetch orders'),
    })
  }
})
