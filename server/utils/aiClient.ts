type AIProvider = 'openai' | 'ollama';

interface AIMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

interface StructuredAIOptions {
    messages: AIMessage[];
    temperature?: number;
}

interface OpenAIChatResponse {
    choices?: Array<{
        message?: {
            content?: string;
        };
    }>;
    error?: {
        message?: string;
    };
}

interface OllamaChatResponse {
    message?: {
        content?: string;
    };
    error?: string;
}

interface AISettings {
    provider: AIProvider;
    baseUrl: string;
    model: string;
    apiKey?: string;
}

const hasValue = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

const normalizeBaseUrl = (value: string) => value.replace(/\/+$/, '');

export const getAISettings = (): AISettings => {
    const config = useRuntimeConfig();
    const configuredProvider = String(config.aiProvider || '').trim().toLowerCase();
    const openaiApiKey = String(config.openaiApiKey || '').trim();
    const provider: AIProvider = configuredProvider === 'ollama'
        ? 'ollama'
        : configuredProvider === 'openai' || hasValue(openaiApiKey)
            ? 'openai'
            : 'ollama';

    if (provider === 'openai') {
        const baseUrl = normalizeBaseUrl(String(config.openaiBaseUrl || 'https://api.openai.com/v1'));
        const model = String(config.openaiModel || 'gpt-4o-mini').trim();

        if (!hasValue(openaiApiKey)) {
            throw createError({ statusCode: 500, statusMessage: 'OPENAI_API_KEY is missing for AI_PROVIDER=openai' });
        }

        return {
            provider,
            baseUrl,
            model,
            apiKey: openaiApiKey,
        };
    }

    return {
        provider,
        baseUrl: normalizeBaseUrl(String(config.ollamaBaseUrl || 'http://127.0.0.1:11434')),
        model: String(config.ollamaModel || 'qwen3.5:9b').trim(),
    };
};

export const getAIStatus = () => {
    const settings = getAISettings();
    let host = settings.baseUrl;

    try {
        const url = new URL(settings.baseUrl);
        host = url.host;
    } catch {
        // Keep the configured value if it is not a standard URL.
    }

    return {
        provider: settings.provider,
        model: settings.model,
        host,
        ready: settings.provider === 'openai' ? hasValue(settings.apiKey) : hasValue(settings.baseUrl),
    };
};

const readErrorBody = async (response: Response) => {
    try {
        return await response.text();
    } catch {
        return '';
    }
};

const assertContent = (content: unknown, provider: AIProvider) => {
    if (typeof content === 'string' && content.trim().length > 0) return content;
    throw createError({ statusCode: 502, statusMessage: `${provider} returned empty AI content` });
};

const requestOpenAI = async (settings: AISettings, options: StructuredAIOptions) => {
    const body: Record<string, unknown> = {
        model: settings.model,
        messages: options.messages,
        response_format: { type: 'json_object' },
    };

    if (typeof options.temperature === 'number') {
        body.temperature = options.temperature;
    }

    const response = await fetch(`${settings.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(body),
    });

    if (!response.ok) {
        const errorBody = await readErrorBody(response);
        console.error('[ai] OpenAI HTTP error:', response.status, errorBody);
        throw createError({ statusCode: 502, statusMessage: 'OpenAI API error' });
    }

    const data = await response.json() as OpenAIChatResponse;
    if (data.error?.message) {
        console.error('[ai] OpenAI response error:', data.error.message);
        throw createError({ statusCode: 502, statusMessage: 'OpenAI API error' });
    }

    return assertContent(data.choices?.[0]?.message?.content, 'openai');
};

const requestOllama = async (settings: AISettings, options: StructuredAIOptions) => {
    const response = await fetch(`${settings.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: settings.model,
            messages: options.messages,
            stream: false,
            format: 'json',
        }),
    });

    if (!response.ok) {
        const errorBody = await readErrorBody(response);
        console.error('[ai] Ollama HTTP error:', response.status, errorBody);
        throw createError({ statusCode: 502, statusMessage: 'Ollama API error' });
    }

    const data = await response.json() as OllamaChatResponse;
    if (data.error) {
        console.error('[ai] Ollama response error:', data.error);
        throw createError({ statusCode: 502, statusMessage: 'Ollama API error' });
    }

    return assertContent(data.message?.content, 'ollama');
};

export const requestStructuredAI = async (options: StructuredAIOptions) => {
    const settings = getAISettings();
    const content = settings.provider === 'openai'
        ? await requestOpenAI(settings, options)
        : await requestOllama(settings, options);

    return {
        content,
        provider: settings.provider,
        model: settings.model,
    };
};
