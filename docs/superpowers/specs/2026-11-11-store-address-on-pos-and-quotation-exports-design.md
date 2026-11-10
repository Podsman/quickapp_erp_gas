# Store Address on POS and Quotation Exports

## Context

POS documents and quotations can currently show the general company address
instead of the address associated with the signed-in account's assigned store.
The `Users` sheet contains an `Address` field for each account. The application
also has separate store/system configuration, so using those global values as
an implicit fallback can print the wrong store address.

## Design

Use the authenticated account's `Users.Address` as the store-location address
on generated POS and quotation documents. Resolve the address server-side from
the account associated with the validated purchase session; do not accept an
arbitrary username from the browser as the identity source. Continue using
the existing username-based multi-warehouse assignment (`Users` allowed-stores
field) to determine which stores the user can access. The address itself
remains tied to the signed-in username, including when an authorized user
switches between assigned stores.

Apply the resolved address consistently to existing document output surfaces:

- Quotation Excel export.
- Quotation A4 PDF/print output.
- POS receipt and invoice print/export surfaces implemented in the app,
  including the Retail POS receipt and existing POS print views.

Change only the store-location address line. Preserve the existing company
name, tax code (MST), and hotline from company/VAT configuration. Do not change
the customer's VAT invoice address or other buyer details, and do not alter
records submitted to an external e-invoice provider.

## Data flow and failure behavior

The authenticated user-profile response will include the address read from
that user's `Users` row, using the sheet header rather than a fixed column
index. The client will keep this address separate from company/system
configuration and use it for the store-location line on the document outputs
above.

If the user's address is blank or cannot be resolved, document generation must
show an explicit error and stop rather than silently printing the general VAT
address. Existing export and print errors should continue to use the
application's established notification behavior.

## Scope boundaries

- Do not change login identity, permissions, transaction ownership, or audit
  fields.
- Do not replace company name, MST, hotline, banking details, or customer data.
- Do not change store switching or warehouse permissions; this design follows
  the signed-in account's `Users.Address` for every store available to that
  username.
- Do not deploy the Apps Script application or write to a live spreadsheet.

## Verification

Add focused tests verifying that:

1. The authenticated profile returns the `Address` value from the matched
   `Users` row.
2. A missing address fails explicitly and does not fall back to the general
   system/VAT address.
3. Users with multiple `allowedStores` can switch only among their assigned
   warehouses in POS, while single-store users remain locked to their store.
4. Quotation Excel and A4 outputs use the account address while retaining
   company name, MST, and hotline.
5. POS print outputs use the account address without changing customer VAT
   details.

Run the relevant profile/authentication and document-output tests, then run
`git diff --check`. No live deployment is part of this work.
