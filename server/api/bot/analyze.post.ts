import { RSI, EMA } from 'technicalindicators';

export default defineEventHandler(async (event) => {
    try {
        const body = await readBody(event);
        const symbol = body.symbol || 'BTCUSDT';
        const interval = body.interval || '15'; // 15 minutes by default

        const client = useBybitClient();

        // Fetch recent klines from Bybit
        const klineParams = {
            category: 'spot' as const,
            symbol,
            interval,
            limit: 200,
        };
        console.log('[Nitro] Calling Bybit getKline with params:', klineParams);
        const klineResponse = await client.getKline(klineParams);

        if (klineResponse.retCode !== 0 || !klineResponse.result || !klineResponse.result.list) {
            console.error('Bybit getKline Response:', klineResponse);
            throw createError({ statusCode: 500, statusMessage: 'Failed to fetch Bybit data' });
        }

        // Bybit returns newest first. We need oldest first for indicator calculation.
        const list = klineResponse.result.list.reverse();
        
        const closes = list.map((candle: any) => parseFloat(candle[4]));
        const highs = list.map((candle: any) => parseFloat(candle[2]));
        const lows = list.map((candle: any) => parseFloat(candle[3]));
        const volumes = list.map((candle: any) => parseFloat(candle[5]));

        const currentPrice = closes[closes.length - 1];
        
        // Volume
        const recentVolumes = volumes.slice(-5);
        const avgVolume5 = recentVolumes.reduce((a, b) => a + b, 0) / 5;

        // Calculate RSI using 14 periods
        const rsiInput = { values: closes, period: 14 };
        const rsiResult = RSI.calculate(rsiInput);
        const currentRSI = (rsiResult.length > 0 ? rsiResult[rsiResult.length - 1] : 50) ?? 50;
        
        // Calculate EMAs
        const ema20Result = EMA.calculate({ values: closes, period: 20 });
        const currentEma20 = ema20Result.length > 0 ? ema20Result[ema20Result.length - 1] : currentPrice;
        
        const ema50Result = EMA.calculate({ values: closes, period: 50 });
        const currentEma50 = ema50Result.length > 0 ? ema50Result[ema50Result.length - 1] : currentPrice;
        
        // Recent High/Low (last 24 candles)
        const recentHighs = highs.slice(-24);
        const recentLows = lows.slice(-24);
        const localHigh = Math.max(...recentHighs);
        const localLow = Math.min(...recentLows);

        // Formulate prompt for Qwen
        const prompt = `
You are an expert crypto trading advisor. Analyze the current market situation and suggest up to 5 potential trades (orders).
Symbol: ${symbol}
Timeframe: ${interval} minutes

--- Market Data ---
Current Price: ${(currentPrice || 0).toFixed(4)}
Current RSI (14): ${currentRSI.toFixed(2)}
EMA (20): ${(currentEma20 || 0).toFixed(4)}
EMA (50): ${(currentEma50 || 0).toFixed(4)}
Local High (Last 24 candles): ${localHigh.toFixed(4)}
Local Low (Last 24 candles): ${localLow.toFixed(4)}
Avg Volume (Last 5 candles): ${avgVolume5.toFixed(0)}

--- Trading Rules ---
1. Your strategy must align with the requested 'action'. If the market is at support, look for BUYs. If at resistance, consider SELLs.
2. LIMIT ORDERS: All SELL orders must have a price HIGHER than the current price. All BUY orders must have a price LOWER than the current price.
3. RISK/REWARD: Maintain a Risk/Reward ratio of at least 1:2. Your Take Profit distance must be larger than your Stop Loss distance.
4. Do not suggest a trade if there is no clear market opportunity (use HOLD in this case).

Please respond ONLY with a valid JSON object in the following format, with no formatting or other text:
{
  "reason": "short summary explanation of your decisions",
  "orders": [
    {
      "action": "BUY" | "SELL" | "HOLD",
      "confidence": number from 0 to 100,
      "price": number (limit price),
      "take_profit": number,
      "stop_loss": number
    }
  ]
}
`;

        const ollamaResponse = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'qwen3.5:9b', // from user's request
                messages: [
                    { role: 'system', content: 'You are a structured data generator. Return strictly valid JSON.' },
                    { role: 'user', content: prompt }
                ],
                stream: false,
                format: 'json' // Tell Ollama to output JSON
            })
        });

        if (!ollamaResponse.ok) {
            console.error('Ollama HTTP error:', ollamaResponse.status, await ollamaResponse.text());
            throw createError({ statusCode: 502, statusMessage: 'Ollama API error' });
        }

        const ollamaData = await ollamaResponse.json();
        const contentMessage = ollamaData.message?.content || '{}';
        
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
