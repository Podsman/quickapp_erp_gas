# Mobile and Web Quote/POS Scanning

## Context

The desktop quick-quotation workspace in `view_pos.html` already has a
barcode input and a camera action. The mobile POS cart in `layout_mobile.html`
has an inline search field and a scan action, but the action uses a barcode
icon and the mobile search handler does not restore focus after adding an item.
The shared `handleBatchScan()` path in `js_module_pos.html` currently clears
and blurs its search inputs after successful scans, which interrupts repeated
scanner use.

The desktop quotation item table in `view_pos.html` relies on automatic table
layout while many columns have width hints. At narrower effective viewport
widths (including browser zoom), the product-name column can become too narrow
and wrap names excessively.

## Design

Keep POS/quotation product lookup and cart behavior in the existing POS
handlers. Use Movement's camera-scanner interaction as a reference, without
sharing or refactoring its product-processing logic.

- Keep the existing desktop camera control and the mobile inline scan control;
  do not add duplicate search bars or scanner overlays.
- Make the mobile scan action visibly indicate camera scanning.
- On a successful camera decode, close and clean up the camera, then send the
  decoded value through the existing `handleBatchScan()` path so normal
  barcode, SKU, scale-barcode, and weight-quantity behavior remains unchanged.
- After manual barcode submission or camera scanning, clear and focus the
  active scan/search input so a following scan can be entered without another
  tap. Apply this only while the corresponding POS/quotation workspace is
  active. Do not steal focus from quantity dialogs, other modals, or unrelated
  form controls; weight-product flows return focus after their dialog closes.
- Give the desktop quotation table explicit, stable widths for its other
  columns and let the product-name column use remaining space with a sensible
  minimum. Keep the table horizontally scrollable when the available width is
  insufficient, rather than compressing the product name at common zoom
  levels.

## Error handling and compatibility

Preserve existing scanner permission and camera-start error handling, and
ensure camera resources are stopped on both successful decode and failure.
Unknown product codes must continue to show the existing not-found feedback.
Do not change product matching, pricing, VAT, cart insertion, quote printing,
or the Movement scanner's behavior.

## Verification

Add focused coverage for manual and camera scan completion restoring focus,
mobile search/camera wiring, and weight-dialog focus ordering. Verify the
desktop quote table keeps a readable product-name width and scrolls rather
than collapsing its columns at representative viewport widths. Run the
relevant POS/mobile tests and `git diff --check`.
