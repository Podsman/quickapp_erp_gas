# Released Product edit prefill design

## Context

The Released Product edit form is populated from the product row already loaded in
the dashboard. Supplier and category lookup lists load asynchronously. If the
supplier dropdown is rebuilt after the form is populated, its selected value can
be lost. Category selections also depend on matching the stored category values
to the loaded hierarchical category list.

## Goal

When editing an existing product, keep its saved supplier and category values
visible and intact regardless of whether reference lists load before or after
the form opens. Enrich supplier fields from the supplier master when a matching
supplier becomes available.

## Design

Use the existing product record as the source of truth for the edit form:

- Capture the product's supplier ID, supplier name, group, contact, and phone
  before populating the form.
- Rebuild the supplier dropdown without losing the selected supplier ID. When a
  matching supplier master record is available, fill its available details;
  otherwise retain the values already stored on the product.
- Capture all eight saved category values before rendering category options.
  When the reference list becomes available, restore the matching hierarchical
  selections. Rebuilding the dropdowns must not replace stored values with
  blanks merely because the list has not loaded yet.
- Keep saved category values available as the fallback when an edit form is
  opened before categories have loaded. A user changing a category still follows
  the existing parent/child hierarchy.
- Preserve the current save contract and required-field validation. Do not
  change new-product behavior, backend storage format, or unrelated form fields.

## Alternatives considered

1. Delay opening the edit form until all lookup lists finish loading. This avoids
   the race but adds a blocking wait and does not protect stored values when a
   lookup entry is absent.
2. Keep the product's saved values as the form source and reconcile them with
   lookups when those arrive. This is recommended: it is localized to the
   existing edit flow and avoids treating a temporary lookup miss as missing
   product data.
3. Add a backend request for each product's full details. This could recover
   fields absent from the current product list but requires a wider API and
   additional server calls, so it is not needed for this fix.

## Error handling and compatibility

Lookup failures must not clear the edit form's existing supplier or categories.
Existing lookup failure notifications and save validation remain in place.
New-product forms continue to initialize with empty supplier and category
selections.

## Verification

Verify editing with lookup lists already loaded and with lists resolving after
the edit form is populated. In both orders, confirm the stored supplier ID/name
and all eight stored category values remain selected. Also verify that a missing
supplier master match retains the product's saved supplier fields, a matching
supplier enriches its available details, and changing a category still updates
dependent levels. Confirm create-new behavior and save payload compatibility are
unchanged.
