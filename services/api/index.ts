import type { ITradingProvider } from '../../types';
import { MockProvider } from './MockProvider';

// Dependency injection point.
// To switch to a real API, implement the specific Provider (e.g., BybitProvider)
// and swap it out here. The rest of the app relies purely on ITradingProvider abstraction.
export const useTradingProvider = (): ITradingProvider => {
    return new MockProvider();
};
