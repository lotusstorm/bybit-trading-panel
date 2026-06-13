export const SELL_DELAY_TRAIL_PCT = 2;
export const RECENT_RANGE_CANDLE_LOOKBACK = 96; // 96 x 15m candles ~= 24h.
export const MS_PER_DAY = 86_400_000;
export const DEFAULT_ANALYSIS_WINDOW_DAYS = 30;
export const PERCENT_BASE = 100;
export const MARKET_CANDLE_INTERVAL = '15';
export const DEFAULT_DECISION_REVIEW_HORIZON_DAYS = 7;
export const COPILOT_MESSAGE_LIMIT = 8;
export const COPILOT_RECENT_DECISION_LIMIT = 3;
export const COPILOT_RECENT_TRADE_LIMIT = 12;
export const CUP_HISTORY_FILTER = '180d';
export const DEFAULT_CUP_BUCKET_DAYS = 30;
export const POST_EXECUTION_REFRESH_DELAY_MS = 800;
export const ANALYSIS_MATERIAL_PNL_EPSILON = 0.01;
export const CALCULATION_EPSILON = 1e-8;
export const MIN_ORDER_AMOUNT_FLOOR = 1;
export const LEDGER_RISK_BUCKET_LIMIT = 3;
export const reviewHorizons = [1, 3, 7, 14];

export const DEFAULT_BACKTEST_SETTINGS = {
  profitPct: 3,
  trailPct: 2,
  splitFixedSellPct: 50
} as const;

export const BACKTEST_SETTINGS_LIMITS = {
  minPct: 0.5,
  maxPct: 20,
  minSplitPct: 0,
  maxSplitPct: PERCENT_BASE
} as const;

export const BACKTEST_SETTINGS_INPUT_STEP = {
  pct: 0.5,
  splitPct: 5
} as const;

export const BACKTEST_SWEEP_OPTIONS = {
  profitPct: [2, 3, 4, 5],
  trailPct: [1, 1.5, 2, 3],
  splitFixedSellPct: [25, 50, 75]
} as const;

const backtestSweepDescription = [
  `TP ${BACKTEST_SWEEP_OPTIONS.profitPct.join('/')}`,
  `trail ${BACKTEST_SWEEP_OPTIONS.trailPct.join('/')}`,
  `split ${BACKTEST_SWEEP_OPTIONS.splitFixedSellPct.join('/')}`
].join(', ');

export const DEFAULT_RISK_GOVERNOR_SETTINGS = {
  targetMonthlyPct: 10,
  maxOpenExposurePct: 65
} as const;

export const RISK_GOVERNOR_LIMITS = {
  minTargetMonthlyPct: 1,
  maxTargetMonthlyPct: 30,
  minOpenExposurePct: 10,
  maxOpenExposurePct: PERCENT_BASE
} as const;

export const RISK_GOVERNOR_INPUT_STEP = {
  targetMonthlyPct: 0.5,
  openExposurePct: 5
} as const;

export const RISK_GOVERNOR_THRESHOLDS = {
  oldBucketDays: 90,
  farBelowBreakEvenPct: -8,
  stuckBucketCount: 3
} as const;

export const BUY_RECOMMENDATION_SETTINGS = {
  defaultMinOrderAmount: 5,
  cautionRiskFactor: 0.35,
  normalRiskFactor: 0.8,
  goalCatchupRiskFactor: 1.1,
  goalCatchupMaxExposureRatio: 0.75
} as const;

export const GRID_STEP_SETTINGS = {
  minPct: 1,
  maxPct: 10,
  volatilityMultiplier: 1.25,
  volatilityMaxPct: 8,
  freezeAddPct: 2,
  cautionAddPct: 1,
  farBelowBreakEvenAddPct: 0.75,
  oldBucketAgeDays: 60,
  oldBucketAddPct: 0.5,
  recentRangeFallbackPct: 2
} as const;

export const BUCKET_UI_SETTINGS = {
  minPnlBarPct: 6,
  maxPnlBarPct: 100
} as const;

export const SELL_PLAN_SETTINGS = {
  fixedTpBiasMinSellPct: 75
} as const;

export const RISK_GOVERNOR_STATE = {
  FREEZE: 'Freeze',
  CAUTION: 'Caution',
  BUY_OK: 'Buy OK'
} as const;

export const SELL_DELAY_MODE = {
  WAIT: 'Wait',
  DELAY: 'Delay',
  SELL_SIGNAL: 'Sell Signal'
} as const;

export const ACTION_CENTER_BADGE = {
  SELL: 'SELL',
  FREEZE: 'FREEZE',
  CAUTION: 'CAUTION',
  HARVEST: 'HARVEST',
  BUY_OK: 'BUY OK'
} as const;

export const GRID_BUCKET_STATUS = {
  CLOSED: 'Closed',
  PAID: 'Paid',
  DUST: 'Dust',
  READY: 'Ready',
  AVG: 'Avg'
} as const;

export const performanceReviewPrompt = 'Проанализируй performance curve этой пары: winrate, PnL, profit factor, историю сделок и скажи какие правила сетки, sell delay и риск-лимиты стоит поменять.';

export const copilotQuickPrompts = [
  { label: 'Now', text: 'Что мне делать сейчас по этой паре с учетом сетки, BE, риска и sell delay?' },
  { label: 'Curve', text: performanceReviewPrompt },
  { label: 'Sell Plan', text: 'Почему после сработавших buy может не появиться virtual sell plan и что проверить?' },
  { label: 'Risk', text: 'Оцени риск продолжать покупки по сетке сейчас и где лучше заморозить новые buy.' },
  { label: 'Delay', text: 'Как настроить sell delay/trailing, чтобы не продавать слишком рано пока цена растет?' }
];

