import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { getAllSpotInstrumentRules } from '~/server/utils/instrumentRules'

export default defineEventHandler(async (event) => {
  const includeDetails = getQuery(event).details === 'true'

  try {
    const pairs = await getAllSpotInstrumentRules(useServerExchange(), 'USDT')

    if (includeDetails) {
      return pairs
    }

    return pairs.map(item => item.pair)
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to fetch symbols'),
    })
  }
})
