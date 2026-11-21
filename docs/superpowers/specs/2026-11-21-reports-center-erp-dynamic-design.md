# Dynamic ERP Reporting Center Design

## Goal and rollout boundary

Make every report in **Trung Tâm Báo Cáo & Phân Tích** derive from persisted ERP data, and make its read/write behavior consistent with the existing Google Sheets-backed ERP. Remove fabricated report values and preview fallbacks. Preserve the current report screens and filters unless a truthful data/completeness state requires a status or warning.

This is a code and release-readiness design, not approval to write to a live spreadsheet or claim statutory compliance. A report that cannot be reconciled from complete source data must say so and must not be presented as a verified financial statement or tax filing.

The scope includes the existing BI reports, B01-DN, B02-DN, B03-DN, F01-DN, VAT declaration 01/GTGT, VAT invoice ledgers 01-1/GTGT and 01-2/GTGT, corporate income tax report 03/TNDN, treasury obligations, and their exports.

## Approaches considered

1. **Read existing operational sheets only.** Quickest and avoids a new ledger, but leaves statutory statements incomplete where existing transactions do not carry accounting postings, opening balances, or tax attributes.
2. **Replace all reporting sources with a new general ledger immediately.** Provides the cleanest long-term accounting source, but migrating existing receipts, payments, sales, purchases, opening balances, and tax history in one step is high-risk without a confirmed production workbook and accountant-owned mapping.
3. **Dynamic reporting with an explicit accounting foundation and staged activation (recommended).** First use existing ERP records for reports they can substantiate; add/validate the minimum ledger and period controls needed for financial statements; mark any unsubstantiated report as incomplete. Activate statutory exports only after the actual workbook schema, opening balances, chart-of-accounts mapping, and reconciliation are verified.

Approach 3 is selected. It avoids mock data while not misrepresenting operational totals as audited or filing-ready accounts.

## Data contracts and flow

### Common report contract

- Read through the existing authorized Apps Script data access and actor/session helpers. Reuse the authoritative spreadsheet provider rather than creating report-specific stores.
- Resolve table columns by normalized header names. Any supported legacy header mapping is explicit and tested; a missing required table/header returns a schema/data error instead of silently shifting to a positional field or inventing a value.
- Apply year, period, branch, status, and actor scope on the server. Normalize dates and status once per source. Exclude void/cancelled/unposted records and prevent the same business transaction from being counted through multiple mirrors.
- Return common metadata identifying the selected period, contributing sources, completeness (`READY` or `INCOMPLETE`), and missing prerequisites. A valid empty period is distinct from a missing sheet or an unverified zero.
- Incomplete reports can show supported lines and a visible warning, but cannot display a verified/fully balanced state or enable statutory export. Request/schema failures remain explicit errors and never become successful empty reports.

### Report sources

- Operational BI reports aggregate their existing persisted sales, sales-line, purchase, inventory, partner, and cash/bank records. Each metric must use one documented source per transaction/channel and a stable transaction key to prevent overlap between POS, invoice, and sales-order mirrors.
- VAT output ledgers use real issued output invoices. Input VAT uses a verified purchase invoice source only; if none is present or its schema cannot establish invoice direction, report the ledger as incomplete rather than re-labeling sales invoices as purchases.
- VAT declaration values derive from invoices and eligible purchase/tax records for the selected year and month/quarter. Prior-period carry-forward is loaded from a persisted prior declaration or opening tax balance, not a constant.
- Treasury obligations derive from posted tax declarations/assessments, opening tax payable, and persisted `TaxPayments`. Do not hardcode accrued, paid, opening, or closing amounts.
- B01/B02/B03/F01 and corporate tax calculations use persisted accounting postings and opening balances, with source lineage and reconciliation. Where the current operational tables cannot provide account-level entries, the result stays incomplete until ledger data is available.
- Company name, tax identifier, and address come from the current company/store configuration, not fixed sample identity values.

### Writes

