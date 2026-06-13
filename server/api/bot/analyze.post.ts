import { RSI, EMA, ATR } from 'technicalindicators';
import type { KlineIntervalV3 } from 'bybit-api';
import { getErrorMessage } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import { requestStructuredAI } from '~/server/utils/aiClient';
import { MARKET_CANDLE_INTERVAL, PERCENT_BASE } from '~/utils/analysisConfig';
import { DEFAULT_SYMBOL } from '~/utils/constants';

interface AnalyzeBody {
    symbol?: string;
    interval?: string;
}

interface ParsedOrderSignal {
    action?: string;
    confidence?: number;
    price?: number;
    takeProfit?: number;
    stopLoss?: number;
    reason?: string;
}

interface ParsedOrderResponse {
    reason?: string;
    orders: ParsedOrderSignal[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
    typeof value === 'object' && value !== null
);

const KLINE_LIMIT = 150;
const ORDERBOOK_DEPTH = 25;
const ORDERBOOK_WALL_LIMIT = 5;
const DEFAULT_RSI = 50;
const RSI_PERIOD = 14;
const ATR_PERIOD = 14;
const FAST_EMA_PERIOD = 20;
const SLOW_EMA_PERIOD = 50;
const SWING_LOOKBACK = 12;
const SWING_LEVEL_LIMIT = 3;
const ATR_STOP_MULTIPLIER = 2;
const MAX_AI_ORDERS = 5;
const MAX_CONFIDENCE = PERCENT_BASE;

// Хелпер для поиска фракталов (уровней)
function findSwingLevels(highs: number[], lows: number[], window = 10) {
    const resistance: number[] = [];
    const support: number[] = [];
    for (let i = window; i < highs.length - window; i++) {
        const high = highs[i];
        const low = lows[i];

        if (typeof high === 'number' && high === Math.max(...highs.slice(i - window, i + window + 1))) {
            resistance.push(high);
        }
        if (typeof low === 'number' && low === Math.min(...lows.slice(i - window, i + window + 1))) {
            support.push(low);
        }
    }
    return {
        resistance: [...new Set(resistance)].slice(-SWING_LEVEL_LIMIT),
        support: [...new Set(support)].slice(-SWING_LEVEL_LIMIT)
    };
}

export default defineEventHandler(async (event) => {
    checkAuth(event);

    try {
        const body = await readBody<AnalyzeBody>(event);
        const symbol = body.symbol || DEFAULT_SYMBOL;
        const interval = (body.interval || MARKET_CANDLE_INTERVAL) as KlineIntervalV3;

        const client = useBybitClient();

        const [klineResponse, orderbookResponse] = await Promise.all([
            client.getKline({ category: 'spot', symbol, interval, limit: KLINE_LIMIT }),
            client.getOrderbook({ category: 'spot', symbol, limit: ORDERBOOK_DEPTH })
        ]);

        const list = [...klineResponse.result.list].reverse();
        const closes = list.map(c => parseFloat(c[4]));
        const highs = list.map(c => parseFloat(c[2]));
        const lows = list.map(c => parseFloat(c[3]));
        const currentPrice = closes[closes.length - 1] || 0;

        // --- Расчет индикаторов (теперь точно пойдут в промпт) ---
        const currentRSI = RSI.calculate({ values: closes, period: RSI_PERIOD }).pop() || DEFAULT_RSI;
        const currentEma20 = EMA.calculate({ values: closes, period: FAST_EMA_PERIOD }).pop() || currentPrice;
        const currentEma50 = EMA.calculate({ values: closes, period: SLOW_EMA_PERIOD }).pop() || currentPrice;
        
        const atrResult = ATR.calculate({ high: highs, low: lows, close: closes, period: ATR_PERIOD });
        const currentATR = atrResult.pop() || 0;

        const { resistance, support } = findSwingLevels(highs, lows, SWING_LOOKBACK);

        const topBids = orderbookResponse.result.b.slice(0, ORDERBOOK_WALL_LIMIT).map(b => ({ price: b[0], size: b[1] }));
        const topAsks = orderbookResponse.result.a.slice(0, ORDERBOOK_WALL_LIMIT).map(a => ({ price: a[0], size: a[1] }));

        // --- Промпт с полным набором данных ---
        const prompt = `
You are an expert crypto trading advisor. Analyze the current market situation and suggest up to ${MAX_AI_ORDERS} potential trades (orders).
Price: ${currentPrice} | Symbol: ${symbol} | TF: ${interval}m

--- Technical Indicators ---
RSI(${RSI_PERIOD}): ${currentRSI.toFixed(2)} (Overbought > 70, Oversold < 30)
EMA(${FAST_EMA_PERIOD}): ${currentEma20.toFixed(4)}
EMA(${SLOW_EMA_PERIOD}): ${currentEma50.toFixed(4)}
Trend: ${currentPrice > currentEma50 ? 'BULLISH' : 'BEARISH'} (Price vs EMA50)

--- Volatility & Risk ---
Current ATR: ${currentATR.toFixed(4)}
Recommended Stop Loss Distance: ${(currentATR * ATR_STOP_MULTIPLIER).toFixed(4)} (${ATR_STOP_MULTIPLIER}x ATR)

--- Levels & Orderbook Walls ---
Historical Resistance: ${resistance.join(', ')}
Historical Support: ${support.join(', ')}
Active Sell Walls (Asks): ${topAsks.map(a => `${a.price} (vol:${a.size})`).join('; ')}
Active Buy Walls (Bids): ${topBids.map(b => `${b.price} (vol:${b.size})`).join('; ')}

--- Strategy ---
1. Use EMA ${FAST_EMA_PERIOD}/${SLOW_EMA_PERIOD} and RSI to confirm momentum.
2. Enter near historical levels or orderbook walls.
3. Keep Risk/Reward > 1:2.
4. If RSI is neutral (40-60) and price is between levels, return HOLD.

Please respond ONLY with a valid JSON object in the following format, with no formatting or other text:
{
  "reason": "short summary explanation of your decisions",
  "orders": [
    {
      "action": "BUY" | "SELL" | "HOLD",
      "confidence": number from 0 to ${MAX_CONFIDENCE},
      "price": number (limit price),
      "takeProfit": number,
      "stopLoss": number
    }
  ]
}
`;

        const aiResponse = await requestStructuredAI({
            messages: [
                { role: 'system', content: 'You are a structured data generator. Return strictly valid JSON.' },
                { role: 'user', content: prompt }
            ],
        });
        const contentMessage = aiResponse.content;
        
        let parsedData: ParsedOrderResponse;
        try {
            // Strip any backticks or markdown JSON wrapper around the model's output just in case
            const cleanContent = contentMessage.replace(/```json/gi, '').replace(/```/g, '').trim();
            const rawParsed = JSON.parse(cleanContent) as unknown;
            
            // Validate the expected structure
            if (!isRecord(rawParsed) && !Array.isArray(rawParsed)) {
                throw new Error('AI returned non-object JSON');
            }
            
            if (isRecord(rawParsed) && Array.isArray(rawParsed.orders)) {
                parsedData = {
                    reason: typeof rawParsed.reason === 'string' ? rawParsed.reason : undefined,
                    orders: rawParsed.orders as ParsedOrderSignal[],
                };
            } else {
                // Try to recover if it just returned the array directly
                if (Array.isArray(rawParsed)) {
                     parsedData = { reason: 'AI omitted reason', orders: rawParsed as ParsedOrderSignal[] };
                } else if (isRecord(rawParsed) && rawParsed.action) {
                     // Try to recover if it returned a single order directly
                     parsedData = {
                        reason: typeof rawParsed.reason === 'string' ? rawParsed.reason : 'AI omitted reason',
                        orders: [rawParsed as ParsedOrderSignal],
                     };
                } else {
                     throw new Error('AI returned JSON without an orders array');
                }
            }
        } catch {
            console.error(`Failed to parse JSON from ${aiResponse.provider}:`, contentMessage);
            throw createError({ statusCode: 500, statusMessage: 'Invalid JSON from AI model' });
        }

        return {
            success: true,
            reason: parsedData.reason,
            signals: parsedData.orders,
            provider: aiResponse.provider,
            model: aiResponse.model,
        };

    } catch (e) {
        console.error('Bot Analysis Error:', e);
        throw createError({
            statusCode: 500,
            statusMessage: getErrorMessage(e, 'Internal Server Error')
        });
    }
});
