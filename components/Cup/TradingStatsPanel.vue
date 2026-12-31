<template>
  <div class="stats-panel">
    <!-- Scope toggle + Matching Method (Grid | LIFO | FIFO) -->
    <div class="scope-bar">
      <div class="scope-toggle">
        <button
          type="button"
          class="scope-btn"
          :class="{ 'is-active': scope === 'pair' }"
          @click="scope = 'pair'">
          {{ activePair }}
        </button>
        <button
          type="button"
          class="scope-btn"
          :class="{ 'is-active': scope === 'portfolio' }"
          @click="openPortfolio">
          Все пары
        </button>
      </div>

      <div class="scope-right">
        <div class="method-toggle" title="Способ сопоставления продаж с покупками (по полной истории 180д)">
          <button
            v-for="m in MATCHING_METHODS"
            :key="m.id"
            type="button"
            class="method-btn"
            :class="{ 'is-active': matchingMethod === m.id }"
            :title="m.title"
            @click="emit('update:matchingMethod', m.id)">
            {{ m.label }}
          </button>
        </div>

        <button
          v-if="scope === 'portfolio'"
          type="button"
          class="portfolio-refresh-btn"
          :disabled="portfolioLoading"
          title="Обновить сводку по всем парам"
          @click="emit('load-portfolio', true)">
          <LucideRefreshCw class="w-3 h-3" :class="{ 'animate-spin': portfolioLoading }" />
        </button>
      </div>
    </div>

    <!-- ALL PAIRS PORTFOLIO VIEW -->
    <template v-if="scope === 'portfolio'">
      <div v-if="portfolioLoading && portfolioRows.length === 0" class="stats-empty">
        <LucideLoader2 class="w-4 h-4 animate-spin text-brand-blue" />
        <span>Собираю статистику по закреплённым парам...</span>
      </div>

      <template v-else>
        <div class="stats-kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Общий PnL портфеля</span>
            <strong class="kpi-value" :class="pnlTone(portfolioTotals.totalPnl)">
              {{ formatSignedCurrency(portfolioTotals.totalPnl) }}$
            </strong>
            <span class="kpi-sub text-text-dim">
              Реал: {{ formatSignedCurrency(portfolioTotals.realizedPnl) }}$
            </span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">В открытых позициях</span>
            <strong class="kpi-value text-text-primary">
              ${{ compactNumberFormatter.format(portfolioTotals.openCost) }}
            </strong>
            <span class="kpi-sub text-text-dim" title="Свободный баланс USDT (без учёта средств в открытых ордерах)">
              Свободно: ${{ compactNumberFormatter.format(usdtBalance) }}
            </span>
          </div>
        </div>

        <div class="stats-card">
          <div class="card-header">
            <span class="card-title">Закреплённые пары ({{ dayFilter }})</span>
            <span class="card-badge text-text-dim">{{ portfolioRows.length }} пар</span>
          </div>

          <div v-if="portfolioRows.length > 0" class="portfolio-list">
            <button
              v-for="row in portfolioRows"
              :key="row.pair"
              type="button"
              class="portfolio-row"
              :class="{ 'is-current': row.pair === activePair }"
              @click="selectPortfolioPair(row.pair)">
              <div class="pr-left">
                <strong class="pr-pair">{{ row.pair }}</strong>
                <span class="pr-sub">
                  {{ row.openBlockCount }} бл. · ${{ compactNumberFormatter.format(row.openCost) }}
                </span>
              </div>
              <div class="pr-mid">
                <span class="pr-label">WR {{ trimFixed(row.winratePct, 0) }}%</span>
                <span class="pr-sub">{{ row.closedSellCount }} закр.</span>
              </div>
              <div class="pr-right">
                <strong :class="pnlTone(row.totalPnl)">{{ formatSignedCurrency(row.totalPnl) }}$</strong>
                <span class="pr-sub" :class="pnlTone(row.realizedPnl)">
                  р. {{ formatSignedCurrency(row.realizedPnl) }}$
                </span>
              </div>
            </button>
          </div>
          <div v-else class="curve-empty">
            Нет данных по закреплённым парам
          </div>
        </div>
      </template>
    </template>

    <!-- SINGLE PAIR VIEW -->
    <template v-else>
      <div v-if="loading && stats.buyCount === 0 && stats.sellCount === 0" class="stats-empty">
        <LucideLoader2 class="w-4 h-4 animate-spin text-brand-blue" />
        <span>Загрузка статистики за {{ dayFilter }}...</span>
      </div>

      <template v-else>
        <!-- Wallet Reconciliation Notice (when wallet balance differs from 180d matched open blocks) -->
        <div
          v-if="stats.walletReconciliation.status === 'extra_wallet' || stats.walletReconciliation.status === 'missing_wallet'"
          class="reconcile-banner"
          :class="stats.walletReconciliation.status === 'extra_wallet' ? 'is-info' : 'is-warn'">
          <span>
            {{
              stats.walletReconciliation.status === 'extra_wallet'
                ? `Вне истории 180д: +${formatQty(stats.walletReconciliation.deltaQty)} ${baseCoin}`
                : `Расхождение с кошельком: −${formatQty(Math.abs(stats.walletReconciliation.deltaQty))} ${baseCoin}`
            }}
          </span>
          <small>
            Кошелёк {{ formatQty(stats.walletReconciliation.walletQty ?? 0) }} · Блоки {{ formatQty(stats.walletReconciliation.historyOpenQty) }}
          </small>
        </div>

        <!-- Hero 2x2 PnL & BE Grid -->
        <div class="stats-kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Общий PnL ({{ dayFilter }})</span>
            <strong class="kpi-value" :class="pnlTone(stats.totalPnl)">
              {{ formatSignedCurrency(stats.totalPnl) }}$
            </strong>
            <span class="kpi-sub" :class="pnlTone(stats.totalRoiPct)">
              ROI {{ formatSignedPercent(stats.totalRoiPct, 2) }}
            </span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Реализовано</span>
            <strong class="kpi-value" :class="pnlTone(stats.realizedPnl)">
              {{ formatSignedCurrency(stats.realizedPnl) }}$
            </strong>
            <span class="kpi-sub text-text-dim">
              {{ stats.closedSellCount }} закрыт. продаж
            </span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">В открытых блоках</span>
            <strong class="kpi-value" :class="pnlTone(stats.unrealizedPnl)">
              {{ formatSignedCurrency(stats.unrealizedPnl) }}$
            </strong>
            <span class="kpi-sub text-text-dim">
              ${{ trimFixed(stats.openCost, 1) }} · {{ stats.openBlockCount }} бл.
            </span>
          </div>

          <div class="kpi-card">
            <span class="kpi-label">Цена BE (безубыток)</span>
            <strong class="kpi-value text-text-primary">
              {{ stats.breakEvenPrice > 0 ? formatPrice(stats.breakEvenPrice) : '—' }}
            </strong>
            <span
              class="kpi-sub"
              :class="stats.breakEvenPrice > 0 ? pnlTone(stats.distanceToBePct) : 'text-text-dim'">
              {{ stats.breakEvenPrice > 0 ? `${formatSignedPercent(stats.distanceToBePct, 1)} к рынку` : 'Позиция закрыта' }}
            </span>
          </div>
        </div>

        <!-- Pure SVG Realized PnL Curve -->
        <div class="stats-card">
          <div class="card-header">
            <span class="card-title">
              {{ activeCurvePoint ? formatDealTime(activeCurvePoint.point.timestamp) : 'Кривая реализованного PnL' }}
            </span>
            <span
              class="card-badge"
              :class="pnlTone(activeCurvePoint ? activeCurvePoint.point.cumulativePnl : stats.realizedPnl)">
              <template v-if="activeCurvePoint">
                {{ formatSignedCurrency(activeCurvePoint.point.cumulativePnl) }}$
                <span class="card-badge-sub" :class="pnlTone(activeCurvePoint.point.deltaPnl)">
                  ({{ formatSignedCurrency(activeCurvePoint.point.deltaPnl) }}$)
                </span>
              </template>
              <template v-else>
                {{ formatSignedCurrency(stats.realizedPnl) }}$
                <span v-if="curveGeometry.hasFees" class="card-badge-fee" title="Накопленная комиссия на конец кривой (янтарная пунктирная линия)">
                  · ком. {{ formatUsdFee(curveGeometry.endFeeUsd) }}
                </span>
              </template>
            </span>
          </div>

          <div v-if="stats.equityCurve.length >= 2" class="daily-box">
            <div
              class="chart-stage is-curve"
              @pointermove="onCurvePointerMove"
              @pointerdown="onCurvePointerMove"
              @pointerleave="hoveredCurveIdx = null"
              @pointercancel="hoveredCurveIdx = null">
              <svg viewBox="0 0 340 84" preserveAspectRatio="none" class="curve-svg">
                <defs>
                  <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" :stop-color="curveColor" stop-opacity="0.28" />
                    <stop offset="100%" :stop-color="curveColor" stop-opacity="0.01" />
                  </linearGradient>
                </defs>
                <line
                  x1="0"
                  :y1="curveGeometry.zeroY"
                  x2="340"
                  :y2="curveGeometry.zeroY"
                  stroke="rgba(255,255,255,0.12)"
                  stroke-dasharray="3 3"
                  stroke-width="1" />
                <path :d="curveGeometry.areaPath" :fill="`url(#${gradientId})`" />
                <path :d="curveGeometry.linePath" :stroke="curveColor" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
                <path
                  v-if="curveGeometry.hasFees"
                  :d="curveGeometry.feeLinePath"
                  stroke="#f59e0b"
                  fill="none"
                  stroke-width="1.4"
                  stroke-dasharray="3 2"
                  stroke-linejoin="round"
                  stroke-linecap="round" />
              </svg>
              <template v-if="activeCurvePoint">
                <div class="chart-crosshair-v" :style="{ left: `${activeCurvePoint.xPct}%` }" aria-hidden="true" />
                <div
                  class="chart-active-dot"
                  :class="activeCurvePoint.point.deltaPnl >= 0 ? 'is-win' : 'is-loss'"
                  :style="{ left: `${activeCurvePoint.xPct}%`, top: `${activeCurvePoint.yPct}%` }"
                  aria-hidden="true" />
                <div
                  v-if="curveGeometry.hasFees"
                  class="chart-active-dot is-fee"
                  :style="{ left: `${activeCurvePoint.xPct}%`, top: `${activeCurvePoint.feeYPct}%` }"
                  aria-hidden="true" />
              </template>
            </div>
            <div class="daily-axis">
              <template v-if="activeCurvePoint">
                <span class="chart-readout-val">
                  Объём: <strong>${{ compactNumberFormatter.format(activeCurvePoint.point.volumeUsd) }}</strong>
                  <template v-if="activeCurvePoint.point.sellPrice > 0">
                    · @ <strong>{{ formatPrice(activeCurvePoint.point.sellPrice) }}</strong>
                  </template>
                </span>
                <span v-if="curveGeometry.hasFees" class="chart-readout-fee">
                  Ком.: <strong>{{ formatUsdFee(activeCurvePoint.point.cumulativeFeeUsd) }}</strong>
                </span>
                <span v-else class="chart-readout-val">
                  {{ formatQty(activeCurvePoint.point.qty) }} {{ baseCoin }}
                </span>
              </template>
              <template v-else>
                <span>{{ formatAxisDate(stats.equityCurve[0]?.timestamp ?? 0) }}</span>
                <span>{{ formatAxisDate(stats.equityCurve[stats.equityCurve.length - 1]?.timestamp ?? 0) }}</span>
              </template>
            </div>
          </div>
          <div v-else class="curve-empty">
            Недостаточно закрытых продаж для построения кривой
          </div>
        </div>

        <!-- Daily PnL Histogram (SVG bars) -->
        <div class="stats-card">
          <div class="card-header">
            <span class="card-title">
              {{ activeDailyBar ? `${activeDailyBar.label} · ${activeDailyBar.count} сд.` : 'PnL по дням' }}
            </span>
            <span
              class="card-badge"
              :class="activeDailyBar ? pnlTone(activeDailyBar.pnlUsd) : 'text-text-dim'">
              <template v-if="activeDailyBar">{{ formatSignedCurrency(activeDailyBar.pnlUsd) }}$</template>
              <template v-else>
                {{ stats.dailyPnlBars.length }} дн.
                <span v-if="dailyGeometry.hasFees" class="card-badge-fee" title="Комиссия за отображённые дни (янтарные столбики)">
                  · ком. {{ formatUsdFee(dailyGeometry.totalFeeUsd) }}
                </span>
              </template>
            </span>
          </div>

          <div v-if="stats.dailyPnlBars.length > 0" class="daily-box">
            <div
              class="chart-stage is-daily"
              @pointermove="onDailyPointerMove"
              @pointerdown="onDailyPointerMove"
              @pointerleave="hoveredDayIdx = null"
              @pointercancel="hoveredDayIdx = null">
              <svg viewBox="0 0 340 72" preserveAspectRatio="none" class="curve-svg">
                <rect
                  v-if="activeDailyBar"
                  :x="activeDailyBar.spotX"
                  y="0"
                  :width="activeDailyBar.spotW"
                  height="72"
                  fill="rgba(255,255,255,0.055)"
                  rx="2" />
                <line
                  x1="0"
                  :y1="dailyGeometry.zeroY"
                  x2="340"
                  :y2="dailyGeometry.zeroY"
                  stroke="rgba(255,255,255,0.12)"
                  stroke-width="1" />
                <template v-for="(bar, idx) in dailyGeometry.bars" :key="bar.dateKey">
                  <rect
                    :x="bar.x"
                    :y="bar.y"
                    :width="bar.w"
                    :height="bar.h"
                    :fill="bar.pnlUsd >= 0 ? '#20b26c' : '#f6465d'"
                    :fill-opacity="hoveredDayIdx === null || hoveredDayIdx === idx ? 1 : 0.38"
                    rx="2" />
                  <rect
                    v-if="bar.feeH > 0"
                    :x="bar.feeX"
                    :y="bar.feeY"
                    :width="bar.feeW"
                    :height="bar.feeH"
                    fill="#f59e0b"
                    :fill-opacity="hoveredDayIdx === null || hoveredDayIdx === idx ? 0.92 : 0.32"
                    rx="1.5" />
                </template>
              </svg>
            </div>
            <div class="daily-axis">
              <template v-if="activeDailyBar">
                <span class="chart-readout-val">
                  Объём: <strong>${{ compactNumberFormatter.format(activeDailyBar.volumeUsd) }}</strong>
                  ({{ formatQty(activeDailyBar.qty) }} {{ baseCoin }})
                </span>
                <span v-if="dailyGeometry.hasFees" class="chart-readout-fee">
                  Ком.: <strong>{{ formatUsdFee(activeDailyBar.feeUsd) }}</strong>
                </span>
              </template>
              <template v-else>
                <span>{{ stats.dailyPnlBars[0]?.label }}</span>
                <span>{{ stats.dailyPnlBars[stats.dailyPnlBars.length - 1]?.label }}</span>
              </template>
            </div>
          </div>
          <div v-else class="curve-empty">
            Нет дневных закрытий за период
          </div>
        </div>

        <!-- Winrate & Efficiency -->
        <div class="stats-card">
          <div class="card-header">
            <span class="card-title">Эффективность закрытий</span>
            <span class="card-badge text-text-primary">
              WR {{ trimFixed(stats.winratePct, 1) }}%
            </span>
          </div>

          <div class="winrate-bar" aria-hidden="true">
            <div class="winrate-fill-win" :style="{ width: `${stats.closedSellCount > 0 ? stats.winratePct : 0}%` }" />
            <div class="winrate-fill-loss" :style="{ width: `${stats.closedSellCount > 0 ? 100 - stats.winratePct : 0}%` }" />
          </div>

          <div class="metrics-grid-3">
            <div class="metric-cell">
              <span>Profit Factor</span>
              <strong :class="stats.profitFactor >= 1 ? 'text-brand-green' : 'text-brand-red'">
                {{ formatProfitFactor(stats.profitFactor) }}
              </strong>
            </div>
            <div class="metric-cell">
              <span>Плюс / Минус</span>
              <strong>
                <em class="text-brand-green">{{ stats.winningSellCount }}</em>
                /
                <em class="text-brand-red">{{ stats.losingSellCount }}</em>
              </strong>
            </div>
            <div class="metric-cell">
              <span>Ср. сделка</span>
              <strong :class="pnlTone(avgClosedDealPnl)">
                {{ formatSignedCurrency(avgClosedDealPnl) }}$
              </strong>
            </div>
            <div class="metric-cell">
              <span>Лучшая</span>
              <strong :class="stats.closedSellCount > 0 ? pnlTone(stats.bestTradePnl) : 'text-text-dim'">{{ stats.closedSellCount > 0 ? `${formatSignedCurrency(stats.bestTradePnl)}$` : '—' }}</strong>
            </div>
            <div class="metric-cell">
              <span>Худшая</span>
              <strong :class="stats.closedSellCount > 0 ? pnlTone(stats.worstTradePnl) : 'text-text-dim'">{{ stats.closedSellCount > 0 ? `${formatSignedCurrency(stats.worstTradePnl)}$` : '—' }}</strong>
            </div>
            <div class="metric-cell">
              <span>Блоки (+/-)</span>
              <strong>
                <em class="text-brand-green">{{ stats.inProfitBlockCount }}</em>
                /
                <em class="text-brand-red">{{ stats.inLossBlockCount }}</em>
              </strong>
            </div>
          </div>
        </div>

        <!-- Volumes & Capital Return -->
        <div class="stats-card">
          <div class="card-header">
            <span class="card-title">Объёмы и оборот</span>
            <span class="card-badge text-text-dim">
              Оборот ${{ compactNumberFormatter.format(stats.totalTurnover) }}
            </span>
          </div>

          <div class="volume-rows">
            <div class="volume-row">
              <span class="vol-side text-brand-green">Покупки ({{ stats.buyCount }})</span>
              <span class="vol-mid">ср. {{ stats.avgBuyPrice > 0 ? formatPrice(stats.avgBuyPrice) : '—' }}</span>
              <strong class="vol-amt">${{ compactNumberFormatter.format(stats.totalBuyVolume) }}</strong>
            </div>
            <div class="volume-row">
              <span class="vol-side text-brand-red">Продажи ({{ stats.sellCount }})</span>
              <span class="vol-mid">ср. {{ stats.avgSellPrice > 0 ? formatPrice(stats.avgSellPrice) : '—' }}</span>
              <strong class="vol-amt">${{ compactNumberFormatter.format(stats.totalSellVolume) }}</strong>
            </div>
            <div class="volume-row">
              <span class="vol-side text-text-dim">Остаток</span>
              <span class="vol-mid">{{ formatQty(stats.openQty) }} {{ baseCoin }}</span>
              <strong class="vol-amt">${{ compactNumberFormatter.format(stats.openValue) }}</strong>
            </div>
            <div class="volume-row" :title="feeRowTooltip">
              <span class="vol-side vol-fee">Комиссия</span>
              <span class="vol-mid">{{ formattedEffectiveFeePct }}</span>
              <strong class="vol-amt" :class="feeAmountClass">{{ formattedTotalFees }}</strong>
            </div>
          </div>

          <div class="return-meter">
            <div class="return-header">
              <span>Возврат капитала продажами</span>
              <strong>{{ trimFixed(stats.returnedCapitalPct, 1) }}%</strong>
            </div>
            <div class="return-track">
              <div class="return-fill" :style="{ width: `${Math.min(100, Math.max(0, stats.returnedCapitalPct))}%` }" />
            </div>
          </div>
        </div>

        <!-- Trade History: Closed Sells & Buys + Filter + CSV Export -->
        <div class="stats-card">
          <div class="card-header">
            <div class="history-tablist" role="tablist" aria-label="История сделок" @keydown="onHistoryTabKeydown">
              <button
                :id="`${gradientId}-tab-sells`"
                type="button"
                role="tab"
                class="history-tab"
                :aria-selected="historyTab === 'sells'"
                :tabindex="historyTab === 'sells' ? 0 : -1"
                @click="selectHistoryTab('sells')">
                Продажи
              </button>
              <button
                :id="`${gradientId}-tab-buys`"
                type="button"
                role="tab"
                class="history-tab"
                :aria-selected="historyTab === 'buys'"
                :tabindex="historyTab === 'buys' ? 0 : -1"
                @click="selectHistoryTab('buys')">
                Покупки
              </button>
            </div>

            <div class="deals-header-controls">
              <div v-if="historyTab === 'sells'" class="deals-filter-group">
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': dealFilter === 'all' }"
                  @click="dealFilter = 'all'">
                  Все ({{ allClosedDeals.length }})
                </button>
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': dealFilter === 'win' }"
                  @click="dealFilter = 'win'">
                  +
                </button>
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': dealFilter === 'loss' }"
                  @click="dealFilter = 'loss'">
                  −
                </button>
              </div>
              <div v-else class="deals-filter-group">
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': buyFilter === 'all' }"
                  @click="buyFilter = 'all'">
                  Все ({{ allBuyDeals.length }})
                </button>
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': buyFilter === 'open' }"
                  @click="buyFilter = 'open'">
                  Откр
                </button>
                <button
                  type="button"
                  class="deals-filter-btn"
                  :class="{ 'is-active': buyFilter === 'closed' }"
                  @click="buyFilter = 'closed'">
                  Закр
                </button>
              </div>
              <button
                v-if="historyTab === 'sells' ? filteredClosedDeals.length > 0 : filteredBuyDeals.length > 0"
                type="button"
                class="csv-export-btn"
                :title="historyTab === 'sells' ? 'Скачать закрытые продажи в CSV (Excel)' : 'Скачать историю покупок в CSV (Excel)'"
                @click="exportActiveHistoryCsv">
                <LucideDownload class="w-3 h-3" aria-hidden="true" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div
            v-if="historyTab === 'sells'"
            role="tabpanel"
            :aria-labelledby="`${gradientId}-tab-sells`">
            <div v-if="displayedClosedDeals.length > 0" class="deals-list">
              <div v-for="deal in displayedClosedDeals" :key="deal.id" class="deal-row">
                <div class="deal-left">
                  <div class="deal-meta-row">
                    <span class="deal-time">{{ formatDealTime(deal.timestamp) }}</span>
                    <span
                      v-if="deal.buyOrigin === 'bot' || deal.buyOrigin === 'mixed'"
                      class="deal-bot-tag"
                      :class="{ 'is-mixed': deal.buyOrigin === 'mixed' }"
                      :title="deal.buyOrigin === 'mixed' ? 'Смешанный вход: бот (24/7) + обычный ордер' : 'Куплено ботом (24/7 трейл-покупка)'">
                      <LucideBot class="w-2.5 h-2.5" aria-hidden="true" />
                      <span>{{ deal.buyOrigin === 'mixed' ? 'BOT±' : 'BOT' }}</span>
                    </span>
                    <span v-if="deal.matchSource === 'link'" class="deal-link-tag" title="Точная связка по orderLinkId биржи">LINK</span>
                  </div>
                  <span class="deal-prices">
                    {{ formatPrice(deal.avgEntryPrice) }} → {{ formatPrice(deal.sellPrice) }}
                  </span>
                </div>
                <div class="deal-right">
                  <span class="deal-qty">{{ formatQty(deal.qty) }} {{ baseCoin }}</span>
                  <strong class="deal-pnl" :class="pnlTone(deal.pnlUsd)">
                    {{ formatSignedCurrency(deal.pnlUsd) }}$ ({{ formatSignedPercent(deal.pnlPct, 1) }})
                  </strong>
                </div>
              </div>

              <button
                v-if="filteredClosedDeals.length > 20"
                type="button"
                class="show-all-deals-btn"
                @click="showAllDeals = !showAllDeals">
                {{ showAllDeals ? 'Свернуть до 20' : `Показать все (${filteredClosedDeals.length})` }}
              </button>
            </div>
            <div v-else class="curve-empty">
              {{ allClosedDeals.length > 0 ? 'Нет сделок под выбранный фильтр' : `За выбранный период (${dayFilter}) закрытых продаж нет` }}
            </div>
          </div>

          <div
            v-else
            role="tabpanel"
            :aria-labelledby="`${gradientId}-tab-buys`">
            <div v-if="displayedBuyDeals.length > 0" class="deals-list">
              <div
                v-for="buy in displayedBuyDeals"
                :key="buy.id"
                class="deal-row"
                :title="buyRowTooltip(buy)">
                <div class="deal-left">
                  <div class="deal-meta-row">
                    <span class="deal-time">{{ formatDealTime(buy.timestamp) }}</span>
                    <span
                      v-if="buy.buyOrigin === 'bot'"
                      class="deal-bot-tag"
                      title="Куплено ботом (24/7 трейл-покупка)">
                      <LucideBot class="w-2.5 h-2.5" aria-hidden="true" />
                      <span>BOT</span>
                    </span>
                    <span class="deal-status-tag" :class="`is-${buy.status}`">
                      {{ buyStatusLabel(buy) }}
                    </span>
                  </div>
                  <span class="deal-prices">
                    @ {{ formatPrice(buy.price) }}
                  </span>
                </div>
                <div class="deal-right">
                  <span class="deal-qty">{{ formatQty(buy.qty) }} {{ baseCoin }}</span>
                  <strong class="deal-pnl text-brand-green">
                    ${{ compactNumberFormatter.format(buy.cost) }}
                  </strong>
                </div>
              </div>

              <button
                v-if="filteredBuyDeals.length > 20"
                type="button"
                class="show-all-deals-btn"
                @click="showAllDeals = !showAllDeals">
                {{ showAllDeals ? 'Свернуть до 20' : `Показать все (${filteredBuyDeals.length})` }}
              </button>
            </div>
            <div v-else class="curve-empty">
              {{ allBuyDeals.length > 0 ? 'Нет покупок под выбранный фильтр' : `За выбранный период (${dayFilter}) покупок нет` }}
            </div>
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import type { InstrumentRules } from '~/types'
import {
  compactNumberFormatter,
  formatAdaptivePrice,
  formatAdaptiveQty,
  formatShortDateTime,
  formatSignedCurrency,
  formatSignedPercent,
  trimFixed,
} from '~/utils/numberFormat'
import type { TradeMatchingMethod } from '~/utils/tradeMatchingEngine'
import { buildBuyDealsCsv, buildClosedDealsCsv, type BuyDealStat, type TradingStatsSummary } from '~/utils/tradingStatsModel'

