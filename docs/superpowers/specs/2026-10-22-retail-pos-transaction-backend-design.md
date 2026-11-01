# Retail POS Transaction Backend Design

**Date:** 2026-10-22
**Status:** Selected for isolated implementation; production rollout requires separate approval

## Goal

Make the Retail POS checkout a server-authoritative transaction backed by Apps Script and Google Sheets:

**Cart → validated sale → cashier-recorded payment → warehouse issue → receipt**

Add an effective-dated tax rate table keyed by item code. Keep the browser as the presentation layer and do not represent a locally generated invoice number or tax-authority code as an issued e-invoice.

## Scope

### Included

- Persist POS sale headers, immutable line snapshots, payment records, idempotency results, and audit events in versioned Sheets tables.
- Validate the authenticated actor, role, branch, register, items, quantities, prices, discounts, payment data, tax mapping, and stock on the server.
- Calculate VND totals and VAT on the server using a tax rule keyed by product code and effective date.
- Record completed POS exports in the existing `WarehouseLog`, linked to the unique POS sale ID.
- Support cash and cashier-attested bank/card payments; these are records of cashier confirmation, not bank or payment-provider verification.
- Preserve browser-local carts as drafts. Only a confirmed backend response may produce a completed-sale receipt or clear the submitted cart.
- Store VAT buyer details as an e-invoice request associated with the sale. Show it as pending until an authorized provider integration confirms issuance.
- Add isolated tests for validation, authorization, taxes, inventory, idempotency, write failures, and the checkout UI.

### Excluded

- B2B sales orders, quotations, delivery, receivables, and sales accounting.
- Returns, refunds, voids, exchanges, suspended-sale recovery, loyalty settlement, and inventory adjustments. These require separate reversal workflows.
- Payment gateway or bank statement integration. Cashier confirmation must be auditable and must not be labeled externally verified.
- Production deployment, live spreadsheet writes, or use of provider credentials.
- Real e-invoice signing/transmission. The current browser-generated invoice number and tax-authority code are not authoritative and must not be persisted or displayed as issued.
- Migration of localStorage transaction/history data into the ledger.

## Existing constraints and findings

- The primary Retail POS is `js_module_retail_pos.html`; `js_module_pos.html` is a separate legacy surface and is not the target of this slice.
- Checkout currently writes transaction history and VAT queues to `localStorage`, then clears the cart regardless of server persistence.
- POS tax is calculated in the browser with an 8% fallback. The master-data loader exposes a Sales Tax Group but does not provide a server-authoritative effective-dated rate per product.
- The VAT UI currently constructs invoice numbers and tax-authority codes in the browser. These are not evidence of legal issuance.
- `saveInvoiceToSheet` accepts client-provided totals and detail, has no idempotency key, and does not post a linked sale to `WarehouseLog`; it remains a legacy API and must not be used as the POS transaction boundary.
- The existing purchase session is issued at login and revalidates the user row, role, store, and allowed stores. POS APIs must require this server-validated session rather than trust client identity fields.
- `WarehouseLog` treats `EXPORT`/`XUẤT` rows with `DONE`/`HOÀN THÀNH` status as completed stock deductions.
- `appsscript.json` is public (`access: ANYONE`) and executes as the deployer. Every mutation must therefore validate a server-side session and scope.
- The repository worktree contains unrelated modified files and `scratch/`; only explicitly scoped files may be staged.

## Architecture

1. **POS client:** keeps the cart as a draft, creates one idempotency key per checkout attempt, and calls a server API. It does not clear the cart, print a completed receipt, or report success before the server confirms the sale.
2. **Retail POS service:** resolves the actor through the purchase session, checks role/store/register authorization, reloads authoritative product and inventory data, chooses the effective tax rule, recalculates amounts, and coordinates the write under `LockService`.
3. **Sheets repository:** owns versioned schemas and writes sale headers, line snapshots, payment entries, audit events, and linked warehouse rows. It validates all required headers before accepting a mutation.
4. **Invoice boundary:** persists only the customer's e-invoice request data and an explicit state such as `PENDING_PROVIDER`. Provider issuance is a separate integration and only a provider response may advance it to an issued state.

### Sheets

