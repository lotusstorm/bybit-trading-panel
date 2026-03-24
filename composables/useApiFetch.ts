import { useRuntimeConfig } from '#app';

export const useApiFetch = <T>(request: string, opts?: any) => {
    const config = useRuntimeConfig();
    const baseURL = config.public.apiBase as string;
    
    // If baseURL is set, use it. Otherwise, it will use the current origin (relative path)
    return $fetch<T>(request, {
        baseURL,
        ...opts
    });
};
