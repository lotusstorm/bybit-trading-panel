import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import type { OrderData, TradeData } from '~/types'
import { PERCENT_BASE } from '~/utils/analysisConfig'
import { OrderSide } from '~/utils/constants'
import {
    applyVirtualSellPlanSuppression,
    diagnoseVirtualSellPlans,
    getOpenBuyLots,
    getOrphanedVirtualSellPlanOrderIds,
    getSellStrategySettings,
    getLegacyVirtualSellPlanOrderSourceId,
    getVirtualSellPlanLegs,
    getVirtualSellPlanSourcesFromOrders,
    restoreVirtualSellPlanOrders,
    VIRTUAL_SELL_PLAN_DEFAULTS,
    VIRTUAL_SELL_PLAN_QTY_EPSILON,
    VIRTUAL_SELL_PLAN_SUPPRESSION_STORAGE_KEY,
    VIRTUAL_SELL_PLAN_STORAGE_KEY,
    VIRTUAL_SELL_ORDER_STATUS,
    type SellStrategySettings,
    type VirtualSellPlanDiagnostics,
} from '~/utils/virtualSellPlans'

type SellPlanCleanupSnapshot = {
    cleanedAt: number
    orders: OrderData[]
}

type SyncSellPlansFromTradesOptions = {
    entryPriceBySourceOrderId?: Record<string, number>
}

