import type { Ref } from 'vue'
import type { OrderSide, TimeFilter } from '../utils/constants'

export type ExchangeId = string
export type BalanceMode = 'wallet' | 'available'
export type StreamConnectionStatus = 'OPEN' | 'CONNECTING' | 'CLOSED'
export type ExchangeWsAuthPayload = Record<string, unknown>

export interface TickerData {
  price: number
  priceUsd: number
  change24h: number
  high24h: number
  low24h: number
}

export interface SpotTickerPrice {
  price: number
  change24h: number
}

export interface OrderData {
  id: string
  type: OrderSide
  price: number
  qty: number
  estProfit: number
  status?: string
  orderLinkId?: string
  takeProfit?: number
  stopLoss?: number
}

export interface TradeData {
  id: string
  orderId?: string
  orderLinkId?: string
  type: OrderSide
  price: number
  qty: number
  amount?: number
  timestamp: number
}

export interface InstrumentRules {
  symbol: string
  pair: string
  baseCoin: string
  quoteCoin: string
  status: string
  qtyStep: string
  quotePrecision?: string
  tickSize: string
  minOrderQty: number
  maxOrderQty: number
  minOrderAmt: number
  maxOrderAmt: number
}

export interface BalanceUpdate {
  coin: string
  walletBalance: number
  availableBalance: number
}

export interface OrderStreamUpdate {
  orderId: string
  orderLinkId?: string
  symbol: string
  side: OrderSide
  price: number
  qty: number
  avgPrice?: number
  status: string
  isActive: boolean
  isFilled: boolean
  isPartiallyFilled: boolean
  isClosed: boolean
  takeProfit?: number
  stopLoss?: number
}

/**
 * Client-side Trading & Market Data Port.
 * The UI and stores depend only on this interface — never on exchange-specific HTTP routes or payloads.
 */
export interface ITradingProvider {
  readonly exchangeId: ExchangeId
  readonly exchangeName: string
  lastError?: string
  lastCreatedOrderId?: string
  lastEditedOrderId?: string
  init(): Promise<void>
  destroy(): void
  getInstrumentRules(): Promise<InstrumentRules[]>
  getTickers(pairs: string[]): Promise<Record<string, SpotTickerPrice>>
  getOrders(pair: string): Promise<OrderData[]>
  editOrder(symbol: string, orderId: string, newPrice: number, newQty: number | undefined, side: OrderSide): Promise<boolean>
  cancelOrder(symbol: string, orderId: string): Promise<boolean>
  getTradeHistory(pair: string, timeFilter: TimeFilter, force?: boolean): Promise<TradeData[]>
  getBalance(asset: string, mode?: BalanceMode): Promise<number>
  createOrder(
    symbol: string,
    side: OrderSide,
    qty: number,
    price: number,
    takeProfit?: number,
    stopLoss?: number,
    orderType?: 'Limit' | 'Market',
    orderLinkId?: string
  ): Promise<boolean>
}

/**
 * Client-side Realtime Stream Port.
 * Each exchange implements its own WebSocket protocol behind this interface,
 * emitting normalized ticker, order, and balance updates to the application.
 */
export interface IExchangeRealtimeStream {
  readonly exchangeId: ExchangeId
  readonly exchangeName: string
  publicStatus: Ref<StreamConnectionStatus>
  privateStatus: Ref<StreamConnectionStatus>
  balanceUpdates: Ref<BalanceUpdate[]>
  orderUpdates: Ref<OrderStreamUpdate[]>
  ensureConnected(): void
}
