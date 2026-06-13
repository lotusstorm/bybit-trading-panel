import { OrderSide } from '~/utils/constants'
import { MS_PER_DAY, PERCENT_BASE } from '~/utils/analysisConfig'
import { getSellStrategySettings, getTradeSourceOrderId, VIRTUAL_SELL_PLAN_QTY_EPSILON } from '~/utils/virtualSellPlans'
import type { OrderData, TradeData } from '~/types'

const EPSILON = VIRTUAL_SELL_PLAN_QTY_EPSILON
const ORPHAN_BUCKET_ID = 'orphan'
const ROW_KIND_RANK = {
    missing: 0,
    real: 1,
    virtual: 2,
    orphan: 3,
    filled: 4,
} satisfies Record<CupOrderRowKind, number>

export const CUP_RANGE_STATUS = {
    AVG: 'AVG',
    READY: 'READY',
    PAID: 'PAID',
    CLOSED: 'CLOSED',
    MISSING: 'MISSING',
    ORPHAN: 'ORPHAN',
} as const

export type CupRangeStatus = typeof CUP_RANGE_STATUS[keyof typeof CUP_RANGE_STATUS]
export type CupOrderRowKind = 'real' | 'virtual' | 'filled' | 'missing' | 'orphan'

export interface CupOrderRow {
    id: string
    kind: CupOrderRowKind
    action: 'SELL'
    label: string
    bucketId?: string
    sourceOrderId?: string
    entryPrice?: number
    order?: OrderData
    price: number
    qty: number
    pnl: number
    status: string
    createdAt: number
}

export interface CupRangeBucket {
    id: string
    label: string
    fromTimestamp: number
    toTimestamp: number
    buyQty: number
    openQty: number
    buyCost: number
    sellQty: number
    sellProceeds: number
    realizedPnl: number
    unrealizedPnl: number
    totalPnl: number
    currentExitPnl: number
    avgBuyPrice: number
    breakEvenPrice: number
    distanceToBreakEvenPct: number
    returnedCapitalPct: number
    coveragePct: number
    missingQty: number
    realOrderCount: number
    virtualOrderCount: number
    filledSellCount: number
    status: CupRangeStatus
    rows: CupOrderRow[]
}

interface MutableCupLot {
    sourceOrderId: string
    bucketId: string
    bucketLabel: string
    bucketFromTimestamp: number
    bucketToTimestamp: number
    timestamp: number
    buyQty: number
    openQty: number
    buyCost: number
    entryPrice: number
    sellQty: number
    sellProceeds: number
    realizedPnl: number
    rows: CupOrderRow[]
    coverageQty: number
}

interface BuildCupRangesOptions {
    pair: string
    trades: TradeData[]
    realOrders: OrderData[]
    virtualOrders: OrderData[]
    currentPrice: number
    settingsByPair?: Record<string, { profitPct: number; trailPct: number; splitFixedSellPct?: number }>
    bucketSizeDays?: number
    suppressedVirtualOrderRows?: Record<string, number>
    now?: number
}

const amountOf = (trade: TradeData) => trade.amount ?? trade.price * trade.qty

interface BucketMeta {
    id: string
    label: string
    fromTimestamp: number
    toTimestamp: number
}

const monthBucketMeta = (timestamp: number): BucketMeta => {
    const date = new Date(timestamp)
    const month = `${date.getUTCMonth() + 1}`.padStart(2, '0')
    const id = `${date.getUTCFullYear()}-${month}`

    return {
        id,
        label: id,
        fromTimestamp: timestamp,
        toTimestamp: timestamp,
    }
}

const rangeLabelFormatter = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
})

const formatIntervalBucketLabel = (fromTimestamp: number, toTimestamp: number) => {
    return `${rangeLabelFormatter.format(new Date(fromTimestamp))} - ${rangeLabelFormatter.format(new Date(toTimestamp))}`
}

const normalizeBucketSizeDays = (bucketSizeDays?: number) => {
    if (!Number.isFinite(bucketSizeDays) || !bucketSizeDays) return undefined
    return Math.max(1, Math.floor(bucketSizeDays))
}

