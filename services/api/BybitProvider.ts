import type { AIAnalysisResponse, ITradingProvider, MarketCandle, StatData, OrderData, TradeData } from '~/types';
import type { OrderSide, TimeFilter } from '~/utils/constants';
import { useAuthStore } from '~/stores/auth';
import { MARKET_CANDLE_INTERVAL } from '~/utils/analysisConfig';

export class BybitProvider implements ITradingProvider {
    async init(): Promise<void> {
        console.log('[BybitProvider] Initialized (Secure Proxy Mode)');
    }

    destroy(): void {
        console.log('[BybitProvider] Destroyed');
    }

    private get headers() {
        const auth = useAuthStore();
        return {
            Authorization: `Bearer ${auth.token}`
        };
    }

    async getStats(pair: string, timeFilter: TimeFilter): Promise<StatData[]> {
        const symbol = pair.replace('/', '');
        return await useApiFetch<StatData[]>(`/api/bybit/stats?symbol=${symbol}&timeFilter=${timeFilter}`, { headers: this.headers });
    }

    async getOrders(pair: string): Promise<OrderData[]> {
        const symbol = pair.replace('/', '');
        return await useApiFetch<OrderData[]>(`/api/bybit/orders?symbol=${symbol}`, { headers: this.headers });
    }

    async editOrder(symbol: string, orderId: string, newPrice: number, newQty: number, side: OrderSide): Promise<boolean> {
        const bybitSymbol = symbol.replace('/', '');
        try {
            await useApiFetch('/api/bybit/edit-order', {
                method: 'POST',
                headers: this.headers,
                body: { orderId, price: newPrice, qty: newQty, symbol: bybitSymbol, side }
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    async cancelOrder(symbol: string, orderId: string): Promise<boolean> {
        const bybitSymbol = symbol.replace('/', '');
        try {
            await useApiFetch('/api/bybit/cancel-order', {
                method: 'POST',
                headers: this.headers,
                body: { orderId, symbol: bybitSymbol }
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    async getBalance(asset: string): Promise<number> {
        return await useApiFetch<number>(`/api/bybit/balance?coin=${asset}`, { headers: this.headers });
    }

    async getTradeHistory(pair: string, timeFilter: TimeFilter): Promise<TradeData[]> {
        const symbol = pair.replace('/', '');
        return await useApiFetch<TradeData[]>(`/api/bybit/history?symbol=${symbol}&timeFilter=${timeFilter}`, { headers: this.headers });
    }

    async getMarketCandles(pair: string, timeFilter: TimeFilter, interval: string = MARKET_CANDLE_INTERVAL): Promise<MarketCandle[]> {
        const symbol = pair.replace('/', '');
        return await useApiFetch<MarketCandle[]>(
            `/api/bybit/klines?symbol=${symbol}&timeFilter=${timeFilter}&interval=${interval}`,
            { headers: this.headers }
        );
    }

    async cancelAllOrders(pair: string): Promise<boolean> {
        const bybitSymbol = pair.replace('/', '');
        try {
            await useApiFetch('/api/bybit/cancel-all-orders', {
                method: 'POST',
                headers: this.headers,
                body: { symbol: bybitSymbol }
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    async createOrder(symbol: string, side: OrderSide, qty: number, price: number, takeProfit?: number, stopLoss?: number): Promise<boolean> {
        const bybitSymbol = symbol.replace('/', '');
        const body = {
            symbol: bybitSymbol,
            side,
            qty,
            price,
            takeProfit,
            stopLoss
        };

        try {
            await useApiFetch('/api/bybit/create-order', {
                method: 'POST',
                headers: this.headers,
                body
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    async askAI(symbol: string, interval: string = MARKET_CANDLE_INTERVAL): Promise<AIAnalysisResponse> {
        return await useApiFetch('/api/bot/analyze', {
            method: 'POST',
            headers: this.headers,
            body: { symbol: symbol.replace('/', ''), interval }
        });
    }
}
