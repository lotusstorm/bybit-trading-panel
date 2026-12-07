import { useBybitClient } from '~/server/utils/bybit'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { checkAuth } from '~/server/utils/jwt'
import { getCachedTradeHistory } from '~/server/utils/bybitExecutions'
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation'
import { DEFAULT_SYMBOL, TIME_FILTERS } from '~/utils/constants'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL)
  const parsedDays = parseInt((query.timeFilter as string) || TIME_FILTERS[0], 10)
  const daysBack = Number.isFinite(parsedDays) && parsedDays > 0 ? Math.min(365, parsedDays) : 180
  const force = query.force === 'true'

  const client = useBybitClient()

  try {
    return await getCachedTradeHistory(client, symbol, daysBack, force)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to fetch trade history'),
    })
  }
})
