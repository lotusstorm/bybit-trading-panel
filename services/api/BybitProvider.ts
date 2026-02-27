import type { ITradingProvider, TickerData, StatData, OrderData, TradeData } from '../../types';
import type { TimeFilter } from '../../utils/constants';

export class BybitProvider implements ITradingProvider {
    async init(): Promise<void> {
        console.log('[BybitProvider] Initialized (Proxy Mode)');
    }

    destroy(): void {
        console.log('[BybitProvider] Destroyed');
    }

    async getTicker(pair: string): Promise<TickerData> {
        const symbol = pair.replace('/', '');
        return await $fetch<TickerData>(`/api/bybit/ticker?symbol=${symbol}`);
    }

    async getStats(pair: string, timeFilter: TimeFilter): Promise<StatData[]> {
        const symbol = pair.replace('/', '');
        return await $fetch<StatData[]>(`/api/bybit/stats?symbol=${symbol}&timeFilter=${timeFilter}`);
    }

    async getOrders(pair: string): Promise<OrderData[]> {
        const symbol = pair.replace('/', '');
        return await $fetch<OrderData[]>(`/api/bybit/orders?symbol=${symbol}`);
    }

    async editOrder(symbol: string, orderId: string, newPrice: string, newQty: string): Promise<boolean> {
        const bybitSymbol = symbol.replace('/', '');
        try {
            await $fetch('/api/bybit/edit-order', {
                method: 'POST',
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
                body: { orderId, symbol: bybitSymbol }
            });
            return true;
        } catch (e) {
            console.error(e);
            return false;
        }
    }

    async getBalance(asset: string): Promise<string> {
        return await $fetch<string>(`/api/bybit/balance?coin=${asset}`);
    }

    async getTradeHistory(pair: string, timeFilter: TimeFilter): Promise<TradeData[]> {
        // Can be implemented similarly if needed for direct access
        return [];
    }

    async cancelAllOrders(pair: string): Promise<boolean> {
        // Implement similarly with a POST route
        return true;
    }
}