const intervalBucketMeta = (timestamp: number, now: number, bucketSizeDays: number): BucketMeta => {
    const bucketSizeMs = bucketSizeDays * MS_PER_DAY
    const anchorEnd = Math.floor(Math.max(now, timestamp) / MS_PER_DAY) * MS_PER_DAY + MS_PER_DAY - 1
    const bucketIndex = Math.floor(Math.max(0, anchorEnd - timestamp) / bucketSizeMs)
    const toTimestamp = anchorEnd - bucketIndex * bucketSizeMs
    const fromTimestamp = toTimestamp - bucketSizeMs + 1

    return {
        id: `${bucketSizeDays}d-${bucketIndex}`,
        label: formatIntervalBucketLabel(fromTimestamp, toTimestamp),
        fromTimestamp,
        toTimestamp,
    }
}

const bucketMetaForTrade = (trade: TradeData, now: number, bucketSizeDays?: number) => {
    const normalizedBucketSizeDays = normalizeBucketSizeDays(bucketSizeDays)
    return normalizedBucketSizeDays
        ? intervalBucketMeta(trade.timestamp, now, normalizedBucketSizeDays)
        : monthBucketMeta(trade.timestamp)
}

const createLot = (trade: TradeData, bucketMeta: BucketMeta): MutableCupLot => {
    const buyCost = amountOf(trade)
    return {
        sourceOrderId: getTradeSourceOrderId(trade),
        bucketId: bucketMeta.id,
        bucketLabel: bucketMeta.label,
        bucketFromTimestamp: bucketMeta.fromTimestamp,
        bucketToTimestamp: bucketMeta.toTimestamp,
        timestamp: trade.timestamp,
        buyQty: trade.qty,
        openQty: trade.qty,
        buyCost,
        entryPrice: trade.qty > EPSILON ? buyCost / trade.qty : trade.price,
        sellQty: 0,
        sellProceeds: 0,
        realizedPnl: 0,
        rows: [],
        coverageQty: 0,
    }
}

const mergeBuyIntoLot = (lot: MutableCupLot, trade: TradeData) => {
    const buyCost = amountOf(trade)
    const nextBuyQty = lot.buyQty + trade.qty
    lot.entryPrice = nextBuyQty > EPSILON ? (lot.buyCost + buyCost) / nextBuyQty : lot.entryPrice
    lot.buyQty = nextBuyQty
    lot.openQty += trade.qty
    lot.buyCost += buyCost
    lot.timestamp = Math.min(lot.timestamp, trade.timestamp)
}

const getVirtualLabel = (order: OrderData) => {
    if (order.virtual?.strategy === 'fixed-tp-sell') return 'TP'
    if (order.virtual?.signal === 'sell-signal') return 'SIGNAL'
    if (order.virtual?.signal === 'tracking') return 'TRACK'
    if (order.virtual?.signal === 'waiting') return 'ARM'
    return 'VIRTUAL'
}

const getVirtualStatus = (order: OrderData) => {
    if (!order.virtual) return order.status ?? 'Virtual'
    if (order.virtual.strategy === 'fixed-tp-sell') return `limit ${order.virtual.activationPrice.toFixed(2)}`
    if (order.virtual.signal === 'waiting') return `wait ${order.virtual.activationPrice.toFixed(2)}`
    if (order.virtual.signal === 'tracking') return `high ${order.virtual.highWater.toFixed(2)}`
    return 'sell signal'
}

const addRowToLot = (lot: MutableCupLot, row: CupOrderRow) => {
    lot.rows.push(row)
    if (row.kind === 'real' || row.kind === 'virtual') {
        lot.coverageQty += row.qty
    }
}

const sortCupRows = (rows: CupOrderRow[]) => {
    return [...rows].sort((a, b) => ROW_KIND_RANK[a.kind] - ROW_KIND_RANK[b.kind] || b.createdAt - a.createdAt)
}

const getBucketAverageEntryPrices = (lots: MutableCupLot[]) => {
    const bucketTotals = new Map<string, { qty: number; cost: number }>()

    for (const lot of lots) {
        if (lot.openQty <= EPSILON) continue

        const current = bucketTotals.get(lot.bucketId) ?? { qty: 0, cost: 0 }
        current.qty += lot.openQty
        current.cost += lot.entryPrice * lot.openQty
        bucketTotals.set(lot.bucketId, current)
    }

    return new Map([...bucketTotals.entries()].map(([bucketId, total]) => {
        return [bucketId, total.qty > EPSILON ? total.cost / total.qty : 0]
    }))
}

