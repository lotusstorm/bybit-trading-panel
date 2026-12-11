import { onBeforeUnmount, ref } from 'vue'
import { useAuthStore } from '~/stores/auth'
import { usePriceLadderStore } from '~/stores/priceLadder'
import {
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  type AtrTrailPreset,
  type ServerAutoTriggerRule,
  type ServerTriggerMode,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { isHttpStatusCode } from '~/utils/httpErrors'

interface UpsertTriggerPayload {
  id?: string
  pair: string
  blockId: string
  sourceOrderIds: string[]
  mode: ServerTriggerMode
  entryPrice: number
  targetPrice?: number
  qty: number
  blockQty?: number
  quoteAmount?: number
  profitPct: number
  trailPct: number
  trailStrategy?: TrailStrategy
  atrPreset?: AtrTrailPreset
}

export const useServerTriggers = ({
  exchangeName = 'Биржа',
  onToast,
  onTradeAlert,
  onTriggerExecuted,
}: {
  exchangeName?: string
  onToast: (tone: 'success' | 'error', message: string) => void
  onTradeAlert: (title: string, body: string, tone: 'success' | 'error') => void
  onTriggerExecuted: () => void
}) => {
  const auth = useAuthStore()
  const ladderStore = usePriceLadderStore()

  const serverTriggers = ref<ServerAutoTriggerRule[]>([])
  const serverOnline = ref(true)
  const MAX_SEEN_FINISHED = 500
  const seenFinishedTriggerIds = new Set<string>()
  const markFinishedSeen = (key: string) => {
    seenFinishedTriggerIds.add(key)
    while (seenFinishedTriggerIds.size > MAX_SEEN_FINISHED) {
      const oldest = seenFinishedTriggerIds.values().next().value
      if (oldest === undefined) break
      seenFinishedTriggerIds.delete(oldest)
    }
  }
  let triggerPollTimer: ReturnType<typeof setInterval> | undefined

  const authHeaders = () => ({ Authorization: `Bearer ${auth.token}` })

  const fetchServerTriggers = async () => {
    if (!auth.isAuthenticated || !auth.token) return
    try {
      const list = await useApiFetch<ServerAutoTriggerRule[]>('/api/triggers', {
        headers: authHeaders(),
      })
      serverOnline.value = true
      serverTriggers.value = list

      const finishedIdsToClear: string[] = []
      for (const rule of list) {
        if (rule.status === 'active') continue
        const key = `${rule.id}:${rule.triggeredAt ?? rule.updatedAt}`
        if (seenFinishedTriggerIds.has(key)) continue
        markFinishedSeen(key)
        finishedIdsToClear.push(rule.id)

        if (rule.status === 'triggered') {
          if (isBuyTriggerRule(rule)) {
            const baseCoin = rule.pair.split('/')[0] ?? ''
            const amountLabel = isQuoteBuyTrigger(rule)
              ? `$${rule.quoteAmount ?? 0}`
              : `${rule.qty} ${baseCoin}`.trim()
            const msg = `Трейл-покупка ${rule.pair}: ${amountLabel} @ ${rule.triggeredPrice ?? rule.targetPrice}`
            onToast('success', msg)
            onTradeAlert(`${exchangeName}: трейл-покупка сработала`, msg, 'success')
          } else {
            if (rule.sourceOrderIds.length > 1) {
              ladderStore.recordBlockSellAttribution(rule.pair, rule.sourceOrderIds, rule.qty)
            }
            const msg = `${rule.mode === 'trailing' ? 'Трейлинг' : 'Автопродажа'} ${rule.pair}: ${rule.qty} @ ${rule.triggeredPrice ?? rule.targetPrice}`
            onToast('success', msg)
            onTradeAlert(`${exchangeName}: автопродажа сработала`, msg, 'success')
          }
        } else if (rule.status === 'failed') {
          const msg = `Ошибка триггера ${rule.pair}: ${rule.lastError || 'отклонён биржей'}`
          onToast('error', msg)
          onTradeAlert(`${exchangeName}: ошибка триггера`, msg, 'error')
        }
      }

      if (finishedIdsToClear.length > 0) {
        const idsParam = encodeURIComponent(finishedIdsToClear.join(','))
        void useApiFetch(`/api/triggers?clearIds=${idsParam}`, {
          method: 'DELETE',
          headers: authHeaders(),
        }).catch(() => undefined)
        onTriggerExecuted()
      }
    } catch (error) {
      if (isHttpStatusCode(error, 401)) {
        auth.logout()
      } else {
        serverOnline.value = false
      }
    }
  }

  const requireAuthHeaders = () => {
    if (!auth.token) {
      throw new Error('Требуется авторизация')
    }
    return { Authorization: `Bearer ${auth.token}` }
  }

  const saveServerTriggerRule = async (body: UpsertTriggerPayload) => {
    try {
      const res = await useApiFetch<{ success: boolean; rule: ServerAutoTriggerRule }>('/api/triggers', {
        method: 'POST',
        headers: requireAuthHeaders(),
        body,
      })
      return res?.rule
    } catch (error) {
      if (isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const updateServerTriggerTrailPct = async (
    ruleId: string,
    trailPct: number,
    options?: { trailStrategy?: TrailStrategy; atrPreset?: AtrTrailPreset }
  ) => {
    try {
      return await useApiFetch<{ success: boolean; rule: ServerAutoTriggerRule }>('/api/triggers', {
        method: 'PATCH',
        headers: requireAuthHeaders(),
        body: {
          id: ruleId,
          trailPct,
          trailStrategy: options?.trailStrategy,
          atrPreset: options?.atrPreset,
        },
      })
    } catch (error) {
      if (isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const deleteServerTriggerById = async (ruleId: string) => {
    try {
      await useApiFetch(`/api/triggers?id=${encodeURIComponent(ruleId)}`, {
        method: 'DELETE',
        headers: requireAuthHeaders(),
      })
    } catch (error) {
      if (isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const deleteServerTriggersForBlock = async (pair: string, blockId: string): Promise<boolean> => {
    try {
      const res = await useApiFetch<{ success?: boolean; removed?: boolean }>(
        `/api/triggers?pair=${encodeURIComponent(pair)}&blockId=${encodeURIComponent(blockId)}`,
        {
          method: 'DELETE',
          headers: requireAuthHeaders(),
        }
      )
      return Boolean(res?.removed)
    } catch (error) {
      if (isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const startTriggerPolling = () => {
    if (triggerPollTimer) clearInterval(triggerPollTimer)
    triggerPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void fetchServerTriggers()
    }, 5_000)
  }

  const stopTriggerPolling = () => {
    if (triggerPollTimer) {
      clearInterval(triggerPollTimer)
      triggerPollTimer = undefined
    }
  }

  onBeforeUnmount(() => {
    stopTriggerPolling()
  })

  return {
    serverTriggers,
    serverOnline,
    fetchServerTriggers,
    saveServerTriggerRule,
    updateServerTriggerTrailPct,
    deleteServerTriggerById,
    deleteServerTriggersForBlock,
    startTriggerPolling,
    stopTriggerPolling,
  }
}
