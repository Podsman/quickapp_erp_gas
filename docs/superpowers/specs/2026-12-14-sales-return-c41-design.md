# Sales Return C41-HD Design

## Goal

Complete the Sales Return workflow in the Sales module with:

- Customer lookup by partner/customer code with automatic form filling.
- Real product data from the ERP database or original Sales Order.
- Persistent return headers and return lines.
- Server-authoritative totals and return restrictions.
- A C41-HD/RETURN NOTE print layout matching the supplied sample.
- Backend loading and saving in Apps Script mode.

## Approved assumptions

- The party in this workflow is a **customer**, not a supplier.
- Product lookup prioritizes the original invoice/Sales Order. The existing product master remains a fallback source.
- The implementation uses dedicated `SalesReturns` and `SalesReturnLines` data models rather than warehouse vouchers or a simulated local-only workflow.
- This is a Sales return workflow, not the separate supplier purchase-return workflow.
- The existing customer master and Sales Order master are the authoritative source for party and origin data.

## Approaches considered

1. **Dedicated header/line model (recommended):** retain `SalesReturns` for the header and add `SalesReturnLines` for itemized details. This preserves the existing list/RMA compatibility and supports the complete print and financial snapshot.
2. **Extend `SalesReturns` with a serialized JSON line column:** smallest migration, but item lines cannot be queried or validated reliably and are difficult to reconcile.
3. **Use warehouse movements only:** reuses inventory infrastructure but does not preserve a stable customer/financial return document or support the C41-HD print format.

Approach 1 is approved.

## Data model

### Existing `SalesReturns`

Preserve existing columns and append fields only if needed. The existing header fields remain compatible:

- `SchemaVersion`
- `ReturnNo`
- `ReturnDate`
- `CustomerCode`
- `CustomerName`
- `InvoiceRef`
- `Amount`
- `RefundMethod`
- `Status`
- `StatusText`
- `Reason`
- `CreatedBy`
- `CreatedAt`

Append, without reordering existing columns:

- `OriginOrderId`
- `OriginOrderNumber`
- `CustomerTaxId`
- `CustomerAddress`
- `CustomerContact`
- `CustomerPhone`
- `CustomerEmail`
- `WarehouseCode`
- `StaffName`
- `Subtotal`
- `DiscountAmount`
- `VatAmount`
- `GrandTotal`
- `IdempotencyKey`
- `UpdatedAt`

### New `SalesReturnLines`

Columns:

- `SchemaVersion`
- `ReturnNo`
- `LineId`
- `OriginOrderId`
- `OriginOrderLineId`
- `ItemCode`
- `ItemName`
- `BatchNo`
- `Unit`
- `Quantity`
- `UnitPrice`
- `DiscountPercent`
- `DiscountAmount`
- `VatPercent`
- `VatAmount`
- `TotalAmount`
- `Condition`
- `CreatedAt`

`SalesReturnLines` is required for itemized persistence and print data. `Condition` is `RESTOCKED` or `SCRAP`.

## Backend API

Add or complete these Apps Script functions:

- `salesGetCustomerByCode(payload, token)` or an equivalent lookup within the existing sales customer API.
- `salesLookupReturnOrigin(invoiceRef, customerCode, token)` to resolve an invoice/Sales Order and authorized customer.
- `salesLookupReturnProduct(itemCode, originOrderId, token)` to return authoritative product and original-line details.
- `salesGetReturns(token)` to include header and totals.
- `salesGetReturnDetail(returnNo, token)` to load persisted header and lines for list/print.
- `salesSaveReturn(payload, token)` to validate and create/update the header and lines under the existing script lock.
- `salesGenerateReturnNo(token)` or a server-side sequence method for collision-safe return numbers.

The browser must not be the authority for customer identity, original order prices, totals, or stock availability.

## Customer lookup

The create-return form supports both:

- Selecting a customer from the existing partner/customer list.
- Entering or typing a customer code.

When a code matches, the form fills:

- Customer name.
- Customer code.
- Tax ID.
- Address.
- Contact.
- Phone.
- Email.
- Credit limit/debt summary.

Unknown or duplicate codes return a structured validation error. Values remain read-only or clearly marked from master data except for contact/delivery notes where the form permits an explicit override.

## Origin and product lookup

When an invoice/Sales Order reference is entered, the backend resolves:

- Sales Order header.
- Customer code and name.
- Original sales order lines.
- Sold quantity and original unit price.
- Original discount and VAT values.

Barcode or item-code lookup first filters by the selected origin order. If no origin is selected, it uses the product master. No fake product name or zero-priced placeholder is returned.

The user may select a real origin line and quantity; the backend recalculates the line and return totals. Price fields are read-only for origin-linked lines. For manual product-master fallback, prices and tax values may only be server-provided snapshots.

