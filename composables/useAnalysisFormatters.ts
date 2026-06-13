import { computed, type Ref } from 'vue';

import { getStepDecimals } from '~/utils/numberFormat';

export const useAnalysisFormatters = (tickSize: Ref<string | undefined>) => {
  const priceTickDecimals = computed(() => {
    return Math.min(8, Math.max(2, getStepDecimals(tickSize.value)));
  });

  const formatCurrency = (value: number) => {
    return `${value.toFixed(value >= 1000 ? 0 : 2)} USDT`;
  };

  const signedCurrency = (value: number) => {
    const prefix = value > 0 ? '+' : '';
    return `${prefix}${formatCurrency(value)}`;
  };

  const formatPrice = (value: number) => {
    if (!Number.isFinite(value) || value < 0) return '-';
    const decimals = Math.max(priceTickDecimals.value, value > 0 && value < 1 ? 4 : 2);
    return value.toFixed(decimals);
  };

  const formatQty = (value: number) => {
    if (value >= 100) return value.toFixed(2);
    if (value >= 1) return value.toFixed(4);
    return value.toFixed(6);
  };

  const signedPercent = (value: number) => {
    const prefix = value > 0 ? '+' : '';
    return `${prefix}${value.toFixed(1)}%`;
  };

  const toneClass = (value: number) => {
    if (value > 0) return 'text-brand-green';
    if (value < 0) return 'text-brand-red';
    return 'text-text-primary';
  };

  return {
    formatCurrency,
    signedCurrency,
    formatPrice,
    formatQty,
    signedPercent,
    toneClass
  };
};
