import crypto from 'node:crypto';
import { checkAuth } from '~/server/utils/jwt';

export default defineEventHandler(async (event) => {
    checkAuth(event);

    const config = useRuntimeConfig();
    const apiKey = config.bybitApiKey;
    const apiSecret = config.bybitApiSecret;

    if (!apiKey || !apiSecret) {
        throw createError({
            statusCode: 500,
            statusMessage: 'Bybit API keys not configured',
        });
    }

    const expires = Date.now() + 30_000; // 30s window handles minor local clock skew
    const signature = crypto
        .createHmac('sha256', apiSecret)
        .update(`GET/realtime${expires}`)
        .digest('hex');

    return {
        apiKey,
        expires,
        signature,
    };
});
