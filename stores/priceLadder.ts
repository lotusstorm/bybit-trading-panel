import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import { normalizeLegacyPair } from '~/utils/constants'
import type {
  LadderMergedGroup,
  LadderSellAttribution,
} from '~/utils/priceLadderModel'

const MAX_ATTRIBUTIONS_PER_PAIR = 100

export const usePriceLadderStore = defineStore('priceLadder', () => {
  const mergedGroupsByPair = useLocalStorage<Record<string, LadderMergedGroup[]>>(
    'trading_ladder_merged_groups',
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
  const migratedAttrs = migrateLegacyRecordKeys(sellAttributionsByPair.value)
  if (migratedAttrs.changed) sellAttributionsByPair.value = migratedAttrs.next

  const getMergedGroups = (pair: string): LadderMergedGroup[] => {
    return mergedGroupsByPair.value[pair] ?? []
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

    return true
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
    syncRecordFromStorage('trading_ladder_sell_attributions', sellAttributionsByPair)
  }

  return {
    mergedGroupsByPair,
    sellAttributionsByPair,
    getMergedGroups,
    getSellAttributions,
    mergeBlocks,
    unmergeBlock,
    recordBlockSellAttribution,
    syncFromStorage,
  }
})
