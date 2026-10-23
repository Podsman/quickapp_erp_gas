# Startup Cache and Login Configuration Design

## Context

The product cache loader reads `Query result` into memory, but currently stops
after 16,500 accepted products, excludes multiple product statuses, and persists
only the first 10,000 products in LocalStorage. The reported screen showed
16,196 products loaded, so the visible in-memory result can be larger than the
cache restored after a reload.

The login form currently accepts a username as free text. The protected
`getAllUsers` endpoint requires an authenticated administrator, so it cannot
populate a login selector before authentication. The login itself reads the
role and store from `Users`, while warehouse configuration is also read by
helpers that use `SpreadsheetApp.getActiveSpreadsheet()` instead of the
spreadsheet helper used by authentication. Additionally, some client
initializers request protected data before a purchase session exists, producing
the reported “Cần phiên Apps Script hợp lệ để tải cấu hình kho” message before
login.

## Approved approach

### Complete product cache

- Read the full `Query result` range and remove the 16,500-product ceiling.
- Exclude a product only when its normalized Purchasing Status is exactly
  `cancel` (case-insensitive, trimmed). Keep all other statuses, including
  discontinued products.
- Continue skipping rows that have no usable product identifier.
- Persist the complete server result in IndexedDB rather than truncating it to
  10,000 entries in LocalStorage. Continue reading the existing LocalStorage
  cache as a temporary compatibility fallback while the full server result is
  loaded and IndexedDB is populated.
- The server result is authoritative: a stale cache may seed the UI, but may
  not replace a newer successful server response. If IndexedDB persistence
  fails, keep the complete result available in memory and report the
  persistence problem instead of claiming that the full result was cached.
- Keep the existing product object shape and aliases so current POS and
  warehouse consumers remain compatible. Do not add pagination unless actual
  response-size failures require it; surface server failures instead of
  silently claiming a complete refresh.

### Login list and warehouse configuration

- Add a pre-authentication endpoint that returns only non-empty usernames for
  active accounts from `Users`. It must not expose passwords, roles, stores,
  permissions, or other user fields. This intentionally makes active usernames
  discoverable because the approved UX is a login dropdown.
- Populate the login dropdown from that endpoint. Keep password verification
  and session creation in `loginUser`; only a successful login returns the
  authenticated account's role and store.
- Preserve the current `Users` schema: role in column C, default store in
  column E, and optional allowed-store scope in column AK. Continue using the
  default store when the optional scope is empty.
- Defer protected account and warehouse configuration requests until a
  successful login has established `purchaseSession`. In particular, do not
  invoke account-permission dropdown loading or store-configuration loading
  from the unauthenticated startup path.
- Read `Config_Warehouse` and resolve the store name using the same
  `getPurchaseSpreadsheet_()` source as login and actor authorization, rather
  than relying on the active spreadsheet being available in a web-app request.
- Keep existing role, branch filtering, and authorization rules unchanged.

## Error handling

The login dropdown must show a useful loading or failure state when the public
username-list request fails. A failed request must not be represented as an
empty account list.

Before login, protected warehouse calls are not attempted and must not display
an expired-session error. After login, a missing or expired session, an
unavailable `Users` sheet, a missing warehouse configuration, and a user whose
assigned branch does not match `Config_Warehouse` remain explicit errors; no
broader fallback scope is granted.

## Validation

- Verify products above the former 16,500 limit are returned and persisted.
- Verify a `Cancel` status is excluded while other statuses such as
  `Discontinued` remain; verify rows without a product identifier are skipped.
- Verify legacy LocalStorage data can render temporarily and cannot overwrite
  fresh server data; verify IndexedDB failure preserves the full in-memory
  result and reports the persistence issue.
- Verify the login list contains active usernames only and exposes no other
  user fields; verify login still requires a valid password and returns the
  role/store from `Users`.
- Verify warehouse configuration and store names use the same configured
  spreadsheet as authentication, and a normal account receives only its
  assigned branch scope.
- Verify unauthenticated startup does not call protected configuration
  endpoints or show a warehouse-session error.
- Run the focused cache and user-access tests plus relevant warehouse tests.
  Commit only the approved implementation and tests; leave unrelated existing
  worktree changes untouched.
