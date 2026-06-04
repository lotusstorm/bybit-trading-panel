import { checkAuth } from '~/server/utils/jwt';
import { requestStructuredAI } from '~/server/utils/aiClient';
import { getErrorMessage } from '~/server/utils/error';

interface CopilotBody {
    question?: string;
    context?: Record<string, unknown>;
}

interface ParsedCopilotResponse {
    answer: string;
    actions: string[];
    risk: string;
}

const fallbackCopilotResponse: ParsedCopilotResponse = {
    answer: 'AI response format was invalid. Re-check the dashboard metrics manually before placing any orders.',
    actions: ['Review Action Center', 'Check Risk Governor', 'Confirm virtual sell plan manually'],
    risk: 'Unknown',
};

const parseCopilotResponse = (content: string): ParsedCopilotResponse => {
    let parsed: Partial<ParsedCopilotResponse>;
    try {
        const cleanContent = content.replace(/```json/gi, '').replace(/```/g, '').trim();
        parsed = JSON.parse(cleanContent) as Partial<ParsedCopilotResponse>;
    } catch {
        return fallbackCopilotResponse;
    }

    if (typeof parsed.answer !== 'string') return fallbackCopilotResponse;

    return {
        answer: parsed.answer,
        actions: Array.isArray(parsed.actions)
            ? parsed.actions.filter(action => typeof action === 'string').slice(0, 5)
            : [],
        risk: typeof parsed.risk === 'string' ? parsed.risk : 'Unknown',
    };
};

export default defineEventHandler(async (event) => {
    checkAuth(event);

    try {
        const body = await readBody<CopilotBody>(event);
        const question = typeof body.question === 'string' && body.question.trim()
            ? body.question.trim()
            : 'What should I do next?';
        const context = body.context ?? {};

        const prompt = `
You are an AI copilot inside a private spot crypto trading dashboard.
The user trades spot only: no leverage, no borrowed funds, no shorts.
Their strategy is grid accumulation near support, then fixed TP plus delayed/trailing sell.
You cannot place real orders. Give decision support only. Always require manual confirmation before any trade.

Dashboard context JSON:
${JSON.stringify(context)}

User question:
${question}

Respond ONLY with a valid JSON object:
{
  "answer": "Concise practical answer in Russian, 3-6 sentences. Mention concrete dashboard metrics when relevant.",
  "actions": [
    "Short next action 1",
    "Short next action 2",
    "Short next action 3"
  ],
  "risk": "Low | Medium | High plus one short reason"
}
`;

        const aiResponse = await requestStructuredAI({
            messages: [
                { role: 'system', content: 'You are a structured trading dashboard copilot. Return strictly valid JSON.' },
                { role: 'user', content: prompt },
            ],
        });

        return {
            success: true,
            response: parseCopilotResponse(aiResponse.content),
            provider: aiResponse.provider,
            model: aiResponse.model,
        };
    } catch (error) {
        console.error('Copilot Error:', error);
        throw createError({
            statusCode: 500,
            statusMessage: getErrorMessage(error, 'AI copilot failed'),
        });
    }
});
