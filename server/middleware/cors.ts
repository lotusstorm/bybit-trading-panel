const DEFAULT_ALLOWED_ORIGINS = new Set([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
]);

const parseAllowedOrigins = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim()) {
        return DEFAULT_ALLOWED_ORIGINS;
    }

    return new Set(
        value
            .split(',')
            .map(origin => origin.trim().replace(/\/+$/, ''))
            .filter(Boolean)
    );
};

export default defineEventHandler((event) => {
    if (!event.path.startsWith('/api/')) return;

    // Prevent browser/proxy caching of sensitive trading/auth responses and harden headers
    setResponseHeader(event, 'Cache-Control', 'no-store');
    setResponseHeader(event, 'X-Content-Type-Options', 'nosniff');
    setResponseHeader(event, 'X-Frame-Options', 'DENY');
    setResponseHeader(event, 'Referrer-Policy', 'no-referrer');

    const origin = getRequestHeader(event, 'origin');
    const config = useRuntimeConfig();
    const allowedOrigins = parseAllowedOrigins(config.corsOrigins);
    const isAllowed = origin && allowedOrigins.has(origin);

    if (isAllowed) {
        setResponseHeader(event, 'Access-Control-Allow-Origin', origin);
        setResponseHeader(event, 'Vary', 'Origin');
        setResponseHeader(event, 'Access-Control-Allow-Credentials', 'false');
        setResponseHeader(event, 'Access-Control-Allow-Headers', 'Authorization, Content-Type');
        setResponseHeader(event, 'Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }

    if (getMethod(event) === 'OPTIONS') {
        setResponseStatus(event, isAllowed ? 204 : 403);
        return '';
    }
});
