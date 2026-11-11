# Commercial Quotation Print Layout

## Context

The quotation Excel export and A4 PDF/print view are rendered independently.
Their customer/company blocks differ in order and content, customer labels can
run together when values are empty, and the PDF's current page margins allow
the browser's print date/time and document title to appear above the quote.
The quotation heading and Vietnamese text also need a consistent font stack
that renders correctly in both output formats.

The implemented quotation renderers are `downloadExcel()` and
`renderA4Page()` in `js_module_print.html`. `modal_pos.html` supplies customer
input values, while `exportQuoteExcel()` in `js_module_pos.html` is currently a
placeholder rather than the active quotation export.

## Design

Use one normalized quotation-header data object and shared formatting rules
for Excel and PDF. Keep the output renderers format-specific, but derive their
customer, store, date, and legal-entity values from the same data:

- Customer name defaults to `Khách lẻ`.
- Date uses `dd/MM/yyyy`.
- Customer phone and email are optional.
- The current account store address is used for the store address; company
  name, branch name, hotline, and MST remain sourced from the existing store
  and legal configuration.
- Member/card reference is not included in the exported quotation.

Render both outputs with the same commercial structure:

1. Centered quotation title.
2. Customer information panel on the left.
3. Company/store information panel on the right, with legal name, branch,
   account address, hotline, and MST.
4. Quotation item tables, discount/total summary, and existing footer.

Use a Vietnamese-safe font stack (`Arial`, `Tahoma`, `sans-serif`) for the PDF
print stylesheet and set the matching Excel font on headings and cells. Use
consistent emphasis, spacing, labels, and date formatting. Customer labels
must be `Ngày`, `Khách hàng`, `SĐT`, and `Email`, with each value separated
clearly from its label. Omit optional phone/email rows when empty; never render
blank labels or a `Member` row.

For browser PDF printing, remove browser-generated page headers and footers
(including print timestamp and `Bao_Gia_...` at the page edge) while keeping
the quote content inside a deliberate printable padding area. Retain a useful
PDF save name such as `Bao_Gia_<customer>` where the browser supports document
titles independently from printed headers.

## Scope and compatibility

- Preserve quote item calculations, VAT display, discounts, totals, and image
  appendices.
- Preserve the current account-address requirement and its explicit missing
  address error; do not fall back to the general VAT address.
- Do not change the customer input modal's stored fields or POS receipt layout.
- Avoid editing `js_module_pos.html` or `modal_pos.html` unless an active quote
  path or a directly related customer-input label is found there during
  implementation; the active export and print paths are in
  `js_module_print.html`.
- Do not deploy the Apps Script app.

## Verification

Add focused tests for the normalized quote data and verify:

1. Excel and PDF show the same customer/store fields, labels, ordering, and
   date format.
2. Vietnamese text in the title and labels renders with the intended font
   stack.
3. Blank phone/email and member reference are omitted.
4. PDF output does not contain browser date/time/title page headers and still
   has printable content padding.
5. Account address, company name, hotline, and MST remain intact.

Run the relevant quotation export/print tests, browser print smoke tests, and
`git diff --check`.
