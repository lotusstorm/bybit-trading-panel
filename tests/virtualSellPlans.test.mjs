import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
    applyVirtualSellPlanSuppression,
    diagnoseVirtualSellPlans,
    getLegacyVirtualSellPlanOrderSourceId,
    getOrphanedVirtualSellPlanOrderIds,
    getOpenBuyLots,
    getSellStrategySettings,
    getTradeSourceOrderId,
    getVirtualSellPlanLegs,
    getVirtualSellPlanOrderSourceId,
    getVirtualSellPlanSourcesFromOrders,
    restoreVirtualSellPlanOrders,
} from '../utils/virtualSellPlans.ts'

const buy = (id, price, qty, timestamp, orderId) => ({
    id,
    orderId,
    type: 'BUY',
    price,
    qty,
    timestamp,
})

const sell = (id, price, qty, timestamp) => ({
    id,
    type: 'SELL',
    price,
    qty,
    timestamp,
})

describe('virtual sell plan lots', () => {
    it('keeps FIFO open buy lots after partial sells', () => {
        const lots = getOpenBuyLots([
            buy('a', 100, 1, 1),
            buy('b', 90, 1, 2),
            sell('s', 120, 1.5, 3),
        ])

        assert.equal(lots.length, 1)
        assert.equal(lots[0].sourceOrderId, 'exec-b')
        assert.equal(lots[0].entryPrice, 90)
        assert.equal(lots[0].qty, 0.5)
    })

    it('ignores invalid trades and fully consumed lots', () => {
        const lots = getOpenBuyLots([
            buy('bad-price', 0, 1, 1),
            buy('bad-qty', 100, 0, 2),
            buy('a', 100, 1, 3),
            sell('s', 110, 1, 4),
        ])

        assert.deepEqual(lots, [])
    })

    it('uses orderId as the stable source id when history provides it', () => {
        assert.equal(
            getTradeSourceOrderId(buy('exec-a', 100, 1, 1, 'order-a')),
            getVirtualSellPlanOrderSourceId('order-a')
        )
    })

    it('can derive the legacy raw order source id for local migration', () => {
        assert.equal(getLegacyVirtualSellPlanOrderSourceId('order-abc123'), 'abc123')
        assert.equal(getLegacyVirtualSellPlanOrderSourceId('exec-abc123'), undefined)
    })

    it('merges multiple executions from the same order into one weighted buy lot', () => {
        const lots = getOpenBuyLots([
            buy('exec-a-1', 100, 1, 1, 'order-a'),
            buy('exec-a-2', 110, 3, 2, 'order-a'),
        ])

        assert.equal(lots.length, 1)
        assert.equal(lots[0].sourceOrderId, 'order-order-a')
        assert.equal(lots[0].qty, 4)
        assert.equal(lots[0].entryPrice, 107.5)
    })
})

describe('virtual sell plan legs', () => {
    it('splits a buy lot into fixed TP and trailing legs by default', () => {
        const settings = getSellStrategySettings('SOLUSDT')
        const legs = getVirtualSellPlanLegs('exec-a', 2, settings.splitFixedSellPct)

        assert.deepEqual(legs.map(leg => leg.id), ['tp-sell-exec-a', 'trail-sell-exec-a'])
        assert.equal(legs[0].qty, 1)
        assert.equal(legs[1].qty, 1)
    })

    it('uses only the fixed leg when split is 100%', () => {
        const legs = getVirtualSellPlanLegs('exec-a', 2, 100)

        assert.deepEqual(legs.map(leg => leg.kind), ['fixed-tp'])
        assert.equal(legs[0].qty, 2)
    })

    it('uses only the trailing leg when split is 0%', () => {
        const legs = getVirtualSellPlanLegs('exec-a', 2, 0)

        assert.deepEqual(legs.map(leg => leg.kind), ['trailing'])
        assert.equal(legs[0].qty, 2)
    })
})

describe('virtual sell plan suppression', () => {
    it('keeps only the unsuppressed part of a planned virtual leg', () => {
        assert.equal(applyVirtualSellPlanSuppression(2, 0.75), 1.25)
        assert.equal(applyVirtualSellPlanSuppression(2, 2), 0)
        assert.equal(applyVirtualSellPlanSuppression(2, 5), 0)
        assert.equal(applyVirtualSellPlanSuppression(2, Number.NaN), 2)
    })
})

describe('virtual sell plan source snapshots', () => {
    it('groups fixed TP and trailing legs back into one source lot', () => {
        const sources = getVirtualSellPlanSourcesFromOrders([
            {
                id: 'tp-sell-exec-a',
                qty: 0.4,
                virtual: {
                    strategy: 'fixed-tp-sell',
                    sourceOrderId: 'exec-a',
                    entryPrice: 100,
                    createdAt: 2,
                },
            },
            {
                id: 'trail-sell-exec-a',
                qty: 0.6,
                virtual: {
                    strategy: 'trailing-sell',
                    sourceOrderId: 'exec-a',
                    entryPrice: 100,
                    createdAt: 1,
                },
            },
        ])

        assert.equal(sources.length, 1)
        assert.equal(sources[0].sourceOrderId, 'exec-a')
        assert.equal(sources[0].entryPrice, 100)
        assert.equal(sources[0].qty, 1)
        assert.equal(sources[0].createdAt, 1)
    })

    it('ignores manual orders and invalid virtual leftovers', () => {
        const sources = getVirtualSellPlanSourcesFromOrders([
            { id: 'manual', qty: 1 },
            {
                id: 'dust',
                qty: 0,
                virtual: {
                    strategy: 'trailing-sell',
                    sourceOrderId: 'exec-a',
                    entryPrice: 100,
                    createdAt: 1,
                },
            },
        ])

        assert.deepEqual(sources, [])
    })
})