## Validation and persistence

- Require authenticated actor, customer code/name, return number, date, origin reference, refund method, warehouse, and at least one item.
- Require positive quantities and reject quantities above the remaining sold quantity for the origin line.
- Calculate `Subtotal`, `DiscountAmount`, `VatAmount`, and `GrandTotal` on the server.
- Save header and lines under the existing script lock.
- If a multi-sheet write partially fails, return an explicit reconciliation-required result and preserve enough identifiers for recovery; never report a successful save.
- Use an idempotency key for repeated save requests.
- Replaying the same key with the same payload returns the original saved return.
- Reusing the key with different payload data returns an idempotency conflict.
- Preserve no-success-shaped fallback; backend failures leave the form open and show the server error.
- Remove preview/local-storage save behavior in Apps Script mode.

## Print format

The print/export action opens a print document modeled on the supplied RETURN NOTE and uses the saved record, not unsaved form state.

The print page includes:

- Company name and logo/address at top left.
- Print date/time and page information.
- Centered bilingual title: `RETURN NOTE` / `Phiếu trả hàng`.
- Customer name and address.
- Customer tax code.
- Return number and date.
- Original invoice/Sales Order reference.
- A bordered item table with:
  - No.
  - Item code.
  - Batch number.
  - Item name/specification.
  - Unit.
  - Quantity.
  - Discount percentage.
  - Final unit price.
  - Amount.
- Subtotal before discount.
- Trade discount.
- VAT amount.
- Total payable.
- Total in words.
- Signature areas for customer return, receiver, warehouse manager, logistics/warehouse and accountant where the existing sample permits.

The layout must support A4 portrait, repeated table headers, and page numbering. Long customer addresses and item names must wrap without overlapping.

## UI behavior

- Replace manual fake barcode results with real backend lookup.
- Replace generated placeholder item rows with origin-line selection or master-data selection.
- Keep the existing tab structure and VAS accounting summary.
- Add a customer-code input or accept customer code in the customer selector.
- Disable saving until required customer, origin, and item information is valid.
- Show server success only after the save response confirms persistence.
- The list print button loads the saved header and lines before printing.

## Accounting and stock

The existing UI may continue to show VAS indications:

- Revenue reduction: debit 5212.
- VAT output reduction: debit 33311.
- Customer settlement/credit: credit 131.

This implementation must not fabricate a restocked quantity in inventory unless the saved return is completed. `RESTOCKED` lines may create a positive warehouse movement; `SCRAP` lines do not increase available stock. If existing WarehouseLog APIs permit safe posting, reuse them; otherwise mark a reconciliation state and do not report stock success.

## Error handling

Return structured errors for:

- Missing or invalid session.
- Missing customer code.
- Unknown customer.
- Unknown origin invoice/Sales Order.
- Customer mismatch with origin order.
- Missing origin line or item code.
- Invalid quantity or over-return.
- Missing required header fields.
- Idempotency conflicts.
- Header/line partial-write failures.
- Print record not found.

## Localization

Add or reuse `sales_*` keys in VI/EN/FR dictionaries for:

- Customer code lookup.
- Unknown customer/origin/item.
- Server loading and save states.
- Origin-line quantities and remaining quantities.
- Return line and condition labels.
- Print title and return-note labels.
- Validation errors.

Do not add raw unlocalized labels to the modal or print document.

## Testing

Add focused tests in:

- `tests/sales_erp_ui.test.js`
- `tests/sales_i18n.test.js`
- A backend-focused test file or existing ERP backend suite if available.

Required coverage:

- Customer code lookup fills all available master fields.
- Unknown customer is rejected.
- Origin lookup resolves real Sales Order and customer.
- Barcode lookup resolves master data or origin line instead of creating a fake product.
- No price or total mutation by browser-only values.
- Partial and full quantity return calculations match origin snapshots.
- Over-return is blocked.
- Header and lines persist together.
- Idempotent save replay does not duplicate records.
- Print action loads the saved detail and includes customer/item/totals/signature layout.
- Existing fake/local-storage save behavior is absent from Apps Script mode.
- VI/EN/FR dictionaries remain synchronized.

## Acceptance criteria

- Selecting or entering a valid customer code fills customer data automatically.
- Entering a real invoice/Sales Order loads real origin lines.
- Barcode/item-code lookup returns real ERP product or origin-line data.
- The save operation persists both return header and item lines in CSDL.
- Reloading/reopening shows saved return data.
- The print output is a C41-HD/RETURN NOTE format matching the supplied layout structure.
- The UI does not report success when the backend save fails.
- Existing Sales and RMA screens remain compatible.
