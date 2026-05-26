import { OrderSide } from '~/utils/constants';
import type { TradeData } from '~/types';

const EPSILON = 0.00000001;

export interface GridBasketBucket {
    id: string;
    label: string;
    buyCount: number;
    sellCount: number;
    buyQty: number;
    soldQty: number;
    openQty: number;
    buyCost: number;
    sellProceeds: number;
    closedCostBasis: number;
    openCostBasis: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalPnl: number;
    realizedRoi: number;
    totalRoi: number;
    avgBuyPrice: number;
    avgOpenPrice: number;
    breakEvenPrice: number;
    firstBuyTimestamp: number;
    lastBuyTimestamp: number;
    oldestOpenAgeDays: number;
}

export interface GridBasketAnalysis {
    buyCount: number;
    sellCount: number;
    buyQty: number;
    sellQty: number;
    openQty: number;
    buyAmount: number;
    sellAmount: number;
    closedCostBasis: number;
    remainingCostBasis: number;
    avgBuyPrice: number;
    avgOpenPrice: number;
    cashBreakEvenPrice: number;
    realizedPnl: number;
    realizedRoi: number;
    unrealizedPnl: number;
    totalPnl: number;
    totalRoi: number;
    returnedCapitalPct: number;
    distanceToBreakEvenPct: number;
    currentPrice: number;
    oldestOpenAgeDays: number;
    openBucketCount: number;
    buckets: GridBasketBucket[];
}

interface MutableBucket {
    id: string;
    label: string;
    buyCount: number;
    sellCount: number;
    buyQty: number;
    soldQty: number;
    openQty: number;
    buyCost: number;
    sellProceeds: number;
    closedCostBasis: number;
    openCostBasis: number;
    realizedPnl: number;
    firstBuyTimestamp: number;
    lastBuyTimestamp: number;
}

const amountOf = (trade: TradeData) => trade.amount ?? trade.price * trade.qty;

const monthBucketId = (timestamp: number) => {
    const date = new Date(timestamp);
    const month = `${date.getUTCMonth() + 1}`.padStart(2, '0');
    return `${date.getUTCFullYear()}-${month}`;
};

const daysBetween = (from: number, to: number) => {
    if (!from || !to || to <= from) return 0;
    return Math.floor((to - from) / 86_400_000);
};

const getBucket = (buckets: Map<string, MutableBucket>, trade: TradeData) => {
    const id = monthBucketId(trade.timestamp);
    const existing = buckets.get(id);

    if (existing) return existing;

    const bucket: MutableBucket = {
        id,
        label: id,
        buyCount: 0,
        sellCount: 0,
        buyQty: 0,
        soldQty: 0,
        openQty: 0,
        buyCost: 0,
        sellProceeds: 0,
        closedCostBasis: 0,
        openCostBasis: 0,
        realizedPnl: 0,
        firstBuyTimestamp: trade.timestamp,
        lastBuyTimestamp: trade.timestamp
    };

    buckets.set(id, bucket);
    return bucket;
};

