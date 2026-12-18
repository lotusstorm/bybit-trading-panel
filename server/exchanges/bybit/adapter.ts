import crypto from 'node:crypto'
import type {
  ExchangeAmendOrderRequest,
  ExchangeCancelOrderRequest,
  ExchangeLimitOrderRequest,
  ExchangeMarketOrderRequest,
  ExchangeOrderResult,
  ExchangeTickerStreamHandlers,
  IExchangeTickerStream,
  IServerExchange,
  OrderLookup,
  OrderState,
} from '../types'
import { BybitRestClient, type BybitActiveOrderItem } from './client'
import { extractBaseCoin, fetchBybitExecutionsRange } from './executions'
import { BybitPublicTickerStream } from './tickerStream'
import type { BalanceMode, ExchangeWsAuthPayload, InstrumentRules, OrderData, SpotKlineCandle, SpotTickerPrice, TradeData } from '~/types'
import { OrderSide } from '~/utils/constants'
import { computeAvailableCoinBalance, type BybitCoinBalanceLike } from '~/utils/walletBalance'

const ACTIVE_ORDER_LIMIT = 50
const MAX_ORDER_PAGES = 5
const ACTIVE_ORDER_STATUSES = ['Created', 'New', 'PartiallyFilled', 'Untriggered'] as const

interface BybitRawSpotInstrument {
  symbol?: string
  baseCoin?: string
  quoteCoin?: string
  status?: string
  lotSizeFilter?: {
    basePrecision?: string
    quotePrecision?: string
    minOrderQty?: string
    maxOrderQty?: string
    minOrderAmt?: string
    maxOrderAmt?: string
    maxLimitOrderQty?: string
    maxMarketOrderQty?: string
  }
  priceFilter?: {
    tickSize?: string
  }
}

interface WalletCoinBalance extends BybitCoinBalanceLike {
  coin: string
}

const readPositiveFilterNumber = (value: unknown, fallback = 0) => {
  const numberValue = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback
}

const mapBybitSpotInstrumentRules = (item: BybitRawSpotInstrument): InstrumentRules | null => {
  if (!item.symbol || !item.baseCoin || !item.quoteCoin || item.status !== 'Trading') return null

  const lotSizeFilter = item.lotSizeFilter ?? {}
  const priceFilter = item.priceFilter ?? {}
  const qtyStep = lotSizeFilter.basePrecision || lotSizeFilter.minOrderQty
  const quotePrecision = lotSizeFilter.quotePrecision || '0.01'
  const tickSize = priceFilter.tickSize
  if (!qtyStep || !tickSize || !readPositiveFilterNumber(qtyStep) || !readPositiveFilterNumber(tickSize)) return null

  return {
    symbol: item.symbol,
    pair: `${item.baseCoin}/${item.quoteCoin}`,
    baseCoin: item.baseCoin,
    quoteCoin: item.quoteCoin,
    status: item.status,
    qtyStep,
    quotePrecision,
    tickSize,
    minOrderQty: readPositiveFilterNumber(lotSizeFilter.minOrderQty),
    maxOrderQty: readPositiveFilterNumber(lotSizeFilter.maxLimitOrderQty || lotSizeFilter.maxOrderQty),
    minOrderAmt: readPositiveFilterNumber(lotSizeFilter.minOrderAmt),
    maxMarketOrderQty: readPositiveFilterNumber(lotSizeFilter.maxMarketOrderQty || lotSizeFilter.maxOrderQty),
    maxOrderAmt: lotSizeFilter.maxMarketOrderQty ? 0 : readPositiveFilterNumber(lotSizeFilter.maxOrderAmt),
  }
}

interface BybitExchangeOptions {
  apiKey?: string
  apiSecret?: string
  testnet?: boolean
}

export const bybitStorageId = (apiKey: string, testnet: boolean): string => {
  const account = crypto.createHash('sha256').update(apiKey.trim()).digest('hex').slice(0, 24)
  return `bybit-${testnet ? 'testnet' : 'mainnet'}-${account}`
}

export class BybitServerExchange implements IServerExchange {
  readonly id = 'bybit'
  readonly displayName = 'Bybit'
  readonly storageId: string

  private readonly apiKey: string
  private readonly apiSecret: string
  private readonly testnet: boolean
  private readonly client: BybitRestClient

