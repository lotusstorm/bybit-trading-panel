# Trading Panel Guide: фичи, индикаторы и стратегия

Этот guide описывает текущий интерфейс панели, новые индикаторы и то, как читать данные для spot grid-стратегии без плеча. Это не финансовая рекомендация и не обещание 10% в месяц. Панель нужна, чтобы держать дисциплину: видеть BE, open load, старые bucket, virtual sell plan и качество решений на истории.

## Быстрый сценарий

1. Открой пару и период. Для оперативного контроля чаще всего смотри `30d`, для общей картины - `180d`.
2. На главном экране проверь `BE`, `VSELL`, `ORD`, `POS` в decision strip.
3. Если есть `SELL SIGNAL` или `TP READY`, сначала смотри `Virtual Sell Plan`, потом реальные sell orders.
4. Если статус `LET IT RUN`, trailing уже держит рост. Не продавай весь объем сразу, пока цена выше trail-stop.
5. Если `Orphan` в Virtual Sell Plan, нажми `Clean`, подтверди очистку и держи `Undo` как страховку.
6. В `Analysis -> Basket -> Now` смотри итоговое решение Action Center.
7. В `Strategy` проверяй TP/trail/split и Risk Governor.
8. В `Ledger` смотри, какие buy bucket реально окупились, а где капитал застрял.
9. В `Journal` фиксируй решение до действия, потом проверяй Decision Review.

## Основной экран

![Основной экран Sell и активные sell orders](./assets/main-dashboard.png)

Основной экран нужен для ежедневного контроля пары, виртуальных продаж и реальных ордеров.

### Верхняя панель

- `Buy / Sell` переключает рабочий режим. В Sell виден Virtual Sell Plan и Active Sell Orders.
- Иконка графика открывает `History Analysis`.
- Иконка вопроса открывает этот guide прямо внутри интерфейса.
- `Pair` и быстрые пары выбирают рынок. Для сравнения SOL/BTC/TON/ETH важно смотреть одинаковый период.
- `7d / 30d / 60d / Days` меняет окно расчетов. Короткое окно быстрее показывает свежую ошибку, длинное лучше показывает накопленный риск.

### Market и Trade Stats

- `Live price` - текущая цена пары.
- `24h high/low` - локальный диапазон дня.
- `BE Price` - текущая цена выхода в ноль по открытому остатку.
- RSI/ATR/EMA/support/resistance дают контекст для шага сетки.
- `Buy / Bought / Spent` показывают среднюю цену и объем покупок.
- `Sell / Sold / Received` показывают среднюю цену и закрытый объем.
- `Realized` - уже зафиксированная прибыль.
- `Potential` - оценка открытого остатка по текущей цене.

Если `Potential` отрицательный, но `BE` снижается после новых покупок, это нормальный эффект усреднения. Проблема начинается, когда `Open Cost` растет быстрее realized PnL и старые bucket долго не переходят в `Ready`.

## Decision Strip

Decision strip - это быстрый слой над главным экраном. Он отвечает на вопрос: "что сейчас происходит с позицией?"

Главное состояние:

- `SELL SIGNAL` - один или несколько virtual trailing sell дошли до stop. Проверь продажу.
- `LET IT RUN` - trailing sell уже активирован и ведет high-water. Рано закрывать весь объем.
- `TP READY` - фиксированная TP-часть готова к выставлению лимитного sell.
- `HOLD BELOW BE` - цена ниже BE; продажа без recovery plan фиксирует плохой выход.
- `WAIT ARM` - есть virtual sell, но TP еще не достигнут.
- `WAIT FILLS` - есть активные buy orders, ждем исполнения.
- `HOLD RANGE` - позиция есть, но sell signal нет.
- `BUILD GRID` - открытой spot-позиции нет, можно строить сетку.

Чипы справа:

- `BE` - дистанция текущей цены до break-even.
- `VSELL` - состояние virtual sell plan: `SIG`, `TRK`, `TP`, `ARM`, `NONE`.
- `ORD` - активные реальные buy/sell orders.
- `POS` - текущая spot exposure по цене рынка.

