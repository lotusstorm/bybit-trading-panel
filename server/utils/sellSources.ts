import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

// Persist before submit so late, split and offline executions use the same source lots.
const sourcePath = (scope: string, orderLinkId: string) =>
  path.join(process.cwd(), '.data', 'sell-sources', scope, createHash('sha256').update(orderLinkId).digest('hex') + '.json')

export const rememberSellSources = (scope: string, orderLinkId: string, sources: string[]) => {
  if (sources.length < 2) return
  const file = sourcePath(scope, orderLinkId)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (fs.existsSync(file)) throw new Error('Повторный идентификатор заявки')
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(sources), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}

export const attachSellSources = <T extends { orderLinkId?: string }>(scope: string, trades: T[]): T[] => {
  const seen = new Map<string, string[] | null>()
  return trades.map(trade => {
    const key = trade.orderLinkId
    if (!key?.startsWith('mrg_')) return trade
    if (!seen.has(key)) {
      const file = sourcePath(scope, key)
      seen.set(key, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null)
    }
    const sources = seen.get(key)
    return sources ? { ...trade, sourceOrderIds: sources } : trade
  })
}