const MATCHING_METHODS: Array<{ id: TradeMatchingMethod; label: string; title: string }> = [
  { id: 'grid', label: 'Grid', title: 'Grid-Match: закрывает ближайшую покупку ниже цены продажи (рекомендуется для сетки)' },
  { id: 'lifo', label: 'LIFO', title: 'LIFO: сначала закрываются самые свежие покупки' },
  { id: 'fifo', label: 'FIFO', title: 'FIFO: сначала закрываются самые старые покупки' },
]

export interface PortfolioPairRow {
  pair: string
  totalPnl: number
  realizedPnl: number
  unrealizedPnl: number
  openCost: number
  openBlockCount: number
  winratePct: number
  closedSellCount: number
}

const props = defineProps<{
  activePair: string
  stats: TradingStatsSummary
  baseCoin: string
  dayFilter: string
  matchingMethod: TradeMatchingMethod
  usdtBalance: number
  portfolioRows: PortfolioPairRow[]
  portfolioLoading?: boolean
  instrumentRules?: InstrumentRules
  loading?: boolean
}>()

const emit = defineEmits<{
  'update:matchingMethod': [method: TradeMatchingMethod]
  'load-portfolio': [force: boolean]
  'select-pair': [pair: string]
}>()

const scope = ref<'pair' | 'portfolio'>('pair')
const historyTab = ref<'sells' | 'buys'>('sells')
const dealFilter = ref<'all' | 'win' | 'loss'>('all')
const buyFilter = ref<'all' | 'open' | 'closed'>('all')
const showAllDeals = ref(false)
const hoveredCurveIdx = ref<number | null>(null)
const hoveredDayIdx = ref<number | null>(null)
const gradientId = useId()