export const basketTooltips = {
  currentPrice: 'Текущая цена из живого тикера. Если WS еще не подключился, используется цена последней сделки в истории.',
  totalPnl: 'Реализованный + нереализованный PnL по всей корзине сетки по текущей цене.',
  breakEven: 'Цена выхода в ноль по оставшемуся объему: (все покупки - все продажи) / открытый объем.',
  distanceToBreakEven: 'На сколько текущая цена выше или ниже цены безубыточности.',
  avgOpen: 'Средняя себестоимость открытого остатка корзины.',
  openCost: 'Сколько USDT сейчас занято в открытом остатке.',
  oldest: 'Возраст самого старого стакана, где еще есть открытый остаток.',
  realized: 'PnL закрытой части корзины. Продажи распределяются по средней себестоимости.',
  unrealized: 'Оценка PnL открытого остатка по текущей цене.',
  returned: 'Доля общей стоимости покупок, уже возвращенная продажами.',
  buckets: 'Количество стаканов с открытым остатком; ниже показаны стаканы покупок по периодам.'
};

export const sellDelayTooltips = {
  mode: 'Планировщик без авто-торговли: Wait означает ждать, Delay означает держать рост, Sell Signal означает сигнал продажи после отката.',
  trailStop: 'Условная цена выхода: максимум из локального трейлинг-стопа и среднего BE готовых стаканов.',
  highWater: 'Локальный максимум цены с момента наблюдения этой пары в панели. Нужен для трейлинг-стопа.',
  readyCost: 'Себестоимость открытых стаканов, которые уже READY/PAID и подходят для отложенной продажи.'
};

export const backtestTooltips = {
  splitPnl: 'Гибрид: выбранный процент объема продается сразу на TP, остаток идет в trailing. Это снижает риск слишком раннего полного выхода.',
  trailingPnl: 'Симуляция: каждый buy получает виртуальный sell, который активируется на TP и выходит по trailing откату. Если свечи загружены, используется high/low траектория рынка.',
  fixedPnl: 'База сравнения: каждый buy продается по фиксированному TP. На свечах target считается достигнутым, если candle high дошел до TP.',
  delta: 'Разница между гибридом Split TP + Trail и фиксированным TP на той же рыночной траектории.',
  hold: 'Среднее время удержания trailing-части тех лотов, где гибридная стратегия дала sell signal.',
  best: `Лучший гибрид из локального перебора: ${backtestSweepDescription}.`,
  source: 'Свечи high/low значат, что расчет идет по рыночной траектории: входы реальные, а достижение TP/трейлинга берется из максимумов и минимумов свечей. Если свечи не загрузились, включается запасной расчет по исполнениям.'
};

export const ledgerTooltips = {
  mode: 'FIFO-атрибуция: продажа возвращается в стакан самой старой открытой покупки, а не в текущий календарный период.',
  recovered: 'Количество стаканов покупки, которые полностью закрыты и завершились плюсом по расчету исходного ledger.',
  stuckCost: 'Себестоимость открытых убыточных стаканов, где капитал все еще застрял.',
  worst: 'Самый слабый открытый стакан по total PnL: реализованный + нереализованный результат.'
};

export const governorTooltips = {
  state: 'Статус Buy OK/Caution/Freeze считается по открытой нагрузке, возрасту стаканов, дистанции до BE и качеству трейлинг-бэктеста.',
  pace: 'Примерный месячный темп: realized ROI по закрытой части, нормализованный на 30 дней загруженной истории.',
  gap: 'Сколько темпа не хватает до выбранной месячной цели. Это аналитический ориентир, а не прогноз.',
  exposure: 'Open Load = открытая себестоимость / общий объем покупок в загруженном окне.',
  action: 'Подсказка по дисциплине: продолжать сетку, уменьшить размер покупки или ждать разгрузки старых стаканов.'
};

export const actionTooltips = {
  decision: 'Сводное действие на основе задержки продажи, контроллера риска, открытой нагрузки, возраста стаканов, дистанции до BE и результата бэктеста.',
  nextBuy: 'Рекомендованный размер следующей покупки: средний размер покупки умножается на коэффициент риска и ограничивается свободным запасом риска.',
  gridStep: 'Шаг сетки от текущей цены. При высокой нагрузке, старых стаканах или большой дистанции до BE шаг расширяется.',
  sellPlan: 'TP/трейлинг/разделение объема, которые стоит использовать в виртуальном плане продаж для этой пары.',
  riskRoom: 'Сколько USDT еще можно добавить до выбранного Max Open Load, если следовать текущему лимиту.',
  evidence: 'Короткие причины решения: темп, нагрузка, дистанция до BE и качество выхода через split/трейлинг.'
};

export const reviewTooltips = {
  reviewed: 'Сколько решений уже можно оценить на выбранном горизонте. Новые записи остаются в ожидании до появления будущих свечей.',
  quality: 'Доля решений с вердиктом Good среди уже проверенных решений.',
  leak: 'Самая частая ошибка на выбранном горизонте: ранняя продажа, ранняя покупка или рискованное ожидание.',
  window: 'Горизонт ревью после времени записи решения. Расчет идет по свечам active pair.'
};
