# Purchase Vendor Directory Design

**Date:** 2026-10-26
**Status:** Implemented; local browser persistence retained for profile overrides and manually added vendors

## Goal

Populate the purchase vendor directory from supplier identifiers in the master-data
`Query result` sheet, replacing the static-only supplier directory as its source of
vendor codes and names. Provide a form-based add/edit flow and a confirmed delete
flow while preserving the generated query sheet as read-only.

## Scope

- Read `Vendor ID` and `Vendor Name` from the exact `Query result` sheet.
- Resolve columns by header first, with the known Query result fallback of AL
  (`Vendor ID`) and AM (`Vendor Name`).
- Normalize rows by trimming values, excluding blank and placeholder values such
  as `undefined`/`null`, and keeping one record per vendor ID.
- Keep the existing supplier profile fields (tax ID, address, contact, phone,
  email, bank account, group, and payment term) editable in an application form.
- Replace browser prompt-based add/edit with a validated form modal; add a
  confirmation step before delete.
- Add searchable pagination with configurable page size, and generate new
  vendor codes as the next available `NCC###` value.
- Style add/edit forms to match the purchase-order form's full-screen layout.
- Preserve current purchase-order consumers of `vendorsList` and its existing
  localStorage persistence.

## Non-goals

- Writing into `Query result`, which is generated master data.
- Introducing a new supplier database sheet or changing purchase-order APIs.
- Migrating existing purchase orders or unrelated purchase UI.

## Design

### Server read API

Add a read-only Apps Script function that reads
only the header and two supplier columns needed. Prefer case-insensitive header
matching for `Vendor ID`/`Vendor Name`, tolerate harmless surrounding whitespace,
and use columns AL/AM only when those headers are not found. Return normalized
`{ code, name }` records, de-duplicated by code, with no synthetic `UNDEFINED`
records. Return an explicit failure rather than an empty success result when the
sheet or required columns cannot be read.

### Client data flow and persistence

When the directory opens in Apps Script, request the supplier list and report
read failures visibly. Do not seed the directory with sample vendors in either
Apps Script or preview mode. Merge master code/name records with profile overrides saved
in the existing `erp_purchase_vendors` localStorage key; keep manually added
vendors there as well. An override must be keyed by a stable vendor code so a
master-data refresh does not discard contact details. Never silently present
sample vendors as a successful live-sheet result.

### Form and delete behavior

Use one reusable add/edit modal with fields for vendor code, name, tax ID,
address, contact person, phone, email, bank account, product group, and payment
term. Require code and name, reject duplicate codes, trim values, and escape
rendered values. For a master-data vendor, keep the source code stable during
editing; its name and profile fields may be overridden locally. Deleting a
master-data vendor stores a local exclusion by code; deleting a manually added
vendor removes its local record. Confirm before deletion, then refresh the
directory and purchase-order vendor selectors.

### Error handling

Keep directory loading state distinct from an empty result. Surface server read
errors and localStorage write failures. Keep the modal open with validation
feedback when a form is invalid. Do not update the UI or show success until a
save has completed.

## Validation

- Add focused tests for header-based and AL/AM fallback mapping, duplicate and
  placeholder row filtering, and explicit invalid-sheet/column behavior.
- Check the purchase UI for add/edit validation, generated codes, delete
  confirmation, stable overrides after reloading master records, escaped
  rendering, searchable pagination, and vendor select refresh.
- Run the focused purchase tests and existing purchase UI smoke check.