// Intermediate ref-preserving selectors so live-price ticks don't re-run SVG geometry or deal filtering
const allClosedDeals = computed(() => props.stats.allClosedDeals ?? props.stats.recentClosedDeals)
const allBuyDeals = computed(() => props.stats.allBuyDeals ?? [])
const equityCurve = computed(() => props.stats.equityCurve)
const dailyPnlBars = computed(() => props.stats.dailyPnlBars)

const filteredClosedDeals = computed(() => {
  const all = allClosedDeals.value
  if (dealFilter.value === 'win') return all.filter(d => d.pnlUsd > 0)
  if (dealFilter.value === 'loss') return all.filter(d => d.pnlUsd < 0)
  return all
})

const displayedClosedDeals = computed(() => {
  return showAllDeals.value ? filteredClosedDeals.value : filteredClosedDeals.value.slice(0, 20)
})

const filteredBuyDeals = computed(() => {
  const all = allBuyDeals.value
  if (buyFilter.value === 'open') return all.filter(b => b.status !== 'closed')
  if (buyFilter.value === 'closed') return all.filter(b => b.status === 'closed')
  return all
})

const displayedBuyDeals = computed(() => {
  return showAllDeals.value ? filteredBuyDeals.value : filteredBuyDeals.value.slice(0, 20)
})

