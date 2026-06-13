import { computed, type Ref } from 'vue';
import type { ChartData, ChartOptions } from 'chart.js';

import type { TradeData, StatData } from '~/types';
import { OrderSide } from '~/utils/constants';

export const usePerformanceAnalysis = (
  trades: Ref<TradeData[]>,
  stats: Ref<StatData[]>
) => {
  const winrate = computed(() => {
    const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
    const sellStat = stats.value.find(s => s.type === OrderSide.SELL);

    if (sellStat && buyStat && sellStat.coins > 0) {
      return sellStat.avgPrice > buyStat.avgPrice ? 100 : 0;
    }

    return 0;
  });

  const totalProfit = computed(() => {
    const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
    const sellStat = stats.value.find(s => s.type === OrderSide.SELL);
    if (!sellStat || !buyStat) return 0;
    return sellStat.coins * sellStat.avgPrice - sellStat.coins * buyStat.avgPrice;
  });

  const profitFactor = computed(() => {
    return totalProfit.value > 0 ? 1.5 + (totalProfit.value / 100) : 0.8;
  });

  const chartData = computed<ChartData<'line'>>(() => {
    let acc = 0;
    const sorted = [...trades.value].sort((a, b) => a.timestamp - b.timestamp);
    const labels: string[] = [];
    const dataPoints: number[] = [];
    let runningBuyVolume = 0;
    let runningBuyCost = 0;

    for (const trade of sorted) {
      if (trade.type === OrderSide.BUY) {
        runningBuyVolume += trade.qty;
        runningBuyCost += trade.amount || 0;
      } else if (trade.type === OrderSide.SELL && runningBuyVolume > 0) {
        const avgCost = runningBuyCost / runningBuyVolume;
        acc += (trade.price - avgCost) * trade.qty;
        runningBuyVolume -= trade.qty;
        runningBuyCost -= avgCost * trade.qty;
      }

      labels.push(new Date(trade.timestamp).toLocaleDateString([], {
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      }));
      dataPoints.push(acc);
    }

    if (dataPoints.length === 0) {
      labels.push('');
      dataPoints.push(0);
    }

    return {
      labels,
      datasets: [
        {
          label: 'Cumulative PnL',
          data: dataPoints,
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
