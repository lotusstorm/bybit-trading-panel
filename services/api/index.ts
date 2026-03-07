import type { ITradingProvider } from '~/types';
// import { MockProvider } from '~/services/api/MockProvider';
import { BybitProvider } from '~/services/api/BybitProvider';

export const useTradingProvider = (): ITradingProvider => {
    // return new MockProvider();
    return new BybitProvider();
};
