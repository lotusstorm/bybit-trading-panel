import { useServerExchange } from '~/server/exchanges'
import { checkAuth } from '~/server/utils/jwt'
import {
  clearNightBotEvents,
  getNightBotState,
  setNightBotEnabled,
  updateNightBotConfig,
} from '~/server/utils/nightBotStore'
import { createDefaultNightBotConfig } from '~/utils/nightBotModel'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody<Record<string, unknown>>(event)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid request body' })
  }

  const exchange = useServerExchange()
  const scope = exchange.storageId

  if (body.enabled === true && !exchange.isConfigured()) {
    throw createError({ statusCode: 400, statusMessage: 'API-ключи биржи не настроены — ночной режим нельзя включить' })
  }

  let state = getNightBotState(scope)
  if (body.resetDefaults === true) {
    const pinnedPairs = Array.isArray(body.pinnedPairs)
      ? body.pinnedPairs.filter((p): p is string => typeof p === 'string')
      : undefined
    state = updateNightBotConfig(createDefaultNightBotConfig(pinnedPairs, exchange.id), scope)
  } else if (body.config !== undefined) {
    if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid bot config' })
    }
    state = updateNightBotConfig(body.config, scope)
  }

  if (body.clearEvents === true) {
    state = clearNightBotEvents(scope)
  }

  if (typeof body.enabled === 'boolean') {
    state = setNightBotEnabled(body.enabled, scope)
  }

  return {
    success: true,
    state,
    configured: exchange.isConfigured(),
  }
})
