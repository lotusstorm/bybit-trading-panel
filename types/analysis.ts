export interface AIHealthResponse {
  success?: boolean;
  provider?: string;
  model?: string;
  host?: string;
  ready?: boolean;
  reason?: string;
}

export interface CopilotAnswer {
  answer: string;
  actions: string[];
  risk: string;
}

export interface CopilotApiResponse {
  success?: boolean;
  response?: CopilotAnswer;
  provider?: string;
  model?: string;
}

export interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions: string[];
  risk?: string;
}

export type DecisionJournalKind = 'buy' | 'sell' | 'hold';
export type DecisionReviewVerdict = 'Good' | 'Early' | 'Late' | 'Risky' | 'Mixed' | 'Pending';
export type BasketSection = 'overview' | 'strategy' | 'ledger' | 'journal';
export type BasketSectionTone = 'green' | 'red' | 'blue' | 'amber' | 'muted';

export interface BasketSectionItem {
  id: BasketSection;
  label: string;
  value: string;
  detail: string;
  title: string;
  tone: BasketSectionTone;
}

export interface DecisionJournalEntry {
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

export interface DecisionReview {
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
