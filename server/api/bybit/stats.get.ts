import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { calculateStats } from '~/utils/statsCalculator';
import { getAllExecutions, mapExecutionsToTrades } from '~/server/utils/bybitExecutions';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';
    const timeFilter = parseInt((query.timeFilter as string) || '7d');

    const client = useBybitClient();

    try {
        const rawTrades = await getAllExecutions(client, symbol, timeFilter);
        const trades = mapExecutionsToTrades(rawTrades);
        return calculateStats(trades);
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to calculate stats'),
        });
    }
});
