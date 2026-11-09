# Dashboard Store-Scoped Live KPIs Design

## Goal

Remove fabricated values and demo claims from dashboard quick-function cards,
retain their current card layout, connect each action to its completed
workspace, and show verified KPIs calculated from the selected store's real
business data.

## Scope

- Replace hardcoded counts, amounts, percentages, trends, charts, and readiness
  claims in dashboard KPI and quick-operation cards.
- Keep the dashboard cards and their visual hierarchy.
- Keep existing task, assignment, and calendar flows that already use
  user-entered records. Remove any sample defaults found in those flows rather
  than moving personal work data into the business KPI API.
- Keep pure navigation cards such as Lounge and Festive, and connect them
  directly to their existing workspaces.
- Do not change unrelated sidebar modules or the legacy preview HTML files.

## Architecture

Add one authenticated Apps Script entry point, `getDashboardKpis(token,
storeCode)`, backed by small domain-specific aggregators. A single call keeps
dashboard cards in the same data snapshot and avoids a separate server round
trip per card. Each source sheet is read at most once per API invocation where
the domains share it. The endpoint returns per-card results so one unavailable
source does not suppress valid KPIs from other sources.

The endpoint must:

- Require a valid actor using the existing session authorization helper.
- Resolve and authorize the requested store on the server. A client-side
  `currentStore` value is only a selection, never proof of access.
- Permit cross-store comparison only over stores the actor is authorized to
  access. A single-store actor receives only that store's data.
- Return top-level errors for invalid sessions or unauthorized stores. Return
  per-metric `error` or `unavailable` statuses for source-specific failures.
- Include the selected store and calculation timestamp in successful results.
- Use canonical store codes and schema headers; do not infer authorization or
  store identity from display names.
- Avoid persistent caching initially so opening the dashboard reflects current
  data. Read each required range once per invocation and avoid unnecessary
  columns.

Keep the existing `getDashboardStats` entry point compatible for its current
callers. Correct the existing report/accounting calculations that feed the
dashboard drill-downs when they use fabricated growth, estimated cost, or
unscoped records. Do not treat those functions as authoritative until their
store/date filters and source calculations are verified.

## KPI and data-source contract

All business-day calculations use the configured Vietnam timezone. The API
returns a metric state of `ready`, `empty`, `unavailable`, or `error`, plus
its period and source freshness. The client displays `loading` while the
request is pending. A numeric zero is valid only when the source was read
successfully and the real aggregate is zero. Missing or invalid source fields
must never be converted into a plausible estimate.

| Dashboard card | KPI and period | Authoritative source |
|---|---|---|
| POS quick card | Actual invoice count for the selected store today; no claim that printer/payment hardware is ready | `InvoiceLog` |
| Revenue trend | POS and B2B revenue by store for today, the previous business day, and the trailing seven calendar days | `InvoiceLog`, `SalesOrders` |
| Gross margin | Revenue less actual matched item cost, with cost coverage; no estimated cost fallback | Invoice line items and `Query result` master cost |
| Best sellers | Top products by actual sold quantity for the selected store today | Invoice line items and eligible completed B2B order lines |
| Slow inventory | Count and value of stock meeting the existing 60-day no-movement rule; value only when real cost exists | Authorized store inventory and movement history |
| Branch comparison | Today's revenue by store, limited to stores authorized for the actor | `InvoiceLog`, `SalesOrders`, authorized store configuration |
| Cash book | Actual closing balance and today's receipts/payments for the selected store | `CashBook` and accounting voucher records |
| Daily P&L | Today's revenue and net profit only where actual COGS and posted expense records support the calculation | Store-scoped sales, actual cost data, posted accounting records |
| FEFO | Actual lots expiring in 30 and 60 days for the selected store | `getFefoBatchesData` source |
| Min/Max | Count of items below configured minimum using actual on-hand and valid planning thresholds | Store inventory, valid Min/Max planning inputs |
| Inventory | Actual item/stock count for the selected store | Existing authorized inventory log APIs |
| Food safety | Today's Step 1/2/3 record status for the selected store | `getDailyFoodSafetyData` / `FoodSafetyLog` |
| Detention | Actual current-store KPI only if its source provides validated store-specific on-hand and sales values | Existing Detention data source, after store-scope verification |

If a source has no store identity, lacks required fields, or does not contain
actual cost/expense data, that metric is `unavailable` with an explicit reason;
it must not silently display a global number, hardcoded claim, or computed
substitute.

## UI and navigation

- Preserve the current card layouts, labels, and intended destinations.
- Render KPI values only from the latest successful API response for the
  selected store. Re-fetch on dashboard open and when the selected store
  changes.
- Keep genuine zero distinct from no records, missing source, and failed load.
- Display a short loading state while the API is pending, a neutral empty state
  when a valid query finds no records, and a visible unavailable/error state
  when a source cannot support the metric.
- Keep each quick action wired to the existing completed workspace: POS,
  expiry/FEFO, Min/Max, purchase orders, stock take, ATTP, Lounge, Festive,
  report dialogs, Cash Book, Daily Financials, and Detention. If a target is
  unavailable at runtime, show an explicit error instead of silently doing
  nothing.
- Remove all static KPI examples, chart heights, fabricated badge states, and
  unsupported operational readiness messages from the dashboard renderers.

## Data integrity and error handling

- Do not use the report backend's fixed growth values or 65% COGS fallbacks as
  KPI data.
- Do not use the Daily P&L backend's estimated COGS, arbitrary expense splits,
  or UTC date boundary for a store-local daily result.
- Do not expose branch comparisons beyond the actor's authorized store set.
- Missing sheets, missing headers, malformed rows, stale client responses, and
  RPC failures must remain distinguishable from a successful zero.
- A late response for a previously selected store must not overwrite the
  currently selected store's KPIs.

## Verification

- Add backend tests with multiple stores and dated source rows. Verify exact
  store scoping, authorized multi-store comparison, rejected unauthorized
  store requests, seven-day and previous-day calculations, real item costs,
  valid empty results, missing cost/schema states, and source-specific errors.
- Assert no KPI path falls back to fixed percentages, sample values, or
  estimated costs.
- Add client tests for loading/ready/empty/unavailable/error rendering, store
  changes and stale response handling, plus every dashboard action's target.
- Run focused dashboard, report, accounting, inventory/FEFO, Detention,
  food-safety, and navigation tests.
- Preserve unrelated user changes in the working tree; edit only files needed
  for this feature.