const selectHistoryTab = (tab: 'sells' | 'buys') => {
  if (historyTab.value === tab) return
  historyTab.value = tab
  showAllDeals.value = false
}

const onHistoryTabKeydown = (event: KeyboardEvent) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
  event.preventDefault()
  const nextTab: 'sells' | 'buys' = event.key === 'Home'
    ? 'sells'
    : event.key === 'End'
      ? 'buys'
      : (historyTab.value === 'sells' ? 'buys' : 'sells')
  selectHistoryTab(nextTab)
  const container = event.currentTarget as HTMLElement | null
  const tabs = container?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
  tabs?.[nextTab === 'sells' ? 0 : 1]?.focus()
}

const buyStatusLabel = (buy: BuyDealStat) => {
  if (buy.status === 'open') return 'В ПОЗ'
  if (buy.status === 'closed') return 'ПРОДАНО'
  const remPct = buy.qty > 0 ? Math.max(1, Math.min(99, Math.round((buy.remainingQty / buy.qty) * 100))) : 0
  return `ОСТ ${remPct}%`
}

const buyRowTooltip = (buy: BuyDealStat) => {
  const feePart = Math.abs(buy.feeUsd) >= 0.005 ? ` · комиссия ${formatUsdFee(buy.feeUsd)}` : ''
  const remPart = buy.remainingQty > 0
    ? ` · в позиции ${formatQty(buy.remainingQty)} ${props.baseCoin}`
    : ' · полностью продана'
  return `Покупка ${formatQty(buy.qty)} ${props.baseCoin} @ ${formatPrice(buy.price)} · $${compactNumberFormatter.format(buy.cost)}${feePart}${remPart}`
}

