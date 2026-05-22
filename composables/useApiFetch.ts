import { useRuntimeConfig } from '#app';

type ApiFetchOptions = Record<string, unknown>;

export const useApiFetch = <T>(request: string, opts?: ApiFetchOptions) => {
    const config = useRuntimeConfig();
    const baseURL = config.public.apiBase as string;
    const fetchOptions = {
        baseURL,
        ...opts
    } as unknown as Parameters<typeof $fetch<T>>[1];
    
    // If baseURL is set, use it. Otherwise, it will use the current origin (relative path)
    return $fetch<T>(request, fetchOptions);
};
