import { useRuntimeConfig } from '#app';

type ApiFetchOptions = Record<string, unknown>;

export const useApiFetch = <T>(request: string, opts?: ApiFetchOptions) => {
    const config = useRuntimeConfig();
    const baseURL = config.public.apiBase as string;

    if (import.meta.client && window.location.protocol === 'chrome-extension:' && !baseURL) {
        throw new Error('API_BASE is required when the app runs as a Chrome extension. Set API_BASE=http://localhost:3000 before building the extension.');
    }

    const fetchOptions = {
        baseURL,
        ...opts
    } as unknown as Parameters<typeof $fetch<T>>[1];
    
    // If baseURL is set, use it. Otherwise, it will use the current origin (relative path)
    return $fetch<T>(request, fetchOptions);
};
