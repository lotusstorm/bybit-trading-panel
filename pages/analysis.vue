<template>
  <div class="flex flex-col gap-2 h-full min-h-0 px-1" :class="{ 'opacity-50 pointer-events-none': globalLoading }">
    <!-- Shared Header -->
    <AppHeader
v-model:active-pair="activePair" v-model:active-filter="activeTimeFilter" :pinned-pairs="market.pinnedPairs"
      show-back @unpin="market.unpinPair" @update:pinned-pairs="market.setPinnedPairs">
      <template #icon>
        <LucideLineChart class="w-4 h-4 text-brand-blue" />
      </template>
    </AppHeader>

    <main class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 custom-scrollbar pr-1">
      <UICard v-if="!loadingHistory && !error" title="AI Copilot" :class="{ 'ring-1 ring-brand-blue/30': copilotMessages.length > 0 }">
        <template #icon>
          <LucideBot class="w-3.5 h-3.5 text-brand-blue" />
        </template>

        <template #extra>
          <button class="ai-health-pill" :class="aiHealthClass" :title="aiHealthTooltip" @click="fetchAIHealth">
            <span />
            {{ aiHealthLabel }}
          </button>
        </template>

        <div class="copilot-panel">
          <div class="copilot-quick-row">
            <button
              v-for="prompt in copilotQuickPrompts"
              :key="prompt.label"
              @click="useCopilotQuickPrompt(prompt.text)">
              {{ prompt.label }}
            </button>
          </div>

          <div v-if="copilotMessages.length > 0" class="copilot-messages custom-scrollbar">
            <div
              v-for="message in copilotMessages"
              :key="message.id"
              class="copilot-message"
              :class="message.role">
              <strong>{{ message.role === 'user' ? 'You' : 'Copilot' }}</strong>
              <p>{{ message.text }}</p>
              <div v-if="message.risk || message.actions.length > 0" class="copilot-actions">
                <span v-if="message.risk">{{ message.risk }}</span>
                <span v-for="action in message.actions" :key="action">{{ action }}</span>
              </div>
            </div>
          </div>

          <div v-else class="copilot-empty">
            Ask about grid risk, missing virtual sell plans, sell delay, or what to do with the current basket.
          </div>

          <div class="copilot-input-row">
            <textarea
              v-model="copilotPrompt"
              rows="2"
              placeholder="Ask about current pair, grid, sell delay, risk..."
              @keydown.meta.enter.prevent="askCopilot"
              @keydown.ctrl.enter.prevent="askCopilot" />
            <UIButton
              :variant="UI_VARIANT.PRIMARY"
              :size="UI_SIZE.SM"
              :loading="loadingCopilot"
              :disabled="!copilotPrompt.trim() || loadingCopilot"
              @click="askCopilot">
              Ask
            </UIButton>
          </div>
        </div>
      </UICard>

      <div v-if="loadingHistory" class="min-h-[160px] flex items-center justify-center">
        <UICard class="w-full flex flex-col items-center justify-center p-8">
          <LucideLoader2 class="w-6 h-6 animate-spin text-brand-blue mb-2" />
          <span class="text-xs text-text-dim font-medium">Loading execution history for {{ activePair }}...</span>
        </UICard>
      </div>

      <div v-else-if="error" class="bg-brand-red/10 border border-brand-red/20 rounded-[12px] p-4 text-center">
        <p class="text-xs text-brand-red font-medium">{{ error }}</p>
      </div>

      <div v-else-if="trades.length === 0" class="min-h-[160px] flex items-center justify-center">
        <UICard class="w-full flex flex-col items-center justify-center p-8">
          <LucideInbox class="w-8 h-8 text-text-muted mb-2 opacity-50" />
          <span class="text-xs text-text-dim font-medium text-center">No closed trades found for {{ activePair }} in
            this
            period.</span>
        </UICard>
      </div>

      <template v-else>
        <UICard :padding="false">
          <div class="flex bg-bg-surface p-1 rounded-[12px]">
            <UIButton
:variant="analysisTab === 'performance' ? UI_VARIANT.PRIMARY : UI_VARIANT.GHOST"
              :size="UI_SIZE.SM" class="flex-1" @click="analysisTab = 'performance'">
              <template #icon>
                <LucideActivity class="w-3.5 h-3.5" />
              </template>
              Curve
            </UIButton>
            <UIButton
:variant="analysisTab === 'basket' ? UI_VARIANT.SUCCESS : UI_VARIANT.GHOST"
              :size="UI_SIZE.SM" class="flex-1" @click="analysisTab = 'basket'">
              <template #icon>
                <LucideBoxes class="w-3.5 h-3.5" />
              </template>
              Basket
            </UIButton>
          </div>
        </UICard>

        <template v-if="analysisTab === 'performance'">
          <!-- STATS ROW -->
          <UIStatBar grid-class="grid-cols-3">
            <UIStatItem
label="Winrate" :value="`${winrate.toFixed(1)}%`"
              :value-class="winrate >= 50 ? 'text-brand-green' : 'text-brand-red'" />
            <UIStatItem
label="PnL" :value="`${totalProfit > 0 ? '+' : ''}${totalProfit.toFixed(2)}`"
              :value-class="totalProfit >= 0 ? 'text-brand-green' : 'text-brand-red'" divider />
            <UIStatItem label="Prf. Factor" :value="profitFactor.toFixed(2)" value-class="text-text-primary" divider />
          </UIStatBar>

          <!-- EQUITY CHART -->
          <UICard title="Equity Curve">
            <template #icon>
              <LucideTrendingUp class="w-3.5 h-3.5 text-brand-green" />
            </template>
            <div class="h-[120px] w-full mt-1">
              <Line :data="chartData" :options="chartOptions" />
            </div>
          </UICard>

          <!-- AI ADVISOR -->
          <UICard title="AI Performance Review" :class="{ 'ring-1 ring-brand-blue/30': aiAnalysis }">
            <template #icon>
              <LucideBot class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <template #extra>
              <UIButton v-if="!aiAnalysis && !loadingAI" :variant="UI_VARIANT.PRIMARY" :size="UI_SIZE.XS" @click="askAI">
                <template #icon>
                  <LucideSparkles class="w-3 h-3" />
                </template>
                Analyze
              </UIButton>
              <div
v-else-if="loadingAI"
                class="flex items-center gap-1.5 text-brand-blue px-2.5 py-1 text-[10px] uppercase font-bold">
                <LucideLoader2 class="w-3 h-3 animate-spin" /> Thinking...
              </div>
            </template>

            <div
v-if="!aiAnalysis && !loadingAI"
              class="mt-1 text-xs text-text-muted leading-relaxed bg-bg-base rounded-[8px] p-3 border border-border-subtle border-dashed w-full text-center flex flex-col items-center gap-2">
              <LucideBrain class="w-4 h-4 opacity-40" />
              Ask the configured AI advisor to review your trades and provide strategic adjustments.
            </div>

            <div v-if="aiAnalysis" class="flex flex-col gap-3">
              <!-- Summary -->
              <p class="text-[11px] text-text-primary leading-snug">{{ aiAnalysis.summary }}</p>

              <!-- Insight -->
              <div class="bg-brand-blue/10 border border-brand-blue/20 rounded-[8px] p-2.5 flex gap-2 items-start">
                <LucideLightbulb class="w-3.5 h-3.5 text-brand-blue shrink-0 mt-0.5" />
                <p class="text-[10px] text-text-primary leading-normal italic"> "{{ aiAnalysis.insight }}"</p>
              </div>

              <!-- Rules -->
              <div class="bg-bg-base rounded-[8px] p-2.5 border border-border-subtle">
                <h4 class="text-[9px] font-bold text-text-dim uppercase mb-2">Strict Rules to Follow:</h4>
                <ul class="flex flex-col gap-1.5">
                  <li