- Report calculation endpoints are read-only.
- Tax declaration draft/save and tax-payment recording continue through authenticated server APIs and their existing canonical sheets. The server validates the period and recomputes/checks derived totals from source data before persisting a declaration snapshot; client-submitted totals are not trusted as accounting facts.
- Saving a draft must not alter source invoices, sales, purchases, or accounting vouchers. Submission/payment state changes are auditable and updates remain idempotent.
- Any journal/opening-balance schema or migration must be additive, validated, and dry-run first. Never rewrite a populated production sheet automatically.

## UI and exports

- Keep the existing report cards, forms, and primary layouts. Load each report from its backend endpoint and display loading, empty, incomplete, and error states distinctly.
- Remove fabricated offline preview values. In local/non-Apps-Script mode, show a clear “live ERP data unavailable” state rather than a fake report.
- Period/year/branch selections must be passed to the backend and reflected in response metadata. No report may silently hardcode a year, quarter, branch, tax rate, or sample company.
- Excel, print, and XML export must use the same validated report payload and honor its completeness state. Incomplete data may be exported only as a clearly labeled working draft; filing-ready exports remain disabled until prerequisite checks pass.

## Security, errors, and auditability

- All protected report reads and mutations verify the session on the server and enforce role and branch scope. Client-side visibility is not an authorization check.
- No broad catch may convert missing data, schema mismatch, authorization failure, or calculation error into zero totals or a success-shaped response.
- Error responses identify the failed source and required correction without disclosing tokens or sensitive configuration.
- Persisted declaration/payment changes retain actor, timestamp, stable record identity, and current status. Report generation itself does not mutate business data.

## Verification

- Use isolated mocked Sheets and existing VM-based Apps Script test harnesses; tests must never connect to the production spreadsheet.
- Add focused cases for each report family: source data aggregation, year/period/branch filtering, cancelled/void exclusion, duplicate-source prevention, header/schema mismatch, empty source, missing prerequisite, and access denial.
- VAT tests cover all configured tax rates, input/output direction, prior-period balance, and declared totals reconciled to source invoices. Treasury tests reconcile opening balance + assessed amounts - actual payments = closing balance.
- Financial statement tests prove that totals derive from posted entries, double-entry and period balance checks are enforced, and incomplete opening/account mappings cannot be reported as balanced.
- Write-path tests verify that declarations are recomputed server-side, persist/reload from the same sheet, and do not modify source business records; payment writes are idempotent.
- UI tests verify explicit loading/empty/incomplete/error states and that local preview mode never renders sample totals or invoices.
- Run the focused accounting/tax/report tests, the relevant full Node test suite, and `npm run build:gas`. Record any pre-existing failures separately.

## Go-live gates and acceptance criteria

1. No production report endpoint or UI fallback contains fabricated transaction rows, balances, or sample totals.
2. Every report has a documented authoritative source and tested period/status/scope filtering; overlapping sales mirrors are not double-counted.
3. Missing data and incompatible schemas are visible and cannot produce a verified, balanced, or filing-ready report.
4. Report reads and tax writes are authenticated, branch-scoped, and tested; write endpoints preserve auditability and idempotency.
5. Financial statements and tax obligations reconcile to persisted entries, opening balances, declarations, and payments; otherwise their exports remain marked draft/incomplete.
6. A read-only schema validation and backup are completed against the identified target workbook, and an accounting owner verifies account mappings and opening balances before statutory use.
7. No `clasp push`, live migration, tax filing, or provider operation is performed as part of local development. Production rollout requires a separately confirmed target, backup/rollback owner, and explicit release approval.

## Operational inputs still required for production use

- Identify the exact staging and production spreadsheets and confirm their headers against the ERP schema registry.
- Provide accountant-approved chart-of-accounts mappings, opening balances, fiscal-year boundaries, and source rules for legacy transactions.
- Confirm which purchase records are valid input-VAT invoices and which sales records are eligible output invoices.
- Identify the production release owner and backup/rollback procedure.

Until these are verified, code can be made fully dynamic and truthful, but no report should be represented as a legally certified filing or a reconciled go-live financial statement.