Практически: если `VSELL = 1 TRK`, цена уже дала прибыльный импульс, и trailing пытается не продать слишком рано. Если `VSELL = 1 SIG`, рост закончился откатом к trail-stop и пора проверять выход.

## Virtual Sell Plan

`Virtual Sell Plan` - это план продаж поверх исполненных buy. Он не продает автоматически. Он создает виртуальные legs, которые можно превратить в реальные sell orders вручную.

### Параметры

- `TP` - процент профита, где фиксированная часть позиции становится готовой.
- `Trail` - допустимый откат от high-water после активации TP.
- `Split` - какая доля buy идет в фиксированный TP, а какая остается в trailing.

Пример: `TP 3`, `Trail 2`, `Split 50` означает: 50% объема можно продать на +3%, остальные 50% держать, пока цена растет, и выходить только после отката на 2% от максимума.

### Статусы строк

- `TP / limit` - фиксированная часть готова как лимитный sell.
- `ARM / wait` - trailing leg ждет достижения TP.
- `TRACK / high` - TP достигнут, high-water обновляется.
- `SIGNAL / sell signal` - цена откатила к trigger, virtual sell можно превращать в реальный order.

### Статусы шапки

- `Synced HH:MM` - виртуальный план соответствует последней загруженной истории сделок.
- `Missing N` - по открытым buy lots не хватает N virtual sell legs. Нажми `Sync`.
- `Orphan N` - есть локальные virtual sell legs, но они не подтверждаются текущими open buy lots.
- `No history` - история исполнений еще не загружена, план строить не из чего.
- `No sync` - план еще не синхронизировался в этой сессии.

### Sync, Clean, Undo

- `Sync` перестраивает план по последней загруженной истории trades.
- `Clean` сначала открывает confirmation, а не удаляет сразу.
- Второй `Clean` внутри confirmation удаляет orphan virtual legs из localStorage.
- `Undo` возвращает последнюю очистку. Snapshot хранится в localStorage, поэтому откат переживает reload.

Когда использовать `Clean`: если статус `Orphan` остается после `Sync`, а buy lots уже закрыты или отсутствуют в текущей истории. Это часто бывает после смены source id, частичных fills, ручных правок или старых локальных virtual orders.

Когда не использовать `Clean`: если ты специально держишь локальный план по buy, которого нет в выбранном периоде. Тогда лучше переключить период на более длинный и сделать `Sync`.

## Active Sell Orders

`Active Sell Orders` показывает реальные sell orders на бирже. Это уже не виртуальный план.

- Левая красная часть - сторона и дистанция до текущей цены.
- Центральные ячейки - цена и количество.
- Правая зеленая часть - расчетная прибыль при исполнении.
- Блок скроллится внутри своей области, чтобы длинный список не вытеснял Virtual Sell Plan.
- `Cancel All` отменяет реальные sell orders по выбранной паре. Это destructive action, жми только осознанно.

## Analysis и nested-разделы

![Analysis Basket: верхние метрики и backtest](./assets/analysis-basket-top.png)

Раздел Basket разбит на nested routes, поэтому кнопки браузера Back/Forward работают нормально:

- `Now` - главная сводка, live price, BE, Action Center, Sell Delay.
- `Strategy` - Risk Governor, TP/trail/split, backtest и настройки цели.
- `Ledger` - FIFO source-ledger, stuck cost, buy buckets.
- `Journal` - Decision Journal и Decision Review.

## Now: Basket, BE и Sell Delay

Ключевые метрики:

- `Live Price` - текущая цена из ticker. Если live ticker не пришел, используется последняя цена из trades.
- `BE Price` - цена выхода в ноль по открытому остатку.
- `To BE` - дистанция текущей цены до BE.
- `Basket PnL` - realized + unrealized по корзине.
- `Avg Open` - средняя цена открытого остатка.
- `Open Cost` - сколько USDT сейчас занято в позиции.
- `Oldest` - возраст самого старого открытого bucket.

Если `BE Price` выглядит без десятичной точки или как слишком большое число, смотри пару и tick size. В коде форматирование идет через общий price formatter, но маленькие dust-остатки могут раздувать bucket-level BE.