  constructor(options: BybitExchangeOptions) {
    this.apiKey = (options.apiKey || '').trim()
    this.apiSecret = (options.apiSecret || '').trim()
    this.testnet = Boolean(options.testnet)
    this.storageId = bybitStorageId(this.apiKey, this.testnet)
    this.client = new BybitRestClient({
      key: this.apiKey,
      secret: this.apiSecret,
      testnet: this.testnet,
    })
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0 && this.apiSecret.length > 0
  }

  getConfigWarnings(): string[] {
    if (!this.isConfigured()) {
      return ['BYBIT_API_KEY or BYBIT_API_SECRET is missing. Exchange private API routes will fail.']
    }
    return []
  }

  private assertConfigured() {
    if (!this.isConfigured()) {
      throw createError({
        statusCode: 500,
        statusMessage: 'Bybit API keys are not configured in .env',
      })
    }
  }

  async fetchSpotInstruments(): Promise<InstrumentRules[]> {
    const response = await this.client.getInstrumentsInfo({ category: 'spot' })
    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    return ((response.result?.list ?? []) as BybitRawSpotInstrument[])
      .map(mapBybitSpotInstrumentRules)
      .filter((item): item is InstrumentRules => Boolean(item))
      .sort((a, b) => a.pair.localeCompare(b.pair))
  }

  async fetchSpotInstrument(symbol: string): Promise<InstrumentRules | null> {
    const normalizedSymbol = symbol.trim().toUpperCase()
    const response = await this.client.getInstrumentsInfo({
      category: 'spot',
      symbol: normalizedSymbol,
    })

    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    const instrument = ((response.result?.list ?? []) as BybitRawSpotInstrument[])
      .find(item => item.symbol === normalizedSymbol)
    return instrument ? mapBybitSpotInstrumentRules(instrument) : null
  }

  async fetchSpotTickers(symbols?: string[]): Promise<Record<string, SpotTickerPrice>> {
    const normalizedList = (symbols ?? []).map(s => s.trim().toUpperCase()).filter(Boolean)
    const singleSymbol = normalizedList.length === 1 ? normalizedList[0] : undefined
    const response = await this.client.getTickers(
      singleSymbol ? { category: 'spot', symbol: singleSymbol } : { category: 'spot' }
    )
    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    const bySymbol: Record<string, SpotTickerPrice> = {}
    for (const item of response.result?.list ?? []) {
      const sym = item.symbol?.trim().toUpperCase()
      const price = Number(item.lastPrice)
      if (!sym || !Number.isFinite(price) || price <= 0) continue
      const prev = Number(item.prevPrice24h)
      const change24h = Number.isFinite(prev) && prev > 0 ? ((price - prev) / prev) * 100 : 0
      bySymbol[sym] = { price, change24h }
    }
    return bySymbol
  }

  async fetchSpotKlines(symbol: string, intervalMinutes = 15, limit = 20): Promise<SpotKlineCandle[]> {
    const normalizedSymbol = symbol.trim().toUpperCase()
    const safeLimit = Math.min(1000, Math.max(2, Math.floor(limit)))
    const response = await this.client.getKline({
      category: 'spot',
      symbol: normalizedSymbol,
      interval: intervalMinutes === 1440 ? 'D' : String(intervalMinutes),
      limit: safeLimit,
    })
    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    const candles: SpotKlineCandle[] = []
    for (const row of response.result?.list ?? []) {
      const timestamp = Number(row[0])
      const open = Number(row[1])
      const high = Number(row[2])
      const low = Number(row[3])
      const close = Number(row[4])
      if (
        !Number.isFinite(timestamp) || timestamp <= 0
        || !Number.isFinite(open) || open <= 0
        || !Number.isFinite(high) || high <= 0
        || !Number.isFinite(low) || low <= 0
        || !Number.isFinite(close) || close <= 0
      ) continue
      candles.push({ timestamp, open, high, low, close })
    }
    return candles.toSorted((a, b) => a.timestamp - b.timestamp)
  }

  openPublicTickerStream(handlers: ExchangeTickerStreamHandlers): IExchangeTickerStream {
    return new BybitPublicTickerStream(this.testnet, handlers)
  }

