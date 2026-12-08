import type { ITradingProvider, OrderData, TradeData } from '~/types'
import type { OrderSide, TimeFilter } from '~/utils/constants'
import { useAuthStore } from '~/stores/auth'
import { getStatusMessage, isHttpStatusCode } from '~/utils/httpErrors'

export class BybitProvider implements ITradingProvider {
  lastError = ''
  lastCreatedOrderId = ''

  async init(): Promise<void> {}

  destroy(): void {}

  private get headers() {
    const auth = useAuthStore()
    return {
      Authorization: `Bearer ${auth.token}`,
    }
  }

  private handleMutationError(error: unknown, fallback: string) {
    if (isHttpStatusCode(error, 401)) {
      useAuthStore().logout()
    }
    this.lastError = getStatusMessage(error, fallback)
    console.error(error)
  }

  async getOrders(pair: string): Promise<OrderData[]> {
    const symbol = encodeURIComponent(pair.replace('/', ''))
    return await useApiFetch<OrderData[]>(`/api/bybit/orders?symbol=${symbol}`, { headers: this.headers })
  }

  async editOrder(symbol: string, orderId: string, newPrice: number, newQty: number | undefined, side: OrderSide): Promise<boolean> {
    const bybitSymbol = symbol.replace('/', '')
    this.lastError = ''
    try {
      await useApiFetch('/api/bybit/edit-order', {
        method: 'POST',
        headers: this.headers,
        body: newQty !== undefined
          ? { orderId, price: newPrice, qty: newQty, symbol: bybitSymbol, side }
          : { orderId, price: newPrice, symbol: bybitSymbol, side },
      })
      return true
    } catch (e) {
      this.handleMutationError(e, 'Не удалось изменить ордер')
      return false
    }
  }

  async cancelOrder(symbol: string, orderId: string): Promise<boolean> {
    const bybitSymbol = symbol.replace('/', '')
    this.lastError = ''
    try {
      await useApiFetch('/api/bybit/cancel-order', {
        method: 'POST',
        headers: this.headers,
        body: { orderId, symbol: bybitSymbol },
      })
      return true
    } catch (e) {
      this.handleMutationError(e, 'Не удалось отменить ордер')
      return false
    }
  }

  async getBalance(asset: string, mode: 'wallet' | 'available' = 'wallet'): Promise<number> {
    const modeQuery = mode === 'available' ? '&mode=available' : ''
    return await useApiFetch<number>(`/api/bybit/balance?coin=${encodeURIComponent(asset)}${modeQuery}`, { headers: this.headers })
  }

  async getTradeHistory(pair: string, timeFilter: TimeFilter, force = false): Promise<TradeData[]> {
    const symbol = encodeURIComponent(pair.replace('/', ''))
    const filter = encodeURIComponent(timeFilter)
    const forceParam = force ? '&force=true' : ''
    return await useApiFetch<TradeData[]>(
      `/api/bybit/history?symbol=${symbol}&timeFilter=${filter}${forceParam}`,
      { headers: this.headers }
    )
  }

  async createOrder(
    symbol: string,
    side: OrderSide,
    qty: number,
    price: number,
    takeProfit?: number,
    stopLoss?: number,
    orderType: 'Limit' | 'Market' = 'Limit',
    orderLinkId?: string
  ): Promise<boolean> {
    const bybitSymbol = symbol.replace('/', '')
    const body = {
      symbol: bybitSymbol,
      side,
      orderType,
      qty,
      price,
      takeProfit,
      stopLoss,
      orderLinkId,
    }

    this.lastError = ''
    this.lastCreatedOrderId = ''
    try {
      const res = await useApiFetch<{ success?: boolean; orderId?: string }>('/api/bybit/create-order', {
        method: 'POST',
        headers: this.headers,
        body,
      })
      this.lastCreatedOrderId = res?.orderId ?? ''
      return true
    } catch (e) {
      this.handleMutationError(e, 'Bybit отклонил ордер')
      return false
    }
  }
}
