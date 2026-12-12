# Подключение новой торговой площадки (Binance, Coinbase, OKX и др.)

Панель построена по принципу **Dependency Inversion (Ports & Adapters)**: приложение работает только через абстрактные интерфейсы и универсальный API `/api/exchange/*`, не зная деталей конкретной биржи.

## Что НЕ нужно менять

При подключении новой биржи **не нужно трогать**:
- клиентский HTTP-слой (`services/api/HttpTradingProvider.ts`) и все серверные роуты (`server/api/exchange/*`, `server/api/triggers/*`);
- нормализацию шагов цены/объёма, кэш инструментов и кэш волатильности (`server/utils/instrumentRules.ts`, `server/utils/volatilityCache.ts`);
- инкрементальный дисковый кэш сделок (`server/utils/tradeHistoryStore.ts`) и клиентский IndexedDB-кэш (`utils/tradeHistoryCache.ts`);
- 24/7-вотчер авто- и трейлинг-триггеров (`server/plugins/auto-trigger-watcher.ts`) и базу триггеров (`server/utils/autoTriggerStore.ts`);
- UI, стакан, матчинг сделок (`Grid`/`LIFO`/`FIFO`), статистику и Chrome-расширение.

> Задайте `storageId` из названия адаптера, сети и отпечатка ключа. История, группы, правила, связи продаж и сессии используют эту область. Метод `getOrderState` ищет заявку по биржевому или клиентскому идентификатору, возвращает статус, исходный и исполненный объёмы, стоимость и среднюю цену. При неизвестном результате верните `null`.

---

## Два уровня интеграции

| Уровень | Что нужно написать | Что заработает |
| --- | --- | --- |
| **1. Базовый (только сервер)** | Адаптер `IServerExchange` + регистрация + переменные в `.env` | Весь терминал: стакан, ордера, история, балансы, статистика, портфель, **24/7 серверные триггеры по WS** и **живые цены в браузере** (через автоматический REST-поллинг `/api/exchange/tickers` раз в 4 сек) |
| **2. Полный (+ браузерный WS)** | Дополнительно клиентский `IExchangeRealtimeStream` | Мгновенные (субсекундные) тики цены и моментальные пуши об исполнении ордеров и обновлении балансов в браузере |

---

## Пошаговая инструкция (на примере Binance Spot)

### Шаг 1. Добавьте переменные окружения в `.env.example` и `nuxt.config.ts`

В `.env.example` (и ваш локальный `.env`):

```env
EXCHANGE_PROVIDER=binance
EXCHANGE_TESTNET=false

BINANCE_API_KEY=your_binance_api_key
BINANCE_API_SECRET=your_binance_api_secret
```

В `nuxt.config.ts` пробросьте ключи только в серверный `runtimeConfig` (не в `public`!):

```ts
runtimeConfig: {
  exchangeProvider: (process.env.EXCHANGE_PROVIDER || 'bybit').trim().toLowerCase(),
  // ...существующие ключи Bybit...
  binanceApiKey: process.env.BINANCE_API_KEY,
  binanceApiSecret: process.env.BINANCE_API_SECRET,
  binanceTestnet: process.env.EXCHANGE_TESTNET === 'true' || process.env.BINANCE_TESTNET === 'true',
  // ...
}
```

> В `server/exchanges/index.ts` отпечаток конфигурации (`computeConfigFingerprint`) автоматически учитывает любые ключи с `exchange`, `testnet`, `apiKey`, `apiSecret`, `passphrase` (без сохранения самих секретов).

---

### Шаг 2. Реализуйте серверный порт `IServerExchange`

Создайте папку `server/exchanges/binance/` (по образцу `server/exchanges/bybit/`):
- `client.ts` — HTTP-клиент и подпись запросов (на нативном `fetch` + `node:crypto`, без тяжёлых SDK);
- `tickerStream.ts` — реализация `IExchangeTickerStream` для 24/7-бота;
- `adapter.ts` — класс `BinanceServerExchange implements IServerExchange`.

Полный контракт находится в [server/exchanges/types.ts](../server/exchanges/types.ts):

