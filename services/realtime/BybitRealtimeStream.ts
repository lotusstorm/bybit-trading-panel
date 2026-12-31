import { useIntervalFn, useWebSocket } from '@vueuse/core'
import { ref, watch } from 'vue'
import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import type { BalanceUpdate, IExchangeRealtimeStream, OrderStreamUpdate } from '~/types'
import { OrderSide } from '~/utils/constants'
import { isHttpStatusCode } from '~/utils/httpErrors'
import { computeAvailableCoinBalance } from '~/utils/walletBalance'

interface BybitWsMessage {
  op?: string
  success?: boolean
  ret_msg?: string
  topic?: string
  data?: unknown
}

interface TickerPayload {
  lastPrice: string
  highPrice24h: string
  lowPrice24h: string
  prevPrice24h: string
}

interface WalletCoinPayload {
  coin: string
  walletBalance: string
  locked?: string
  free?: string
  totalOrderIM?: string
  totalPositionIM?: string
  bonus?: string
}

interface WalletPayload {
  accountType?: string
  coin?: WalletCoinPayload[]
}

interface BybitOrderPayload {
  category?: string
  orderId: string
  orderLinkId?: string
  symbol: string
  side: 'Buy' | 'Sell'
  price: string
  qty: string
  triggerPrice?: string
  takeProfit?: string
  leavesQty?: string
  avgPrice?: string
  cumExecQty?: string
  orderStatus: string
}

const ACTIVE_STATUSES = new Set(['New', 'PartiallyFilled', 'Untriggered'])
const CLOSED_STATUSES = new Set(['Filled', 'Cancelled', 'PartiallyFilledCanceled', 'Rejected', 'Deactivated'])

export const mapBybitOrderPayload = (raw: BybitOrderPayload): OrderStreamUpdate => {
  const leaves = parseFloat(raw.leavesQty ?? '')
  const cumExec = parseFloat(raw.cumExecQty ?? '')
  const rawQty = parseFloat(raw.qty)
  // On Filled orders (especially quote-unit Market Buys where raw.qty is USDT), prefer cumExecQty (actual filled base qty)
  const qty = CLOSED_STATUSES.has(raw.orderStatus) && Number.isFinite(cumExec) && cumExec > 0
    ? cumExec
    : Number.isFinite(leaves) && leaves > 0
      ? leaves
      : Number.isFinite(rawQty)
        ? rawQty
        : 0
  const parsedPrice = parseFloat(raw.price)
  const avgPrice = parseFloat(raw.avgPrice ?? '')
  return {
    orderId: raw.orderId,
    orderLinkId: raw.orderLinkId || undefined,
    conditional: Number(raw.triggerPrice) > 0,
    takeProfit: Number(raw.takeProfit) || undefined,
    symbol: raw.symbol,
    side: raw.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
    price: parsedPrice > 0 ? parsedPrice : Number(raw.triggerPrice) || 0,
    qty,
    filledQty: Number.isFinite(cumExec) && cumExec > 0 ? cumExec : undefined,
    avgPrice: Number.isFinite(avgPrice) && avgPrice > 0 ? avgPrice : undefined,
    status: raw.orderStatus,
    isActive: ACTIVE_STATUSES.has(raw.orderStatus),
    isFilled: raw.orderStatus === 'Filled',
    isPartiallyFilled: raw.orderStatus === 'PartiallyFilled' || raw.orderStatus === 'PartiallyFilledCanceled',
    isClosed: CLOSED_STATUSES.has(raw.orderStatus),
  }
}

export const mapSpotOrderUpdates = (rows: BybitOrderPayload[]) =>
  rows.filter(row => row.category === 'spot').map(mapBybitOrderPayload)

