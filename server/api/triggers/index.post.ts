import { checkAuth } from '~/server/utils/jwt'
import { upsertServerTrigger } from '~/server/utils/autoTriggerStore'
import { readValidatedPair } from '~/server/utils/orderValidation'
import type { ServerTriggerMode } from '~/utils/autoTriggerMath'

const BLOCK_ID_RE = /^[A-Za-z0-9_:-]{1,80}$/
const TRIGGER_ID_RE = /^[A-Za-z0-9_:/-]{1,160}$/

const readBoundedPositive = (val: unknown, name: string, max: number) => {
  const num = Number(val)
  if (!Number.isFinite(num) || num <= 0 || num > max) {
    throw createError({ statusCode: 400, statusMessage: `${name} must be between 0 and ${max}` })
  }
  return num
}

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody<Record<string, unknown>>(event)

  const pair = readValidatedPair(body?.pair)
  const rawId = typeof body?.id === 'string' ? body.id.trim() : ''
  if (rawId && !TRIGGER_ID_RE.test(rawId)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid trigger id' })
  }
  const blockId = typeof body?.blockId === 'string' ? body.blockId.trim() : ''
  const mode = body?.mode === 'trailing' ? 'trailing' : body?.mode === 'auto' ? 'auto' : null

  if (!BLOCK_ID_RE.test(blockId) || !mode) {
    throw createError({ statusCode: 400, statusMessage: 'Valid blockId and mode (auto|trailing) are required' })
  }

  const entryPrice = readBoundedPositive(body.entryPrice, 'entryPrice', 1e9)
  const qty = readBoundedPositive(body.qty, 'qty', 1e12)
  const profitPct = readBoundedPositive(body.profitPct, 'profitPct', 1000)
  const trailPct = mode === 'trailing' ? readBoundedPositive(body.trailPct ?? 1.5, 'trailPct', 50) : 0
  const sourceOrderIds = Array.isArray(body.sourceOrderIds)
    ? body.sourceOrderIds
        .filter((id): id is string => typeof id === 'string' && BLOCK_ID_RE.test(id))
        .slice(0, 200)
    : []

  const rule = upsertServerTrigger({
    id: rawId || undefined,
    pair,
    blockId,
    sourceOrderIds,
    mode: mode as ServerTriggerMode,
    entryPrice,
    qty,
    profitPct,
    trailPct,
  })

  return { success: true, rule }
})
