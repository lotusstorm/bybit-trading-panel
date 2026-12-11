# AGENTS.md — Bybit Trading Panel

Operational handbook for AI coding agents working in this repository. Keep changes small, safe for real-money trading, verified by tests/lint/typecheck/build, and aligned with the right skills.

---

## 1. Project Snapshot & Stack

- **What it is:** Compact (`400px`) Bybit Spot trading terminal with visual price ladder (`Стакан`), server-side 24/7 Auto & Trailing triggers, and PnL analytics (`Статистика`). Runs both as a local web app (`http://localhost:3000/#/`) and as a **Chrome Side Panel MV3 Extension** (`.output/public` + `.output/bybit-trading-panel-extension.zip`).
- **Stack:** Bun `>= 1.4`, Nuxt `4.7` (`ssr: false`, hash router), Vue `3.5`, Pinia `4`, Tailwind CSS `v4`, TypeScript.
- **Lean & decoupled by design (DIP):** Only 6 runtime dependencies. All exchange integrations sit behind Ports & Adapters: `IServerExchange` (`server/exchanges/types.ts` + registry `server/exchanges/index.ts`), `ITradingProvider` (`services/api/`), and `IExchangeRealtimeStream` (`services/realtime/`). Native `fetch`, `WebSocket`, and `node:crypto` power the Bybit adapter (`server/exchanges/bybit/`, `services/realtime/BybitRealtimeStream.ts`), HS256 JWT (`server/utils/jwt.ts`), and the 24/7 trigger watcher (`server/plugins/auto-trigger-watcher.ts`). Do **not** couple app logic, routes, stores, or UI to a specific exchange or add heavy external SDKs.
- **Browser Support Policy:** Target modern Chromium (Chrome 121+ / Chrome Side Panel) and Baseline Newly Available features. Adopt lightweight CSS fallbacks (`@supports not (...)`) where recommended by Modern Web Guidance; avoid JS polyfill bloat.

---

## 2. Architecture Map

| Area | Path | Responsibility |
| --- | --- | --- |
| **Main orchestrator** | `pages/index.vue` | Terminal state, view switching (`Стакан`/`Статистика`), balances, orders, trade & batch action handlers |
| **Layout & Auth gate** | `layouts/default.vue` | `400px` locked shell, accessible modal login `<form>` (`role="dialog"`, `inert` backdrop) |
| **Ladder & Trading UI** | `components/Cup/` | `PriceLadderCanvas.vue` (canvas/PAVA/zoom/pan/drag/grouped stops), `LadderBatchBar.vue` (multi-block Limit/Auto/Trailing/Cancel/Market bar), `BuyBlockCard.vue` (block card & drawer), `TrailPctInlineEditor.vue` (inline `trailPct` editor for block legs, single lines & stop groups), `QuickBuyBar.vue` (Limit/Grid/24-7 Trailing Buy + `NEW BE`), `TradingStatsPanel.vue` (PnL, SVG equity, portfolio, CSV) |
| **Pair controls** | `components/PairSelector/`, `components/TabsPinned/` | Searchable pair picker (with legacy ticker aliases) & pinned pair tabs |
| **Client adapters (DIP)** | `services/` | `services/api/` (`HttpTradingProvider` -> `/api/exchange/*`, `useTradingProvider()`), `services/realtime/` (`useExchangeStream()` registry + `BybitRealtimeStream.ts`) |
| **Client composables** | `composables/` | `useServerTriggers.ts` (5s trigger polling & CRUD), `usePairSwipe.ts` (horizontal trackpad/touch pair switch), `useTradeAlerts.ts` (Web Audio + `chrome.notifications`), `useApiFetch.ts` |
| **Stores (Pinia)** | `stores/` | `auth.ts`, `market.ts` (pairs, rules, live ticker, legacy alias migration), `orders.ts`, `priceLadder.ts` (merges, sell attributions) |
| **Pure domain logic** | `utils/`, `types/exchange.ts` | Exchange-agnostic ports (`ITradingProvider`, `IExchangeRealtimeStream`, `OrderStreamUpdate`) & DOM-free trading math (`tradeMatchingEngine.ts`, `priceLadderModel.ts`, `tradingStatsModel.ts`, `autoTriggerMath.ts`, `numberFormat.ts`, `tradeHistoryCache.ts`, `walletBalance.ts`, `constants.ts`, `httpErrors.ts`). **All new trading math belongs here with unit tests.** |
| **Server exchanges (DIP)** | `server/exchanges/` | `types.ts` (`IServerExchange`, `IExchangeTickerStream`), `index.ts` (adapter registry + `useServerExchange()`), `bybit/` (isolated Bybit V5 REST/WS/executions adapter) |
| **Server API & 24/7 bot** | `server/` | `server/api/auth/*`, `server/api/exchange/*`, `server/api/triggers/*`, `server/plugins/auto-trigger-watcher.ts` (exchange-agnostic 24/7 stream + REST fallback + ATR refresh), `server/middleware/cors.ts`, `server/utils/*` (`instrumentRules.ts`, `tradeHistoryStore.ts`, `autoTriggerStore.ts`, `volatilityCache.ts`) |
| **Chrome Extension** | `public/`, `scripts/` | `manifest.json` (MV3), `background.js` (stateless SW), `icons/icon-{16,48,128}.png`, `validate-extension-build.mjs`, `package-extension.mjs` |
| **Tests** | `tests/*.test.mjs` | Fast Bun unit tests (82 tests / 8 files): matching, ladder geometry/dust/PAVA, stats, JWT/HTTP errors, Bybit REST client, executions cache, auto-trigger & ATR/Anti-Knife math + `trailPct` property checks, DIP exchange abstraction |

