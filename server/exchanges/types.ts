import type {
  BalanceMode,
  ExchangeId,
  ExchangeWsAuthPayload,
  InstrumentRules,
  OrderData,
  SpotKlineCandle,
  SpotTickerPrice,
  TradeData,
} from '~/types'

export interface ExchangeOrderResult {
  orderId: string
}

export interface OrderLookup {
  symbol: string
  orderId?: string
  orderLinkId?: string
  submittedAt?: number
}

export interface OrderState {
  orderId: string
  status: 'open' | 'filled' | 'cancelled' | 'rejected'
  orderedQty: number
  filledQty: number
  /** Base quantity actually received after base-coin buy fees (when reported by the exchange). */
  netFilledQty?: number
  filledValue: number
  avgPrice: number
  updatedAt: number
}

export interface ExchangeLimitOrderRequest {
  symbol: string
  side: 'Buy' | 'Sell'
  qty: string
  price: string
  orderLinkId?: string
}

export interface ExchangeMarketOrderRequest {
  symbol: string
  side: 'Buy' | 'Sell'
  qty: string
  marketUnit: 'baseCoin' | 'quoteCoin'
  orderLinkId?: string
}

export interface ExchangeAmendOrderRequest {
  symbol: string
  orderId: string
  side: 'Buy' | 'Sell'
  price: string
  qty?: string
}

export interface ExchangeCancelOrderRequest {
  symbol: string
  orderId: string
}

export interface IExchangeTickerStream {
  isOpen(): boolean
  isSubscribed(symbols: Iterable<string>): boolean
  setSymbols(symbols: Iterable<string>): void
  close(): void
}

export interface ExchangeTickerStreamHandlers {
  onOpen: () => void
  onTick: (symbol: string, price: number) => void
  onFrame?: () => void
  onClose: () => void
  onError?: (error: Error) => void
}

/**
 * Server-side Exchange Port (Dependency Inversion boundary).
 *
 * All server API routes, instrument rule caching, trade history caching,
 * startup config checks, and the 24/7 auto-trigger watcher depend ONLY on this interface.
 *
 * To add Binance, Coinbase, OKX, etc.: implement IServerExchange in server/exchanges/<id>/
 * and register its factory in server/exchanges/index.ts.
 */
export interface IServerExchange {
  readonly id: ExchangeId
  readonly storageId: string
  readonly displayName: string
  isConfigured(): boolean
  getConfigWarnings(): string[]

  // Public market data (must work even before private API keys are configured)
  fetchSpotInstruments(): Promise<InstrumentRules[]>
  fetchSpotInstrument(symbol: string): Promise<InstrumentRules | null>
  fetchSpotTickers(symbols?: string[]): Promise<Record<string, SpotTickerPrice>>
  fetchSpotKlines?(symbol: string, intervalMinutes?: number, limit?: number): Promise<SpotKlineCandle[]>
  openPublicTickerStream(handlers: ExchangeTickerStreamHandlers): IExchangeTickerStream

  // Private account & spot trading
  getBalance(coin: string, mode: BalanceMode): Promise<number>
  getOrderState(order: OrderLookup): Promise<OrderState | null>
  getActiveOrders(symbol: string): Promise<OrderData[]>
  fetchTradeHistoryRange(symbol: string, startMs: number, endMs: number): Promise<TradeData[]>
  createLimitOrder(order: ExchangeLimitOrderRequest): Promise<ExchangeOrderResult>
  createMarketOrder(order: ExchangeMarketOrderRequest): Promise<ExchangeOrderResult>
  amendOrder(order: ExchangeAmendOrderRequest): Promise<ExchangeOrderResult>
  cancelOrder(order: ExchangeCancelOrderRequest): Promise<void>

  // Provider-specific private WS auth payload (e.g. Bybit HMAC signature, Binance listenKey, Coinbase JWT)
  createRealtimeAuthPayload(): Promise<ExchangeWsAuthPayload>
}

export interface ServerExchangeRuntimeConfig {
  exchangeProvider?: string
  bybitApiKey?: string
  bybitApiSecret?: string
  bybitTestnet?: boolean
  [key: string]: unknown
}

export type ServerExchangeFactory = (config: ServerExchangeRuntimeConfig) => IServerExchange
