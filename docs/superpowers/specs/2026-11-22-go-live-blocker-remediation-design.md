# Go-Live Blocker Remediation Design

## Scope

This design remediates the six data-quality checks shown by the go-live preflight:

1. sheet headers in the ERP schema registry;
2. active account mappings;
3. reconciled opening balances;
4. purchase invoice provider status;
5. reconciled VAT carry-forward;
6. successful rollback snapshot.

The implementation improves diagnosis and regression coverage. It does not invent account mappings, opening balances, VAT balances, purchase invoice statuses, or backup records.

Step A also adds operational UI and closes the remaining go-live data-entry gaps:

- the preflight card accepts a fiscal year, renders every check with detail and a remediation action;
- the account-mapping, opening-balance, VAT carry-forward, backup and header tools are available from the UI;
- real backups create a Google Drive copy of the workbook;
- financial entries are reconciled with visible totals and validation;
- purchase invoice status uses a fixed dropdown and is restricted to invoices in the selected fiscal year.

Data on mismatched populated sheets is never automatically rearranged or rewritten.

## Approaches considered

1. **Read-only preflight with explicit remediation data (recommended).** Keep preflight read-only and make every check resolve headers by name, classify reconciliation values consistently, and report exact missing records.
2. **Automatic seeding and reconciliation.** This could make preflight appear ready while creating invented financial data. It is rejected.
3. **UI-only suppression.** Hiding blocked checks does not make the workbook safe for go-live. It is rejected.

## Design

### Preflight UI

- Replace the one-line preflight result with a fiscal-year input and a status table/card for all preflight checks.
- Show `READY`, `BLOCKED`, or `ERROR` per check, a concise reason, and bounded detail lists.
- Add a remediation button for each blocked check:
  - `SCHEMA_HEADERS`: open the header report/tool;
  - `ACCOUNT_MAPPINGS`: open the account-mapping form;
  - `OPENING_BALANCES`: open the opening-balance form;
  - `PURCHASE_INVOICE_PROVIDER`: open the purchase-invoice status UI with the unresolved current-year invoices;
  - `VAT_CARRY_FORWARD`: open the VAT carry-forward form;
  - `BACKUP_ROLLBACK`: open the real backup action.
- After a successful save or backup, rerun preflight automatically for the selected year and refresh the detail view.

### Account-mapping form

- Display the 14 required account codes and their current mapping values.
- Allow editing the account name, normal side, opening-balance requirement, and active flag.
- Save through `accountingSaveAccountMapping`.
- Acquire the lock before reading or writing mapped records; remove redundant nested lock checks.

### Opening-balance form

- Require the selected fiscal year and `Branch = ALL`.
- Render one row for each required account, including zero-balance accounts.
- Require `OpeningDebit` and `OpeningCredit` to be non-negative and mutually exclusive per account.
- Calculate the all-account totals and block reconciliation unless total debit equals total credit.
- Save through `accountingSaveOpeningBalance` only with `Reconciled = true` after totals balance.

### VAT carry-forward form

- Require fiscal year, period, and branch.
- Validate that closing credit and closing debit cannot both be positive.
- Require reconciliation confirmation before a carry-forward is eligible for preflight.
- Save through `taxSaveVatCarryForward`.

### Header report and repair tool

- Inspect every entry in `ERP_SCHEMAS_REGISTRY_` and report missing sheets, missing header rows, missing headers, extra headers, duplicate headers, and positional mismatches.
- For a completely empty sheet (zero rows), set the exact registry header row.
- For a sheet with existing data, never add, move, rename, or delete columns automatically. Return a human-readable report for manual correction.
- Setup helpers remain safe: they may create missing sheets or initialize a zero-row sheet, but they must not mutate an existing header row.

### Real workbook backup

- Replace the fake workbook URL behavior in `systemCreateBackup` with a real copy:
  `DriveApp.getFileById(ss.getId()).makeCopy(...)`.
- Store the copy URL and backup metadata in `DataBackups`.
- Only mark `SUCCESS` after the copy is created and a URL is available.
- On copy failure, return an explicit failed result and do not append a success record.
- Preflight counts only `SUCCESS`/recognized successful status rows with a non-blank copy URL.

### Schema checks

- Compare the complete registry contract, including missing sheets, missing headers, duplicate headers, extra headers, and positional mismatches.
- Preserve exact header names and do not add or rewrite data.
- Return a bounded list of affected sheets and expected/actual headers.

### Financial and reconciliation checks

- Resolve sheet columns by canonical header names rather than assumptions in preflight-specific code.
- Accept only the existing explicit reconciliation values (`TRUE`, `1`, `YES`, and `ĐÃ ĐỐI SOÁT`) for reconciled status.
- For account mappings, consider a mapping active only when `Active` is explicitly true; treat blank, false, inactive, disabled, suspended, and cancelled values as inactive.
- Opening balances must exist for every required account at the requested year and `ALL`, with reconciled status true.
- Opening balances must also balance across all reconciled `ALL` rows for the requested year: total `OpeningDebit` equals total `OpeningCredit`.
- Return the two totals and the difference in preflight details for diagnosis.
- VAT carry-forward must exist for the requested year and reconciliation status true. Resolve `FiscalYear`, `Period`, `TaxType`, and `Reconciled` by header.

### Purchase invoice provider checks

- Only rows with a non-blank invoice number are invoice entries.
- Require invoice date and a recognized provider-confirmed status for those entries.
- Missing provider status and unrecognized status remain blocked.
- Preserve provider status detail in preflight output without exposing unrelated invoice data.
- Restrict preflight to purchase rows whose `InvoiceDate` belongs to the selected fiscal year.
- Replace free-text invoice status entry with the fixed values `ISSUED`, `SIGNED`, `COMPLETED`, and `ĐÃ PHÁT HÀNH`.
- Preserve legacy/current-year data by reporting unresolved invoice numbers, without mutating those rows automatically.

### Backup checks

- Count only successful backup rows with a non-blank workbook URL and a recognized success status.
- Keep `systemCreateBackup` as the only successful production snapshot action.
- Do not convert local snapshots or exported files into a workbook success record.

## Verification

- Add fixture tests for exact-ready and exact-blocked states.
- Cover active/inactive account mappings, reconciled/unreconciled openings and VAT carry-forward, purchase provider status, missing/duplicate headers, and successful backup records.
- Cover opening totals that balance and totals that do not balance.
- Cover selected-year purchase invoices and exclude prior-year invoice rows.
- Cover real backup success/failure and avoid registering the original workbook URL as a backup.
- Verify that empty sheets receive headers and populated mismatched sheets remain unchanged.
- Verify that the preflight UI renders detail, year selection, and every remediation action.
- Run the focused ERP module suite and the relevant accounting/tax suites.
- Leave external workbook/provider values untouched.
