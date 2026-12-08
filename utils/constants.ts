export enum OrderSide {
    BUY = 'BUY',
    SELL = 'SELL'
}

export const DEFAULT_PAIR = 'SOL/USDT';
export const DEFAULT_SYMBOL = 'SOLUSDT';
export const DEFAULT_PINNED_PAIRS = ['SOL/USDT', 'BTC/USDT', 'GRAM/USDT', 'ETH/USDT'];

// Renamed spot tickers on Bybit (legacy coin -> current canonical Bybit coin)
export const LEGACY_COIN_ALIASES: Record<string, string> = {
    TON: 'GRAM',
};

const LEGACY_SYMBOL_QUOTES = ['USDT', 'USDC', 'EUR', 'BTC', 'ETH'] as const;

export const normalizeLegacyCoin = (coin: string): string => {
    const normalized = coin.trim().toUpperCase();
    return LEGACY_COIN_ALIASES[normalized] ?? normalized;
};

export const normalizeLegacyPair = (pair: string): string => {
    const normalized = pair.trim().toUpperCase();
    const slashIdx = normalized.indexOf('/');
    if (slashIdx === -1) return normalized;
    const base = normalizeLegacyCoin(normalized.slice(0, slashIdx));
    const quote = normalized.slice(slashIdx + 1).trim();
    return `${base}/${quote}`;
};

export const normalizeLegacySymbol = (symbol: string): string => {
    const normalized = symbol.replace('/', '').trim().toUpperCase();
    for (const [legacyCoin, canonicalCoin] of Object.entries(LEGACY_COIN_ALIASES)) {
        for (const quote of LEGACY_SYMBOL_QUOTES) {
            if (normalized === `${legacyCoin}${quote}`) {
                return `${canonicalCoin}${quote}`;
            }
        }
    }
    return normalized;
};
export const TIME_FILTERS = ['7d', '30d', '60d'] as const;
export const CUP_DAY_FILTERS = ['7d', '30d', '60d', '90d', '180d'] as const;
export type CupDayFilter = typeof CUP_DAY_FILTERS[number];
export type TimeFilter = string;

export const MS_PER_DAY = 86_400_000;
export const CUP_HISTORY_FILTER = '180d';
export const POST_EXECUTION_REFRESH_DELAY_MS = 800;