```ts
import { createHash } from 'node:crypto'
import type {
  ExchangeAmendOrderRequest,
  ExchangeCancelOrderRequest,
  ExchangeLimitOrderRequest,
  ExchangeMarketOrderRequest,
  ExchangeOrderResult,
  ExchangeTickerStreamHandlers,
  IExchangeTickerStream,
  OrderLookup,
  OrderState,
  IServerExchange,
} from '../types'
import type {
  BalanceMode,
  ExchangeWsAuthPayload,
  InstrumentRules,
  OrderData,
  SpotKlineCandle,
  SpotTickerPrice,
  TradeData,
} from '~/types'

export class BinanceServerExchange implements IServerExchange {
  readonly id = 'binance'
  readonly storageId: string
  readonly displayName = 'Binance'

  constructor(private readonly options: { apiKey: string; apiSecret: string; testnet: boolean }) {
    const fingerprint = createHash('sha256').update(options.apiKey.trim()).digest('hex').slice(0, 24)
    this.storageId = `${this.id}-${options.testnet ? 'testnet' : 'mainnet'}-${fingerprint}`
  }

  isConfigured(): boolean {
    return this.options.apiKey.length > 0 && this.options.apiSecret.length > 0
  }

  getConfigWarnings(): string[] {
    return this.isConfigured()
      ? []
      : ['BINANCE_API_KEY or BINANCE_API_SECRET is missing. Exchange private API routes will fail.']
  }

  async fetchSpotInstruments(): Promise<InstrumentRules[]> { /* GET /api/v3/exchangeInfo */ }
  async fetchSpotInstrument(symbol: string): Promise<InstrumentRules | null> { /* ... */ }
  async fetchSpotTickers(symbols?: string[]): Promise<Record<string, SpotTickerPrice>> { /* ... */ }
  async fetchSpotKlines(symbol: string, intervalMinutes = 15, limit = 30): Promise<SpotKlineCandle[]> { /* GET /api/v3/klines (опционально, для Авто ATR) */ }
  openPublicTickerStream(handlers: ExchangeTickerStreamHandlers): IExchangeTickerStream { /* ... */ }

  async getBalance(coin: string, mode: BalanceMode): Promise<number> { /* GET /api/v3/account */ }
  async getOrderState(order: OrderLookup): Promise<OrderState | null> { /* GET /api/v3/order */ }
  async getActiveOrders(symbol: string): Promise<OrderData[]> { /* GET /api/v3/openOrders */ }
  async fetchTradeHistoryRange(symbol: string, startMs: number, endMs: number): Promise<TradeData[]> { /* GET /api/v3/myTrades */ }

  async createLimitOrder(order: ExchangeLimitOrderRequest): Promise<ExchangeOrderResult> { /* POST /api/v3/order */ }
  async createMarketOrder(order: ExchangeMarketOrderRequest): Promise<ExchangeOrderResult> { /* POST /api/v3/order */ }
  async amendOrder(order: ExchangeAmendOrderRequest): Promise<ExchangeOrderResult> { /* POST /api/v3/order/cancelReplace */ }
  async cancelOrder(order: ExchangeCancelOrderRequest): Promise<void> { /* DELETE /api/v3/order */ }
  async createRealtimeAuthPayload(): Promise<ExchangeWsAuthPayload> { /* POST /api/v3/userDataStream → { listenKey } */ }
}
```

#### Важные нюансы маппинга для разных бирж

