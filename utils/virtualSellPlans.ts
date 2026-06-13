import {
    BACKTEST_SETTINGS_LIMITS,
    DEFAULT_BACKTEST_SETTINGS,
    PERCENT_BASE
} from '~/utils/analysisConfig'

export const VIRTUAL_SELL_PLAN_STORAGE_KEY = 'grid_trailing_backtest_settings'
export const VIRTUAL_SELL_PLAN_SUPPRESSION_STORAGE_KEY = 'trading_virtual_sell_plan_suppressed_qty'

export const VIRTUAL_SELL_PLAN_DEFAULTS = DEFAULT_BACKTEST_SETTINGS

export const VIRTUAL_SELL_PLAN_QTY_EPSILON = 1e-12

export const VIRTUAL_SELL_ORDER_STATUS = {
    READY_TP: 'Ready TP',
    SELL_SIGNAL: 'Sell Signal',
    TRACKING: 'Tracking',
    WAITING: 'Waiting',
} as const

export interface SellStrategySettings {
    profitPct: number
    trailPct: number
    splitFixedSellPct?: number
}

interface TradeLike {
    id: string
    orderId?: string
    type: string
    price: number
    qty: number
    timestamp: number
}

interface VirtualOrderLike {
    id: string
    qty: number
    virtual?: {
        strategy: 'trailing-sell' | 'fixed-tp-sell'
        sourceOrderId?: string
        entryPrice: number
        createdAt: number
    }
}

export interface VirtualSellPlanOrderLike extends Partial<VirtualOrderLike> {
    id: string
}

export interface OpenBuyLot {
    sourceOrderId: string
    entryPrice: number
    qty: number
    timestamp: number
}

export interface VirtualSellPlanLeg {
    id: string
    kind: 'fixed-tp' | 'trailing'
    qty: number
}

export interface VirtualSellPlanSource {
    sourceOrderId: string
    entryPrice: number
    qty: number
    createdAt: number
}

export interface VirtualSellPlanDiagnosticLot {
    sourceOrderId: string
    entryPrice: number
    qty: number
    timestamp: number
    activationPrice: number
    expectedLegIds: string[]
    existingLegIds: string[]
    missingLegIds: string[]
}

export type VirtualSellPlanDiagnosticsStatus = 'blocked' | 'ready' | 'orphaned' | 'synced'

export interface VirtualSellPlanDiagnostics {
    pair: string
    status: VirtualSellPlanDiagnosticsStatus
    headline: string
    details: string[]
    openLotCount: number
    plannedLegCount: number
    existingLegCount: number
    missingLegCount: number
    orphanedLegCount: number
    orphanedSourceCount: number
    orphanedOrderIds: string[]
    createdCount: number
    lots: VirtualSellPlanDiagnosticLot[]
}

export const clampPercent = (value: number, min: number, max: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback
    return Math.min(max, Math.max(min, value))
}

export const getSellStrategySettings = (
    pair: string,
    settingsByPair: Record<string, SellStrategySettings> = {},
    overrides: Partial<SellStrategySettings> = {}
): SellStrategySettings => {
    const pairSettings = settingsByPair[pair]

    return {
        profitPct: clampPercent(
            overrides.profitPct ?? pairSettings?.profitPct ?? VIRTUAL_SELL_PLAN_DEFAULTS.profitPct,
            BACKTEST_SETTINGS_LIMITS.minPct,
            BACKTEST_SETTINGS_LIMITS.maxPct,
            VIRTUAL_SELL_PLAN_DEFAULTS.profitPct
        ),
        trailPct: clampPercent(
            overrides.trailPct ?? pairSettings?.trailPct ?? VIRTUAL_SELL_PLAN_DEFAULTS.trailPct,
            BACKTEST_SETTINGS_LIMITS.minPct,
            BACKTEST_SETTINGS_LIMITS.maxPct,
            VIRTUAL_SELL_PLAN_DEFAULTS.trailPct
        ),
        splitFixedSellPct: clampPercent(
            overrides.splitFixedSellPct ?? pairSettings?.splitFixedSellPct ?? VIRTUAL_SELL_PLAN_DEFAULTS.splitFixedSellPct,
            BACKTEST_SETTINGS_LIMITS.minSplitPct,
            BACKTEST_SETTINGS_LIMITS.maxSplitPct,
            VIRTUAL_SELL_PLAN_DEFAULTS.splitFixedSellPct
        ),
    }
}

