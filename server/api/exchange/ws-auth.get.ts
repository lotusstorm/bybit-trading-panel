import { useServerExchange } from '~/server/exchanges'
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error'
import { checkAuth } from '~/server/utils/jwt'

export default defineEventHandler(async (event) => {
  checkAuth(event)

  try {
    return await useServerExchange().createRealtimeAuthPayload()
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getErrorMessage(error, 'Failed to create realtime auth payload'),
    })
  }
})