  async getBalance(coin: string, mode: BalanceMode): Promise<number> {
    this.assertConfigured()
    const normalizedCoin = coin.trim().toUpperCase()

    let response = await this.client.getWalletBalance({
      accountType: 'UNIFIED',
      coin: normalizedCoin,
    })

    // On Unified Trading Accounts, querying a specific coin with no wallet entry can return 10001/10016
    if (response.retCode === 10001 || response.retCode === 10016) {
      response = await this.client.getWalletBalance({ accountType: 'UNIFIED' })
    }

    // Classic account fallback if UNIFIED fails
    if (response.retCode === 10001 || response.retCode === 10016) {
      response = await this.client.getWalletBalance({
        accountType: 'SPOT',
        coin: normalizedCoin,
      })
    }

    if (response.retCode !== 0) {
      console.error(`[exchange:bybit] Error fetching balance (${normalizedCoin}): ${response.retCode} - ${response.retMsg}`)
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    const account = response.result?.list?.[0]
    const coins = account?.coin as WalletCoinBalance[] | undefined
    const asset = coins?.find(c => c.coin.toUpperCase() === normalizedCoin)

    if (mode === 'available') {
      return computeAvailableCoinBalance(asset, account?.accountType)
    }

    const bal = Number(asset?.walletBalance)
    return Number.isFinite(bal) && bal > 0 ? bal : 0
  }

  async getOrderState(order: OrderLookup): Promise<OrderState | null> {
    this.assertConfigured()
    const { symbol, orderId, orderLinkId, submittedAt } = order
    if (!orderId && !orderLinkId) throw new Error('Order identifier required')
    for (const history of [false, true]) {
      const startTime = history && submittedAt ? Math.max(0, submittedAt - 60_000) : undefined
      const response = await this.client.lookupOrder({ symbol, orderId, orderLinkId, startTime }, history)
      if (response.retCode !== 0) throw new Error('Order status unavailable')
      const item = response.result?.list?.find(row => row.symbol === symbol
        && (!orderId || row.orderId === orderId) && (!orderLinkId || row.orderLinkId === orderLinkId))
      if (!item) continue
      const status = item.orderStatus === 'Filled' ? 'filled'
        : item.orderStatus === 'Rejected' ? 'rejected'
          : ['Cancelled', 'PartiallyFilledCanceled', 'Deactivated'].includes(item.orderStatus) ? 'cancelled' : 'open'
      const filledQty = Number(item.cumExecQty ?? NaN)
      const filledValue = Number(item.cumExecValue || 0)
      const avgPrice = Number(item.avgPrice) || (filledQty > 0 ? filledValue / filledQty : 0)
      if (!Number.isFinite(filledQty) || filledQty < 0 || !Number.isFinite(avgPrice)
        || (filledQty > 0 && avgPrice <= 0)
        || (['Filled', 'PartiallyFilledCanceled'].includes(item.orderStatus) && !(filledQty > 0))) return null
      let netFilledQty = filledQty
      if (item.side === 'Buy' && filledQty > 0) {
        const baseCoin = extractBaseCoin(symbol)
        const hasFeeDetail = Boolean(item.cumFeeDetail && typeof item.cumFeeDetail === 'object' && Object.keys(item.cumFeeDetail).length > 0)
        const feeCurrency = item.feeCurrency?.trim().toUpperCase()
        const rawBaseFee = hasFeeDetail
          ? Number(item.cumFeeDetail![baseCoin] ?? 0)
          : (!feeCurrency || feeCurrency === baseCoin ? Number(item.cumExecFee ?? 0) : 0)
        if (Number.isFinite(rawBaseFee) && rawBaseFee > 0 && rawBaseFee < filledQty) {
          netFilledQty = filledQty - rawBaseFee
        }
      }
      return {
        orderId: item.orderId, status, orderedQty: Number(item.qty), filledQty, netFilledQty,
        filledValue: filledValue > 0 ? filledValue : avgPrice * filledQty,
        avgPrice, updatedAt: Number(item.updatedTime) || Date.now(),
      }
    }
    return null
  }

  async getActiveOrders(symbol: string): Promise<OrderData[]> {
    this.assertConfigured()
    const normalizedSymbol = symbol.trim().toUpperCase()
    const allRawOrders: BybitActiveOrderItem[] = []

    let cursor: string | undefined
    const seenCursors = new Set<string>()

    for (let page = 0; page < MAX_ORDER_PAGES; page++) {
      const response = await this.client.getActiveOrders({
        category: 'spot',
        symbol: normalizedSymbol,
        openOnly: 0,
        limit: ACTIVE_ORDER_LIMIT,
        cursor,
      })

      if (response.retCode !== 0) {
        console.error(`[exchange:bybit] Error fetching orders (${normalizedSymbol}): ${response.retCode} - ${response.retMsg}`)
        throw createError({ statusCode: 400, statusMessage: response.retMsg })
      }

      const list = response.result?.list ?? []
      allRawOrders.push(...list)

      const nextCursor = response.result?.nextPageCursor || undefined
      if (!nextCursor) break
      if (seenCursors.has(nextCursor) || page === MAX_ORDER_PAGES - 1) {
        throw createError({ statusCode: 503, statusMessage: 'Список активных ордеров неполон' })
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }

    return allRawOrders
      .filter(o => ACTIVE_ORDER_STATUSES.includes(o.orderStatus as typeof ACTIVE_ORDER_STATUSES[number]))
      .map((o) => {
        const leaves = Number(o.leavesQty)
        const qty = Number.isFinite(leaves) && leaves > 0 ? leaves : Number(o.qty)
        return {
          id: o.orderId,
          type: o.side === 'Buy' ? OrderSide.BUY : OrderSide.SELL,
          price: Number(o.price) || Number(o.triggerPrice) || 0,
          conditional: Number(o.triggerPrice) > 0,
          takeProfit: Number(o.takeProfit) || undefined,
          qty,
          status: o.orderStatus,
          orderLinkId: o.orderLinkId || undefined,
        }
      })
  }

  async fetchTradeHistoryRange(symbol: string, startMs: number, endMs: number): Promise<TradeData[]> {
    this.assertConfigured()
    return fetchBybitExecutionsRange(this.client, symbol.trim().toUpperCase(), startMs, endMs)
  }

  async createLimitOrder(order: ExchangeLimitOrderRequest): Promise<ExchangeOrderResult> {
    this.assertConfigured()
    const response = await this.client.submitOrder({
      category: 'spot',
      symbol: order.symbol,
      side: order.side,
      orderType: 'Limit',
      qty: order.qty,
      price: order.price,
      orderLinkId: order.orderLinkId,
    })

    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: `${response.retCode}: ${response.retMsg}` })
    }