const getRealOrderLotCandidates = (
    order: OrderData,
    openLots: MutableCupLot[],
    bucketAverageEntryPrices: Map<string, number>,
    profitPct: number
) => {
    const profitMultiplier = 1 + Math.max(0, profitPct) / PERCENT_BASE

    return openLots
        .filter(lot => lot.openQty - lot.coverageQty > EPSILON)
        .map((lot) => {
            const bucketAverageEntryPrice = bucketAverageEntryPrices.get(lot.bucketId) ?? lot.entryPrice
            const bucketTargetSellPrice = bucketAverageEntryPrice * profitMultiplier
            const lotTargetSellPrice = lot.entryPrice * profitMultiplier

            return {
                lot,
                bucketDistance: bucketTargetSellPrice > EPSILON
                    ? Math.abs(order.price - bucketTargetSellPrice) / bucketTargetSellPrice
                    : Number.POSITIVE_INFINITY,
                lotDistance: lotTargetSellPrice > EPSILON
                    ? Math.abs(order.price - lotTargetSellPrice) / lotTargetSellPrice
                    : Number.POSITIVE_INFINITY,
            }
        })
        .sort((a, b) => {
            return a.bucketDistance - b.bucketDistance
                || a.lotDistance - b.lotDistance
                || a.lot.timestamp - b.lot.timestamp
        })
        .map(candidate => candidate.lot)
}

