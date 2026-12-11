import type { BalanceMode, ExchangeId, ITradingProvider, InstrumentRules, OrderData, SpotTickerPrice, SpotVolatilitySnapshot, TradeData } from '~/types'
import type { OrderSide, TimeFilter } from '~/utils/constants'
import { useAuthStore } from '~/stores/auth'
import { getStatusMessage, isHttpStatusCode } from '~/utils/httpErrors'

/**
 * Exchange-agnostic HTTP Trading Provider.
 * Talks exclusively to the local backend's /api/exchange/* endpoints, which delegate
 * to whichever IServerExchange adapter is configured via EXCHANGE_PROVIDER.
 */
export class HttpTradingProvider implements ITradingProvider {
  readonly exchangeId: ExchangeId
  readonly exchangeName: string
  lastError = ''
  lastCreatedOrderId = ''
  lastEditedOrderId = ''

  constructor(options: { exchangeId: ExchangeId; exchangeName: string }) {
    this.exchangeId = options.exchangeId
    this.exchangeName = options.exchangeName
  }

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

  async getInstrumentRules(): Promise<InstrumentRules[]> {
    return await useApiFetch<InstrumentRules[]>('/api/exchange/symbols?details=true')
  }

  async getTickers(pairs: string[]): Promise<Record<string, SpotTickerPrice>> {
    const symbolsQuery = pairs.map(p => p.replace('/', '')).filter(Boolean).join(',')
    if (!symbolsQuery) return {}
    return await useApiFetch<Record<string, SpotTickerPrice>>(
      `/api/exchange/tickers?symbols=${encodeURIComponent(symbolsQuery)}`
    )
  }

  async getVolatility(pair: string): Promise<SpotVolatilitySnapshot | null> {
    const symbol = pair.replace('/', '').trim()
    if (!symbol) return null
    try {
      return await useApiFetch<SpotVolatilitySnapshot>(
        `/api/exchange/volatility?symbol=${encodeURIComponent(symbol)}`
      )
    } catch {
      return null
    }
  }

  async getOrders(pair: string): Promise<OrderData[]> {
    const symbol = encodeURIComponent(pair.replace('/', ''))
    return await useApiFetch<OrderData[]>(`/api/exchange/orders?symbol=${symbol}`, { headers: this.headers })
  }

  async editOrder(symbol: string, orderId: string, newPrice: number, newQty: number | undefined, side: OrderSide): Promise<boolean> {
    const normalizedSymbol = symbol.replace('/', '')
    this.lastError = ''
    this.lastEditedOrderId = ''
    try {
      const res = await useApiFetch<{ success?: boolean; orderId?: string }>('/api/exchange/edit-order', {
        method: 'POST',
        headers: this.headers,
        body: newQty !== undefined
          ? { orderId, price: newPrice, qty: newQty, symbol: normalizedSymbol, side }
          : { orderId, price: newPrice, symbol: normalizedSymbol, side },
      })
      this.lastEditedOrderId = res?.orderId || orderId
      return true
    } catch (e) {
      this.handleMutationError(e, 'Не удалось изменить ордер')
      return false
    }
  }

  async cancelOrder(symbol: string, orderId: string): Promise<boolean> {
    const normalizedSymbol = symbol.replace('/', '')
    this.lastError = ''
    try {
      await useApiFetch('/api/exchange/cancel-order', {
        method: 'POST',
        headers: this.headers,
        body: { orderId, symbol: normalizedSymbol },
      })
      return true
    } catch (e) {
      this.handleMutationError(e, 'Не удалось отменить ордер')
      return false
    }
  }

  async getBalance(asset: string, mode: BalanceMode = 'wallet'): Promise<number> {
    const modeQuery = mode === 'available' ? '&mode=available' : ''
    return await useApiFetch<number>(`/api/exchange/balance?coin=${encodeURIComponent(asset)}${modeQuery}`, { headers: this.headers })
  }

  async getTradeHistory(pair: string, timeFilter: TimeFilter, force = false): Promise<TradeData[]> {
    const symbol = encodeURIComponent(pair.replace('/', ''))
    const filter = encodeURIComponent(timeFilter)
    const forceParam = force ? '&force=true' : ''
    return await useApiFetch<TradeData[]>(
      `/api/exchange/history?symbol=${symbol}&timeFilter=${filter}${forceParam}`,
      { headers: this.headers }
    )
  }

  async createOrder(
    symbol: string,
    side: OrderSide,
    qty: number,
    price: number,
    orderType: 'Limit' | 'Market' = 'Limit',
    orderLinkId?: string
  ): Promise<boolean> {
    const normalizedSymbol = symbol.replace('/', '')
    const body = {
      symbol: normalizedSymbol,
      side,
      orderType,
      qty,
      price,
      orderLinkId,
    }

    this.lastError = ''
    this.lastCreatedOrderId = ''
    try {
      const res = await useApiFetch<{ success?: boolean; orderId?: string }>('/api/exchange/create-order', {
        method: 'POST',
        headers: this.headers,
        body,
      })
      this.lastCreatedOrderId = res?.orderId ?? ''
      return true
    } catch (e) {
      this.handleMutationError(e, `${this.exchangeName} отклонил ордер`)
      return false
    }
  }
}
