import { RSI, EMA, ATR } from 'technicalindicators';
import { checkAuth } from '~/server/utils/jwt';

// Хелпер для поиска фракталов (уровней)
function findSwingLevels(highs: number[], lows: number[], window = 10) {
    const resistance: number[] = [];
    const support: number[] = [];
    for (let i = window; i < highs.length - window; i++) {
        if (highs[i] !== undefined && highs[i] === Math.max(...highs.slice(i - window, i + window + 1))) {
            // @ts-ignore
            resistance.push(highs[i]);
        }
        if (lows[i] !== undefined && lows[i] === Math.min(...lows.slice(i - window, i + window + 1))) {
            // @ts-ignore
            support.push(lows[i]);
        }
    }
    return {
        resistance: [...new Set(resistance)].slice(-3),
        support: [...new Set(support)].slice(-3)
    };
}

export default defineEventHandler(async (event) => {
    checkAuth(event);

    try {
        const body = await readBody(event);
        const symbol = body.symbol || 'SOLUSDT';
        const interval = body.interval || '15';

        const client = useBybitClient();

        const [klineResponse, orderbookResponse] = await Promise.all([
            client.getKline({ category: 'spot', symbol, interval, limit: 150 }),
            client.getOrderbook({ category: 'spot', symbol, limit: 25 })
        ]);

        const list = [...klineResponse.result.list].reverse();
        const closes = list.map(c => parseFloat(c[4]));
        const highs = list.map(c => parseFloat(c[2]));
        const lows = list.map(c => parseFloat(c[3]));
        const currentPrice = closes[closes.length - 1] || 0;

        // --- Расчет индикаторов (теперь точно пойдут в промпт) ---
        const currentRSI = RSI.calculate({ values: closes, period: 14 }).pop() || 50;
        const currentEma20 = EMA.calculate({ values: closes, period: 20 }).pop() || currentPrice;
        const currentEma50 = EMA.calculate({ values: closes, period: 50 }).pop() || currentPrice;
        
        const atrResult = ATR.calculate({ high: highs, low: lows, close: closes, period: 14 });
        const currentATR = atrResult.pop() || 0;

        const { resistance, support } = findSwingLevels(highs, lows, 12);

        const topBids = orderbookResponse.result.b.slice(0, 5).map(b => ({ price: b[0], size: b[1] }));
        const topAsks = orderbookResponse.result.a.slice(0, 5).map(a => ({ price: a[0], size: a[1] }));

        // --- Промпт с полным набором данных ---
        const prompt = `
You are an expert crypto trading advisor. Analyze the current market situation and suggest up to 5 potential trades (orders).
Price: ${currentPrice} | Symbol: ${symbol} | TF: ${interval}m

--- Technical Indicators ---
RSI(14): ${currentRSI.toFixed(2)} (Overbought > 70, Oversold < 30)
EMA(20): ${currentEma20.toFixed(4)}
EMA(50): ${currentEma50.toFixed(4)}
Trend: ${currentPrice > currentEma50 ? 'BULLISH' : 'BEARISH'} (Price vs EMA50)

--- Volatility & Risk ---
Current ATR: ${currentATR.toFixed(4)}
Recommended Stop Loss Distance: ${(currentATR * 2).toFixed(4)} (2x ATR)

--- Levels & Orderbook Walls ---
Historical Resistance: ${resistance.join(', ')}
Historical Support: ${support.join(', ')}
Active Sell Walls (Asks): ${topAsks.map(a => `${a.price} (vol:${a.size})`).join('; ')}
Active Buy Walls (Bids): ${topBids.map(b => `${b.price} (vol:${b.size})`).join('; ')}

--- Strategy ---
1. Use EMA 20/50 and RSI to confirm momentum.
2. Enter near historical levels or orderbook walls.
3. Keep Risk/Reward > 1:2.
4. If RSI is neutral (40-60) and price is between levels, return HOLD.

Please respond ONLY with a valid JSON object in the following format, with no formatting or other text:
{
  "reason": "short summary explanation of your decisions",
  "orders": [
    {
      "action": "BUY" | "SELL" | "HOLD",
      "confidence": number from 0 to 100,
      "price": number (limit price),
      "takeProfit": number,
      "stopLoss": number
    }
  ]
}
`;

        console.log(prompt, 'prompt');

        const ollamaResponse = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'qwen3.5:9b',
                messages: [
                    { role: 'system', content: 'You are a structured data generator. Return strictly valid JSON.' },
                    { role: 'user', content: prompt }
                ],
                stream: false,
                format: 'json'
            })
        });

        if (!ollamaResponse.ok) {
            console.error('Ollama HTTP error:', ollamaResponse.status, await ollamaResponse.text());
            throw createError({ statusCode: 502, statusMessage: 'Ollama API error' });
        }

        const ollamaData = await ollamaResponse.json();
        const contentMessage = ollamaData.message?.content || '{}';

        console.log(contentMessage, 'contentMessage');
        
        let parsedData;
        try {
            // Strip any backticks or markdown JSON wrapper around the model's output just in case
            const cleanContent = contentMessage.replace(/\`\`\`json/gi, '').replace(/\`\`\`/g, '').trim();
            parsedData = JSON.parse(cleanContent);
            
            // Validate the expected structure
            if (!parsedData || typeof parsedData !== 'object') {
                throw new Error('AI returned non-object JSON');
            }
            
            if (!Array.isArray(parsedData.orders)) {
                // Try to recover if it just returned the array directly
                if (Array.isArray(parsedData)) {
                     parsedData = { reason: 'AI omitted reason', orders: parsedData };
                } else if (parsedData.action) {
                     // Try to recover if it returned a single order directly
                     parsedData = { reason: parsedData.reason || 'AI omitted reason', orders: [parsedData] };
                } else {
                     throw new Error('AI returned JSON without an orders array');
                }
            }
        } catch (e) {
            console.error('Failed to parse JSON from Ollama:', contentMessage);
            throw createError({ statusCode: 500, statusMessage: 'Invalid JSON from AI model' });
        }

        return {
            success: true,
            reason: parsedData.reason,
            signals: parsedData.orders,
        };

    } catch (e: any) {
        console.error('Bot Analysis Error:', e);
        throw createError({
            statusCode: 500,
            statusMessage: e.message || 'Internal Server Error'
        });
    }
});
