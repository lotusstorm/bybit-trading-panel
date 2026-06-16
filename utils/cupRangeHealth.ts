import { CUP_ORDER_ROW_KIND, type CupOrderRow, type CupRangeBucket } from '~/utils/cupRangeModel'

const EPSILON = 1e-10

export type CupHealthTone = 'amber' | 'red'

export interface CupHealthIssue {
    id: string
    label: string
    detail: string
    tone: CupHealthTone
}

const rowQty = (rows: CupOrderRow[], kinds: CupOrderRow['kind'][]) => {
    return rows
        .filter(row => kinds.includes(row.kind))
        .reduce((sum, row) => sum + row.qty, 0)
}

export const buildCupRangeHealth = (range: CupRangeBucket): CupHealthIssue[] => {
    const issues: CupHealthIssue[] = []
    const activeCoverageQty = rowQty(range.rows, [CUP_ORDER_ROW_KIND.REAL, CUP_ORDER_ROW_KIND.VIRTUAL])
    const lockedCoverageQty = activeCoverageQty + range.cappedVirtualQty

    if (range.missingQty > EPSILON) {
        issues.push({
            id: 'missing',
            label: 'Missing',
            detail: 'Открытый объем стакана не покрыт real или virtual sell plan.',
            tone: 'red',
        })
    }

    if (range.cappedVirtualQty > EPSILON) {
        issues.push({
            id: 'capped',
            label: 'Capped',
            detail: 'Часть virtual sell plan отключена из-за нехватки свободной монеты после real sell orders.',
            tone: 'red',
        })
    }

    if (range.buyQty > EPSILON && range.sellQty - range.buyQty > EPSILON) {
        issues.push({
            id: 'oversold',
            label: 'Over sell',
            detail: 'Проданный объем больше купленного объема стакана. Нужна проверка истории или распределения.',
            tone: 'red',
        })
    }

    if (range.openQty > EPSILON && lockedCoverageQty - range.openQty > EPSILON) {
        issues.push({
            id: 'overcovered',
            label: 'Over cover',
            detail: 'Real/virtual sell coverage больше открытого остатка стакана.',
            tone: 'amber',
        })
    }

    if (range.openQty <= EPSILON && activeCoverageQty > EPSILON) {
        issues.push({
            id: 'closed-active',
            label: 'Closed + orders',
            detail: 'Стакан закрыт, но внутри есть активные real/virtual sell rows.',
            tone: 'amber',
        })
    }

    return issues
}
