import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedSymbolQuery } from '~/server/utils/orderValidation'
import { getCachedTradeHistory } from '~/server/utils/tradeHistoryStore'
import { attachSellSources } from '~/server/utils/sellSources'
import { DEFAULT_SYMBOL } from '~/utils/constants'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchange = useServerExchange()
  const symbol = readValidatedSymbolQuery(query.symbol, DEFAULT_SYMBOL, exchange.id)
  const parsedDays = parseInt((query.timeFilter as string) || '7d', 10)
  const daysBack = Number.isFinite(parsedDays) && parsedDays > 0 ? Math.min(365, parsedDays) : 180
  const force = query.force === 'true'

  try {
    return attachSellSources(exchange.storageId, await getCachedTradeHistory(exchange, symbol, daysBack, force))
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch trade history'),
    })
  }
})
