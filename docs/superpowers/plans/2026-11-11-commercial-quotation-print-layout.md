# Commercial Quotation Print Layout Implementation Plan

## Goal

Make the Excel quotation and browser-printed PDF use the same customer/store
header content, Vietnamese labels, and commercial layout while preserving
quotation calculations and the signed-in account address requirement.

## Implementation steps

1. **Add shared quotation-header data**
   - Add a small formatter in `js_module_print.html` to normalize customer
     name, phone, email, date, company name, branch, signed-in account address,
     hotline, MST, and footer text.
   - Keep phone/email optional, default customer name to `Khách lẻ`, and
     exclude member/card reference.
   - Reuse the formatter in both `downloadExcel()` and `renderA4Page()`.

2. **Align Excel layout**
   - Add a centered quotation title and place customer information on the left,
     company/store information on the right.
   - Use the same `Ngày`, `Khách hàng`, `SĐT`, and `Email` labels as the PDF;
     omit empty optional rows.
   - Include account address, company, branch, hotline, and MST without
     changing VAT, item, discount, or total calculations.
   - Apply Arial/Tahoma fonts, consistent heading/body styles, and printable
     landscape page setup.

3. **Align PDF/print layout**
   - Render the same normalized fields and ordering as Excel, escaping dynamic
     customer/store values before inserting them into HTML.
   - Apply the Vietnamese-capable font stack and commercial heading/label
     styles.
   - Use zero browser page margins with deliberate internal page padding to
     suppress browser-generated timestamp/title headers without clipping
     document content. Keep a customer-based document title where supported.

4. **Add focused verification**
   - Add tests for shared header normalization and for both renderers' field
     ordering, labels, omission of empty phone/email/member data, and font/page
     setup.
   - Extend the existing POS browser smoke test to retain account-address
     checks and assert quotation behavior where practical.
   - Run the focused Node/Python tests and `git diff --check`.

## Boundaries

- Change the active Excel/PDF implementations in `js_module_print.html`.
- Do not change customer input storage, POS receipt rendering, or Apps Script
  deployment behavior.
- Do not alter unrelated pre-existing worktree changes.

## Completion criteria

- Excel and PDF present the same normalized customer/store information and
  display order.
- Empty phone/email and member reference are absent.
- Vietnamese headings use the specified font stack; print page headers do not
  add date/time or a `Bao_Gia_...` label over the document.
- Account address remains required; company name, hotline, MST, and quotation
  calculations remain intact.
- Focused tests and `git diff --check` pass.
