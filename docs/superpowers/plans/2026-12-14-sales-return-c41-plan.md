# Sales Return C41-HD Implementation Plan

## 1. Backend data model

- Add `SalesReturnLines` to `SALES_SHEETS_`.
- Keep existing `SalesReturns` columns unchanged for compatibility.
- Append supported extended fields without reordering existing header columns.
- Add server helpers for customer lookup, origin lookup, product lookup, detail lookup, and save locking.

## 2. Customer and origin lookup

- Add a customer-code lookup endpoint backed by `Partners`.
- Auto-fill tax ID, address, contact, phone, email, credit/debt values.
- Add origin lookup backed by `SalesOrders` and `SalesOrderLines`.
- Resolve sold quantity and original discount/VAT/total snapshots.

## 3. Product and line handling

- Replace barcode fake data with backend lookup in Apps Script mode.
- Require origin-linked or master-data-backed item codes.
- Keep origin-linked prices and VAT read-only.
- Recalculate totals server-side; reject invalid, over-return, or missing-line quantities.

## 4. Persistent save

- Add or update `SalesReturns` header.
- Insert item rows into `SalesReturnLines`.
- Generate server-side return numbers and idempotency keys.
- Use script locking and structured errors.
- Remove local-storage success behavior in backend mode.

## 5. C41-HD print

- Add saved-detail lookup for list print actions.
- Print an A4 RETURN NOTE/C41-HD layout with customer, origin, item table, totals, in words, and signatures.
- Use persisted values rather than unsaved form values.

## 6. Validation

- Add focused UI/backend tests for customer lookup, origin lookup, product lookup, persistence, over-return, idempotency, and print payload.
- Run targeted Node tests, `git diff --check`, and GAS build if available.
