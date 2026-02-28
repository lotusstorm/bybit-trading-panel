import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';
import { calculateStats } from '~/utils/statsCalculator';
import { RestClientV5 } from 'bybit-api';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_BYBIT_RANGE = 7 * MS_PER_DAY;

async function getAllExecutions(client: RestClientV5, symbol: string, daysBack: number) {
    const allTrades = [];
    const stopTimestamp = Date.now() - (daysBack * MS_PER_DAY);

    let currentEndTime = Date.now();

    // Цикл работает, пока мы не "уйдем" в прошлое дальше, чем нужно
    while (currentEndTime > stopTimestamp) {
        // Явно задаем начало окна (не более 7 дней от текущего конца)
        const currentStartTime = Math.max(currentEndTime - MAX_BYBIT_RANGE, stopTimestamp);

        const response = await client.getExecutionList({
            category: 'spot',
            symbol,
            startTime: currentStartTime,
            endTime: currentEndTime,
            limit: 100,
        });

        const trades = response.result.list;

        if (trades?.length > 0) {
            allTrades.push(...trades);
        }

        // Если данных в этом промежутке нет, можно либо продолжить, 
        // либо выйти, если ты уверен, что дальше сделок тоже нет.
        // Передвигаем конец окна на начало текущего для следующей итерации
        currentEndTime = currentStartTime;

        // Пауза для обхода Rate Limit
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    return allTrades;
}

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';
    const timeFilter = parseInt((query.timeFilter as string) || '7d');

    const client = useBybitClient();

    try {
        const trades = await getAllExecutions(client, symbol, timeFilter);

        console.log(trades);
        return calculateStats(trades);
    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to calculate stats',
        });
    }
});
