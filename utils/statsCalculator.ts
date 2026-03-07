import { OrderSide } from '~/utils/constants';
import type { StatData, TradeData } from '~/types';

/**
 * Calculates aggregated statistics from a list of raw trades.
 * 
 * @param trades - Array of raw executed trades (TradeData)
 * @param currentPrice - Current market price (not used in current logic but kept for future use)
 * @returns Array of StatData containing aggregated BUY and SELL rows
 */
export function calculateStats(trades: TradeData[], currentPrice?: number): StatData[] {
    let buyCount = 0;
    let buyCoins = 0;
    let buyAmount = 0;

    let sellCount = 0;
    let sellCoins = 0;
    let sellAmount = 0;

    // Aggregate raw trade data
    for (const trade of trades) {
        const qty = trade.qty;
        const price = trade.price;
        // Using amount if provided, otherwise fallback to price * qty
        const amount = trade.amount || (price * qty);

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

    // Remaining inventory
    const netCoins = buyCoins - sellCoins;

    // Break-Even Price (BE Price)
    const netAmount = buyAmount - sellAmount;
    const bePrice = netCoins > 0 ? (netAmount / netCoins) : 0;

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