| Метод `IServerExchange` | Канонический формат панели | Bybit (уже реализован) | Binance Spot | Coinbase Advanced Trade |
| --- | --- | --- | --- | --- |
| **Символы** | `symbol: "BTCUSDT"`, `pair: "BTC/USDT"` | `BTCUSDT` | `BTCUSDT` | Внутри адаптера конвертируйте `BTCUSDT ↔ BTC-USDT` (`product_id`) |
| **`fetchSpotInstruments`** | `tickSize`, `qtyStep`, `quotePrecision`, `minOrderQty/maxOrderQty`, `minOrderAmt/maxOrderAmt` | `priceFilter.tickSize`, `lotSizeFilter.basePrecision` | `PRICE_FILTER.tickSize`, `LOT_SIZE.stepSize`, `NOTIONAL.minNotional` | `price_increment`, `base_increment`, `quote_increment`, `base_min_size`, `quote_min_size` |
| **`fetchSpotTickers(symbols?)`** | `{ [SYMBOL]: { price, change24h } }` | `symbol` если передан 1, иначе все спот-тикеры | Передавайте `?symbols=[...]` чтобы не качать 2500 пар | `best_bid_ask?product_ids=...` |
| **`fetchSpotKlines?`** *(опц.)* | `SpotKlineCandle[]` (от старых к новым: `timestamp`, `open`, `high`, `low`, `close`) | `/v5/market/kline` (разворачиваем в хронологический порядок) | `/api/v3/klines?interval=15m` | `/market/products/{id}/candles` |
| **`getBalance(coin, mode)`** | `wallet` = полный баланс; `available` = свободный (без заблокированного в ордерах) | `UNIFIED` (`wallet - locked - IM - bonus`) с fallback на `SPOT` | `wallet = free + locked`, `available = free` | `wallet = available + hold`, `available = available` |
| **`fetchTradeHistoryRange`** | `TradeData[]` уже **с учётом комиссий** и `orderLinkId` (`clientOrderId`) | Чанки по 7 дней + `feeCurrency` (base/quote) | `/api/v3/myTrades` (пагинация по `fromId`/`startTime`, `commission`/`commissionAsset`) | `/orders/historical/fills` (`commission`, `client_order_id`) |
| **`createMarketOrder`** | `marketUnit: 'baseCoin'` (монеты) или `'quoteCoin'` (сумма в USDT для `trailing_buy`) | `marketUnit: 'baseCoin' \| 'quoteCoin'` + `qty` | `quantity` (для `baseCoin`) или `quoteOrderQty` (для `quoteCoin`) | `base_size` (для `baseCoin`) или `quote_size` (для `quoteCoin`) |
| **`amendOrder`** | Принимает `{ symbol, orderId, side, price, qty? }`, **возвращает `{ orderId }`** | `/v5/order/amend` (in-place, тот же `orderId`) | `/api/v3/order/cancelReplace` (возвращает **новый `orderId`** — клиент автоматически обновит его в `ordersStore`) | `/orders/edit` (или cancel + create) |
| **`openPublicTickerStream`** | Вызывает `onOpen()`, `onTick(symbol, price)`, `onFrame?.()`, `onClose()` | `wss://stream.bybit.com/v5/public/spot` (`tickers.BTCUSDT`) | `wss://stream.binance.com:9443/ws` (`btcusdt@miniTicker`) | `wss://advanced-trade-ws.coinbase.com` (`ticker`) |

> **Учёт комиссий в `fetchTradeHistoryRange` (критично для точного PnL и сверки с кошельком):**
> - При **покупке (`BUY`)**: если комиссия взята в базовой монете (например, `BTC`), вычитайте её из `qty` (`qty = rawQty - fee`), не меняя `amount` в USDT; если комиссия взята в котируемой валюте (`USDT`), прибавляйте её к `amount` (`amount = rawValue + fee`).
> - При **продаже (`SELL`)**: если комиссия взята в котируемой валюте (`USDT`), вычитайте её из выручки (`amount = rawValue - fee`).
> - Сохраняйте `orderLinkId` (аналог `clientOrderId`), если биржа его возвращает — тогда матчинг будет привязывать закрытия к конкретным блокам с меткой `LINK`.

> **Ошибки и ретраи 24/7-бота:**
> Классификатор `isTransientExecutionError` в [utils/autoTriggerMath.ts](../utils/autoTriggerMath.ts) автоматически ретраит `HTTP 429`, `HTTP 5xx`, таймауты, `rate limit` и `too many`, и **не** ретраит `insufficient`, `balance`, `duplicate`, `invalid api`, `permission` и ошибки минимумов. Форматируйте HTTP-ошибки адаптера в виде `<Exchange> HTTP <status> ...` (например, `Binance HTTP 429 ...`), чтобы ретраи работали автоматически.

---

### Шаг 3. Зарегистрируйте адаптер в серверном реестре

Откройте [server/exchanges/index.ts](../server/exchanges/index.ts) и добавьте регистрацию:

```ts
import { BinanceServerExchange } from './binance/adapter'

defaultRegistry.register('binance', config => new BinanceServerExchange({
  apiKey: typeof config.binanceApiKey === 'string' ? config.binanceApiKey : '',
  apiSecret: typeof config.binanceApiSecret === 'string' ? config.binanceApiSecret : '',
  testnet: Boolean(config.binanceTestnet),
}))
```

На этом этапе **приложение уже полностью работает с новой биржей** — включая стакан, торговлю, кэши, статистику, 24/7-бот и живые цены в браузере (через REST-поллинг).

