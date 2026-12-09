import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import { normalizeLegacyPair } from '~/utils/constants'
import {
  calculateAutoSellTargetPrice,
  type AutoSellMode,
  type LadderAutoSellRule,
  type LadderMergedGroup,
  type LadderSellAttribution,
} from '~/utils/priceLadderModel'

const MAX_ATTRIBUTIONS_PER_PAIR = 100

export const usePriceLadderStore = defineStore('priceLadder', () => {
  const mergedGroupsByPair = useLocalStorage<Record<string, LadderMergedGroup[]>>(
    'trading_ladder_merged_groups',
    {}
  )
  const autoSellRulesByPair = useLocalStorage<Record<string, Record<string, LadderAutoSellRule | LadderAutoSellRule[]>>>(
    'trading_ladder_auto_sell_rules',
    {}
  )
  const sellAttributionsByPair = useLocalStorage<Record<string, LadderSellAttribution[]>>(
    'trading_ladder_sell_attributions',
    {}
  )

  const config = useRuntimeConfig()
  const exchangeId = (config.public.exchange || 'bybit').trim().toLowerCase()

  const migrateLegacyRecordKeys = <T>(record: Record<string, T>): { next: Record<string, T>; changed: boolean } => {
    let changed = false
    const next: Record<string, T> = {}
    for (const [pair, val] of Object.entries(record)) {
      const canonical = normalizeLegacyPair(pair, exchangeId)
      if (canonical !== pair) changed = true
      if (!(canonical in next) || canonical === pair) {
        next[canonical] = val
      }
    }
    return { next, changed }
  }

  const migratedMerged = migrateLegacyRecordKeys(mergedGroupsByPair.value)
  if (migratedMerged.changed) mergedGroupsByPair.value = migratedMerged.next
  const migratedRules = migrateLegacyRecordKeys(autoSellRulesByPair.value)
  if (migratedRules.changed) autoSellRulesByPair.value = migratedRules.next
  const migratedAttrs = migrateLegacyRecordKeys(sellAttributionsByPair.value)
  if (migratedAttrs.changed) sellAttributionsByPair.value = migratedAttrs.next

  const getMergedGroups = (pair: string): LadderMergedGroup[] => {
    return mergedGroupsByPair.value[pair] ?? []
  }

  const getAutoSellRules = (pair: string): Record<string, LadderAutoSellRule[]> => {
    const raw = autoSellRulesByPair.value[pair] ?? {}
    const out: Record<string, LadderAutoSellRule[]> = {}
    for (const [blockId, entry] of Object.entries(raw)) {
      if (!entry) continue
      out[blockId] = Array.isArray(entry) ? entry : [entry]
    }
    return out
  }

  const getSellAttributions = (pair: string): LadderSellAttribution[] => {
    return sellAttributionsByPair.value[pair] ?? []
  }

  const mergeBlocks = (pair: string, sourceOrderIds: string[]) => {
    const uniqueIds = [...new Set(sourceOrderIds.filter(Boolean))]
    if (!pair || uniqueIds.length < 2) return null

    const idSet = new Set(uniqueIds)
    const existing = getMergedGroups(pair)

    // Absorb any existing merged groups that overlap with the selected sourceOrderIds
    const mergedSourceIds = new Set<string>(uniqueIds)
    const untouchedGroups: LadderMergedGroup[] = []

    for (const group of existing) {
      const overlaps = group.sourceOrderIds.some(id => idSet.has(id))
      if (overlaps) {
        for (const id of group.sourceOrderIds) mergedSourceIds.add(id)
      } else {
        untouchedGroups.push(group)
      }
    }

    const newGroup: LadderMergedGroup = {
      id: `merge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceOrderIds: [...mergedSourceIds],
      createdAt: Date.now(),
    }

    mergedGroupsByPair.value = {
      ...mergedGroupsByPair.value,
      [pair]: [...untouchedGroups, newGroup],
    }

    // Clear stale auto-sell rules on constituent blocks after merging
    const currentRuleEntries = Object.entries(getAutoSellRules(pair))
    const nextRuleEntries = currentRuleEntries.filter(([id]) => !mergedSourceIds.has(id))
    if (nextRuleEntries.length !== currentRuleEntries.length) {
      autoSellRulesByPair.value = {
        ...autoSellRulesByPair.value,
        [pair]: Object.fromEntries(nextRuleEntries),
      }
    }

    return newGroup
  }

  const unmergeBlock = (pair: string, groupId: string) => {
    if (!pair || !groupId) return false
    const existing = getMergedGroups(pair)
    const nextGroups = existing.filter(group => group.id !== groupId)
    if (nextGroups.length === existing.length) return false

    mergedGroupsByPair.value = {
      ...mergedGroupsByPair.value,
      [pair]: nextGroups,
    }

    removeAutoSellRule(pair, groupId)
    return true
  }

  const setAutoSellRule = (
    pair: string,
    input: {
      blockId: string
      mode: AutoSellMode
      entryPrice: number
      profitPct: number
      trailPct?: number
      qty: number
      armed?: boolean
      highWater?: number
      trailStopPrice?: number
      status?: 'active' | 'triggered' | 'failed'
      lastError?: string
      enabled?: boolean
    }
  ) => {
    if (!pair || !input.blockId || input.entryPrice <= 0 || input.qty <= 0) return null

    const targetPrice = calculateAutoSellTargetPrice(input.entryPrice, input.profitPct)
    const rule: LadderAutoSellRule = {
      id: `local-${input.blockId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      blockId: input.blockId,
      mode: input.mode,
      profitPct: input.profitPct,
      trailPct: input.trailPct,
      qty: input.qty,
      targetPrice,
      armed: input.armed,
      highWater: input.highWater,
      trailStopPrice: input.trailStopPrice,
      status: input.status,
      lastError: input.lastError,
      enabled: input.enabled ?? true,
      createdAt: Date.now(),
    }

    const currentPairRules = getAutoSellRules(pair)
    const existingList = currentPairRules[input.blockId] ?? []
    autoSellRulesByPair.value = {
      ...autoSellRulesByPair.value,
      [pair]: {
        ...currentPairRules,
        [input.blockId]: [...existingList, rule].slice(-20),
      },
    }

    return rule
  }

  const removeAutoSellRule = (pair: string, blockId: string, ruleId?: string) => {
    const current = getAutoSellRules(pair)
    const list = current[blockId]
    if (!list) return

    if (ruleId) {
      const nextList = list.filter(r => r.id !== ruleId)
      if (nextList.length > 0) {
        autoSellRulesByPair.value = {
          ...autoSellRulesByPair.value,
          [pair]: { ...current, [blockId]: nextList },
        }
        return
      }
    }

    const { [blockId]: _removed, ...rest } = current
    autoSellRulesByPair.value = {
      ...autoSellRulesByPair.value,
      [pair]: rest,
    }
  }

  const recordBlockSellAttribution = (pair: string, sourceOrderIds: string[], qty: number) => {
    if (!pair || sourceOrderIds.length === 0 || !Number.isFinite(qty) || qty <= 0) return

    const existing = getSellAttributions(pair)
    const entry: LadderSellAttribution = {
      id: `sell-attr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sourceOrderIds: [...new Set(sourceOrderIds)],
      qty,
      createdAt: Date.now(),
    }

    sellAttributionsByPair.value = {
      ...sellAttributionsByPair.value,
      [pair]: [...existing, entry].slice(-MAX_ATTRIBUTIONS_PER_PAIR),
    }
  }

  const syncRecordFromStorage = <T>(
    key: string,
    target: { value: Record<string, T> }
  ) => {
    if (!import.meta.client) return
    try {
      const raw = window.localStorage.getItem(key)
      if (raw === null) {
        if (Object.keys(target.value).length > 0) target.value = {}
        return
      }
      if (!raw || raw === JSON.stringify(target.value)) return
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      target.value = migrateLegacyRecordKeys(parsed as Record<string, T>).next
    } catch {
      // Ignore malformed storage entries
    }
  }

  const syncFromStorage = () => {
    syncRecordFromStorage('trading_ladder_merged_groups', mergedGroupsByPair)
    syncRecordFromStorage('trading_ladder_auto_sell_rules', autoSellRulesByPair)
    syncRecordFromStorage('trading_ladder_sell_attributions', sellAttributionsByPair)
  }

  return {
    mergedGroupsByPair,
    autoSellRulesByPair,
    sellAttributionsByPair,
    getMergedGroups,
    getAutoSellRules,
    getSellAttributions,
    mergeBlocks,
    unmergeBlock,
    setAutoSellRule,
    removeAutoSellRule,
    recordBlockSellAttribution,
    syncFromStorage,
  }
})