export const getVirtualSellPlanOrderSourceId = (orderId: string) => `order-${orderId}`

export const getLegacyVirtualSellPlanOrderSourceId = (sourceOrderId: string) => {
    return sourceOrderId.startsWith('order-') ? sourceOrderId.slice('order-'.length) : undefined
}

export const getTradeSourceOrderId = (trade: TradeLike) => {
    return trade.orderId ? getVirtualSellPlanOrderSourceId(trade.orderId) : `exec-${trade.id}`
}

export const getOpenBuyLots = (trades: TradeLike[]): OpenBuyLot[] => {
    const lots: OpenBuyLot[] = []
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp)

    for (const trade of sortedTrades) {
        if (!Number.isFinite(trade.qty) || trade.qty <= 0 || trade.price <= 0) continue

        if (trade.type === 'BUY') {
            const sourceOrderId = getTradeSourceOrderId(trade)
            const existingLot = lots.find(lot => lot.sourceOrderId === sourceOrderId)

            if (existingLot) {
                const nextQty = existingLot.qty + trade.qty
                existingLot.entryPrice = (existingLot.entryPrice * existingLot.qty + trade.price * trade.qty) / nextQty
                existingLot.qty = nextQty
                existingLot.timestamp = Math.min(existingLot.timestamp, trade.timestamp)
            } else {
                lots.push({
                    sourceOrderId,
                    entryPrice: trade.price,
                    qty: trade.qty,
                    timestamp: trade.timestamp,
                })
            }
            continue
        }

        if (trade.type !== 'SELL') continue

        let remainingSellQty = trade.qty
        while (remainingSellQty > 0 && lots.length > 0) {
            const lot = lots[0]
            if (!lot) break

            const consumedQty = Math.min(lot.qty, remainingSellQty)
            lot.qty -= consumedQty
            remainingSellQty -= consumedQty

            if (lot.qty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) {
                lots.shift()
            }
        }
    }

    return lots.filter(lot => lot.qty > VIRTUAL_SELL_PLAN_QTY_EPSILON)
}

export const getVirtualSellPlanLegs = (
    sourceOrderId: string,
    qty: number,
    splitFixedSellPct: number
): VirtualSellPlanLeg[] => {
    const fixedQty = qty * (splitFixedSellPct / PERCENT_BASE)
    const trailingQty = qty - fixedQty
    const legs: VirtualSellPlanLeg[] = []

    if (fixedQty > VIRTUAL_SELL_PLAN_QTY_EPSILON) {
        legs.push({
            id: `tp-sell-${sourceOrderId}`,
            kind: 'fixed-tp',
            qty: fixedQty,
        })
    }

    if (trailingQty > VIRTUAL_SELL_PLAN_QTY_EPSILON) {
        legs.push({
            id: `trail-sell-${sourceOrderId}`,
            kind: 'trailing',
            qty: trailingQty,
        })
    }

    return legs
}

