import { RestClientV5 } from 'bybit-api';

export const useBybitClient = () => {
    const config = useRuntimeConfig();

    if (!config.bybitApiKey || !config.bybitApiSecret) {
        throw createError({
            statusCode: 500,
            statusMessage: 'Bybit API keys are not configured in .env',
        });
    }

    const clientConfig: any = {
        key: config.bybitApiKey,
        secret: config.bybitApiSecret,
        testnet: config.bybitTestnet,
        demoTrading: false,
    };

    return new RestClientV5(clientConfig);
};
