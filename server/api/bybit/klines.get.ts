import { useBybitClient } from '~/server/utils/bybit';
import { getErrorMessage, getErrorStatusCode } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import type { MarketCandle } from '~/types';
import type { KlineIntervalV3 } from 'bybit-api';
import { DEFAULT_ANALYSIS_WINDOW_DAYS, MARKET_CANDLE_INTERVAL, MS_PER_DAY } from '~/utils/analysisConfig';
import { DEFAULT_SYMBOL } from '~/utils/constants';

type RestKline = [string, string, string, string, string, string, string];

const MAX_DAYS = 365;
const MAX_PAGES = 25;
const KLINE_PAGE_LIMIT = 1000;
const ALLOWED_INTERVALS = new Set<KlineIntervalV3>(['1', '3', '5', '15', '30', '60', '120', '240', '360', '720', 'D', 'W', 'M']);

const toDays = (value: unknown) => {
    const days = parseInt(String(value || `${DEFAULT_ANALYSIS_WINDOW_DAYS}d`), 10);
    if (!Number.isFinite(days) || days <= 0) return DEFAULT_ANALYSIS_WINDOW_DAYS;
    return Math.min(MAX_DAYS, days);
};

const toInterval = (value: unknown) => {
    const interval = String(value || MARKET_CANDLE_INTERVAL);
    return ALLOWED_INTERVALS.has(interval as KlineIntervalV3) ? interval as KlineIntervalV3 : MARKET_CANDLE_INTERVAL as KlineIntervalV3;
};

const toCandle = (row: RestKline): MarketCandle => ({
    timestamp: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    turnover: Number(row[6])
});

export default defineEventHandler(async (event) => {
    checkAuth(event);

    const query = getQuery(event);
    const symbol = (query.symbol as string) || DEFAULT_SYMBOL;
    const interval = toInterval(query.interval);
    const days = toDays(query.timeFilter);
    const endTime = Date.now();
    const startTime = endTime - days * MS_PER_DAY;
    const client = useBybitClient();
    const rows: RestKline[] = [];

    try {
        let pageEnd = endTime;

        for (let page = 0; page < MAX_PAGES && pageEnd > startTime; page += 1) {
            const response = await client.getKline({
                category: 'spot',
                symbol,
                interval,
                start: startTime,
                end: pageEnd,
                limit: KLINE_PAGE_LIMIT
            });
            const list = (response.result.list || []) as RestKline[];
            if (list.length === 0) break;

            rows.push(...list);

            const oldest = Math.min(...list.map(item => Number(item[0])).filter(Number.isFinite));
            if (!Number.isFinite(oldest) || oldest <= startTime) break;

            pageEnd = oldest - 1;
        }

        return [...new Map(
            rows
                .map(toCandle)
                .filter(candle => Number.isFinite(candle.timestamp) && candle.timestamp >= startTime && candle.timestamp <= endTime)
                .map(candle => [candle.timestamp, candle])
        ).values()].sort((a, b) => a.timestamp - b.timestamp);
    } catch (error) {
        throw createError({
            statusCode: getErrorStatusCode(error),
            statusMessage: getErrorMessage(error, 'Failed to fetch market candles'),
        });
    }
});
