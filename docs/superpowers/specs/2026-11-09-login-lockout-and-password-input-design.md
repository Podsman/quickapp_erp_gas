# Login Lockout and Password Input Design

## Context

The application authenticates users in the Apps Script `loginUser` server
function. The login form lets users select an account and enter a password.
Password verification already supports hashed and legacy password values.

## Approved design

- After five consecutive incorrect password attempts for an account, reject
  further login attempts for that account for five minutes.
- Track attempts by normalized configured username. Do not persist state for
  unknown usernames, to prevent arbitrary login requests from consuming
  unbounded storage. Keep failure counters and lockout expiry on the server in
  shared, persistent storage. Serialize state updates so simultaneous login
  attempts cannot bypass the threshold. A successful login clears the
  account's failure state.
- Reject passwords containing any of `+ - = / { } [ ] ( )`. Prevent those
  characters from being entered or pasted in the login field, and validate on
  the server as well so direct API calls cannot bypass the restriction. Apply
  the same validation when creating or changing passwords, so accounts cannot
  be assigned credentials that the login flow rejects. Rejected login input
  does not count as an incorrect-password attempt; other password characters
  remain supported.
- Return the same generic remaining-wait message during lockout without
  revealing whether an account exists.
- Add focused tests for the five-attempt threshold, five-minute expiry,
  successful-login reset, and prohibited characters at the client and server
  boundaries.
- Do not modify unrelated existing work in the working tree.

## Testing

Run the focused user-access tests and focused login UI tests for password
input filtering.
