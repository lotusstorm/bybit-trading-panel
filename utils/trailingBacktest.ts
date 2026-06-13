import { OrderSide } from '~/utils/constants';
import {
    BACKTEST_SWEEP_OPTIONS,
    CALCULATION_EPSILON,
    DEFAULT_BACKTEST_SETTINGS,
    MS_PER_DAY,
    PERCENT_BASE
} from '~/utils/analysisConfig';
import type { MarketCandle, TradeData } from '~/types';

const EPSILON = CALCULATION_EPSILON;

interface SimLot {
    id: string;
    entryPrice: number;
    qty: number;
    cost: number;
    activationPrice: number;
    entryTimestamp: number;
    state: 'waiting' | 'tracking' | 'sold';
    highWater: number;
    exitPrice: number;
    exitTimestamp: number;
}

export interface TrailingBacktestResult {
    profitPct: number;
    trailPct: number;
    buyCount: number;
    fixedSignals: number;
    trailingSignals: number;
    trackingCount: number;
    waitingCount: number;
    fixedRealizedPnl: number;
    fixedUnrealizedPnl: number;
    fixedTotalPnl: number;
    trailingRealizedPnl: number;
    trailingUnrealizedPnl: number;
    trailingTotalPnl: number;
    deltaVsFixed: number;
    trailingSoldQty: number;
    trailingOpenQty: number;
    fixedSoldQty: number;
    fixedOpenQty: number;
    avgTrailingHoldDays: number;
}

export interface SplitSellBacktestResult {
    profitPct: number;
    trailPct: number;
    fixedSellPct: number;
    buyCount: number;
    fixedSignals: number;
    trailingSignals: number;
    trackingCount: number;
    waitingCount: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalPnl: number;
    deltaVsFixed: number;
    deltaVsTrailing: number;
    soldQty: number;
    openQty: number;
    avgHoldDays: number;
}

const amountOf = (trade: TradeData) => trade.amount ?? trade.price * trade.qty;

const createLot = (trade: TradeData, profitPct: number): SimLot => {
    const cost = amountOf(trade);
    const entryPrice = trade.qty > EPSILON ? cost / trade.qty : trade.price;
    const activationPrice = entryPrice * (1 + profitPct / PERCENT_BASE);

    return {
        id: trade.id,
        entryPrice,
        qty: trade.qty,
        cost,
        activationPrice,
        entryTimestamp: trade.timestamp,
        state: 'waiting',
        highWater: activationPrice,
        exitPrice: 0,
        exitTimestamp: 0
    };
};

const createPartialLot = (trade: TradeData, profitPct: number, qtyRatio: number, suffix: string): SimLot => {
    const lot = createLot(trade, profitPct);
    const ratio = Math.min(1, Math.max(0, qtyRatio));

    return {
        ...lot,
        id: `${lot.id}-${suffix}`,
        qty: lot.qty * ratio,
        cost: lot.cost * ratio
    };
};

const updateTrailingLot = (lot: SimLot, price: number, timestamp: number, trailPct: number) => {
    if (lot.state === 'sold') return;

    if (lot.state === 'waiting' && price >= lot.activationPrice) {
        lot.state = 'tracking';
        lot.highWater = Math.max(lot.activationPrice, price);
    }

    if (lot.state !== 'tracking') return;

    lot.highWater = Math.max(lot.highWater, price);
    const triggerPrice = lot.highWater * (1 - trailPct / PERCENT_BASE);

    if (price <= triggerPrice) {
        lot.state = 'sold';
        lot.exitPrice = price;
        lot.exitTimestamp = timestamp;
    }
};

const updateFixedLot = (lot: SimLot, price: number, timestamp: number) => {
    if (lot.state === 'sold' || price < lot.activationPrice) return;

    lot.state = 'sold';
    lot.exitPrice = lot.activationPrice;
    lot.exitTimestamp = timestamp;
};

const updateFixedLotWithCandle = (lot: SimLot, candle: MarketCandle) => {
    if (lot.state === 'sold' || candle.high < lot.activationPrice) return;

    lot.state = 'sold';
    lot.exitPrice = lot.activationPrice;
    lot.exitTimestamp = candle.timestamp;
};

