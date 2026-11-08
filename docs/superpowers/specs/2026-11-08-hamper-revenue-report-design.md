# Hamper Revenue Report Design

## Goal

Remove fabricated values from the Festive Hamper revenue report, show the real customer-entered sales orders, and make the full-screen summary and detail tables easier to inspect without a workspace footer consuming screen space.

## Authoritative data source

The report includes customer Hamper orders from the `FESTIVE_ORDERS` ledger, loaded through the existing authorized `getFestiveOrders` path in `getFestiveWarehouseAnalytics`. These are customer contracts/sales orders and are distinct from warehouse import/export vouchers and Movement Journal records. Imports and movements must never contribute to order counts, Hamper quantities, deposits, balances, or sales totals.

Keep the existing warehouse authorization, selected-warehouse behavior, report date range, and status normalization. Include real orders in their respective status groups, including cancelled orders as a separately identified group; do not reinterpret a warehouse movement as an order or treat a failed data request as an empty successful result. Continue using the order's persisted net amount (with the existing line-price fallback for legacy orders) and deposit fields.

## Real data and empty/error behavior

Delete the hard-coded sample order list and the client-side fallback report generator. Render only the `hamperRevenueByStatus` payload returned by the analytics API. A valid response with zero orders renders zero-valued summary cards, no status rows, and an explicit empty detail-table state. A failed request or a malformed/missing report payload displays the existing localized error state and must not fabricate orders or show a success-shaped empty report.

## Full-screen report presentation

Retain the summary KPI cards and improve use of the fullscreen viewport by removing the Festive workspace's trailing access-note footer and avoiding nested scroll areas that constrain the order table. Keep the report header, warehouse/date filters, search, CSV export, and sticky table headings available. Use clear column spacing, alignment, status badges, readable row contrast, and the remaining screen height for the order table and selected-order detail.

## Authorized warehouse selector and order drilldown

The analytics warehouse selector must show the authorized warehouse options even if the workspace dashboard request has not completed yet. Include the authorized warehouse list in the protected analytics response and populate the selector from that response; never infer permissions from client-side order contents. Keep the ALL option scoped to the current user's authorized warehouses.

For `HAMPER_REVENUE_STATUS`, retain the KPI strip but replace the status-group rollup and all-orders detail table with one searchable order-summary table. Show customer order number, customer, warehouse, order amount, deposit, outstanding balance, and status. Paginate the summary client-side, 10 orders per page, and reset to the first page when search or warehouse/date filters change. Clicking a row selects that order and shows a separate detail table below it with only that order's actual FESTIVE_ORDERS line items and their quantities/prices/totals. Selecting another order replaces the displayed detail; no detail is selected initially. Empty and request-error states remain explicit.

Do not introduce a separate report endpoint or fetch warehouse voucher/Movement Journal data. The authorized orders and their line items continue to come from the existing FESTIVE_ORDERS path.

## Validation

Extend the Festive UI tests to assert that an empty authoritative report renders no sample orders and explicit empty states; authorized warehouse options populate from the analytics response; real API orders render in the paginated summary; selecting an order shows only that order's line items; search/page/filter behavior works; malformed or failed analytics responses stay errors; and report values remain safely escaped. Extend or preserve backend checks showing the `HAMPER_REVENUE_STATUS` report and its line items are derived from authorized `FESTIVE_ORDERS` data, with no warehouse voucher or Movement Journal data source. Run the targeted Festive UI and ERP backend tests.