---

## 3. Hard Safety & Engineering Invariants

1. **Real-Money Protection (Browser Testing):**
   - Never click real Buy / Sell / Cancel / Apply / Batch submit buttons in a live authenticated browser session unless the user explicitly asks to execute a real trade or is verified on Testnet. Always run read-only UI checks.
2. **Zero Secret Leaks:**
   - Never print, log, or commit `.env`, `BYBIT_API_KEY`, `BYBIT_API_SECRET`, `JWT_SECRET`, `MASTER_PASSWORD`, bearer tokens, or unblurred personal balances in code, docs, or screenshots.
3. **Order Precision & Exchange Minimums:**
   - Always normalize prices and quantities against `instrumentRules` (`tickSize`, `qtyStep`, `minOrderQty`, `minOrderAmt`) before hitting Bybit or creating 24/7 triggers.
   - On price-only drag amends (`edit-order`), omit `qty` so partially filled orders keep their Bybit total quantity intact.
   - Check both market notional and target/trailing-stop notional against `minOrderAmt` (`$5`) so dust orders are blocked cleanly upfront.
4. **Idempotent 24/7 Trigger Execution:**
   - Reuse a single `orderLinkId` across transient retries in `auto-trigger-watcher.ts` (treat Bybit `110072` duplicate `orderLinkId` as permanent, never retry).
   - Re-verify the active trigger record and `updatedAt` right before calling `submitOrder` so cancelled/edited rules can never fire.
5. **Testnet Parity & Public Endpoint Safety:**
   - Both server adapters (`useServerExchange()`, `auto-trigger-watcher.ts`) and browser realtime adapters (`useExchangeStream()` via `runtimeConfig.public.exchangeTestnet`) must switch endpoints cleanly when `EXCHANGE_TESTNET=true` or `BYBIT_TESTNET=true`.
   - Public endpoints (`/api/exchange/symbols`, `/api/exchange/tickers`, `/api/exchange/volatility`) must work through `IServerExchange` even before private API keys are configured.
6. **Atomic Disk Writes & Bounded Memory:**
   - Persist local JSON stores (`.data/auto-triggers*.json`, `.data/executions-cache/*.json`) atomically via temp file + `fs.renameSync`, isolated per `exchangeId`.
   - Every in-memory cache (`memoryByPair`, `memoryCache`, `attempts`, `seenFinishedTriggerIds`, `prewarmedAtBySymbol`) must have a hard size cap/LRU or active-set pruning.
   - Clean up all timers, `ResizeObserver`, and `window`/`document` listeners in `onBeforeUnmount`/`onUnmounted`.
7. **Zero Layout Shift & Locked Viewport:**
   - Outer viewport stays locked (`overflow: hidden`; no outer page scrollbar). All overlays (toasts, QuickBuy, Layers popover, `LadderBatchBar`) must float without shifting `.ladder-canvas`.
8. **Chrome MV3 Strictness:**
   - Keep `manifest_version: 3`, strict CSP (`script-src 'self'; object-src 'self'`), no inline `<script>` or `eval()`/`new Function()`, stateless `background.js`, exact PNG icon dimensions (`16/48/128`), and minimal `host_permissions` (only local backend origins — WebSockets do not require `host_permissions`).
9. **Dev Server `.env` Gotcha:**
   - `bun run dev` loads `.env` into `process.env` only on process start. Nuxt soft auto-restarts inherit old env vars — restart the `bun run dev` process fully after editing `.env`.

---

## 4. Skill Routing Matrix (When to Use Which Skill)

