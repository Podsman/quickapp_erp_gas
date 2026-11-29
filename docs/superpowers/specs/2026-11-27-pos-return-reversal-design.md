# Retail POS Return and Reversal Design

## Goal

Provide a tenant-scoped, server-authoritative Retail POS return workflow that links each return to a completed sale and its original sale lines. Prevent over-refunds and duplicate stock movements, preserve the original sale snapshot, and establish the reliable reversal foundation required before Loyalty points can be enabled.

## Current state

- Retail POS sales and sale lines are server-posted to `RetailPOSSales` and `RetailPOSSaleLines`. Sale lines retain quantity, unit price, line and bill discounts, tax rate, VAT, and final gross amount.
- Retail POS currently blocks its return modal in Apps Script/backend mode. The remaining preview flow reads/writes local browser data and must not be used as a production return path.
- The generic `SalesReturns` sheet stores an invoice reference and aggregate amount only. It has no item lines, POS sale linkage, idempotency, or stock-reversal data.
- `WarehouseLog` already treats completed `RETURN` movements as stock increases. The POS stock check consumes completed warehouse movements.
- The sale schema does not yet snapshot the sale's functional currency. Promotion currency is optional and is not sufficient to establish the currency of every historical sale.
- Customer identity is now snapshotted as `CustomerCode`; Loyalty points and discounts remain disabled.

## Approaches considered

1. **Dedicated POS return ledger (recommended):** add POS-specific return records linked to POS sale and sale-line IDs. Keep Sales Orders/RMA returns in their existing model. This isolates POS rules and avoids changing the meaning of legacy `SalesReturns`.
2. **Generalize `SalesReturns`:** migrate Sales Order and POS returns into one itemized schema. This could reduce duplicated reporting later, but expands migration, permissions, and compatibility scope before either workflow has a complete line-level model.
3. **Implement Flash Sale or gift/BOGO first:** adds a separate promotions capability but does not close the return/reversal gap blocking Loyalty.

The approved first slice is approach 1.

## Scope

### Included

- Add a functional-currency snapshot to new POS sales and dedicated POS return header/line schemas.
- Look up a completed sale and its original lines from the tenant workbook; never accept prices, taxes, customer identity, or refund amounts as authoritative browser values.
- Quote partial returns using the original sale-line monetary snapshot, including allocated discounts and tax.
- Submit an idempotent return request under the POS script lock and enforce cumulative returnable quantities.
- Require a manager-authorized completion/rejection step. Completion records refund settlement details and posts stock increases only for lines explicitly marked restockable.
- Enforce tenant and branch authorization, retain an audit trail, and expose explicit reconciliation-required states for partial writes.
- Keep loyalty accrual/redemption disabled until return records can be consumed by a separate points ledger.

### Deferred

- Exchanges, store-credit balances, gift-card refunds, automated card/bank-provider payouts, and payment-provider webhooks.
- General Sales Order/RMA itemization or changes to the existing `SalesReturns` contract.
- Automatic general-ledger journals and tax-authority submissions for returns.
- Loyalty point accrual, redemption, and point-reversal postings.
- Quarantine-bin inventory accounting. A non-restockable return is recorded but does not increase available stock.
- Returns for historical POS sales with no trustworthy currency snapshot; these must use an explicitly approved manual reconciliation path until a migration policy is approved.

## Data model

### POS sale currency

Append `CurrencyCode` to `RetailPOSSales` without reordering existing columns. New sales store the tenant's configured functional ISO 4217 currency. Existing rows remain blank and are not silently assigned a currency.

### POS return header

Add a tenant-local `RetailPOSReturns` sheet with a stable server-generated return ID, original sale ID, branch, customer code, business date, reason, currency, computed refund total, status, idempotency key/hash, creator and timestamps, settlement method/reference, completion actor/time, and reconciliation details.

Statuses are `PENDING_APPROVAL`, `COMPLETED`, `REJECTED`, and `RECONCILIATION_REQUIRED`. Return records are not deleted. Financial snapshots and source-line references are immutable after submission; only lifecycle, settlement, and reconciliation fields may change through their authorized transitions. A rejection preserves the audit record and releases the reserved quantities.

### POS return lines

Add `RetailPOSReturnLines` with the return ID, original sale ID and original sale-line ID, SKU/name/unit, original sold quantity, returned quantity, original currency, calculated refund amount, and restock disposition. Use original sale data for every financial value.

The first slice supports one outstanding pending return per original sale. This avoids ambiguous allocation of partial-currency rounding across concurrent pending returns. Completed partial returns may be followed by additional returns up to the original line quantities.

## Return quote and amount calculation

