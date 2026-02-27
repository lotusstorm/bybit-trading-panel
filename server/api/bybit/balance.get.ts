import { useBybitClient } from '../../utils/bybit';

export default defineEventHandler(async (event) => {
    const query = getQuery(event);
    const coin = (query.coin as string) || 'USDT';

    const client = useBybitClient();

    try {
        const response = await client.getWalletBalance({
            accountType: 'UNIFIED', // Try UNIFIED first as it's the standard now
            coin: coin,
        });

        if (response.retCode !== 0) {
            // Fallback or specific error handling can go here
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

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