const downloadCsv = (csv: string, filename: string) => {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

const exportActiveHistoryCsv = () => {
  const safePair = props.activePair.replace('/', '')
  if (historyTab.value === 'buys') {
    const buys = filteredBuyDeals.value
    if (buys.length === 0) return
    downloadCsv(buildBuyDealsCsv(buys, props.activePair), `buys-${safePair}-${props.dayFilter}.csv`)
    return
  }
  const deals = filteredClosedDeals.value
  if (deals.length === 0) return
  downloadCsv(buildClosedDealsCsv(deals, props.activePair), `trades-${safePair}-${props.dayFilter}-${props.matchingMethod}.csv`)
}

const openPortfolio = () => {
  scope.value = 'portfolio'
  emit('load-portfolio', false)
}

const selectPortfolioPair = (pair: string) => {
  emit('select-pair', pair)
  scope.value = 'pair'
}

const portfolioTotals = computed(() => {
  return props.portfolioRows.reduce(
    (acc, row) => ({
      totalPnl: acc.totalPnl + row.totalPnl,
      realizedPnl: acc.realizedPnl + row.realizedPnl,
      openCost: acc.openCost + row.openCost,
    }),
    { totalPnl: 0, realizedPnl: 0, openCost: 0 }
  )
})

const formatPrice = (value: number) => formatAdaptivePrice(value, props.instrumentRules?.tickSize)
const formatQty = (value: number) => formatAdaptiveQty(value, props.instrumentRules?.qtyStep)

const pnlTone = (val: number) => {
  if (val > 0) return 'text-brand-green'
  if (val < 0) return 'text-brand-red'
  return 'text-text-primary'
}

const formatProfitFactor = (pf: number) => {
  if (!Number.isFinite(pf)) return '∞'
  if (pf <= 0) return '0.00'
  return pf.toFixed(2)
}

const avgClosedDealPnl = computed(() => {
  if (props.stats.closedSellCount <= 0) return 0
  return props.stats.realizedPnl / props.stats.closedSellCount
})

const normalizedTotalFees = computed(() => {
  const fee = Number.isFinite(props.stats.totalFeesUsd) ? props.stats.totalFeesUsd : 0
  return Math.abs(fee) < 0.005 ? 0 : fee
})

const formatUsdFee = (raw: number) => {
  const fee = Number.isFinite(raw) && Math.abs(raw) >= 0.005 ? raw : 0
  if (fee < 0) return `+$${compactNumberFormatter.format(Math.abs(fee))}`
  return `$${compactNumberFormatter.format(fee)}`
}

const formattedTotalFees = computed(() => formatUsdFee(normalizedTotalFees.value))

const feeAmountClass = computed(() => {
  if (normalizedTotalFees.value < 0) return 'text-brand-green'
  if (normalizedTotalFees.value > 0) return 'vol-fee-amt'
  return ''
})

const formattedEffectiveFeePct = computed(() => {
  if (!(props.stats.totalTurnover > 0)) return '—'
  const pct = Number.isFinite(props.stats.effectiveFeePct) ? props.stats.effectiveFeePct : 0
  const normalized = Math.abs(pct) < 0.005 ? 0 : pct
  if (normalized < 0) return `рибейт ${trimFixed(Math.abs(normalized), 2)}%`
  return `ср. ${trimFixed(normalized, 2)}%`
})

const feeRowTooltip = computed(() => {
  const rate = trimFixed(Number.isFinite(props.stats.effectiveFeePct) ? props.stats.effectiveFeePct : 0, 3)
  return `Комиссия за ${props.dayFilter}: покупки ${formatUsdFee(props.stats.buyFeesUsd)} · продажи ${formatUsdFee(props.stats.sellFeesUsd)} (${rate}% от оборота)`
})

const curveColor = computed(() => (props.stats.realizedPnl >= 0 ? '#20b26c' : '#f6465d'))

const curveGeometry = computed(() => {
  const pts = equityCurve.value
  const width = 340
  const height = 84
  const padX = 4
  const padY = 8

  if (pts.length < 2) {
    return { linePath: '', areaPath: '', feeLinePath: '', hasFees: false, endFeeUsd: 0, zeroY: height / 2, points: [] }
  }

  const hasFees = pts.some(p => Number.isFinite(p.cumulativeFeeUsd) && Math.abs(p.cumulativeFeeUsd) >= 0.005)
  const endFeeUsd = pts[pts.length - 1]?.cumulativeFeeUsd ?? 0
  const values = [
    0,
    ...pts.map(p => p.cumulativePnl),
    ...(hasFees ? pts.map(p => p.cumulativeFeeUsd) : []),
  ]
  const minVal = Math.min(...values)
  const maxVal = Math.max(...values)
  const span = Math.max(maxVal - minVal, 1e-6)

  const mapY = (val: number) => {
    const ratio = (maxVal - val) / span
    return padY + ratio * (height - padY * 2)
  }

  const usableW = width - padX * 2
  const points = pts.map((point, index) => {
    const x = padX + (index / (pts.length - 1)) * usableW
    const y = mapY(point.cumulativePnl)
    const feeY = mapY(point.cumulativeFeeUsd)
    return {
      point,
      x,
      y,
      feeY,
      xPct: (x / width) * 100,
      yPct: (y / height) * 100,
      feeYPct: (feeY / height) * 100,
    }
  })

  const zeroY = mapY(0)
  const linePath = points.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L${(width - padX).toFixed(1)},${height} L${padX.toFixed(1)},${height} Z`
  const feeLinePath = hasFees
    ? points.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.feeY.toFixed(1)}`).join(' ')
    : ''

  return { linePath, areaPath, feeLinePath, hasFees, endFeeUsd, zeroY, points }
})