v-for="(rule, idx) in aiAnalysis.rules" :key="idx"
                    class="text-[10px] text-text-primary flex items-start gap-2">
                    <LucideCheckCircle2 class="w-3.5 h-3.5 text-brand-green shrink-0 mt-0.5 opacity-80" />
                    <span class="leading-tight">{{ rule }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </UICard>
        </template>

        <template v-else>
          <UIStatBar grid-class="grid-cols-3">
            <UIStatItem
label="Live Price" :value="formatPrice(effectiveCurrentPrice)"
              :value-class="priceVsBreakEvenClass" class="cursor-help" :title="basketTooltips.currentPrice" />
            <UIStatItem
label="BE Price" :value="formatPrice(basket.cashBreakEvenPrice)"
              value-class="text-text-primary" divider class="cursor-help" :title="basketTooltips.breakEven" />
            <UIStatItem
label="To BE" :value="signedPercent(basket.distanceToBreakEvenPct)"
              :value-class="toneClass(basket.distanceToBreakEvenPct)" divider class="cursor-help"
              :title="basketTooltips.distanceToBreakEven" />
          </UIStatBar>

          <UIStatBar grid-class="grid-cols-3">
            <UIStatItem
label="Basket PnL" :value="signedCurrency(basket.totalPnl)"
              :value-class="toneClass(basket.totalPnl)" class="cursor-help" :title="basketTooltips.totalPnl" />
            <UIStatItem
label="Avg Open" :value="formatPrice(basket.avgOpenPrice)"
              value-class="text-text-primary" divider class="cursor-help" :title="basketTooltips.avgOpen" />
            <UIStatItem
label="Open Cost" :value="formatCurrency(basket.remainingCostBasis)"
              value-class="text-text-primary" divider class="cursor-help" :title="basketTooltips.openCost" />
          </UIStatBar>

          <UICard title="Grid Basket">
            <template #icon>
              <LucideBoxes class="w-3.5 h-3.5 text-brand-green" />
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="basketTooltips.realized">
                <span class="metric-label">Realized</span>
                <strong :class="toneClass(basket.realizedPnl)">{{ signedCurrency(basket.realizedPnl) }}</strong>
                <small>{{ signedPercent(basket.realizedRoi) }}</small>
              </div>
              <div class="metric-tile" :title="basketTooltips.unrealized">
                <span class="metric-label">Unrealized</span>
                <strong :class="toneClass(basket.unrealizedPnl)">{{ signedCurrency(basket.unrealizedPnl) }}</strong>
                <small>{{ formatQty(basket.openQty) }}</small>
              </div>
              <div class="metric-tile" :title="basketTooltips.returned">
                <span class="metric-label">Returned</span>
                <strong>{{ basket.returnedCapitalPct.toFixed(1) }}%</strong>
                <small>{{ formatCurrency(basket.sellAmount) }}</small>
              </div>
              <div class="metric-tile" :title="basketTooltips.buckets">
                <span class="metric-label">Buckets</span>
                <strong>{{ basket.openBucketCount }}</strong>
                <small>{{ basket.buyCount }} buys / {{ basket.sellCount }} sells</small>
              </div>
            </div>
          </UICard>

          <UICard title="Sell Delay">
            <template #icon>
              <LucideTimerReset class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <template #extra>
              <UIButton
                :size="UI_SIZE.XS" :variant="UI_VARIANT.GHOST" title="Reset local trailing high"
                @click="resetSellDelayHigh">
                <template #icon>
                  <LucideRotateCcw class="w-3 h-3" />
                </template>
              </UIButton>
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="sellDelayTooltips.mode">
                <span class="metric-label">Mode</span>
                <strong :class="sellDelayModeClass">{{ sellDelayPlan.mode }}</strong>
                <small>{{ sellDelayPlan.readyBucketCount }} ready buckets</small>
              </div>
              <div class="metric-tile" :title="sellDelayTooltips.trailStop">
                <span class="metric-label">Trail Stop</span>
                <strong>{{ formatPrice(sellDelayPlan.stopPrice) }}</strong>
                <small>{{ SELL_DELAY_TRAIL_PCT }}% from high</small>
              </div>
              <div class="metric-tile" :title="sellDelayTooltips.highWater">
                <span class="metric-label">High Water</span>
                <strong>{{ formatPrice(sellDelayPlan.highWater) }}</strong>
                <small>{{ priceSourceLabel }}</small>
              </div>
              <div class="metric-tile" :title="sellDelayTooltips.readyCost">
                <span class="metric-label">Ready Cost</span>
                <strong>{{ formatCurrency(sellDelayPlan.readyOpenCost) }}</strong>
                <small>{{ formatQty(sellDelayPlan.readyQty) }}</small>
              </div>
            </div>
          </UICard>

          <UICard title="Action Center" :class="actionCenter.cardClass">
            <template #icon>
              <LucideClipboardCheck class="w-3.5 h-3.5" :class="actionCenter.iconClass" />
            </template>

            <template #extra>
              <span class="action-badge" :class="actionCenter.badgeClass">
                {{ actionCenter.badge }}
              </span>
            </template>

            <div class="action-primary" :title="actionTooltips.decision">
              <div class="min-w-0">
                <span class="metric-label">Decision</span>
                <strong :class="actionCenter.textClass">{{ actionCenter.decision }}</strong>
              </div>
              <small>{{ actionCenter.reason }}</small>
            </div>

            <div class="grid grid-cols-2 gap-2 mt-2">
              <div class="metric-tile" :title="actionTooltips.nextBuy">
                <span class="metric-label">Next Buy</span>
                <strong :class="recommendedBuyAmount > 0 ? 'text-text-primary' : 'text-brand-red'">
                  {{ actionCenter.nextBuyLabel }}
                </strong>
                <small>{{ actionCenter.nextBuyDetail }}</small>
              </div>
              <div class="metric-tile" :title="actionTooltips.gridStep">
                <span class="metric-label">Grid Step</span>
                <strong>{{ actionCenter.gridStepLabel }}</strong>
                <small>{{ actionCenter.gridStepDetail }}</small>
              </div>
              <div class="metric-tile" :title="actionTooltips.sellPlan">
                <span class="metric-label">Sell Plan</span>
                <strong>{{ actionCenter.sellPlanLabel }}</strong>
                <small>{{ actionCenter.sellPlanDetail }}</small>
              </div>
              <div class="metric-tile" :title="actionTooltips.riskRoom">
                <span class="metric-label">Risk Room</span>
                <strong :class="riskRoomAmount > 0 ? 'text-brand-green' : 'text-brand-red'">
                  {{ formatCurrency(riskRoomAmount) }}
                </strong>
                <small>{{ openExposurePct.toFixed(1) }}% / {{ maxOpenExposurePct.toFixed(0) }}%</small>
              </div>
            </div>

            <div class="action-evidence" :title="actionTooltips.evidence">
              <span
                v-for="item in actionCenter.evidence"
                :key="item.label"
                :class="item.class">
                {{ item.label }} {{ item.value }}
              </span>
            </div>
          </UICard>

          <UICard title="Decision Journal">
            <template #icon>
              <LucideBookMarked class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <template #extra>
              <div class="flex items-center gap-1">
                <span class="text-[9px] text-text-muted font-bold">{{ pairDecisionJournal.length }}</span>
                <UIButton
v-if="pairDecisionJournal.length > 0"
                  :variant="UI_VARIANT.GHOST" :size="UI_SIZE.XS" title="Clear pair journal"
                  @click="clearPairJournal">
                  <template #icon>
                    <LucideTrash2 class="w-3 h-3" />
                  </template>
                </UIButton>
              </div>
            </template>

            <div class="journal-input-row">
              <input
                v-model="journalNote"
                maxlength="160"
                placeholder="Note"
                class="journal-note-input"
                @keyup.enter="logDecision('hold')" >
              <UIButton :variant="UI_VARIANT.SUCCESS" :size="UI_SIZE.XS" @click="logDecision('buy')">
                <template #icon>
                  <LucidePlus class="w-3 h-3" />
                </template>
                Buy
              </UIButton>
              <UIButton :variant="UI_VARIANT.DANGER" :size="UI_SIZE.XS" @click="logDecision('sell')">
                <template #icon>
                  <LucideArrowUpRight class="w-3 h-3" />
                </template>
                Sell
              </UIButton>
              <UIButton :variant="UI_VARIANT.SECONDARY" :size="UI_SIZE.XS" @click="logDecision('hold')">
                <template #icon>
                  <LucidePause class="w-3 h-3" />
                </template>
                Hold
              </UIButton>
            </div>

            <div v-if="recentDecisionJournal.length > 0" class="journal-list">
              <div
v-for="entry in recentDecisionJournal"
                :key="entry.id" class="journal-entry" :title="journalEntryTooltip(entry)">
                <div class="journal-entry-main">
                  <div class="journal-entry-head">
                    <span class="journal-kind" :class="journalKindClass(entry.kind)">
                      {{ entry.kind }}
                    </span>
                    <strong :class="journalDecisionClass(entry)">{{ entry.decision }}</strong>
                  </div>
                  <small>
                    {{ formatJournalTime(entry.createdAt) }} · {{ entry.badge }} · {{ entry.reason }}
                  </small>
                  <p v-if="entry.note">{{ entry.note }}</p>
                  <div class="journal-entry-metrics">
                    <span>Buy {{ formatCurrency(entry.nextBuyAmount) }}</span>
                    <span>Step {{ entry.gridStepPct.toFixed(1) }}%</span>
                    <span>Load {{ entry.openLoadPct.toFixed(1) }}%</span>
                    <span>BE {{ signedPercent(entry.distanceToBreakEvenPct) }}</span>
                  </div>
                </div>

                <UIButton
                  :variant="UI_VARIANT.GHOST" :size="UI_SIZE.XS" title="Delete entry"
                  @click="removeJournalEntry(entry.id)">
                  <template #icon>
                    <LucideX class="w-3 h-3" />
                  </template>
                </UIButton>
              </div>
            </div>

            <div v-else class="journal-empty">
              No decisions logged for {{ activePair }}
            </div>
          </UICard>

          <UICard title="Decision Review">
            <template #icon>
              <LucideHistory class="w-3.5 h-3.5 text-brand-green" />
            </template>

            <template #extra>
              <div class="review-horizon-control">
                <button
                  v-for="days in reviewHorizons"
                  :key="days"
                  :class="{ active: decisionReviewHorizonDays === days }"
                  @click="decisionReviewHorizonDays = days">
                  {{ days }}d
                </button>
              </div>
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="reviewTooltips.reviewed">
                <span class="metric-label">Reviewed</span>
                <strong>{{ reviewSummary.reviewed }}/{{ reviewSummary.total }}</strong>
                <small>{{ reviewSummary.pending }} pending</small>
              </div>
              <div class="metric-tile" :title="reviewTooltips.quality">
                <span class="metric-label">Quality</span>
                <strong :class="toneClass(reviewSummary.goodRate - 50)">
                  {{ reviewSummary.goodRate.toFixed(0) }}%
                </strong>
                <small>{{ reviewSummary.good }} good / {{ reviewSummary.errors }} errors</small>
              </div>
              <div class="metric-tile" :title="reviewTooltips.leak">
                <span class="metric-label">Main Leak</span>
                <strong :class="reviewSummary.mainLeakClass">{{ reviewSummary.mainLeak }}</strong>
                <small>{{ reviewSummary.mainLeakDetail }}</small>
              </div>
              <div class="metric-tile" :title="reviewTooltips.window">
                <span class="metric-label">Window</span>
                <strong>{{ decisionReviewHorizonDays }}d</strong>
                <small>{{ isCandleBacktest ? `${marketCandles.length} candles` : 'waiting candles' }}</small>
              </div>
            </div>

            <div v-if="recentDecisionReviews.length > 0" class="review-list">
              <div
                v-for="review in recentDecisionReviews"
                :key="review.entry.id" class="review-entry" :title="review.tooltip">
                <div class="review-entry-head">
                  <span class="journal-kind" :class="journalKindClass(review.entry.kind)">
                    {{ review.entry.kind }}
                  </span>
                  <strong :class="review.verdictClass">{{ review.verdict }}</strong>
                  <small>{{ formatJournalTime(review.entry.createdAt) }}</small>
                </div>
                <p>{{ review.detail }}</p>
                <div class="review-entry-metrics">
                  <span>Move {{ signedPercent(review.movePct) }}</span>
                  <span>Up {{ signedPercent(review.maxUpPct) }}</span>
                  <span>Down {{ signedPercent(review.maxDownPct) }}</span>
                  <span>{{ review.complete ? 'Closed' : 'Live' }}</span>
                </div>
              </div>
            </div>

            <div v-else class="journal-empty">
              Log decisions first; reviews appear after candles move past the entry time.
            </div>
          </UICard>

          <UICard title="Strategy Backtest">
            <template #icon>
              <LucideGitCompare class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <template #extra>
              <div class="flex items-center gap-1">
                <label class="mini-control" title="Profit target that arms the virtual sell.">
                  <span>TP</span>
                  <input v-model.number="backtestProfitPct" type="number" min="0.5" max="20" step="0.5">
                </label>
                <label class="mini-control" title="Trailing distance after the target was reached.">
                  <span>Trail</span>
                  <input v-model.number="backtestTrailPct" type="number" min="0.5" max="20" step="0.5">
                </label>
                <label class="mini-control" title="Percent of each buy lot sold immediately at TP. The rest follows trailing.">
                  <span>Split</span>
                  <input v-model.number="splitFixedSellPct" type="number" min="0" max="100" step="5">
                </label>
              </div>
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="backtestTooltips.splitPnl">
                <span class="metric-label">Split PnL</span>
                <strong :class="toneClass(splitBacktest.totalPnl)">
                  {{ signedCurrency(splitBacktest.totalPnl) }}
                </strong>
                <small>{{ splitFixedSellPct.toFixed(0) }}% TP / {{ (100 - splitFixedSellPct).toFixed(0) }}% trail</small>
              </div>
              <div class="metric-tile" :title="backtestTooltips.trailingPnl">
                <span class="metric-label">Trail PnL</span>
                <strong :class="toneClass(trailingBacktest.trailingTotalPnl)">
                  {{ signedCurrency(trailingBacktest.trailingTotalPnl) }}
                </strong>
                <small>{{ trailingBacktest.trailingSignals }} sells / {{ trailingBacktest.trackingCount }} tracking</small>
              </div>
              <div class="metric-tile" :title="backtestTooltips.fixedPnl">
                <span class="metric-label">Fixed TP</span>
                <strong :class="toneClass(trailingBacktest.fixedTotalPnl)">
                  {{ signedCurrency(trailingBacktest.fixedTotalPnl) }}
                </strong>
                <small>{{ trailingBacktest.fixedSignals }} target hits</small>
              </div>
              <div class="metric-tile" :title="backtestTooltips.delta">
                <span class="metric-label">Delta</span>
                <strong :class="toneClass(splitBacktest.deltaVsFixed)">
                  {{ signedCurrency(splitBacktest.deltaVsFixed) }}
                </strong>
                <small>split vs fixed target</small>
              </div>
              <div class="metric-tile" :title="backtestTooltips.hold">
                <span class="metric-label">Hold</span>
                <strong>{{ splitBacktest.avgHoldDays.toFixed(0) }}d</strong>
                <small>{{ formatQty(splitBacktest.openQty) }} open</small>
              </div>
            </div>

            <div class="strategy-row mt-2" :title="backtestTooltips.best">
              <div class="min-w-0">
                <span class="metric-label">Best Split</span>
                <strong :class="toneClass(bestSplitBacktest.totalPnl)">
                  {{ signedCurrency(bestSplitBacktest.totalPnl) }}
                </strong>
              </div>
              <small>{{ bestSplitBacktest.fixedSellPct }}% TP / +{{ bestSplitBacktest.profitPct }}% / -{{ bestSplitBacktest.trailPct }}%</small>
            </div>

            <div class="strategy-row mt-2" :title="backtestTooltips.source">
              <div class="min-w-0">
                <span class="metric-label">Market Path</span>
                <strong>{{ isCandleBacktest ? 'Kline H/L' : 'Executions' }}</strong>
              </div>
              <small>{{ isCandleBacktest ? `${marketCandles.length} candles` : 'fallback mode' }}</small>
            </div>
          </UICard>

          <UICard title="Risk Governor">
            <template #icon>
              <LucideShieldCheck class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <template #extra>
              <div class="flex items-center gap-1">
                <label class="mini-control" title="Target monthly realized pace for this pair.">
                  <span>Goal</span>
                  <input v-model.number="targetMonthlyPct" type="number" min="1" max="30" step="0.5">
                </label>
                <label class="mini-control" title="Maximum open cost as a share of loaded buy volume before adding buys becomes risky.">
                  <span>Max</span>
                  <input v-model.number="maxOpenExposurePct" type="number" min="10" max="100" step="5">
                </label>
              </div>
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="governorTooltips.state">
                <span class="metric-label">State</span>
                <strong :class="riskGovernor.stateClass">{{ riskGovernor.state }}</strong>
                <small>{{ riskGovernor.reason }}</small>
              </div>
              <div class="metric-tile" :title="governorTooltips.pace">
                <span class="metric-label">Monthly Pace</span>
                <strong :class="toneClass(monthlyRealizedPacePct - targetMonthlyPct)">
                  {{ signedPercent(monthlyRealizedPacePct) }}
                </strong>
                <small>goal {{ targetMonthlyPct.toFixed(1) }}%</small>
              </div>
              <div class="metric-tile" :title="governorTooltips.gap">
                <span class="metric-label">Gap</span>
                <strong :class="toneClass(goalGapPct * -1)">
                  {{ goalGapPct <= 0 ? 'Ahead' : `${goalGapPct.toFixed(1)}%` }}
                </strong>
                <small>{{ formatCurrency(goalGapAmount) }}</small>
              </div>
              <div class="metric-tile" :title="governorTooltips.exposure">
                <span class="metric-label">Open Load</span>
                <strong :class="openExposurePct > maxOpenExposurePct ? 'text-brand-red' : 'text-text-primary'">
                  {{ openExposurePct.toFixed(1) }}%
                </strong>
                <small>{{ formatCurrency(basket.remainingCostBasis) }}</small>
              </div>
            </div>

            <div class="strategy-row mt-2" :title="governorTooltips.action">
              <div class="min-w-0">
                <span class="metric-label">Next Action</span>
                <strong :class="riskGovernor.stateClass">{{ riskGovernor.action }}</strong>
              </div>
              <small>{{ riskGovernor.detail }}</small>
            </div>
          </UICard>

          <UICard title="Bucket Ledger">
            <template #icon>
              <LucideBookOpenCheck class="w-3.5 h-3.5 text-brand-green" />
            </template>

            <div class="grid grid-cols-2 gap-2">
              <div class="metric-tile" :title="ledgerTooltips.mode">
                <span class="metric-label">Mode</span>
                <strong>FIFO</strong>
                <small>source bucket</small>
              </div>
              <div class="metric-tile" :title="ledgerTooltips.recovered">
                <span class="metric-label">Recovered</span>
                <strong>{{ ledgerRecoveredCount }}</strong>
                <small>{{ sourceLedger.sellCount }} sells mapped</small>
              </div>
              <div class="metric-tile" :title="ledgerTooltips.stuckCost">
                <span class="metric-label">Stuck Cost</span>
                <strong :class="ledgerStuckCost > 0 ? 'text-brand-red' : 'text-brand-green'">
                  {{ formatCurrency(ledgerStuckCost) }}
                </strong>
                <small>{{ ledgerRiskBuckets.length }} risk buckets</small>
              </div>
              <div class="metric-tile" :title="ledgerTooltips.worst">
                <span class="metric-label">Worst</span>
                <strong :class="ledgerWorstBucket ? toneClass(ledgerWorstBucket.totalPnl) : 'text-text-primary'">
                  {{ ledgerWorstBucket?.label ?? '-' }}
                </strong>
                <small>{{ ledgerWorstBucket ? signedCurrency(ledgerWorstBucket.totalPnl) : 'no risk' }}</small>
              </div>
            </div>

            <div v-if="ledgerRiskBuckets.length > 0" class="mt-2 flex flex-col divide-y divide-border-subtle">
              <div
v-for="bucket in ledgerRiskBuckets" :key="bucket.id"
                class="ledger-row" :title="ledgerBucketTooltip(bucket)">
                <div class="min-w-0">
                  <strong>{{ bucket.label }}</strong>
                  <small>{{ bucket.oldestOpenAgeDays }}d / BE {{ formatPrice(bucket.breakEvenPrice) }}</small>
                </div>
                <span :class="toneClass(bucket.totalPnl)">{{ signedCurrency(bucket.totalPnl) }}</span>
              </div>
            </div>
          </UICard>

          <UICard title="Buy Buckets">
            <template #icon>
              <LucideLayers3 class="w-3.5 h-3.5 text-brand-blue" />
            </template>

            <div class="flex flex-col divide-y divide-border-subtle">
              <div
v-for="bucket in visibleBuckets" :key="bucket.id"
                class="py-2 first:pt-0 last:pb-0 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-[11px] font-bold text-text-primary">{{ bucket.label }}</span>
                    <span
class="text-[8px] uppercase font-bold px-1.5 py-0.5 rounded border cursor-help"
                      :title="bucketStatusTooltip(bucket)"
                      :class="bucketBadgeClass(bucket)">
                      {{ bucketStatus(bucket) }}
                    </span>
                  </div>
                  <span
class="text-[11px] font-bold shrink-0 cursor-help" :class="toneClass(bucket.totalPnl)"
                    :title="bucketTotalTooltip(bucket)">
                    {{ signedCurrency(bucket.totalPnl) }}
                  </span>
                </div>

                <div class="h-1.5 bg-bg-base rounded-full overflow-hidden cursor-help" :title="bucketBarTooltip(bucket)">
                  <div
class="h-full transition-all"
                    :class="bucket.totalPnl >= 0 ? 'bg-brand-green' : 'bg-brand-red'"
                    :style="{ width: bucketBarWidth(bucket) }" />
                </div>

                <div class="grid grid-cols-4 gap-1.5 text-[9px]">
                  <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'buy')">
                    <span>Buy</span>
                    <strong>{{ formatCurrency(bucket.buyCost) }}</strong>
                  </div>
                  <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'open')">
                    <span>Open</span>
                    <strong>{{ formatCurrency(bucket.openCostBasis) }}</strong>
                  </div>
                  <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'breakEven')">
                    <span>BE</span>
                    <strong>{{ formatPrice(bucket.breakEvenPrice) }}</strong>
                  </div>
                  <div class="bucket-cell" :title="bucketCellTooltip(bucket, 'age')">
                    <span>Age</span>
                    <strong>{{ bucket.oldestOpenAgeDays }}d</strong>
                  </div>
                </div>
              </div>
            </div>
          </UICard>
        </template>
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
// Chart JS imports
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler } from 'chart.js';
import { Line } from 'vue-chartjs';
import { useLocalStorage } from '@vueuse/core';

