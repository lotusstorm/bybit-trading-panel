import { OrderSide } from '../utils/constants';
import type { TimeFilter } from '../utils/constants';

export interface TickerData {
    price: string;
    priceUsd: string;
    change24h: string;
    high24h: string;
    low24h: string;
}

export interface StatData {
    type: OrderSide;
    count: number;
    coins: number;
    avgPrice: string;
    amount: string;
    profit: string;
    bePrice?: string;
}

export interface OrderData {
    id: string;
    type: OrderSide;
    price: string;
    qty: string;
    estProfit: string;
}

export interface TradeData {
    id: string;
    type: OrderSide;
    price: string;
    qty: string;
    timestamp: number;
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
     * Fetches ticker information for a specific pair
     */
    getTicker(pair: string): Promise<TickerData>;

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
    editOrder(symbol: string, orderId: string, newPrice: string, newQty: string): Promise<boolean>;

    /**
     * Cancels a specific order
     */
    cancelOrder(symbol: string, orderId: string): Promise<boolean>;

    /**
     * Fetches raw executed trades for a specific pair and timeframe
     */
    getTradeHistory(pair: string, timeFilter: TimeFilter): Promise<TradeData[]>;

    /**
     * Fetches user balance for a specific asset
     */
    getBalance(asset: string): Promise<string>;

    /**
     * Cancels all orders for a pair
     */
    cancelAllOrders(pair: string): Promise<boolean>;
}
