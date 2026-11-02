# ERP Data Integrity and Compliance Remediation Implementation Plan

**Design:** [ERP Data Integrity and Compliance Remediation Design](../specs/2026-11-02-erp-integrity-and-compliance-remediation-design.md)
**Scope:** Schema validation, server-side authorization, inventory posting consistency, and VAT/e-invoice reporting correctness
**Deployment:** Local code and isolated test fixtures only; no live Sheets writes, `clasp push`, tax filing, or invoice issuance

## Execution rules

- Preserve all pre-existing worktree edits. Before each implementation batch, inspect the target files and stage/commit only files explicitly changed for that batch.
- Treat the local workbook as a reference snapshot, not as the authoritative live schema.
- Never create or migrate a production sheet during testing. Setup/migration behavior must be exercised with mocks or a disposable fixture.
- Record baseline failures before changing affected areas; do not attribute pre-existing failures to this work.
- Stop if an implementation depends on an unverified production column mapping, business policy, or provider contract. Return the missing input rather than inventing a fallback.

## Phase 1 — Establish schema and inventory invariants

### 1.1 Add a read-only schema contract validator

- Reconcile the current definitions in `schemas_backend.gs`, `accounting_backend.gs`, `retail_pos_backend.gs`, `purchase_backend.gs`, `warehouse_voucher_backend.gs`, and `system_backend.gs`.
- Define one canonical contract for each sheet shared by multiple modules, starting with `WarehouseLog`, `Config_Warehouse`, product master mapping, `Users`, and `VatInvoices`.
- Add a validation path that reports header and mapping differences without adding sheets, rewriting headers, or changing rows.
- Make existing setup helpers fail explicitly on incompatible populated sheets; do not silently treat an incompatible sheet as initialized.
- Add fixture tests for the workbook snapshot's observed naming/header variants and for unsupported/ambiguous layouts.

### 1.2 Specify and test stock-ledger semantics

- Inventory all stock-affecting actions currently written by sales, POS, purchase receipt, warehouse vouchers, stock take, and transfer operations.
- Define the accepted action/status pairs and warehouse sign for each movement. Ensure drafts, pending, cancelled, and recovery-required entries are not counted as posted stock.
- Extract a shared pure calculation helper or repository-level balance API for SKU + warehouse. Replace duplicated action reducers only where the shared contract can be applied without changing unrelated report semantics.
- Add invariant tests for per-warehouse imports, exports, returns, adjustments, stock takes, transfers, and non-posted vouchers. A transfer must have equal quantities out of source and into destination.

**Verification:** Run `tests/warehouse_voucher_backend.test.js`, `tests/warehouse_voucher_erp.test.js`, `tests/retail_pos_backend.test.js`, `tests/purchase_backend.test.js`, and any new schema/ledger tests. Confirm no fixture writes escape mocks.

## Phase 2 — Fail-closed authentication and authorization

### 2.1 Normalize shared actor handling

- Correct the actor contract used by `accounting_backend.gs`; remove the implicit admin fallback and normalize the shared actor result consistently.
- Require valid sessions for accounting reads, writes, and setup operations. Apply explicit role allowlists to mutations and admin-only setup.
- Audit the accounting API surface for endpoints that currently skip actor validation and test missing, malformed, expired, disabled, and role-mismatched sessions.

### 2.2 Enforce server-side module and branch scope

- Locate the module permission key format used by `js_module_auth.html` and define the backend policy for role defaults, user overrides, and denied-by-default behavior.
- Add a shared server-side permission check at protected API boundaries; do not rely on navigation visibility or client-provided permission state.
- Enforce branch/warehouse scope in protected reads as well as mutations. Specifically review accounting, invoice/tax ledger, reports, POS transaction history, and warehouse operations.
- Preserve existing global-admin and separation-of-duties rules. Add denial and mutation audit events without logging credentials, tokens, or sensitive buyer details.

**Verification:** Extend `tests/user_access.test.js` and `tests/erp_modules_backend.test.js` with API-level negative cases and authorized role/branch cases. Run the focused suites and verify no invalid session receives success-shaped data or can create a sheet.

## Phase 3 — Unify sale, receipt, and transfer stock posting

### 3.1 Make stock-affecting sales use one validated posting path

- Trace all deployed sale entry points, including `submitRetailPosSale` and the legacy print flow using `saveInvoiceToSheet`.
- Route supported checkout paths through one server-authoritative service, or disable stock-affecting legacy checkout until it can use that service. Printing/reprinting must remain non-mutating.
- Validate the current master-data price/warehouse mapping before using it. Keep price, tax, actor, branch, totals, and stock checks server-authoritative.
- Preserve one idempotency key across retries and use explicit recovery state on partial writes; do not decrement stock twice or clear a cart on uncertain completion.

