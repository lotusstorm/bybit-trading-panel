import { useBybitClient } from "~/server/utils/bybit";
import { checkAuth } from '~/server/utils/jwt';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';
    console.log(`[Nitro] Fetching ticker for symbol: ${symbol}`);
    const client = useBybitClient();

    try {
        const response = await client.getTickers({
            category: 'spot',
            symbol: symbol,
        });

        if (response.retCode !== 0) {
            console.error(`[Nitro] Bybit error fetching ticker: ${response.retCode} - ${response.retMsg}`);
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

        console.log(`[Nitro] Successfully fetched ticker for ${symbol}`);

        const data = response.result.list[0];
        if (!data) {
            throw createError({ statusCode: 404, statusMessage: 'Symbol not found' });
        }

        return {
            price: data.lastPrice,
            priceUsd: data.lastPrice, // Simple mapping for now
            change24h: (parseFloat(data.price24hPcnt) * 100).toFixed(2) + '%',
            high24h: data.highPrice24h,
            low24h: data.lowPrice24h,
        };
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to fetch ticker',
        });
    }
});