1. The POS submits the original `SaleId` plus selected original sale-line IDs and requested quantities.
2. The server requires the sale to be `COMPLETED`, checks the actor's branch scope, resolves the original sale lines, and rejects sales without a valid currency snapshot.
3. Returnable quantity is original sold quantity less completed returns for that line. A second request is blocked while another request for that sale is pending approval.
4. Refund is derived from the original line's final `GrossAmount`, which already includes its allocated line/bill discounts and VAT. No current price, tax rule, promotion, or browser amount is used.
5. To avoid cumulative rounding drift, calculate the entitlement for cumulative returned quantity in the sale currency's minor units, then subtract the amount already refunded for that line. A full return therefore cannot refund more or less than the recorded original line total.
6. Currency precision comes from the existing ISO currency decimal-digit helper. FX conversion is out of scope.

A quote has no side effects and reserves no quantity.

## Submission, authorization, and settlement

- A POS-authorized user may submit a return request for an authorized branch. The client sends reason, selected original line IDs, quantities, and restock intent only.
- The server revalidates the request while holding the existing script lock. It calculates all amounts, computes a request hash, and writes the header/lines with `PENDING_APPROVAL`.
- Replaying the same idempotency key and request returns the original return. Reusing the key with a different request returns an idempotency conflict.
- An authorized manager/admin for the original sale's branch may complete or reject the request. Completion requires an explicit refund method and settlement attestation; a settlement reference is required for non-cash methods. The application records settlement but does not call an external payment provider.
- On completion, create positive `WarehouseLog` `RETURN` rows only for quantities marked restockable. Non-restockable quantities remain excluded from available stock.
- Rejection records the actor and reason and releases the pending quantity reservation. No refund or stock movement is posted.
- The API does not mutate the original sale, sale lines, or original payment rows.
- If a multi-sheet write fails after processing starts, mark the return `RECONCILIATION_REQUIRED`, report failure explicitly, and block further returns against that sale until reconciliation. Do not retry into a success-shaped response.

## User experience and localization

- Replace local-storage invoice lookup with authenticated server lookup by sale ID; do not use browser transaction caches for production returns.
- Render only returnable original sale lines and show original quantity, already-returned quantity, remaining quantity, selected quantity, calculated refund, and currency code.
- Capture a reason and per-line restock intent. Provide a manager queue for branch-scoped completion/rejection, requiring settlement details and an explicit per-line restock decision. Keep quote, submit, pending approval, approved/completed, rejected, and reconciliation states distinct.
- Do not show a success toast until the server confirms the relevant state transition.
- Localize added labels, statuses, and errors through the existing EN/FR/VI catalogs.

## Error handling and auditability

Return structured errors for missing/unauthorized sessions, branch mismatch, missing or non-completed original sales, missing currency snapshots, invalid sale-line IDs, invalid quantities, over-return attempts, pending-return conflicts, insufficient authorization, invalid settlement, idempotency conflicts, and write/reconciliation failures.

Audit request creation, completion, rejection, and reconciliation with actor, branch, sale ID, return ID, reason, settlement reference when present, and affected line quantities. Avoid logging sensitive payment credentials.

## Migration and rollout

1. Append `CurrencyCode` to the POS sale schema and preserve existing historical rows without fabricated values.
2. Add repeatable sheet creation/migration for `RetailPOSReturns` and `RetailPOSReturnLines`, and register the schemas consistently in the POS module and global schema registry.
3. Add authenticated quote, submit, and manager completion/rejection endpoints. Revalidate under lock and use server-generated monetary values.
4. Connect the return modal to authenticated lookup, quote, submit, and manager approval APIs; remove preview/local-storage return success behavior.
5. Keep `SalesReturns` and Loyalty point behavior unchanged.

## Validation plan

- Test currency snapshot creation and legacy blank-currency behavior.
- Test authorized sale lookup, completed-sale requirement, branch scope, and rejection of missing/unauthorized sessions.
- Test partial returns, discount/tax snapshot calculations, currency minor-unit rounding, full-return equality, and cumulative over-return rejection.
- Test one pending return per sale, approval/rejection behavior, idempotent replay, key conflicts, and retry after rejection.
- Test that only completed restockable quantities create `WarehouseLog` `RETURN` movements, and that retries never duplicate movements.
- Inject failures during header, line, warehouse, and audit writes; verify reconciliation-required state and blocked retries.
- Verify the POS modal uses backend data in Apps Script mode and never reports local-storage success.
- Run focused POS return tests, existing POS/promotions suites, relevant localization tests, Apps Script build, and `git diff --check`.

## Acceptance criteria

- A cashier cannot return more than the remaining quantity on a completed, in-scope sale or forge the refund amount.
- Partial returns use the original sale currency, discounts, and tax snapshot; completing all remaining quantities refunds exactly the original recorded gross amount.
- A pending return cannot be duplicated or over-reserved; same-key retries do not duplicate refund or stock records.
- Manager completion/rejection is branch-authorized and auditable; only explicitly restockable completed quantities increase available inventory.
- Historical sales without currency snapshots are not silently misinterpreted.
- Sales Order returns remain compatible, and Loyalty benefits remain disabled until a separate points-ledger slice is designed and verified.