import { useTradingProvider } from '~/services/api';
import { useAuthStore } from '~/stores/auth';
import { useMarketStore } from '~/stores/market';
import { useVirtualOrdersStore } from '~/stores/virtualOrders';
import { useBybitWS } from '~/composables/useBybitWS';
import { calculateStats } from '~/utils/statsCalculator';
import {
  calculateGridBasket,
  calculateSourceBucketLedger,
  type GridBasketBucket
} from '~/utils/gridBasketCalculator';
import {
  runTrailingSellBacktest,
  runTrailingSellBacktestWithCandles,
  runSplitSellBacktest,
  runSplitSellBacktestWithCandles,
  sweepSplitSellBacktests,
  sweepSplitSellBacktestsWithCandles
} from '~/utils/trailingBacktest';
import { OrderSide } from '~/utils/constants';
import type { MarketCandle, TradeData, StatData } from '~/types';
import { UI_VARIANT, UI_SIZE } from '~/types/ui';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Filler);

interface AIHistoryAnalysis {
  summary: string;
  insight: string;
  rules: string[];
}

interface AIHistoryResponse {
  success?: boolean;
  analysis?: AIHistoryAnalysis;
}

interface AIHealthResponse {
  success?: boolean;
  provider?: string;
  model?: string;
  host?: string;
  ready?: boolean;
  reason?: string;
}

interface CopilotAnswer {
  answer: string;
  actions: string[];
  risk: string;
}

interface CopilotApiResponse {
  success?: boolean;
  response?: CopilotAnswer;
  provider?: string;
  model?: string;
}

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions: string[];
  risk?: string;
}

type DecisionJournalKind = 'buy' | 'sell' | 'hold';
type DecisionReviewVerdict = 'Good' | 'Early' | 'Late' | 'Risky' | 'Mixed' | 'Pending';

interface DecisionJournalEntry {
  id: string;
  createdAt: number;
  kind: DecisionJournalKind;
  pair: string;
  timeFilter: string;
  note: string;
  badge: string;
  decision: string;
  reason: string;
  currentPrice: number;
  breakEvenPrice: number;
  distanceToBreakEvenPct: number;
  basketPnl: number;
  openCost: number;
  openLoadPct: number;
  monthlyPacePct: number;
  targetMonthlyPct: number;
  nextBuyAmount: number;
  nextBuyPrice: number;
  gridStepPct: number;
  sellPlanLabel: string;
  sellPlanDetail: string;
  sellProfitPct?: number;
  sellTrailPct?: number;
  sellFixedPct?: number;
  riskState: string;
  riskReason: string;
  sellDelayMode: string;
  sellDelayStop: number;
  splitDelta: number;
  stuckCost: number;
  oldestOpenAgeDays: number;
}

interface DecisionReview {
  entry: DecisionJournalEntry;
  verdict: DecisionReviewVerdict;
  verdictClass: string;
  detail: string;
  tooltip: string;
  movePct: number;
  maxUpPct: number;
  maxDownPct: number;
  complete: boolean;
}

const SELL_DELAY_TRAIL_PCT = 2;
const reviewHorizons = [1, 3, 7, 14];

const getStatusMessage = (error: unknown, fallback: string) => {
  if (
    typeof error === 'object'
    && error !== null
    && 'statusMessage' in error
    && typeof error.statusMessage === 'string'
  ) {
    return error.statusMessage;
  }

  return fallback;
}

const auth = useAuthStore();
const market = useMarketStore();
const virtualOrdersStore = useVirtualOrdersStore();
const provider = useTradingProvider();
const { publicStatus } = useBybitWS();

const globalLoading = ref(false);
const loadingHistory = ref(false);
const loadingAI = ref(false);
const loadingAIHealth = ref(false);
const loadingCopilot = ref(false);
const error = ref('');

const trades = ref<TradeData[]>([]);
const marketCandles = ref<MarketCandle[]>([]);
const stats = ref<StatData[]>([]);
const aiAnalysis = ref<AIHistoryAnalysis | null>(null);
const aiHealth = ref<AIHealthResponse | null>(null);
const copilotPrompt = ref('');
const copilotMessages = ref<CopilotMessage[]>([]);
const analysisTab = ref<'performance' | 'basket'>('performance');
const sellDelayHighs = useLocalStorage<Record<string, number>>('grid_sell_delay_highs', {});
const trailingBacktestSettings = useLocalStorage<Record<string, { profitPct: number; trailPct: number; splitFixedSellPct?: number }>>(
  'grid_trailing_backtest_settings',
  {}
);
const riskGovernorSettings = useLocalStorage<Record<string, { targetMonthlyPct: number; maxOpenExposurePct: number }>>(
  'grid_risk_governor_settings',
  {}
);
const decisionJournal = useLocalStorage<DecisionJournalEntry[]>('grid_decision_journal', []);
const decisionReviewHorizonDays = useLocalStorage<number>('grid_decision_review_horizon_days', 7);
const journalNote = ref('');