const dailyGeometry = computed(() => {
  const list = dailyPnlBars.value
  const width = 340
  const height = 72
  const padY = 6

  if (list.length === 0) return { zeroY: height / 2, hasFees: false, totalFeeUsd: 0, bars: [] }

  const hasFees = list.some(d => Number.isFinite(d.feeUsd) && Math.abs(d.feeUsd) >= 0.005)
  const totalFeeUsd = list.reduce((sum, d) => sum + (Number.isFinite(d.feeUsd) ? d.feeUsd : 0), 0)
  const values = [
    0,
    ...list.map(d => d.pnlUsd),
    ...(hasFees ? list.map(d => d.feeUsd) : []),
  ]
  const minVal = Math.min(...values)
  const maxVal = Math.max(...values)
  const span = Math.max(maxVal - minVal, 1e-6)
  const mapY = (val: number) => padY + ((maxVal - val) / span) * (height - padY * 2)
  const zeroY = mapY(0)

  const slotW = width / list.length
  const pnlW = hasFees
    ? Math.max(3, Math.min(14, slotW * 0.48))
    : Math.max(4, Math.min(18, slotW * 0.68))
  const feeW = hasFees ? Math.max(2, Math.min(6, slotW * 0.22)) : 0
  const barGap = hasFees ? 1 : 0
  const pairW = pnlW + barGap + feeW
  const spotW = Math.min(slotW, pairW + 8)

  const bars = list.map((item, idx) => {
    const valY = mapY(item.pnlUsd)
    const h = Math.max(2, Math.abs(valY - zeroY))
    const y = item.pnlUsd >= 0 ? zeroY - h : zeroY
    const slotCenter = (idx + 0.5) * slotW
    const x = slotCenter - pairW / 2
    const spotX = slotCenter - spotW / 2
    const showFee = hasFees && Number.isFinite(item.feeUsd) && Math.abs(item.feeUsd) >= 0.005
    const feeValY = mapY(item.feeUsd)
    const feeH = showFee ? Math.max(2, Math.abs(feeValY - zeroY)) : 0
    const feeY = item.feeUsd >= 0 ? zeroY - feeH : zeroY
    const feeX = x + pnlW + barGap
    return { ...item, x, y, w: pnlW, h, feeX, feeY, feeW, feeH, spotX, spotW }
  })

  return { zeroY, hasFees, totalFeeUsd, bars }
})

