import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { mapSpotInstrumentRules, type PublicSpotInstrumentRules } from '~/server/utils/instrumentRules';

const isPublicSpotInstrumentRules = (value: PublicSpotInstrumentRules | null): value is PublicSpotInstrumentRules => Boolean(value);

export default defineEventHandler(async (event) => {
    // For symbols, we don't necessarily need auth if we use public endpoints,
    // but we can use our client to be consistent.
    const client = useBybitClient();
    const includeDetails = getQuery(event).details === 'true';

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

        const pairs = response.result.list
            .map(mapSpotInstrumentRules)
            .filter(isPublicSpotInstrumentRules)
            .filter(item => item.quoteCoin === 'USDT')
            .sort((a, b) => a.pair.localeCompare(b.pair));

        if (includeDetails) {
            return pairs;
        }

        return pairs.map(item => item.pair);
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch symbols'),
        });
    }
});