export function calculateGridBasket(
    trades: TradeData[],
    currentPrice = 0,
    now = Date.now()
): GridBasketAnalysis {
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const buckets = new Map<string, MutableBucket>();

    let buyCount = 0;
    let sellCount = 0;
    let buyQty = 0;
    let sellQty = 0;
    let openQty = 0;
    let buyAmount = 0;
    let sellAmount = 0;
    let closedCostBasis = 0;
    let remainingCostBasis = 0;
    let realizedPnl = 0;

    for (const trade of sortedTrades) {
        const qty = trade.qty;
        const amount = amountOf(trade);

        if (trade.type === OrderSide.BUY) {
            const bucket = getBucket(buckets, trade);

            buyCount += 1;
            buyQty += qty;
            buyAmount += amount;
            openQty += qty;
            remainingCostBasis += amount;

            bucket.buyCount += 1;
            bucket.buyQty += qty;
            bucket.openQty += qty;
            bucket.buyCost += amount;
            bucket.openCostBasis += amount;
            bucket.firstBuyTimestamp = Math.min(bucket.firstBuyTimestamp, trade.timestamp);
            bucket.lastBuyTimestamp = Math.max(bucket.lastBuyTimestamp, trade.timestamp);
            continue;
        }

        if (trade.type !== OrderSide.SELL || openQty <= EPSILON) continue;

        const closeQty = Math.min(qty, openQty);
        const closeRatio = qty > EPSILON ? closeQty / qty : 0;
        const closeProceeds = amount * closeRatio;
        const avgCost = remainingCostBasis / openQty;
        const closeCostBasis = avgCost * closeQty;
        const closePnl = closeProceeds - closeCostBasis;
        const openQtyBeforeClose = openQty;

        sellCount += 1;
        sellQty += closeQty;
        sellAmount += closeProceeds;
        closedCostBasis += closeCostBasis;
        realizedPnl += closePnl;

        for (const bucket of buckets.values()) {
            if (bucket.openQty <= EPSILON) continue;

            const share = bucket.openQty / openQtyBeforeClose;
            const bucketCloseQty = Math.min(bucket.openQty, closeQty * share);
            const bucketAvgCost = bucket.openCostBasis / bucket.openQty;
            const bucketCloseCost = bucketAvgCost * bucketCloseQty;
            const bucketCloseProceeds = closeProceeds * share;

            bucket.sellCount += share > EPSILON ? 1 : 0;
            bucket.soldQty += bucketCloseQty;
            bucket.sellProceeds += bucketCloseProceeds;
            bucket.closedCostBasis += bucketCloseCost;
            bucket.realizedPnl += bucketCloseProceeds - bucketCloseCost;
            bucket.openQty -= bucketCloseQty;
            bucket.openCostBasis -= bucketCloseCost;

            if (bucket.openQty < EPSILON) {
                bucket.openQty = 0;
                bucket.openCostBasis = 0;
            }
        }

        openQty -= closeQty;
        remainingCostBasis -= closeCostBasis;

        if (openQty < EPSILON) {
            openQty = 0;
            remainingCostBasis = 0;
        }
    }

    const avgBuyPrice = buyQty > EPSILON ? buyAmount / buyQty : 0;
    const avgOpenPrice = openQty > EPSILON ? remainingCostBasis / openQty : 0;
    const cashBreakEvenPrice = openQty > EPSILON ? Math.max(0, (buyAmount - sellAmount) / openQty) : 0;
    const unrealizedPnl = openQty > EPSILON ? openQty * markPrice - remainingCostBasis : 0;
    const totalPnl = realizedPnl + unrealizedPnl;
    const realizedRoi = closedCostBasis > EPSILON ? realizedPnl / closedCostBasis * 100 : 0;
    const totalRoi = buyAmount > EPSILON ? totalPnl / buyAmount * 100 : 0;
    const returnedCapitalPct = buyAmount > EPSILON ? sellAmount / buyAmount * 100 : 0;
    const distanceToBreakEvenPct = cashBreakEvenPrice > EPSILON
        ? (markPrice - cashBreakEvenPrice) / cashBreakEvenPrice * 100
        : 0;

    const bucketRows = [...buckets.values()]
        .map<GridBasketBucket>((bucket) => {
            const bucketUnrealized = bucket.openQty > EPSILON
                ? bucket.openQty * markPrice - bucket.openCostBasis
                : 0;
            const bucketTotalPnl = bucket.realizedPnl + bucketUnrealized;
            const bucketAvgBuyPrice = bucket.buyQty > EPSILON ? bucket.buyCost / bucket.buyQty : 0;
            const bucketAvgOpenPrice = bucket.openQty > EPSILON ? bucket.openCostBasis / bucket.openQty : 0;
            const bucketBreakEvenPrice = bucket.openQty > EPSILON
                ? Math.max(0, (bucket.buyCost - bucket.sellProceeds) / bucket.openQty)
                : 0;

            return {
                ...bucket,
                unrealizedPnl: bucketUnrealized,
                totalPnl: bucketTotalPnl,
                realizedRoi: bucket.closedCostBasis > EPSILON ? bucket.realizedPnl / bucket.closedCostBasis * 100 : 0,
                totalRoi: bucket.buyCost > EPSILON ? bucketTotalPnl / bucket.buyCost * 100 : 0,
                avgBuyPrice: bucketAvgBuyPrice,
                avgOpenPrice: bucketAvgOpenPrice,
                breakEvenPrice: bucketBreakEvenPrice,
                oldestOpenAgeDays: bucket.openQty > EPSILON ? daysBetween(bucket.firstBuyTimestamp, now) : 0
            };
        })
        .sort((a, b) => b.id.localeCompare(a.id));

    const oldestOpenTimestamp = bucketRows
        .filter(bucket => bucket.openQty > EPSILON)
        .reduce((oldest, bucket) => Math.min(oldest, bucket.firstBuyTimestamp), Number.POSITIVE_INFINITY);

    return {
        buyCount,
        sellCount,
        buyQty,
        sellQty,
        openQty,
        buyAmount,
        sellAmount,
        closedCostBasis,
        remainingCostBasis,
        avgBuyPrice,
        avgOpenPrice,
        cashBreakEvenPrice,
        realizedPnl,
        realizedRoi,
        unrealizedPnl,
        totalPnl,
        totalRoi,
        returnedCapitalPct,
        distanceToBreakEvenPct,
        currentPrice: markPrice,
        oldestOpenAgeDays: Number.isFinite(oldestOpenTimestamp) ? daysBetween(oldestOpenTimestamp, now) : 0,
        openBucketCount: bucketRows.filter(bucket => bucket.openQty > EPSILON).length,
        buckets: bucketRows
    };
}

