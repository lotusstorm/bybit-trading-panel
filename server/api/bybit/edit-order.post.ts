import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { getSpotInstrumentRules, normalizeSpotLimitOrder, normalizeSpotPrice } from '~/server/utils/instrumentRules';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedOrderEdit } from '~/server/utils/orderValidation';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { orderId, symbol, side, price, qty } = readValidatedOrderEdit(body);

    const client = useBybitClient();

    try {
        const rules = await getSpotInstrumentRules(client, symbol);
        const amendPayload = qty !== undefined
            ? (() => {
                const normalizedOrder = normalizeSpotLimitOrder({ symbol, side, qty, price }, rules);
                return {
                    category: 'spot' as const,
                    symbol: normalizedOrder.symbol,
                    orderId,
                    price: normalizedOrder.price,
                    qty: normalizedOrder.qty,
                };
            })()
            : {
                category: 'spot' as const,
                symbol,
                orderId,
                price: normalizeSpotPrice(price, side, rules),
            };

        const response = await client.amendOrder(amendPayload);

        if (response.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: response.retMsg });
        }

        return { success: true };
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to edit order'),
        });
    }
});