- `RetailPOSSales`: sale ID, branch, warehouse, register, business timestamp, cashier, customer snapshot, status, subtotal, discount, tax, total, payment status, idempotency key/hash, e-invoice request/status, and recovery state.
- `RetailPOSSaleLines`: sale ID/line ID, SKU, product snapshot, quantity, authoritative unit price, discount, tax rule ID/rate, taxable amount, VAT, and gross amount.
- `RetailPOSPayments`: sale ID, method, amount due, amount received, change, cashier confirmation, timestamp, and optional non-sensitive reference.
- `RetailPOSBranches`: branch-to-warehouse mapping, authoritative price region, enabled state, and allowed register identifiers.
- `RetailPOSTaxRates`: rule ID, SKU, rate, effective-from, effective-to (exclusive), tax category/legal basis, active state, creator, and timestamps.
- `ErpAuditLog`: append-only actor, branch, action, entity, timestamp, and safe summary.
- Existing `WarehouseLog`: append completed `EXPORT` rows with the POS sale ID in the note/reference and no client-controlled branch or cashier authority.

Tax rules are explicit configuration, not inferred from product names or a default rate. For a sale date, exactly one active rule must match each SKU. Missing or overlapping rules reject checkout. The system stores the applied rule ID/rate on each immutable sale line so later rule changes do not rewrite historical transactions. Rule maintenance is restricted to authorized administrators and must reject overlapping effective periods for the same SKU.

Master Data branch prices are VAT-inclusive. Apply line and bill discounts to the VAT-inclusive amount, extract VAT per line as `round(grossAfterDiscount * rate / (1 + rate))`, and keep the payable total equal to the VAT-inclusive amount less discounts. Report the extracted VAT as an included component; persist the taxable base as gross less VAT.

## Authorization and validation

- Require the login-issued purchase session on every POS read/configuration/mutation API. Resolve current role and allowed branches again from the `Users` sheet.
- The server chooses the branch from the validated actor. Any selected register/warehouse must be in that branch's configured scope.
- Never trust client-provided cashier, branch, price, tax rate, totals, stock, invoice number, or authority code.
- Resolve product code, unit, sale price, tax group, and active status from server-side master data. A missing or ambiguous product mapping is an explicit error.
- Enforce finite positive quantities within supported precision, VND integer rounding, valid payment amounts, valid buyer data, discount bounds/permissions, and non-negative resulting totals.
- Do not use an 8% fallback. If the effective-dated tax table has no unique rule for an SKU, reject the sale with a configuration error.
- Verify stock using the same master spreadsheet and `WarehouseLog` semantics used by the ERP. Reject insufficient stock while holding the script lock.
- A client-supplied idempotency key is bounded, scoped to actor/branch, and bound to a canonical request hash. Replays return the original sale; a changed payload with the same key is a conflict.
- Do not store authentication tokens, payment credentials, certificate secrets, or full sensitive provider responses in transaction or audit sheets.

## Transaction behavior

- Validate the entire request before writes. Assign sale IDs and timestamps on the server.
- Compute line discounts, allocated bill discounts, taxable amounts, and VAT on the server. Use integer VND and documented per-line rounding.
- Record a completed warehouse export only after validating stock. Write sale header, lines, payment, warehouse ledger, and audit records under one script lock.
- Google Sheets does not provide a multi-sheet transaction. Persist enough idempotency/recovery state to detect partial writes; return an explicit reconciliation error rather than success if any required write fails. A retry must inspect the existing sale state before writing again.
- Treat bank/card method selection as cashier attestation only; no external settlement is implied.
- Keep the submitted cart until a successful server response. On timeout, retry with the same idempotency key and reconcile before offering a new checkout.
- Existing browser VAT requests are not proof of issuance. A saved request remains pending until an authorized provider integration confirms the result.

## Error handling and user experience

- Use a stable result envelope with `success`, `code`, and `message`; include transaction data only on success.
- Distinguish invalid session, permission/branch denial, tax configuration, product/pricing, insufficient stock, payment validation, idempotency conflict, schema error, and partial-write reconciliation.
- If Apps Script is unavailable, keep the cart draft but block completed checkout; never fall back to local-only success.
- Restore buttons/loading state on success and failure. A server error must not clear the cart, claim a sale, or show a completed receipt.
- Retain demo fixtures only in explicit preview mode with clear non-transactional labeling.

## Rollout and compliance boundaries

- Implement and test only against mocks/local preview. Do not run `clasp push`, call a real provider, or mutate a live spreadsheet.
- Before any isolated deployment test, confirm the target script, spreadsheet, user roles, store scope, and provider sandbox explicitly.
- This slice provides a controlled POS sale and tax calculation mechanism; it does not certify legal compliance. Tax-rate classification and applicable legal basis require review by the business/tax owner. Real e-invoice issuance requires provider sandbox credentials, schema mapping, signing configuration, and a separately approved integration.
- Implement B2B Sales as a subsequent design/implementation phase on the shared product, tax, inventory, session, and audit contracts.
