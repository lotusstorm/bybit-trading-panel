import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import type { ExchangeLimitOrderRequest, IServerExchange, OrderLookup } from '~/server/exchanges/types'
import type { InstrumentRules } from '~/types'
import {
  applySiblingTriggerReconciliation, beginPendingOrder, getRecentTriggerLivePrice, getServerTriggerById, isTriggerExecuting,
  listActiveServerTriggers, listServerTriggers, markTriggerExecuting, saveServerTrigger, unmarkTriggerExecuting,
} from './autoTriggerStore'
import { getSpotInstrumentRules, normalizeSpotMarketBuyQuote, normalizeSpotMarketOrder } from './instrumentRules'
import { blocksSale, sharesSellSources, type SellSnapshot } from '~/utils/sellSnapshot'
import { loadSellOrders } from './sellGuard'
import { getTriggerChecks } from './triggerValidation'
import { rememberSellSources } from './sellSources'
import { invalidateTradeHistoryCache } from './tradeHistoryStore'
import {
  isBuyTriggerRule, isDuplicateOrderLinkError, isQuoteBuyTrigger, isTransientExecutionError,
  reconcileSiblingSellTriggersAfterExecution, type ServerAutoTriggerRule,
} from '~/utils/autoTriggerMath'
import { getErrorStatusCode, getStatusMessage } from '~/utils/httpErrors'
import { encodeBlockOrderLinkId } from '~/utils/tradeMatchingEngine'
import { notifyTelegram } from './telegramNotify'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
// If an unacknowledged order is still absent on the exchange after 2 minutes of clean lookups,
// treat it as never received so the block cannot deadlock permanently.
const PENDING_UNCONFIRMED_TIMEOUT_MS = 120_000
// Locks are held only across awaits. Persisted pending records survive a restart.
const locks = new Map<ServerAutoTriggerRule, string>()
export const blockBusy = (scope: string, rule: ServerAutoTriggerRule) => {
  if (isBuyTriggerRule(rule)) return false
  for (const [other, owner] of locks) {
    if (owner === scope && other !== rule && other.symbol === rule.symbol
      && !isBuyTriggerRule(other) && sharesSellSources(rule, other)) return true
  }
  return listServerTriggers(rule.pair, scope).some(item => item.id !== rule.id && blocksSale(item, rule))
}

export const waitForOrder = async (exchange: IServerExchange, query: OrderLookup, once = false) => {
  for (const delay of once ? [0] : [0, 150, 350, 750]) {
    if (delay) await sleep(delay)
    const state = await exchange.getOrderState(query)
    if (state && state.status !== 'open') return state
  }
  return null
}

const reject = (scope: string, rule: ServerAutoTriggerRule, lastError: string) => {
  const now = Date.now()
  const failed: ServerAutoTriggerRule = { ...rule, status: 'failed', lastError, triggeredAt: now, updatedAt: now }
  saveServerTrigger(failed, { exchangeId: scope })
  if (!rule.manual) {
    void notifyTelegram(`❌ ${rule.pair} · триггер отклонён: ${lastError}`)
  }
  return failed
}

const temporaryRejection = (message: string) =>
  /^(?:10006|10002)\b|\bHTTP 429\b/i.test(message) && !isDuplicateOrderLinkError(message)

const uncertain = (error: unknown, message: string) =>
  isDuplicateOrderLinkError(message) || /170146|170147|10000/.test(message)
  || getErrorStatusCode(error) >= 500 || isTransientExecutionError(message)

export const executeLimitSell = async (
  exchange: IServerExchange, pair: string, order: ExchangeLimitOrderRequest & { orderLinkId: string },
  snapshot: SellSnapshot, check: () => void,
) => {
  const scope = exchange.storageId
  const now = Date.now()
  const rule: ServerAutoTriggerRule = {
    id: 'limit-' + randomUUID(), manual: true, status: 'pending', mode: 'auto', pair, symbol: order.symbol,
    blockId: snapshot.blockId, blockQty: snapshot.blockQty - snapshot.lockedQty, sourceOrderIds: snapshot.sourceOrderIds,
    orderLinkId: order.orderLinkId, limitPrice: Number(order.price), qty: Number(order.qty),
    entryPrice: Number(order.price), targetPrice: Number(order.price), profitPct: 0, trailPct: 0,
    armed: false, highWater: 0, trailStopPrice: 0, submittedAt: now, createdAt: now, updatedAt: now,
  }
  check()
  if (blockBusy(scope, rule)) throw createError({ statusCode: 409, statusMessage: 'Блок уже занят другой заявкой' })
  rememberSellSources(scope, order.orderLinkId, rule.sourceOrderIds)
  beginPendingOrder(rule, scope)
  markTriggerExecuting(rule.id)
  try {
    let result
    try {
      result = await exchange.createLimitOrder(order)
    } catch (error) {
      const message = getStatusMessage(error, 'Лимитная заявка не подтверждена')
      if (!uncertain(error, message) || temporaryRejection(message)) reject(scope, rule, message)
      throw error
    }
    saveServerTrigger({ ...rule, orderId: result.orderId }, { exchangeId: scope })
    return result
  } finally {
    unmarkTriggerExecuting(rule.id)
  }
}

