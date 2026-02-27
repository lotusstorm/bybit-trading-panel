import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';
import { OrderSide } from '~/utils/constants';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';
    console.log(`[Nitro] Fetching orders for symbol: ${symbol}`);
    const client = useBybitClient();

    try {
        const response = await client.getActiveOrders({
            category: 'spot',
            symbol: symbol,
            openOnly: 0, // 0 means all statuses, but usually we want open orders
            limit: 50,
        });

        if (response.retCode !== 0) {
            console.error(`[Nitro] Bybit error fetching orders: ${response.retCode} - ${response.retMsg}`);
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

        console.log(`[Nitro] Successfully fetched ${response.result.list.length} orders`);

        // Filter for truly "active" orders (New, PartiallyFilled)
        const activeStatuses = ['New', 'PartiallyFilled'];
        const activeOrders = response.result.list.filter(o => activeStatuses.includes(o.orderStatus));

        return activeOrders.map(o => ({
            id: o.orderId,
            type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
            price: o.price,
            qty: o.qty,
            estProfit: '0.00' // Will be calculated on frontend
        }));
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to fetch orders',
        });
    }
});
