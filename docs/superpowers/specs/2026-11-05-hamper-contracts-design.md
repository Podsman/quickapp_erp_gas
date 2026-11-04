# Hamper Purchase Contracts Design

**Date:** 2026-11-05
**Status:** Design drafted; awaiting user review; implementation not started
**Scope:** Purchase contracts and linked contract appendices in Festive Hamper
  warehouse management

## Context

The Festive Hamper workspace already creates customer orders and stores them
in `FESTIVE_ORDERS`. Orders contain customer details, products, quantities,
and deposit, but do not store item prices, an order total, or a discount.
There is no contract register or contract export workflow.

The requested feature adds two ways to prepare a bilingual sale and purchase
agreement based on the provided Mizuho Bank contract:

1. Create a contract independently by entering its value and contract details.
2. Create a contract from a saved customer Hamper order and use the order's
   total after discount.

An appendix is created from a saved contract, not as an independent document.
The appendix follows the provided contract appendix. All contract records and
operations are scoped to the user's authorized Festive warehouse.

## Goals

- Add a Contracts function to the existing Festive Hamper warehouse workspace.
- Support manual contract creation and contract creation from an existing
  customer's Hamper order.
- Calculate configurable advance payments and render each amount in Vietnamese
  and English words.
- Store contracts and linked appendices in Google Sheets, filtered and
  authorized by Festive warehouse.
- Generate bilingual Word and PDF documents following the supplied contract
  and appendix layouts.
- Let users add and edit bilingual contract clauses, including configuring the
  breach penalty percentage.
- Preserve the contract's source-order values as a snapshot so later order
  changes do not silently change a saved contract.

## Non-goals

- Rebuild the Hamper item list as a full sales quotation or pricing engine.
- Infer item prices or discounts for existing orders that have no amount data.
- Create an appendix without an existing saved contract.
- Make generated contract files public or accessible outside the user's
  organization.
- Change general inventory, reservation, or warehouse voucher workflows.

## User experience and flows

### Contracts workspace

Add a Contracts card to the Festive Hamper workspace. It opens a register of
contracts belonging only to warehouses accessible to the current user. Users
with multiple authorized warehouses may filter among those warehouses. A
single-warehouse user sees only that warehouse and cannot change the filter to
another warehouse.

The register supports search by contract number, customer, order number, and
status. Each row opens the saved contract detail, where the user can export
Word/PDF and, after the contract has been saved, create an appendix linked to
that contract.

### Flow 1: manual contract

The user starts from the Contracts workspace and selects one of their
authorized Festive warehouses. The user enters the contract number and date,
Party A and Party B names, representatives, positions, addresses, contract
amount, advance-payment percentage, and editable bilingual clauses.

The payment percentage defaults to 50% and is editable. The system calculates
the advance amount as the contract amount multiplied by the percentage and
rounded to the nearest VND. The remaining balance is the contract amount less
the advance amount. Each amount is rendered as digits and Vietnamese and
English words.

Party information is prefilled from the supplied agreement where appropriate
but remains editable. The user can set the breach penalty percentage (default
8%, matching the supplied agreement) and edit the Vietnamese and English
indemnification and other clause text.

### Flow 2: contract from a Hamper order

The order list adds a Create Contract action to each order. The action is
available only within the warehouse scope authorized for that order.

Since the current order model has no SKU prices, store two order-level amounts:
gross order amount before discount and discount amount. The net contract value
is gross amount minus discount. The order form validates that both values are
non-negative and discount does not exceed gross amount. Existing orders with
missing amount data must be completed with valid amounts before a contract can
be created; the system must not invent or silently default the contract value
to zero.

The contract form is prefilled with customer details and the order's net value.
It retains a source-order identifier and snapshot of gross amount, discount,
and net amount. The user can complete contract-specific details and choose
the advance-payment percentage before saving.

### Appendices

The contract detail displays Create Appendix only for an existing saved
contract. The appendix inherits the contract number, parties, warehouse, and
source contract link. Its content can adjust contract value or add agreed
terms, following the provided bilingual appendix. Each appendix is stored as
a separate record and remains linked to its parent contract. Appendix creation
does not overwrite the original contract.

