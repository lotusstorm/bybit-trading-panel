import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';

interface BybitInstrument {
    baseCoin?: string;
    quoteCoin?: string;
    status?: string;
}

export default defineEventHandler(async () => {
    // For symbols, we don't necessarily need auth if we use public endpoints,
    // but we can use our client to be consistent.
    const client = useBybitClient();

    try {
        const response = await client.getInstrumentsInfo({
            category: 'spot',
        });

        if (response.retCode !== 0) {
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

        // Filter for USDT pairs and format them as 'BASE/QUOTE'
        const pairs = (response.result.list as BybitInstrument[])
            .filter(item => item.quoteCoin === 'USDT' && item.status === 'Trading' && item.baseCoin)
            .map((item) => {
                const base = item.baseCoin;
                const quote = item.quoteCoin;
                return `${base}/${quote}`;
            })
            .sort();

        return pairs;
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch symbols'),
        });
    }
});
