# Promotions Campaign and Voucher Core Design

## Goal

Make the existing Promotions & Marketing workspace usable for real, tenant-isolated price campaigns and vouchers, with authoritative validation in Retail POS. Keep the existing six-card workspace and avoid treating local demo data as saved business data. This is the first delivery slice of a larger Marketing domain, not a claim that all six submodules are complete.

## Current state

- `js_module_promotions.html` and `modal_promotions.html` already contain the six workspace entry points, campaign CRUD, and forms for vouchers, loyalty tiers, flash sales, gift combos, and ROI.
- Campaigns and submodule records fall back to hard-coded samples in browser `localStorage`; a browser can therefore display or edit data that is not persisted to the tenant workbook.
- `code.gs` has Google Sheets CRUD for `discountConfig` and the four supporting sheets. Promotion APIs do not consistently require a validated actor before reading or mutating records.
- `getPurchaseSpreadsheet_()` already resolves the active tenant workbook in tenant mode. Retail POS already quotes and posts sales on the server, checks branch authorization, records an idempotency key, and persists sale lines.
- Retail POS accepts a client-computed bill discount today. The campaign path must not trust that value as proof that a configured campaign or voucher is eligible.

## Delivery boundaries

### Included in this slice

1. Campaign and voucher management backed by the authenticated tenant's existing workbook.
2. Explicit selection of one campaign or voucher for a Retail POS checkout; no automatic discount stacking in this slice.
3. Server-authoritative eligibility and discount calculation at quote and again at sale submission.
4. Persisted redemption attribution in the completed Retail POS sale and a transaction-time campaign/currency snapshot sufficient to explain the discount later.
5. Compatibility for the existing `discountConfig` consumers while campaign storage is extended.
6. Locale-ready interface strings and ISO currency codes for all monetary campaign values. Monetary values must use the tenant's configured functional currency; no implicit FX conversion.
7. Clear empty, loading, offline, validation, and authorization states. Demo samples must not be written to production local storage as if they were tenant records.

### Deferred to later slices

- Loyalty points accrual/redemption and tier evaluation.
- Flash Sale inventory reservation and scheduling.
- Gift bundles, BOGO fulfillment, and gift-stock accounting.
- ROI attribution/reporting and marketing-channel integrations.
- General POS/order integrations beyond the existing Retail POS checkout path.
- Country-specific tax rules, automatic currency conversion, campaign approval workflows, and external marketing automation.

## Architecture and data flow

### Tenant and authorization boundary

