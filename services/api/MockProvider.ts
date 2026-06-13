import type { AIAnalysisResponse, ITradingProvider, MarketCandle, TickerData, StatData, OrderData, TradeData } from '~/types';
import { OrderSide } from '~/utils/constants';
import type { TimeFilter } from '~/utils/constants';
import { MARKET_CANDLE_INTERVAL, MS_PER_DAY } from '~/utils/analysisConfig';
import { calculateStats } from '~/utils/statsCalculator';

const MOCK_NETWORK_DELAY_MS = 100;
const MOCK_CONNECTION_DELAY_MS = 300;
const MOCK_EDIT_DELAY_MS = 200;
const MOCK_AI_DELAY_MS = 800;
const MOCK_CANDLE_LIMIT = 80;
const MOCK_CANDLE_INTERVAL_MINUTES = Number(MARKET_CANDLE_INTERVAL);
const MOCK_CANDLE_INTERVAL_MS = MOCK_CANDLE_INTERVAL_MINUTES * 60_000;

export class MockProvider implements ITradingProvider {
    private mockTicker: TickerData = {
        price: 85.43,
        priceUsd: 85.43,
        change24h: -3.58,
        high24h: 89.15,
        low24h: 84.32
    };

    private mockOrders: OrderData[] = [
        { id: '1', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '2', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '3', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '4', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '5', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '6', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '7', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '8', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '9', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '10', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '11', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '12', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '13', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '14', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '15', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '16', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 },
        { id: '17', type: OrderSide.SELL, price: 110, qty: 1, estProfit: 24.57 }
    ];

    private mockTrades: TradeData[] = [
        { id: 't1', type: OrderSide.BUY, price: 80.00, qty: 10, timestamp: Date.now() - 1000000 },
        { id: 't2', type: OrderSide.BUY, price: 82.00, qty: 5, timestamp: Date.now() - 800000 },
        { id: 't3', type: OrderSide.SELL, price: 90.00, qty: 3, timestamp: Date.now() - 500000 },
        { id: 't4', type: OrderSide.SELL, price: 95.00, qty: 2, timestamp: Date.now() - 300000 },
    ];

    async init(): Promise<void> {
        // Simulate connection delay
        await new Promise(resolve => setTimeout(resolve, MOCK_CONNECTION_DELAY_MS));
        console.log('[MockProvider] Initialized');
    }

    destroy(): void {
        console.log('[MockProvider] Destroyed');
    }

    async getTicker(_pair: string): Promise<TickerData> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        return { ...this.mockTicker };
    }

    async getStats(_pair: string, _timeFilter: TimeFilter): Promise<StatData[]> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        return calculateStats(this.mockTrades);
    }

    async getTradeHistory(_pair: string, _timeFilter: TimeFilter): Promise<TradeData[]> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        return [...this.mockTrades];
    }

    async getMarketCandles(_pair: string, _timeFilter: TimeFilter, _interval: string = MARKET_CANDLE_INTERVAL): Promise<MarketCandle[]> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        const start = Date.now() - Math.min(MS_PER_DAY, MOCK_CANDLE_LIMIT * MOCK_CANDLE_INTERVAL_MS);

        return Array.from({ length: MOCK_CANDLE_LIMIT }, (_, index) => {
            const close = 80 + Math.sin(index / 8) * 5 + index * 0.14;
            return {
                timestamp: start + index * MOCK_CANDLE_INTERVAL_MS,
                open: close - 0.6,
                high: close + 1.4,
                low: close - 1.2,
                close,
                volume: 1000 + index * 10,
                turnover: close * (1000 + index * 10)
            };
        });
    }

    async getOrders(_pair: string): Promise<OrderData[]> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        return [...this.mockOrders];
    }

    async editOrder(_symbol: string, orderId: string, newPrice: number, newQty: number, _side: OrderSide): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, MOCK_EDIT_DELAY_MS));
        const idx = this.mockOrders.findIndex(o => o.id === orderId);
        if (idx !== -1) {
            const order = this.mockOrders[idx];
            if (order) {
                order.price = newPrice;
                order.qty = newQty;
                return true;
            }
        }
        return false;
    }

    async cancelOrder(_symbol: string, orderId: string): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, MOCK_EDIT_DELAY_MS));
        this.mockOrders = this.mockOrders.filter(o => o.id !== orderId);
        return true;
    }

    async getBalance(_asset: string): Promise<number> {
        await new Promise(resolve => setTimeout(resolve, MOCK_NETWORK_DELAY_MS));
        return 1000.012344;
    }

    async cancelAllOrders(_pair: string): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, MOCK_CONNECTION_DELAY_MS));
        this.mockOrders = [];
        return true;
    }

    async createOrder(_symbol: string, side: OrderSide, qty: number, price: number): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, MOCK_EDIT_DELAY_MS));
        this.mockOrders.push({
            id: Math.random().toString(36).substr(2, 9),
            type: side,
            price: price,
            qty: qty,
            estProfit: 0
        });
        return true;
    }

    async askAI(_symbol: string, _interval: string = MARKET_CANDLE_INTERVAL): Promise<AIAnalysisResponse> {
        await new Promise(resolve => setTimeout(resolve, MOCK_AI_DELAY_MS));
        return {
            success: true,
            reason: 'Mock AI analysis: Market shows strong upward momentum but has a secondary support level to consider for a laddered entry.',
            signals: [
                {
                    action: Math.random() > 0.5 ? 'BUY' : 'SELL',
                    confidence: Math.floor(Math.random() * 40) + 60,
                    price: 85.00,
                    takeProfit: 90.00,
                    stopLoss: 80.00,
                },
                {
                    action: Math.random() > 0.5 ? 'BUY' : 'SELL',
                    confidence: Math.floor(Math.random() * 40) + 60,
                    price: 84.50,
                    takeProfit: 89.00,
                    stopLoss: 79.50,
                }
            ]
        };
    }
}
