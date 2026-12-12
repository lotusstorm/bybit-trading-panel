import { attachSellSources } from '~/server/utils/sellSources'
import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation'
import { DEFAULT_SYMBOL } from '~/utils/constants'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchange = useServerExchange()
  const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL, exchange.id)

  try {
    return attachSellSources(exchange.storageId, await exchange.getActiveOrders(symbol))
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch orders'),
    })
  }
})