- Resolve the workbook only through `getPurchaseSpreadsheet_()` after validating the session with `purchaseRequireActor_()` (or the repository's equivalent actor helper); never accept a tenant/workbook identifier from the browser.
- Read operations require an authenticated actor. Campaign create/update/delete/status changes require an allowed management role. Retail redemption requires the existing POS role and branch checks.
- Use the tenant workbook as the isolation boundary in tenant mode. Campaign branch scopes must also be checked against the actor's allowed stores.
- Existing legacy non-tenant mode remains supported without changing its workbook selection behavior.

### Campaign record and compatibility

Persist a stable campaign ID, unique code, name, offer type (`PERCENT` or `FIXED`), value, ISO 4217 currency for monetary values, minimum eligible subtotal, optional maximum discount, category scope, branch scope, active dates interpreted in the company timezone, total redemption limit, status, and audit metadata.

Keep the current `discountConfig` columns readable for existing callers. Add fields without reordering or dropping legacy columns, preserve existing campaign rows and IDs, and expose a legacy projection for consumers that still call `getDiscountConfig()`. Missing legacy fields are migrated with explicit safe defaults; migration must be repeatable and must not seed sample promotions into an empty tenant.

Dates are interpreted as calendar dates in the configured company timezone; both the selected start date and end date are inclusive, matching the existing date-input UX. Percent offers without monetary thresholds/caps are currency-independent. Fixed values, minimum subtotals, and maximum discounts use the configured functional currency and are rejected on mismatch; conversion is intentionally out of scope.

### POS quote, checkout, and redemption

1. The POS sends normal cart inputs plus either a campaign ID or voucher code. It does not send an authoritative discount amount for that offer.
2. The backend derives product prices, quantities, branch, currency, and subtotal from trusted server data; validates campaign status, time window, branch/product scope, minimum subtotal, currency, and remaining limit; then returns a quote with the selected offer and computed discount.
3. Checkout repeats validation under the existing transaction lock and idempotency flow. A quote alone does not consume a redemption.
4. On successful sale posting, persist the offer ID/code and computed discount snapshot with the sale. Completed sale snapshots are the redemption record; usage limits count only completed sales. A replay of the same idempotency key returns the original sale without consuming another redemption.
5. If validation or posting fails, return a failure result, preserve the cart, and do not increment redemption usage. Do not silently fall back to the client amount or stale local data.

One promotion/voucher may be applied per checkout in this slice. Existing manual discount controls remain available under their current role rules only when no campaign/voucher is selected; they are not added on top of a campaign discount.

### Interface and localization

- Keep the screenshot's six-card workspace and existing visual language; this slice changes the campaign/voucher data flow and checkout behavior, not the overall navigation.
- Use the existing i18n catalog for UI text and show currency codes with fixed amounts. Do not hard-code Vietnamese currency symbols for non-VND tenants.
- Show saved/unsaved state accurately. Preview/offline mode may render an explicit empty/demo state but must not report a successful tenant save or sync.
- Reuse existing button feedback, modal, toast, and date/currency helpers.

### Error handling and auditability

Return structured errors for unauthenticated/forbidden access, invalid campaign data, inactive/out-of-window offers, branch or product mismatch, minimum subtotal, currency mismatch, redemption limit, and retry/idempotency conflicts.

Retain the existing sale audit trail and add enough redemption attribution to identify the campaign, code, transaction, cashier, branch, timestamp, currency, and discount amount. Do not recalculate already-posted transactions after campaign edits.

## Migration and rollout

1. Add a repeatable, non-destructive schema migration for the existing tenant `discountConfig` sheet and append campaign snapshot fields to the Retail POS sales sheet.
2. Require authorization in the campaign APIs and validate campaign input before writing. Keep the legacy read projection available.
3. Connect the Promotions campaign/voucher UI to the backend as the source of truth; retain cached data only as a clearly marked last-known view, never as a successful write path.
4. Extend the Retail POS quote and checkout request with campaign/voucher identity and persist a transaction snapshot on successful posting.
5. Preserve current manual-discount behavior when no campaign is selected and verify legacy `getDiscountConfig()` consumers.

## Follow-up slice: Loyalty tier-rule management (complete)

- VIP tier rules are now read and written in the authenticated tenant workbook. Reads require a valid session; create, update, and delete require a management role. Empty tenants remain empty instead of receiving browser demo tiers.
- Tier values are validated on the server and saves/deletes are serialized with a script lock. Existing ten-column tier sheets are retained without reordering.
- POS tier discounts, point accrual, and point redemption remain disabled. Stable customer identity is now available, but Retail POS still has no item-level return/reversal workflow; enabling point balances before reversals exist would create incorrect, non-reversible value.

## Follow-up slice: Stable POS customer identity (implemented)

- Retail POS customer lookup now reads active customer Partners from the authenticated tenant workbook. Checkout resolves the submitted PartnerCode again on the server and persists the canonical code and name; client-provided names cannot replace the master record.
- Quotes, idempotency hashes, completed-sale responses/replays, and transaction reads carry the stable customer code. Duplicate PartnerCodes are rejected rather than bound ambiguously.
- Sales customer listings now render and filter actual Partner Groups instead of presenting absent Loyalty tiers as fabricated Silver/Gold/VIP status. Customer lookup and group labels are localized in the supported EN/FR/VI catalogs.
- Loyalty points, tier benefits in POS, and redemption remain disabled until item-level returns/reversals can restore or reverse points. The existing SalesReturns model is amount-only and is not an adequate points ledger.

## Follow-up slice: Submodule tenancy and persistence baseline (implemented)

- Flash Sale, gift-combo, and ROI reads and mutations use the active tenant workbook. Reads require an authenticated session; writes and deletes require a promotion-management role and are serialized with a script lock.
- Submodule UI data is held only in memory and loaded from the backend. Empty tenant responses clear previously displayed rows; browser storage is not a fallback or write path. UI records change only after a successful server response, and stale responses from a previous session are ignored.
- Flash Sale SKUs and combo/report names are validated for unambiguous updates. Renaming a combo or report uses its original name as the update key. The server derives Flash Sale percentage from prices and preserves sold/gift counters rather than accepting client-edited counts.
- Removed sample Flash Sale/BOGO/ROI rows, countdowns, and prefilled ROI totals. EN/FR/VI text now clarifies that Flash Sale and gift offers are configuration-only and ROI entries are manual until their POS, inventory, and transaction-attribution workflows are implemented.
- These records are not yet executed at POS: Flash Sale pricing/scheduling, gift eligibility and stock posting, and ROI attribution from completed sales remain separate delivery slices. Legacy workbook columns are retained.

## Validation plan

- Unit tests for campaign normalization, legacy row compatibility, migration idempotency, code uniqueness, invalid percentages/amounts, date boundaries, currency mismatch, and branch/category scope.
- Backend tests proving missing sessions and unauthorized roles cannot read/mutate campaigns or redeem offers, and tenant data is resolved from the authenticated session rather than client input.
- POS quote and checkout tests for correct percent/fixed calculations, minimum subtotal, max discount, date/timezone boundaries, redemption cap, failure without redemption, idempotent replay, and immutable sale snapshots after campaign changes.
- UI tests for backend success/failure states, empty tenant data without sample seeding, explicit voucher identity, localized strings, and legacy campaign list behavior.
- Run the focused promotion and Retail POS test suites, then the relevant localization and Apps Script load/build checks.

## Acceptance criteria

- A campaign created by an authorized user is visible only in that tenant and persists across users/devices using that tenant workbook.
- A cashier cannot forge the offer amount, bypass eligibility, exceed a redemption limit, or redeem outside their branch scope.
- Quote and committed sale totals agree; retries do not duplicate sales or redemptions; posted sale attribution remains stable after campaign edits.
- Existing campaign rows and `getDiscountConfig()` consumers continue to work, and an empty tenant does not silently receive Annam/VND sample business data.
- The six-card workspace remains available, while deferred submodules are clearly recognized as later delivery slices rather than newly implemented features.
