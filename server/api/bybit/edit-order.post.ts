import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { orderId, symbol, price, qty } = body;

    const client = useBybitClient();

    try {
        const response = await client.amendOrder({
            category: 'spot',
            symbol: symbol,
            orderId: orderId,
            price: price.toString(),
            qty: qty.toString(),
        });

        if (response.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: response.retMsg });
        }

        return { success: true };
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to edit order',
        });
    }
});
