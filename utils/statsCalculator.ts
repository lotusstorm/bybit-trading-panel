import { OrderSide } from './constants';
import type { StatData } from '../types';
import type { ExecutionV5 } from 'bybit-api';

/**
 * Calculates aggregated statistics from a list of raw trades.
 * 
 * @param trades - Array of raw executed trades
 * @returns Array of StatData containing aggregated BUY and SELL rows
 */
export function calculateStats(trades: ExecutionV5[]): StatData[] {
    let buyCount = 0;
    let buyCoins = 0;
    let buyAmount = 0;

    let sellCount = 0;
    let sellCoins = 0;
    let sellAmount = 0;

    // Aggregate raw trade data
    for (const trade of trades) {
        const qty = parseFloat(trade.execQty);
        const value = parseFloat(trade.execValue);
        const fee = parseFloat(trade.execFee);

        if (trade.side === 'Buy') {
            buyCount++;
            buyCoins += qty;
            buyAmount += (value + fee);
        } else if (trade.side === 'Sell') {
            sellCount++;
            sellCoins += qty;
            sellAmount += (value - fee);
        }
    }

    // Calculate Averages
    const avgBuyPrice = buyCoins > 0 ? (buyAmount / buyCoins) : 0;
    const avgSellPrice = sellCoins > 0 ? (sellAmount / sellCoins) : 0;

    // 2. Unrealized PnL: (CurrentPrice - AvgBuyPrice) * RemainingCoins
    // This represents the potential profit/loss on inventory still held.
    const netCoins = buyCoins - sellCoins;

    // Calculate Break-Even Price (BE Price)
    // Formula: (Total Buy Amount - Total Sell Amount) / (Total Buy Coins - Total Sell Coins)
    const netAmount = buyAmount - sellAmount;
    const bePrice = netCoins > 0 ? (netAmount / netCoins) : 0;

    // Format Helpers

    return [
        {
            type: OrderSide.BUY,
            count: buyCount,
            coins: buyCoins,
            avgPrice: avgBuyPrice,
            amount: buyAmount,
            bePrice: bePrice > 0 ? bePrice : 0
        },
        {
            type: OrderSide.SELL,
            count: sellCount,
            coins: sellCoins,
            avgPrice: avgSellPrice,
            amount: sellAmount,
        }
    ];
}
