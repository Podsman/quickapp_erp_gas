# Hamper Revenue Report Design

## Goal

Remove fabricated values from the Festive Hamper revenue report, show the real customer-entered sales orders, and make the full-screen summary and detail tables easier to inspect without a workspace footer consuming screen space.

## Authoritative data source

The report includes customer Hamper orders from the `FESTIVE_ORDERS` ledger, loaded through the existing authorized `getFestiveOrders` path in `getFestiveWarehouseAnalytics`. These are customer contracts/sales orders and are distinct from warehouse import/export vouchers and Movement Journal records. Imports and movements must never contribute to order counts, Hamper quantities, deposits, balances, or sales totals.

Keep the existing warehouse authorization, selected-warehouse behavior, report date range, and status normalization. Include real orders in their respective status groups, including cancelled orders as a separately identified group; do not reinterpret a warehouse movement as an order or treat a failed data request as an empty successful result. Continue using the order's persisted net amount (with the existing line-price fallback for legacy orders) and deposit fields.

## Real data and empty/error behavior

Delete the hard-coded sample order list and the client-side fallback report generator. Render only the `hamperRevenueByStatus` payload returned by the analytics API. A valid response with zero orders renders zero-valued summary cards, no status rows, and an explicit empty detail-table state. A failed request or a malformed/missing report payload displays the existing localized error state and must not fabricate orders or show a success-shaped empty report.

## Full-screen report presentation

Retain the current workflow: the revenue-by-status report shows summary KPIs, an order-status summary, and a searchable/filterable list of customer orders. Improve use of the fullscreen viewport by removing the Festive workspace's trailing access-note footer and avoiding nested scroll areas that constrain the order list. Keep the report header, filters, status controls, search, CSV export, and sticky detail-table headings available. The details table should use the remaining height and scroll independently, with clear column spacing, alignment, status badges, and readable row contrast.

## Validation

Extend the Festive UI tests to assert that an empty authoritative report renders no sample orders and explicit empty states; real API orders render in summary and details; malformed or failed analytics responses stay errors; and report values remain safely escaped. Extend or preserve backend checks showing the `HAMPER_REVENUE_STATUS` report is derived from authorized `FESTIVE_ORDERS` data, with no warehouse voucher or Movement Journal data source. Run the targeted Festive UI and ERP backend tests.
