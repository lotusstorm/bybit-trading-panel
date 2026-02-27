import type { ITradingProvider, TickerData, StatData, OrderData, TradeData } from '../../types';
import type { TimeFilter } from '../../utils/constants';
import { useAuthStore } from '../../stores/auth';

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

    async getTicker(pair: string): Promise<TickerData> {
        const symbol = pair.replace('/', '');
        return await $fetch<TickerData>(`/api/bybit/ticker?symbol=${symbol}`, { headers: this.headers });
    }

    async getStats(pair: string, timeFilter: TimeFilter): Promise<StatData[]> {
        const symbol = pair.replace('/', '');
        return await $fetch<StatData[]>(`/api/bybit/stats?symbol=${symbol}&timeFilter=${timeFilter}`, { headers: this.headers });
    }

    async getOrders(pair: string): Promise<OrderData[]> {
        const symbol = pair.replace('/', '');
        return await $fetch<OrderData[]>(`/api/bybit/orders?symbol=${symbol}`, { headers: this.headers });
    }

    async editOrder(symbol: string, orderId: string, newPrice: string, newQty: string): Promise<boolean> {
        const bybitSymbol = symbol.replace('/', '');
        try {
            await $fetch('/api/bybit/edit-order', {
                method: 'POST',
                headers: this.headers,
                body: { orderId, price: newPrice, qty: newQty, symbol: bybitSymbol }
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
            await $fetch('/api/bybit/cancel-order', {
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

    async getBalance(asset: string): Promise<string> {
        return await $fetch<string>(`/api/bybit/balance?coin=${asset}`, { headers: this.headers });
    }

    async getTradeHistory(pair: string, timeFilter: TimeFilter): Promise<TradeData[]> {
        return [];
    }

    async cancelAllOrders(pair: string): Promise<boolean> {
        return true;
    }
}
