import { useServerExchange } from '~/server/exchanges'
import { checkAuth } from '~/server/utils/jwt'
import { listServerTriggers } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const { id: providerId, storageId: exchangeId } = useServerExchange()
  const pair = typeof query.pair === 'string' && query.pair.trim()
    ? readValidatedPair(query.pair, providerId)
    : undefined
  return listServerTriggers(pair, exchangeId).filter(rule => !rule.acknowledged)
})
