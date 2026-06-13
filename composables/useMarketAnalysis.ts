import { ref, watch } from 'vue'
import { useMarketStore } from '~/stores/market'
import { useBybitWS } from '~/composables/useBybitWS'
import { RSI, EMA, ATR } from 'technicalindicators'

type RestKline = [string, string, string, string, string, string, string]

const DEFAULT_RSI = 50
const RSI_PERIOD = 14
const ATR_PERIOD = 14
const FAST_EMA_PERIOD = 20
const SLOW_EMA_PERIOD = 50
const SWING_LOOKBACK = 12
const SWING_LEVEL_LIMIT = 3
const INITIAL_KLINE_LIMIT = 150
const MAX_KLINE_HISTORY = 200

interface BybitKlineResponse {
    result?: {
        list?: RestKline[]
    }
}

export const useMarketAnalysis = () => {
    const market = useMarketStore()
    const { klineUpdate } = useBybitWS()

    const rsi = ref(DEFAULT_RSI)
    const ema20 = ref(0)
    const ema50 = ref(0)
    const atr = ref(0)
    const currentPrice = ref(0)
    const levels = ref({ resistance: [] as number[], support: [] as number[] })
    
    // Store our kline history: [timestamp, open, high, low, close, volume, turnover]
    const klines = ref<RestKline[]>([])

    // Helper to find swing levels
    function findSwingLevels(highs: number[], lows: number[], window = 10) {
        const resistance: number[] = [];
        const support: number[] = [];
        for (let i = window; i < highs.length - window; i++) {
            const h = highs[i] as number;
            const l = lows[i] as number;
            const highSlice = highs.slice(i - window, i + window + 1) as number[];
            const lowSlice = lows.slice(i - window, i + window + 1) as number[];
            if (h !== undefined && h === Math.max(...highSlice)) {
                resistance.push(h);
            }
            if (l !== undefined && l === Math.min(...lowSlice)) {
                support.push(l);
            }
        }
        return {
            resistance: [...new Set(resistance)].slice(-SWING_LEVEL_LIMIT),
            support: [...new Set(support)].slice(-SWING_LEVEL_LIMIT)
        };
    }

    const calculateIndicators = () => {
        if (klines.value.length < SLOW_EMA_PERIOD) return;
        
        const closes = klines.value.map(c => parseFloat(c[4]));
        const highs = klines.value.map(c => parseFloat(c[2]));
        const lows = klines.value.map(c => parseFloat(c[3]));
        
        currentPrice.value = closes[closes.length - 1] || 0;

        rsi.value = RSI.calculate({ values: closes, period: RSI_PERIOD }).pop() || DEFAULT_RSI;
        ema20.value = EMA.calculate({ values: closes, period: FAST_EMA_PERIOD }).pop() || currentPrice.value;
        ema50.value = EMA.calculate({ values: closes, period: SLOW_EMA_PERIOD }).pop() || currentPrice.value;
        
        const atrResult = ATR.calculate({ high: highs, low: lows, close: closes, period: ATR_PERIOD });
        atr.value = atrResult.pop() || 0;

        levels.value = findSwingLevels(highs, lows, SWING_LOOKBACK);
    }

    const fetchInitialKlines = async (pair: string) => {
        if (!pair) return;
        const symbol = pair.replace('/', '');
        try {
            const data = await $fetch<BybitKlineResponse>('https://api.bybit.com/v5/market/kline', {
                query: { category: 'spot', symbol, interval: market.klineInterval, limit: INITIAL_KLINE_LIMIT }
            });
            if (data?.result?.list) {
                // Bybit returns newest first, so we reverse to get oldest first
                klines.value = [...data.result.list].reverse();
                calculateIndicators();
            }
        } catch (e) {
            console.error('[MarketAnalysis] Failed to fetch initial klines', e);
        }
    }

    // React to new WS kline updates
    watch(klineUpdate, (newData) => {
        if (!newData || !newData.length) return;
        
        // newData is an array of kline objects: { start, end, interval, open, close, high, low, volume, turnover, confirm, timestamp }
        for (const update of newData) {
            const updateTime = Number(update.start);
            
            // Format to match REST API format: [startTime, openPrice, highPrice, lowPrice, closePrice, volume, turnover]
            const formatted: RestKline = [
                update.start.toString(),
                update.open,
                update.high,
                update.low,
                update.close,
                update.volume,
                update.turnover
            ];

            const lastIndex = klines.value.length - 1;
            if (lastIndex >= 0) {
                const lastKline = klines.value[lastIndex];
                if (!lastKline) continue;

                const lastTime = Number(lastKline[0]);
                if (updateTime === lastTime) {
                    // Update current candle
                    klines.value[lastIndex] = formatted;
                } else if (updateTime > lastTime) {
                    // New candle started
                    klines.value.push(formatted);
                    // Keep memory bounded
                    if (klines.value.length > MAX_KLINE_HISTORY) {
                        klines.value.shift();
                    }
                }
            }
        }
        
        calculateIndicators();
    })

    // React to active pair or interval changes
    watch([() => market.activePair, () => market.klineInterval], ([newPair]) => {
        if (newPair) {
            klines.value = [];
            fetchInitialKlines(newPair);
        }
    }, { immediate: true })

    return {
        rsi,
        ema20,
        ema50,
        atr,
        levels,
        currentPrice
    }
}