### Sell Delay

Sell Delay отвечает на твою идею: не продавать сразу, пока цена продолжает идти вверх.

- `Wait` - готового объема для delayed sell нет.
- `Delay` - готовый объем есть, цена выше trail-stop, можно держать.
- `Sell Signal` - цена откатила к trail-stop, пора рассмотреть продажу.
- `High Water` - максимум с момента наблюдения.
- `Trail Stop` - условная цена выхода.
- `Ready Cost` - себестоимость bucket, которые уже готовы к delayed sell.

Смысл: фиксировать часть прибыли через TP, но оставлять trailing-часть на случай продолжения роста. Это может повысить доходность в тренде, но в боковике иногда Fixed TP будет лучше.

## Action Center

![Action Center: итоговое решение и следующий шаг](./assets/action-center.png)

Action Center собирает risk, BE, sell delay, backtest и open load в одно решение.

- `Decision` - главное действие: продолжать сетку, покупать меньше, остановить покупки, защитить прибыль или проверить sell signal.
- `Next Buy` - рекомендованный размер следующей покупки.
- `Grid Step` - рекомендуемый шаг от текущей цены.
- `Sell Plan` - TP/trail/split, который стоит синхронизировать с Virtual Sell Plan.
- `Risk Room` - сколько USDT еще можно добавить до лимита Max Open Load.
- `Pace` - месячный темп realized ROI.
- `Load` - открытая нагрузка.
- `BE` - дистанция до break-even.
- `Delta` - преимущество split/trail против fixed TP в backtest.

Решения:

- `BUY OK` - риск в диапазоне, можно следовать grid plan.
- `CAUTION` - покупай меньше и глубже, лучше от сильной поддержки.
- `FREEZE` - новые buy лучше остановить, пока продажи не разгрузят старые bucket.
- `SELL` - проверь sell signal и реальные sell orders.
- `HARVEST` - темп впереди цели, лучше защищать прибыль.

## Strategy: Risk Governor и Backtest

Risk Governor нужен, чтобы не гнаться за 10% в месяц ценой слишком большого open load.

- `Goal` - целевой месячный темп.
- `Max` - максимальная открытая нагрузка.
- `Monthly Pace` - realized ROI, нормализованный на 30 дней.
- `Gap` - сколько не хватает до цели.
- `Open Load` - открытая себестоимость / общий buy volume.
- `State` - `Buy OK`, `Caution`, `Freeze`.

Backtest сравнивает:

- `Fixed TP` - каждый buy закрывается по фиксированному TP.
- `Trailing` - весь объем идет через trailing после TP.
- `Split` - часть продается по TP, остаток идет через trailing.
- `Delta` - насколько split лучше или хуже fixed.
- `Hold` - среднее время удержания trailing-части.
- `Best Split` - лучший локальный набор TP/trail/split.
- `Market Path` - источник симуляции: `Kline H/L` точнее, чем fallback по executions, но порядок high/low внутри свечи неизвестен.

Не бери `Best Split` вслепую. Хороший параметр дает плюс по Delta, но не раздувает Hold и open exposure.

## Ledger: стаканы по времени

![Analysis Basket: Risk Governor, Ledger и Buy Buckets](./assets/analysis-basket-ledger.png)

Ledger реализует идею "стаканов по времени": продажа относится не к текущему месяцу, а к bucket исходной покупки. Сейчас используется FIFO.

- `Mode FIFO` - продажи закрывают самые старые открытые buy lots.
- `Recovered` - сколько source bucket полностью восстановлено.
- `Stuck Cost` - сколько капитала застряло в убыточных открытых bucket.
- `Worst` - самый слабый bucket.
- `Risk buckets` - старые/убыточные bucket, которые тормозят доходность.

Buy Buckets:

- `Ready` - текущая цена выше или равна BE bucket.
- `Paid` - bucket почти закрыт, капитал возвращен.
- `Avg` - bucket ниже BE, усреднение продолжается.
- `Dust` - маленький остаток, который может раздувать BE.
- `Buy` - сумма покупок в bucket.
- `Open` - себестоимость открытого остатка.
- `BE` - цена безубытка bucket.
- `Age` - возраст от первой покупки.