const copilotQuickPrompts = [
  { label: 'Now', text: 'Что мне делать сейчас по этой паре с учетом сетки, BE, риска и sell delay?' },
  { label: 'Sell Plan', text: 'Почему после сработавших buy может не появиться virtual sell plan и что проверить?' },
  { label: 'Risk', text: 'Оцени риск продолжать покупки по сетке сейчас и где лучше заморозить новые buy.' },
  { label: 'Delay', text: 'Как настроить sell delay/trailing, чтобы не продавать слишком рано пока цена растет?' }
];

const activeTimeFilter = computed({
  get: () => market.activeTimeFilter,
  set: (val) => market.setActiveTimeFilter(val)
})

const activePair = computed({
  get: () => market.activePair,
  set: (val) => market.setActivePair(val)
});

const effectiveCurrentPrice = computed(() => {
  if (market.currentTicker.price > 0) return market.currentTicker.price;
  return [...trades.value].sort((a, b) => b.timestamp - a.timestamp)[0]?.price ?? 0;
});

const aiHealthLabel = computed(() => {
  if (loadingAIHealth.value) return 'checking';
  if (!aiHealth.value) return 'AI unknown';
  return aiHealth.value.ready
    ? `${aiHealth.value.provider ?? 'ai'}:${aiHealth.value.model ?? 'model'}`
    : 'AI not ready';
});

const aiHealthClass = computed(() => {
  if (loadingAIHealth.value) return 'checking';
  if (aiHealth.value?.ready) return 'ready';
  return 'error';
});

const aiHealthTooltip = computed(() => {
  if (!aiHealth.value) return 'Click to check configured AI provider.';
  return [
    `Provider: ${aiHealth.value.provider ?? 'unknown'}`,
    `Model: ${aiHealth.value.model ?? 'unknown'}`,
    `Host: ${aiHealth.value.host ?? 'unknown'}`,
    aiHealth.value.reason ? `Reason: ${aiHealth.value.reason}` : ''
  ].filter(Boolean).join(' · ');
});

const basket = computed(() => calculateGridBasket(trades.value, effectiveCurrentPrice.value));
const sourceLedger = computed(() => calculateSourceBucketLedger(trades.value, effectiveCurrentPrice.value));

const clampPct = (value: number, fallback: number) => {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(20, Math.max(0.5, value));
};

const activeBacktestSettings = computed(() => {
  return trailingBacktestSettings.value[activePair.value] ?? { profitPct: 3, trailPct: 2, splitFixedSellPct: 50 };
});

const updateBacktestSettings = (patch: Partial<{ profitPct: number; trailPct: number; splitFixedSellPct: number }>) => {
  const current = activeBacktestSettings.value;
  trailingBacktestSettings.value = {
    ...trailingBacktestSettings.value,
    [activePair.value]: {
      profitPct: clampPct(patch.profitPct ?? current.profitPct, 3),
      trailPct: clampPct(patch.trailPct ?? current.trailPct, 2),
      splitFixedSellPct: Math.min(100, Math.max(0, patch.splitFixedSellPct ?? current.splitFixedSellPct ?? 50))
    }
  };
};

const backtestProfitPct = computed({
  get: () => clampPct(activeBacktestSettings.value.profitPct, 3),
  set: (value) => updateBacktestSettings({ profitPct: value })
});

const backtestTrailPct = computed({
  get: () => clampPct(activeBacktestSettings.value.trailPct, 2),
  set: (value) => updateBacktestSettings({ trailPct: value })
});

const splitFixedSellPct = computed({
  get: () => Math.min(100, Math.max(0, activeBacktestSettings.value.splitFixedSellPct ?? 50)),
  set: (value) => updateBacktestSettings({ splitFixedSellPct: value })
});

const trailingBacktest = computed(() => {
  if (marketCandles.value.length > 0) {
    return runTrailingSellBacktestWithCandles(
      trades.value,
      marketCandles.value,
      effectiveCurrentPrice.value,
      backtestProfitPct.value,
      backtestTrailPct.value
    );
  }

  return runTrailingSellBacktest(
    trades.value,
    effectiveCurrentPrice.value,
    backtestProfitPct.value,
    backtestTrailPct.value
  );
});

const isCandleBacktest = computed(() => marketCandles.value.length > 0);

const splitBacktest = computed(() => {
  if (marketCandles.value.length > 0) {
    return runSplitSellBacktestWithCandles(
      trades.value,
      marketCandles.value,
      effectiveCurrentPrice.value,
      backtestProfitPct.value,
      backtestTrailPct.value,
      splitFixedSellPct.value
    );
  }

  return runSplitSellBacktest(
    trades.value,
    effectiveCurrentPrice.value,
    backtestProfitPct.value,
    backtestTrailPct.value,
    splitFixedSellPct.value
  );
});

const splitBacktestSweep = computed(() => {
  if (marketCandles.value.length > 0) {
    return sweepSplitSellBacktestsWithCandles(trades.value, marketCandles.value, effectiveCurrentPrice.value);
  }

  return sweepSplitSellBacktests(trades.value, effectiveCurrentPrice.value);
});

const bestSplitBacktest = computed(() => splitBacktestSweep.value[0] ?? splitBacktest.value);

const activeGovernorSettings = computed(() => {
  return riskGovernorSettings.value[activePair.value] ?? { targetMonthlyPct: 10, maxOpenExposurePct: 65 };
});

const updateGovernorSettings = (patch: Partial<{ targetMonthlyPct: number; maxOpenExposurePct: number }>) => {
  const current = activeGovernorSettings.value;
  riskGovernorSettings.value = {
    ...riskGovernorSettings.value,
    [activePair.value]: {
      targetMonthlyPct: Math.min(30, Math.max(1, patch.targetMonthlyPct ?? current.targetMonthlyPct)),
      maxOpenExposurePct: Math.min(100, Math.max(10, patch.maxOpenExposurePct ?? current.maxOpenExposurePct))
    }
  };
};

const targetMonthlyPct = computed({
  get: () => activeGovernorSettings.value.targetMonthlyPct,
  set: (value) => updateGovernorSettings({ targetMonthlyPct: value })
});

const maxOpenExposurePct = computed({
  get: () => activeGovernorSettings.value.maxOpenExposurePct,
  set: (value) => updateGovernorSettings({ maxOpenExposurePct: value })
});

const isTickerLive = computed(() => publicStatus.value === 'OPEN' && market.currentTicker.price > 0);
const priceSourceLabel = computed(() => isTickerLive.value ? 'Live ticker' : 'Last trade');
const priceVsBreakEvenClass = computed(() => {
  if (basket.value.cashBreakEvenPrice <= 0) return 'text-text-primary';
  return effectiveCurrentPrice.value >= basket.value.cashBreakEvenPrice ? 'text-brand-green' : 'text-brand-red';
});

const visibleBuckets = computed(() => {
  return basket.value.buckets.filter((bucket) => {
    return bucket.openQty > 0 || Math.abs(bucket.totalPnl) > 0.01;
  });
});

const getStepDecimals = (step?: string) => {
  const normalized = step?.trim();
  if (!normalized) return 2;

  if (normalized.toLowerCase().includes('e-')) {
    const exponent = Number(normalized.toLowerCase().split('e-')[1]);
    return Number.isFinite(exponent) ? exponent : 2;
  }

  const [, decimalPart = ''] = normalized.split('.');
  return decimalPart.replace(/0+$/, '').length;
};

const priceTickDecimals = computed(() => {
  return Math.min(8, Math.max(2, getStepDecimals(market.activePairRules?.tickSize)));
});

const basketTooltips = {
  currentPrice: 'Текущая цена из live ticker. Если WS еще не подключился, используется цена последней сделки в истории.',
  totalPnl: 'Realized + Unrealized PnL по всей корзине сетки по текущей цене.',
  breakEven: 'Цена выхода в ноль по оставшемуся объему: (все покупки - все продажи) / open qty.',
  distanceToBreakEven: 'На сколько текущая цена выше или ниже BE Price.',
  avgOpen: 'Средняя себестоимость открытого остатка корзины.',
  openCost: 'Сколько USDT сейчас занято в открытом остатке.',
  oldest: 'Возраст самого старого bucket, где еще есть открытый остаток.',
  realized: 'PnL закрытой части корзины. Продажи распределяются по средней себестоимости.',
  unrealized: 'Оценка PnL открытого остатка по текущей цене.',
  returned: 'Доля общего buy cost, уже возвращенная продажами.',
  buckets: 'Количество buckets с открытым остатком; ниже показаны buy buckets периода.'
};

const sellDelayTooltips = {
  mode: 'Planner без авто-торговли: Wait если продавать нечего, Delay если держим рост, Sell Signal если цена ниже trail stop.',
  trailStop: 'Условная цена выхода: максимум из локального trailing stop и среднего BE готовых buckets.',
  highWater: 'Локальный максимум цены с момента наблюдения этой пары в панели. Нужен для trailing stop.',
  readyCost: 'Себестоимость открытых buckets, которые уже READY/PAID и подходят для delayed sell.'
};

const backtestTooltips = {
  splitPnl: 'Гибрид: выбранный процент объема продается сразу на TP, остаток идет в trailing. Это снижает риск слишком раннего полного выхода.',
  trailingPnl: 'Симуляция: каждый buy получает виртуальный sell, который активируется на TP и выходит по trailing откату. Если свечи загружены, используется high/low траектория рынка.',
  fixedPnl: 'База сравнения: каждый buy продается по фиксированному TP. На свечах target считается достигнутым, если candle high дошел до TP.',
  delta: 'Разница между гибридом Split TP + Trail и фиксированным TP на той же рыночной траектории.',
  hold: 'Среднее время удержания trailing-части тех лотов, где гибридная стратегия дала sell signal.',
  best: 'Лучший гибрид из локального перебора TP 2/3/4/5%, trail 1/1.5/2/3% и split 25/50/75%.',
  source: 'Kline H/L значит, что расчет идет по свечам: входы реальные, а достижение TP/trail берется из high/low. Если свечи не загрузились, включается fallback по executions.'
};

const ledgerTooltips = {
  mode: 'FIFO attribution: продажа возвращается в bucket самой старой открытой покупки, а не в текущий календарный период.',
  recovered: 'Количество buy buckets, которые полностью закрыты и завершились плюсом по source-ledger расчету.',
  stuckCost: 'Себестоимость открытых убыточных buckets, где капитал все еще застрял.',
  worst: 'Самый слабый открытый bucket по total PnL: realized + unrealized.'
};

const governorTooltips = {
  state: 'Buy OK/Caution/Freeze считается по открытой нагрузке, возрасту bucket, дистанции до BE и качеству trailing backtest.',
  pace: 'Примерный месячный темп: realized ROI по закрытой части, нормализованный на 30 дней загруженной истории.',
  gap: 'Сколько темпа не хватает до выбранной месячной цели. Это аналитический ориентир, а не прогноз.',
  exposure: 'Open Load = открытая себестоимость / общий buy volume в загруженном окне.',
  action: 'Подсказка по дисциплине: продолжать сетку, уменьшить размер buy или ждать разгрузки старых buckets.'
};

const actionTooltips = {
  decision: 'Сводное действие на основе sell delay, risk governor, open load, bucket age, BE distance и backtest delta.',
  nextBuy: 'Рекомендованный размер следующей покупки: средний buy amount умножается на risk factor и ограничивается свободной risk room.',
  gridStep: 'Шаг сетки от текущей цены. При высокой нагрузке, старых bucket или большой дистанции до BE шаг расширяется.',
  sellPlan: 'TP/trail/split, который стоит использовать в Virtual Sell Plan для этой пары.',
  riskRoom: 'Сколько USDT еще можно добавить до выбранного Max Open Load, если следовать текущему лимиту.',
  evidence: 'Короткие причины решения: темп, нагрузка, дистанция до BE и качество split/trailing выхода.'
};

