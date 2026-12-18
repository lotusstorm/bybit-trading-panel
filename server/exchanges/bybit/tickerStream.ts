import type { ExchangeTickerStreamHandlers, IExchangeTickerStream } from '../types'

const MAINNET_WS_URL = 'wss://stream.bybit.com/v5/public/spot'
const TESTNET_WS_URL = 'wss://stream-testnet.bybit.com/v5/public/spot'
const WS_HEARTBEAT_MS = 18_000
const WS_MAX_ARGS_PER_FRAME = 10

export class BybitPublicTickerStream implements IExchangeTickerStream {
  private ws: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined
  private readonly subscribedSymbols = new Set<string>()
  private desiredSymbols = new Set<string>()
  private closed = false

  constructor(
    testnet: boolean,
    private readonly handlers: ExchangeTickerStreamHandlers
  ) {
    if (typeof WebSocket === 'undefined') {
      throw new Error('Global WebSocket is unavailable in this runtime')
    }

    const wsUrl = testnet ? TESTNET_WS_URL : MAINNET_WS_URL
    const sock = new WebSocket(wsUrl)
    this.ws = sock

    sock.onopen = () => {
      if (this.ws !== sock || this.closed) return
      this.subscribedSymbols.clear()
      this.syncSubscriptions()
      if (this.ws !== sock || this.closed) return
      this.startHeartbeat(sock)
      this.handlers.onOpen()
    }

    sock.onmessage = (event) => {
      if (this.ws !== sock || this.closed) return
      this.handlers.onFrame?.()
      if (typeof event.data !== 'string' || !event.data) return
      try {
        const msg = JSON.parse(event.data) as {
          topic?: string
          data?: { symbol?: string; lastPrice?: string }
        }
        if (!msg.topic?.startsWith('tickers.') || !msg.data?.lastPrice) return
        const symbol = (msg.data.symbol || msg.topic.slice('tickers.'.length)).toUpperCase()
        const livePrice = Number(msg.data.lastPrice)
        if (Number.isFinite(livePrice) && livePrice > 0) {
          this.handlers.onTick(symbol, livePrice)
        }
      } catch {
        // Ignore malformed WS frames
      }
    }

    sock.onerror = () => {
      // Close event handles cleanup + reconnect
    }

    sock.onclose = () => {
      if (this.ws !== sock) return
      this.ws = null
      this.stopHeartbeat()
      this.subscribedSymbols.clear()
      if (!this.closed) {
        this.handlers.onClose()
      }
    }
  }

  private startHeartbeat(sock: WebSocket) {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      if (this.closed || this.ws !== sock) {
        this.stopHeartbeat()
        return
      }
      if (!this.sendJson({ op: 'ping' })) {
        this.closeAndNotify()
      }
    }, WS_HEARTBEAT_MS)
    this.heartbeatTimer.unref?.()
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = undefined
    }
  }

  private sendJson(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    try {
      this.ws.send(JSON.stringify(payload))
      return true
    } catch (error) {
      this.handlers.onError?.(error instanceof Error ? error : new Error(String(error)))
      return false
    }
  }

  private syncSubscriptions() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return

    const toSubscribe: string[] = []
    for (const sym of this.desiredSymbols) {
      if (!this.subscribedSymbols.has(sym)) toSubscribe.push(sym)
    }

    const toUnsubscribe: string[] = []
    for (const sym of [...this.subscribedSymbols]) {
      if (!this.desiredSymbols.has(sym)) toUnsubscribe.push(sym)
    }

    for (let i = 0; i < toSubscribe.length; i += WS_MAX_ARGS_PER_FRAME) {
      const batch = toSubscribe.slice(i, i + WS_MAX_ARGS_PER_FRAME)
      if (this.sendJson({ op: 'subscribe', args: batch.map(s => `tickers.${s}`) })) {
        for (const sym of batch) this.subscribedSymbols.add(sym)
      } else {
        this.closeAndNotify()
        return
      }
    }

    for (let i = 0; i < toUnsubscribe.length; i += WS_MAX_ARGS_PER_FRAME) {
      const batch = toUnsubscribe.slice(i, i + WS_MAX_ARGS_PER_FRAME)
      if (this.sendJson({ op: 'unsubscribe', args: batch.map(s => `tickers.${s}`) })) {
        for (const sym of batch) this.subscribedSymbols.delete(sym)
      } else {
        this.closeAndNotify()
        return
      }
    }
  }

  private closeAndNotify() {
    const wasClosed = this.closed
    this.close()
    if (!wasClosed) this.handlers.onClose()
  }

  isOpen(): boolean {
    return Boolean(!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN)
  }

  isSubscribed(symbols: Iterable<string>): boolean {
    if (!this.isOpen()) return false
    for (const sym of symbols) {
      if (!this.subscribedSymbols.has(sym.toUpperCase())) return false
    }
    return true
  }

  setSymbols(symbols: Iterable<string>): void {
    this.desiredSymbols = new Set([...symbols].map(s => s.toUpperCase()).filter(Boolean))
    this.syncSubscriptions()
  }

  close(): void {
    this.closed = true
    this.stopHeartbeat()
    this.subscribedSymbols.clear()
    if (this.ws) {
      const sock = this.ws
      this.ws = null
      try {
        sock.onopen = null
        sock.onmessage = null
        sock.onerror = null
        sock.onclose = null
        sock.close()
      } catch {
        // Ignore close errors
      }
    }
  }
}