// Settlement is a single disk transaction with sibling trimming. An unknown outcome stays pending
// until confirmed, or fails after PENDING_UNCONFIRMED_TIMEOUT_MS if the exchange cleanly reports
// no matching order for an unacknowledged submission.
const settle = async (exchange: IServerExchange, rule: ServerAutoTriggerRule, rules?: InstrumentRules) => {
  const scope = exchange.storageId
  const query: OrderLookup = {
    symbol: rule.symbol, orderId: rule.orderId, orderLinkId: rule.orderLinkId, submittedAt: rule.submittedAt,
  }
  const state = rules
    ? await waitForOrder(exchange, query, false)
    : await exchange.getOrderState(query)
  if (!state) {
    if (!rules && !rule.orderId && rule.submittedAt && Date.now() - rule.submittedAt >= PENDING_UNCONFIRMED_TIMEOUT_MS) {
      return reject(scope, rule, 'Заявка не найдена на бирже. Сверьте ордера и при необходимости повторите')
    }
    return rule
  }
  if (state.status === 'open') {
    if (!rule.orderId && state.orderId) {
      const current = getServerTriggerById(rule.id, scope)
      if (current?.status === 'pending' && current.orderLinkId === rule.orderLinkId) {
        saveServerTrigger({ ...current, orderId: state.orderId }, { exchangeId: scope })
      }
    }
    return rule
  }
  if (state.filledQty === 0) return reject(scope, rule, 'Заявка завершена без исполнения')
  const instrument = rules ?? await getSpotInstrumentRules(exchange, rule.symbol)
  const current = getServerTriggerById(rule.id, scope)
  if (current?.status !== 'pending' || current.orderLinkId !== rule.orderLinkId) return rule
  const filled: ServerAutoTriggerRule = {
    ...current, status: 'triggered', orderId: state.orderId, qty: state.filledQty,
    quoteAmount: isQuoteBuyTrigger(current) ? state.filledValue : undefined,
    triggeredPrice: state.avgPrice, triggeredAt: state.updatedAt, updatedAt: Date.now(),
    partial: state.status !== 'filled',
  }
  const siblings = reconcileSiblingSellTriggersAfterExecution(filled, listActiveServerTriggers(scope), {
    livePrice: getRecentTriggerLivePrice(rule.symbol, scope, 3000) || state.avgPrice, qtyStep: instrument.qtyStep,
    minOrderQty: instrument.minOrderQty, minOrderAmt: instrument.minOrderAmt,
  })
  const failed = siblings.belowMinimumIds?.flatMap(id => {
    const item = getServerTriggerById(id, scope)
    if (!item) return []
    return [{ ...item, status: 'failed' as const, updatedAt: Date.now(), lastError: 'Остаток ниже минимума биржи. Правило снято' }]
  }) ?? []
  const removed = siblings.toCancelIds.filter(id => !siblings.belowMinimumIds?.includes(id))
  applySiblingTriggerReconciliation(removed, [filled, ...siblings.toUpdate, ...failed], scope)
  invalidateTradeHistoryCache(rule.symbol, scope)
  if (!filled.manual) {
    const sideLabel = isBuyTriggerRule(filled) ? 'Покупка' : 'Продажа'
    const statusPrefix = filled.partial ? '⚠️ Частично' : '✅ Исполнено'
    void notifyTelegram(`${statusPrefix} · ${filled.pair} · ${sideLabel} ${filled.qty} @ ${filled.triggeredPrice}`)
  }
  return filled
}

export const recoverPendingOrders = async (exchange: IServerExchange) => {
  const pending = listServerTriggers(undefined, exchange.storageId).filter(item => item.status === 'pending')
  for (const symbol of new Set(pending.filter(item => item.limitPrice).map(item => item.symbol))) {
    try {
      await loadSellOrders(exchange, symbol)
    } catch {
      // A direct order lookup can still confirm a terminal status.
    }
  }
  for (const item of pending) {
    if (getServerTriggerById(item.id, exchange.storageId) !== item) continue
    if (item.status !== 'pending' || isTriggerExecuting(item.id) || !item.orderLinkId) continue
    markTriggerExecuting(item.id)
    try {
      if (item.retryRejected) {
        reject(exchange.storageId, item, 'Повтор после отказа биржи прерван. Проверьте правило')
        continue
      }
      await settle(exchange, item)
    } catch {
      // A subsequent lookup may resolve an unavailable exchange or a failed disk commit.
    } finally {
      unmarkTriggerExecuting(item.id)
    }
  }
}

