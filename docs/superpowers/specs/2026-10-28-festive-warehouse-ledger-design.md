# Festive Warehouse Ledger Design

**Date:** 2026-10-28
**Status:** Approved for specification; awaiting user review
**Scope:** Festive inventory storage, warehouse access, and cross-profile transfers

## Context

Festive warehouse identifiers are configured in `Config_Warehouse` alongside
their owning branch, for example `RGSTBP` → `RGSTBP_FESTIVE` and `RGSHN` →
`RGSHN_FESTIVE`. Warehouse voucher lifecycle records are stored in
`WarehouseVouchers`, `WarehouseVoucherLines`, `WarehouseVoucherOperations`,
and `WarehouseVoucherAudit`; inventory ledger rows currently use the shared
`WarehouseLog`.

The warehouse voucher API validates that the voucher sheets and ledger metadata
have been initialized. The reported UI error is raised when those required
schemas are missing. Additionally, voucher transfers currently reject a
regular-to-Festive transfer, and Festive inventory readers still depend on the
shared ledger.

## Goals

- Store inventory movements for every configured Festive warehouse in a new
  `FestiveWarehouseLog` sheet.
- Keep regular warehouse movements in `WarehouseLog`.
- Let accounts authorized for a branch use its configured Festive warehouse
  without duplicating or rewriting the account's branch grants.
- Support a single warehouse transfer voucher (TFO) between regular and
  Festive warehouses, including transfers in either direction.
- Preserve existing warehouse voucher lifecycle, idempotency, audit, and
  recovery behavior.
- Migrate existing Festive ledger rows without losing or duplicating history.
- Make setup repeatable and report schema or migration failures explicitly.

## Non-goals

- Move voucher headers, voucher lines, operations, or audit records to separate
  Festive lifecycle sheets.
- Change role assignments, branch grants, product master data, or unrelated
  warehouse business rules.
- Integrate with an external Dynamics 365 Finance & Operations service. “TFO”
  here means the existing warehouse transfer voucher flow.
- Remove, rewrite, or merge non-Festive rows in `WarehouseLog`.

## Data model

`FestiveWarehouseLog` will use the same ordered columns as `WarehouseLog`:

1. The 13 existing business columns from `PURCHASE_SHEETS_.warehouse.headers`.
2. `VoucherId`, `OperationId`, and `LedgerLineId`, in that order.

Schema setup validates both ledgers. It creates and initializes the Festive
sheet if missing, and rejects an existing sheet with incompatible headers. The
voucher lifecycle sheets remain shared and continue to be the canonical record
for every voucher, regardless of which ledger receives its postings.

## Authorization

Authorization continues to derive Festive access from the existing
`Config_Warehouse` mapping. A user with access to `RGSTBP` is authorized for
`RGSTBP_FESTIVE`; a user with access to `RGSHN` is authorized for
`RGSHN_FESTIVE`. A grant to one parent branch does not authorize another
branch's Festive warehouse. Every read, save, transfer endpoint, and recovery
retry rechecks the actor's current access to the relevant warehouse code.

## Posting and transfer flow

All voucher posting writes route by the resolved warehouse:

- A regular warehouse posting writes to `WarehouseLog`.
- A Festive warehouse posting writes to `FestiveWarehouseLog`.
- A transfer writes `TRANSFER_OUT` to the source warehouse's ledger and
  `TRANSFER_IN` to the destination warehouse's ledger. The two rows retain the
  same voucher ID and operation ID, with distinct expected ledger-line IDs.

The transfer is one voucher and one idempotent operation, including when its
two rows land in different sheets. Recovery checks the expected row in each
target ledger, appends only missing rows, and reports success only after both
ledgers are verified. The regular warehouse management UI will offer
authorized Festive warehouses as transfer sources and destinations.

## Legacy data migration

`setupWarehouseVoucherBackend` is the administrator entry point for initializing
the voucher schema and the Festive ledger. During setup, rows in `WarehouseLog`
whose branch matches a configured Festive warehouse are moved to
`FestiveWarehouseLog`; other rows remain unchanged.

Migration runs under the existing script lock and is retryable:

1. Validate both ledger schemas and resolve the current Festive mappings.
2. Preserve existing ledger-line IDs. For legacy Festive rows without one,
   write a reserved `MIGRATED:` ledger-line ID into the source row before
   copying it. Do not overwrite any existing voucher or operation metadata.
3. Copy only rows whose ledger-line ID is not yet present in the Festive
   ledger.
4. Verify each migrated row against its source content and verify each ID is
   present exactly once in the Festive ledger.
5. Delete source rows only after verification, in reverse row order.

If a write or verification fails, setup returns a failure result and leaves
unverified source data intact. A subsequent setup run uses the persisted IDs to
resume without appending duplicates. Migration must not silently skip a row
with duplicate or conflicting ledger metadata.

## Read and write surfaces

Inventory and ledger consumers select the Festive sheet for a specific
Festive warehouse and the regular sheet for a regular warehouse. Queries for
all warehouses combine the ledgers and filter rows using the same current
warehouse authorization mapping. This applies to voucher posting and recovery,
inventory balances, stocktake snapshots, warehouse voucher lists and history,
Festive dashboards and hamper assembly, and other existing consumers of
`WarehouseLog`.

Legacy direct write paths must use the same routing rule or continue to reject
unsupported mutations through the voucher workflow; they must never write new
Festive movements back into `WarehouseLog`.

## Error handling

- Setup remains restricted to global administrators and may safely be rerun.
- Missing or incompatible headers return an explicit schema error.
- Missing or ambiguous Festive mappings fail closed; regular warehouse
  operations remain available when they do not depend on Festive mappings.
- A transfer with an unauthorized source or destination is rejected before
  posting.
- Partial multi-ledger writes leave the voucher in the existing recovery
  state; they are not reported as successfully posted.
- Migration only removes a source row after the destination copy has been
  verified.

## Validation

Automated tests will cover:

- Creation and validation of `FestiveWarehouseLog` and repeatable setup.
- Migration of regular and Festive rows, including retries, duplicate-like
  entries, and partial copy/delete failures.
- Festive import posting and inventory reads using the new sheet.
- Regular-to-Festive and Festive-to-regular transfer postings, idempotency, and
  recovery when either ledger write is incomplete.
- Parent-branch access to its Festive warehouse and denial across unrelated
  branches.
- Regular warehouse behavior remaining on `WarehouseLog`.
- Existing warehouse voucher lifecycle, inventory, and UI tests.