const updateTrailingLotWithCandle = (lot: SimLot, candle: MarketCandle, trailPct: number) => {
    if (lot.state === 'sold') return;

    let activatedThisCandle = false;

    if (lot.state === 'waiting' && candle.high >= lot.activationPrice) {
        lot.state = 'tracking';
        lot.highWater = Math.max(lot.activationPrice, candle.high);
        activatedThisCandle = true;
    }

    if (lot.state !== 'tracking') return;
    if (activatedThisCandle) return;

    lot.highWater = Math.max(lot.highWater, candle.high);
    const triggerPrice = lot.highWater * (1 - trailPct / PERCENT_BASE);

    if (candle.low <= triggerPrice) {
        lot.state = 'sold';
        lot.exitPrice = triggerPrice;
        lot.exitTimestamp = candle.timestamp;
    }
};

const realizedPnl = (lots: SimLot[]) => {
    return lots.reduce((sum, lot) => {
        if (lot.state !== 'sold') return sum;
        return sum + (lot.exitPrice - lot.entryPrice) * lot.qty;
    }, 0);
};

const unrealizedPnl = (lots: SimLot[], currentPrice: number) => {
    return lots.reduce((sum, lot) => {
        if (lot.state === 'sold') return sum;
        return sum + (currentPrice - lot.entryPrice) * lot.qty;
    }, 0);
};

const qtyByState = (lots: SimLot[], sold: boolean) => {
    return lots.reduce((sum, lot) => {
        if ((lot.state === 'sold') !== sold) return sum;
        return sum + lot.qty;
    }, 0);
};

const summarizeSplit = (
    fixedLots: SimLot[],
    trailingLots: SimLot[],
    currentPrice: number,
    profitPct: number,
    trailPct: number,
    fixedSellPct: number,
    fixedTotalPnl: number,
    trailingTotalPnl: number
): SplitSellBacktestResult => {
    const lots = [...fixedLots, ...trailingLots];
    const soldTrailingLots = trailingLots.filter(lot => lot.state === 'sold');
    const realized = realizedPnl(lots);
    const unrealized = unrealizedPnl(lots, currentPrice);
    const total = realized + unrealized;
    const totalHoldDays = soldTrailingLots.reduce((sum, lot) => {
        return sum + Math.max(0, lot.exitTimestamp - lot.entryTimestamp) / MS_PER_DAY;
    }, 0);

    return {
        profitPct,
        trailPct,
        fixedSellPct,
        buyCount: Math.max(fixedLots.length, trailingLots.length),
        fixedSignals: fixedLots.filter(lot => lot.state === 'sold').length,
        trailingSignals: soldTrailingLots.length,
        trackingCount: trailingLots.filter(lot => lot.state === 'tracking').length,
        waitingCount: trailingLots.filter(lot => lot.state === 'waiting').length,
        realizedPnl: realized,
        unrealizedPnl: unrealized,
        totalPnl: total,
        deltaVsFixed: total - fixedTotalPnl,
        deltaVsTrailing: total - trailingTotalPnl,
        soldQty: qtyByState(lots, true),
        openQty: qtyByState(lots, false),
        avgHoldDays: soldTrailingLots.length > 0 ? totalHoldDays / soldTrailingLots.length : 0
    };
};