describe('virtual sell plan orphan detection', () => {
    it('finds virtual sell legs that are not backed by open buy lots', () => {
        const openLots = getOpenBuyLots([buy('open', 100, 1, 1)])
        const orphanedIds = getOrphanedVirtualSellPlanOrderIds([
            {
                id: 'tp-sell-exec-open',
                qty: 0.5,
                virtual: {
                    strategy: 'fixed-tp-sell',
                    sourceOrderId: 'exec-open',
                    entryPrice: 100,
                    createdAt: 1,
                },
            },
            {
                id: 'trail-sell-exec-closed',
                qty: 0.5,
                virtual: {
                    strategy: 'trailing-sell',
                    sourceOrderId: 'exec-closed',
                    entryPrice: 95,
                    createdAt: 2,
                },
            },
        ], openLots)

        assert.deepEqual(orphanedIds, ['trail-sell-exec-closed'])
    })
})

describe('virtual sell plan orphan restore', () => {
    it('restores cleaned virtual legs without duplicating existing orders', () => {
        const currentOrders = [
            { id: 'manual-buy' },
            { id: 'tp-sell-exec-a' },
        ]
        const snapshotOrders = [
            { id: 'tp-sell-exec-a' },
            { id: 'trail-sell-exec-a' },
        ]

        const restored = restoreVirtualSellPlanOrders(currentOrders, snapshotOrders)

        assert.equal(restored.restoredCount, 1)
        assert.deepEqual(
            restored.orders.map(order => order.id),
            ['trail-sell-exec-a', 'manual-buy', 'tp-sell-exec-a']
        )
    })
})

describe('virtual sell plan diagnostics', () => {
    it('explains missing trade history', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [],
            orders: [],
        })

        assert.equal(diagnostics.status, 'blocked')
        assert.equal(diagnostics.headline, 'История сделок не загружена')
    })

    it('explains when no buy lots are open', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [buy('a', 100, 1, 1), sell('s', 110, 1, 2)],
            orders: [],
        })

        assert.equal(diagnostics.status, 'blocked')
        assert.equal(diagnostics.headline, 'Нет открытых лотов покупки')
        assert.equal(diagnostics.openLotCount, 0)
    })

    it('reports missing fixed and trailing legs for an open buy lot', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [buy('a', 100, 2, 1)],
            orders: [],
        })

        assert.equal(diagnostics.status, 'ready')
        assert.equal(diagnostics.openLotCount, 1)
        assert.equal(diagnostics.plannedLegCount, 2)
        assert.equal(diagnostics.missingLegCount, 2)
        assert.deepEqual(diagnostics.lots[0].missingLegIds, ['tp-sell-exec-a', 'trail-sell-exec-a'])
    })

    it('reports synced when all expected legs already exist', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [buy('a', 100, 2, 1)],
            orders: [{ id: 'tp-sell-exec-a' }, { id: 'trail-sell-exec-a' }],
        })

        assert.equal(diagnostics.status, 'synced')
        assert.equal(diagnostics.missingLegCount, 0)
        assert.equal(diagnostics.existingLegCount, 2)
    })

    it('reports orphaned virtual sells before synced state', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [buy('a', 100, 1, 1)],
            orders: [
                { id: 'tp-sell-exec-a' },
                { id: 'trail-sell-exec-a' },
                {
                    id: 'trail-sell-exec-closed',
                    qty: 1,
                    virtual: {
                        strategy: 'trailing-sell',
                        sourceOrderId: 'exec-closed',
                        entryPrice: 90,
                        createdAt: 1,
                    },
                },
            ],
        })

        assert.equal(diagnostics.status, 'orphaned')
        assert.equal(diagnostics.orphanedLegCount, 1)
        assert.deepEqual(diagnostics.orphanedOrderIds, ['trail-sell-exec-closed'])
    })

    it('reports only the newly filled lot as missing when older legs exist', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [
                buy('old', 100, 1, 1),
                buy('new', 95, 1, 2),
            ],
            orders: [{ id: 'tp-sell-exec-old' }, { id: 'trail-sell-exec-old' }],
        })

        assert.equal(diagnostics.status, 'ready')
        assert.equal(diagnostics.openLotCount, 2)
        assert.equal(diagnostics.plannedLegCount, 4)
        assert.equal(diagnostics.existingLegCount, 2)
        assert.equal(diagnostics.missingLegCount, 2)
        assert.deepEqual(diagnostics.lots[1].missingLegIds, ['tp-sell-exec-new', 'trail-sell-exec-new'])
    })

    it('respects split settings when checking required legs', () => {
        const diagnostics = diagnoseVirtualSellPlans({
            pair: 'SOLUSDT',
            trades: [buy('a', 100, 2, 1)],
            orders: [{ id: 'tp-sell-exec-a' }],
            settings: { splitFixedSellPct: 100 },
        })

        assert.equal(diagnostics.status, 'synced')
        assert.equal(diagnostics.plannedLegCount, 1)
        assert.equal(diagnostics.missingLegCount, 0)
    })
})
