import type { OrderData } from '~/types'
import type { CupOrderRow, CupRangeBucket } from '~/utils/cupRangeModel'

export type CupRangeActionPreviewTone = 'green' | 'red'

export const CUP_RANGE_ACTION = {
    EXECUTE: 'execute',
    CANCEL: 'cancel',
} as const

export type CupRangeActionKind = typeof CUP_RANGE_ACTION[keyof typeof CUP_RANGE_ACTION]

interface CupRangeActionPreviewOptions {
    action: CupRangeActionKind
    range: CupRangeBucket
    currentPrice: number
    realOrders: OrderData[]
    virtualRows: Array<CupOrderRow & { order: OrderData }>
    formatPrice: (value: number) => string
    formatQty: (value: number) => string
    formatCurrency: (value: number) => string
}

export interface CupRangeActionPreviewSummary {
    actionLabel: string
    actionLine: string
    actionPnlLabel: string
    exchangeLine: string
    localCountLabel: string
    rangeLabel: string
    realCount: number
    realQtyLabel: string
    totalCount: number
    totalQtyLabel: string
    tone: CupRangeActionPreviewTone
    virtualCount: number
    virtualQtyLabel: string
    exchangeCountLabel: string
    nowPnlLabel: string
}

const sum = <T>(items: T[], pick: (item: T) => number) => {
    return items.reduce((total, item) => total + pick(item), 0)
}

export const buildCupRangeActionPreviewSummary = ({
    action,
    range,
    currentPrice,
    realOrders,
    virtualRows,
    formatPrice,
    formatQty,
    formatCurrency,
}: CupRangeActionPreviewOptions): CupRangeActionPreviewSummary => {
    const realQty = sum(realOrders, order => order.qty)
    const virtualQty = sum(virtualRows, row => row.qty)
    const virtualPnlAtCurrent = sum(virtualRows, (row) => {
        const entryPrice = row.entryPrice ?? row.order.virtual?.entryPrice ?? row.order.price
        return (currentPrice - entryPrice) * row.qty
    })
    const realPnlAtCurrent = sum(realOrders, order => (currentPrice - order.price) * order.qty)
    const totalQty = realQty + virtualQty
    const totalCount = realOrders.length + virtualRows.length
    const actionLabel = action === CUP_RANGE_ACTION.EXECUTE ? 'NOW' : 'CANCEL'
    const actionLine = action === CUP_RANGE_ACTION.EXECUTE
        ? `Переставить real и создать virtual как реальные sell по ${formatPrice(currentPrice)}.`
        : 'Отменить real sell orders и скрыть virtual rows только в этом стакане.'
    const executionScope = realOrders.length > 0
        ? 'Real orders отправят запросы к бирже; virtual rows будут скрыты локально после успешного действия.'
        : 'Биржевых запросов нет: действие затронет только virtual rows.'
    const actionPnl = realPnlAtCurrent + virtualPnlAtCurrent

    return {
        actionLabel,
        actionLine,
        actionPnlLabel: action === CUP_RANGE_ACTION.EXECUTE
            ? formatCurrency(actionPnl)
            : formatQty(totalQty),
        exchangeLine: executionScope,
        localCountLabel: `${virtualRows.length} virtual`,
        rangeLabel: range.label,
        realCount: realOrders.length,
        realQtyLabel: formatQty(realQty),
        totalCount,
        totalQtyLabel: formatQty(totalQty),
        tone: action === CUP_RANGE_ACTION.CANCEL ? 'red' : 'green',
        virtualCount: virtualRows.length,
        virtualQtyLabel: formatQty(virtualQty),
        exchangeCountLabel: `${realOrders.length} real`,
        nowPnlLabel: formatCurrency(range.currentExitPnl),
    }
}

export const buildCupRangeActionPreview = (options: CupRangeActionPreviewOptions) => {
    const preview = buildCupRangeActionPreviewSummary(options)

    return [
        `${preview.actionLabel}: ${preview.rangeLabel}`,
        preview.actionLine,
        `Действий: ${preview.totalCount} · real ${preview.realCount} / virtual ${preview.virtualCount}`,
        `Qty: ${preview.totalQtyLabel} · real ${preview.realQtyLabel} / virtual ${preview.virtualQtyLabel}`,
        `Now PnL стакана: ${preview.nowPnlLabel}`,
        options.action === CUP_RANGE_ACTION.EXECUTE
            ? `Оценка PnL по действию: ${preview.actionPnlLabel}`
            : `Будет освобождено/скрыто qty: ${preview.actionPnlLabel}`,
        preview.exchangeLine,
    ].join('\n')
}
