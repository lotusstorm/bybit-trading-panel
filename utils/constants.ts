export enum OrderSide {
    BUY = 'BUY',
    SELL = 'SELL'
}

export const DEFAULT_PAIR = 'SOL/USDT';
export const DEFAULT_SYMBOL = 'SOLUSDT';
export const DEFAULT_PINNED_PAIRS = ['SOL/USDT', 'BTC/USDT', 'TON/USDT', 'ETH/USDT'];
export const TIME_FILTERS = ['7d', '30d', '60d'] as const;
export type TimeFilter = string;

export enum Trend {
    BULLISH = 'BULLISH',
    BEARISH = 'BEARISH'
}
