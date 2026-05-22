import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { getSpotInstrumentRules, normalizeSpotLimitOrder } from '~/server/utils/instrumentRules';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedOrder } from '~/server/utils/orderValidation';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { symbol, side, qty, price, takeProfit, stopLoss } = readValidatedOrder(body);

    const client = useBybitClient();

    try {
        const rules = await getSpotInstrumentRules(client, symbol);
        const normalizedOrder = normalizeSpotLimitOrder({ symbol, side, qty, price, takeProfit, stopLoss }, rules);

        const response = await client.submitOrder({
            category: 'spot',
            symbol: normalizedOrder.symbol,
            side: normalizedOrder.side,
            orderType: 'Limit',
            qty: normalizedOrder.qty,
            price: normalizedOrder.price,
            takeProfit: normalizedOrder.takeProfit,
            stopLoss: normalizedOrder.stopLoss,
        });

        if (response.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: response.retMsg });
        }

        return { success: true, orderId: response.result.orderId };
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to create order'),
        });
    }
});
