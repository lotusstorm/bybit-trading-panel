import { useBybitClient } from "~/server/utils/bybit";
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { readValidatedOrderCancel } from '~/server/utils/orderValidation';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const body = await readBody(event);
    const { orderId, symbol } = readValidatedOrderCancel(body);

    const client = useBybitClient();

    try {
        const response = await client.cancelOrder({
            category: 'spot',
            symbol,
            orderId,
        });

        if (response.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: response.retMsg });
        }

        return { success: true };
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to cancel order'),
        });
    }
});
