import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useVirtualOrdersStore } from '~/stores/virtualOrders'
import { createSharedComposable, useWebSocket } from '@vueuse/core'
import { ref, watch } from 'vue'
import { OrderSide } from '~/utils/constants'
import { isHttpStatusCode } from '~/utils/httpErrors'
import { getVirtualSellPlanOrderSourceId } from '~/utils/virtualSellPlans'

interface BybitWsMessage {
    topic?: string
    data?: unknown
}

interface TickerPayload {
    lastPrice: string
    highPrice24h: string
    lowPrice24h: string
    prevPrice24h: string
}

interface KlinePayload {
    start: number | string
    open: string
    high: string
    low: string
    close: string
    volume: string
    turnover: string
}

interface WalletCoinPayload {
    coin: string
    walletBalance: string
}

interface WalletPayload {
    coin?: WalletCoinPayload[]
}

interface OrderPayload {
    orderId: string
    symbol: string
    side: 'Buy' | 'Sell'
    price: string
    qty: string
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
    const virtualOrders = useVirtualOrdersStore()

    const balanceUpdate = ref<{ coin: string, walletBalance: number } | null>(null)
    const orderUpdate = ref<OrderPayload | null>(null)
    const klineUpdate = ref<KlinePayload[] | null>(null)

    // Public Ticker Stream
    const { status: publicStatus, data: publicData, send: publicSend } = useWebSocket('wss://stream.bybit.com/v5/public/spot', {
        autoReconnect: true,
        heartbeat: {
            message: '{"op":"ping"}',
            interval: 20000
        },
        onConnected: (ws) => {
            if (import.meta.dev) console.debug('[WS] Connected to Bybit Public')
            subscribeTicker(ws, market.activePair, market.klineInterval)
        }
    })

    // Private Stream (Orders & Wallet)
    const { status: privateStatus, data: privateData, open: privateOpen, close: privateClose } = useWebSocket('wss://stream.bybit.com/v5/private', {
        autoReconnect: true,
        immediate: false, // Don't connect until we have auth
        heartbeat: {
            message: '{"op":"ping"}',
            interval: 20000
        },
        onConnected: async (ws) => {
            if (import.meta.dev) console.debug('[WS] Connected to Bybit Private')
            const authenticated = await authenticatePrivate(ws)
            if (authenticated) subscribePrivate(ws)
        }
    })

