import type { OrderSide, TimeFilter } from '../utils/constants';

export interface TickerData {
    price: number;
    priceUsd: number;
    change24h: number;
    high24h: number;
    low24h: number;
}

export interface StatData {
    type: OrderSide;
    count: number;
    coins: number;
    avgPrice: number;
    amount: number;
    bePrice?: number;
}

export interface OrderData {
    id: string;
    type: OrderSide;
    price: number;
    qty: number;
    estProfit: number;
    status?: string;
    takeProfit?: number;
    stopLoss?: number;
    virtual?: {
        strategy: 'trailing-sell' | 'fixed-tp-sell';
        sourceOrderId?: string;
        entryPrice: number;
        activationPrice: number;
        profitPct: number;
        trailPct: number;
        splitFixedSellPct?: number;
        highWater: number;
        triggerPrice: number;
        armed: boolean;
        signal: 'waiting' | 'tracking' | 'sell-signal' | 'ready';
        createdAt: number;
        updatedAt: number;
    };
}

export interface TradeData {
    id: string;
    orderId?: string;
    type: OrderSide;
    price: number;
    qty: number;
    amount?: number;
    timestamp: number;
}

export interface MarketCandle {
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    turnover: number;
}

export interface AIAnalysisSignal {
    action?: 'BUY' | 'SELL' | 'HOLD' | string;
    confidence?: number;
    price?: number;
    takeProfit?: number;
    stopLoss?: number;
}

export interface AIAnalysisResponse {
    success?: boolean;
    signals?: AIAnalysisSignal[];
    reason?: string;
}

export interface InstrumentRules {
    symbol: string;
    pair: string;
    baseCoin: string;
    quoteCoin: string;
    status: string;
    qtyStep: string;
    tickSize: string;
    minOrderQty: number;
    maxOrderQty: number;
    minOrderAmt: number;
    maxOrderAmt: number;
}

export interface ITradingProvider {
    /**
     * Initializes the provider (e.g., establishing WebSocket connections)
     */
    init(): Promise<void>;

    /**
     * Closes connections and cleans up
     */
    destroy(): void;

    /**
     * Fetches aggregated statistics for a pair over a specific timeframe
     */
    getStats(pair: string, timeFilter: TimeFilter): Promise<StatData[]>;

    /**
     * Fetches active orders for a specific pair
     */
    getOrders(pair: string): Promise<OrderData[]>;

    /**
     * Edits an existing order
     */
    editOrder(symbol: string, orderId: string, newPrice: number, newQty: number, side: OrderSide): Promise<boolean>;

    /**
     * Cancels a specific order
     */
    cancelOrder(symbol: string, orderId: string): Promise<boolean>;

    /**
     * Fetches raw executed trades for a specific pair and timeframe
     */
    getTradeHistory(pair: string, timeFilter: TimeFilter): Promise<TradeData[]>;

    /**
     * Fetches public OHLC candles through the secure server proxy
     */
    getMarketCandles(pair: string, timeFilter: TimeFilter, interval?: string): Promise<MarketCandle[]>;

    /**
     * Fetches user balance for a specific asset
     */
    getBalance(asset: string): Promise<number>;

    /**
     * Cancels all orders for a pair
     */
    cancelAllOrders(pair: string): Promise<boolean>;

    /**
     * Creates a new order
     */
    createOrder(symbol: string, side: OrderSide, qty: number, price: number, takeProfit?: number, stopLoss?: number): Promise<boolean>;

    /**
     * Asks the AI for an analysis of a specific pair
     */
    askAI(symbol: string, interval: string): Promise<AIAnalysisResponse>;
}
