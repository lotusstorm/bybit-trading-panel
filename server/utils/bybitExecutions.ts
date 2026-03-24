import type { RestClientV5 } from 'bybit-api';
import { OrderSide } from '~/utils/constants';
import type { TradeData } from '~/types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_BYBIT_RANGE = 7 * MS_PER_DAY;

export async function getAllExecutions(client: RestClientV5, symbol: string, daysBack: number) {
    const allTrades = [];
    const stopTimestamp = Date.now() - (daysBack * MS_PER_DAY);

    let currentEndTime = Date.now();

    while (currentEndTime > stopTimestamp) {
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

        currentEndTime = currentStartTime;

        // Пауза для обхода Rate Limit
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    return allTrades;
}

export function mapExecutionsToTrades(rawTrades: any[]): TradeData[] {
    return rawTrades.map(t => ({
        id: t.execId,
        type: t.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
        price: parseFloat(t.execPrice),
        qty: parseFloat(t.execQty),
        amount: parseFloat(t.execValue) + (t.side === 'Buy' ? parseFloat(t.execFee) : -parseFloat(t.execFee)),
        timestamp: parseInt(t.execTime)
    }));
}
