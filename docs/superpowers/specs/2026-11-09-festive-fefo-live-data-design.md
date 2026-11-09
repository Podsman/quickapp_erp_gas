# Festive FEFO Live Data and Voucher Integration

**Date:** 2026-11-09
**Status:** Approved for implementation

## Goal

Replace the sample data in the Festive order FEFO screen with authorized,
current system data. Use the existing order, released-product, supplier, and
expiry-batch sources; preserve the standard warehouse voucher workflow; display
the FEFO screen edge-to-edge without a “Toàn Màn Hình” title badge.

## Data sources and flow

- Load orders for the selected authorized Festive warehouse from
  `FESTIVE_ORDERS`.
- Resolve product code, name, unit, vendor code, and vendor name from the
  released-products master and supplier master. Order-line values are only
  fallbacks when the master has no matching record.
- Load lot, expiry, and current lot quantity from `FEFO_Inventory`, restricted
  to the selected warehouse and actor's existing warehouse permissions.
- Exclude inactive, expired, and depleted lots from automatic allocation. Sort
  remaining lots by expiry date, then allocate each order line in FEFO order.
  Leave a visible shortage when available lots cannot satisfy the order.
- Keep loading, empty, and error states distinct; never substitute sample data
  when a request fails or returns no records.

## Voucher and lot accounting

The existing export-voucher flow remains the only way to post warehouse stock.
FEFO allocations travel with the corresponding voucher lines as validated
metadata, while the visible line note identifies the lot(s) and order. The
voucher backend validates that the referenced lots belong to the source
warehouse and product, and that allocated quantities do not exceed availability.

An append-only `FEFO_Allocations` ledger records allocations by voucher and lot
as the voucher enters posting, reserving quantity against concurrent exports.
A lot's usable quantity is its recorded `FEFO_Inventory` quantity less posted
allocations and active posting-recovery reservations. A reservation is consumed
only when the voucher reaches `POSTED`; replay/recovery reuses the same
voucher/lot records. Reversing a posted voucher releases its allocation. Draft
and cancelled vouchers do not consume or reserve lot quantity.

## UI

The FEFO modal fills the viewport at all screen sizes. The title contains no
fullscreen badge. The table shows product and supplier identifiers/names,
requested quantity, lot, expiry, available quantity, allocation, and date
status. Selecting another order or refreshing reloads authorized source data.
Creating the export voucher carries the selected warehouse, order context, and
lot allocations into the existing warehouse voucher form.

## Error handling and security

- Revalidate warehouse authorization on server reads and voucher posting.
- Fail explicitly if required master data or FEFO schema cannot be read.
- Escape all source text rendered into HTML.
- Reject stale or over-allocated lots at posting time; show the API error instead
  of reporting a successful export.
- Keep the allocation ledger append-only and only count allocations for vouchers
  whose canonical status is `POSTED`.

## Validation

- Client tests cover loading real orders and batches, product/vendor enrichment,
  empty/error responses without samples, FEFO order, and full-screen markup.
- Backend tests cover authorization, lot/product/warehouse validation,
  availability and shortage conflicts, posted-only consumption, and
  idempotent posting recovery.
- Run the Festive UI and warehouse-voucher backend test files.
