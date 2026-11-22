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

## Approaches considered

1. **Read-only preflight with explicit remediation data (recommended).** Keep preflight read-only and make every check resolve headers by name, classify reconciliation values consistently, and report exact missing records.
2. **Automatic seeding and reconciliation.** This could make preflight appear ready while creating invented financial data. It is rejected.
3. **UI-only suppression.** Hiding blocked checks does not make the workbook safe for go-live. It is rejected.

## Design

### Schema checks

- Compare the complete registry contract, including missing sheets, missing headers, duplicate headers, extra headers, and positional mismatches.
- Preserve exact header names and do not add or rewrite data.
- Return a bounded list of affected sheets and expected/actual headers.

### Financial and reconciliation checks

- Resolve sheet columns by canonical header names rather than assumptions in preflight-specific code.
- Accept only the existing explicit reconciliation values (`TRUE`, `1`, `YES`, and `ĐÃ ĐỐI SOÁT`) for reconciled status.
- For account mappings, consider a mapping active only when `Active` is explicitly true; treat blank, false, inactive, disabled, suspended, and cancelled values as inactive.
- Opening balances must exist for every required account at the requested year and `ALL`, with reconciled status true.
- VAT carry-forward must exist for the requested year and reconciliation status true. Resolve `FiscalYear`, `Period`, `TaxType`, and `Reconciled` by header.

### Purchase invoice provider checks

- Only rows with a non-blank invoice number are invoice entries.
- Require invoice date and a recognized provider-confirmed status for those entries.
- Missing provider status and unrecognized status remain blocked.
- Preserve provider status detail in preflight output without exposing unrelated invoice data.

### Backup checks

- Count only successful backup rows with a non-blank workbook URL and a recognized success status.
- Keep `systemCreateBackup` as the only successful production snapshot action.
- Do not convert local snapshots or exported files into a workbook success record.

## Verification

- Add fixture tests for exact-ready and exact-blocked states.
- Cover active/inactive account mappings, reconciled/unreconciled openings and VAT carry-forward, purchase provider status, missing/duplicate headers, and successful backup records.
- Run the focused ERP module suite and the relevant accounting/tax suites.
- Leave external workbook/provider values untouched.
