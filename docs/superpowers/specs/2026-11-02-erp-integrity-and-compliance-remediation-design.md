# ERP Data Integrity and Compliance Remediation Design

## Status and scope

This design covers the repository findings from the ERP logic review: schema drift against the available workbook snapshot, inconsistent inventory posting across sales and warehouse flows, backend authorization gaps, and VAT/e-invoice reporting that is not safe to treat as production tax data.

The review is static. The workbook `Master Data of Product.xlsx` is a local snapshot and is not proof of the current production spreadsheet schema. No live spreadsheet, provider, or tax-authority integration has been inspected. This design must not be interpreted as legal certification or confirmation that any invoice has been issued.

The work is split into independently testable stages. Existing uncommitted user changes must be preserved. Production data is never modified as part of development or automated tests.

## Approaches considered

1. **Staged schema contract and risk-based remediation (recommended).** Establish and validate actual sheet contracts first, then close authorization and stock-integrity gaps, and finally repair invoice/tax reporting and provider integration. Use fixtures and dry-run migration reports. This limits blast radius and makes each change reversible.
2. **One-time canonical schema rewrite and migration.** Move every flow to a new schema at once. This can yield a cleaner end state but has high operational risk while the live workbook mapping and migration owner are unknown.
3. **Local compatibility patches.** Patch each observed issue while retaining current sheet contracts. This minimizes initial change but risks preserving conflicting schemas and divergent stock calculations.

Approach 1 is selected because the actual production spreadsheet and provider configuration are not available for verification.

## Design

### 1. Schema and mapping contract

- Treat each operational sheet as a named contract with required headers, field meaning, types, and key/uniqueness rules.
- Reconcile the registry with the workbook snapshot and current code consumers, including the product master, `Config_Warehouse`, warehouse ledgers, user permissions, and `VatInvoices`.
- Do not let setup functions silently accept an incompatible existing header, replace populated sheets, or infer column positions when headers are available.
- Add read-only validation that reports missing, extra, duplicate, or incompatible headers and row-level anomalies. Any legacy mapping must be explicit and tested.
- Do not run automatic production migrations. A later migration must produce a dry-run report, be idempotent, retain source data, and require a separately approved target and backup.

### 2. Authentication and authorization

- Every accounting and business API that reads protected data or mutates a sheet must resolve the session through the shared actor/session validator. Missing, invalid, expired, disabled, or unresolvable sessions fail closed.
- Normalize the actor return shape once and make callers consume the same actor contract; never fall back to an implicit admin identity.
- Enforce role, branch/warehouse scope, and module/action permission on the server for each operation. UI visibility is not an authorization boundary.
- Apply branch scope to both reads and writes, including reports, invoice ledgers, and accounting views. Global access is limited to explicitly global administrator accounts.
- Preserve separation-of-duties rules for approvals and record auditable denial/mutation events without exposing secrets.

### 3. Inventory and transaction lifecycle

- Use the warehouse ledger as the authoritative quantity movement record. Centralize stock balance calculation by SKU and warehouse instead of maintaining separate action lists in POS, inventory, and reporting code.
- Define movement signs and eligibility by action and lifecycle state: completed purchase receipts add stock; completed sales/export subtract stock; completed transfers subtract at source and add at destination; drafts, pending, cancelled, and unposted records do not affect stock.
- POS must recalculate price, tax, permissions, and available stock on the server while holding the transaction lock. A sale writes its header, lines, payment, stock ledger entries, and audit/recovery state under a stable idempotency key.
- Every customer-sale path must either call the same validated posting service or be prevented from recording a stock-affecting sale. Printing/reprinting an invoice must not create another sale or stock movement.
- Purchase receipt posting and warehouse voucher posting must preserve existing duplicate protection and explicit recovery states. Retries with the same key cannot double-post.
- Reconciliation reports compare posted sale/receipt/transfer documents against ledger movements and flag missing, duplicate, or unmatched entries; do not silently repair them.

### 4. VAT invoices and tax reports

- Adopt one canonical `VatInvoices` contract and update writers, readers, schema setup, and tests together. Store invoice identity, series/number, issue date, buyer/tax details, line/tax totals, status, provider reference, and audit timestamps without relying on column offsets.
- Clearly distinguish a POS request, a locally recorded transaction, a provider submission, a signed invoice, and an invoice confirmed by the provider/tax authority. A pending request must never be shown as an issued invoice.
- Remove fabricated invoice and tax values from production reporting paths. Empty or incomplete source data must produce an explicit incomplete-data result, not sample values or successful-looking totals.
- Filter ledgers by the requested year and period, and honor invoice direction (`OUTPUT` versus `INPUT`) using the corresponding source. Validate tax-rate and amount reconciliation before exporting.
- Integrate an e-invoice provider only through its documented sandbox and explicit credentials/configuration. Provider issue, signing, cancellation, adjustment, and authority-code semantics require provider-specific verification and accounting/legal review before production use.
- Tax forms and exports remain operational reports until validated against current Vietnamese requirements by a qualified accountant/tax advisor. This software work cannot certify legal compliance.

### 5. Verification and rollout

- Use isolated mocked Sheets/Lock/session fixtures. Tests cover schema mismatch, unauthenticated and cross-branch calls, role/module denial, duplicate submission, partial writes and recovery, transfer balance by warehouse, sale deduction exactly once, receipt posting exactly once, and invoice/tax period filtering.
- Add invariant tests showing that quantity on hand equals the sum of eligible ledger movements per SKU and warehouse, and that source/destination transfer totals reconcile.
- Run the existing focused backend suites, full Node suite, and relevant UI/HTML parsing checks. Record pre-existing failures separately from regressions.
- Roll out in stages: validate schema read-only; fix authorization; fix stock posting; fix invoice/tax reports; then run a migration dry-run and provider sandbox verification. Each production stage requires an identified spreadsheet, backup/rollback owner, and explicit user approval.
- Do not run `clasp push`, call a live provider, issue invoices, or write/migrate production sheets without those approvals.

## Acceptance criteria

1. Every relevant existing sheet is either validated against a single documented contract or reported as incompatible without modifying data.
2. Protected accounting/business endpoints reject invalid sessions and enforce server-side role, module/action, and branch scope.
3. Every supported sale path posts stock exactly once; a print/reprint operation creates no additional stock movement.
4. Transfer posting changes source and destination inventory consistently, and non-posted documents never change on-hand quantity.
5. Purchase receipts and retries remain idempotent and recoverable after partial writes.
6. There are no fabricated invoice/tax rows or fallback amounts in production reporting; year, period, and invoice direction filters are tested.
7. E-invoice status is represented honestly and is not reported as issued until the configured provider confirms issuance.
8. Automated validation uses isolated fixtures only; production migration/deployment remains separately approved.

## Dependencies and unresolved operational inputs

- Confirm which spreadsheet is authoritative and obtain a read-only schema export from its current production/test version.
- Confirm actual user permission columns and branch/warehouse mapping in that spreadsheet.
- Identify the accounting owner, migration/backup owner, and the e-invoice provider/sandbox.
- Confirm current tax/accounting requirements with a qualified advisor before enabling statutory outputs.

Until these inputs are supplied, implementation can safely cover code-level fail-closed behavior and fixture tests, but cannot claim live schema compatibility, issue legally valid e-invoices, or perform production migration.