const activeCurvePoint = computed(() => {
  const idx = hoveredCurveIdx.value
  if (idx === null) return null
  return curveGeometry.value.points[idx] ?? null
})

const activeDailyBar = computed(() => {
  const idx = hoveredDayIdx.value
  if (idx === null) return null
  return dailyGeometry.value.bars[idx] ?? null
})

const getPointerRatio = (event: PointerEvent): number | null => {
  const el = event.currentTarget as HTMLElement | null
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return null
  return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
}

const onCurvePointerMove = (event: PointerEvent) => {
  const count = curveGeometry.value.points.length
  if (count < 2) return
  const ratio = getPointerRatio(event)
  if (ratio === null) return
  hoveredCurveIdx.value = Math.round(ratio * (count - 1))
}

const onDailyPointerMove = (event: PointerEvent) => {
  const count = dailyGeometry.value.bars.length
  if (count === 0) return
  const ratio = getPointerRatio(event)
  if (ratio === null) return
  hoveredDayIdx.value = Math.min(count - 1, Math.floor(Math.min(0.9999, ratio) * count))
}

watch([equityCurve, dailyPnlBars, scope], () => {
  hoveredCurveIdx.value = null
  hoveredDayIdx.value = null
})

watch([() => props.activePair, () => props.dayFilter, dealFilter, buyFilter], () => {
  showAllDeals.value = false
})

const formatAxisDate = (timestamp: number) => {
  if (!timestamp) return ''
  const dt = new Date(timestamp)
  const day = String(dt.getDate()).padStart(2, '0')
  const month = String(dt.getMonth() + 1).padStart(2, '0')
  return `${day}.${month}`
}

const formatDealTime = (timestamp: number) => formatShortDateTime(timestamp)
</script>

<style scoped>
.stats-panel {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  padding-right: 1px;
}

.scope-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.scope-toggle {
  display: flex;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-surface);
  gap: 2px;
}

.scope-btn {
  height: 22px;
  padding: 0 9px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
}

.scope-btn.is-active {
  background: var(--color-bg-base);
  color: var(--color-text-primary);
}

.scope-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.method-toggle {
  display: flex;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-surface);
  gap: 1px;
}

.method-btn {
  height: 22px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
}

.method-btn.is-active {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}

.reconcile-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 7px;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.reconcile-banner small {
  font-size: 9px;
  opacity: 0.8;
}

.reconcile-banner.is-info {
  border: 1px solid rgba(59, 130, 246, 0.35);
  background: rgba(59, 130, 246, 0.1);
  color: #93c5fd;
}

.reconcile-banner.is-warn {
  border: 1px solid rgba(245, 158, 11, 0.4);
  background: rgba(245, 158, 11, 0.1);
  color: #fcd34d;
}

.deal-meta-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.deal-link-tag {
  padding: 0 3px;
  border-radius: 3px;
  background: rgba(32, 178, 108, 0.18);
  color: var(--color-brand-green);
  font-size: 8px;
  font-weight: 800;
}

.deal-bot-tag {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0 3px;
  border-radius: 3px;
  border: 1px solid rgba(34, 211, 238, 0.42);
  background: rgba(6, 182, 212, 0.16);
  color: #67e8f9;
  font-size: 8px;
  font-weight: 800;
}

.deal-bot-tag.is-mixed {
  border-style: dashed;
  border-color: rgba(96, 165, 250, 0.52);
  background: rgba(59, 130, 246, 0.14);
  color: #93c5fd;
}

.portfolio-refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg-surface);
  color: var(--color-text-dim);
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}

.portfolio-refresh-btn:hover {
  color: var(--color-text-primary);
}

.portfolio-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.portfolio-row {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr 1fr;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.05);
  background: #0c0e11;
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms ease;
}

.portfolio-row:hover,
.portfolio-row.is-current {
  border-color: rgba(59, 130, 246, 0.45);
}

.pr-left,
.pr-mid,
.pr-right {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pr-mid {
  align-items: center;
}

.pr-right {
  align-items: flex-end;
}

.pr-pair {
  font-size: 11px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.pr-label {
  font-size: 10px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.pr-sub {
  font-size: 9px;
  color: var(--color-text-dim);
}

.stats-empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 10px;
  border: 1px solid var(--color-border-subtle);
  background: #0c0e11;
  color: var(--color-text-dim);
  font-size: 11px;
  font-weight: 600;
}

.stats-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.kpi-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 9px;
  border-radius: 8px;
  border: 1px solid var(--color-border-subtle);
  background: #12151a;
  font-variant-numeric: tabular-nums;
}

.kpi-label {
  font-size: 9px;
  font-weight: 600;
  color: var(--color-text-dim);
}

.kpi-value {
  font-size: 15px;
  font-weight: 800;
  line-height: 1.2;
}

.kpi-sub {
  font-size: 10px;
  font-weight: 600;
}

.stats-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px;
  border-radius: 8px;
  border: 1px solid var(--color-border-subtle);
  background: #12151a;
  font-variant-numeric: tabular-nums;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 6px;
  height: 16px;
  white-space: nowrap;
}

