import { checkAuth } from '~/server/utils/jwt'
import { clearFinishedServerTriggers, removeServerTrigger, removeServerTriggerById } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const rawId = typeof query.id === 'string' ? query.id.trim() : ''
  const rawPair = typeof query.pair === 'string' ? query.pair.trim() : ''
  const blockId = typeof query.blockId === 'string' ? query.blockId.trim() : ''
  const clearFinished = query.clearFinished === 'true'

  if (clearFinished) {
    clearFinishedServerTriggers(rawPair ? readValidatedPair(rawPair) : undefined)
    return { success: true }
  }

  if (rawId) {
    if (rawId.length > 160) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid trigger id' })
    }
    const removed = removeServerTriggerById(rawId)
    return { success: true, removed }
  }

  if (!rawPair || !blockId || blockId.length > 80) {
    throw createError({ statusCode: 400, statusMessage: 'id or (pair and blockId) are required' })
  }

  const removed = removeServerTrigger(readValidatedPair(rawPair), blockId)
  return { success: true, removed }
})