export function calculateSourceBucketLedger(
    trades: TradeData[],
    currentPrice = 0,
    now = Date.now()
): GridBasketAnalysis {
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp);
    const fallbackPrice = sortedTrades.at(-1)?.price ?? 0;
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice;
    const buckets = new Map<string, MutableBucket>();
    const openLots: Array<{ bucketId: string; qty: number; cost: number }> = [];

    let buyCount = 0;
    let sellCount = 0;
    let buyQty = 0;
    let sellQty = 0;
    let openQty = 0;
    let buyAmount = 0;
    let sellAmount = 0;
    let closedCostBasis = 0;
    let remainingCostBasis = 0;
    let realizedPnl = 0;

    for (const trade of sortedTrades) {
        const qty = trade.qty;
        const amount = amountOf(trade);

        if (trade.type === OrderSide.BUY) {
            const bucket = getBucket(buckets, trade);

            buyCount += 1;
            buyQty += qty;
            buyAmount += amount;
            openQty += qty;
            remainingCostBasis += amount;

            bucket.buyCount += 1;
            bucket.buyQty += qty;
            bucket.openQty += qty;
            bucket.buyCost += amount;
            bucket.openCostBasis += amount;
            bucket.firstBuyTimestamp = Math.min(bucket.firstBuyTimestamp, trade.timestamp);
            bucket.lastBuyTimestamp = Math.max(bucket.lastBuyTimestamp, trade.timestamp);

            openLots.push({ bucketId: bucket.id, qty, cost: amount });
            continue;
        }

        if (trade.type !== OrderSide.SELL || openQty <= EPSILON || qty <= EPSILON) continue;

        let remainingSellQty = Math.min(qty, openQty);
        const closeRatio = remainingSellQty / qty;
        const closeProceeds = amount * closeRatio;
        let allocatedProceeds = 0;
        let allocatedCost = 0;
        const touchedBuckets = new Set<string>();

        while (remainingSellQty > EPSILON && openLots.length > 0) {
            const lot = openLots[0];
            if (!lot) break;

            if (lot.qty <= EPSILON) {
                openLots.shift();
                continue;
            }

            const closeQty = Math.min(lot.qty, remainingSellQty);
            const lotCost = lot.cost;
            const lotQty = lot.qty;
            const bucket = buckets.get(lot.bucketId);
            const lotCloseCost = lotCost * (closeQty / lotQty);
            const lotCloseProceeds = amount * (closeQty / qty);

            allocatedProceeds += lotCloseProceeds;
            allocatedCost += lotCloseCost;
            touchedBuckets.add(lot.bucketId);

            if (bucket) {
                bucket.soldQty += closeQty;
                bucket.sellProceeds += lotCloseProceeds;
                bucket.closedCostBasis += lotCloseCost;
                bucket.realizedPnl += lotCloseProceeds - lotCloseCost;
                bucket.openQty -= closeQty;
                bucket.openCostBasis -= lotCloseCost;

                if (bucket.openQty < EPSILON) {
                    bucket.openQty = 0;
                    bucket.openCostBasis = 0;
                }
            }

            lot.qty -= closeQty;
            lot.cost -= lotCloseCost;
            remainingSellQty -= closeQty;

            if (lot.qty <= EPSILON) openLots.shift();
        }

        for (const bucketId of touchedBuckets) {
            const bucket = buckets.get(bucketId);
            if (bucket) bucket.sellCount += 1;
        }

        const closedQty = Math.min(qty, openQty);
        sellCount += 1;
        sellQty += closedQty;
        sellAmount += closeProceeds;
        closedCostBasis += allocatedCost;
        realizedPnl += allocatedProceeds - allocatedCost;
        openQty -= closedQty;
        remainingCostBasis -= allocatedCost;

        if (openQty < EPSILON) {
            openQty = 0;
            remainingCostBasis = 0;
        }
    }

    const avgBuyPrice = buyQty > EPSILON ? buyAmount / buyQty : 0;
    const avgOpenPrice = openQty > EPSILON ? remainingCostBasis / openQty : 0;
    const cashBreakEvenPrice = openQty > EPSILON ? Math.max(0, (buyAmount - sellAmount) / openQty) : 0;
    const unrealizedPnl = openQty > EPSILON ? openQty * markPrice - remainingCostBasis : 0;
    const totalPnl = realizedPnl + unrealizedPnl;
    const realizedRoi = closedCostBasis > EPSILON ? realizedPnl / closedCostBasis * 100 : 0;
    const totalRoi = buyAmount > EPSILON ? totalPnl / buyAmount * 100 : 0;
    const returnedCapitalPct = buyAmount > EPSILON ? sellAmount / buyAmount * 100 : 0;
    const distanceToBreakEvenPct = cashBreakEvenPrice > EPSILON
        ? (markPrice - cashBreakEvenPrice) / cashBreakEvenPrice * 100
        : 0;

    const bucketRows = [...buckets.values()]
        .map<GridBasketBucket>((bucket) => {
            const bucketUnrealized = bucket.openQty > EPSILON
                ? bucket.openQty * markPrice - bucket.openCostBasis
                : 0;
            const bucketTotalPnl = bucket.realizedPnl + bucketUnrealized;
            const bucketAvgBuyPrice = bucket.buyQty > EPSILON ? bucket.buyCost / bucket.buyQty : 0;
            const bucketAvgOpenPrice = bucket.openQty > EPSILON ? bucket.openCostBasis / bucket.openQty : 0;
            const bucketBreakEvenPrice = bucket.openQty > EPSILON
                ? Math.max(0, (bucket.buyCost - bucket.sellProceeds) / bucket.openQty)
                : 0;

            return {
                ...bucket,
                unrealizedPnl: bucketUnrealized,
                totalPnl: bucketTotalPnl,
                realizedRoi: bucket.closedCostBasis > EPSILON ? bucket.realizedPnl / bucket.closedCostBasis * 100 : 0,
                totalRoi: bucket.buyCost > EPSILON ? bucketTotalPnl / bucket.buyCost * 100 : 0,
                avgBuyPrice: bucketAvgBuyPrice,
                avgOpenPrice: bucketAvgOpenPrice,
                breakEvenPrice: bucketBreakEvenPrice,
                oldestOpenAgeDays: bucket.openQty > EPSILON ? daysBetween(bucket.firstBuyTimestamp, now) : 0
            };
        })
        .sort((a, b) => b.id.localeCompare(a.id));

    const oldestOpenTimestamp = bucketRows
        .filter(bucket => bucket.openQty > EPSILON)
        .reduce((oldest, bucket) => Math.min(oldest, bucket.firstBuyTimestamp), Number.POSITIVE_INFINITY);

    return {
        buyCount,
        sellCount,
        buyQty,
        sellQty,
        openQty,
        buyAmount,
        sellAmount,
        closedCostBasis,
        remainingCostBasis,
        avgBuyPrice,
        avgOpenPrice,
        cashBreakEvenPrice,
        realizedPnl,
        realizedRoi,
        unrealizedPnl,
        totalPnl,
        totalRoi,
        returnedCapitalPct,
        distanceToBreakEvenPct,
        currentPrice: markPrice,
        oldestOpenAgeDays: Number.isFinite(oldestOpenTimestamp) ? daysBetween(oldestOpenTimestamp, now) : 0,
        openBucketCount: bucketRows.filter(bucket => bucket.openQty > EPSILON).length,
        buckets: bucketRows
    };
}
