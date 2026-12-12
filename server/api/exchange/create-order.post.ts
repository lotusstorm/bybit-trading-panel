import { randomUUID } from 'node:crypto'
import { useServerExchange } from '~/server/exchanges'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { getSpotInstrumentRules, normalizeSpotLimitOrder } from '~/server/utils/instrumentRules'
import { checkAuth } from '~/server/utils/jwt'
import { readValidatedOrder } from '~/server/utils/orderValidation'
import { invalidateTradeHistoryCache } from '~/server/utils/tradeHistoryStore'
import { prepareSellCheck, validateSellSnapshot } from '~/server/utils/sellGuard'
import { executeLimitSell, executeMarket } from '~/server/utils/marketExecution'
import { getTriggerChecks } from '~/server/utils/triggerValidation'
import { decodeBlockOrderLinkId, sourceIdMatchesOrderLink } from '~/utils/tradeMatchingEngine'
import type { SellSnapshot } from '~/utils/sellSnapshot'

export default defineEventHandler(async (event) => {
  checkAuth(event)
  const body = await readBody(event)
  const exchange = useServerExchange()
  const order = readValidatedOrder(body, exchange.id)
  const { symbol, side, orderLinkId, qty } = order
  const snapshot: SellSnapshot | undefined = side === 'Sell' ? body.snapshot : undefined

  try {
    if (side === 'Sell') {
      const decoded = decodeBlockOrderLinkId(orderLinkId)
      if (!snapshot || !decoded || !Array.isArray(snapshot.sourceOrderIds)
        || decoded.kind !== (snapshot.sourceOrderIds.length > 1 ? 'merged' : 'single')) {
        throw createError({ statusCode: 409, statusMessage: 'Обновите панель и подтвердите блок продажи' })
      }
      validateSellSnapshot(snapshot, qty)
      if (!sourceIdMatchesOrderLink(snapshot.sourceOrderIds[0]!, decoded)) {
        throw createError({ statusCode: 409, statusMessage: 'Заявка относится к другой покупке' })
      }
    }
    const rules = await getSpotInstrumentRules(exchange, symbol)
    const check = snapshot ? await prepareSellCheck(exchange, symbol, rules.pair, snapshot, {
      qty, market: order.orderType === 'Market', qtyStep: rules.qtyStep,
    }) : undefined
    if (order.orderType === 'Limit') {
      const normalized = normalizeSpotLimitOrder(order, rules)
      const request = { symbol, side, qty: normalized.qty, price: normalized.price, orderLinkId }
      const { orderId } = snapshot && check && orderLinkId
        ? await executeLimitSell(exchange, rules.pair, { ...request, orderLinkId }, snapshot, check)
        : await exchange.createLimitOrder(request)
      invalidateTradeHistoryCache(symbol, exchange.storageId)
      return { success: true, orderId, limit: { price: Number(normalized.price), qty: Number(normalized.qty) } }
    }

    const { livePrice } = await getTriggerChecks(exchange, symbol)
    const now = Date.now()
    const result = await executeMarket(exchange, {
      id: 'manual-' + randomUUID(), manual: true, pair: rules.pair, symbol, orderLinkId,
      blockId: snapshot?.blockId ?? 'manual-buy', sourceOrderIds: snapshot?.sourceOrderIds ?? [],
      blockQty: snapshot ? snapshot.blockQty - snapshot.lockedQty : undefined,
      mode: side === 'Buy' ? 'trailing_buy' : 'auto', status: 'active', qty,
      entryPrice: livePrice, targetPrice: livePrice, profitPct: 0, trailPct: 0,
      armed: false, highWater: 0, trailStopPrice: 0, createdAt: now, updatedAt: now,
    }, livePrice, undefined, check)
    if (result?.status !== 'triggered') {
      throw createError({ statusCode: 409, statusMessage: result?.lastError || 'Исполнение не подтверждено. Дождитесь сверки с биржей' })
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
