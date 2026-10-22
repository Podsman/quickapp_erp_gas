# Shared ERP Purchase Backend Design

**Date:** 2026-10-22
**Status:** Design approved; implementation pending user review of this document

## Goal

Replace browser-local purchase-order and receipt mutations with a shared Apps Script backend backed by Google Sheets. Establish a reliable first ERP transaction path:

**Purchase order → approval → warehouse receipt**

The browser remains a presentation layer. Server-side operations become the source of truth, with validation, authorization, concurrency control, idempotency, and an audit trail.

## Scope

### Included

- Persist purchase orders and their line items in dedicated, versioned Sheets tables.
- Read and search purchase orders from the server.
- Create and edit draft purchase orders.
- Approve an eligible purchase order with server-side role, branch, and status checks.
- Create a warehouse receipt only from an approved purchase order.
- Record receipt lines and update the source PO's received quantities/status atomically as far as Sheets permits.
- Prevent duplicate submissions and concurrent over-receiving.
- Keep a durable audit trail for create, edit, approve, and receive operations.
- Add automated tests for validation, authorization, state transitions, idempotency, and the browser workflow.

### Excluded

- Migrating existing browser `localStorage` samples or user-local records into live transactions.
- Sales, accounting/GL, promotions, payroll, and management reporting conversion.
- VAT classification/rate maintenance and statutory tax calculations.
- Electronic invoice provider API, certificate signing, or invoice issuance.
- Production deployment or live spreadsheet mutation before credentials, permissions, and test environment are confirmed.
- General redesign of authentication or unrelated modules, except the server-side session/authorization changes necessary to protect these transaction APIs.

## Existing constraints

- The application is a Google Apps Script HTML service backed by Google Sheets.
- The web app manifest currently declares `executeAs: USER_DEPLOYING` and `access: ANYONE`; server authorization must not trust a client-supplied username, role, or branch.
- Purchase orders currently initialize from sample data and persist in browser `localStorage`; approval and receipt actions in that module are client-side.
- Warehouse functions already write to a `WarehouseLog` sheet, but the purchase module does not yet use that as a complete shared PO-to-receipt workflow.
- The repository has pre-existing modified files and untracked `scratch/`. Implementation commits must stage only files created or changed for this approved scope.

## Architecture

Use an Apps Script service/repository boundary over Google Sheets:

1. **Client module:** Calls named server APIs through `google.script.run`. It renders server results and reports server errors; it never declares a transaction successful before a successful server response.
2. **Purchase service:** Validates input and business transitions, resolves the authenticated server-side user context, checks branch/role permissions, and coordinates locking/idempotency.
3. **Sheet repository:** Owns schema/header validation and reads/writes for purchase orders, PO lines, receipts, receipt lines, and audit events. Keep sheet names and column mappings out of UI code.
4. **Existing warehouse integration:** Receipt creation uses the same accepted warehouse transaction path or a shared repository operation, not a second client-only inventory source.

The repository interface is intentionally small so a future database migration can replace the Sheet implementation without changing the client workflow.

### Tables

Use dedicated sheets with explicit headers and a schema version:

- `PurchaseOrders`: ID, branch, vendor reference, order/delivery dates, status, totals, creator, approver, timestamps, and version.
- `PurchaseOrderLines`: PO ID, line ID, product code, description, unit, ordered quantity, received quantity, unit price, discount, tax metadata as entered, and line totals.
- `PurchaseReceipts`: receipt ID, source PO ID, branch, status, creator, timestamp, and idempotency key.
- `PurchaseReceiptLines`: receipt ID, PO line ID, product code, quantity, unit, warehouse, and relevant lot/expiry fields when captured by the existing receiving UI.
- `ErpAuditLog`: event ID, actor, branch, action, entity ID, timestamp, and non-secret structured change summary.

Do not store credentials, certificate PINs, API secrets, or full authentication tokens in transaction/audit sheets.

## Authorization and security

- Resolve the actor from a server-validated session or other authenticated principal. Do not accept `role`, `username`, or branch authority as trusted request fields.
- Before implementation, inspect and reuse the repository's existing login flow only if the server can validate it. If it cannot establish a server-trusted session, treat secure authentication as a prerequisite and do not expose mutation APIs until corrected.
- Enforce store/branch isolation in every read and write. Admin access must be based on server-side role data, not username substring matching.
- Apply least privilege: purchasing users may create/edit drafts for permitted branches; authorized approvers may approve; warehouse users may receive against approved POs. A user must not approve their own PO unless the existing policy explicitly permits it and is documented.
- Validate all IDs, statuses, dates, quantities, prices, and branch/warehouse membership on the server. Reject unknown products if the configured master data is available; never silently coerce invalid amounts to zero.
- Never log secrets or raw authentication tokens. Return explicit, user-safe errors while recording diagnostic details server-side.
- The public web-app deployment setting is not an authorization control. Any rollout must verify deployment identity, access mode, spreadsheet sharing, and session behavior in the target Apps Script project.

