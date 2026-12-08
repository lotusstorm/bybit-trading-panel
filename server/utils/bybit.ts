import crypto from 'node:crypto'

const MAINNET_BASE_URL = 'https://api.bybit.com'
const TESTNET_BASE_URL = 'https://api-testnet.bybit.com'
const RECV_WINDOW = '5000'
const REQUEST_TIMEOUT_MS = 15_000

export interface BybitApiResponse<T> {
  retCode: number
  retMsg: string
  result: T
  time?: number
}

export interface BybitTickerItem {
  symbol: string
  lastPrice: string
  prevPrice24h?: string
  highPrice24h?: string
  lowPrice24h?: string
}

export interface BybitActiveOrderItem {
  orderId: string
  orderLinkId?: string
  side: 'Buy' | 'Sell' | string
  price: string
  qty: string
  leavesQty?: string
  orderStatus: string
  takeProfit?: string
  stopLoss?: string
}

export interface BybitWalletAccountItem {
  accountType?: string
  coin?: Array<{
    coin: string
    walletBalance?: string
    locked?: string
    free?: string
    totalOrderIM?: string
    totalPositionIM?: string
    bonus?: string
  }>
}

export interface BybitExecutionItem {
  execId: string
  orderId: string
  orderLinkId?: string
  side: 'Buy' | 'Sell'
  execPrice: string
  execQty: string
  execValue: string
  execFee: string
  feeCurrency?: string
  execTime: string
}

const encodeQueryValue = (key: string, raw: string): string => {
  if (key === 'cursor') {
    // Bybit V5 nextPageCursor often arrives already percent-encoded (e.g. "132766%3A2%2C132766%3A2").
    // Decode once when valid so we never double-encode "%3A" into "%253A".
    try {
      return encodeURIComponent(decodeURIComponent(raw))
    } catch {
      return encodeURIComponent(raw)
    }
  }
  return encodeURIComponent(raw)
}

export const serializeBybitQuery = (params?: Record<string, unknown>): string => {
  if (!params) return ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    parts.push(`${encodeURIComponent(key)}=${encodeQueryValue(key, String(value))}`)
  }
  return parts.join('&')
}

