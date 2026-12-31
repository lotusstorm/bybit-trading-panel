import type { Ref } from 'vue'
import type { OrderSide, TimeFilter } from '../utils/constants'

export interface SellBlockContext {
  blockId: string
  sourceOrderIds: string[]
  blockQty: number
}

export type ExchangeId = string
export type BalanceMode = 'wallet' | 'available'
export type StreamConnectionStatus = 'OPEN' | 'CONNECTING' | 'CLOSED'
export type ExchangeWsAuthPayload = Record<string, unknown>

export interface TickerData {
  price: number
  change24h: number
}

export interface SpotTickerPrice {
  price: number
  change24h: number
}

export interface SpotKlineCandle {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
}

export interface SpotVolatilitySnapshot {
  symbol: string
  atr: number
  atrPct: number
  fetchedAt: number
  fallingKnife?: boolean
  knifeDropAtr?: number
}

export interface OrderData {
  conditional?: boolean
  takeProfit?: number
  sourceOrderIds?: string[]
  id: string
  type: OrderSide
  price: number
  qty: number
  status?: string
  orderLinkId?: string
}

export interface TradeData {
  sourceOrderIds?: string[]
  id: string
  orderId?: string
  orderLinkId?: string
  type: OrderSide
  price: number
  qty: number
  amount?: number
  feeUsd?: number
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
  maxMarketOrderQty?: number
  minOrderAmt: number
  maxOrderAmt: number
}

export interface BalanceUpdate {
  coin: string
  walletBalance: number
  availableBalance: number
}

export interface OrderStreamUpdate {
  conditional?: boolean
  takeProfit?: number
  orderId: string
  orderLinkId?: string
  symbol: string
  side: OrderSide
  price: number
  qty: number
  filledQty?: number
  avgPrice?: number
  status: string
  isActive: boolean
  isFilled: boolean
  isPartiallyFilled: boolean
  isClosed: boolean
}

/**
 * Client-side Trading & Market Data Port.
 * The UI and stores depend only on this interface — never on exchange-specific HTTP routes or payloads.
 */
export interface ITradingProvider {
  readonly exchangeId: ExchangeId
  readonly exchangeName: string
  lastError?: string
  lastFill?: { qty: number; avgPrice: number; partial: boolean }
  lastCreatedOrderId?: string
  lastLimit?: { price: number; qty: number }
  lastEditedOrderId?: string
  getInstrumentRules(): Promise<InstrumentRules[]>
  getTickers(pairs: string[]): Promise<Record<string, SpotTickerPrice>>
  getVolatility(pair: string): Promise<SpotVolatilitySnapshot | null>
  getOrders(pair: string): Promise<OrderData[]>
  editOrder(symbol: string, orderId: string, newPrice: number, newQty: number | undefined, side: OrderSide): Promise<boolean>
  cancelOrder(symbol: string, orderId: string, expectedRemainingQty?: number): Promise<boolean>
  getTradeHistory(pair: string, timeFilter: TimeFilter, force?: boolean): Promise<TradeData[]>
  getBalance(asset: string, mode?: BalanceMode): Promise<number>
  createOrder(
    symbol: string,
    side: OrderSide,
    qty: number,
    price: number,
    orderType?: 'Limit' | 'Market',
    orderLinkId?: string,
    sellBlock?: SellBlockContext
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