const reviewTooltips = {
  reviewed: 'Сколько решений уже можно оценить на выбранном горизонте. Новые записи остаются Pending до появления будущих свечей.',
  quality: 'Доля решений с вердиктом Good среди уже проверенных решений.',
  leak: 'Самая частая ошибка на выбранном горизонте: ранняя продажа, ранняя покупка или рискованное ожидание.',
  window: 'Горизонт ревью после времени записи решения. Расчет идет по свечам active pair.'
};

const formatCurrency = (value: number) => {
  return `${value.toFixed(value >= 1000 ? 0 : 2)} USDT`;
};

const signedCurrency = (value: number) => {
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${formatCurrency(value)}`;
};

const formatPrice = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return '-';
  const decimals = Math.max(priceTickDecimals.value, value > 0 && value < 1 ? 4 : 2);
  return value.toFixed(decimals);
};

const formatQty = (value: number) => {
  if (value >= 100) return value.toFixed(2);
  if (value >= 1) return value.toFixed(4);
  return value.toFixed(6);
};

const signedPercent = (value: number) => {
  const prefix = value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(1)}%`;
};

const toneClass = (value: number) => {
  if (value > 0) return 'text-brand-green';
  if (value < 0) return 'text-brand-red';
  return 'text-text-primary';
};

const bucketStatus = (bucket: GridBasketBucket) => {
  if (bucket.openQty <= 0) return 'Closed';
  if (bucket.breakEvenPrice <= 0) return 'Paid';
  if (isDustBucket(bucket)) return 'Dust';
  if (bucket.breakEvenPrice > 0 && basket.value.currentPrice >= bucket.breakEvenPrice) return 'Ready';
  return 'Avg';
};

const bucketBadgeClass = (bucket: GridBasketBucket) => {
  const status = bucketStatus(bucket);

  if (status === 'Closed') return 'border-border-subtle text-text-muted bg-bg-base';
  if (status === 'Paid') return 'border-brand-green/30 text-brand-green bg-brand-green/10';
  if (status === 'Ready') return 'border-brand-green/30 text-brand-green bg-brand-green/10';
  if (status === 'Dust') return 'border-brand-red/30 text-brand-red bg-brand-red/10';
  return 'border-brand-blue/30 text-brand-blue bg-brand-blue/10';
};

const bucketBarWidth = (bucket: GridBasketBucket) => {
  const base = Math.max(bucket.buyCost, bucket.openCostBasis, Math.abs(bucket.totalPnl));
  if (base <= 0) return '0%';

  const pct = Math.min(100, Math.max(6, Math.abs(bucket.totalPnl) / base * 100));
  return `${pct.toFixed(0)}%`;
};

const isDustBucket = (bucket: GridBasketBucket) => {
  if (bucket.openQty <= 0 || bucket.openCostBasis <= 0) return false;
  const minOrderAmount = market.activePairRules?.minOrderAmt ?? 5;
  return bucket.openCostBasis < Math.max(1, minOrderAmount);
};

const sourceLedgerBuckets = computed(() => {
  return sourceLedger.value.buckets.filter((bucket) => {
    return bucket.openQty > 0 || Math.abs(bucket.totalPnl) > 0.01;
  });
});

const ledgerRiskBuckets = computed(() => {
  return sourceLedgerBuckets.value
    .filter(bucket => bucket.openQty > 0 && bucket.totalPnl < 0 && !isDustBucket(bucket))
    .sort((a, b) => a.totalPnl - b.totalPnl)
    .slice(0, 3);
});

const ledgerRecoveredCount = computed(() => {
  return sourceLedgerBuckets.value.filter(bucket => bucket.openQty <= 0 && bucket.realizedPnl > 0).length;
});

const ledgerStuckCost = computed(() => {
  return sourceLedgerBuckets.value
    .filter(bucket => bucket.openQty > 0 && bucket.totalPnl < 0 && !isDustBucket(bucket))
    .reduce((sum, bucket) => sum + bucket.openCostBasis, 0);
});

const ledgerWorstBucket = computed(() => ledgerRiskBuckets.value[0]);

const loadedWindowDays = computed(() => {
  if (trades.value.length < 2) return 30;
  const timestamps = trades.value.map(trade => trade.timestamp);
  const min = Math.min(...timestamps);
  const max = Math.max(...timestamps);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return 30;
  return Math.max(1, (max - min) / 86_400_000);
});

const monthlyRealizedPacePct = computed(() => {
  if (basket.value.closedCostBasis <= 0) return 0;
  return basket.value.realizedRoi * (30 / loadedWindowDays.value);
});

const openExposurePct = computed(() => {
  if (basket.value.buyAmount <= 0) return 0;
  return basket.value.remainingCostBasis / basket.value.buyAmount * 100;
});

const goalGapPct = computed(() => targetMonthlyPct.value - monthlyRealizedPacePct.value);

const goalGapAmount = computed(() => {
  if (goalGapPct.value <= 0 || basket.value.closedCostBasis <= 0) return 0;
  return basket.value.closedCostBasis * goalGapPct.value / 100;
});

const riskGovernor = computed(() => {
  const reasons: string[] = [];
  const exposureHigh = openExposurePct.value > maxOpenExposurePct.value;
  const oldBucketsHigh = basket.value.oldestOpenAgeDays >= 90;
  const beDistanceBad = basket.value.distanceToBreakEvenPct < -8;
  const stuckHigh = ledgerRiskBuckets.value.length >= 3;
  const trailUnderperforms = trailingBacktest.value.deltaVsFixed < 0;

  if (exposureHigh) reasons.push('open load high');
  if (oldBucketsHigh) reasons.push('old buckets');
  if (beDistanceBad) reasons.push('far below BE');
  if (stuckHigh) reasons.push('stuck buckets');
  if (trailUnderperforms) reasons.push('fixed TP wins');

  const hardStop = exposureHigh && (oldBucketsHigh || beDistanceBad || stuckHigh);
  if (hardStop) {
    return {
      state: 'Freeze',
      stateClass: 'text-brand-red',
      reason: reasons[0] ?? 'risk high',
      action: 'Pause new buys',
      detail: 'let sells reduce old exposure first'
    };
  }

  if (reasons.length > 0) {
    return {
      state: 'Caution',
      stateClass: 'text-amber-300',
      reason: reasons[0] ?? 'mixed signals',
      action: 'Reduce buy size',
      detail: 'prefer support levels only'
    };
  }

  return {
    state: 'Buy OK',
    stateClass: 'text-brand-green',
    reason: 'risk in range',
    action: 'Follow grid plan',
    detail: 'keep bucket limits active'
  };
});

const sellDelayBuckets = computed(() => {
  return visibleBuckets.value.filter((bucket) => {
    if (bucket.openQty <= 0 || isDustBucket(bucket)) return false;
    return bucket.breakEvenPrice <= 0 || effectiveCurrentPrice.value >= bucket.breakEvenPrice;
  });
});

const sellDelayHighWater = computed(() => {
  return sellDelayHighs.value[activePair.value] ?? effectiveCurrentPrice.value;
});

const sellDelayPlan = computed(() => {
  const current = effectiveCurrentPrice.value;
  const readyQty = sellDelayBuckets.value.reduce((sum, bucket) => sum + bucket.openQty, 0);
  const readyOpenCost = sellDelayBuckets.value.reduce((sum, bucket) => sum + bucket.openCostBasis, 0);
  const readyBucketCount = sellDelayBuckets.value.length;
  const weightedBreakEven = readyQty > 0
    ? sellDelayBuckets.value.reduce((sum, bucket) => sum + Math.max(0, bucket.breakEvenPrice) * bucket.openQty, 0) / readyQty
    : 0;
  const highWater = Math.max(sellDelayHighWater.value, current);
  const trailingStop = highWater * (1 - SELL_DELAY_TRAIL_PCT / 100);
  const stopPrice = readyBucketCount > 0 ? Math.max(trailingStop, weightedBreakEven) : 0;
  const mode = readyBucketCount === 0
    ? 'Wait'
    : current > 0 && current <= stopPrice
      ? 'Sell Signal'
      : 'Delay';

  return {
    mode,
    highWater,
    readyQty,
    readyOpenCost,
    readyBucketCount,
    stopPrice,
    weightedBreakEven
  };
});

const sellDelayModeClass = computed(() => {
  if (sellDelayPlan.value.mode === 'Sell Signal') return 'text-brand-red';
  if (sellDelayPlan.value.mode === 'Delay') return 'text-brand-green';
  return 'text-text-primary';
});

const averageBuyAmount = computed(() => {
  if (basket.value.buyCount <= 0) return market.activePairRules?.minOrderAmt ?? 5;
  return basket.value.buyAmount / basket.value.buyCount;
});

const riskRoomAmount = computed(() => {
  if (basket.value.buyAmount <= 0) return Math.max(0, market.activePairRules?.minOrderAmt ?? 5);
  const targetOpenCost = basket.value.buyAmount * maxOpenExposurePct.value / 100;
  return Math.max(0, targetOpenCost - basket.value.remainingCostBasis);
});

const recentRangePct = computed(() => {
  const candles = marketCandles.value.slice(-96);
  if (candles.length > 0) {
    const total = candles.reduce((sum, candle) => {
      const mid = candle.close > 0 ? candle.close : (candle.high + candle.low) / 2;
      if (mid <= 0) return sum;
      return sum + (candle.high - candle.low) / mid * 100;
    }, 0);
    return total / candles.length;
  }

  if (market.currentTicker.price > 0 && market.currentTicker.high24h > market.currentTicker.low24h) {
    return (market.currentTicker.high24h - market.currentTicker.low24h) / market.currentTicker.price * 100;
  }

  return 2;
});

const buyRiskFactor = computed(() => {
  if (riskGovernor.value.state === 'Freeze') return 0;
  if (riskGovernor.value.state === 'Caution') return 0.35;
  if (goalGapPct.value > 0 && splitBacktest.value.deltaVsFixed >= 0 && openExposurePct.value < maxOpenExposurePct.value * 0.75) {
    return 1.1;
  }
  return 0.8;
});

const recommendedBuyAmount = computed(() => {
  const minOrderAmount = Math.max(1, market.activePairRules?.minOrderAmt ?? 5);
  if (buyRiskFactor.value <= 0 || riskRoomAmount.value < minOrderAmount) return 0;

  const base = Math.max(minOrderAmount, averageBuyAmount.value);
  const amount = Math.min(base * buyRiskFactor.value, riskRoomAmount.value);
  return amount >= minOrderAmount ? amount : 0;
});

const recommendedGridStepPct = computed(() => {
  const volatilityStep = Math.min(8, Math.max(1, recentRangePct.value * 1.25));
  const riskAdd = riskGovernor.value.state === 'Freeze'
    ? 2
    : riskGovernor.value.state === 'Caution'
      ? 1
      : 0;
  const beAdd = basket.value.distanceToBreakEvenPct < -8 ? 0.75 : 0;
  const ageAdd = basket.value.oldestOpenAgeDays >= 60 ? 0.5 : 0;
  return Math.min(10, Math.max(1, volatilityStep + riskAdd + beAdd + ageAdd));
});

const recommendedBuyPrice = computed(() => {
  if (effectiveCurrentPrice.value <= 0) return 0;
  return effectiveCurrentPrice.value * (1 - recommendedGridStepPct.value / 100);
});

