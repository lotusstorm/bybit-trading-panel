import { randomUUID } from 'node:crypto'
import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { getSpotInstrumentRules, getTriggerChecks, normalizeSpotLimitOrder } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { BLOCK_ID_RE, readValidatedOrder } from '~/server/utils/orderValidation'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import { executeMarket, runWithBlockSellLock } from '~/server/utils/marketExecution'
import { rememberSellSources } from '~/server/utils/sellSources'
import { decodeBlockOrderLinkId, sourceIdMatchesOrderLink } from '~/utils/tradeMatchingEngine'
import type { SellBlockContext } from '~/types'

const parseSellBlock = (raw: unknown): SellBlockContext | undefined => {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid sellBlock' })
  }
  const obj = raw as Record<string, unknown>
  if (typeof obj.blockId !== 'string' || !BLOCK_ID_RE.test(obj.blockId)
    || !Array.isArray(obj.sourceOrderIds) || !obj.sourceOrderIds.length || obj.sourceOrderIds.length > 200
    || !obj.sourceOrderIds.every(id => typeof id === 'string' && BLOCK_ID_RE.test(id))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid sellBlock' })
  }
  const uniqueSources = [...new Set(obj.sourceOrderIds)]
  const blockQty = Number(obj.blockQty)
  if (uniqueSources.length !== obj.sourceOrderIds.length || !Number.isFinite(blockQty) || blockQty < 0) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid sellBlock' })
  }
  return { blockId: obj.blockId, sourceOrderIds: uniqueSources, blockQty }
}

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const order = readValidatedOrder(body, exchange.id)
  const { symbol, side, orderLinkId, qty } = order
  const sellBlock = side === 'Sell' ? parseSellBlock(body.sellBlock) : undefined

  try {
    if (side === 'Sell' && sellBlock) {
      const decoded = decodeBlockOrderLinkId(orderLinkId)
      if (!decoded || decoded.kind !== (sellBlock.sourceOrderIds.length > 1 ? 'merged' : 'single')
        || !sourceIdMatchesOrderLink(sellBlock.sourceOrderIds[0]!, decoded)) {
        throw createError({ statusCode: 409, statusMessage: 'Заявка относится к другой покупке' })
      }
    }
    const rules = await getSpotInstrumentRules(exchange, symbol)
    if (order.orderType === 'Limit') {
      const normalized = normalizeSpotLimitOrder(order, rules)
      const request = { symbol, side, qty: normalized.qty, price: normalized.price, orderLinkId }
      const { orderId } = side === 'Sell' && sellBlock
        ? await runWithBlockSellLock(exchange.storageId, symbol, rules.pair, sellBlock, async () => {
            if (orderLinkId) rememberSellSources(exchange.storageId, orderLinkId, sellBlock.sourceOrderIds)
            return exchange.createLimitOrder(request)
          })
        : await exchange.createLimitOrder(request)
      invalidateTradeHistoryCache(symbol, exchange.storageId)
      return { success: true, orderId, limit: { price: Number(normalized.price), qty: Number(normalized.qty) } }
    }

    const { livePrice } = await getTriggerChecks(exchange, symbol)
    const now = Date.now()
    const result = await executeMarket(exchange, {
      id: 'manual-' + randomUUID(), manual: true, pair: rules.pair, symbol, orderLinkId,
      blockId: sellBlock?.blockId ?? (side === 'Buy' ? 'manual-buy' : 'manual-sell'), sourceOrderIds: sellBlock?.sourceOrderIds ?? [],
      blockQty: sellBlock?.blockQty,
      mode: side === 'Buy' ? 'trailing_buy' : 'auto', status: 'active', qty,
      entryPrice: livePrice, targetPrice: livePrice, profitPct: 0, trailPct: 0,
      armed: false, highWater: 0, trailStopPrice: 0, createdAt: now, updatedAt: now,
    }, livePrice)
    if (!result) {
      throw createError({ statusCode: 409, statusMessage: 'Блок уже занят другой заявкой' })
    }
    if (result.status !== 'triggered') {
      throw createError({ statusCode: 409, statusMessage: result.lastError || 'Исполнение не подтверждено. Дождитесь сверки с биржей' })
    }
    return {
      success: true, orderId: result.orderId,
      fill: { qty: result.qty, avgPrice: result.triggeredPrice, partial: Boolean(result.partial) },
    }
  } catch (error) {
    throw createError({
      statusCode: getErrorStatusCode(error),
      statusMessage: getStatusMessage(error, 'Failed to create order'),
    })
  }
})
