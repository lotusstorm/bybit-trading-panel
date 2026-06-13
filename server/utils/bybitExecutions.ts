import type { RestClientV5 } from 'bybit-api';
import { OrderSide } from '~/utils/constants';
import type { TradeData } from '~/types';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_BYBIT_RANGE = 7 * MS_PER_DAY;

interface BybitExecution {
    execId: string;
    orderId: string;
    side: 'Buy' | 'Sell';
    execPrice: string;
    execQty: string;
    execValue: string;
    execFee: string;
    execTime: string;
}

export async function getAllExecutions(client: RestClientV5, symbol: string, daysBack: number): Promise<BybitExecution[]> {
    const allTrades: BybitExecution[] = [];
    const stopTimestamp = Date.now() - (daysBack * MS_PER_DAY);

    let currentEndTime = Date.now();

    while (currentEndTime > stopTimestamp) {
        const currentStartTime = Math.max(currentEndTime - MAX_BYBIT_RANGE, stopTimestamp);
        let cursor: string | undefined;
        const seenCursors = new Set<string>();

        do {
            const response = await client.getExecutionList({
                category: 'spot',
                symbol,
                startTime: currentStartTime,
                endTime: currentEndTime,
                limit: 100,
                cursor,
            });

            if (response.retCode !== 0) {
                throw createError({ statusCode: 400, statusMessage: response.retMsg });
            }

            const trades = response.result.list as BybitExecution[];

            if (trades?.length > 0) {
                allTrades.push(...trades);
            }

            const nextCursor = response.result.nextPageCursor || undefined;
            cursor = nextCursor && !seenCursors.has(nextCursor) ? nextCursor : undefined;

            if (cursor) {
                seenCursors.add(cursor);
            }

            if (cursor) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        } while (cursor);

        currentEndTime = currentStartTime;

        // Пауза для обхода Rate Limit
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    return allTrades;
}

export function mapExecutionsToTrades(rawTrades: BybitExecution[]): TradeData[] {
    return rawTrades.map(t => ({
        id: t.execId,
        orderId: t.orderId,
        type: t.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
        price: parseFloat(t.execPrice),
        qty: parseFloat(t.execQty),
        amount: parseFloat(t.execValue) + (t.side === 'Buy' ? parseFloat(t.execFee) : -parseFloat(t.execFee)),
        timestamp: parseInt(t.execTime)
    }));
}
