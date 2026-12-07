export enum OrderSide {
    BUY = 'BUY',
    SELL = 'SELL'
}

export const DEFAULT_PAIR = 'SOL/USDT';
export const DEFAULT_SYMBOL = 'SOLUSDT';
export const DEFAULT_PINNED_PAIRS = ['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'];
export const TIME_FILTERS = ['7d', '30d', '60d'] as const;
export const CUP_DAY_FILTERS = ['7d', '30d', '60d', '90d', '180d'] as const;
export type CupDayFilter = typeof CUP_DAY_FILTERS[number];
export type TimeFilter = string;

export const MS_PER_DAY = 86_400_000;
export const CUP_HISTORY_FILTER = '180d';
export const POST_EXECUTION_REFRESH_DELAY_MS = 800;
