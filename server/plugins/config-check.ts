const splitOrigins = (value: unknown) => {
    if (typeof value !== 'string') return [];

    return value
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean);
};

const hasValue = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

const warnConfig = (message: string) => {
    console.warn(`[config] ${message}`);
};

export default defineNitroPlugin(() => {
    const config = useRuntimeConfig();
    const origins = splitOrigins(config.corsOrigins);
    const apiBase = config.public.apiBase;
    const aiProvider = String(config.aiProvider || '').trim().toLowerCase();
    const openaiApiKey = config.openaiApiKey;

    if (!hasValue(config.bybitApiKey) || !hasValue(config.bybitApiSecret)) {
        warnConfig('BYBIT_API_KEY or BYBIT_API_SECRET is missing. Bybit API routes will fail.');
    }

    if (!hasValue(config.masterPassword)) {
        warnConfig('MASTER_PASSWORD is missing. Login will fail.');
    } else if (String(config.masterPassword).length < 16) {
        warnConfig('MASTER_PASSWORD should be at least 16 characters.');
    }

    if (!hasValue(config.jwtSecret)) {
        warnConfig('JWT_SECRET is missing. Auth token generation will fail.');
    } else if (String(config.jwtSecret).length < 32) {
        warnConfig('JWT_SECRET should be at least 32 characters.');
    }

    if (origins.length === 0) {
        warnConfig('CORS_ORIGINS is empty. Only localhost browser origins are allowed by default.');
    }

    if (origins.some(origin => origin.endsWith('/'))) {
        warnConfig('CORS_ORIGINS values must not end with a slash because browser Origin headers do not include it.');
    }

    if (origins.includes('chrome-extension://your-extension-id')) {
        warnConfig('CORS_ORIGINS still contains the placeholder chrome-extension://your-extension-id.');
    }

    if (origins.some(origin => origin.startsWith('chrome-extension://')) && !hasValue(apiBase)) {
        warnConfig('API_BASE is empty. Chrome extension builds need an absolute API base URL such as http://localhost:3000.');
    }

    if (aiProvider && !['openai', 'ollama'].includes(aiProvider)) {
        warnConfig('AI_PROVIDER must be either openai or ollama.');
    }

    if (aiProvider === 'openai' && !hasValue(openaiApiKey)) {
        warnConfig('AI_PROVIDER=openai requires OPENAI_API_KEY.');
    }

    if (!aiProvider && hasValue(openaiApiKey)) {
        warnConfig('OPENAI_API_KEY is set, so AI routes will use OpenAI unless AI_PROVIDER=ollama is configured.');
    }
});
