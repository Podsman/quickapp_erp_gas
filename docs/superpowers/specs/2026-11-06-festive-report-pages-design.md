# Festive Report Pages Design

## Goal

Replace the single Festive analytics view that displays every report table at once with an ERP-style report center. Users select a report card and see a dedicated detail screen for that report.

## Report center

The overview contains six localized report cards: current inventory, revenue by warehouse, orders with shortages, components to replenish for open Hamper orders, sales-based min/max and reorder suggestions, and top-selling products. Cards are keyboard accessible and use the existing Festive workspace visual style.

## Detail screens and data

Selecting a card switches the analytics modal from the overview to one report detail screen. The detail screen has a report-specific title, warehouse/date filters where relevant, a back-to-reports action, loading/error/empty states, and a table containing only that report's data. Changing a filter reloads the selected report. Existing authorization is enforced by the backend on every request.

The analytics API accepts a report type and returns only the requested report's dataset. It reads current inventory for inventory and min/max reports, Hamper orders for sales and top-product reports, and orders plus current stock and warehouse-specific BOM data for shortage/replenishment reports. Revenue uses persisted net order amounts and sold statuses; legacy orders without amounts remain counted separately. Labels and dynamic status messages are supported in Vietnamese, English, and French.

## Validation

Test that the report overview cards navigate to distinct detail views, returning restores the overview, filters request the selected report type, each API response includes only its report dataset, warehouse access is enforced, and all report UI translations resolve in all supported languages. Run the existing Festive UI, ERP backend, and localization test suites.
