import { useAuthStore } from '~/stores/auth'
import { useMarketStore } from '~/stores/market'
import { useOrdersStore } from '~/stores/orders'
import { useWebSocket } from '@vueuse/core'

export const useBybitWS = () => {
    const auth = useAuthStore()
    const market = useMarketStore()
    const orders = useOrdersStore()
    const ticket = ref<string | null>(null)

    // Public Ticker Stream (Can be direct if Bybit allows or proxied)
    // For security, we'll assume we might need a proxy or we use the Bybit direct link if keys aren't needed for public.
    // Bybit Public WS: wss://stream.bybit.com/v5/public/spot

    const { status, data, send, open, close } = useWebSocket('wss://stream.bybit.com/v5/public/spot', {
        autoReconnect: true,
        heartbeat: {
            message: '{"op":"ping"}',
            interval: 20000
        },
        onConnected: (ws) => {
            console.log('[WS] Connected to Bybit Public')
            // Subscribe to ticker
            ws.send(JSON.stringify({
                op: 'subscribe',
                args: ['tickers.SOLUSDT']
            }))
        }
    })

    watch(data, (newData) => {
        try {
            const msg = JSON.parse(newData)
            if (msg.topic === 'tickers.SOLUSDT') {
                const t = msg.data
                market.updateTicker({
                    price: t.lastPrice,
                    priceUsd: t.lastPrice, // Simple mapping for now
                    high24h: t.highPrice24h,
                    low24h: t.lowPrice24h,
                    change24h: (parseFloat(t.prevPrice24h) ? ((parseFloat(t.lastPrice) - parseFloat(t.prevPrice24h)) / parseFloat(t.prevPrice24h) * 100).toFixed(2) + '%' : '0.00%')
                })
            }
        } catch (e) {
            console.error('[WS] Parse error', e)
        }
    })

    return { status }
}
