import { checkAuth } from '~/server/utils/jwt'
import { clearFinishedServerTriggers, removeServerTrigger } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const rawPair = typeof query.pair === 'string' ? query.pair.trim() : ''
  const blockId = typeof query.blockId === 'string' ? query.blockId.trim() : ''
  const clearFinished = query.clearFinished === 'true'

  if (clearFinished) {
    clearFinishedServerTriggers(rawPair ? readValidatedPair(rawPair) : undefined)
    return { success: true }
  }

  if (!rawPair || !blockId || blockId.length > 80) {
    throw createError({ statusCode: 400, statusMessage: 'pair and blockId are required' })
  }

  const removed = removeServerTrigger(readValidatedPair(rawPair), blockId)
  return { success: true, removed }
})
