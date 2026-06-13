import { computed, type Ref } from 'vue';
import type { ChartData, ChartOptions } from 'chart.js';

import type { TradeData } from '~/types';
import { CALCULATION_EPSILON, PERCENT_BASE } from '~/utils/analysisConfig';
import { OrderSide } from '~/utils/constants';

const EPSILON = CALCULATION_EPSILON;

interface PerformanceLot {
  qty: number;
  entryPrice: number;
}

interface RealizedPerformancePoint {
  label: string;
  pnl: number;
}

interface RealizedPerformance {
  points: RealizedPerformancePoint[];
  totalPnl: number;
  closedSellCount: number;
  winningSellCount: number;
  grossProfit: number;
  grossLoss: number;
}

const amountOf = (trade: TradeData) => trade.amount ?? trade.price * trade.qty;

const formatPointLabel = (timestamp: number) => {
  return new Date(timestamp).toLocaleDateString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const calculateRealizedPerformance = (trades: TradeData[]): RealizedPerformance => {
  const openLots: PerformanceLot[] = [];
  const points: RealizedPerformancePoint[] = [];
  const sorted = [...trades].sort((a, b) => a.timestamp - b.timestamp);
  let totalPnl = 0;
  let closedSellCount = 0;
  let winningSellCount = 0;
  let grossProfit = 0;
  let grossLoss = 0;

  for (const trade of sorted) {
    if (!Number.isFinite(trade.qty) || trade.qty <= EPSILON || trade.price <= 0) continue;

    if (trade.type === OrderSide.BUY) {
      const amount = amountOf(trade);
      openLots.push({
        qty: trade.qty,
        entryPrice: trade.qty > EPSILON ? amount / trade.qty : trade.price,
      });
      points.push({ label: formatPointLabel(trade.timestamp), pnl: totalPnl });
      continue;
    }

    if (trade.type !== OrderSide.SELL) continue;

    let remainingQty = trade.qty;
    let sellPnl = 0;
    let consumedQty = 0;
    const sellAmount = amountOf(trade);

    while (remainingQty > EPSILON && openLots.length > 0) {
      const lot = openLots[0];
      if (!lot) break;

      const qty = Math.min(lot.qty, remainingQty);
      const proceeds = sellAmount * (qty / trade.qty);
      const cost = lot.entryPrice * qty;
      const pnl = proceeds - cost;

      lot.qty -= qty;
      remainingQty -= qty;
      consumedQty += qty;
      sellPnl += pnl;

      if (lot.qty <= EPSILON) openLots.shift();
    }

    if (consumedQty > EPSILON) {
      totalPnl += sellPnl;
      closedSellCount += 1;
      if (sellPnl > EPSILON) {
        winningSellCount += 1;
        grossProfit += sellPnl;
      } else if (sellPnl < -EPSILON) {
        grossLoss += Math.abs(sellPnl);
      }
    }

    points.push({ label: formatPointLabel(trade.timestamp), pnl: totalPnl });
  }

  if (points.length === 0) {
    points.push({ label: '', pnl: 0 });
  }

  return {
    points,
    totalPnl,
    closedSellCount,
    winningSellCount,
    grossProfit,
    grossLoss,
  };
};

export const usePerformanceAnalysis = (trades: Ref<TradeData[]>) => {
  const performance = computed(() => calculateRealizedPerformance(trades.value));

  const winrate = computed(() => {
    if (performance.value.closedSellCount <= 0) return 0;
    return performance.value.winningSellCount / performance.value.closedSellCount * PERCENT_BASE;
  });

  const totalProfit = computed(() => performance.value.totalPnl);

  const profitFactor = computed(() => {
    if (performance.value.grossLoss > EPSILON) {
      return performance.value.grossProfit / performance.value.grossLoss;
    }

    return performance.value.grossProfit > EPSILON ? Number.POSITIVE_INFINITY : 0;
  });

  const chartData = computed<ChartData<'line'>>(() => {
    return {
      labels: performance.value.points.map(point => point.label),
      datasets: [
        {
          label: 'Cumulative PnL',
          data: performance.value.points.map(point => point.pnl),
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.1)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: true,
          tension: 0.3
        }
      ]
    };
  });

  const chartOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        mode: 'index' as const,
        intersect: false,
        backgroundColor: 'rgba(23, 24, 28, 0.9)',
        titleColor: '#8a8d98',
        bodyColor: '#fff',
        borderColor: '#3a3c45',
        borderWidth: 1,
        displayColors: false,
      }
    },
    scales: {
      x: { display: false },
      y: {
        display: true,
        position: 'right' as const,
        grid: { color: 'rgba(255, 255, 255, 0.05)' },
        border: { display: false },
        ticks: {
          color: '#8a8d98',
          font: { size: 9 },
          callback: (value: string | number) => Number(value) > 0 ? `+${value}` : value
        }
      }
    },
    interaction: {
      mode: 'nearest' as const,
      axis: 'x' as const,
      intersect: false
    }
  };

  return {
    winrate,
    totalProfit,
    profitFactor,
    chartData,
    chartOptions
  };
};
