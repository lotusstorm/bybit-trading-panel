import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { createSharedComposable, useIntervalFn, useWebSocket } from '@vueuse/core'
import { ref, watch } from 'vue'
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

interface OrderPayload {
  orderId: string
  orderLinkId?: string
  symbol: string
  side: 'Buy' | 'Sell'
  price: string
  qty: string
  leavesQty?: string
  avgPrice?: string
  cumExecQty?: string
  orderStatus: string
  takeProfit?: string
  stopLoss?: string
}

const createBybitWS = () => {
  const auth = useAuthStore()
  const market = useMarketStore()
  const orders = useOrdersStore()

  const balanceUpdates = ref<Array<{ coin: string; walletBalance: number; availableBalance: number }>>([])
  const orderUpdates = ref<OrderPayload[]>([])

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
      const currentSymbol = market.activePair.replace('/', '')
      if (msg.topic === `tickers.${currentSymbol}`) {
        const t = msg.data as TickerPayload
        market.updateTicker({
          price: parseFloat(t.lastPrice),
          priceUsd: parseFloat(t.lastPrice),
          high24h: parseFloat(t.highPrice24h),
          low24h: parseFloat(t.lowPrice24h),
          change24h: (parseFloat(t.prevPrice24h)
            ? ((parseFloat(t.lastPrice) - parseFloat(t.prevPrice24h)) / parseFloat(t.prevPrice24h) * 100)
            : 0),
        })
      }
    } catch (e) {
      console.error('[WS] Public Parse error', e)
    }
  }

  const handlePrivateMessage = (ws: WebSocket, raw: unknown) => {
    if (typeof raw !== 'string' || !raw) return
    try {
      const msg = JSON.parse(raw) as BybitWsMessage

      if (msg.op === 'auth') {
        if (msg.success === true) {
          subscribePrivate(ws)
        } else {
          console.error(`[WS] Private auth rejected: ${msg.ret_msg ?? 'unknown'}`)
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
        const orderDataList = Array.isArray(msg.data) ? msg.data as OrderPayload[] : []
        const currentSymbol = market.activePair.replace('/', '')
        orderDataList.forEach((o) => {
          if (o.symbol === currentSymbol) {
            if (['New', 'PartiallyFilled', 'Untriggered'].includes(o.orderStatus)) {
              const leaves = parseFloat(o.leavesQty ?? '')
              const remainingQty = Number.isFinite(leaves) && leaves > 0 ? leaves : parseFloat(o.qty)
              orders.upsertOrder({
                id: o.orderId,
                type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
                price: parseFloat(o.price),
                qty: remainingQty,
                estProfit: 0,
                status: o.orderStatus,
                orderLinkId: o.orderLinkId || undefined,
                takeProfit: o.takeProfit ? parseFloat(o.takeProfit) : undefined,
                stopLoss: o.stopLoss ? parseFloat(o.stopLoss) : undefined,
              })
            } else if (['Filled', 'Cancelled', 'Rejected', 'Deactivated'].includes(o.orderStatus)) {
              orders.removeOrder(o.orderId)
            }
          }
        })
        if (orderDataList.length > 0) {
          orderUpdates.value = orderDataList
        }
      }
    } catch (e) {
      console.error('[WS] Private Parse error', e)
    }
  }

  const config = useRuntimeConfig()
  const wsHost = config.public.bybitTestnet ? 'wss://stream-testnet.bybit.com' : 'wss://stream.bybit.com'

  const { status: publicStatus, send: publicSend } = useWebSocket(`${wsHost}/v5/public/spot`, {
    autoReconnect: {
      delay: 3_000,
    },
    heartbeat: {
      message: '{"op":"ping"}',
      pongTimeout: 5_000,
      scheduler: heartbeatScheduler,
    },
    onConnected: (ws) => {
      if (import.meta.dev) console.debug('[WS] Connected to Bybit Public')
      subscribeTicker(ws, market.activePair)
    },
    onMessage: (_ws, event) => {
      handlePublicMessage(event.data)
    },
  })

  const { status: privateStatus, open: privateOpen, close: privateClose } = useWebSocket(`${wsHost}/v5/private`, {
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
      if (import.meta.dev) console.debug('[WS] Connected to Bybit Private')
      await authenticatePrivate(ws)
    },
    onMessage: (ws, event) => {
      handlePrivateMessage(ws, event.data)
    },
  })

  const authenticatePrivate = async (ws: WebSocket) => {
    if (!auth.token) return false

    try {
      const { apiKey, expires, signature } = await useApiFetch<{ apiKey: string; expires: number; signature: string }>('/api/bybit/ws-auth', {
        headers: { Authorization: `Bearer ${auth.token}` },
      })
      if (!auth.token) return false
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

      console.error('[WS] Auth failed', e)
      return false
    }
  }

  watch(() => market.activePair, (newPair, oldPair) => {
    if (publicStatus.value === 'OPEN') {
      if (oldPair) unsubscribeTicker({ send: publicSend }, oldPair)
      subscribeTicker({ send: publicSend }, newPair)
    }
  })

  watch(() => auth.token, (newToken) => {
    if (newToken && privateStatus.value === 'CLOSED') {
      privateOpen()
    } else if (!newToken && privateStatus.value !== 'CLOSED') {
      privateClose()
    }
  }, { immediate: true })

  return {
    publicStatus,
    privateStatus,
    balanceUpdates,
    orderUpdates,
  }
}

export const useBybitWS = createSharedComposable(createBybitWS)
