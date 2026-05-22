import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';

interface WalletCoinBalance {
    coin: string;
    walletBalance?: string;
}

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const coin = (query.coin as string) || 'USDT';
    console.log(`[Nitro] Fetching balance for coin: ${coin}`);
    const client = useBybitClient();

    try {
        let response = await client.getWalletBalance({
            accountType: 'UNIFIED',
            coin: coin,
        });

        // If UNIFIED fails with 10001, it might be a Classic account that needs 'SPOT'
        if (response.retCode === 10001 || response.retCode === 10016) {
            console.log(`[Nitro] UNIFIED balance fetch failed (${response.retCode}), trying SPOT...`);
            response = await client.getWalletBalance({
                accountType: 'SPOT',
                coin: coin,
            });
        }

        if (response.retCode !== 0) {
            console.error(`[Nitro] Bybit error fetching balance: ${response.retCode} - ${response.retMsg}`);
            throw createError({
                statusCode: 400,
                statusMessage: response.retMsg,
            });
        }

        console.log(`[Nitro] Successfully fetched balance for ${coin}`);

        const account = response.result.list[0];
        const coins = account?.coin as WalletCoinBalance[] | undefined;
        const asset = coins?.find(c => c.coin === coin);

        return Number(asset?.walletBalance || 0);
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch balance'),
        });
    }
});
