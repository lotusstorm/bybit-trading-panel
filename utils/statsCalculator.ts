import { OrderSide } from './constants';
import type { StatData, TradeData } from '../types';

/**
 * Calculates aggregated statistics from a list of raw trades.
 * 
 * @param trades - Array of raw executed trades
 * @param currentPrice - The current market price (ticker) to calculate unrealized PnL
 * @returns Array of StatData containing aggregated BUY and SELL rows
 */
export function calculateStats(trades: TradeData[], currentPrice: number): StatData[] {
    let buyCount = 0;
    let buyCoins = 0;
    let buyAmount = 0; // Total USD spent

    let sellCount = 0;
    let sellCoins = 0;
    let sellAmount = 0; // Total USD received

    // Aggregate raw trade data
    for (const trade of trades) {
        const price = parseFloat(trade.price) || 0;
        const qty = parseFloat(trade.qty) || 0;
        const amount = price * qty;

        if (trade.type === OrderSide.BUY) {
            buyCount++;
            buyCoins += qty;
            buyAmount += amount;
        } else if (trade.type === OrderSide.SELL) {
            sellCount++;
            sellCoins += qty;
            sellAmount += amount;
        }
    }

    // Calculate Averages
    const avgBuyPrice = buyCoins > 0 ? (buyAmount / buyCoins) : 0;
    const avgSellPrice = sellCoins > 0 ? (sellAmount / sellCoins) : 0;

    // Calculate Realized PnL (for SELL row)
    // How much profit did we make on the coins we actually sold?
    // (AvgSellPrice - AvgBuyPrice) * SellCoins
    const realizedProfit = sellCoins > 0 && avgBuyPrice > 0
        ? (avgSellPrice - avgBuyPrice) * sellCoins
        : 0;

    // Calculate Unrealized PnL (for BUY row)
    // How much profit would we make if we sold our remaining inventory at the current market price?
    const remainingCoins = Math.max(0, buyCoins - sellCoins);
    const unrealizedProfit = remainingCoins > 0 && avgBuyPrice > 0
        ? (currentPrice - avgBuyPrice) * remainingCoins
        : 0;

    // Calculate Break-Even Price (BE Price)
    // Formula: (Total Buy Amount - Total Sell Amount) / (Total Buy Coins - Total Sell Coins)
    const netAmount = buyAmount - sellAmount;
    const netCoins = buyCoins - sellCoins;
    const bePrice = netCoins > 0 ? (netAmount / netCoins) : 0;

    // Format Helpers
    const formatMoney = (val: number) => val.toFixed(2);
    const formatCoins = (val: number) => Number.isInteger(val) ? val.toString() : val.toFixed(4);
    const formatBEPrice = (val: number) => val > 0 ? val.toFixed(2) : '0.00';
    const formatProfit = (val: number, isRealized: boolean) => {
        const prefix = val > 0 ? '+' : '';
        const formatted = `${prefix}${formatMoney(val)}`;
        return isRealized ? `(${formatted})` : formatted;
    };

    return [
        {
            type: OrderSide.BUY,
            count: buyCount,
            coins: Number(formatCoins(buyCoins)),
            avgPrice: formatMoney(avgBuyPrice),
            amount: formatMoney(buyAmount),
            profit: formatProfit(unrealizedProfit, false),
            bePrice: formatBEPrice(bePrice)
        },
        {
            type: OrderSide.SELL,
            count: sellCount,
            coins: Number(formatCoins(sellCoins)),
            avgPrice: formatMoney(avgSellPrice),
            amount: formatMoney(sellAmount),
            profit: formatProfit(realizedProfit, true)
        }
    ];
}
