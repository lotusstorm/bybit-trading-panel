import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';
import { getAllExecutions, mapExecutionsToTrades } from '~/server/utils/bybitExecutions';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';
    const timeFilter = parseInt((query.timeFilter as string) || '7d');

    const client = useBybitClient();

    try {
        const rawTrades = await getAllExecutions(client, symbol, timeFilter);
        return mapExecutionsToTrades(rawTrades);
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to fetch trade history',
        });
    }
});
