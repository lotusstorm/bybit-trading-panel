import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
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
  const autoSellRulesByPair = useLocalStorage<Record<string, Record<string, LadderAutoSellRule>>>(
    'trading_ladder_auto_sell_rules',
    {}
  )
  const sellAttributionsByPair = useLocalStorage<Record<string, LadderSellAttribution[]>>(
    'trading_ladder_sell_attributions',
    {}
  )

  const getMergedGroups = (pair: string): LadderMergedGroup[] => {
    return mergedGroupsByPair.value[pair] ?? []
  }

  const getAutoSellRules = (pair: string): Record<string, LadderAutoSellRule> => {
    return autoSellRulesByPair.value[pair] ?? {}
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

    autoSellRulesByPair.value = {
      ...autoSellRulesByPair.value,
      [pair]: {
        ...getAutoSellRules(pair),
        [input.blockId]: rule,
      },
    }

    return rule
  }

  const removeAutoSellRule = (pair: string, blockId: string) => {
    const current = getAutoSellRules(pair)
    if (!current[blockId]) return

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
  }
})
