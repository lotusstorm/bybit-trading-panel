import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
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

        // Active spot orders include regular open orders and conditional orders
        // waiting for their trigger.
        const activeStatuses = ['New', 'PartiallyFilled', 'Untriggered'];
        const activeOrders = response.result.list.filter(o => activeStatuses.includes(o.orderStatus));

        return activeOrders.map(o => ({
            id: o.orderId,
            type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
            price: Number(o.price),
            qty: Number(o.qty),
            status: o.orderStatus,
            takeProfit: o.takeProfit ? Number(o.takeProfit) : undefined,
            stopLoss: o.stopLoss ? Number(o.stopLoss) : undefined,
        }));
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch orders'),
        });
    }
});
