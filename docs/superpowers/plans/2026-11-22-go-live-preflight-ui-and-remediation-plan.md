# Go-Live Preflight UI and Remediation Implementation Plan

## Objectives

Implement Step A completely:

1. Add fiscal-year selection and detailed check cards/buttons to the existing go-live preflight UI.
2. Add remediation forms for account mappings, opening balances, VAT carry-forward and backups.
3. Add a report-and-empty-sheet header tool.
4. Correct backend preflight logic and real backup behavior.
5. Add regression tests for UI-facing backend behavior and opening-balance totals.

## Backend tasks

- Update `systemRunGoLivePreflight` to:
  - accept the selected fiscal year;
  - calculate opening-debit/opening-credit totals for reconciled `ALL` rows;
  - return `openingDebitTotal`, `openingCreditTotal`, `difference` and mismatched account details;
  - filter purchase invoices by `InvoiceDate` in the selected fiscal year;
  - preserve only fixed provider-status values;
  - use real Drive copy URLs for backup readiness.
- Update `systemCreateBackup` to create a copy with `DriveApp.getFileById(ss.getId()).makeCopy(...)`, record copy metadata and return a URL.
- Add `systemInspectSchemaHeaders(token)` and `systemRepairEmptySchemaHeaders(token)`.
- Keep mismatched populated sheets unchanged.
- Move the lock acquisition in `accountingSaveAccountMapping` before any sheet reads/writes and remove nested lock checks.

## UI tasks

- Extend the existing go-live card in `modal_settings.html`:
  - add a fiscal-year number input;
  - render bounded detail rows for every check;
  - add `Khắc phục` actions.
- Add inline or modal forms that call existing backend functions:
  - account mapping;
  - opening balances;
  - VAT carry-forward;
  - real backup;
  - schema-header report.
- Re-run preflight after a successful remediation.

## Purchase status task

- Add fixed-value provider status options (`ISSUED`, `SIGNED`, `COMPLETED`, `ĐÃ PHÁT HÀNH`) to the purchase invoice entry UI when that UI exists.
- If no purchase invoice status control exists in the current HTML, expose the status update as part of the go-live remediation form and do not mutate past-year rows.

## Verification

- Run the focused ERP module tests.
- Run accounting/tax test selectors.
- Verify opening totals block reconciliation when unequal.
- Verify prior-year purchase invoices are excluded.
- Verify header repair only initializes empty sheets.
- Verify backup copy records contain copy URL and success status.