    return { orderId: response.result.orderId }
  }

  async createMarketOrder(order: ExchangeMarketOrderRequest): Promise<ExchangeOrderResult> {
    this.assertConfigured()
    const response = await this.client.submitOrder({
      category: 'spot',
      symbol: order.symbol,
      side: order.side,
      orderType: 'Market',
      qty: order.qty,
      marketUnit: order.marketUnit,
      orderLinkId: order.orderLinkId,
    })

    if (response.retCode !== 0) {
      throw createError({
        statusCode: 400,
        statusMessage: `${response.retCode}: ${response.retMsg || 'Bybit rejected market order'}`,
      })
    }

    return { orderId: response.result.orderId }
  }

  async amendOrder(order: ExchangeAmendOrderRequest): Promise<ExchangeOrderResult> {
    this.assertConfigured()
    const response = await this.client.amendOrder({
      category: 'spot',
      symbol: order.symbol,
      orderId: order.orderId,
      price: order.price,
      qty: order.qty,
    })

    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }

    return { orderId: response.result?.orderId || order.orderId }
  }

  async cancelOrder(order: ExchangeCancelOrderRequest): Promise<void> {
    this.assertConfigured()
    const response = await this.client.cancelOrder({
      category: 'spot',
      symbol: order.symbol,
      orderId: order.orderId,
    })

    if (response.retCode !== 0) {
      throw createError({ statusCode: 400, statusMessage: response.retMsg })
    }
  }

  async createRealtimeAuthPayload(): Promise<ExchangeWsAuthPayload> {
    this.assertConfigured()
    const expires = Date.now() + 30_000 // 30s window handles minor local clock skew
    const signature = crypto
      .createHmac('sha256', this.apiSecret)
      .update(`GET/realtime${expires}`)
      .digest('hex')

    return {
      apiKey: this.apiKey,
      expires,
      signature,
    }
  }
}