.card-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 11px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.card-badge {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 700;
}

.card-badge-sub {
  margin-left: 2px;
  font-size: 9px;
  font-weight: 600;
  opacity: 0.9;
}

.card-badge-fee {
  margin-left: 3px;
  font-size: 9px;
  font-weight: 700;
  color: #fbbf24;
}

.daily-box {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px 4px 2px;
  border-radius: 6px;
  background: #0c0e11;
  border: 1px solid rgba(255, 255, 255, 0.05);
}

.chart-stage {
  position: relative;
  width: 100%;
  cursor: crosshair;
  touch-action: pan-y;
}

.chart-stage.is-curve {
  height: 84px;
}

.chart-stage.is-daily {
  height: 72px;
}

.chart-crosshair-v {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  transform: translateX(-50%);
  background: rgba(255, 255, 255, 0.28);
  pointer-events: none;
}

.chart-active-dot {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  border: 1.5px solid #ffffff;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 6px rgba(0, 0, 0, 0.8);
  pointer-events: none;
}

.chart-active-dot.is-win {
  background: var(--color-brand-green);
}

.chart-active-dot.is-loss {
  background: var(--color-brand-red);
}

.chart-active-dot.is-fee {
  width: 6px;
  height: 6px;
  background: #f59e0b;
}

.daily-axis {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 6px;
  height: 14px;
  padding: 0 2px;
  font-size: 8.5px;
  color: var(--color-text-muted);
  white-space: nowrap;
  overflow: hidden;
}

.chart-readout-val {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-text-dim);
}

.chart-readout-val strong {
  color: var(--color-text-primary);
  font-weight: 700;
}

.chart-readout-fee {
  flex-shrink: 0;
  color: #f59e0b;
}

.chart-readout-fee strong {
  color: #fbbf24;
  font-weight: 700;
}

.curve-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.curve-empty {
  padding: 12px 8px;
  border-radius: 6px;
  background: #0c0e11;
  color: var(--color-text-muted);
  font-size: 10px;
  text-align: center;
}

.winrate-bar {
  display: flex;
  height: 6px;
  width: 100%;
  border-radius: 9999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.06);
}

.winrate-fill-win {
  background: var(--color-brand-green);
  transition: width 200ms ease;
}

.winrate-fill-loss {
  background: var(--color-brand-red);
  transition: width 200ms ease;
}

.metrics-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.metric-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px;
  border-radius: 6px;
  background: #0c0e11;
  border: 1px solid rgba(255, 255, 255, 0.04);
}

.metric-cell span {
  font-size: 9px;
  color: var(--color-text-dim);
}

.metric-cell strong {
  font-size: 11px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.metric-cell em {
  font-style: normal;
}

.volume-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.volume-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 5px;
  background: #0c0e11;
  font-size: 10px;
}

.vol-side {
  font-weight: 700;
}

.vol-fee {
  color: #f59e0b;
}

.vol-mid {
  color: var(--color-text-dim);
}

.vol-amt {
  min-width: 68px;
  text-align: right;
  color: var(--color-text-primary);
}

.vol-fee-amt {
  color: #fbbf24;
}

.return-meter {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.return-header {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--color-text-dim);
}

.return-header strong {
  color: var(--color-text-primary);
}

.return-track {
  height: 5px;
  width: 100%;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
}

.return-fill {
  height: 100%;
  border-radius: 9999px;
  background: var(--color-brand-blue);
  transition: width 200ms ease;
}

.deals-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.deal-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 7px;
  border-radius: 6px;
  background: #0c0e11;
  border: 1px solid rgba(255, 255, 255, 0.04);
}

.deal-left,
.deal-right {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.deal-right {
  align-items: flex-end;
}

.deal-time {
  font-size: 9px;
  color: var(--color-text-muted);
}

.deal-prices {
  font-size: 10px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.deal-qty {
  font-size: 9px;
  color: var(--color-text-dim);
}

.deal-pnl {
  font-size: 10px;
  font-weight: 700;
}

.history-tablist {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.history-tab {
  position: relative;
  padding: 2px 1px 4px;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
  transition: color 140ms ease;
}

.history-tab:hover {
  color: var(--color-text-primary);
}

.history-tab[aria-selected="true"] {
  color: var(--color-text-primary);
}

.history-tab[aria-selected="true"]::after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  border-block-end: 2px solid var(--color-brand-blue);
}

.history-tab:focus-visible {
  outline: 2px solid var(--color-brand-blue);
  outline-offset: 2px;
  border-radius: 3px;
}

.deal-status-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 8px;
  font-weight: 800;
  letter-spacing: 0.02em;
  line-height: 13px;
}

.deal-status-tag.is-open {
  background: rgba(32, 178, 108, 0.16);
  border: 1px solid rgba(32, 178, 108, 0.36);
  color: #6ee7b7;
}

.deal-status-tag.is-partial {
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.38);
  color: #fcd34d;
}

.deal-status-tag.is-closed {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: var(--color-text-muted);
}

.deals-header-controls {
  display: flex;
  align-items: center;
  gap: 4px;
}

.deals-filter-group {
  display: flex;
  padding: 1px;
  border-radius: 5px;
  border: 1px solid var(--color-border-subtle);
  background: #0c0e11;
  gap: 1px;
}

.deals-filter-btn {
  height: 18px;
  padding: 0 5px;
  border-radius: 3px;
  font-size: 9px;
  font-weight: 700;
  color: var(--color-text-dim);
  cursor: pointer;
}

.deals-filter-btn.is-active {
  background: rgba(59, 130, 246, 0.24);
  color: #93c5fd;
}

.csv-export-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: #0c0e11;
  color: var(--color-text-dim);
  font-size: 9px;
  font-weight: 700;
  cursor: pointer;
}

.csv-export-btn:hover {
  border-color: rgba(32, 178, 108, 0.5);
  color: var(--color-brand-green);
}

.show-all-deals-btn {
  height: 24px;
  margin-top: 2px;
  border-radius: 5px;
  border: 1px dashed rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.03);
  color: var(--color-text-dim);
  font-size: 9.5px;
  font-weight: 700;
  cursor: pointer;
}

.show-all-deals-btn:hover {
  border-color: rgba(59, 130, 246, 0.45);
  color: #93c5fd;
}
</style>
