import { getErrorMessage } from '~/server/utils/error';
import { checkAuth } from '~/server/utils/jwt';
import type { StatData, TradeData } from '~/types';

interface AnalyzeHistoryBody {
    symbol?: string;
    trades?: TradeData[];
    stats?: Record<string, Partial<StatData>>;
    winrate?: number;
    profitFactor?: number;
    totalProfit?: number;
}

interface OllamaResponse {
    message?: {
        content?: string;
    };
}

interface ParsedHistoryAnalysis {
    summary: string;
    insight: string;
    rules: string[];
}

const fallbackAnalysis: ParsedHistoryAnalysis = {
    summary: 'AI response format was invalid.',
    insight: 'Could not parse insight.',
    rules: ['Follow strict risk management.'],
};

export default defineEventHandler(async (event) => {
    checkAuth(event);

    try {
        const body = await readBody<AnalyzeHistoryBody>(event);
        const symbol = body.symbol || 'UNKNOWN';
        const trades = body.trades || [];
        const stats = body.stats || {};
        const winrate = body.winrate || 0;
        const profitFactor = body.profitFactor || 0;
        const totalProfit = body.totalProfit || 0;

        // Построение сводки для ИИ
        let recentTradesStr = '';
        if (trades.length > 0) {
            recentTradesStr = trades.slice(0, 20).map((t) => 
                `[${new Date(t.timestamp).toISOString()}] ${t.type} ${t.qty} @ ${t.price} (Amnt: ${t.amount})`
            ).join('\n');
        }

        const prompt = `
You are an expert trading psychologist and risk manager. Analyze the user's recent trading history and statistics for ${symbol}.
Please be strict but constructive. Look for patterns like overtrading, poor risk/reward, or revenge trading.

--- Aggregate Statistics ---
Symbol: ${symbol}
Total Realized PnL: ${totalProfit.toFixed(4)} USDT
Winrate: ${winrate.toFixed(1)}%
Profit Factor: ${profitFactor.toFixed(2)}
Total Buy Volume: ${stats.buy?.amount?.toFixed(2) || 0} USDT
Total Sell Volume: ${stats.sell?.amount?.toFixed(2) || 0} USDT
Average Buy Price: ${stats.buy?.avgPrice?.toFixed(4) || 0}
Average Sell Price: ${stats.sell?.avgPrice?.toFixed(4) || 0}

--- Recent Execution History (Up to 20 trades) ---
${recentTradesStr || 'No recent trades available.'}

--- Your Task ---
Analyze this history and describe the user's current trading performance.
1. Identify the main flaw or risk in their current approach.
2. Provide an actionable insight.
3. Suggest 3 strict rules to follow for the next week.

Please respond ONLY with a valid JSON object in the following format, with no formatting or markdown text:
{
  "summary": "Brief 1-2 sentence overview of their performance.",
  "insight": "The deepest observation about their trading behavior.",
  "rules": [
    "Rule 1",
    "Rule 2",
    "Rule 3"
  ]
}
`;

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
            throw createError({ statusCode: 502, statusMessage: 'Ollama API error' });
        }

        const ollamaData = await ollamaResponse.json() as OllamaResponse;
        const contentMessage = ollamaData.message?.content || '{}';

        let parsedData: ParsedHistoryAnalysis;
        try {
            const cleanContent = contentMessage.replace(/```json/gi, '').replace(/```/g, '').trim();
            const rawParsed = JSON.parse(cleanContent) as Partial<ParsedHistoryAnalysis>;
            
            if (
                typeof rawParsed.summary === 'string'
                && typeof rawParsed.insight === 'string'
                && Array.isArray(rawParsed.rules)
            ) {
                parsedData = {
                    summary: rawParsed.summary,
                    insight: rawParsed.insight,
                    rules: rawParsed.rules.filter(rule => typeof rule === 'string'),
                };
            } else {
                 parsedData = fallbackAnalysis;
            }
        } catch {
            console.error('Failed to parse JSON from AI model:', contentMessage);
            throw createError({ statusCode: 500, statusMessage: 'Invalid JSON from AI model' });
        }

        return {
            success: true,
            analysis: parsedData
        };

    } catch (e) {
        console.error('History Analysis Error:', e);
        throw createError({
            statusCode: 500,
            statusMessage: getErrorMessage(e, 'Internal Server Error')
        });
    }
});
