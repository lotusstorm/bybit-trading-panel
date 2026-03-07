import type { ITradingProvider } from '~/types';
import { BybitProvider } from '~/services/api/BybitProvider';

export const useTradingProvider = (): ITradingProvider => {
    return new BybitProvider();
};
