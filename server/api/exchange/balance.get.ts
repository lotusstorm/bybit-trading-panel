import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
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
      statusMessage: getErrorMessage(error, 'Failed to fetch balance'),
    })
  }
})
