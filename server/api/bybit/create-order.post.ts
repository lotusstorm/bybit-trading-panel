import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { symbol, side, qty, price, takeProfit, stopLoss } = body;

    const client = useBybitClient();

    console.log(body, 'body');
    try {
        // const response = await client.submitOrder({
        //     category: 'spot',
        //     symbol: symbol,
        //     side: side,
        //     orderType: 'Limit',
        //     qty: qty.toString(),
        //     price: price.toString(),
        //     takeProfit: takeProfit?.toString(),
        //     stopLoss: stopLoss?.toString()
        // });

        // if (response.retCode !== 0) {
        //     throw createError({ statusCode: 400, statusMessage: response.retMsg });
        // }

        // return { success: true, orderId: response.result.orderId };
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to create order',
        });
    }
});
