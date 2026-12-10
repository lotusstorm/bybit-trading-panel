import { useServerExchange } from '~/server/exchanges'
import { checkAuth } from '~/server/utils/jwt'
import {
  clearFinishedServerTriggers,
  getServerTriggerById,
  isTriggerExecuting,
  listServerTriggers,
  removeServerTrigger,
  removeServerTriggerById,
} from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'

export default defineEventHandler((event) => {
  checkAuth(event)
  const query = getQuery(event)
  const exchangeId = useServerExchange().id
  const rawId = typeof query.id === 'string' ? query.id.trim() : ''
  const rawPair = typeof query.pair === 'string' ? query.pair.trim() : ''
  const blockId = typeof query.blockId === 'string' ? query.blockId.trim() : ''
  const clearFinished = query.clearFinished === 'true'
  const rawClearIds = typeof query.clearIds === 'string' ? query.clearIds.trim() : ''

  if (clearFinished || rawClearIds) {
    const onlyIds = rawClearIds
      ? rawClearIds.split(',').map(id => id.trim()).filter(id => id.length > 0 && id.length <= 160).slice(0, 100)
      : undefined
    clearFinishedServerTriggers(rawPair ? readValidatedPair(rawPair, exchangeId) : undefined, exchangeId, onlyIds)
    return { success: true }
  }

  if (rawId) {
    if (rawId.length > 160) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid trigger id' })
    }
    if (isTriggerExecuting(rawId)) {
      throw createError({ statusCode: 409, statusMessage: 'Триггер уже исполняется на бирже' })
    }
    const existing = getServerTriggerById(rawId, exchangeId)
    if (existing?.status === 'triggered') {
      throw createError({ statusCode: 409, statusMessage: 'Триггер уже сработал на бирже' })
    }
    const removed = removeServerTriggerById(rawId, exchangeId)
    return { success: true, removed }
  }

  if (!rawPair || !blockId || blockId.length > 80) {
    throw createError({ statusCode: 400, statusMessage: 'id or (pair and blockId) are required' })
  }

  const validatedPair = readValidatedPair(rawPair, exchangeId)
  const blockRules = listServerTriggers(validatedPair, exchangeId).filter(rule => rule.blockId === blockId)
  if (blockRules.some(rule => isTriggerExecuting(rule.id))) {
    throw createError({ statusCode: 409, statusMessage: 'Один из триггеров блока уже исполняется на бирже' })
  }
  if (blockRules.some(rule => rule.status === 'triggered')) {
    throw createError({ statusCode: 409, statusMessage: 'Один из триггеров блока уже сработал на бирже' })
  }

  const removed = removeServerTrigger(validatedPair, blockId, exchangeId)
  return { success: true, removed }
})
