import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { DEFAULT_SYMBOL, OrderSide } from '~/utils/constants';

const ACTIVE_ORDER_LIMIT = 50;
const ACTIVE_ORDER_STATUSES = ['New', 'PartiallyFilled', 'Untriggered'] as const;

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || DEFAULT_SYMBOL;
    console.log(`[Nitro] Fetching orders for symbol: ${symbol}`);
    const client = useBybitClient();

    try {
        const response = await client.getActiveOrders({
            category: 'spot',
            symbol: symbol,
            openOnly: 0, // 0 means all statuses, but usually we want open orders
            limit: ACTIVE_ORDER_LIMIT,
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
        const activeOrders = response.result.list.filter(o => ACTIVE_ORDER_STATUSES.includes(o.orderStatus as typeof ACTIVE_ORDER_STATUSES[number]));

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
