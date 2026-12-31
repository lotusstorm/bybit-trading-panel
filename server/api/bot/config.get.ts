import { useServerExchange } from '~/server/exchanges'
import { checkAuth } from '~/server/utils/jwt'
import { getNightBotState } from '~/server/utils/nightBotStore'

export default defineEventHandler((event) => {
  checkAuth(event)
  const exchange = useServerExchange()
  return {
    state: getNightBotState(exchange.storageId),
    configured: exchange.isConfigured(),
  }
})
