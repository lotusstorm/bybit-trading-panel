import { useBybitClient } from '~/server/utils/bybit';
import { checkAuth } from '~/server/utils/jwt';
import { calculateStats } from '~/utils/statsCalculator';

export default defineEventHandler(async (event) => {
    checkAuth(event);
    const query = getQuery(event);
    const symbol = (query.symbol as string) || 'SOLUSDT';

    const client = useBybitClient();

    try {
        // 1. Fetch current price for Unrealized PnL calculation
        const tickerRes = await client.getTickers({ category: 'spot', symbol });
        const currentPrice = parseFloat(tickerRes.result.list[0]?.lastPrice || '0');

        // 2. Fetch execution history (Trade history)
        // Bybit V5: getExecutionList
        const historyRes = await client.getExecutionList({
            category: 'spot',
            symbol: symbol,
            limit: 100,
        });

        if (historyRes.retCode !== 0) {
            throw createError({ statusCode: 400, statusMessage: historyRes.retMsg });
        }

        // 3. Map Bybit execution to our TradeData format
        const trades = historyRes.result.list.map(exec => ({
            id: exec.execId,
            type: exec.side === 'Buy' ? 'BUY' : 'SELL',
            price: exec.execPrice,
            qty: exec.execQty,
            timestamp: parseInt(exec.execTime),
        }));

        // 4. Calculate stats using our utility
        // @ts-ignore - TradeData type compatibility
        return calculateStats(trades, currentPrice);

    } catch (error: any) {
        throw createError({
            statusCode: error.statusCode || 500,
            statusMessage: error.message || 'Failed to calculate stats',
        });
    }
});