## Transaction behavior

- Draft PO create/update is validated and versioned. Updates require the expected version to avoid overwriting another user's changes.
- Approval is a valid transition from `DRAFT` to `APPROVED`, performed under `LockService`; repeated approval returns the existing result or a clear state conflict.
- Receiving accepts only an approved PO and positive quantities that do not exceed ordered quantity minus already received quantity. Partial receipts are supported; fully received POs transition to `RECEIVED`.
- Receipt creation and PO received-quantity/status update occur under one script lock. Since Sheets does not provide multi-sheet database transactions, write an idempotency record and audit marker, validate before mutation, and define a recovery path for partial writes. A failed operation must not return success.
- Each mutation requires an idempotency key. Replays return the original receipt/result and do not add stock twice.
- Warehouse ledger entries are created only after receipt validation succeeds and retain source PO and receipt references for reconciliation.
- Use integer VND amounts and explicit decimal quantity precision; document rounding behavior. Tax calculation is outside this phase, so tax fields are persisted only as supplied and are not certified or recalculated by this service.

## Error handling and user experience

- Return a consistent result envelope with `success`, stable error `code`, and human-readable `message`; include data only on success.
- Distinguish validation errors, permission denials, stale-version conflicts, invalid state transitions, duplicate requests, and infrastructure failures.
- Client code must restore loading controls on both success and failure and must not display success toasts for fallback/local-only behavior in production.
- If Sheets schema is absent or invalid, surface an actionable configuration error rather than silently creating an incompatible schema or falling back to sample data.

## Migration and rollout

- Existing seed arrays and `localStorage` purchase data remain preview-only and are not imported.
- Provide a clear environment mode for preview versus deployed use. Preview mode may show fixture data, but all actions must be labeled non-persistent; deployed mode must call the backend and fail visibly if unavailable.
- Create/version sheets through an explicit, admin-authorized setup function. Do not initialize or mutate business sheets during page load.
- Deploy to a test Apps Script version and a test spreadsheet first. Verify access permissions and branch isolation before any production deployment.
- Production deployment and real-data testing require explicit confirmation of the target spreadsheet, deployment access policy, and operational backup/rollback owner.

## Testing

### Server-side tests

- Required-field and numeric/date validation, including invalid/negative quantities and totals.
- Branch isolation and role authorization for list, create, edit, approve, and receive.
- Allowed/forbidden PO state transitions.
- Partial and complete receipts, over-receipt rejection, and repeat receipt idempotency.
- Concurrent receive attempts using locks; verify total received quantity never exceeds ordered quantity.
- Audit entries contain actor/action/entity but no credentials or secret fields.
- Sheet header/version mismatch returns an explicit error without modifying data.

### Browser tests

- Add Selenium-based smoke coverage for the existing purchase workflow only after identifying its rendered controls/fixtures.
- Verify create draft, reload and retrieve shared PO, approve with an authorized user, reject an unauthorized approval, receive partial/full quantities, and display server failures.
- Use a dedicated test spreadsheet and disposable fixture records. Tests must never issue real invoices or mutate production stock.

### Reconciliation acceptance

For each test PO, reconcile:

`ordered quantity = received quantity + remaining quantity`

and:

`sum(receipt lines) = PO received quantity = corresponding warehouse-ledger quantity`

Every receipt must link to exactly one PO and have exactly one effective ledger posting. Re-running the same request must leave all three totals unchanged.

## Acceptance criteria

1. Two authorized users in the same permitted branch see the same server-backed PO state after reload.
2. A user in another branch cannot retrieve or mutate the PO/receipt, even by calling the Apps Script API directly with modified client parameters.
3. Draft, approval, and receipt transitions are validated by the backend; the browser cannot bypass them.
4. Repeated or concurrent receipt requests cannot double-post stock or exceed ordered quantities.
5. Successful receipt quantities reconcile among the PO, receipt, and warehouse ledger; failures are visible and do not display success.
6. The module no longer represents browser-local/sample mutations as persisted business transactions in deployed mode.
7. Automated server and Selenium workflow tests pass on a non-production test spreadsheet.
8. No production deploy or external e-invoice API call occurs as part of this phase.

## Risks and decisions

- **Sheets concurrency/scale:** `LockService` serializes Apps Script execution but Sheets is not a transactional database. This phase is suitable only if the operational load remains within Apps Script quotas and tested lock duration. Reassess Cloud SQL/Firestore before scaling transaction volume.
- **Identity under `ANYONE` access:** the current deployment model may not provide a trustworthy active Google identity. Mutation APIs must remain blocked until an explicit server-verifiable session design is confirmed.
- **Operational policy:** approval limits, segregation of duties, partial receipt rules, and lot/expiry capture must be aligned with the business owner before production rollout.
- **External project access:** a project URL alone does not grant authorization to inspect or deploy. No deployment is assumed by this design.
