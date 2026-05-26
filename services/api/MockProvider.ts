import type { AIAnalysisResponse, ITradingProvider, MarketCandle, TickerData, StatData, OrderData, TradeData } from '~/types';
import { OrderSide } from '~/utils/constants';
import type { TimeFilter } from '~/utils/constants';
import { calculateStats } from '~/utils/statsCalculator';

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
        await new Promise(resolve => setTimeout(resolve, 300));
        console.log('[MockProvider] Initialized');
    }

    destroy(): void {
        console.log('[MockProvider] Destroyed');
    }

    async getTicker(_pair: string): Promise<TickerData> {
        await new Promise(resolve => setTimeout(resolve, 100)); // Network latency sim
        return { ...this.mockTicker };
    }

    async getStats(_pair: string, _timeFilter: TimeFilter): Promise<StatData[]> {
        await new Promise(resolve => setTimeout(resolve, 100));
        return calculateStats(this.mockTrades);
    }

    async getTradeHistory(_pair: string, _timeFilter: TimeFilter): Promise<TradeData[]> {
        await new Promise(resolve => setTimeout(resolve, 100));
        return [...this.mockTrades];
    }

    async getMarketCandles(_pair: string, _timeFilter: TimeFilter, _interval: string = '15'): Promise<MarketCandle[]> {
        await new Promise(resolve => setTimeout(resolve, 100));
        const start = Date.now() - 1_200_000;

        return Array.from({ length: 80 }, (_, index) => {
            const close = 80 + Math.sin(index / 8) * 5 + index * 0.14;
            return {
                timestamp: start + index * 15 * 60_000,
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
        await new Promise(resolve => setTimeout(resolve, 100));
        return [...this.mockOrders];
    }

    async editOrder(_symbol: string, orderId: string, newPrice: number, newQty: number, _side: OrderSide): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, 200));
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
        await new Promise(resolve => setTimeout(resolve, 200));
        this.mockOrders = this.mockOrders.filter(o => o.id !== orderId);
        return true;
    }

    async getBalance(_asset: string): Promise<number> {
        await new Promise(resolve => setTimeout(resolve, 100));
        return 1000.012344;
    }

    async cancelAllOrders(_pair: string): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, 300));
        this.mockOrders = [];
        return true;
    }

    async createOrder(_symbol: string, side: OrderSide, qty: number, price: number): Promise<boolean> {
        await new Promise(resolve => setTimeout(resolve, 200));
        this.mockOrders.push({
            id: Math.random().toString(36).substr(2, 9),
            type: side,
            price: price,
            qty: qty,
            estProfit: 0
        });
        return true;
    }

    async askAI(_symbol: string, _interval: string = '15'): Promise<AIAnalysisResponse> {
        await new Promise(resolve => setTimeout(resolve, 800)); // Simulate AI thinking time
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
