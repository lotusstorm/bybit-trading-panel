import { useServerExchange } from '~/server/exchanges'
import { checkAuth } from '~/server/utils/jwt'
import { listServerTriggers } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchangeId = useServerExchange().id
  const pair = typeof query.pair === 'string' && query.pair.trim()
    ? readValidatedPair(query.pair, exchangeId)
    : undefined
  return listServerTriggers(pair, exchangeId)
})