export const applyVirtualSellPlanSuppression = (plannedQty: number, suppressedQty = 0) => {
    if (!Number.isFinite(plannedQty) || plannedQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return 0
    if (!Number.isFinite(suppressedQty) || suppressedQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return plannedQty

    return Math.max(0, plannedQty - suppressedQty)
}

export const getVirtualSellPlanSourcesFromOrders = (orders: VirtualOrderLike[]): VirtualSellPlanSource[] => {
    const sourcesById = new Map<string, VirtualSellPlanSource>()

    for (const order of orders) {
        const virtual = order.virtual
        if (!virtual?.sourceOrderId) continue
        if (virtual.strategy !== 'fixed-tp-sell' && virtual.strategy !== 'trailing-sell') continue
        if (!Number.isFinite(order.qty) || order.qty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) continue
        if (!Number.isFinite(virtual.entryPrice) || virtual.entryPrice <= 0) continue

        const existing = sourcesById.get(virtual.sourceOrderId)
        if (existing) {
            existing.qty += order.qty
            existing.createdAt = Math.min(existing.createdAt, virtual.createdAt)
            continue
        }

        sourcesById.set(virtual.sourceOrderId, {
            sourceOrderId: virtual.sourceOrderId,
            entryPrice: virtual.entryPrice,
            qty: order.qty,
            createdAt: virtual.createdAt,
        })
    }

    return [...sourcesById.values()].sort((a, b) => a.createdAt - b.createdAt)
}

export const getOrphanedVirtualSellPlanOrderIds = (orders: VirtualSellPlanOrderLike[], openLots: OpenBuyLot[]) => {
    const openSourceIds = new Set(openLots.map(lot => lot.sourceOrderId))

    return orders
        .filter((order) => {
            const virtual = order.virtual
            if (!virtual?.sourceOrderId) return false
            if (virtual.strategy !== 'fixed-tp-sell' && virtual.strategy !== 'trailing-sell') return false
            return !openSourceIds.has(virtual.sourceOrderId)
        })
        .map(order => order.id)
}

export const restoreVirtualSellPlanOrders = <T extends { id: string }>(
    currentOrders: T[],
    snapshotOrders: T[]
) => {
    const existingIds = new Set(currentOrders.map(order => order.id))
    const restoredOrders = snapshotOrders.filter(order => !existingIds.has(order.id))

    return {
        orders: [...restoredOrders, ...currentOrders],
        restoredCount: restoredOrders.length,
    }
}

export const diagnoseVirtualSellPlans = ({
    pair,
    trades,
    orders,
    settingsByPair = {},
    settings,
    createdCount = 0,
}: {
    pair: string
    trades: TradeLike[]
    orders: VirtualSellPlanOrderLike[]
    settingsByPair?: Record<string, SellStrategySettings>
    settings?: Partial<SellStrategySettings>
    currentPrice?: number
    createdCount?: number
}): VirtualSellPlanDiagnostics => {
    const normalizedPair = pair.trim()
    const blocked = (headline: string, details: string[]): VirtualSellPlanDiagnostics => ({
        pair: normalizedPair,
        status: 'blocked',
        headline,
        details,
        openLotCount: 0,
        plannedLegCount: 0,
        existingLegCount: 0,
        missingLegCount: 0,
        orphanedLegCount: 0,
        orphanedSourceCount: 0,
        orphanedOrderIds: [],
        createdCount,
        lots: [],
    })

    if (!normalizedPair) {
        return blocked('Пара не выбрана', ['Выбери пару перед синхронизацией virtual sell plan.'])
    }

    if (trades.length === 0) {
        return blocked('История сделок не загружена', ['Загрузи исполненные сделки: виртуальные продажи строятся из открытых лотов покупки.'])
    }

    const openLots = getOpenBuyLots(trades)
    const orphanedOrderIds = getOrphanedVirtualSellPlanOrderIds(orders, openLots)
    const orphanedSourceCount = new Set(
        orders
            .filter(order => orphanedOrderIds.includes(order.id))
            .map(order => order.virtual?.sourceOrderId)
            .filter(Boolean)
    ).size

    if (openLots.length === 0) {
        if (orphanedOrderIds.length > 0) {
            return {
                pair: normalizedPair,
                status: 'orphaned',
                headline: `Лишних частей продажи: ${orphanedOrderIds.length}`,
                details: [
                    'В загруженной истории нет открытых лотов покупки, но локальные виртуальные ордера продажи все еще ссылаются на закрытые или отсутствующие источники.',
                    'Перед очисткой проверь фильтр времени: старые покупки могут быть вне загруженного окна.',
                ],
                openLotCount: 0,
                plannedLegCount: 0,
                existingLegCount: 0,
                missingLegCount: 0,
                orphanedLegCount: orphanedOrderIds.length,
                orphanedSourceCount,
                orphanedOrderIds,
                createdCount,
                lots: [],
            }
        }

        return blocked('Нет открытых лотов покупки', ['Все загруженные покупки уже закрыты продажами, поэтому планировать продажи нечего.'])
    }

    const activeSettings = getSellStrategySettings(normalizedPair, settingsByPair, settings)
    const orderIds = new Set(orders.map(order => order.id))
    const lots = openLots.map((lot) => {
        const expectedLegs = getVirtualSellPlanLegs(lot.sourceOrderId, lot.qty, activeSettings.splitFixedSellPct ?? 0)
        const expectedLegIds = expectedLegs.map(leg => leg.id)
        const existingLegIds = expectedLegIds.filter(id => orderIds.has(id))
        const missingLegIds = expectedLegIds.filter(id => !orderIds.has(id))

        return {
            sourceOrderId: lot.sourceOrderId,
            entryPrice: lot.entryPrice,
            qty: lot.qty,
            timestamp: lot.timestamp,
            activationPrice: lot.entryPrice * (1 + activeSettings.profitPct / PERCENT_BASE),
            expectedLegIds,
            existingLegIds,
            missingLegIds,
        }
    })
    const plannedLegCount = lots.reduce((sum, lot) => sum + lot.expectedLegIds.length, 0)
    const existingLegCount = lots.reduce((sum, lot) => sum + lot.existingLegIds.length, 0)
    const missingLegCount = lots.reduce((sum, lot) => sum + lot.missingLegIds.length, 0)
    const details = [
        `${openLots.length} открытых лотов покупки, ожидаемых частей продажи: ${plannedLegCount}.`,
        `${activeSettings.splitFixedSellPct ?? 0}% фиксированный TP / ${PERCENT_BASE - (activeSettings.splitFixedSellPct ?? 0)}% трейлинг, +${activeSettings.profitPct}% TP, -${activeSettings.trailPct}% трейлинг.`,
    ]

    if (createdCount > 0) {
        details.push(`${createdCount} лотов созданы или завершены во время последней синхронизации.`)
    }

    if (orphanedOrderIds.length > 0) {
        details.push(`${orphanedOrderIds.length} лишних частей продажи ссылаются на источники покупки, которых нет среди открытых лотов в загруженной истории.`)
    }

    if (orphanedOrderIds.length > 0) {
        return {
            pair: normalizedPair,
            status: 'orphaned',
            headline: `Лишних частей продажи: ${orphanedOrderIds.length}`,
            details,
            openLotCount: openLots.length,
            plannedLegCount,
            existingLegCount,
            missingLegCount,
            orphanedLegCount: orphanedOrderIds.length,
            orphanedSourceCount,
            orphanedOrderIds,
            createdCount,
            lots,
        }
    }

    if (missingLegCount > 0) {
        return {
            pair: normalizedPair,
            status: 'ready',
            headline: `Не хватает частей продажи в плане: ${missingLegCount}`,
            details,
            openLotCount: openLots.length,
            plannedLegCount,
            existingLegCount,
            missingLegCount,
            orphanedLegCount: 0,
            orphanedSourceCount: 0,
            orphanedOrderIds: [],
            createdCount,
            lots,
        }
    }

    return {
        pair: normalizedPair,
        status: 'synced',
        headline: 'Virtual sell plan синхронизирован',
        details,
        openLotCount: openLots.length,
        plannedLegCount,
        existingLegCount,
        missingLegCount,
        orphanedLegCount: 0,
        orphanedSourceCount: 0,
        orphanedOrderIds: [],
        createdCount,
        lots,
    }
}
