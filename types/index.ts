import type { OrderSide, TimeFilter } from '../utils/constants'

export interface TickerData {
  price: number
  priceUsd: number
  change24h: number
  high24h: number
  low24h: number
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
  tickSize: string
  minOrderQty: number
  maxOrderQty: number
  minOrderAmt: number
  maxOrderAmt: number
}

export interface ITradingProvider {
  lastError?: string
  lastCreatedOrderId?: string
  init(): Promise<void>
  destroy(): void
  getOrders(pair: string): Promise<OrderData[]>
  editOrder(symbol: string, orderId: string, newPrice: number, newQty: number | undefined, side: OrderSide): Promise<boolean>
  cancelOrder(symbol: string, orderId: string): Promise<boolean>
  getTradeHistory(pair: string, timeFilter: TimeFilter, force?: boolean): Promise<TradeData[]>
  getBalance(asset: string, mode?: 'wallet' | 'available'): Promise<number>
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
