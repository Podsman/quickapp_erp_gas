# Marketing Transaction Integration Design

## Goal

Make Marketing data operational and auditable across Retail POS, inventory, returns, loyalty, and campaign reporting without presenting configuration-only features as live. Deliver the work as dependent vertical slices. This specification designs the first slice: server-authoritative Flash Sale pricing at Retail POS.

## Current state

- Campaigns and vouchers are tenant-backed and validated by the Retail POS quote and checkout paths. The current checkout does not permit a voucher together with manual line or bill discounts.
- Flash Sale, gift/BOGO, and ROI records are tenant-backed configuration. Their UI no longer seeds demo records or reports local-only writes as tenant saves.
- Flash Sale records currently contain a SKU, display name, original/flash prices, localized time-slot text, a sold count, a limit, and a status. They do not have a structured schedule, branch scope, stable campaign identity, or a POS transaction snapshot.
- Retail POS sales persist authoritative sale headers and item-level price, discount, tax, and gross-amount snapshots. POS returns use those snapshots and are idempotent.
- Loyalty tier policies exist, but there is no points balance ledger, redemption conversion policy, qualification period, or point reversal posting.
- Gift configuration stores descriptive conditions and gift names rather than structured product/threshold rules. No POS gift fulfillment or gift stock posting exists.
- ROI rows are manually entered; historical sale snapshots do not yet identify all Marketing effects and costs consistently.

## Approaches considered

1. **Incremental vertical slices over authoritative POS and return ledgers (recommended).** Implement Flash Sale pricing first, then gift fulfillment, Loyalty ledger, and transaction-attributed reporting. Each slice reuses completed sale/return records and publishes immutable snapshots for later slices.
2. **Replace all Marketing models with one new rules engine before enabling any feature.** This could unify the model early, but requires broad migration and compatibility work, delays useful capability, and increases risk to existing campaigns/vouchers.
3. **Enable the existing UI modules in parallel with client-side calculation.** This is fast to prototype but cannot guarantee server-authoritative prices, stock, points, or financial attribution; it is not acceptable for production records.

The recommended architectural direction is approach 1. The default precedence policy is exclusive: an order containing an active Flash Sale line cannot combine that Flash Sale with a campaign/voucher, manual discount, or Loyalty discount. Revisit stacking only as a separate policy change with explicit discount allocation and total-cap rules.

## Delivery decomposition

### Slice 1 — Flash Sale pricing at Retail POS (this specification)

- Structured tenant-scoped Flash Sale schedules and branch scopes.
- Server-authoritative unit-price selection during quote and checkout.
- Immutable line-level campaign and discount snapshots on completed sales.
- Existing POS returns use the original line amount and require no price re-evaluation.

### Slice 2 — Gifts and BOGO fulfillment

- Replace free-text eligibility with structured minimum-spend and SKU/quantity conditions.
- Resolve gift items by tenant product SKU and branch stock.
- Reserve/validate eligibility at quote, then post gift issue and sale-linked fulfillment only on completed checkout; protect retries and partial writes with idempotency/reconciliation.
- Define return behavior for qualifying items and gifts before enabling automatic fulfillment.

### Slice 3 — Loyalty earn, redeem, and reversal ledger

- Add an append-only tenant points ledger keyed to completed sale and return IDs.
- Require explicit tenant policy for accrual basis, point unit/value, currency treatment, redemption limits, and tier qualification window.
- Post accrual only on completed checkout; post compensating entries only on completed returns; never edit balances in place.
- Enforce redemption and discount precedence on the server under the checkout lock.

### Slice 4 — Marketing transaction attribution and ROI

- Aggregate completed sale, return, promotion-discount, gift-issue, and points-ledger events.
- Report gross attributed sales, net refunded sales, direct promotion cost, and contribution using a documented cost basis and currency.
- Do not label sales as incremental or calculate causal lift without a baseline/control group.

## Slice 1 architecture and data flow

### Tenant and authorization boundary

- Resolve tenant data using `getPurchaseSpreadsheet_()` after validating the actor with the existing authentication helpers. Never accept a workbook or tenant identifier from the browser.
- Marketing configuration writes require an authorized management role. POS quotes/checkouts also enforce existing POS role and branch scope.
- Each Flash Sale rule is either global (`ALL`) or limited to normalized branch codes the managing actor is authorized to configure.
- Use the tenant functional currency for configured monetary prices. Do not infer exchange rates or convert campaign prices.

### Flash Sale configuration

- Preserve existing sheet columns and data. Add a repeatable, non-destructive schema migration for stable `CampaignId`, date start/end, local start/end time, weekdays, branch scope, and any required lifecycle metadata.
- Store structured dates/times, not localized free-text slots. Resolve local schedule boundaries using the configured company timezone; both date bounds are inclusive. Overnight intervals must be represented explicitly and tested.
- Resolve the regular/list price and product name from trusted tenant product data. The browser cannot supply authoritative original price, tax, SKU identity, or sold count.
- Require a positive Flash Sale price below the effective regular price, valid date/time window, non-empty branch scope, and positive integer quantity cap. Reject overlapping active Flash Sale rules for the same SKU and branch/time window unless a later policy explicitly supports priority.
- Retain legacy records. Migrate ambiguous old time-slot/status rows as inactive until an administrator converts them to a structured schedule; do not guess a timezone or dates.

### POS quote and checkout

