# Full Name for Current User UI

## Context

The application stores the login identifier in `currentUser`. Several user-facing
labels render that value directly, so users see their account code instead of
the `FullName` stored on the `Users` sheet. The login selector has already been
updated locally to use FullName as its visible option label while retaining
username as the option value.

## Design

Keep username as the canonical identity for authentication, permissions,
ownership, and audit records. Add a separate current-user display name sourced
from the `FullName` column in `Users`. Resolve that column by its header rather
than assuming a fixed position.

Return FullName from both successful login and the authenticated user-profile
lookup used to restore existing sessions. Store it separately from `currentUser`
in client state and local storage. A shared display-name helper will prefer the
current session's FullName and fall back to username only when FullName is
missing.

Use the display name for UI labels that refer to the current signed-in user,
including:

- Login account option labels (username remains the option value).
- Dashboard profile badge, greetings, and logout/profile labels.
- Retail POS top bar and account dropdown.
- Festive UI profile labels and other current-user identity labels found by
  tracing the existing references to the signed-in user.

Do not rewrite usernames belonging to other users in administration tables,
employee records, or historical/audit/transaction data. Continue passing
username to authentication and permission APIs.

## Data flow and failure behavior

The server reads `FullName` from the matched Users row and includes it with the
existing username, role, and store fields. On login, the client stores the
username and FullName independently. On restored sessions, the profile lookup
refreshes the display name without changing the authenticated username.
Missing or blank FullName uses username as a visible fallback. Existing server
errors remain explicit; the UI must not treat a failed profile lookup as a
successful FullName lookup.

## Verification

Add focused tests that verify:

1. Login and profile lookup return the FullName from the Users sheet while
   preserving username.
2. The account selector displays FullName but submits username.
3. Dashboard, Retail POS, and Festive current-user labels prefer FullName and
   fall back to username when it is blank.
4. Permission and audit-related calls continue receiving username.

Run the relevant authentication, dashboard, Retail POS, and Festive UI tests.
No live spreadsheet writes or Apps Script deployment are part of this design.