const actionSellSettings = computed(() => {
  const best = bestSplitBacktest.value;
  const useBest = best.totalPnl > splitBacktest.value.totalPnl && best.totalPnl > 0;
  const fixedSellPct = useBest ? best.fixedSellPct : splitFixedSellPct.value;
  const profitPct = useBest ? best.profitPct : backtestProfitPct.value;
  const trailPct = useBest ? best.trailPct : backtestTrailPct.value;
  const fixedBias = splitBacktest.value.deltaVsFixed < 0;

  return {
    fixedSellPct: fixedBias ? Math.max(75, fixedSellPct) : fixedSellPct,
    profitPct,
    trailPct,
    label: fixedBias ? 'TP-first' : 'Split trail',
    detail: `${fixedBias ? Math.max(75, fixedSellPct) : fixedSellPct}% TP / +${profitPct}% / -${trailPct}%`
  };
});

const actionCenter = computed(() => {
  const evidence = [
    {
      label: 'Pace',
      value: signedPercent(monthlyRealizedPacePct.value),
      class: monthlyRealizedPacePct.value >= targetMonthlyPct.value ? 'text-brand-green' : 'text-amber-300'
    },
    {
      label: 'Load',
      value: `${openExposurePct.value.toFixed(1)}%`,
      class: openExposurePct.value > maxOpenExposurePct.value ? 'text-brand-red' : 'text-text-dim'
    },
    {
      label: 'BE',
      value: signedPercent(basket.value.distanceToBreakEvenPct),
      class: toneClass(basket.value.distanceToBreakEvenPct)
    },
    {
      label: 'Delta',
      value: signedCurrency(splitBacktest.value.deltaVsFixed),
      class: toneClass(splitBacktest.value.deltaVsFixed)
    }
  ];

  const nextBuyLabel = recommendedBuyAmount.value > 0 ? formatCurrency(recommendedBuyAmount.value) : 'Skip buys';
  const nextBuyDetail = recommendedBuyAmount.value > 0
    ? `target ${formatPrice(recommendedBuyPrice.value)}`
    : riskGovernor.value.state === 'Freeze'
      ? 'wait for exposure relief'
      : 'risk room too small';

  const base = {
    nextBuyLabel,
    nextBuyDetail,
    gridStepLabel: `${recommendedGridStepPct.value.toFixed(1)}%`,
    gridStepDetail: `next level ${formatPrice(recommendedBuyPrice.value)}`,
    sellPlanLabel: actionSellSettings.value.label,
    sellPlanDetail: actionSellSettings.value.detail,
    evidence
  };

  if (sellDelayPlan.value.mode === 'Sell Signal') {
    return {
      ...base,
      badge: 'SELL',
      badgeClass: 'bg-brand-red/15 text-brand-red border-brand-red/30',
      cardClass: 'ring-1 ring-brand-red/25',
      iconClass: 'text-brand-red',
      textClass: 'text-brand-red',
      decision: 'Review sell signal',
      reason: `price near trail stop ${formatPrice(sellDelayPlan.value.stopPrice)}`
    };
  }

  if (riskGovernor.value.state === 'Freeze') {
    return {
      ...base,
      badge: 'FREEZE',
      badgeClass: 'bg-brand-red/15 text-brand-red border-brand-red/30',
      cardClass: 'ring-1 ring-brand-red/25',
      iconClass: 'text-brand-red',
      textClass: 'text-brand-red',
      decision: 'Pause new buys',
      reason: riskGovernor.value.detail
    };
  }

  if (riskGovernor.value.state === 'Caution') {
    return {
      ...base,
      badge: 'CAUTION',
      badgeClass: 'bg-amber-300/10 text-amber-300 border-amber-300/25',
      cardClass: 'ring-1 ring-amber-300/15',
      iconClass: 'text-amber-300',
      textClass: 'text-amber-300',
      decision: 'Buy smaller only',
      reason: riskGovernor.value.detail
    };
  }

  if (goalGapPct.value <= 0 && sellDelayPlan.value.readyBucketCount > 0) {
    return {
      ...base,
      badge: 'HARVEST',
      badgeClass: 'bg-brand-green/10 text-brand-green border-brand-green/25',
      cardClass: 'ring-1 ring-brand-green/15',
      iconClass: 'text-brand-green',
      textClass: 'text-brand-green',
      decision: 'Protect gains',
      reason: 'monthly pace ahead, prioritize clean exits'
    };
  }

  return {
    ...base,
    badge: 'BUY OK',
    badgeClass: 'bg-brand-green/10 text-brand-green border-brand-green/25',
    cardClass: '',
    iconClass: 'text-brand-green',
    textClass: 'text-brand-green',
    decision: 'Follow grid plan',
    reason: 'risk in range and sell plan is defined'
  };
});

const pairDecisionJournal = computed(() => {
  return decisionJournal.value
    .filter(entry => entry.pair === activePair.value)
    .sort((a, b) => b.createdAt - a.createdAt);
});

const recentDecisionJournal = computed(() => pairDecisionJournal.value.slice(0, 6));

const getEntryProfitPct = (entry: DecisionJournalEntry) => {
  if (Number.isFinite(entry.sellProfitPct)) return entry.sellProfitPct ?? 3;
  const match = entry.sellPlanDetail.match(/\+([0-9.]+)%/);
  const parsed = match ? Number(match[1]) : NaN;
  return Number.isFinite(parsed) ? parsed : 3;
};

const getReviewVerdictClass = (verdict: DecisionReviewVerdict) => {
  if (verdict === 'Good') return 'text-brand-green';
  if (verdict === 'Early' || verdict === 'Late' || verdict === 'Risky') return 'text-brand-red';
  if (verdict === 'Pending') return 'text-text-muted';
  return 'text-amber-300';
};

const getDecisionReview = (entry: DecisionJournalEntry): DecisionReview => {
  const horizonMs = decisionReviewHorizonDays.value * 86_400_000;
  const cutoff = entry.createdAt + horizonMs;
  const now = Date.now();
  const futureCandles = marketCandles.value.filter((candle) => {
    return candle.timestamp >= entry.createdAt && candle.timestamp <= Math.min(cutoff, now);
  });
  const complete = now >= cutoff;
  const lastPrice = futureCandles.at(-1)?.close ?? effectiveCurrentPrice.value;
  const high = futureCandles.length > 0
    ? Math.max(...futureCandles.map(candle => candle.high))
    : Math.max(entry.currentPrice, lastPrice);
  const low = futureCandles.length > 0
    ? Math.min(...futureCandles.map(candle => candle.low))
    : Math.min(entry.currentPrice, lastPrice);
  const movePct = entry.currentPrice > 0 ? (lastPrice - entry.currentPrice) / entry.currentPrice * 100 : 0;
  const maxUpPct = entry.currentPrice > 0 ? (high - entry.currentPrice) / entry.currentPrice * 100 : 0;
  const maxDownPct = entry.currentPrice > 0 ? (low - entry.currentPrice) / entry.currentPrice * 100 : 0;
  const targetPct = getEntryProfitPct(entry);
  const gridPct = Math.max(0.5, entry.gridStepPct || 1);
  const targetHit = maxUpPct >= targetPct;
  const gridHit = maxDownPct <= -gridPct;
  const deepDrawdown = maxDownPct <= -gridPct * 2;
  const noFuture = futureCandles.length === 0;

  let verdict: DecisionReviewVerdict = 'Pending';
  let detail = `waiting for ${decisionReviewHorizonDays.value}d outcome`;

  if (!noFuture) {
    if (entry.kind === 'buy') {
      if (targetHit && !deepDrawdown) {
        verdict = 'Good';
        detail = `target area reached before heavy drawdown`;
      } else if (gridHit && !targetHit) {
        verdict = 'Early';
        detail = `price reached next grid first`;
      } else if (deepDrawdown) {
        verdict = 'Risky';
        detail = `drawdown exceeded planned grid`;
      } else if (complete) {
        verdict = movePct >= 0 ? 'Mixed' : 'Late';
        detail = movePct >= 0 ? 'positive but no target hit' : 'buy did not recover';
      }
    } else if (entry.kind === 'sell') {
      if (maxUpPct >= targetPct) {
        verdict = 'Early';
        detail = `missed upside after sell`;
      } else if (gridHit || movePct < 0) {
        verdict = 'Good';
        detail = `sell protected against downside`;
      } else if (complete) {
        verdict = 'Mixed';
        detail = `flat outcome after sell`;
      }
    } else {
      if (targetHit || movePct >= targetPct * 0.5) {
        verdict = 'Good';
        detail = `waiting captured upside`;
      } else if (deepDrawdown) {
        verdict = 'Risky';
        detail = `hold sat through drawdown`;
      } else if (gridHit && !targetHit) {
        verdict = 'Late';
        detail = `hold missed lower re-entry`;
      } else if (complete) {
        verdict = 'Mixed';
        detail = `no clear edge from waiting`;
      }
    }
  }

  if (!complete && verdict !== 'Good' && verdict !== 'Early' && verdict !== 'Risky') {
    verdict = 'Pending';
  }

  return {
    entry,
    verdict,
    verdictClass: getReviewVerdictClass(verdict),
    detail,
    movePct,
    maxUpPct,
    maxDownPct,
    complete,
    tooltip: [
      `${entry.pair} ${entry.timeFilter}`,
      `${decisionReviewHorizonDays.value}d review`,
      `Move ${signedPercent(movePct)}`,
      `Max up ${signedPercent(maxUpPct)}`,
      `Max down ${signedPercent(maxDownPct)}`,
      `Target ${targetPct.toFixed(1)}%`,
      `Grid ${gridPct.toFixed(1)}%`
    ].join(' · ')
  };
};

const decisionReviews = computed(() => {
  return pairDecisionJournal.value.map(entry => getDecisionReview(entry));
});

const recentDecisionReviews = computed(() => decisionReviews.value.slice(0, 5));

const reviewSummary = computed(() => {
  const total = decisionReviews.value.length;
  const reviewed = decisionReviews.value.filter(review => review.verdict !== 'Pending');
  const good = reviewed.filter(review => review.verdict === 'Good').length;
  const errors = reviewed.filter(review => ['Early', 'Late', 'Risky'].includes(review.verdict)).length;
  const pending = total - reviewed.length;
  const leakCounts = {
    earlySell: decisionReviews.value.filter(review => review.entry.kind === 'sell' && review.verdict === 'Early').length,
    earlyBuy: decisionReviews.value.filter(review => review.entry.kind === 'buy' && ['Early', 'Risky'].includes(review.verdict)).length,
    riskyHold: decisionReviews.value.filter(review => review.entry.kind === 'hold' && ['Risky', 'Late'].includes(review.verdict)).length
  };
  const leaks = [
    { label: 'Early sells', count: leakCounts.earlySell, detail: 'missed upside', class: 'text-brand-red' },
    { label: 'Early buys', count: leakCounts.earlyBuy, detail: 'grid hit first', class: 'text-brand-red' },
    { label: 'Risky holds', count: leakCounts.riskyHold, detail: 'waited too long', class: 'text-brand-red' }
  ].sort((a, b) => b.count - a.count);
  const mainLeak = leaks[0];

  return {
    total,
    reviewed: reviewed.length,
    pending,
    good,
    errors,
    goodRate: reviewed.length > 0 ? good / reviewed.length * 100 : 0,
    mainLeak: mainLeak && mainLeak.count > 0 ? mainLeak.label : 'None yet',
    mainLeakDetail: mainLeak && mainLeak.count > 0 ? `${mainLeak.count}x ${mainLeak.detail}` : 'need more reviewed decisions',
    mainLeakClass: mainLeak && mainLeak.count > 0 ? mainLeak.class : 'text-brand-green'
  };
});