export function runTrailingSellBacktest(
    trades: TradeData[],
    currentPrice = 0,
    profitPct: number = DEFAULT_BACKTEST_SETTINGS.profitPct,
    trailPct: number = DEFAULT_BACKTEST_SETTINGS.trailPct
): TrailingBacktestResult {
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const fixedLots: SimLot[] = [];
    const trailingLots: SimLot[] = [];

    for (const trade of sortedTrades) {
        if (trade.price <= 0) continue;

        for (const lot of fixedLots) updateFixedLot(lot, trade.price, trade.timestamp);
        for (const lot of trailingLots) updateTrailingLot(lot, trade.price, trade.timestamp, trailPct);

        if (trade.type === OrderSide.BUY && trade.qty > EPSILON) {
            fixedLots.push(createLot(trade, profitPct));
            trailingLots.push(createLot(trade, profitPct));
        }
    }

    const fixedRealizedPnl = realizedPnl(fixedLots);
    const fixedUnrealizedPnl = unrealizedPnl(fixedLots, markPrice);
    const fixedTotalPnl = fixedRealizedPnl + fixedUnrealizedPnl;
    const trailingRealizedPnl = realizedPnl(trailingLots);
    const trailingUnrealizedPnl = unrealizedPnl(trailingLots, markPrice);
    const trailingTotalPnl = trailingRealizedPnl + trailingUnrealizedPnl;
    const soldTrailingLots = trailingLots.filter(lot => lot.state === 'sold');
    const totalHoldDays = soldTrailingLots.reduce((sum, lot) => {
        return sum + Math.max(0, lot.exitTimestamp - lot.entryTimestamp) / MS_PER_DAY;
    }, 0);

    return {
        profitPct,
        trailPct,
        buyCount: trailingLots.length,
        fixedSignals: fixedLots.filter(lot => lot.state === 'sold').length,
        trailingSignals: soldTrailingLots.length,
        trackingCount: trailingLots.filter(lot => lot.state === 'tracking').length,
        waitingCount: trailingLots.filter(lot => lot.state === 'waiting').length,
        fixedRealizedPnl,
        fixedUnrealizedPnl,
        fixedTotalPnl,
        trailingRealizedPnl,
        trailingUnrealizedPnl,
        trailingTotalPnl,
        deltaVsFixed: trailingTotalPnl - fixedTotalPnl,
        trailingSoldQty: qtyByState(trailingLots, true),
        trailingOpenQty: qtyByState(trailingLots, false),
        fixedSoldQty: qtyByState(fixedLots, true),
        fixedOpenQty: qtyByState(fixedLots, false),
        avgTrailingHoldDays: soldTrailingLots.length > 0 ? totalHoldDays / soldTrailingLots.length : 0
    };
}

export function runTrailingSellBacktestWithCandles(
    trades: TradeData[],
    candles: MarketCandle[],
    currentPrice = 0,
    profitPct: number = DEFAULT_BACKTEST_SETTINGS.profitPct,
    trailPct: number = DEFAULT_BACKTEST_SETTINGS.trailPct
): TrailingBacktestResult {
    if (candles.length === 0) {
        return runTrailingSellBacktest(trades, currentPrice, profitPct, trailPct);
    }

    const buyTrades = [...trades]
        .filter(trade => trade.type === OrderSide.BUY && trade.qty > EPSILON)
        .sort((a, b) => a.timestamp - b.timestamp);
    const sortedCandles = [...candles].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedCandles.at(-1)?.close ?? buyTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const fixedLots: SimLot[] = [];
    const trailingLots: SimLot[] = [];
    let buyIndex = 0;

    for (const candle of sortedCandles) {
        while (buyIndex < buyTrades.length) {
            const trade = buyTrades[buyIndex];
            if (!trade || trade.timestamp > candle.timestamp) break;

            fixedLots.push(createLot(trade, profitPct));
            trailingLots.push(createLot(trade, profitPct));
            buyIndex += 1;
        }

        for (const lot of fixedLots) updateFixedLotWithCandle(lot, candle);
        for (const lot of trailingLots) updateTrailingLotWithCandle(lot, candle, trailPct);
    }

    while (buyIndex < buyTrades.length) {
        const trade = buyTrades[buyIndex];
        if (trade) {
            fixedLots.push(createLot(trade, profitPct));
            trailingLots.push(createLot(trade, profitPct));
        }
        buyIndex += 1;
    }

    const fixedRealizedPnl = realizedPnl(fixedLots);
    const fixedUnrealizedPnl = unrealizedPnl(fixedLots, markPrice);
    const fixedTotalPnl = fixedRealizedPnl + fixedUnrealizedPnl;
    const trailingRealizedPnl = realizedPnl(trailingLots);
    const trailingUnrealizedPnl = unrealizedPnl(trailingLots, markPrice);
    const trailingTotalPnl = trailingRealizedPnl + trailingUnrealizedPnl;
    const soldTrailingLots = trailingLots.filter(lot => lot.state === 'sold');
    const totalHoldDays = soldTrailingLots.reduce((sum, lot) => {
        return sum + Math.max(0, lot.exitTimestamp - lot.entryTimestamp) / MS_PER_DAY;
    }, 0);

    return {
        profitPct,
        trailPct,
        buyCount: trailingLots.length,
        fixedSignals: fixedLots.filter(lot => lot.state === 'sold').length,
        trailingSignals: soldTrailingLots.length,
        trackingCount: trailingLots.filter(lot => lot.state === 'tracking').length,
        waitingCount: trailingLots.filter(lot => lot.state === 'waiting').length,
        fixedRealizedPnl,
        fixedUnrealizedPnl,
        fixedTotalPnl,
        trailingRealizedPnl,
        trailingUnrealizedPnl,
        trailingTotalPnl,
        deltaVsFixed: trailingTotalPnl - fixedTotalPnl,
        trailingSoldQty: qtyByState(trailingLots, true),
        trailingOpenQty: qtyByState(trailingLots, false),
        fixedSoldQty: qtyByState(fixedLots, true),
        fixedOpenQty: qtyByState(fixedLots, false),
        avgTrailingHoldDays: soldTrailingLots.length > 0 ? totalHoldDays / soldTrailingLots.length : 0
    };
}

