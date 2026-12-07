import { useBybitClient } from '~/server/utils/bybit';
import { invalidateTradeHistoryCache } from '~/server/utils/bybitExecutions';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { getSpotInstrumentRules, normalizeSpotLimitOrder, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedOrder } from '~/server/utils/orderValidation';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const validatedOrder = readValidatedOrder(body);

    const client = useBybitClient();

    try {
        const rules = await getSpotInstrumentRules(client, validatedOrder.symbol);

        const response = validatedOrder.orderType === 'Market'
            ? await (() => {
                const normalizedMarket = normalizeSpotMarketOrder(validatedOrder, rules);
                return client.submitOrder({
                    category: 'spot',
                    symbol: normalizedMarket.symbol,
                    side: normalizedMarket.side,
                    orderType: 'Market',
                    qty: normalizedMarket.qty,
                    marketUnit: 'baseCoin',
                    orderLinkId: validatedOrder.orderLinkId,
                });
            })()
            : await (() => {
                const normalizedOrder = normalizeSpotLimitOrder(validatedOrder, rules);
                return client.submitOrder({
                    category: 'spot',
                    symbol: normalizedOrder.symbol,
                    side: normalizedOrder.side,
                    orderType: 'Limit',
                    qty: normalizedOrder.qty,
                    price: normalizedOrder.price,
                    takeProfit: normalizedOrder.takeProfit,
                    stopLoss: normalizedOrder.stopLoss,
                    orderLinkId: validatedOrder.orderLinkId,
                });
            })();

        if (response.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: response.retMsg });
        }

        invalidateTradeHistoryCache(validatedOrder.symbol);

        return { success: true, orderId: response.result.orderId };
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to create order'),
        });
    }
});
