import { useBybitClient } from '../../utils/bybit';
import { checkAuth } from '~/server/utils/jwt';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const coin = (query.coin as string) || 'USDT';
    console.log(`[Nitro] Fetching balance for coin: ${coin}`);
    const client = useBybitClient();

    try {
        const response = await client.getWalletBalance({
            accountType: 'UNIFIED', // Try UNIFIED first as it's the standard now
            coin: coin,
        });

        if (response.retCode !== 0) {
            console.error(`[Nitro] Bybit error fetching balance: ${response.retCode} - ${response.retMsg}`);
            // Fallback or specific error handling can go here
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

        console.log(`[Nitro] Successfully fetched balance for ${coin}`);

        const account = response.result.list[0];
        const asset = account?.coin.find((c: any) => c.coin === coin);

        return asset?.walletBalance || '0.00';
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to fetch balance',
        });
    }
});