const createDecisionJournalEntry = (kind: DecisionJournalKind): DecisionJournalEntry => {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    kind,
    pair: activePair.value,
    timeFilter: activeTimeFilter.value,
    note: journalNote.value.trim(),
    badge: actionCenter.value.badge,
    decision: actionCenter.value.decision,
    reason: actionCenter.value.reason,
    currentPrice: effectiveCurrentPrice.value,
    breakEvenPrice: basket.value.cashBreakEvenPrice,
    distanceToBreakEvenPct: basket.value.distanceToBreakEvenPct,
    basketPnl: basket.value.totalPnl,
    openCost: basket.value.remainingCostBasis,
    openLoadPct: openExposurePct.value,
    monthlyPacePct: monthlyRealizedPacePct.value,
    targetMonthlyPct: targetMonthlyPct.value,
    nextBuyAmount: recommendedBuyAmount.value,
    nextBuyPrice: recommendedBuyPrice.value,
    gridStepPct: recommendedGridStepPct.value,
    sellPlanLabel: actionCenter.value.sellPlanLabel,
    sellPlanDetail: actionCenter.value.sellPlanDetail,
    sellProfitPct: actionSellSettings.value.profitPct,
    sellTrailPct: actionSellSettings.value.trailPct,
    sellFixedPct: actionSellSettings.value.fixedSellPct,
    riskState: riskGovernor.value.state,
    riskReason: riskGovernor.value.reason,
    sellDelayMode: sellDelayPlan.value.mode,
    sellDelayStop: sellDelayPlan.value.stopPrice,
    splitDelta: splitBacktest.value.deltaVsFixed,
    stuckCost: ledgerStuckCost.value,
    oldestOpenAgeDays: basket.value.oldestOpenAgeDays
  };
};

const logDecision = (kind: DecisionJournalKind) => {
  const entry = createDecisionJournalEntry(kind);
  decisionJournal.value = [entry, ...decisionJournal.value].slice(0, 250);
  journalNote.value = '';
};

const removeJournalEntry = (id: string) => {
  decisionJournal.value = decisionJournal.value.filter(entry => entry.id !== id);
};

const clearPairJournal = () => {
  if (import.meta.client && !window.confirm(`Clear ${activePair.value} decision journal?`)) return;
  decisionJournal.value = decisionJournal.value.filter(entry => entry.pair !== activePair.value);
};

const formatJournalTime = (timestamp: number) => {
  return new Date(timestamp).toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const journalKindClass = (kind: DecisionJournalKind) => {
  if (kind === 'buy') return 'bg-brand-green/10 text-brand-green border-brand-green/25';
  if (kind === 'sell') return 'bg-brand-red/10 text-brand-red border-brand-red/25';
  return 'bg-bg-surface-hover text-text-dim border-border-subtle';
};

const journalDecisionClass = (entry: DecisionJournalEntry) => {
  if (entry.badge === 'FREEZE' || entry.badge === 'SELL') return 'text-brand-red';
  if (entry.badge === 'CAUTION') return 'text-amber-300';
  return 'text-brand-green';
};

const journalEntryTooltip = (entry: DecisionJournalEntry) => {
  return [
    `${entry.pair} ${entry.timeFilter}`,
    `Price ${formatPrice(entry.currentPrice)}`,
    `BE ${formatPrice(entry.breakEvenPrice)} (${signedPercent(entry.distanceToBreakEvenPct)})`,
    `Basket ${signedCurrency(entry.basketPnl)}`,
    `Risk ${entry.riskState}: ${entry.riskReason}`,
    `Sell delay ${entry.sellDelayMode} @ ${formatPrice(entry.sellDelayStop)}`,
    `Plan ${entry.sellPlanDetail}`,
    `Stuck ${formatCurrency(entry.stuckCost)}`
  ].join(' · ');
};

const resetSellDelayHigh = () => {
  sellDelayHighs.value = {
    ...sellDelayHighs.value,
    [activePair.value]: effectiveCurrentPrice.value
  };
};

const bucketStatusTooltip = (bucket: GridBasketBucket) => {
  const status = bucketStatus(bucket);

  if (status === 'Closed') return 'Bucket полностью закрыт: открытого остатка нет.';
  if (status === 'Paid') return 'Продажи уже вернули стоимость bucket; остаток можно считать оплаченным.';
  if (status === 'Dust') return 'В bucket остался маленький хвост ниже минимального ордера; высокий BE лучше читать как остаточный долг bucket, а не как реальную цель продажи.';
  if (status === 'Ready') return 'Текущая цена выше или равна BE этого bucket.';
  return 'Bucket еще ниже BE: сетка усредняет открытую позицию.';
};

const bucketTotalTooltip = (bucket: GridBasketBucket) => {
  return `Итог ${bucket.label}: realized + unrealized PnL по покупкам этого периода.`;
};

const bucketBarTooltip = (bucket: GridBasketBucket) => {
  const sign = bucket.totalPnl >= 0 ? 'плюс' : 'минус';
  return `Полоса показывает размер PnL bucket относительно его стоимости. Цвет: ${sign}.`;
};

const bucketCellTooltip = (
  bucket: GridBasketBucket,
  cell: 'buy' | 'open' | 'breakEven' | 'age'
) => {
  if (cell === 'buy') return `Сумма всех покупок, попавших в bucket ${bucket.label}.`;
  if (cell === 'open') return 'Себестоимость объема, который еще открыт в этом bucket.';
  if (cell === 'breakEven' && isDustBucket(bucket)) return 'BE раздут из-за маленького остатка: bucket уже почти закрыт, а прошлый минус распределен на tiny open qty.';
  if (cell === 'breakEven') return 'Цена, при которой открытый остаток bucket выводит его в ноль.';
  return 'Возраст bucket от первой покупки до текущего момента.';
};

const ledgerBucketTooltip = (bucket: GridBasketBucket) => {
  return `${bucket.label}: продажи списывались на этот bucket по FIFO, поэтому PnL показывает вклад исходных покупок периода.`;
};

// Calculate custom PnL stats from trades array
const winrate = computed(() => {
  // We can approximate PnL trades from SELL executions if we assume each sell is realizing profit/loss
  // For a precise calculation it requires matching buys to sells. Let's use basic math on recent history
  // Since Bybit Execution history doesn't inherently link open/close pairs without more complex logic, 
  // we'll estimate based on average buy/sell prices per period.
  const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
  const sellStat = stats.value.find(s => s.type === OrderSide.SELL);

  if (sellStat && buyStat && sellStat.coins > 0) {
    // Did we sell higher than we bought on average?
    if (sellStat.avgPrice > buyStat.avgPrice) return 100; // Simplified
    return 0; // Simplified
  }
  return 0;
});

const totalProfit = computed(() => {
  const buyStat = stats.value.find(s => s.type === OrderSide.BUY);
  const sellStat = stats.value.find(s => s.type === OrderSide.SELL);
  if (!sellStat || !buyStat) return 0;
  // Realized Profit approx
  return sellStat.coins * sellStat.avgPrice - sellStat.coins * buyStat.avgPrice;
});

const profitFactor = computed(() => {
  // Dummy PF logic due to Execution List limitations without position linking
  return totalProfit.value > 0 ? 1.5 + (totalProfit.value / 100) : 0.8;
});

// Chart Configuration
const chartData = computed(() => {
  // Generate simple equity curve from trades (accumulated amounts)
  // Starting balance 0 (relative)
  let acc = 0;
  // Sort trades chronologically
  const sorted = [...trades.value].sort((a, b) => a.timestamp - b.timestamp);

  const labels = [];
  const dataPoints = [];

  // Average baseline buy to simulate running PnL
  let runningBuyVolume = 0;
  let runningBuyCost = 0;

  for (const t of sorted) {
    if (t.type === OrderSide.BUY) {
      runningBuyVolume += t.qty;
      runningBuyCost += (t.amount || 0);
    } else if (t.type === OrderSide.SELL && runningBuyVolume > 0) {
      // Simulated realized PnL per sell piece
      const avgCost = runningBuyCost / runningBuyVolume;
      const pnl = (t.price - avgCost) * t.qty; // (SellPrice - AvgBuyPrice) * Qty
      acc += pnl;
      // Reduce inventory implicitly
      runningBuyVolume -= t.qty;
      runningBuyCost -= (avgCost * t.qty);
    }

    labels.push(new Date(t.timestamp).toLocaleDateString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    dataPoints.push(acc);
  }

  // Include a zero starting point if it looks empty
  if (dataPoints.length === 0) {
    labels.push('');
    dataPoints.push(0);
  }

  return {
    labels,
    datasets: [
      {
        label: 'Cumulative PnL',
        data: dataPoints,
        borderColor: '#10b981', // brand-green
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: true,
        tension: 0.3
      }
    ]
  };
});

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      mode: 'index' as const,
      intersect: false,
      backgroundColor: 'rgba(23, 24, 28, 0.9)',
      titleColor: '#8a8d98',
      bodyColor: '#fff',
      borderColor: '#3a3c45',
      borderWidth: 1,
      displayColors: false,
    }
  },
  scales: {
    x: { display: false },
    y: {
      display: true,
      position: 'right' as const,
      grid: { color: 'rgba(255, 255, 255, 0.05)' },
      border: { display: false },
      ticks: { color: '#8a8d98', font: { size: 9 }, callback: (v: string | number) => Number(v) > 0 ? `+${v}` : v }
    }
  },
  interaction: {
    mode: 'nearest' as const,
    axis: 'x' as const,
    intersect: false
  }
};

const fetchHistory = async () => {
  if (!auth.isAuthenticated) return;
  loadingHistory.value = true;
  error.value = '';
  aiAnalysis.value = null; // reset AI on param change
  try {
    const rawTrades = await provider.getTradeHistory(activePair.value, activeTimeFilter.value);
    trades.value = rawTrades;
    stats.value = calculateStats(rawTrades);
    virtualOrdersStore.syncSellPlansFromTrades(activePair.value, rawTrades, effectiveCurrentPrice.value);

    try {
      marketCandles.value = await provider.getMarketCandles(activePair.value, activeTimeFilter.value, '15');
    } catch (candleError) {
      console.warn('Failed to load market candles for backtest:', candleError);
      marketCandles.value = [];
    }
  } catch (err) {
    console.error('Failed to load history:', err);
    error.value = getStatusMessage(err, 'Failed to load history data');
  } finally {
    loadingHistory.value = false;
  }
};

const fetchAIHealth = async () => {
  if (!auth.isAuthenticated) return;
  loadingAIHealth.value = true;
  try {
    aiHealth.value = await useApiFetch<AIHealthResponse>('/api/bot/health', {
      headers: { Authorization: `Bearer ${auth.token}` }
    });
  } catch (err) {
    console.error('Failed to check AI health:', err);
    aiHealth.value = {
      success: false,
      ready: false,
      provider: 'unknown',
      model: 'not configured',
      reason: getStatusMessage(err, 'AI health check failed')
    };
  } finally {
    loadingAIHealth.value = false;
  }
};