export const buildCupRanges = ({
    pair,
    trades,
    realOrders,
    virtualOrders,
    currentPrice,
    settingsByPair = {},
    bucketSizeDays,
    suppressedVirtualOrderRows = {},
    now = Date.now()
}: BuildCupRangesOptions): CupRangeBucket[] => {
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp)
    const fallbackPrice = sortedTrades.at(-1)?.price ?? 0
    const markPrice = currentPrice > 0 ? currentPrice : fallbackPrice
    const lots: MutableCupLot[] = []
    const lotsBySource = new Map<string, MutableCupLot[]>()
    const orphanRows: CupOrderRow[] = []

    for (const trade of sortedTrades) {
        if (!Number.isFinite(trade.qty) || trade.qty <= EPSILON || trade.price <= 0) continue

        if (trade.type === OrderSide.BUY) {
            const sourceOrderId = getTradeSourceOrderId(trade)
            const bucketMeta = bucketMetaForTrade(trade, now, bucketSizeDays)
            const sourceLots = lotsBySource.get(sourceOrderId) ?? []
            const existingLot = sourceLots.find(lot => lot.bucketId === bucketMeta.id)

            if (existingLot) {
                mergeBuyIntoLot(existingLot, trade)
            } else {
                const lot = createLot(trade, bucketMeta)
                lots.push(lot)
                lotsBySource.set(lot.sourceOrderId, [...sourceLots, lot])
            }
            continue
        }

        if (trade.type !== OrderSide.SELL) continue

        let remainingSellQty = trade.qty
        const sellAmount = amountOf(trade)

        for (const lot of lots) {
            if (remainingSellQty <= EPSILON) break
            if (lot.openQty <= EPSILON) continue

            const consumedQty = Math.min(lot.openQty, remainingSellQty)
            const proceeds = sellAmount * (consumedQty / trade.qty)
            const cost = lot.entryPrice * consumedQty
            const pnl = proceeds - cost

            lot.openQty -= consumedQty
            lot.sellQty += consumedQty
            lot.sellProceeds += proceeds
            lot.realizedPnl += pnl
            remainingSellQty -= consumedQty
            lot.rows.push({
                id: `filled-${trade.id}-${lot.sourceOrderId}`,
                kind: 'filled',
                action: 'SELL',
                label: 'FILLED',
                bucketId: lot.bucketId,
                sourceOrderId: lot.sourceOrderId,
                entryPrice: lot.entryPrice,
                price: trade.price,
                qty: consumedQty,
                pnl,
                status: 'filled',
                createdAt: trade.timestamp,
            })
        }
    }

    const openLots = lots.filter(lot => lot.openQty > EPSILON)
    const settings = getSellStrategySettings(pair, settingsByPair)
    const bucketAverageEntryPrices = getBucketAverageEntryPrices(openLots)

    for (const order of realOrders.filter(order => order.type === OrderSide.SELL && order.qty > EPSILON && order.price > 0)) {
        let remainingQty = order.qty
        for (const lot of getRealOrderLotCandidates(order, openLots, bucketAverageEntryPrices, settings.profitPct)) {
            if (remainingQty <= EPSILON) break
            const availableQty = Math.max(0, lot.openQty - lot.coverageQty)
            if (availableQty <= EPSILON) continue

            const assignedQty = Math.min(availableQty, remainingQty)
            addRowToLot(lot, {
                id: `real-${order.id}-${lot.sourceOrderId}`,
                kind: 'real',
                action: 'SELL',
                label: 'REAL',
                bucketId: lot.bucketId,
                sourceOrderId: lot.sourceOrderId,
                entryPrice: lot.entryPrice,
                order,
                price: order.price,
                qty: assignedQty,
                pnl: (order.price - lot.entryPrice) * assignedQty,
                status: order.status ?? 'active',
                createdAt: now,
            })
            remainingQty -= assignedQty
        }

        if (remainingQty > EPSILON) {
            orphanRows.push({
                id: `orphan-real-${order.id}`,
                kind: 'orphan',
                action: 'SELL',
                label: 'ORPHAN',
                order,
                price: order.price,
                qty: remainingQty,
                pnl: 0,
                status: order.status ? `${order.status} / no lot` : 'no buy lot',
                createdAt: now,
            })
        }
    }

    for (const order of virtualOrders.filter(order => order.type === OrderSide.SELL && order.qty > EPSILON && order.price > 0)) {
        const sourceOrderId = order.virtual?.sourceOrderId
        const sourceLots = sourceOrderId ? lotsBySource.get(sourceOrderId) ?? [] : []
        let remainingQty = order.qty

        for (const lot of sourceLots) {
            if (remainingQty <= EPSILON) break

            const rowSuppressedQty = suppressedVirtualOrderRows[`${order.id}:${lot.bucketId}`] ?? 0
            const availableQty = Math.max(0, lot.openQty - lot.coverageQty - rowSuppressedQty)
            if (availableQty <= EPSILON) continue

            const assignedQty = Math.min(availableQty, remainingQty)

            addRowToLot(lot, {
                id: `virtual-${order.id}-${lot.bucketId}-${lot.sourceOrderId}`,
                kind: 'virtual',
                action: 'SELL',
                label: getVirtualLabel(order),
                bucketId: lot.bucketId,
                sourceOrderId,
                entryPrice: lot.entryPrice,
                order,
                price: order.price,
                qty: assignedQty,
                pnl: (order.price - lot.entryPrice) * assignedQty,
                status: getVirtualStatus(order),
                createdAt: order.virtual?.createdAt ?? now,
            })
            remainingQty -= assignedQty
        }

        if (remainingQty > EPSILON) {
            orphanRows.push({
                id: `orphan-virtual-${order.id}`,
                kind: 'orphan',
                action: 'SELL',
                label: 'ORPHAN',
                sourceOrderId,
                entryPrice: order.virtual?.entryPrice,
                order,
                price: order.price,
                qty: remainingQty,
                pnl: 0,
                status: `${getVirtualStatus(order)} / ${sourceLots.length > 0 ? 'no uncovered lot' : 'no open lot'}`,
                createdAt: order.virtual?.createdAt ?? now,
            })
        }
    }

    for (const lot of openLots) {
        const missingQty = Math.max(0, lot.openQty - lot.coverageQty)
        if (missingQty <= EPSILON) continue

        const targetPrice = lot.entryPrice * (1 + settings.profitPct / PERCENT_BASE)
        lot.rows.push({
            id: `missing-${lot.sourceOrderId}`,
            kind: 'missing',
            action: 'SELL',
            label: 'MISSING',
            bucketId: lot.bucketId,
            sourceOrderId: lot.sourceOrderId,
            entryPrice: lot.entryPrice,
            price: targetPrice,
            qty: missingQty,
            pnl: (targetPrice - lot.entryPrice) * missingQty,
            status: `needs +${settings.profitPct}% plan`,
            createdAt: now,
        })
    }

    const buckets = new Map<string, MutableCupLot[]>()
    for (const lot of lots) {
        const bucketLots = buckets.get(lot.bucketId) ?? []
        bucketLots.push(lot)
        buckets.set(lot.bucketId, bucketLots)
    }

    const rangeBuckets = [...buckets.entries()]
        .map<CupRangeBucket>(([id, bucketLots]) => {
            const buyQty = bucketLots.reduce((sum, lot) => sum + lot.buyQty, 0)
            const openQty = bucketLots.reduce((sum, lot) => sum + Math.max(0, lot.openQty), 0)
            const buyCost = bucketLots.reduce((sum, lot) => sum + lot.buyCost, 0)
            const sellQty = bucketLots.reduce((sum, lot) => sum + lot.sellQty, 0)
            const sellProceeds = bucketLots.reduce((sum, lot) => sum + lot.sellProceeds, 0)
            const realizedPnl = bucketLots.reduce((sum, lot) => sum + lot.realizedPnl, 0)
            const openCost = bucketLots.reduce((sum, lot) => sum + lot.entryPrice * Math.max(0, lot.openQty), 0)
            const unrealizedPnl = openQty > EPSILON ? openQty * markPrice - openCost : 0
            const totalPnl = realizedPnl + unrealizedPnl
            const avgBuyPrice = openQty > EPSILON
                ? openCost / openQty
                : buyQty > EPSILON
                    ? buyCost / buyQty
                    : 0
            const breakEvenPrice = openQty > EPSILON ? Math.max(0, (buyCost - sellProceeds) / openQty) : 0
            const distanceToBreakEvenPct = breakEvenPrice > EPSILON ? (markPrice - breakEvenPrice) / breakEvenPrice * PERCENT_BASE : 0
            const returnedCapitalPct = buyCost > EPSILON ? sellProceeds / buyCost * PERCENT_BASE : 0
            const rows = sortCupRows(bucketLots.flatMap(lot => lot.rows))
            const coverageQty = bucketLots.reduce((sum, lot) => sum + lot.coverageQty, 0)
            const missingQty = rows.filter(row => row.kind === 'missing').reduce((sum, row) => sum + row.qty, 0)
            const hasOrphan = rows.some(row => row.kind === 'orphan')
            const hasMissing = missingQty > EPSILON
            const status: CupRangeStatus = hasOrphan
                ? CUP_RANGE_STATUS.ORPHAN
                : hasMissing
                    ? CUP_RANGE_STATUS.MISSING
                    : openQty <= EPSILON
                        ? CUP_RANGE_STATUS.CLOSED
                        : breakEvenPrice <= EPSILON
                            ? CUP_RANGE_STATUS.PAID
                            : markPrice >= breakEvenPrice
                                ? CUP_RANGE_STATUS.READY
                                : CUP_RANGE_STATUS.AVG

            return {
                id,
                label: bucketLots[0]?.bucketLabel ?? id,
                fromTimestamp: Math.min(...bucketLots.map(lot => lot.bucketFromTimestamp)),
                toTimestamp: Math.max(...bucketLots.map(lot => lot.bucketToTimestamp)),
                buyQty,
                openQty,
                buyCost,
                sellQty,
                sellProceeds,
                realizedPnl,
                unrealizedPnl,
                totalPnl,
                currentExitPnl: unrealizedPnl,
                avgBuyPrice,
                breakEvenPrice,
                distanceToBreakEvenPct,
                returnedCapitalPct,
                coveragePct: openQty > EPSILON ? Math.min(PERCENT_BASE, coverageQty / openQty * PERCENT_BASE) : PERCENT_BASE,
                missingQty,
                realOrderCount: rows.filter(row => row.kind === 'real').length,
                virtualOrderCount: rows.filter(row => row.kind === 'virtual').length,
                filledSellCount: rows.filter(row => row.kind === 'filled').length,
                status,
                rows,
            }
        })

    if (orphanRows.length > 0) {
        const sortedOrphanRows = sortCupRows(orphanRows)
        const orphanQty = sortedOrphanRows.reduce((sum, row) => sum + row.qty, 0)
        const timestamps = sortedOrphanRows.map(row => row.createdAt)

        rangeBuckets.push({
            id: ORPHAN_BUCKET_ID,
            label: 'Orphan',
            fromTimestamp: Math.min(...timestamps),
            toTimestamp: Math.max(...timestamps),
            buyQty: 0,
            openQty: orphanQty,
            buyCost: 0,
            sellQty: 0,
            sellProceeds: 0,
            realizedPnl: 0,
            unrealizedPnl: 0,
            totalPnl: 0,
            currentExitPnl: 0,
            avgBuyPrice: 0,
            breakEvenPrice: 0,
            distanceToBreakEvenPct: 0,
            returnedCapitalPct: 0,
            coveragePct: 0,
            missingQty: 0,
            realOrderCount: sortedOrphanRows.filter(row => row.id.startsWith('orphan-real-')).length,
            virtualOrderCount: sortedOrphanRows.filter(row => row.id.startsWith('orphan-virtual-')).length,
            filledSellCount: 0,
            status: CUP_RANGE_STATUS.ORPHAN,
            rows: sortedOrphanRows,
        })
    }

    return rangeBuckets.sort((a, b) => {
        if (a.id === ORPHAN_BUCKET_ID) return -1
        if (b.id === ORPHAN_BUCKET_ID) return 1
        return b.toTimestamp - a.toTimestamp || b.id.localeCompare(a.id)
    })
}