export const stripUndefined = (params?: Record<string, unknown>): Record<string, unknown> => {
  if (!params) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

export const signBybitV5Payload = ({
  timestamp,
  apiKey,
  apiSecret,
  recvWindow = RECV_WINDOW,
  payload,
}: {
  timestamp: string
  apiKey: string
  apiSecret: string
  recvWindow?: string
  payload: string
}): string => {
  return crypto
    .createHmac('sha256', apiSecret)
    .update(`${timestamp}${apiKey}${recvWindow}${payload}`)
    .digest('hex')
}

export class BybitRestClient {
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly apiSecret: string
  private timeOffsetMs = 0
  private syncTimePromise: Promise<void> | null = null

  constructor(options: { key: string; secret: string; testnet?: boolean }) {
    this.apiKey = options.key
    this.apiSecret = options.secret
    this.baseUrl = options.testnet ? TESTNET_BASE_URL : MAINNET_BASE_URL
  }

  private async syncServerTime(): Promise<void> {
    if (this.syncTimePromise) return this.syncTimePromise

    this.syncTimePromise = (async () => {
      try {
        const res = await fetch(`${this.baseUrl}/v5/market/time`, {
          signal: AbortSignal.timeout(8_000),
        })
        if (!res.ok) return
        const json = await res.json() as BybitApiResponse<{ timeSecond?: string; timeNano?: string }>
        const serverMs = json.result?.timeNano
          ? Math.floor(Number(json.result.timeNano) / 1e6)
          : json.result?.timeSecond
            ? Number(json.result.timeSecond) * 1000
            : 0
        if (Number.isFinite(serverMs) && serverMs > 0) {
          this.timeOffsetMs = serverMs - Date.now()
        }
      } catch {
        // Keep current offset on transient network failure
      } finally {
        this.syncTimePromise = null
      }
    })()

    return this.syncTimePromise
  }

  private async request<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    params?: Record<string, unknown>,
    isPrivate = false,
    allowTimeRetry = true
  ): Promise<BybitApiResponse<T>> {
    const query = method === 'GET' ? serializeBybitQuery(params) : ''
    const bodyStr = method === 'POST' ? JSON.stringify(stripUndefined(params)) : ''
    const url = `${this.baseUrl}${endpoint}${query ? `?${query}` : ''}`

    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json'
    }

    if (isPrivate) {
      const timestamp = String(Date.now() + this.timeOffsetMs)
      const sign = signBybitV5Payload({
        timestamp,
        apiKey: this.apiKey,
        apiSecret: this.apiSecret,
        recvWindow: RECV_WINDOW,
        payload: method === 'GET' ? query : bodyStr,
      })
      headers['X-BAPI-SIGN-TYPE'] = '2'
      headers['X-BAPI-API-KEY'] = this.apiKey
      headers['X-BAPI-TIMESTAMP'] = timestamp
      headers['X-BAPI-RECV-WINDOW'] = RECV_WINDOW
      headers['X-BAPI-SIGN'] = sign
    }

    const response = await fetch(url, {
      method,
      headers,
      body: method === 'POST' ? bodyStr : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (!response.ok) {
      let detail = ''
      try {
        const rawText = await response.text()
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText) as { retMsg?: string; retCode?: number }
            detail = parsed.retMsg
              ? ` (${parsed.retCode ?? response.status}: ${parsed.retMsg})`
              : `: ${rawText.slice(0, 180)}`
          } catch {
            detail = `: ${rawText.slice(0, 180)}`
          }
        }
      } catch {
        // Ignore body read failures on HTTP error
      }
      throw new Error(`Bybit HTTP ${response.status} ${response.statusText}${detail}`)
    }

    const data = await response.json() as BybitApiResponse<T>

    // RetCode 10002 = request timestamp outside recv_window; sync clock once and retry
    if (isPrivate && allowTimeRetry && data.retCode === 10002) {
      await this.syncServerTime()
      return this.request<T>(method, endpoint, params, true, false)
    }

    return data
  }

  getTickers(params: { category: 'spot'; symbol?: string }) {
    return this.request<{ list: BybitTickerItem[] }>('GET', '/v5/market/tickers', params, false)
  }

  getInstrumentsInfo(params: { category: 'spot'; symbol?: string }) {
    return this.request<{ list: Record<string, unknown>[] }>('GET', '/v5/market/instruments-info', params, false)
  }

  getWalletBalance(params: { accountType: 'UNIFIED' | 'SPOT'; coin?: string }) {
    return this.request<{ list: BybitWalletAccountItem[] }>('GET', '/v5/account/wallet-balance', params, true)
  }

  getActiveOrders(params: {
    category: 'spot'
    symbol: string
    openOnly?: number
    limit?: number
    cursor?: string
  }) {
    return this.request<{ list: BybitActiveOrderItem[]; nextPageCursor?: string }>(
      'GET',
      '/v5/order/realtime',
      params,
      true
    )
  }

  getExecutionList(params: {
    category: 'spot'
    symbol: string
    startTime?: number
    endTime?: number
    limit?: number
    cursor?: string
  }) {
    return this.request<{ list: BybitExecutionItem[]; nextPageCursor?: string }>(
      'GET',
      '/v5/execution/list',
      params,
      true
    )
  }

  submitOrder(params: {
    category: 'spot'
    symbol: string
    side: 'Buy' | 'Sell'
    orderType: 'Limit' | 'Market'
    qty: string
    price?: string
    marketUnit?: 'baseCoin' | 'quoteCoin'
    takeProfit?: string
    stopLoss?: string
    orderLinkId?: string
  }) {
    return this.request<{ orderId: string; orderLinkId?: string }>('POST', '/v5/order/create', params, true)
  }

  amendOrder(params: {
    category: 'spot'
    symbol: string
    orderId: string
    price?: string
    qty?: string
  }) {
    return this.request<{ orderId: string }>('POST', '/v5/order/amend', params, true)
  }

  cancelOrder(params: { category: 'spot'; symbol: string; orderId: string }) {
    return this.request<{ orderId: string }>('POST', '/v5/order/cancel', params, true)
  }
}

let cachedClient: { cacheKey: string; client: BybitRestClient } | null = null
let cachedPublicClient: { testnet: boolean; client: BybitRestClient } | null = null

export const usePublicBybitClient = (): BybitRestClient => {
  const config = useRuntimeConfig()
  const testnet = Boolean(config.bybitTestnet)
  if (config.bybitApiKey && config.bybitApiSecret) {
    return useBybitClient()
  }
  if (cachedPublicClient && cachedPublicClient.testnet === testnet) {
    return cachedPublicClient.client
  }
  const client = new BybitRestClient({ key: '', secret: '', testnet })
  cachedPublicClient = { testnet, client }
  return client
}

export const useBybitClient = (): BybitRestClient => {
  const config = useRuntimeConfig()

  if (!config.bybitApiKey || !config.bybitApiSecret) {
    throw createError({
      statusCode: 500,
      statusMessage: 'Bybit API keys are not configured in .env',
    })
  }

  const secretHash = crypto.createHash('sha256').update(config.bybitApiSecret).digest('hex').slice(0, 12)
  const cacheKey = `${config.bybitApiKey}:${secretHash}:${Boolean(config.bybitTestnet)}`
  if (cachedClient && cachedClient.cacheKey === cacheKey) {
    return cachedClient.client
  }

  const client = new BybitRestClient({
    key: config.bybitApiKey,
    secret: config.bybitApiSecret,
    testnet: Boolean(config.bybitTestnet),
  })
  cachedClient = { cacheKey, client }
  return client
}
