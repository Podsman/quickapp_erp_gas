# Mobile Lounge POS Table Workflow

## Context

The Lounge POS currently renders a table ribbon, quick-pick products, category
filters, and the cart in one screen. Its 18 table records and orders live only
in browser memory, so it cannot reliably distinguish a table opened by another
account. The requested mobile workflow needs shared ownership and a focused
order-entry view. The existing desktop Lounge POS must remain unchanged.

## Design

### Mobile flow

Replace only the mobile Lounge POS presentation with two views:

1. A table list grouped by Lounge area, with the four requested status colors
   and a clear legend.
2. A selected-table POS view with three top-level tabs: **Giỏ hàng**,
   **Chức năng**, and **Danh mục**. The categories tab lists menu items with
   search and pagination and reuses the existing product catalog and add-to-cart
   behavior. The cart tab contains order lines, quantities, notes, discount,
   tax, and totals. The functions tab contains the existing print and transfer
   actions plus an explicit **Kết thúc bàn** action that releases a paid or
   cancelled table after confirmation.

The table view can be revisited without losing an active order. An owner may
resume their own table. A table owned by another account is visible read-only;
its order cannot be changed by a non-owner. Printing a draft bill marks the
table as draft-printed (green), keeps its order, and allows its owner to resume
editing. Ending the table clears the order and releases ownership. Leaving a
newly claimed table without adding items releases that empty claim.

### Shared table state

Persist table ownership and order state on the server, scoped to the
authenticated user's authorized store and the existing Lounge table code.
Introduce a `LoungePOSTables` sheet with validated headers and one current
record per store/table, including status, owner username/display name, order
JSON, draft-print time, and revision. Use the existing authenticated actor
resolution and a script lock for atomic claim and mutation operations. The
server, not browser-supplied identity fields, determines the owner and
authorized store. A claim conflict returns an explicit result and refreshes the
table list instead of opening the table.

The mobile client loads shared state when entering the table list and refreshes
while that list is visible, plus when returning to it. Only the owner may save,
print a draft for, or release an active table. Desktop behavior and its
in-memory table flow remain unchanged.

### Status mapping

- Gray: available, with no owner or active order.
- Red: active table owned by the current account.
- Yellow: active table owned by another account; read-only.
- Green: draft bill printed; the owner may resume, other accounts remain
  read-only.

Draft-printed status takes precedence over owner color while retaining owner
metadata for access checks.

## Error handling and compatibility

Surface authentication, network, schema, and claim-conflict errors in the
existing notification pattern. Do not silently fall back to local-only shared
state. If shared state cannot be loaded, keep table mutations disabled until a
successful refresh. Preserve existing desktop rendering and POS item, price,
discount, tax, print, and Retail POS transfer logic.

## Verification

Add focused backend tests for atomic claims, ownership checks, draft printing,
release, and store isolation. Add client tests for status colors, area grouping,
the three tabs, item search/pagination, and read-only access. Run relevant
Lounge/mobile tests, backend tests, the GAS bundle build, and `git diff --check`.
