# Shared ERP Purchase Backend Implementation Plan

**Design:** [Shared ERP Purchase Backend Design](../specs/2026-10-22-shared-erp-purchase-backend-design.md)
**Scope:** Apps Script/Sheets purchase-order to approval to warehouse-receipt slice
**Deployment:** Local implementation and isolated tests only; no production deployment

## Implementation sequence

### 1. Add a server-verifiable purchase session

- Extend successful `loginUser` responses with a random, short-lived purchase-session bearer token held in Apps Script `ScriptCache`.
- Store only the username/session mapping in server cache; each protected API re-reads the `Users` row for current role, store, account status, and allowed-store assignments.
- Require the token for every purchase API. Never authorize from client-supplied role, username, or branch fields.
- Add session revocation and client login/logout handling using `sessionStorage`; expire sessions after six hours.
- If the user row, role, branch, token, or cache entry cannot be validated, reject the request. Do not fall back to an admin/default user.

### 2. Implement the Sheets repository and purchase service

- Add explicit headers and a schema version for purchase orders, order lines, receipts, receipt lines, and audit records.
- Add an explicit authorized setup function; page load must not create or mutate business sheets.
- Implement list/read, draft create/update with optimistic version checks, approval, and receipt operations behind the repository boundary.
- Validate roles, assigned branch, PO status, input size, dates, integer VND amounts, finite positive quantities, line totals, and receipt quantities.
- Generate IDs on the server and use `LockService` for all writes.
- Require idempotency keys for create/approve/receive mutations and retain the result for replay detection.
- For receipt posting, write linked receipt records, update received quantities/status, and post corresponding rows to `WarehouseLog` with a traceable PO/receipt reference. Return explicit partial-write errors; never report success when any part fails.
- Append audit rows for each successful state transition, excluding passwords, session tokens, and other secrets.
- Leave existing `WarehouseLog` behavior untouched for non-purchase workflows.

### 3. Wire the purchase UI to the backend

- In deployed Apps Script mode, load purchase orders from the server and call the server for save, approve, and receipt actions.
- Stop loading or saving seed/localStorage purchase orders as real deployed transactions. Keep seed data only in offline preview mode; mark it as demo/non-persistent.
- Keep vendor and quote fixtures outside this first transaction slice.
- Preserve the form and list layout; show loading states, server errors, permission denials, version conflicts, and duplicate/replayed operations accurately.
- Generate an idempotency key per user submission and retain it across a retry of the same request.
- Disable unsupported persistent delete actions in deployed mode rather than pretending they succeeded.
- Only close forms and show success after confirmed server success; always restore controls on failure.

### 4. Add focused test coverage

- Add a Node-based Apps Script mock harness for pure validation/state logic and mocked Sheets/cache/lock behavior.
- Cover invalid requests, missing/expired sessions, disabled or changed users, branch isolation, role checks, stale versions, forbidden transitions, partial/complete receipt, over-receipt, duplicate receipt, and audit/warehouse reconciliation.
- Add Selenium to the test dependency manifest and build a smoke test for the purchase UI in offline preview mode plus a dedicated test deployment when credentials are supplied.
- Never use a production spreadsheet in automated tests. No test may issue invoices.
- If the local browser/driver is not installed or the user test deployment is unavailable, report Selenium/live tests as blocked rather than treating syntax checks as substitutes.

### 5. Validate, review, and commit scoped changes

- Run the server unit harness, HTML bundler, JavaScript parse check, and existing targeted checks.
- Run Selenium only against an isolated fixture or explicitly configured test deployment.
- Reconcile test totals: ordered = received + remaining; PO received = sum of receipt lines = warehouse ledger quantity; replay must not change any value.
- Inspect the staged diff and stage only plan/spec-related updates and files changed for this implementation. Preserve all unrelated pre-existing worktree changes.
- Commit the verified implementation with the repository's Conventional Commit style and the required Copilot co-author trailer.
- Do not run `clasp push`, deploy, or write to the user's linked Apps Script project without confirmed authorized access and explicit test/production target approval.

## Stop conditions

- Stop protected API rollout if login cannot issue and validate a server-side session or if role/store assignments cannot be trusted.
- Stop receiving integration if `WarehouseLog` schema/semantics cannot represent a unique receipt posting without affecting existing warehouse flows.
- Stop browser/live test setup if it resolves to a production spreadsheet or cannot demonstrate branch isolation.
- Report and leave unresolved partial writes visible for operator recovery; never silently retry a possibly-posted receipt without checking its idempotency record.