### 3.2 Use the same movement rules in POS and inventory views

- Update POS available-stock checks to include the canonical movement types and status policy from Phase 1.
- Ensure transfers decrement the source and increment the destination exactly once; align legacy transfer and voucher-based transfer behavior or explicitly disable the duplicate path.
- Verify purchase receipt and stock-take posting feed the same ledger contract and are excluded until successfully posted.
- Add reconciliation checks from source document to ledger rows for POS sales, purchase receipts, and transfers. Report mismatches; do not silently repair.

**Verification:** Test sale stock reduction exactly once, same-key retry, changed-payload conflict, partial-write recovery, print-only reprint, insufficient stock after transfer, per-branch transfer balances, and receipt reconciliation. Run POS, purchase, and warehouse focused suites plus relevant UI smoke tests.

## Phase 4 — Canonical VAT invoice schema and safe tax reports

### 4.1 Standardize invoice storage and reporting

- Select the canonical `VatInvoices` fields from actual consumers and the approved schema contract. Update the schema registry, accounting setup, tax readers, and tests atomically.
- Prefer header-based field resolution; remove undocumented numeric-offset fallbacks. Reject incompatible schemas explicitly.
- Distinguish local sale, invoice request, provider submission, provider-confirmed issuance, and cancellation/adjustment states.
- Ensure an invoice request or POS receipt cannot be represented as a legally issued e-invoice without provider confirmation.

### 4.2 Remove sample/fallback figures from statutory-looking outputs

- Remove fabricated invoice rows, hardcoded taxpayer details, revenue, input VAT, carry-forward amounts, and success-shaped defaults from production tax-report paths.
- Return explicit empty/incomplete-source diagnostics when required input data is absent.
- Filter by both year and requested month/quarter; honor output/input direction and use the correct source for each.
- Validate arithmetic and tax-rate reconciliation before export. Keep the output clearly marked as an operational draft until reviewed by accounting/tax specialists.

### 4.3 Provider integration is conditional

- Do not implement provider-specific calls until the user supplies the provider, sandbox, contract/documentation, and authorized credentials/configuration.
- Once supplied, implement and test only against the provider sandbox. Cover submit, timeout/retry, duplicate protection, signature/status confirmation, and provider error recovery.
- Require separate accounting/legal approval and explicit production authorization before enabling statutory issuance.

**Verification:** Add fixture tests for schema conflicts, invoice lifecycle states, output/input distinction, year and period filters, no-data behavior, and tax-total reconciliation. Confirm no sample values appear in production-facing results.

## Phase 5 — Full regression, rollout readiness, and handoff

- Run all focused tests from Phases 1–4, then `node --test` and relevant UI/HTML/JavaScript parse checks.
- Compare complete-suite results to the recorded baseline; fix regressions caused by this work and report unrelated pre-existing failures separately.
- Produce a read-only schema validation report and a dry-run migration/reconciliation report for a confirmed non-production fixture.
- Document operator recovery procedures for partial posting and incompatible schemas.
- Verify the worktree and stage only files belonging to this remediation; do not include or revert unrelated user changes.
- Do not deploy, migrate a live spreadsheet, issue invoices, or contact a live provider. Production rollout requires a confirmed target, backup/rollback owner, operational approval, and separate explicit authorization.

## Acceptance checklist

- [ ] Shared sheet contracts are documented and validated without mutation.
- [ ] Protected APIs fail closed and enforce session, role, branch/warehouse, and module/action permissions.
- [ ] Each supported sale path posts exactly one stock movement; reprints post none.
- [ ] Purchase receipts and transfers are idempotent and reconcile to ledger quantities.
- [ ] Stock balances are derived consistently per SKU and warehouse from eligible posted ledger movements.
- [ ] VAT invoice writers/readers use one validated schema and honest lifecycle states.
- [ ] Tax reports have no fabricated values and correctly filter year, period, and direction.
- [ ] Focused and full regression results are recorded; unrelated baseline failures are distinguished.
- [ ] No production deployment or spreadsheet/provider mutation occurred without separate authorization.

## External blockers

- Authoritative production/test spreadsheet schema export and confirmed product/branch/user column mappings.
- Named backup and rollback owner for any future data migration.
- E-invoice provider sandbox, integration documentation, and authorized test configuration.
- Accounting/tax advisor review of statutory forms and current Vietnamese compliance requirements.
