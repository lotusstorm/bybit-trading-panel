import { useBybitClient } from '~/server/utils/bybit'
import { invalidateTradeHistoryCache } from '~/server/utils/bybitExecutions'
import { getActiveServerTrigger, listActiveServerTriggers, saveServerTrigger } from '~/server/utils/autoTriggerStore'
import { getErrorMessage } from '~/server/utils/error'
import { getSpotInstrumentRules, normalizeSpotMarketOrder } from '~/server/utils/instrumentRules'
import { evaluateTriggerRule, type ServerAutoTriggerRule } from '~/utils/autoTriggerMath'
import { encodeBlockOrderLinkId } from '~/utils/tradeMatchingEngine'

const POLL_INTERVAL_MS = 4_000
const executingIds = new Set<string>()

const executeTriggeredSell = async (
  client: ReturnType<typeof useBybitClient>,
  rule: ServerAutoTriggerRule,
  livePrice: number
) => {
  if (executingIds.has(rule.id)) return
  executingIds.add(rule.id)

  try {
    const rules = await getSpotInstrumentRules(client, rule.symbol)
    const normalized = normalizeSpotMarketOrder(
      {
        symbol: rule.symbol,
        side: 'Sell',
        orderType: 'Market',
        qty: rule.qty,
        price: livePrice,
      },
      rules
    )

    // Guard against cancellation or modification while instrument rules were being fetched
    const latestRule = getActiveServerTrigger(rule.id)
    if (!latestRule || latestRule.updatedAt !== rule.updatedAt) return

    const response = await client.submitOrder({
      category: 'spot',
      symbol: normalized.symbol,
      side: 'Sell',
      orderType: 'Market',
      qty: normalized.qty,
      marketUnit: 'baseCoin',
      orderLinkId: encodeBlockOrderLinkId(rule.sourceOrderIds),
    })

    if (response.retCode !== 0) {
      throw new Error(response.retMsg || 'Bybit rejected market sell')
    }

    invalidateTradeHistoryCache(rule.symbol)

    saveServerTrigger({
      ...rule,
      status: 'triggered',
      triggeredPrice: livePrice,
      triggeredAt: Date.now(),
      orderId: response.result.orderId,
      updatedAt: Date.now(),
    })

    console.info(`[auto-trigger] Executed ${rule.mode} sell for ${rule.pair}: ${normalized.qty} @ ${livePrice}`)
  } catch (error) {
    const message = getErrorMessage(error, 'Failed to execute trigger sell')
    saveServerTrigger({
      ...rule,
      status: 'failed',
      lastError: message,
      triggeredPrice: livePrice,
      triggeredAt: Date.now(),
      updatedAt: Date.now(),
    })
    console.error(`[auto-trigger] Failed ${rule.pair} (${rule.blockId}):`, message)
  } finally {
    executingIds.delete(rule.id)
  }
}

export default defineNitroPlugin((nitroApp) => {
  // Never start background polling during static prerender builds (nuxt generate)
  if (import.meta.prerender) return

  let polling = false

  const pollOnce = async () => {
    if (polling) return
    const activeRules = listActiveServerTriggers()
    if (activeRules.length === 0) return

    const config = useRuntimeConfig()
    if (!config.bybitApiKey || !config.bybitApiSecret) return

    polling = true
    try {
      const client = useBybitClient()
      const bySymbol = new Map<string, ServerAutoTriggerRule[]>()
      for (const rule of activeRules) {
        const list = bySymbol.get(rule.symbol) ?? []
        list.push(rule)
        bySymbol.set(rule.symbol, list)
      }

      const priceBySymbol = new Map<string, number>()

      if (bySymbol.size === 1) {
        const [onlySymbol] = bySymbol.keys()
        if (onlySymbol) {
          try {
            const tickerRes = await client.getTickers({ category: 'spot', symbol: onlySymbol })
            const livePrice = Number(tickerRes.result?.list?.[0]?.lastPrice)
            if (Number.isFinite(livePrice) && livePrice > 0) {
              priceBySymbol.set(onlySymbol, livePrice)
            }
          } catch (symbolErr) {
            console.error(`[auto-trigger] Ticker poll failed for ${onlySymbol}:`, getErrorMessage(symbolErr, 'Ticker poll error'))
          }
        }
      } else {
        // Fetch all spot tickers in 1 single round-trip when monitoring 2+ pairs
        try {
          const tickerRes = await client.getTickers({ category: 'spot' })
          for (const item of tickerRes.result?.list ?? []) {
            if (!bySymbol.has(item.symbol)) continue
            const livePrice = Number(item.lastPrice)
            if (Number.isFinite(livePrice) && livePrice > 0) {
              priceBySymbol.set(item.symbol, livePrice)
            }
          }
        } catch (batchErr) {
          console.error('[auto-trigger] Batch ticker poll failed:', getErrorMessage(batchErr, 'Ticker poll error'))
        }
      }

      for (const [symbol, symbolRules] of bySymbol.entries()) {
        const livePrice = priceBySymbol.get(symbol)
        if (!livePrice) continue

        for (const rule of symbolRules) {
          if (executingIds.has(rule.id)) continue
          // Re-read after awaiting ticker so cancelled or edited rules are never evaluated stale
          const freshRule = getActiveServerTrigger(rule.id)
          if (!freshRule) continue

          const evaluation = evaluateTriggerRule(freshRule, livePrice)
          if (evaluation.changed) {
            saveServerTrigger(evaluation.rule)
          }
          if (evaluation.shouldExecute) {
            await executeTriggeredSell(client, evaluation.rule, livePrice)
          }
        }
      }
    } finally {
      polling = false
    }
  }

  const timer = setInterval(() => {
    void pollOnce()
  }, POLL_INTERVAL_MS)

  // Allow Node process to exit cleanly during CLI/build tasks
  timer.unref?.()

  nitroApp.hooks.hook('close', () => {
    clearInterval(timer)
  })
})
