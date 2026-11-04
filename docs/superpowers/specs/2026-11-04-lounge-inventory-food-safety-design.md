# Lounge Inventory and Movement Export Design

## Goal

Replace the Lounge Movement screen's quick-switch navigation with actions for
requesting inventory intake and exporting a Movement CSV. The inventory action
opens a view-pos-style workspace backed by the `FoodSafetyLog` sheet.

## User experience

- Keep the Movement Lounge screen and its existing inventory table context.
- Replace the quick-switch pills in the Lounge sub-navigation with a
  "Yêu Cầu Nhập Kho Nguyên Liệu" action beside the Movement CSV action.
- The new inventory workspace follows view-pos's shell and table visual
  patterns, without carrying over unrelated POS checkout workflows.
- Show a date range and authorized warehouse selector, a paginated table of
  matching `FoodSafetyLog` rows, and per-row edit/delete actions.
- Make loading, empty, and error states explicit. After a successful edit or
  delete, reload the current page.
- Movement CSV opens a compact configuration dialog for export date,
  warehouse, reason (Dim_7), receiver, creator, and notes before downloading.

## Data and authorization

- Read original `FoodSafetyLog` records, not derived or synthetic inventory
  balances. Preserve the sheet's 12-column row shape.
- Filter by selected date range and warehouse on the server. Return only rows
  from stores authorized for the current actor.
- Use bounded server-side pagination with a stable sheet-row identifier.
- Every list, update, and delete request requires a valid session token.
  Update/delete must resolve the target row's store and authorize it again on
  the server; never trust a client-provided warehouse as proof of access.
- Reject invalid dates, page sizes, row identifiers, and updates with an
  explicit error response.

## CSV export

- Use the export date, warehouse, and Dim_7 reason configured for this export.
- Keep Dynamics 365's existing CSV headers, separator, UTF-8 BOM, and negative
  quantity convention.
- Export every row currently matching the selected warehouse/date filters,
  not only the visible page.
- Do not change unrelated Movement line-entry behavior.

## Implementation boundaries

- Extend the existing Lounge Movement markup/controller for the new action and
  workspace.
- Add narrowly scoped backend functions for paginated list, row update, and row
  delete; reuse existing session and warehouse authorization helpers.
- Reuse existing Movement warehouse/reason configuration and CSV serialization
  patterns, adding a confirmation dialog instead of exporting immediately.
- Add regression tests for authorization, pagination/filtering, row mutation,
  and complete filtered CSV output while retaining existing Movement tests.

## Verification

Run focused FoodSafetyLog, Movement, and Lounge UI/backend tests. Confirm the
existing user access and Movement behavior tests remain green.
