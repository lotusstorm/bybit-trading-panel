import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { getSpotVolatility } from '~/server/utils/volatilityCache'

const SYMBOL_RE = /^[A-Z0-9]{2,30}$/

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const rawSymbol = typeof query.symbol === 'string' ? query.symbol.trim().toUpperCase().replace('/', '') : ''
  if (!SYMBOL_RE.test(rawSymbol)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid symbol is required' })
  }

  try {
    const exchange = useServerExchange()
    const snapshot = await getSpotVolatility(exchange, rawSymbol)
    if (!snapshot) {
      throw createError({ statusCode: 503, statusMessage: 'Volatility data is temporarily unavailable' })
    }
    return snapshot
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch spot volatility'),
    })
  }
})