export function sweepTrailingSellBacktests(trades: TradeData[], currentPrice = 0) {
    return BACKTEST_SWEEP_OPTIONS.profitPct
        .flatMap(profitPct => BACKTEST_SWEEP_OPTIONS.trailPct.map(trailPct => (
            runTrailingSellBacktest(trades, currentPrice, profitPct, trailPct)
        )))
        .sort((a, b) => b.trailingTotalPnl - a.trailingTotalPnl);
}

export function sweepTrailingSellBacktestsWithCandles(
    trades: TradeData[],
    candles: MarketCandle[],
    currentPrice = 0
) {
    return BACKTEST_SWEEP_OPTIONS.profitPct
        .flatMap(profitPct => BACKTEST_SWEEP_OPTIONS.trailPct.map(trailPct => (
            runTrailingSellBacktestWithCandles(trades, candles, currentPrice, profitPct, trailPct)
        )))
        .sort((a, b) => b.trailingTotalPnl - a.trailingTotalPnl);
}

export function runSplitSellBacktest(
    trades: TradeData[],
    currentPrice = 0,
    profitPct: number = DEFAULT_BACKTEST_SETTINGS.profitPct,
    trailPct: number = DEFAULT_BACKTEST_SETTINGS.trailPct,
    fixedSellPct: number = DEFAULT_BACKTEST_SETTINGS.splitFixedSellPct
): SplitSellBacktestResult {
    const baseline = runTrailingSellBacktest(trades, currentPrice, profitPct, trailPct);
    const fixedRatio = Math.min(1, Math.max(0, fixedSellPct / PERCENT_BASE));
    const trailingRatio = 1 - fixedRatio;
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const fixedLots: SimLot[] = [];
    const trailingLots: SimLot[] = [];

    for (const trade of sortedTrades) {
        if (trade.price <= 0) continue;

        for (const lot of fixedLots) updateFixedLot(lot, trade.price, trade.timestamp);
        for (const lot of trailingLots) updateTrailingLot(lot, trade.price, trade.timestamp, trailPct);

        if (trade.type === OrderSide.BUY && trade.qty > EPSILON) {
            if (fixedRatio > EPSILON) fixedLots.push(createPartialLot(trade, profitPct, fixedRatio, 'fixed'));
            if (trailingRatio > EPSILON) trailingLots.push(createPartialLot(trade, profitPct, trailingRatio, 'trail'));
        }
    }

    return summarizeSplit(
        fixedLots,
        trailingLots,
        markPrice,
        profitPct,
        trailPct,
        fixedSellPct,
        baseline.fixedTotalPnl,
        baseline.trailingTotalPnl
    );
}

