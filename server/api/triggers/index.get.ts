import { checkAuth } from '~/server/utils/jwt'
import { listServerTriggers } from '~/server/utils/autoTriggerStore'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const pair = typeof query.pair === 'string' && query.pair.trim() ? query.pair.trim() : undefined
  return listServerTriggers(pair)
})
