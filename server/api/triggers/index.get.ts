import { checkAuth } from '~/server/utils/jwt'
import { listServerTriggers } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const pair = typeof query.pair === 'string' && query.pair.trim()
    ? readValidatedPair(query.pair)
    : undefined
  return listServerTriggers(pair)
})
