import type { ITradingProvider } from '../../types';
import { BybitProvider } from './BybitProvider';

export const useTradingProvider = (): ITradingProvider => {
    return new BybitProvider();
};