export const useVirtualOrdersStore = defineStore('virtualOrders', () => {
    const orders = useLocalStorage<Record<string, OrderData[]>>('trading_virtual_orders', {})
    const sellStrategySettings = useLocalStorage<Record<string, SellStrategySettings>>(VIRTUAL_SELL_PLAN_STORAGE_KEY, {})
    const sellPlanSuppressedQty = useLocalStorage<Record<string, Record<string, number>>>(
        VIRTUAL_SELL_PLAN_SUPPRESSION_STORAGE_KEY,
        {}
    )
    const sellPlanSuppressedRows = useLocalStorage<Record<string, Record<string, number>>>(
        'trading_virtual_sell_plan_suppressed_rows',
        {}
    )
    const sellPlanDiagnostics = ref<Record<string, VirtualSellPlanDiagnostics>>({})
    const sellPlanTradeHistory = ref<Record<string, TradeData[]>>({})
    const sellPlanSyncState = ref<Record<string, {
        syncedAt: number
        tradeCount: number
        createdCount: number
        rebuiltCount: number
        source: 'history' | 'settings' | 'manual'
        status: VirtualSellPlanDiagnostics['status']
    }>>({})
    const orphanCleanupHistory = useLocalStorage<Record<string, SellPlanCleanupSnapshot>>(
        'trading_virtual_sell_orphan_cleanup_history',
        {}
    )

    const defaultOrder: OrderData = {
        id: Math.random().toString(),
        type: OrderSide.BUY,
        price: 0,
        qty: 0,
        estProfit: 0,
    }

    const getOrdersForPair = (pair: string) => {
        if (!orders.value[pair]) {
            orders.value[pair] = [{ ...defaultOrder, id: Math.random().toString() }]
        }
        return orders.value[pair]
    }

    const addOrder = (pair: string, order: OrderData) => {
        if (!orders.value[pair]) {
            orders.value[pair] = []
        }
        orders.value[pair].unshift(order)
    }

    const upsertOrder = (pair: string, order: OrderData) => {
        if (!orders.value[pair]) {
            orders.value[pair] = []
        }

        const existingIndex = orders.value[pair].findIndex(o => o.id === order.id)
        if (existingIndex >= 0) {
            orders.value[pair][existingIndex] = order
            return
        }

        orders.value[pair].unshift(order)
    }

    const patchOrder = (pair: string, id: string, patch: Partial<OrderData>) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            Object.assign(order, patch)
        }
    }

    const removeOrder = (pair: string, id: string) => {
        if (orders.value[pair]) {
            orders.value[pair] = orders.value[pair].filter(o => o.id !== id)
        }
    }

    const getSuppressedQty = (pair: string, id: string) => {
        return sellPlanSuppressedQty.value[pair]?.[id] ?? 0
    }

    const setSuppressedQty = (pair: string, id: string, qty: number) => {
        const currentPairSuppressed = sellPlanSuppressedQty.value[pair] ?? {}
        let pairSuppressed: Record<string, number>

        if (qty > VIRTUAL_SELL_PLAN_QTY_EPSILON) {
            pairSuppressed = {
                ...currentPairSuppressed,
                [id]: qty,
            }
        } else {
            const { [id]: _removed, ...rest } = currentPairSuppressed
            pairSuppressed = rest
        }

        sellPlanSuppressedQty.value = {
            ...sellPlanSuppressedQty.value,
            [pair]: pairSuppressed,
        }
    }

    const addSuppressedQty = (pair: string, id: string, qty: number) => {
        if (!Number.isFinite(qty) || qty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return 0

        const nextQty = getSuppressedQty(pair, id) + qty
        setSuppressedQty(pair, id, nextQty)
        return nextQty
    }

    const getSuppressedRowKey = (id: string, bucketId?: string) => {
        return bucketId ? `${id}:${bucketId}` : ''
    }

    const addSuppressedRowQty = (pair: string, id: string, qty: number, bucketId?: string) => {
        const key = getSuppressedRowKey(id, bucketId)
        if (!key || !Number.isFinite(qty) || qty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return 0

        const pairRows = { ...(sellPlanSuppressedRows.value[pair] ?? {}) }
        const nextQty = (pairRows[key] ?? 0) + qty
        pairRows[key] = nextQty
        sellPlanSuppressedRows.value = {
            ...sellPlanSuppressedRows.value,
            [pair]: pairRows,
        }

        return nextQty
    }

    const clearSuppressedSellPlanSource = (pair: string, sourceOrderId: string) => {
        if (!pair || !sourceOrderId) return 0

        const ids = [`tp-sell-${sourceOrderId}`, `trail-sell-${sourceOrderId}`]
        const pairSuppressedEntries = Object.entries(sellPlanSuppressedQty.value[pair] ?? {})
        const pairSuppressedRowEntries = Object.entries(sellPlanSuppressedRows.value[pair] ?? {})
        const nextSuppressedEntries = pairSuppressedEntries.filter(([id]) => !ids.includes(id))
        const nextSuppressedRowEntries = pairSuppressedRowEntries.filter(([key]) => {
            return !ids.some(id => key.startsWith(`${id}:`))
        })
        const clearedCount = pairSuppressedEntries.length
            - nextSuppressedEntries.length
            + pairSuppressedRowEntries.length
            - nextSuppressedRowEntries.length

        if (clearedCount > 0) {
            sellPlanSuppressedQty.value = {
                ...sellPlanSuppressedQty.value,
                [pair]: Object.fromEntries(nextSuppressedEntries),
            }
            sellPlanSuppressedRows.value = {
                ...sellPlanSuppressedRows.value,
                [pair]: Object.fromEntries(nextSuppressedRowEntries),
            }
        }

        return clearedCount
    }

    const suppressVirtualOrderQty = (pair: string, id: string, qty?: number, bucketId?: string) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (!order?.virtual) {
            removeOrder(pair, id)
            return 0
        }

        const suppressedQty = Math.min(order.qty, qty ?? order.qty)
        if (!Number.isFinite(suppressedQty) || suppressedQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return 0

        addSuppressedQty(pair, id, suppressedQty)
        addSuppressedRowQty(pair, id, suppressedQty, bucketId)

        const remainingQty = order.qty - suppressedQty
        if (remainingQty > VIRTUAL_SELL_PLAN_QTY_EPSILON) {
            order.qty = remainingQty
            order.virtual = {
                ...order.virtual,
                updatedAt: Date.now(),
            }
        } else {
            removeOrder(pair, id)
        }

        return suppressedQty
    }

    const updateOrderPrice = (pair: string, id: string, price: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.price = price
            if (order.virtual) {
                const nextVirtual = {
                    ...order.virtual,
                    updatedAt: Date.now(),
                }

                if (order.virtual.strategy === 'fixed-tp-sell') {
                    nextVirtual.activationPrice = price
                    nextVirtual.highWater = price
                    nextVirtual.triggerPrice = price
                } else if (order.virtual.signal === 'waiting') {
                    nextVirtual.activationPrice = price
                    nextVirtual.highWater = price
                    nextVirtual.triggerPrice = price
                } else {
                    nextVirtual.triggerPrice = price
                }

                order.virtual = nextVirtual
            }
        }
    }

    const updateOrderQty = (pair: string, id: string, qty: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.qty = qty
        }
    }

    const cloneOrder = (order: OrderData): OrderData => ({
        ...order,
        virtual: order.virtual ? { ...order.virtual } : undefined,
    })

    const updateSellPlanDiagnostics = (
        pair: string,
        trades: TradeData[],
        createdCount = 0,
        source: 'history' | 'settings' | 'manual' = 'history',
        rebuiltCount = 0
    ) => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair,
            trades,
            orders: orders.value[pair] ?? [],
            settingsByPair: sellStrategySettings.value,
            createdCount,
        })

        sellPlanDiagnostics.value = {
            ...sellPlanDiagnostics.value,
            [pair]: diagnostics
        }
        sellPlanSyncState.value = {
            ...sellPlanSyncState.value,
            [pair]: {
                syncedAt: Date.now(),
                tradeCount: trades.length,
                createdCount,
                rebuiltCount,
                source,
                status: diagnostics.status,
            }
        }

        return diagnostics
    }

    const getExistingOrLegacyVirtualOrder = (
        pair: string,
        id: string,
        sourceOrderId: string,
        strategy: 'fixed-tp-sell' | 'trailing-sell'
    ) => {
        const existing = orders.value[pair]?.find(order => order.id === id)
        const legacySourceOrderId = getLegacyVirtualSellPlanOrderSourceId(sourceOrderId)
        const legacyId = legacySourceOrderId
            ? id.replace(sourceOrderId, legacySourceOrderId)
            : undefined
        const legacy = legacyId
            ? orders.value[pair]?.find(order => order.id === legacyId)
            : undefined

        if (existing && legacy && existing.id !== legacy.id) {
            removeOrder(pair, legacy.id)
            return existing
        }

        if (!existing && legacy?.virtual?.strategy === strategy) {
            legacy.id = id
            legacy.virtual = {
                ...legacy.virtual,
                sourceOrderId,
            }
            return legacy
        }

        return existing
    }

    const createTrailingSellFromBuy = (
        pair: string,
        input: {
            sourceOrderId: string
            entryPrice: number
            qty: number
            currentPrice?: number
            profitPct?: number
            trailPct?: number
            splitFixedSellPct?: number
        }
    ) => {
        const entryPrice = input.entryPrice
        const qty = input.qty
        if (!pair || !input.sourceOrderId || entryPrice <= 0 || qty <= 0) return false

        const {
            profitPct,
            trailPct,
            splitFixedSellPct = VIRTUAL_SELL_PLAN_DEFAULTS.splitFixedSellPct,
        } = getSellStrategySettings(pair, sellStrategySettings.value, input)
        const fixedQty = qty * (splitFixedSellPct / PERCENT_BASE)
        const trailingQty = qty - fixedQty
        const activationPrice = entryPrice * (1 + profitPct / PERCENT_BASE)
        const currentPrice = input.currentPrice && input.currentPrice > 0 ? input.currentPrice : entryPrice
        const armed = currentPrice >= activationPrice
        const highWater = armed ? Math.max(currentPrice, activationPrice) : activationPrice
        const triggerPrice = armed ? highWater * (1 - trailPct / PERCENT_BASE) : activationPrice
        const now = Date.now()
        let created = false

        if (fixedQty > 0) {
            const fixedId = `tp-sell-${input.sourceOrderId}`
            const activeFixedQty = applyVirtualSellPlanSuppression(fixedQty, getSuppressedQty(pair, fixedId))
            const existingFixed = getExistingOrLegacyVirtualOrder(
                pair,
                fixedId,
                input.sourceOrderId,
                'fixed-tp-sell'
            )

            if (activeFixedQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) {
                if (existingFixed) removeOrder(pair, fixedId)
            } else if (existingFixed?.virtual?.sourceOrderId === input.sourceOrderId && existingFixed.virtual.strategy === 'fixed-tp-sell') {
                patchOrder(pair, fixedId, {
                    price: activationPrice,
                    qty: activeFixedQty,
                    status: VIRTUAL_SELL_ORDER_STATUS.READY_TP,
                    virtual: {
                        ...existingFixed.virtual,
                        entryPrice,
                        activationPrice,
                        profitPct,
                        trailPct,
                        splitFixedSellPct,
                        highWater: activationPrice,
                        triggerPrice: activationPrice,
                        armed: true,
                        signal: 'ready',
                        updatedAt: now,
                    }
                })
            } else if (!existingFixed) {
                upsertOrder(pair, {
                    id: fixedId,
                    type: OrderSide.SELL,
                    price: activationPrice,
                    qty: activeFixedQty,
                    estProfit: 0,
                    status: VIRTUAL_SELL_ORDER_STATUS.READY_TP,
                    virtual: {
                        strategy: 'fixed-tp-sell',
                        sourceOrderId: input.sourceOrderId,
                        entryPrice,
                        activationPrice,
                        profitPct,
                        trailPct,
                        splitFixedSellPct,
                        highWater: activationPrice,
                        triggerPrice: activationPrice,
                        armed: true,
                        signal: 'ready',
                        createdAt: now,
                        updatedAt: now,
                    }
                })
                created = true
            }
        }

        if (trailingQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) return created

        const id = `trail-sell-${input.sourceOrderId}`
        const activeTrailingQty = applyVirtualSellPlanSuppression(trailingQty, getSuppressedQty(pair, id))
        const existingTrailing = getExistingOrLegacyVirtualOrder(
            pair,
            id,
            input.sourceOrderId,
            'trailing-sell'
        )

        if (activeTrailingQty <= VIRTUAL_SELL_PLAN_QTY_EPSILON) {
            if (existingTrailing) removeOrder(pair, id)
            return created
        }

        if (existingTrailing?.virtual?.sourceOrderId === input.sourceOrderId && existingTrailing.virtual.strategy === 'trailing-sell') {
            const previousVirtual = existingTrailing.virtual
            const nextArmed = previousVirtual.armed || armed
            const nextHighWater = nextArmed
                ? Math.max(previousVirtual.highWater, highWater, currentPrice, activationPrice)
                : activationPrice
            const nextTriggerPrice = nextArmed ? nextHighWater * (1 - trailPct / PERCENT_BASE) : activationPrice
            const nextSignal = !nextArmed
                ? 'waiting'
                : currentPrice <= nextTriggerPrice
                    ? 'sell-signal'
                    : 'tracking'

            patchOrder(pair, id, {
                price: nextSignal === 'sell-signal' ? currentPrice : nextTriggerPrice,
                qty: activeTrailingQty,
                status: nextSignal === 'sell-signal'
                ? VIRTUAL_SELL_ORDER_STATUS.SELL_SIGNAL
                : nextSignal === 'tracking'
                    ? VIRTUAL_SELL_ORDER_STATUS.TRACKING
                    : VIRTUAL_SELL_ORDER_STATUS.WAITING,
                virtual: {
                    ...previousVirtual,
                    entryPrice,
                    activationPrice,
                    profitPct,
                    trailPct,
                    splitFixedSellPct,
                    highWater: nextHighWater,
                    triggerPrice: nextTriggerPrice,
                    armed: nextArmed,
                    signal: nextSignal,
                    updatedAt: now,
                }
            })
            return created
        }

        if (existingTrailing) return created

        upsertOrder(pair, {
            id,
            type: OrderSide.SELL,
            price: triggerPrice,
            qty: activeTrailingQty,
            estProfit: 0,
            status: armed ? VIRTUAL_SELL_ORDER_STATUS.TRACKING : VIRTUAL_SELL_ORDER_STATUS.WAITING,
            virtual: {
                strategy: 'trailing-sell',
                sourceOrderId: input.sourceOrderId,
                entryPrice,
                activationPrice,
                profitPct,
                trailPct,
                splitFixedSellPct,
                highWater,
                triggerPrice,
                armed,
                signal: armed ? 'tracking' : 'waiting',
                createdAt: now,
                updatedAt: now,
            }
        })

        return true
    }

    const syncTrailingSellOrders = (pair: string, currentPrice: number) => {
        if (!pair || currentPrice <= 0 || !orders.value[pair]) return

        for (const order of orders.value[pair]) {
            const trailing = order.virtual
            if (!trailing || trailing.strategy !== 'trailing-sell') continue

            const armed = trailing.armed || currentPrice >= trailing.activationPrice
            const highWater = armed ? Math.max(trailing.highWater, currentPrice, trailing.activationPrice) : trailing.highWater
            const triggerPrice = armed ? highWater * (1 - trailing.trailPct / PERCENT_BASE) : trailing.activationPrice
            const signal = !armed
                ? 'waiting'
                : currentPrice <= triggerPrice
                    ? 'sell-signal'
                    : 'tracking'

            order.price = signal === 'sell-signal' ? currentPrice : triggerPrice
            order.status = signal === 'sell-signal'
                ? VIRTUAL_SELL_ORDER_STATUS.SELL_SIGNAL
                : signal === 'tracking'
                    ? VIRTUAL_SELL_ORDER_STATUS.TRACKING
                    : VIRTUAL_SELL_ORDER_STATUS.WAITING
            order.virtual = {
                ...trailing,
                armed,
                highWater,
                triggerPrice,
                signal,
                updatedAt: Date.now(),
            }
        }
    }

    const rebuildExistingSellPlan = (pair: string, currentPrice?: number) => {
        const pairOrders = orders.value[pair]
        if (!pair || !pairOrders) return 0

        const cachedTrades = sellPlanTradeHistory.value[pair] ?? []
        const openSourceIds = cachedTrades.length > 0
            ? new Set(getOpenBuyLots(cachedTrades).map(lot => lot.sourceOrderId))
            : undefined
        const sources = getVirtualSellPlanSourcesFromOrders(pairOrders).filter((source) => {
            return !openSourceIds || openSourceIds.has(source.sourceOrderId)
        })
        if (sources.length === 0) return 0

        const settings = getSellStrategySettings(pair, sellStrategySettings.value)
        let rebuiltCount = 0

        for (const source of sources) {
            const expectedIds = new Set(
                getVirtualSellPlanLegs(source.sourceOrderId, source.qty, settings.splitFixedSellPct ?? 0).map(leg => leg.id)
            )
            const obsoleteLegs = [...(orders.value[pair] ?? [])].filter((order) => {
                return order.virtual?.sourceOrderId === source.sourceOrderId
                    && (order.virtual.strategy === 'fixed-tp-sell' || order.virtual.strategy === 'trailing-sell')
                    && !expectedIds.has(order.id)
            })

            for (const order of obsoleteLegs) {
                removeOrder(pair, order.id)
            }

            createTrailingSellFromBuy(pair, {
                sourceOrderId: source.sourceOrderId,
                entryPrice: source.entryPrice,
                qty: source.qty,
                currentPrice,
                ...settings,
            })
            rebuiltCount += 1
        }

        if (currentPrice && currentPrice > 0) {
            syncTrailingSellOrders(pair, currentPrice)
        }

        if (cachedTrades.length > 0) {
            updateSellPlanDiagnostics(pair, cachedTrades, 0, 'settings', rebuiltCount)
        }

        return rebuiltCount
    }

    const syncSellPlansFromTrades = (
        pair: string,
        trades: TradeData[],
        currentPrice?: number,
        options: SyncSellPlansFromTradesOptions = {}
    ) => {
        if (!pair) return 0

        sellPlanTradeHistory.value = {
            ...sellPlanTradeHistory.value,
            [pair]: [...trades],
        }

        if (trades.length === 0) {
            updateSellPlanDiagnostics(pair, trades)
            return 0
        }

        const openBuyLots = getOpenBuyLots(trades)
        let createdCount = 0

        for (const lot of openBuyLots) {
            const planEntryPrice = options.entryPriceBySourceOrderId?.[lot.sourceOrderId]
            const created = createTrailingSellFromBuy(pair, {
                sourceOrderId: lot.sourceOrderId,
                entryPrice: planEntryPrice && planEntryPrice > 0 ? planEntryPrice : lot.entryPrice,
                qty: lot.qty,
                currentPrice,
            })

            if (created) createdCount += 1
        }

        if (currentPrice && currentPrice > 0) {
            syncTrailingSellOrders(pair, currentPrice)
        }

        updateSellPlanDiagnostics(pair, trades, createdCount)

        return createdCount
    }

    const resyncSellPlansFromCache = (pair: string, currentPrice?: number) => {
        const trades = sellPlanTradeHistory.value[pair]
        if (!pair || !trades) {
            return 0
        }

        return syncSellPlansFromTrades(pair, trades, currentPrice)
    }

    const cleanOrphanedSellPlanOrders = (pair: string) => {
        const trades = sellPlanTradeHistory.value[pair]
        if (!pair || !trades) return 0

        const openLots = getOpenBuyLots(trades)
        const orphanedOrderIds = getOrphanedVirtualSellPlanOrderIds(orders.value[pair] ?? [], openLots)
        const orphanedOrderIdSet = new Set(orphanedOrderIds)
        const orphanedOrders = (orders.value[pair] ?? [])
            .filter(order => orphanedOrderIdSet.has(order.id))
            .map(cloneOrder)

        if (orphanedOrders.length === 0) {
            updateSellPlanDiagnostics(pair, trades, 0, 'manual')
            return 0
        }

        orphanCleanupHistory.value = {
            ...orphanCleanupHistory.value,
            [pair]: {
                cleanedAt: Date.now(),
                orders: orphanedOrders,
            }
        }

        for (const id of orphanedOrderIds) {
            removeOrder(pair, id)
        }

        updateSellPlanDiagnostics(pair, trades, 0, 'manual')
        return orphanedOrderIds.length
    }

    const restoreLastOrphanCleanup = (pair: string) => {
        const snapshot = orphanCleanupHistory.value[pair]
        if (!pair || !snapshot) return 0

        const restored = restoreVirtualSellPlanOrders(
            orders.value[pair] ?? [],
            snapshot.orders.map(cloneOrder)
        )

        if (restored.restoredCount > 0) {
            orders.value[pair] = restored.orders
        }

        const { [pair]: _restored, ...rest } = orphanCleanupHistory.value
        orphanCleanupHistory.value = rest

        const trades = sellPlanTradeHistory.value[pair]
        if (trades) {
            updateSellPlanDiagnostics(pair, trades, 0, 'manual')
        }

        return restored.restoredCount
    }

    const hasSellPlanTradeHistory = (pair: string) => {
        return (sellPlanTradeHistory.value[pair]?.length ?? 0) > 0
    }

    const getSellPlanDiagnostics = (pair: string) => {
        return sellPlanDiagnostics.value[pair]
    }

    const getSellPlanSyncState = (pair: string) => {
        return sellPlanSyncState.value[pair]
    }

    const getLastOrphanCleanup = (pair: string) => {
        return orphanCleanupHistory.value[pair]
    }

    return {
        orders,
        sellPlanDiagnostics,
        sellPlanSyncState,
        sellPlanTradeHistory,
        orphanCleanupHistory,
        sellPlanSuppressedQty,
        sellPlanSuppressedRows,
        getOrdersForPair,
        addOrder,
        upsertOrder,
        patchOrder,
        removeOrder,
        suppressVirtualOrderQty,
        clearSuppressedSellPlanSource,
        updateOrderPrice,
        updateOrderQty,
        createTrailingSellFromBuy,
        rebuildExistingSellPlan,
        syncTrailingSellOrders,
        syncSellPlansFromTrades,
        resyncSellPlansFromCache,
        cleanOrphanedSellPlanOrders,
        restoreLastOrphanCleanup,
        hasSellPlanTradeHistory,
        getSellPlanDiagnostics,
        getSellPlanSyncState,
        getLastOrphanCleanup,
        defaultOrder
    }
})
