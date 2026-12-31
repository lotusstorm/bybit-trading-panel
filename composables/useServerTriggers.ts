import { onBeforeUnmount, ref } from 'vue'
import { useAuthStore } from '~/stores/auth'
import {
  isBuyTriggerRule,
  isQuoteBuyTrigger,
  type AtrTrailPreset,
  type AutoCoverConfig,
  type ServerAutoTriggerRule,
  type ServerTriggerMode,
  type TrailStrategy,
} from '~/utils/autoTriggerMath'
import { OrderSide } from '~/utils/constants'
import { isHttpStatusCode } from '~/utils/httpErrors'

interface ExecutedTriggerNotice {
  pair: string
  orderId?: string
  side?: OrderSide
  qty?: number
}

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
  autoCover?: AutoCoverConfig | null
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
  onTriggerExecuted: (executed: ExecutedTriggerNotice[]) => void
}) => {
  const auth = useAuthStore()
  let requestSeq = 0

  const serverTriggers = ref<ServerAutoTriggerRule[]>([])
  const serverOnline = ref(true)
  const MAX_SEEN_FINISHED = 500
  const seenFinishedTriggerIds = new Set<string>()
  const submitting = new Set<string>()
  const markFinishedSeen = (key: string) => {
    seenFinishedTriggerIds.add(key)
    while (seenFinishedTriggerIds.size > MAX_SEEN_FINISHED) {
      const oldest = seenFinishedTriggerIds.values().next().value
      if (oldest === undefined) break
      seenFinishedTriggerIds.delete(oldest)
    }
  }
  const shouldNotifyFill = (link?: string) => {
    if (!link) return true
    if (submitting.has(link) || seenFinishedTriggerIds.has(link)) return false
    markFinishedSeen(link)
    return true
  }
  let triggerPollTimer: ReturnType<typeof setInterval> | undefined

  const authHeaders = () => ({ Authorization: `Bearer ${auth.token}` })

  const fetchServerTriggers = async () => {
    if (!auth.isAuthenticated || !auth.token) return false
    const token = auth.token
    const seq = ++requestSeq
    try {
      const list = await useApiFetch<ServerAutoTriggerRule[]>('/api/triggers', {
        headers: authHeaders(),
      })
      if (seq !== requestSeq || token !== auth.token || !Array.isArray(list)) return false
      serverOnline.value = true
      serverTriggers.value = list

      const finishedIdsToClear: string[] = []
      const executedNotices: ExecutedTriggerNotice[] = []
      for (const rule of list) {
        if (rule.status === 'active' || rule.status === 'pending') continue
        if (rule.manual && rule.orderLinkId && submitting.has(rule.orderLinkId)) continue
        const key = rule.status === 'triggered' && rule.orderLinkId
          ? rule.orderLinkId
          : `${rule.id}:${rule.triggeredAt ?? rule.updatedAt}`
        finishedIdsToClear.push(rule.id)
        if (seenFinishedTriggerIds.has(key)) continue
        markFinishedSeen(key)

        if (rule.status === 'triggered') {
          executedNotices.push({
            pair: rule.pair,
            orderId: rule.orderId,
            side: isBuyTriggerRule(rule) ? OrderSide.BUY : OrderSide.SELL,
            qty: rule.qty > 0 ? rule.qty : undefined,
          })
          if (isBuyTriggerRule(rule)) {
            const baseCoin = rule.pair.split('/')[0] ?? ''
            const amountLabel = isQuoteBuyTrigger(rule)
              ? `$${rule.quoteAmount ?? 0}`
              : `${rule.qty} ${baseCoin}`.trim()
            const msg = `${rule.partial ? 'Частично · ' : ''}Трейл-покупка ${rule.pair}: ${amountLabel} @ ${rule.triggeredPrice ?? rule.targetPrice}`
            onToast('success', msg)
            onTradeAlert(`${exchangeName}: трейл-покупка сработала`, msg, 'success')
          } else {
            const label = rule.manual ? 'Продажа' : rule.mode === 'trailing' ? 'Трейлинг' : 'Автопродажа'
            const msg = `${rule.partial ? 'Частично · ' : ''}${label} ${rule.pair}: ${rule.qty} @ ${rule.triggeredPrice ?? rule.targetPrice}`
            onToast('success', msg)
            onTradeAlert(`${exchangeName}: ${rule.manual ? 'продажа исполнена' : 'автопродажа сработала'}`, msg, 'success')
          }
        } else if (rule.status === 'failed') {
          executedNotices.push({ pair: rule.pair })
          const label = rule.manual ? 'Ошибка заявки' : 'Ошибка триггера'
          const msg = `${label} ${rule.pair}: ${rule.lastError || 'отклонён биржей'}`
          onToast('error', msg)
          onTradeAlert(`${exchangeName}: ${label}`, msg, 'error')
        }
      }

      if (finishedIdsToClear.length > 0) {
        const idsParam = encodeURIComponent(finishedIdsToClear.join(','))
        void useApiFetch(`/api/triggers?clearIds=${idsParam}`, {
          method: 'DELETE',
          headers: authHeaders(),
        }).catch(() => undefined)
        if (executedNotices.length > 0) onTriggerExecuted(executedNotices)
      }
      return true
    } catch (error) {
      if (seq !== requestSeq || token !== auth.token) return false
      if (isHttpStatusCode(error, 401)) {
        auth.logout()
      } else {
        serverOnline.value = false
      }
      return false
    }
  }

  const trackManualSale = async (link: string, send: () => Promise<boolean>) => {
    submitting.add(link)
    const token = auth.token
    try {
      const shown = await send()
      if (token !== auth.token) return false
      if (shown) markFinishedSeen(link)
      return shown
    } finally {
      submitting.delete(link)
    }
  }

  const requireAuthHeaders = () => {
    if (!auth.token) {
      throw new Error('Требуется авторизация')
    }
    return { Authorization: `Bearer ${auth.token}` }
  }

  const saveServerTriggerRule = async (body: UpsertTriggerPayload) => {
    const token = auth.token
    try {
      const res = await useApiFetch<{ success: boolean; rule: ServerAutoTriggerRule }>('/api/triggers', {
        method: 'POST',
        headers: requireAuthHeaders(),
        body,
      })
      if (token !== auth.token) throw new Error('Сеанс изменился')
      return res?.rule
    } catch (error) {
      if (token === auth.token && isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const patchServerTrigger = async (body: Record<string, unknown>) => {
    const token = auth.token
    try {
      const result = await useApiFetch<{ success: boolean; rule: ServerAutoTriggerRule }>('/api/triggers', {
        method: 'PATCH',
        headers: requireAuthHeaders(),
        body,
      })
      if (token !== auth.token) throw new Error('Сеанс изменился')
      return result
    } catch (error) {
      if (token === auth.token && isHttpStatusCode(error, 401)) auth.logout()
      throw error
    }
  }

  const updateServerTriggerTrailPct = (
    ruleId: string,
    trailPct: number,
    options?: { trailStrategy?: TrailStrategy; atrPreset?: AtrTrailPreset; quoteAmount?: number; qty?: number }
  ) => patchServerTrigger({
    id: ruleId,
    trailPct,
    trailStrategy: options?.trailStrategy,
    atrPreset: options?.atrPreset,
    quoteAmount: options?.quoteAmount,
    qty: options?.qty,
  })

  const updateServerTriggerQty = (ruleId: string, qty: number) => patchServerTrigger({ id: ruleId, qty })

  const armServerTriggerNow = (ruleId: string) => patchServerTrigger({ id: ruleId, armNow: true })

  const deleteServerTriggerIds = async (ids: string[]) => {
    if (!ids.length) return
    const token = auth.token
    const result = await useApiFetch<{ removed: boolean }>(`/api/triggers?ids=${encodeURIComponent(ids.join(','))}`, {
      method: 'DELETE',
      headers: requireAuthHeaders(),
    })
    if (token !== auth.token || !result?.removed) throw new Error('Не удалось снять все правила')
    requestSeq++
    serverTriggers.value = serverTriggers.value.filter(rule => !ids.includes(rule.id))
  }

  const deleteServerTriggerById = (id: string) => deleteServerTriggerIds([id])

  const deleteServerTriggersForBlock = async (pair: string, blockId: string): Promise<boolean> => {
    const token = auth.token
    try {
      const res = await useApiFetch<{ success?: boolean; removed?: boolean }>(
        `/api/triggers?pair=${encodeURIComponent(pair)}&blockId=${encodeURIComponent(blockId)}`,
        {
          method: 'DELETE',
          headers: requireAuthHeaders(),
        }
      )
      if (token !== auth.token) throw new Error('Сеанс изменился')
      if (!res?.removed) throw new Error('Правило уже изменилось или удалено')
      return true
    } catch (error) {
      if (token === auth.token && isHttpStatusCode(error, 401)) auth.logout()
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
    trackManualSale,
    shouldNotifyFill,
    fetchServerTriggers,
    saveServerTriggerRule,
    updateServerTriggerTrailPct,
    updateServerTriggerQty,
    armServerTriggerNow,
    deleteServerTriggerIds,
    deleteServerTriggerById,
    deleteServerTriggersForBlock,
    startTriggerPolling,
    stopTriggerPolling,
  }
}
