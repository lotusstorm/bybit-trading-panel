import { createError } from 'h3'
import type { IServerExchange } from '~/server/exchanges/types'
import { blocksSale, sellOrderSignature, sellTriggerSignature, sharesSellSources, type SellSnapshot } from '~/utils/sellSnapshot'
import { matchTradeHistory } from '~/utils/tradeMatchingEngine'
import { buildPriceLadderBlocks, computeBlockOrderCoverage, type LadderAutoSellRule } from '~/utils/priceLadderModel'
import { isBuyTriggerRule } from '~/utils/autoTriggerMath'
import { CUP_HISTORY_FILTER, MS_PER_DAY, OrderSide } from '~/utils/constants'
import { listServerTriggers, releaseOpenLimit } from './autoTriggerStore'
import { attachSellSources } from './sellSources'
import { getCachedTradeHistory, invalidateTradeHistoryCache, tradeHistoryVersion } from './tradeHistoryStore'

const changed = () => createError({ statusCode: 409, statusMessage: 'Блок изменился. Обновите данные и подтвердите продажу заново' })

export const validateSellSnapshot = (snapshot: SellSnapshot, qty: number) => {
  if (!snapshot || typeof snapshot.blockId !== 'string' || !/^[A-Za-z0-9_:-]{1,80}$/.test(snapshot.blockId)
    || !Array.isArray(snapshot.sourceOrderIds) || !snapshot.sourceOrderIds.length || snapshot.sourceOrderIds.length > 200
    || (!snapshot.blockId.startsWith('merge-') && (snapshot.sourceOrderIds.length !== 1 || snapshot.sourceOrderIds[0] !== snapshot.blockId))
    || new Set(snapshot.sourceOrderIds).size !== snapshot.sourceOrderIds.length
    || !snapshot.sourceOrderIds.every(id => typeof id === 'string' && /^[A-Za-z0-9_:-]{1,80}$/.test(id))
    || !['grid', 'fifo', 'lifo'].includes(snapshot.method) || !Number.isFinite(snapshot.blockQty)
    || !Number.isFinite(snapshot.lockedQty) || snapshot.lockedQty < 0
    || snapshot.blockQty - snapshot.lockedQty + 1e-12 < qty) throw changed()
}

// Until the exchange lists a limit, its durable reservation covers the gap after submit.
export const loadSellOrders = async (exchange: IServerExchange, symbol: string) => {
  const scope = exchange.storageId
  const initialVersion = tradeHistoryVersion(symbol, scope)
  const orders = attachSellSources(scope, await exchange.getActiveOrders(symbol))
  if (initialVersion !== tradeHistoryVersion(symbol, scope)) throw changed()
  for (const rule of listServerTriggers(undefined, scope)) {
    if (!rule.limitPrice || rule.status !== 'pending' || rule.symbol !== symbol) continue
    if (orders.some(order => order.type === OrderSide.SELL && order.orderLinkId === rule.orderLinkId
      && (!rule.orderId || order.id === rule.orderId)) && releaseOpenLimit(rule, scope)) {
      invalidateTradeHistoryCache(symbol, scope)
    }
  }
  return orders
}

// Rebuild allocations from server data. The final check and reservation must run without an await.
export const prepareSellCheck = async (
  exchange: IServerExchange, symbol: string, pair: string, snapshot: SellSnapshot,
  options: { qty?: number; market?: boolean; qtyStep?: string } = {}
) => {
  validateSellSnapshot(snapshot, options.qty ?? 0)
  const scope = exchange.storageId
  const orders = await loadSellOrders(exchange, symbol)
  if (sellOrderSignature(orders) !== snapshot.orders) throw changed()
  const version = tradeHistoryVersion(symbol, scope)
  const historyDays = Number.parseInt(CUP_HISTORY_FILTER, 10)
  const historyStartMs = Date.now() - historyDays * MS_PER_DAY
  const history = await getCachedTradeHistory(exchange, symbol, historyDays, true)
  const trades = attachSellSources(scope, history)
  const { openLots } = matchTradeHistory({ trades, method: snapshot.method })
  const blocks = buildPriceLadderBlocks({
    trades, currentPrice: 0, prematchedOpenLots: openLots, qtyStep: options.qtyStep,
    mergedGroups: [{ id: snapshot.blockId, sourceOrderIds: snapshot.sourceOrderIds, createdAt: 0 }],
  })
  const block = blocks.find(item => item.id === snapshot.blockId)
  if (!block || block.sourceOrderIds.length !== snapshot.sourceOrderIds.length
    || !block.sourceOrderIds.every(id => snapshot.sourceOrderIds.includes(id))
    || Math.abs(block.qty - snapshot.blockQty) > Math.max(1e-12, block.qty * 1e-12)) throw changed()

  return () => {
    if (tradeHistoryVersion(symbol, scope) !== version) throw changed()
    const rules = listServerTriggers(pair, scope)
    if (sellTriggerSignature(rules, pair, snapshot.blockId) !== snapshot.triggers) throw changed()
    const active: Record<string, LadderAutoSellRule[]> = {}
    for (const rule of rules) {
      if (isBuyTriggerRule(rule)) continue
      if (blocksSale(rule, snapshot)) throw changed()
      if (rule.status === 'active') {
        const entries = active[rule.blockId] ?? []
        entries.push({ ...rule, mode: rule.mode === 'trailing' ? 'trailing' : 'auto', enabled: true })
        active[rule.blockId] = entries
      }
      if (rule.status === 'triggered' && rule.orderId && sharesSellSources(rule, snapshot)
        && (!rule.triggeredAt || rule.triggeredAt >= historyStartMs)) {
        const accounted = trades.filter(t => t.orderId === rule.orderId).reduce((sum, t) => sum + t.qty, 0)
        if (accounted + 1e-12 < rule.qty) throw changed()
      }
    }
    const coverage = computeBlockOrderCoverage({ blocks, orders, autoSellRules: active })[snapshot.blockId]
    if (!coverage || Math.abs(coverage.limitOrderQty - snapshot.lockedQty) > 1e-12) throw changed()
    const available = options.market ? block.qty - coverage.limitOrderQty : coverage.freeQty
    if ((options.qty ?? 0) > available + 1e-12) throw changed()
  }
}
