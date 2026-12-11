import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { checkAuth } from '~/server/utils/jwt'

export default defineEventHandler(async (event) => {
  checkAuth(event)

  try {
    return await useServerExchange().createRealtimeAuthPayload()
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to create realtime auth payload'),
    })
  }
})