Практически: старые `Avg` bucket с большим `Open` - главный источник просадки капитала. Если они не переходят в `Ready`, новые покупки лучше уменьшать и ставить глубже.

## Journal и Decision Review

![Decision Journal: запись решения с рыночным контекстом](./assets/decision-journal.png)

Decision Journal сохраняет не сделку, а твое решение в моменте.

- `Note` - причина решения.
- `Buy / Sell / Hold` - тип решения.
- Snapshot сохраняет цену, BE, Basket PnL, Open Load, Monthly Pace, Risk Governor, Sell Delay, TP/trail/split и recommended buy/step.
- Записи привязаны к текущей паре.
- Удаление одной записи доступно через крестик, очистка пары - через кнопку в заголовке.

![Decision Review](./assets/decision-review.png)

Decision Review проверяет журнал на горизонтах `1d / 3d / 7d / 14d`.

- `Reviewed` - сколько решений уже можно оценить.
- `Quality` - доля Good среди проверенных решений.
- `Main Leak` - самая частая ошибка: ранние продажи, ранние покупки или рискованное ожидание.
- `Pending` - для свежих записей еще нет будущих свечей.

Если `Main Leak = Early sells`, trailing/split стоит держать смелее. Если `Early buys`, шаг сетки маловат или покупки слишком частые. Если `Risky holds`, sell delay нужен жестче.

## AI Copilot

Copilot находится внутри Basket и работает как помощник по текущей паре.

Quick prompts:

- `Now` - что делать сейчас по паре.
- `Curve` - performance review через готовый prompt.
- `Sell Plan` - почему после buy fill не появились virtual sell orders.
- `Risk` - можно ли продолжать покупки.
- `Delay` - как настроить sell delay/trailing.

Health pill:

- `Ready` - AI endpoint доступен.
- `Checking` - идет health check.
- `AI not ready` или ошибка - проверь `OPENAI_API_KEY`, `AI_PROVIDER`, `OPENAI_MODEL` или Ollama server.
- `fetch failed` обычно означает, что backend не видит OpenAI/Ollama endpoint или переменные окружения не настроены.

Copilot не должен сам принимать торговые решения. Его полезнее использовать как second opinion: попросить объяснить риск, проверить missing sell plan, найти утечку в решениях и предложить более строгие правила.

## Как интерпретировать для торговли

Для цели 10% в месяц не стоит просто увеличивать размер buy. Сначала ищи, где теряется доходность:

- `Early sells` в Decision Review - ты слишком рано закрываешь рост.
- Отрицательный `Delta` в backtest - split/trailing на этой паре хуже fixed TP.
- Высокий `Open Load` - капитал слишком долго лежит в позиции.
- Старые `Avg` bucket - сетка усредняет, но не освобождает капитал.
- Частый `Freeze` - лимиты слишком мягкие или покупки слишком плотные.
- `Orphan` в sell plan - локальный виртуальный план не совпадает с реальной историей.

Практическая дисциплина:

- При `BUY OK`: покупай по recommended size и grid step.
- При `CAUTION`: уменьши buy size, расширь шаг, бери только сильные уровни.
- При `FREEZE`: не добавляй покупки, пока sells не снизят open load.
- При `LET IT RUN`: не закрывай trailing leg до signal.
- При `SELL SIGNAL`: сравни signal с уровнем рынка и реальными sell orders.
- При `HARVEST`: цель по темпу уже близко, лучше защищать прибыль.

## Что улучшать дальше

- Уведомления по `Sell Signal`, `Freeze`, резкому росту `Open Load` и `Missing/Orphan` sell plan.
- Разделение backtest по режимам рынка: range, trend up, trend down.
- Missed upside: сколько было бы заработано, если бы trailing держал дольше.
- Bucket age limit: запрет новых buy, если старый bucket ниже BE слишком долго.
- Отдельные профили TP/trail/split для SOL, BTC, TON и ETH.