export function runSplitSellBacktestWithCandles(
    trades: TradeData[],
    candles: MarketCandle[],
    currentPrice = 0,
    profitPct: number = DEFAULT_BACKTEST_SETTINGS.profitPct,
    trailPct: number = DEFAULT_BACKTEST_SETTINGS.trailPct,
    fixedSellPct: number = DEFAULT_BACKTEST_SETTINGS.splitFixedSellPct
): SplitSellBacktestResult {
    if (candles.length === 0) {
        return runSplitSellBacktest(trades, currentPrice, profitPct, trailPct, fixedSellPct);
    }

    const baseline = runTrailingSellBacktestWithCandles(trades, candles, currentPrice, profitPct, trailPct);
    const fixedRatio = Math.min(1, Math.max(0, fixedSellPct / PERCENT_BASE));
    const trailingRatio = 1 - fixedRatio;
    const buyTrades = [...trades]
        .filter(trade => trade.type === OrderSide.BUY && trade.qty > EPSILON)
        .sort((a, b) => a.timestamp - b.timestamp);
    const sortedCandles = [...candles].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedCandles.at(-1)?.close ?? buyTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const fixedLots: SimLot[] = [];
    const trailingLots: SimLot[] = [];
    let buyIndex = 0;

    for (const candle of sortedCandles) {
        while (buyIndex < buyTrades.length) {
            const trade = buyTrades[buyIndex];
            if (!trade || trade.timestamp > candle.timestamp) break;

            if (fixedRatio > EPSILON) fixedLots.push(createPartialLot(trade, profitPct, fixedRatio, 'fixed'));
            if (trailingRatio > EPSILON) trailingLots.push(createPartialLot(trade, profitPct, trailingRatio, 'trail'));
            buyIndex += 1;
        }

        for (const lot of fixedLots) updateFixedLotWithCandle(lot, candle);
        for (const lot of trailingLots) updateTrailingLotWithCandle(lot, candle, trailPct);
    }

    while (buyIndex < buyTrades.length) {
        const trade = buyTrades[buyIndex];
        if (trade) {
            if (fixedRatio > EPSILON) fixedLots.push(createPartialLot(trade, profitPct, fixedRatio, 'fixed'));
            if (trailingRatio > EPSILON) trailingLots.push(createPartialLot(trade, profitPct, trailingRatio, 'trail'));
        }
        buyIndex += 1;
    }

    return summarizeSplit(
        fixedLots,
        trailingLots,
        markPrice,
        profitPct,
        trailPct,
        fixedSellPct,
        baseline.fixedTotalPnl,
        baseline.trailingTotalPnl
    );
}

export function sweepSplitSellBacktests(
    trades: TradeData[],
    currentPrice = 0
) {
    return BACKTEST_SWEEP_OPTIONS.profitPct
        .flatMap(profitPct => BACKTEST_SWEEP_OPTIONS.trailPct.flatMap(trailPct => BACKTEST_SWEEP_OPTIONS.splitFixedSellPct.map(fixedSellPct => (
            runSplitSellBacktest(trades, currentPrice, profitPct, trailPct, fixedSellPct)
        ))))
        .sort((a, b) => b.totalPnl - a.totalPnl);
}

export function sweepSplitSellBacktestsWithCandles(
    trades: TradeData[],
    candles: MarketCandle[],
    currentPrice = 0
) {
    return BACKTEST_SWEEP_OPTIONS.profitPct
        .flatMap(profitPct => BACKTEST_SWEEP_OPTIONS.trailPct.flatMap(trailPct => BACKTEST_SWEEP_OPTIONS.splitFixedSellPct.map(fixedSellPct => (
            runSplitSellBacktestWithCandles(trades, candles, currentPrice, profitPct, trailPct, fixedSellPct)
        ))))
        .sort((a, b) => b.totalPnl - a.totalPnl);
}