    const authenticatePrivate = async (ws: WebSocket | { send: (data: string) => void }) => {
        if (!auth.token) return false

        try {
            const { apiKey, expires, signature } = await useApiFetch<{ apiKey: string, expires: number, signature: string }>('/api/bybit/ws-auth', {
                headers: { Authorization: `Bearer ${auth.token}` }
            })
            ws.send(JSON.stringify({
                op: 'auth',
                args: [apiKey, expires, signature]
            }))
            return true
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

    const subscribePrivate = (ws: WebSocket | { send: (data: string) => void }) => {
        ws.send(JSON.stringify({
            op: 'subscribe',
            args: ['wallet', 'order']
        }))
    }

    const subscribeTicker = (ws: WebSocket | { send: (data: string) => void }, pair: string, interval: string) => {
        const symbol = pair.replace('/', '')
        ws.send(JSON.stringify({
            op: 'subscribe',
            args: [`tickers.${symbol}`, `kline.${interval}.${symbol}`]
        }))
    }

    const getPairFromSymbol = (symbol: string) => {
        const knownPair = market.availablePairs.find(pair => pair.replace('/', '') === symbol)
        if (knownPair) return knownPair
        if (symbol.endsWith('USDT')) return `${symbol.slice(0, -4)}/USDT`
        return symbol
    }

    const unsubscribeTicker = (ws: WebSocket | { send: (data: string) => void }, pair: string, interval: string) => {
        const symbol = pair.replace('/', '')
        ws.send(JSON.stringify({
            op: 'unsubscribe',
            args: [`tickers.${symbol}`, `kline.${interval}.${symbol}`]
        }))
    }

    // Watch for pair or interval change to update public ticker subscription
    watch([() => market.activePair, () => market.klineInterval], ([newPair, newInterval], [oldPair, oldInterval]) => {
        if (publicStatus.value === 'OPEN') {
            if (oldPair && oldInterval) unsubscribeTicker({ send: publicSend }, oldPair, oldInterval as string)
            subscribeTicker({ send: publicSend }, newPair, newInterval as string)
        }
    })

    // Connect private WS when token is available
    watch(() => auth.token, (newToken) => {
        if (newToken && privateStatus.value === 'CLOSED') {
            privateOpen()
        } else if (!newToken && privateStatus.value === 'OPEN') {
            privateClose()
        }
    }, { immediate: true })

    // Handler for public data
    watch(publicData, (newData) => {
        if (!newData) return
        try {
            const msg = JSON.parse(newData) as BybitWsMessage
            const currentSymbol = market.activePair.replace('/', '')
            if (msg.topic === `tickers.${currentSymbol}`) {
                const t = msg.data as TickerPayload
                market.updateTicker({
                    price: parseFloat(t.lastPrice),
                    priceUsd: parseFloat(t.lastPrice),
                    high24h: parseFloat(t.highPrice24h),
                    low24h: parseFloat(t.lowPrice24h),
                    change24h: (parseFloat(t.prevPrice24h) ? ((parseFloat(t.lastPrice) - parseFloat(t.prevPrice24h)) / parseFloat(t.prevPrice24h) * 100) : 0)
                })
            } else if (msg.topic === `kline.${market.klineInterval}.${currentSymbol}`) {
                klineUpdate.value = Array.isArray(msg.data) ? msg.data as KlinePayload[] : null
            }
        } catch (e) {
            console.error('[WS] Public Parse error', e)
        }
    })

    // Handler for private data
    watch(privateData, (newData) => {
        if (!newData) return
        try {
            const msg = JSON.parse(newData) as BybitWsMessage

            if (msg.topic === 'wallet') {
                const wallet = Array.isArray(msg.data) ? msg.data[0] as WalletPayload | undefined : undefined
                if (wallet && wallet.coin) {
                    wallet.coin.forEach((c) => {
                        balanceUpdate.value = { coin: c.coin, walletBalance: parseFloat(c.walletBalance) }
                    })
                }
            }

            if (msg.topic === 'order') {
                const orderDataList = Array.isArray(msg.data) ? msg.data as OrderPayload[] : []
                orderDataList.forEach((o) => {
                    const currentSymbol = market.activePair.replace('/', '')
                    const orderPair = getPairFromSymbol(o.symbol)

                    const executedQty = parseFloat(o.cumExecQty || '0')
                    const hasExecutedBuy = o.side === 'Buy'
                        && ['PartiallyFilled', 'Filled'].includes(o.orderStatus)
                        && executedQty > 0

                    if (hasExecutedBuy) {
                        const entryPrice = parseFloat(o.avgPrice || o.price)
                        virtualOrders.createTrailingSellFromBuy(orderPair, {
                            sourceOrderId: getVirtualSellPlanOrderSourceId(o.orderId),
                            entryPrice,
                            qty: executedQty,
                            currentPrice: o.symbol === currentSymbol ? market.currentTicker.price : entryPrice,
                        })
                    }

                    // Keep the active orders table scoped to the currently selected pair.
                    if (o.symbol === currentSymbol) {
                        if (['New', 'PartiallyFilled', 'Untriggered'].includes(o.orderStatus)) {
                            orders.upsertOrder({
                                id: o.orderId,
                                type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
                                price: parseFloat(o.price),
                                qty: parseFloat(o.qty),
                                estProfit: 0, // Will be recalculated by UI if needed
                                status: o.orderStatus,
                                takeProfit: o.takeProfit ? parseFloat(o.takeProfit) : undefined,
                                stopLoss: o.stopLoss ? parseFloat(o.stopLoss) : undefined,
                            })
                        } else if (['Filled', 'Cancelled', 'Rejected', 'Deactivated'].includes(o.orderStatus)) {
                            orders.removeOrder(o.orderId)
                        }
                        orderUpdate.value = o
                    }
                })
            }
        } catch (e) {
            console.error('[WS] Private Parse error', e)
        }
    })

    return {
        publicStatus,
        privateStatus,
        balanceUpdate,
        orderUpdate,
        klineUpdate
    }
}

export const useBybitWS = createSharedComposable(createBybitWS)