Load the matching skill's `SKILL.md` **before** writing code or answering whenever a task touches its domain:

| Skill | When to use | Why / What it enforces |
| --- | --- | --- |
| **`ponytail`** | Default mindset for **all** coding tasks (features, fixes, refactors) | Smallest clean change that fully solves the task; no speculative abstractions or bloat |
| **`ponytail-review`** | Reviewing a diff, PR, or recent commit | Checks logic, security, load behavior, missing tests, and dead code across connected callers |
| **`ponytail-audit`** | Whole-repo quality/architecture audit | Ranked, concrete findings (bugs, security, performance, structural bloat) with no vague warnings |
| **`modern-web-guidance`** | **MANDATORY FIRST** before any HTML, CSS, DOM, animation, form, dialog, scrollbar, dark-mode, or client-JS work; also for codebase modernization (`legacy-scan`) | Replaces obsolete patterns with Baseline standard web APIs (`color-scheme`, `scrollbar-color`/`scrollbar-width`, `inert`, `<dialog>`, ES2023 `toSorted()`/`toReversed()`, proper fallbacks) |
| **`chrome-extensions`** | **MANDATORY** before changing `public/manifest.json`, `public/background.js`, `public/icons/*`, `scripts/*-extension*`, `chrome.*` APIs, CSP, or Chrome Web Store docs | Enforces MV3 rules (real PNG icons, `openPanelOnActionClick`, `async/await`, stateless SW, minimal `host_permissions`, valid notification icons) |
| **`chrome-devtools`** | Live UI debugging, console/network inspection, layout/CSS measurement, performance traces | Verifies real rendered behavior, zero console/HTTP errors, and responsive/400px fit |
| **`memory-leak-debugging`** | Investigating RAM growth, detached DOM nodes, timer/listener leaks, long-running WS sessions, or heap snapshot diffs | Structured baseline → repeated cycles → settled comparison and retainer analysis |
| **`a11y-debugging`** | Auditing keyboard navigation, focus traps, ARIA roles (`dialog`, `aria-modal`, `inert`, `alert`), contrast, tap targets | Ensures accessible controls without breaking compact `400px` trading density |
| **`web-perf`** | Diagnosing slow renders, laggy ladder drags/ticks, bundle bloat, or Lighthouse/CWV issues | Targets real bottlenecks (INP, frame budgets, reactivity churn on live WS ticks) |
| **`context7-mcp`** | Checking exact APIs for Nuxt 4, Vue 3, Pinia, Tailwind CSS v4, or VueUse | Prevents outdated framework syntax or deprecated config options |
| **`playwright`** | Writing repeatable headless browser automation scripts from the terminal | Deterministic multi-step E2E checks when manual browser inspection isn't enough |

### Built-in Workflow Commands (User-Invoked)
- `/goal` — Thorough multi-pass execution + review/fix loop until every gate passes.
- `/plan` / `/grill-me` — Align on architecture and edge cases before large multi-file changes.
- `/boost` — Deep multi-angle analysis for complex trading logic or debugging.

---

## 5. Code Style & Decomposition Rules

- **Pure domain math first:** Put financial calculations, matching, coverage, layout geometry, and validation into `utils/` or `server/utils/` as pure functions with unit tests in `tests/`.
- **Modern JS/TS:** Use `async/await` (no `.then()`/`.catch()` chains), ES2023 non-mutating array helpers (`toSorted()`, `toReversed()`), explicit TypeScript types, and zero unused exports.
- **Pragmatic modularity:** Extract a Vue component or composable when a distinct UI surface or duplicated API/event workflow emerges (like `LadderBatchBar.vue`, `useServerTriggers.ts`, `usePairSwipe.ts`). Do **not** over-fragment cohesive single-purpose widgets into pass-through wrappers.
- **UI copy & formatting:** User-facing labels/toasts are in concise Russian; financial numbers always use `font-variant-numeric: tabular-nums` and helpers from `utils/numberFormat.ts`.

---

## 6. Mandatory Verification Gate

Run before considering any code change complete:

```bash
git diff --check && bun test && bun run lint && bun run typecheck && bun run package:extension
```

Additionally:
- After HTML/CSS/client-JS refactors, run `npx -y modern-web-guidance@latest legacy-scan . --json` and verify `0` actionable findings.
- After UI changes, verify live on `http://localhost:3000/#/` (read-only: zero console errors, zero HTTP `>= 400` responses, no horizontal overflow in `400px` side-panel width).
- After extension changes, verify `validate-extension-build.mjs` passes with zero warnings/errors and `.output/bybit-trading-panel-extension.zip` rebuilds cleanly.