export const executeMarket = async (
  exchange: IServerExchange, rule: ServerAutoTriggerRule, price: number,
  aborted: () => boolean = () => false,
  beforeSubmit?: () => void,
) => {
  const scope = exchange.storageId
  if (blockBusy(scope, rule) || isTriggerExecuting(rule.id)) return
  locks.set(rule, scope)
  markTriggerExecuting(rule.id)
  try {
    const symbol = rule.symbol
    const buy = isBuyTriggerRule(rule)
    const quote = isQuoteBuyTrigger(rule)
    const side = buy ? 'Buy' : 'Sell'
    const instrument = await getSpotInstrumentRules(exchange, symbol)
    if (!rule.manual && getServerTriggerById(rule.id, scope) !== rule) return
    if (!rule.manual) {
      price = getRecentTriggerLivePrice(symbol, scope, 3000) || price
      if (rule.mode === 'auto' && price < rule.targetPrice) return
    }
    let qty: string
    try {
      qty = quote
        ? normalizeSpotMarketBuyQuote({ symbol, quoteAmount: rule.quoteAmount! }, instrument).qty
        : normalizeSpotMarketOrder({ symbol, side, orderType: 'Market', qty: rule.qty, price }, instrument).qty
    } catch (error) {
      if (rule.manual) throw error
      return reject(scope, rule, getStatusMessage(error, 'Недопустимый объём'))
    }
    if (aborted() || blockBusy(scope, rule)) return
    beforeSubmit?.()
    const orderLinkId = rule.orderLinkId || (!buy && encodeBlockOrderLinkId(rule.sourceOrderIds))
      || (buy ? 'tb_' : 'ts_') + randomUUID().replaceAll('-', '')
    const pending: ServerAutoTriggerRule = {
      ...rule, status: 'pending', orderLinkId, submittedAt: Date.now(),
      requestedQty: Number(qty), qty: quote ? 0 : Number(qty),
    }
    if (!buy) rememberSellSources(scope, orderLinkId, rule.sourceOrderIds)
    if (!beginPendingOrder(pending, scope)) return

    // Retry only explicit temporary rejections. A timeout or a duplicate needs reconciliation.
    for (const delay of [0, 250, 600, 1200]) {
      if (delay) await sleep(delay)
      const verified = getServerTriggerById(rule.id, scope)
      if (verified?.status !== 'pending' || verified.updatedAt !== rule.updatedAt
        || verified.orderLinkId !== orderLinkId) return pending
      if (delay) {
        if (aborted()) return reject(scope, pending, 'Повтор после отказа биржи остановлен')
        try {
          const { livePrice } = await getTriggerChecks(exchange, symbol)
          if (!rule.manual && rule.mode === 'auto' && livePrice < rule.targetPrice) {
            return reject(scope, pending, 'Цена опустилась ниже цели до повтора')
          }
          if (!quote) normalizeSpotMarketOrder({ symbol, side, orderType: 'Market', qty: rule.qty, price: livePrice }, instrument)
        } catch (error) {
          return reject(scope, pending, getStatusMessage(error, 'Нельзя подтвердить цену повторной заявки'))
        }
        if (aborted()) return reject(scope, pending, 'Повтор после отказа биржи остановлен')
        if (getServerTriggerById(rule.id, scope) !== verified) return pending
        saveServerTrigger(pending, { exchangeId: scope })
      }
      let orderId: string
      try {
        const ack = await exchange.createMarketOrder({ symbol, side, qty, marketUnit: quote ? 'quoteCoin' : 'baseCoin', orderLinkId })
        orderId = ack.orderId
      } catch (err) {
        const message = getStatusMessage(err, 'Статус заявки неизвестен')
        if (temporaryRejection(message)) {
          if (delay !== 1200) {
            saveServerTrigger({ ...pending, retryRejected: true }, { exchangeId: scope })
            continue
          }
        } else if (uncertain(err, message)) break
        return reject(scope, pending, message)
      }
      saveServerTrigger({ ...pending, orderId }, { exchangeId: scope })
      break
    }
    const submitted = getServerTriggerById(rule.id, scope)
    if (submitted?.status === 'pending') {
      try {
        return await settle(exchange, submitted, instrument)
      } catch {
        return submitted
      }
    }
  } finally {
    locks.delete(rule)
    unmarkTriggerExecuting(rule.id)
  }
}
