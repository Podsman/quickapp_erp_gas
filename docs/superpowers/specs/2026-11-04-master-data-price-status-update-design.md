# Master Data Price and Purchasing Status Update

## Goal

Add a configuration workflow for an administrator or developer to upload a new
Master Data workbook and update product prices and purchasing status in the
configured Master Data sheet. Avoid unnecessary writes by leaving products
unchanged when all incoming values match the current values.

## Scope and input

- Add an XLSX upload area to the settings database configuration tab.
- Read the `Export` worksheet when present; otherwise read the first worksheet.
- Resolve input and target columns by normalized header names, not fixed column
  positions.
- Require `Product ID`, `Hanoi Sales Price`, `Hanoi Sales Price Exclude Vat`,
  `Hcm Sales Price`, `Hcm Sales Price Exclude Vat`, and `Purchasing Status`.
- Use `Product ID` as the product identity key.
- Use the full source row, aligned by header, when appending a new product to the
  end of the Master Data sheet.

## Update behavior

- For products already in the target sheet, update only these five fields:
  Hanoi price including VAT, Hanoi price excluding VAT, HCM price including
  VAT, HCM price excluding VAT, and Purchasing Status.
- Skip blank incoming values for existing products, preserving current values.
- Compare values before writing; if all five values are unchanged, do not write
  that product's row or cells.
- Do not delete target products that are absent from the uploaded file.
- For a previously unseen Product ID, append its complete input row to the
  bottom of the target sheet, mapping source fields to target columns by header.
- Reject malformed workbooks, missing required headers, empty IDs, or duplicate
  Product IDs before making any changes.

## Architecture and flow

1. The settings UI checks the existing Admin/Developer authorization before
   showing or enabling the upload workflow.
2. The browser reads the XLSX using the already-loaded SheetJS library and
   validates that the workbook contains usable headers and product rows.
3. The browser sends the relevant records to a server-side Apps Script
   operation. The server independently checks Admin/Developer authorization,
   resolves the configured Master Data spreadsheet/sheet, validates the
   required headers and incoming IDs, and acquires a script lock.
4. The server reads current product IDs and the five update fields in bulk,
   compares incoming values, writes only changed fields, appends complete rows
   for new products, and releases the lock.
5. The UI displays explicit success or failure feedback, including counts for
   changed products, unchanged products, and newly appended products.

The backend must not report success when the destination sheet cannot be
resolved, authorization fails, validation fails, or a write fails.

## Performance and safety

- Use bulk reads and write changed cells/ranges in batches rather than issuing
  per-cell spreadsheet service calls.
- Keep unchanged products out of write ranges.
- Validate the entire input before the first write so basic format errors do
  not produce partial updates.
- Use a script lock to prevent concurrent uploads from racing.
- Preserve existing data outside the five selected fields; new rows retain all
  available source fields aligned to the destination headers.

## Testing

- Backend tests cover authorization, header validation, duplicate/empty IDs,
  unchanged products, individual changed fields, blank-value preservation,
  new-row append mapping, and no deletion of absent products.
- UI tests cover XLSX selection/parsing, progress/disabled state, success and
  error feedback, and access restrictions.
- Run the focused Node test files for this workflow and the repository's
  standard relevant checks.

## Assumptions

- Uploads are XLSX files using the current Master Data-style header names.
- Blank cells in the five update fields mean “leave the existing value
  unchanged.”
- A new product is appended as a complete row from the uploaded workbook, not
  merely as the five update fields.
