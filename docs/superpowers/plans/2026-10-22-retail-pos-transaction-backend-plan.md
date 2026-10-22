# Retail POS Transaction Backend Implementation Plan

**Design:** [Retail POS Transaction Backend Design](../specs/2026-10-22-retail-pos-transaction-backend-design.md)
**Scope:** Authoritative online POS checkout, effective-dated item tax rules, payment record, and linked stock export
**Deployment:** Local implementation and isolated tests only; no production deployment

## 1. Add isolated backend service and schema

- Create `retail_pos_backend.gs` with versioned schema definitions and explicit setup/validation for `RetailPOSSales`, `RetailPOSSaleLines`, `RetailPOSPayments`, `RetailPOSTaxRates`, and audit records.
- Reuse purchase-session actor validation and common spreadsheet resolution; apply POS-specific roles and store scope without trusting client identity.
- Resolve product metadata and branch price from master data using the existing column mapping conventions; fail on missing/ambiguous required fields rather than inventing defaults.
- Add admin-only tax-rate maintenance for SKU, rate, effective date range, active status, and legal-basis reference. Reject invalid/overlapping periods.
- Add admin-only branch configuration for warehouse mapping, HN/HCM price region, enabled state, and allowed POS registers.
- Add read APIs only for the minimum data needed by POS checkout and tax configuration.

## 2. Implement checkout validation and posting

- Normalize and validate payload size, SKU lines, quantities, discounts, payment, customer snapshot, VAT request, branch/register, and idempotency key.
- Under `LockService`, revalidate actor and branch, read authoritative product prices, resolve one effective tax rule per SKU, recalculate all totals, and check available inventory.
- Write the immutable sale header/lines, cashier payment record, completed linked `EXPORT` rows to `WarehouseLog`, and audit event.
- Make all writes idempotent by actor/branch/key/request hash. Detect changed-payload replays and partial-write states; return explicit reconciliation errors.
- Do not change `saveInvoiceToSheet` semantics or expose it as the checkout endpoint.

## 3. Wire the Retail POS checkout

- Use the existing session token from `sessionStorage` for POS backend calls.
- Keep localStorage cart persistence, but treat it as a draft only. Create/reuse an idempotency key for one submission and preserve it on retry.
- Submit SKU, quantity, permitted discount intent, selected payment method, cash received, register, and VAT buyer request; do not submit trusted totals/branch/cashier/tax.
- On confirmed success, render the server-issued POS receipt and clear only the submitted cart. On failure/timeout, keep the cart and show an actionable error.
- Remove localStorage transaction history and fabricated VAT number/authority-code generation from the deployed checkout path; clearly mark preview history as sample data.
- Disable unsupported persistent return/refund actions in deployed mode rather than allowing synthetic source invoices or false success.
- Keep changes localized to the POS module and relevant modal markup; preserve unrelated worktree edits.

## 4. Add focused automated coverage

- Add a Node test harness with mocked Apps Script cache, session, lock, spreadsheet, master data, tax rules, and warehouse rows.
- Cover unauthorized/expired/changed actor, branch isolation, schema mismatch, malformed payload, unknown SKU, missing/overlapping tax rule, effective date boundaries, rounding, discounts, insufficient stock, cash/change validation, cashier-attested payment, idempotent replay, hash conflict, partial writes, and warehouse/audit reconciliation.
- Add UI checks for backend-success-only receipt/cart reset and failure/timeout draft preservation.
- Keep all tests isolated; no live spreadsheet writes, real e-invoice calls, or provider credential use.

## 5. Verify and commit scoped implementation

- Run backend tests, HTML/JavaScript parse checks, existing purchase tests, and the relevant preview/Selenium smoke test.
- Assert `sale line quantity = WarehouseLog completed export quantity`, persisted line VAT matches the unique effective rule, replay creates no extra rows, and errors never produce success-shaped receipts.
- Inspect the staged diff and stage only the new POS backend, POS-specific tests, UI edits, and this design/plan. Preserve unrelated modified files and `scratch/`.
- Commit using the repository Conventional Commit style and required Copilot co-author trailer. Do not amend prior commits.
- Do not deploy or run live spreadsheet/provider tests without explicit target and permission approval.

## Stop conditions

- Stop posting if the master-data price mapping, branch warehouse mapping, cashier permissions, or tax configuration cannot be validated authoritatively.
- Stop inventory integration if `WarehouseLog` cannot represent a unique completed POS export without changing unrelated warehouse semantics.
- Stop on any partial write that cannot be safely replayed; expose a reconciliation state rather than silently retrying or clearing the cart.
- Stop provider/invoice issuance work until a provider sandbox, credentials, and authorized business configuration are explicitly available.
