import { useBybitClient } from '~/server/utils/bybit';

export default defineEventHandler(async (event) => {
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
        const pairs = response.result.list
            .filter((item: any) => item.quoteCoin === 'USDT' && item.status === 'Trading')
            .map((item: any) => {
                const base = item.baseCoin;
                const quote = item.quoteCoin;
                return `${base}/${quote}`;
            })
            .sort();

        return pairs;
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to fetch symbols',
        });
    }
});
