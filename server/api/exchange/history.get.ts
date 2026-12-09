import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation'
import { getCachedTradeHistory } from '~/server/utils/tradeHistoryStore'
import { DEFAULT_SYMBOL, TIME_FILTERS } from '~/utils/constants'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchange = useServerExchange()
  const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL, exchange.id)
  const parsedDays = parseInt((query.timeFilter as string) || TIME_FILTERS[0], 10)
  const daysBack = Number.isFinite(parsedDays) && parsedDays > 0 ? Math.min(365, parsedDays) : 180
  const force = query.force === 'true'

  try {
    return await getCachedTradeHistory(exchange, symbol, daysBack, force)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to fetch trade history'),
    })
  }
})
