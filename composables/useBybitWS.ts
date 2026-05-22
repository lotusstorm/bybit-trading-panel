import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useWebSocket } from '@vueuse/core'
import { ref, watch } from 'vue'
import { OrderSide } from '~/utils/constants'

export const useBybitWS = () => {
    const auth = useAuthStore()
    const market = useMarketStore()
    const orders = useOrdersStore()

    const balanceUpdate = ref<{ coin: string, walletBalance: number } | null>(null)
    const orderUpdate = ref<any>(null)
    const klineUpdate = ref<any>(null)

    // Public Ticker Stream
    const { status: publicStatus, data: publicData, send: publicSend } = useWebSocket('wss://stream.bybit.com/v5/public/spot', {
        autoReconnect: true,
        heartbeat: {
            message: '{"op":"ping"}',
            interval: 20000
        },
        onConnected: (ws) => {
            console.log('[WS] Connected to Bybit Public')
            subscribeTicker(ws, market.activePair, market.klineInterval)
        }
    })

    // Private Stream (Orders & Wallet)
    const { status: privateStatus, data: privateData, send: privateSend, open: privateOpen } = useWebSocket('wss://stream.bybit.com/v5/private', {
        autoReconnect: true,
        immediate: false, // Don't connect until we have auth
        heartbeat: {
            message: '{"op":"ping"}',
            interval: 20000
        },
        onConnected: async (ws) => {
            console.log('[WS] Connected to Bybit Private')
            await authenticatePrivate(ws)
            subscribePrivate(ws)
        }
    })

    const authenticatePrivate = async (ws: WebSocket | { send: (data: string) => void }) => {
        try {
            const { apiKey, expires, signature } = await useApiFetch<{ apiKey: string, expires: number, signature: string }>('/api/bybit/ws-auth', {
                headers: { Authorization: `Bearer ${auth.token}` }
            })
            ws.send(JSON.stringify({
                op: 'auth',
                args: [apiKey, expires, signature]
            }))
        } catch (e) {
            console.error('[WS] Auth failed', e)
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
        }
    }, { immediate: true })

    // Handler for public data
    watch(publicData, (newData) => {
        if (!newData) return
        try {
            const msg = JSON.parse(newData)
            const currentSymbol = market.activePair.replace('/', '')
            if (msg.topic === `tickers.${currentSymbol}`) {
                const t = msg.data
                market.updateTicker({
                    price: parseFloat(t.lastPrice),
                    priceUsd: parseFloat(t.lastPrice),
                    high24h: parseFloat(t.highPrice24h),
                    low24h: parseFloat(t.lowPrice24h),
                    change24h: (parseFloat(t.prevPrice24h) ? ((parseFloat(t.lastPrice) - parseFloat(t.prevPrice24h)) / parseFloat(t.prevPrice24h) * 100) : 0)
                })
            } else if (msg.topic === `kline.${market.klineInterval}.${currentSymbol}`) {
                klineUpdate.value = msg.data
            }
        } catch (e) {
            console.error('[WS] Public Parse error', e)
        }
    })

    // Handler for private data
    watch(privateData, (newData) => {
        if (!newData) return
        try {
            const msg = JSON.parse(newData)

            if (msg.topic === 'wallet') {
                const wallet = msg.data[0]
                if (wallet && wallet.coin) {
                    wallet.coin.forEach((c: any) => {
                        balanceUpdate.value = { coin: c.coin, walletBalance: parseFloat(c.walletBalance) }
                    })
                }
            }

            if (msg.topic === 'order') {
                const orderDataList = msg.data
                orderDataList.forEach((o: any) => {
                    // Only care about current active pair
                    const currentSymbol = market.activePair.replace('/', '')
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