1. The browser submits SKU/quantity and normal POS context; it does not submit a Flash Sale discount amount or claim which schedule is active.
2. The server derives current trusted product price, tax, branch, and company timezone. For each eligible SKU it selects the single active rule and substitutes its price in the sale calculation.
3. The quote returns the selected campaign identity, original price, applied unit price, line discount, currency, and schedule context. Quote does not consume quota.
4. If a Flash Sale is active in the cart, reject voucher/campaign, manual line/bill discount, or Loyalty discount inputs with a structured non-stackable error. A non-Flash-Sale item in the same cart does not create an exception in this first slice.
5. At checkout, repeat all checks under the existing transaction lock. Compute consumed quantity from completed POS sale-line snapshots rather than trusting a browser or editable sheet counter. Verify the campaign cap can cover every selected unit.
6. On successful sale posting, persist the normal sale-line financial/tax snapshot plus appended `MarketingCampaignId`, `MarketingType`, `ListUnitPrice`, and `PromotionDiscount` fields. Existing sale-line columns remain in their current order. Persist sufficient metadata for quote/replay, returns, and later ROI without recalculating old sales.
7. An idempotent retry returns the original sale and does not consume quota twice. Failed or reconciliation-required postings must not be reported as completed or counted as a normal redemption.
8. Completed returns use the original `GrossAmount`, discount, currency, and campaign references from the sale snapshot. Returns do not reopen Flash Sale quota in this slice; quota measures completed gross units sold, not net retained units.

### Pricing, tax, and display

- Treat catalog prices according to the existing Retail POS tax-inclusive price contract. Calculate VAT using the existing server tax rule on the discounted gross line; do not apply current tax to a historical return.
- A Flash Sale effect is represented as a line-level reduction from list price, not a separately stacked bill discount. The backend remains authoritative for all amounts.
- POS displays the list price, Flash Sale price, discount, campaign label, and functional currency from the quote. Failed or stale quotes cannot leave a price marked as active.
- Preserve existing campaign/voucher and manual-discount behavior when no Flash Sale rule is active.

### Errors and partial writes

Return structured errors for unauthenticated/forbidden access, branch mismatch, invalid/missing SKU, schedule/timezone problems, overlapping rules, inactive rule, currency mismatch, quota exhaustion, non-stackable discount request, tax/product lookup failure, idempotency conflict, and reconciliation-required posting.

Keep the existing sale posting and reconciliation contract. Do not update a separate mutable quota counter before sale completion. If a partial write prevents a definitive completed sale, mark it for reconciliation and exclude it from completed consumption until explicitly resolved.

## Future cross-module contracts

- Gift issues must reference the completed sale, gift SKU, branch, quantity, campaign, and stock movement ID; only one idempotent completed fulfillment increases gift cost/stock movement.
- Loyalty must store immutable earn/redeem/reversal entries tied to sale/return IDs and calculate balances from the ledger. Tier labels or point-rate fields alone are not a points policy.
- ROI must derive figures from completed immutable transactions and returns. Its first report is transaction-attributed performance, not causal incremental lift. Net margin reporting requires reliable product cost and gift cost snapshots.
- All four slices use tenant functional currency and company-local date/time semantics; no cross-tenant references or implicit FX conversion.

## Migration and rollout

1. Migrate Flash Sale schedule metadata by appending columns only. Leave uncertain legacy records inactive and retain their original values for review.
2. Append sale-line Marketing snapshot columns without reordering existing fields; update both POS and global schema registries.
3. Add server helpers that resolve the applicable rule consistently for quote and checkout and count quota from completed sale snapshots.
4. Connect the Flash Sale configuration UI to structured fields and remove editable server-owned counters. Mark unmigrated rows for review.
5. Extend POS quote rendering, checkout request validation, transaction snapshots, and receipt/transaction reads.
6. Add focused localization and tests; deploy only after schema compatibility, return regression, and Apps Script build checks pass.
7. Keep gifts/BOGO, Loyalty points, and ROI in their current explicit configuration-only/manual states until their own slices pass their acceptance criteria.

## Validation plan

- Migration tests prove existing Flash Sale rows and schema columns are preserved, migration is repeatable, and ambiguous legacy records are inactive.
- Authorization/tenant tests prove that unauthenticated or unauthorized users cannot read/write rules and that rules never cross tenant workbooks.
- Schedule tests cover company timezone, inclusive date boundaries, weekdays, overnight windows, daylight-saving transitions where supported, branch scope, and overlapping rules.
- Quote/checkout tests cover authoritative catalog price and tax, single-rule selection, discounts on non-sale orders, rejected stacking, and line allocations.
- Quota tests cover multiple units, concurrent checkout under the script lock, failed sale writes, reconciliation, and idempotent replay.
- Return tests prove refund amounts remain based on the original sale snapshot after campaign edits and that returns do not reopen gross-sales quota.
- UI tests cover migrated/inactive records, empty state, server-confirmed saves, stale quote clearing, and localized EN/FR/VI price labels/errors.
- Run focused Retail POS and promotions tests, return regressions, localization subset, Apps Script build, and `git diff --check`.

## Acceptance criteria

- The POS never trusts browser-supplied Flash Sale prices, discounts, schedules, branches, tax, or quota counts.
- Quote and checkout return the same price decision when inputs and server state are unchanged; checkout revalidates all conditions.
- A sale cannot combine Flash Sale with a voucher, manual discount, or Loyalty discount under the first-slice policy.
- A completed sale line retains enough immutable financial and campaign data to reproduce its price and support the existing return workflow.
- Retries do not duplicate sale or quota consumption; failed/reconciliation-required postings are not presented as completed sales.
- Empty or unconverted tenant configuration does not silently activate sample or ambiguous legacy promotions.
- UI claims are localized and truthful: Flash Sale is active only when server quote confirms it; other Marketing capabilities stay explicitly inactive until implemented.
