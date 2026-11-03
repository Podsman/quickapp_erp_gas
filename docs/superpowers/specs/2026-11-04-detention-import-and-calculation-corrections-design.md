# Detention Import and Calculation Corrections

## Scope

Correct Detention imports and report calculations against the AGM Stock
Detention workbooks. Support both transaction-level In-Store Sales and
store-by-SKU matrix sales files, preserve the MTC Current/3-day/7-day rules,
and ensure the Clear Cache action removes every Detention-imported dataset.

## Decisions

- Recognize `Retail Store ID` as the transaction store column and keep the
  existing store normalization. When a posting-status column exists, accept
  only `Posted` transactions. A successful new Sale import replaces the prior
  Sale source dataset instead of merging unrelated prior uploads.
- The report has an explicit stock snapshot date. Infer its initial value from
  the On-hand workbook/sheet date when possible; allow an override. The sales
  window ends on the day before the stock snapshot, matching the Oct 30 stock
  snapshot and Oct 27–29 MTC 3-day period.
- Use source coverage bounds when the workbook provides them; otherwise infer
  observed transaction bounds and visibly warn that zero-transaction days
  cannot be verified. Do not treat dates outside verified coverage as zero
  sales. A 3- or 7-day rule is unavailable if its complete required period is
  not covered.
- Keep physical On-hand and Sale quantities separate. On-hand drives physical
  stock, minimum-stock comparisons, statuses, and KPIs. Sale feeds only the
  rule-specific or average-sales calculations. Any combined SOH+Sale figure is
  informational and must not affect pass/fail.
- For MTC Current rule, preserve the documented exception that positive
  On-hand can count when monthly sales are zero. For 3-/7-day rules, use the
  corresponding verified sales period when available; if no Sale source was
  imported, retain the On-hand-only unit-floor fallback. Missing/incomplete
  sales data must be reported as unavailable, not as zero.
- For matrix sales, parse every recognized store quantity and its associated
  unit/revenue columns. Do not invent dates, extra stores, or dated MTC
  coverage; label aggregate-only limitations in the report.
- Clear Cache removes Detention source imports, derived report rows, IndexedDB
  chunks/manifests and metadata (including imported custom master data),
  Detention browser keys, and visible upload state. It must not remove shared
  application configuration or general product caches.

## Data flow and errors

Parse and validate a workbook completely before replacing the current dataset.
Show a specific error and preserve existing imported data if parsing fails.
Build On-hand and Sale aggregates independently by normalized store and
product/mapping codes, then construct report rows with explicit source values,
period coverage, and availability. Generated reports and exports use the same
physical On-hand inputs for status and KPI decisions.

Clear Cache empties in-memory state and all Detention IndexedDB stores and
metadata, removes Detention-specific legacy storage, resets file inputs and
badges, and refreshes the report. Surface storage-clear failures rather than
showing success.

## Verification

Add regression tests using the real transaction and matrix header shapes,
including store normalization, Posted filtering, replacement semantics, and
failed-import preservation. Test stock snapshot cutoff, complete/incomplete
3-/7-day windows, zero-sale behavior for each MTC rule, and proof that Sale
does not inflate stock/KPI values. Verify Clear Cache removes all imported and
derived in-memory and persisted Detention data while preserving unrelated
application storage. Run the targeted Detention tests.