---

### Шаг 4 (опционально). Подключите браузерный WebSocket

Если нужны мгновенные тики в стакане и пуши ордеров/балансов без задержки:

1. Создайте `services/realtime/BinanceRealtimeStream.ts`, реализующий `IExchangeRealtimeStream` ([types/exchange.ts](../types/exchange.ts)) по образцу [services/realtime/BybitRealtimeStream.ts](../services/realtime/BybitRealtimeStream.ts):
   - публичный WS обновляет `market.updateTicker({ price, change24h }, activePair)`;
   - приватный WS получает auth-данные через `GET /api/exchange/ws-auth` (с `Bearer` JWT), обновляет `ordersStore` (`upsertOrder` / `removeOrder`) и пишет нормализованные события в `orderUpdates` (`OrderStreamUpdate[]`) и `balanceUpdates` (`BalanceUpdate[]`);
   - метод `ensureConnected()` оживляет сокеты после сна/заморозки вкладки Chrome.
2. Зарегистрируйте адаптер в [services/realtime/index.ts](../services/realtime/index.ts):

```ts
import { createBinanceRealtimeStream } from '~/services/realtime/BinanceRealtimeStream'

registerRealtimeStream('binance', ({ exchangeName, testnet }) => createBinanceRealtimeStream({
  exchangeName,
  testnet,
}))
```

---

### Шаг 5 (опционально). Имя биржи и алиасы переименованных тикеров

- **Отображаемое имя:** популярные имена (`bybit`, `binance`, `coinbase`, `okx`, `kraken`) уже прописаны в `EXCHANGE_LABELS` в [services/api/index.ts](../services/api/index.ts). Для другой площадки можно добавить её туда или задать `EXCHANGE_NAME=...` в `.env`.
- **Алиасы тикеров:** если биржа переименовывала тикеры (как `TON → GRAM` на Bybit), добавьте их в `EXCHANGE_LEGACY_COIN_ALIASES` в [utils/constants.ts](../utils/constants.ts). Алиасы применяются строго в рамках своего `exchangeId`.

---

### Шаг 6. Включение и проверка

1. Задайте `EXCHANGE_PROVIDER=binance` (и `EXCHANGE_TESTNET=true` для безопасного старта) в `.env`.
2. Перезапустите dev-сервер полностью:
   ```bash
   bun run dev
   ```
3. Добавьте юнит-тесты адаптера (подпись, маппинг инструментов/исполнений, конвертация символов) в `tests/` по образцу [tests/exchangeAbstraction.test.mjs](../tests/exchangeAbstraction.test.mjs) и [tests/bybitClient.test.mjs](../tests/bybitClient.test.mjs).
4. Прогоните обязательный гейт проверки:
   ```bash
   git diff --check && bun test && bun run lint && bun run typecheck && bun run package:extension
   ```

---

## Чек-лист приёмки нового адаптера

- [ ] **Публичные маршруты без ключей:** `GET /api/exchange/symbols?details=true`, `GET /api/exchange/tickers` и (если реализован `fetchSpotKlines`) `GET /api/exchange/volatility?symbol=...` работают даже при пустых API-ключах.
- [ ] **Паритет Testnet:** при `EXCHANGE_TESTNET=true` и REST-клиент, и серверный `openPublicTickerStream`, и клиентский WS переключаются на testnet-хосты.
- [ ] **Точность и минимумы:** `fetchSpotInstruments` возвращает реальные `tickSize`, `qtyStep`, `quotePrecision`, `minOrderQty`, `minOrderAmt`; на дробных монетах поддерживается научная нотация (`1e-7`).
- [ ] **Безопасное изменение цены:** при `amendOrder` без `qty` частично исполненный ордер не теряет объём, а при замене ID (`cancelReplace`) возвращается новый `orderId`.
- [ ] **Оба режима Market Buy:** `createMarketOrder` поддерживает и `marketUnit: 'quoteCoin'` (сумма в USDT для трейл-покупки), и `marketUnit: 'baseCoin'` (объём в монетах).
- [ ] **Корректные комиссии:** сумма открытых блоков по `fetchTradeHistoryRange` совпадает с балансом кошелька (`walletReconciliation.status === 'synced'`).
- [ ] **Секреты изолированы:** API-ключи читаются только в `server/` и никогда не попадают в `runtimeConfig.public` или клиентский бандл.