### Document output

Word and PDF export are available from saved contract and appendix details.
Documents use bilingual Vietnamese/English text, figures and amount-in-words,
editable clauses, and Party A/Party B signature blocks, following the supplied
templates' structure and visual hierarchy. An export uses the saved record,
not unsaved form state.

Generated files remain non-public in the organization's Drive. The application
stores file references on the corresponding record so authorized users can
re-export or retrieve the generated document.

## Data model

### Hamper order amounts

Add two persisted order-level fields to `FESTIVE_ORDERS`:

- Gross amount before discount (VND).
- Discount amount (VND).

The existing item JSON remains unchanged; this feature does not introduce
per-item price calculations.

### Contracts

Use a dedicated contract sheet with one row per contract. Store at minimum:

- Stable contract ID and contract number.
- Festive warehouse code.
- Source order number/ID when created from an order.
- Source order gross amount, discount, and net amount snapshot.
- Contract date and customer data.
- Party A and Party B names, representatives, positions, and addresses.
- Contract value, advance-payment percentage, advance amount, and remaining
  balance.
- Penalty percentage and bilingual clause content.
- Creation/update audit fields and document references.

### Appendices

Use a dedicated appendix sheet with one row per appendix. Store at minimum:

- Stable appendix ID and appendix number.
- Parent contract ID and Festive warehouse code.
- Appendix date, revised contract value when applicable, bilingual terms, and
  creation/update audit fields.
- Word/PDF document references.

Save clause content in a structured representation so custom bilingual clauses
can be reliably rendered in both the editor and exports.

## Authorization and data flow

The backend is authoritative for warehouse access. For every create, list,
read, update, appendix, and export request:

1. Resolve the authenticated actor.
2. Resolve the record's Festive warehouse, or the selected warehouse for a new
   manual contract.
3. Verify that the actor is authorized for that warehouse.
4. Perform the operation only after authorization succeeds.

Order-derived creation resolves the order on the server and checks its
warehouse before copying its values. Client-provided amounts are not trusted
as authoritative for that flow; the server uses the saved order amount fields.
All register and detail APIs filter by warehouse authorization, and attempts to
access a record from another warehouse fail explicitly.

Document generation retrieves a saved record only after the same
warehouse-authorization check. Drive files are not shared publicly.

## Validation and error handling

- Reject an unknown, missing, or unauthorized warehouse.
- Reject duplicate contract or appendix numbers within the relevant scope.
- Reject negative amounts, invalid percentages, discount greater than gross
  amount, and malformed contract dates.
- For old orders without gross and discount values, report that order amounts
  must be completed before generating a contract.
- Report sheet initialization, persistence, and document-generation failures
  explicitly; do not report success or create a success-shaped empty document.
- Never return an unauthorized record merely because the client supplied a
  matching warehouse filter.

## Testing

Automated coverage should include:

- Contract calculations at 0%, 50%, and 100%, including VND rounding and
  Vietnamese/English amount-in-words outputs.
- Validation of order gross amount and discount, including legacy orders with
  no amount values.
- Manual creation with an authorized warehouse and rejection of an
  unauthorized warehouse.
- Order-derived contract creation using server-stored net order value and
  persisting a source-order snapshot.
- Register, detail, update, appendix, and export access limited to the
  authorized warehouse, including denial of cross-warehouse ID access.
- Appendix parent linkage and preservation of the original contract.
- Word/PDF template content, bilingual fields, signature sections, and
  document-generation failure reporting.
- Existing Festive Hamper reservation/order UI and backend tests.

## Assumptions

- The provided main contract is the basis for the bilingual sale and purchase
  agreement; the provided appendix is the basis for later amendments.
- Manual contracts are warehouse-scoped even if they have no source Hamper
  order.
- Contract value in the order-derived flow is the order-level gross amount less
  its discount; per-SKU prices are outside this feature.
- The default advance-payment percentage is 50% and default breach penalty
  percentage is 8%, both editable before saving.
- The Vietnamese contract text prevails if it conflicts with the English
  translation, consistent with the supplied main agreement.
