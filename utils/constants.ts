export enum OrderSide {
    BUY = 'BUY',
    SELL = 'SELL'
}

export const TIME_FILTERS = ['7d', '30d', '60d'] as const;
export type TimeFilter = string;

export enum Trend {
    BULLISH = 'BULLISH',
    BEARISH = 'BEARISH'
}
