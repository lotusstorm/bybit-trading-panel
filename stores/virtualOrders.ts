import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import type { OrderData, TradeData } from '~/types'
import { OrderSide } from '~/utils/constants'

const DEFAULT_PROFIT_PCT = 3
const DEFAULT_TRAIL_PCT = 2
const DEFAULT_SPLIT_FIXED_SELL_PCT = 50

interface SellStrategySettings {
    profitPct: number
    trailPct: number
    splitFixedSellPct?: number
}

interface OpenBuyLot {
    sourceOrderId: string
    entryPrice: number
    qty: number
    timestamp: number
}

const clampPct = (value: number, min: number, max: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback
    return Math.min(max, Math.max(min, value))
}

const getOpenBuyLots = (trades: TradeData[]): OpenBuyLot[] => {
    const lots: OpenBuyLot[] = []
    const sortedTrades = [...trades].sort((a, b) => a.timestamp - b.timestamp)

    for (const trade of sortedTrades) {
        if (!Number.isFinite(trade.qty) || trade.qty <= 0 || trade.price <= 0) continue

        if (trade.type === OrderSide.BUY) {
            lots.push({
                sourceOrderId: `exec-${trade.id}`,
                entryPrice: trade.price,
                qty: trade.qty,
                timestamp: trade.timestamp,
            })
            continue
        }

        let remainingSellQty = trade.qty
        while (remainingSellQty > 0 && lots.length > 0) {
            const lot = lots[0]
            if (!lot) break
            const consumedQty = Math.min(lot.qty, remainingSellQty)
            lot.qty -= consumedQty
            remainingSellQty -= consumedQty

            if (lot.qty <= 1e-12) {
                lots.shift()
            }
        }
    }

    return lots.filter(lot => lot.qty > 1e-12)
}

export const useVirtualOrdersStore = defineStore('virtualOrders', () => {
    const orders = useLocalStorage<Record<string, OrderData[]>>('trading_virtual_orders', {})
    const sellStrategySettings = useLocalStorage<Record<string, SellStrategySettings>>('grid_trailing_backtest_settings', {})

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

    const updateOrderPrice = (pair: string, id: string, price: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.price = price
        }
    }

    const updateOrderQty = (pair: string, id: string, qty: number) => {
        const order = orders.value[pair]?.find(o => o.id === id)
        if (order) {
            order.qty = qty
        }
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

        const pairSettings = sellStrategySettings.value[pair]
        const profitPct = clampPct(input.profitPct ?? pairSettings?.profitPct ?? DEFAULT_PROFIT_PCT, 0.5, 20, DEFAULT_PROFIT_PCT)
        const trailPct = clampPct(input.trailPct ?? pairSettings?.trailPct ?? DEFAULT_TRAIL_PCT, 0.5, 20, DEFAULT_TRAIL_PCT)
        const splitFixedSellPct = clampPct(
            input.splitFixedSellPct ?? pairSettings?.splitFixedSellPct ?? DEFAULT_SPLIT_FIXED_SELL_PCT,
            0,
            100,
            DEFAULT_SPLIT_FIXED_SELL_PCT
        )
        const fixedQty = qty * (splitFixedSellPct / 100)
        const trailingQty = qty - fixedQty
        const activationPrice = entryPrice * (1 + profitPct / 100)
        const currentPrice = input.currentPrice && input.currentPrice > 0 ? input.currentPrice : entryPrice
        const armed = currentPrice >= activationPrice
        const highWater = armed ? Math.max(currentPrice, activationPrice) : activationPrice
        const triggerPrice = armed ? highWater * (1 - trailPct / 100) : activationPrice
        const now = Date.now()
        let created = false

        if (fixedQty > 0) {
            const fixedId = `tp-sell-${input.sourceOrderId}`
            if (!orders.value[pair]?.some(order => order.id === fixedId)) {
                upsertOrder(pair, {
                    id: fixedId,
                    type: OrderSide.SELL,
                    price: activationPrice,
                    qty: fixedQty,
                    estProfit: 0,
                    status: 'Ready TP',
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

        if (trailingQty <= 0) return created

        const id = `trail-sell-${input.sourceOrderId}`
        if (orders.value[pair]?.some(order => order.id === id)) return created

        upsertOrder(pair, {
            id,
            type: OrderSide.SELL,
            price: triggerPrice,
            qty: trailingQty,
            estProfit: 0,
            status: armed ? 'Tracking' : 'Waiting',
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
            const triggerPrice = armed ? highWater * (1 - trailing.trailPct / 100) : trailing.activationPrice
            const signal = !armed
                ? 'waiting'
                : currentPrice <= triggerPrice
                    ? 'sell-signal'
                    : 'tracking'

            order.price = signal === 'sell-signal' ? currentPrice : triggerPrice
            order.status = signal === 'sell-signal'
                ? 'Sell Signal'
                : signal === 'tracking'
                    ? 'Tracking'
                    : 'Waiting'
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

    const syncSellPlansFromTrades = (pair: string, trades: TradeData[], currentPrice?: number) => {
        if (!pair || trades.length === 0) return 0

        const openBuyLots = getOpenBuyLots(trades)
        let createdCount = 0

        for (const lot of openBuyLots) {
            const created = createTrailingSellFromBuy(pair, {
                sourceOrderId: lot.sourceOrderId,
                entryPrice: lot.entryPrice,
                qty: lot.qty,
                currentPrice,
            })

            if (created) createdCount += 1
        }

        if (currentPrice && currentPrice > 0) {
            syncTrailingSellOrders(pair, currentPrice)
        }

        return createdCount
    }

    return {
        orders,
        getOrdersForPair,
        addOrder,
        upsertOrder,
        patchOrder,
        removeOrder,
        updateOrderPrice,
        updateOrderQty,
        createTrailingSellFromBuy,
        syncTrailingSellOrders,
        syncSellPlansFromTrades,
        defaultOrder
    }
})