const askAI = async () => {
  if (trades.value.length === 0) return;
  loadingAI.value = true;
  try {
    const authStore = useAuthStore();
    const symbol = activePair.value.replace('/', '');
    const body = {
      symbol,
      trades: trades.value,
      stats: stats.value.reduce<Record<string, StatData>>((acc, curr) => { acc[curr.type.toLowerCase()] = curr; return acc; }, {}),
      winrate: winrate.value,
      profitFactor: profitFactor.value,
      totalProfit: totalProfit.value
    };

    const res = await useApiFetch<AIHistoryResponse>('/api/bot/analyze-history', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authStore.token}` },
      body
    });

    if (res.success && res.analysis) {
      aiAnalysis.value = res.analysis;
    } else {
      error.value = 'AI could not analyze the history';
    }
  } catch (err) {
    console.error('Failed to ask AI:', err);
    error.value = 'Failed to connect to AI Advisor';
  } finally {
    loadingAI.value = false;
  }
};

const buildCopilotContext = () => ({
  pair: activePair.value,
  timeFilter: activeTimeFilter.value,
  livePrice: effectiveCurrentPrice.value,
  publicWs: publicStatus.value,
  basket: {
    pnl: basket.value.totalPnl,
    roiPct: basket.value.totalRoi,
    breakEvenPrice: basket.value.cashBreakEvenPrice,
    distanceToBreakEvenPct: basket.value.distanceToBreakEvenPct,
    avgOpenPrice: basket.value.avgOpenPrice,
    openCost: basket.value.remainingCostBasis,
    openQty: basket.value.openQty,
    oldestOpenAgeDays: basket.value.oldestOpenAgeDays,
    returnedCapitalPct: basket.value.returnedCapitalPct,
  },
  actionCenter: {
    decision: actionCenter.value.decision,
    reason: actionCenter.value.reason,
    nextBuyAmount: recommendedBuyAmount.value,
    nextBuyPrice: recommendedBuyPrice.value,
    gridStepPct: recommendedGridStepPct.value,
    sellPlan: actionCenter.value.sellPlanLabel,
    sellPlanDetail: actionCenter.value.sellPlanDetail,
    evidence: actionCenter.value.evidence,
  },
  risk: {
    state: riskGovernor.value.state,
    reason: riskGovernor.value.reason,
    openLoadPct: openExposurePct.value,
    monthlyPacePct: monthlyRealizedPacePct.value,
    riskRoomAmount: riskRoomAmount.value,
  },
  sellDelay: {
    mode: sellDelayPlan.value.mode,
    stopPrice: sellDelayPlan.value.stopPrice,
    readyCost: sellDelayPlan.value.readyOpenCost,
    readyQty: sellDelayPlan.value.readyQty,
    readyBucketCount: sellDelayPlan.value.readyBucketCount,
  },
  backtest: {
    profitPct: backtestProfitPct.value,
    trailPct: backtestTrailPct.value,
    splitFixedSellPct: splitFixedSellPct.value,
    splitPnl: splitBacktest.value.totalPnl,
    fixedPnl: trailingBacktest.value.fixedTotalPnl,
    trailingPnl: trailingBacktest.value.trailingTotalPnl,
    bestSplit: bestSplitBacktest.value
      ? {
          fixedSellPct: bestSplitBacktest.value.fixedSellPct,
          totalPnl: bestSplitBacktest.value.totalPnl,
          openQty: bestSplitBacktest.value.openQty,
        }
      : null,
  },
  decisionReview: {
    horizonDays: decisionReviewHorizonDays.value,
    reviewed: reviewSummary.value.reviewed,
    qualityPct: reviewSummary.value.goodRate,
    mainLeak: reviewSummary.value.mainLeak,
    mainLeakDetail: reviewSummary.value.mainLeakDetail,
  },
  recentDecisions: recentDecisionJournal.value.slice(0, 3).map(entry => ({
    kind: entry.kind,
    decision: entry.decision,
    note: entry.note,
    price: entry.currentPrice,
    createdAt: entry.createdAt,
  })),
  recentTrades: trades.value.slice(0, 12).map(trade => ({
    type: trade.type,
    price: trade.price,
    qty: trade.qty,
    amount: trade.amount,
    timestamp: trade.timestamp,
  })),
});

const askCopilot = async () => {
  const prompt = copilotPrompt.value.trim();
  if (!prompt || loadingCopilot.value) return;

  const userMessage: CopilotMessage = {
    id: `user-${Date.now()}`,
    role: 'user',
    text: prompt,
    actions: [],
  };
  copilotMessages.value = [userMessage, ...copilotMessages.value].slice(0, 8);
  copilotPrompt.value = '';
  loadingCopilot.value = true;

  try {
    const res = await useApiFetch<CopilotApiResponse>('/api/bot/copilot', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: {
        question: prompt,
        context: buildCopilotContext(),
      }
    });

    const answer = res.response;
    if (!res.success || !answer) {
      throw new Error('AI copilot returned an empty response');
    }

    const assistantMessage: CopilotMessage = {
      id: `assistant-${Date.now()}`,
      role: 'assistant',
      text: answer.answer,
      actions: answer.actions,
      risk: answer.risk,
    };
    copilotMessages.value = [assistantMessage, ...copilotMessages.value].slice(0, 8);
  } catch (err) {
    console.error('Failed to ask copilot:', err);
    const errorMessage: CopilotMessage = {
      id: `assistant-error-${Date.now()}`,
      role: 'assistant',
      text: getStatusMessage(err, 'AI copilot failed. Check provider settings and try again.'),
      actions: ['Check AI Health', 'Verify OPENAI_API_KEY or Ollama server'],
      risk: 'Unknown',
    };
    copilotMessages.value = [errorMessage, ...copilotMessages.value].slice(0, 8);
  } finally {
    loadingCopilot.value = false;
  }
};

const useCopilotQuickPrompt = (prompt: string) => {
  copilotPrompt.value = prompt;
  askCopilot();
};

watch([() => market.activePair, activeTimeFilter], fetchHistory);

watch([effectiveCurrentPrice, activePair], ([price, pair]) => {
  if (!pair || price <= 0) return;
  const currentHigh = sellDelayHighs.value[pair] ?? 0;
  if (price <= currentHigh) return;

  sellDelayHighs.value = {
    ...sellDelayHighs.value,
    [pair]: price
  };
}, { immediate: true });

onMounted(() => {
  market.fetchAvailablePairs();
  fetchAIHealth();
  if (auth.isAuthenticated) fetchHistory();
});
</script>

<style scoped>
.custom-scrollbar::-webkit-scrollbar {
  width: 4px;
}

.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 4px;
}

.ai-health-pill {
  display: inline-flex;
  align-items: center;
  max-width: 150px;
  gap: 5px;
  padding: 4px 7px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  color: var(--color-text-muted);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.ai-health-pill span {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--color-text-muted);
  flex-shrink: 0;
}

.ai-health-pill.ready {
  color: var(--color-brand-green);
  border-color: color-mix(in srgb, var(--color-brand-green) 35%, transparent);
}

.ai-health-pill.ready span {
  background: var(--color-brand-green);
}

.ai-health-pill.checking {
  color: var(--color-brand-blue);
  border-color: color-mix(in srgb, var(--color-brand-blue) 35%, transparent);
}

.ai-health-pill.checking span {
  background: var(--color-brand-blue);
}

.ai-health-pill.error {
  color: var(--color-brand-red);
  border-color: color-mix(in srgb, var(--color-brand-red) 35%, transparent);
}

.ai-health-pill.error span {
  background: var(--color-brand-red);
}

.copilot-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.copilot-quick-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
}

.copilot-quick-row button {
  overflow: hidden;
  height: 24px;
  padding: 0 6px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 7px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.copilot-quick-row button:hover {
  color: var(--color-text-primary);
  border-color: var(--color-brand-blue);
}

.copilot-messages {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 260px;
  overflow-y: auto;
  padding-right: 2px;
}

.copilot-message {
  min-width: 0;
  padding: 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
}

.copilot-message.assistant {
  border-color: color-mix(in srgb, var(--color-brand-blue) 28%, var(--color-border-subtle));
}

.copilot-message strong {
  display: block;
  margin-bottom: 4px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-transform: uppercase;
}

.copilot-message p {
  color: var(--color-text-primary);
  font-size: 10px;
  line-height: 1.35;
}

.copilot-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.copilot-actions span {
  max-width: 100%;
  overflow: hidden;
  padding: 3px 5px;
  background: var(--color-bg-surface);
  border-radius: 999px;
  color: var(--color-text-muted);
  font-size: 8px;
  font-weight: 800;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copilot-empty {
  padding: 12px 8px;
  background: var(--color-bg-base);
  border: 1px dashed var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-muted);
  font-size: 10px;
  line-height: 1.35;
  text-align: center;
}

.copilot-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: stretch;
}

.copilot-input-row textarea {
  min-width: 0;
  max-height: 74px;
  padding: 7px 8px;
  resize: vertical;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.3;
  outline: none;
}

.copilot-input-row textarea::placeholder {
  color: var(--color-text-muted);
}

.metric-tile {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 8px 10px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  cursor: help;
}

.metric-label {
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0;
  line-height: 1.2;
  text-transform: uppercase;
}

.metric-tile strong {
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metric-tile small {
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bucket-cell {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 4px 6px;
  background: var(--color-bg-base);
  border-radius: 6px;
  cursor: help;
}

.bucket-cell span {
  color: var(--color-text-muted);
  font-weight: 700;
  line-height: 1.2;
  text-transform: uppercase;
}

.bucket-cell strong {
  overflow: hidden;
  color: var(--color-text-primary);
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mini-control {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 3px 5px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
}

.mini-control span {
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 700;
  line-height: 1;
  text-transform: uppercase;
}

.mini-control input {
  width: 34px;
  background: transparent;
  color: var(--color-text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  outline: none;
}

.strategy-row,
.ledger-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  padding: 7px 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  cursor: help;
}

.strategy-row strong,
.ledger-row strong {
  display: block;
  overflow: hidden;
  color: var(--color-text-primary);
  font-size: 11px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.strategy-row small,
.ledger-row small {
  display: block;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ledger-row span {
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 700;
}

.action-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: 1px solid;
  border-radius: 999px;
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-transform: uppercase;
}

.action-primary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  padding: 10px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  cursor: help;
}

.action-primary strong {
  display: block;
  overflow: hidden;
  font-size: 14px;
  font-weight: 800;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-primary small {
  flex-shrink: 0;
  max-width: 46%;
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.25;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-evidence {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin-top: 8px;
  cursor: help;
}

.action-evidence span {
  overflow: hidden;
  padding: 5px 6px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 6px;
  font-size: 8px;
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.journal-input-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto auto;
  gap: 4px;
  align-items: center;
}

.journal-input-row :deep(button) {
  white-space: nowrap;
}

.journal-note-input {
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-primary);
  font-size: 10px;
  font-weight: 700;
  outline: none;
}

.journal-note-input::placeholder {
  color: var(--color-text-muted);
}

.journal-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 360px;
  margin-top: 8px;
  overflow-y: auto;
  padding-right: 2px;
}

.journal-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: start;
  min-width: 0;
  padding: 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  cursor: help;
}

.journal-entry-main {
  min-width: 0;
}

.journal-entry-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.journal-entry-head strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.journal-entry small,
.journal-entry p {
  display: block;
  overflow: hidden;
  margin-top: 3px;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.journal-entry p {
  color: var(--color-text-primary);
}

.journal-kind {
  flex-shrink: 0;
  padding: 2px 5px;
  border: 1px solid;
  border-radius: 999px;
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  text-transform: uppercase;
}

.journal-entry-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin-top: 6px;
}

.journal-entry-metrics span {
  overflow: hidden;
  padding: 4px;
  background: var(--color-bg-surface);
  border-radius: 5px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.journal-empty {
  margin-top: 8px;
  padding: 14px 8px;
  background: var(--color-bg-base);
  border: 1px dashed var(--color-border-subtle);
  border-radius: 8px;
  color: var(--color-text-muted);
  font-size: 10px;
  font-style: italic;
  text-align: center;
}

.review-horizon-control {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
}

.review-horizon-control button {
  min-width: 28px;
  height: 20px;
  padding: 0 5px;
  border-radius: 6px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1;
  transition: all 0.15s ease;
}

.review-horizon-control button.active {
  background: var(--color-brand-blue);
  color: #fff;
}

.review-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 320px;
  margin-top: 8px;
  overflow-y: auto;
  padding-right: 2px;
}

.review-entry {
  min-width: 0;
  padding: 8px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  border-radius: 8px;
  cursor: help;
}

.review-entry-head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
  min-width: 0;
}

.review-entry-head strong {
  overflow: hidden;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-entry-head small,
.review-entry p {
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: 9px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-entry p {
  margin-top: 5px;
}

.review-entry-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  margin-top: 6px;
}

.review-entry-metrics span {
  overflow: hidden;
  padding: 4px;
  background: var(--color-bg-surface);
  border-radius: 5px;
  color: var(--color-text-dim);
  font-size: 8px;
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
