import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { calculateStats } from '~/utils/statsCalculator';
import { getAllExecutions, mapExecutionsToTrades } from '~/server/utils/bybitExecutions';
import { DEFAULT_SYMBOL, TIME_FILTERS } from '~/utils/constants';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || DEFAULT_SYMBOL;
    const timeFilter = parseInt((query.timeFilter as string) || TIME_FILTERS[0]);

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
