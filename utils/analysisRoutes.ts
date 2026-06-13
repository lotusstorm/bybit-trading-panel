import type { BasketSection } from '~/types/analysis';

export const ANALYSIS_CURVE_PATH = '/analysis/curve';
export const ANALYSIS_BASKET_ROOT_PATH = '/analysis/basket';

export const basketSectionRouteMap: Record<BasketSection, string> = {
  overview: 'now',
  strategy: 'strategy',
  ledger: 'ledger',
  journal: 'journal'
};

const routeSectionMap: Record<string, BasketSection> = {
  now: 'overview',
  overview: 'overview',
  strategy: 'strategy',
  ledger: 'ledger',
  journal: 'journal'
};

export const getAnalysisBasketPath = (section: BasketSection) => {
  return `${ANALYSIS_BASKET_ROOT_PATH}/${basketSectionRouteMap[section]}`;
};

export const normalizeBasketRouteSection = (section: unknown): BasketSection => {
  const raw = Array.isArray(section) ? section[0] : section;
  if (typeof raw !== 'string') return 'overview';
  return routeSectionMap[raw] ?? 'overview';
};

export const isKnownBasketRouteSection = (section: unknown) => {
  const raw = Array.isArray(section) ? section[0] : section;
  return typeof raw === 'string' && raw in routeSectionMap;
};

export const isBasketRoutePath = (path: string) => {
  return path === ANALYSIS_BASKET_ROOT_PATH || path.startsWith(`${ANALYSIS_BASKET_ROOT_PATH}/`);
};
