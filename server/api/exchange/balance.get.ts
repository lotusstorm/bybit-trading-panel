import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedCoinQuery } from '~/server/utils/orderValidation'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchange = useServerExchange()
  const coin = readValidatedCoinQuery(query.coin, 'USDT', exchange.id)
  const mode = query.mode === 'available' ? 'available' : 'wallet'

  try {
    return await exchange.getBalance(coin, mode)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch balance'),
    })
  }
})
