import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedOrderEdit } from '~/server/utils/orderValidation';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { orderId, symbol, price, qty } = readValidatedOrderEdit(body);

    const client = useBybitClient();

    try {
        const response = await client.amendOrder({
            category: 'spot',
            symbol,
            orderId,
            price: price.toString(),
            qty: qty.toString(),
        });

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