export const createBybitRealtimeStream = (options: {
  exchangeName: string
  testnet: boolean
}): IExchangeRealtimeStream => {
  const auth = useAuthStore()
  const market = useMarketStore()
  const orders = useOrdersStore()

  const balanceUpdates = ref<BalanceUpdate[]>([])
  const orderUpdates = ref<OrderStreamUpdate[]>([])
  let lastPublicMessageAt = 0
  let lastPrivateMessageAt = 0
  let lastPublicPingAt = 0
  let lastPrivatePingAt = 0
  let privateAuthenticated = false
  let privateConnectedAt = 0

  const heartbeatScheduler = (cb: () => void) => useIntervalFn(cb, 20_000, { immediate: false })

  const safeSend = (ws: WebSocket | { send: (data: string) => void }, payload: Record<string, unknown>) => {
    if (ws instanceof WebSocket && ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(payload))
    return true
  }

  const subscribePrivate = (ws: WebSocket | { send: (data: string) => void }) => {
    safeSend(ws, {
      op: 'subscribe',
      args: ['wallet', 'order'],
    })
  }

  const subscribeTicker = (ws: WebSocket | { send: (data: string) => void }, pair: string) => {
    const symbol = pair.replace('/', '')
    safeSend(ws, {
      op: 'subscribe',
      args: [`tickers.${symbol}`],
    })
  }

  const unsubscribeTicker = (ws: WebSocket | { send: (data: string) => void }, pair: string) => {
    const symbol = pair.replace('/', '')
    safeSend(ws, {
      op: 'unsubscribe',
      args: [`tickers.${symbol}`],
    })
  }

  const handlePublicMessage = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw) return
    try {
      const msg = JSON.parse(raw) as BybitWsMessage
      const activePair = market.activePair
      const currentSymbol = activePair.replace('/', '')
      if (msg.topic === `tickers.${currentSymbol}`) {
        const t = msg.data as TickerPayload | undefined
        if (!t) return
        const lastPrice = parseFloat(t.lastPrice)
        if (!Number.isFinite(lastPrice) || lastPrice <= 0) return
        const prev24h = parseFloat(t.prevPrice24h)
        market.updateTicker({
          price: lastPrice,
          ...(Number.isFinite(prev24h) && prev24h > 0
            ? { change24h: ((lastPrice - prev24h) / prev24h) * 100 }
            : {}),
        }, activePair)
      }
    } catch (e) {
      console.error('[WS:bybit] Public parse error', e)
    }
  }

  const handlePrivateMessage = (ws: WebSocket, raw: unknown) => {
    if (typeof raw !== 'string' || !raw) return
    try {
      const msg = JSON.parse(raw) as BybitWsMessage

      if (msg.op === 'auth') {
        if (msg.success === true) {
          privateAuthenticated = true
          subscribePrivate(ws)
        } else {
          privateAuthenticated = false
          console.error(`[WS:bybit] Private auth rejected: ${msg.ret_msg ?? 'unknown'}`)
          ws.close()
        }
        return
      }

      if (msg.topic === 'wallet') {
        const wallet = Array.isArray(msg.data) ? msg.data[0] as WalletPayload | undefined : undefined
        if (wallet?.coin?.length) {
          balanceUpdates.value = wallet.coin
            .map(c => ({
              coin: c.coin,
              walletBalance: parseFloat(c.walletBalance),
              availableBalance: computeAvailableCoinBalance(c, wallet.accountType),
            }))
            .filter(c => Number.isFinite(c.walletBalance))
        }
      }

      if (msg.topic === 'order') {
        const rawList = Array.isArray(msg.data) ? msg.data as BybitOrderPayload[] : []
        const normalized = mapSpotOrderUpdates(rawList)
        const currentSymbol = market.activePair.replace('/', '')

        for (const update of normalized) {
          if (update.symbol !== currentSymbol) continue
          if (update.isActive) {
            orders.upsertOrder({
              id: update.orderId,
              type: update.side,
              price: update.price,
              qty: update.qty,
              status: update.status,
              orderLinkId: update.orderLinkId,
              conditional: update.conditional,
              takeProfit: update.takeProfit,
            })
          } else if (update.isClosed) {
            orders.removeOrder(update.orderId)
          }
        }

        if (normalized.length > 0) {
          orderUpdates.value = normalized
        }
      }
    } catch (e) {
      console.error('[WS:bybit] Private parse error', e)
    }
  }

  const wsHost = options.testnet ? 'wss://stream-testnet.bybit.com' : 'wss://stream.bybit.com'

  const { status: publicStatus, send: publicSend, open: publicOpen } = useWebSocket(`${wsHost}/v5/public/spot`, {
    autoReconnect: {
      delay: 3_000,
    },
    heartbeat: {
      message: '{"op":"ping"}',
      pongTimeout: 5_000,
      scheduler: heartbeatScheduler,
    },
    onConnected: (ws) => {
      lastPublicMessageAt = Date.now()
      if (import.meta.dev) console.debug('[WS:bybit] Connected to public spot stream')
      subscribeTicker(ws, market.activePair)
    },
    onMessage: (_ws, event) => {
      lastPublicMessageAt = Date.now()
      handlePublicMessage(event.data)
    },
  })

  const { status: privateStatus, send: privateSend, open: privateOpen, close: privateClose } = useWebSocket(`${wsHost}/v5/private`, {
    autoReconnect: {
      delay: 3_000,
    },
    immediate: false,
    heartbeat: {
      message: '{"op":"ping"}',
      pongTimeout: 5_000,
      scheduler: heartbeatScheduler,
    },
    onConnected: async (ws) => {
      privateAuthenticated = false
      privateConnectedAt = Date.now()
      lastPrivateMessageAt = privateConnectedAt
      if (import.meta.dev) console.debug('[WS:bybit] Connected to private stream')
      const sent = await authenticatePrivate(ws)
      if (!sent && auth.isAuthenticated && ws.readyState === WebSocket.OPEN) {
        ws.close()
      }
    },
    onDisconnected: () => {
      privateAuthenticated = false
      privateConnectedAt = 0
    },
    onMessage: (ws, event) => {
      lastPrivateMessageAt = Date.now()
      handlePrivateMessage(ws, event.data)
    },
  })

  const STALE_WS_MS = 35_000
  const PING_WS_MS = 15_000
  const PING_COOLDOWN_MS = 3_000

  // Revive sockets that stalled or closed while Chrome throttled/froze JS in an inactive window
  const ensureConnected = () => {
    const now = Date.now()
    if (publicStatus.value === 'CLOSED') {
      publicOpen()
    } else if (publicStatus.value === 'OPEN') {
      if (lastPublicMessageAt > 0 && now - lastPublicMessageAt > STALE_WS_MS) {
        publicOpen()
      } else if (lastPublicMessageAt > 0 && now - lastPublicMessageAt > PING_WS_MS && now - lastPublicPingAt > PING_COOLDOWN_MS) {
        lastPublicPingAt = now
        publicSend('{"op":"ping"}', false)
      }
    }

    if (auth.isAuthenticated) {
      if (privateStatus.value === 'CLOSED') {
        privateOpen()
      } else if (privateStatus.value === 'OPEN') {
        const authStuck = !privateAuthenticated && privateConnectedAt > 0 && now - privateConnectedAt > 8_000
        if (authStuck || (lastPrivateMessageAt > 0 && now - lastPrivateMessageAt > STALE_WS_MS)) {
          privateOpen()
        } else if (lastPrivateMessageAt > 0 && now - lastPrivateMessageAt > PING_WS_MS && now - lastPrivatePingAt > PING_COOLDOWN_MS) {
          lastPrivatePingAt = now
          privateSend('{"op":"ping"}', false)
        }
      }
    }
  }

  const authenticatePrivate = async (ws: WebSocket) => {
    if (!auth.isAuthenticated) return false
    const token = auth.token

    try {
      const { apiKey, expires, signature } = await useApiFetch<{ apiKey: string; expires: number; signature: string }>('/api/exchange/ws-auth', {
        headers: { Authorization: `Bearer ${auth.token}` },
      })
      if (!token || token !== auth.token) return false
      return safeSend(ws, {
        op: 'auth',
        args: [apiKey, expires, signature],
      })
    } catch (e) {
      if (isHttpStatusCode(e, 401)) {
        auth.logout()
        privateClose()
        return false
      }

      console.error('[WS:bybit] Auth failed', e)
      return false
    }
  }

  watch(() => market.activePair, (newPair, oldPair) => {
    if (publicStatus.value === 'OPEN') {
      if (oldPair) unsubscribeTicker({ send: publicSend }, oldPair)
      subscribeTicker({ send: publicSend }, newPair)
    }
  })

  watch(() => auth.storageId, (newToken, previous) => {
    if (previous && newToken && previous !== newToken) {
      privateClose()
      privateOpen()
      return
    }
    if (newToken && privateStatus.value === 'CLOSED') {
      privateOpen()
    } else if (!newToken && privateStatus.value !== 'CLOSED') {
      privateClose()
    }
  }, { immediate: true })

  return {
    exchangeId: 'bybit',
    exchangeName: options.exchangeName,
    publicStatus,
    privateStatus,
    balanceUpdates,
    orderUpdates,
    ensureConnected,
  }
}
