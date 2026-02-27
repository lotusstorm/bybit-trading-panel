export enum OrderSide {
    BUY = 'BUY',
    SELL = 'SELL'
}

export const TIME_FILTERS = ['7d', '30d', '60d', '180d'] as const;
export type TimeFilter = typeof TIME_FILTERS[number];
