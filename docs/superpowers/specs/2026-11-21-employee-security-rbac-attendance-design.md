# Employee Security, RBAC, and Attendance Design

## Status and scope

This design turns the security, RBAC, and attendance controls in the employee workspace into server-backed workflows with truthful loading feedback.

The approved implementation direction is end-to-end and split into three milestones:

1. Secure POS manager PIN, TOTP two-factor authentication, and persisted OT settings.
2. Connect employee access management to the existing employee and module-permission APIs.
3. Store and report real attendance imported through configurable, prebuilt CSV adapters, including monthly close.

The repository is the source of truth for this design. No production spreadsheet, biometric-device provider, email/SMS OTP provider, or deployment target has been supplied. Development and automated tests must use isolated mocks; this work must not push to Apps Script or modify live Sheets.

## Approaches considered

1. **Wire only existing APIs.** Persist PIN and employee preferences, and link to the current module-permission editor. This is smaller, but does not enforce 2FA at login and leaves attendance without an actual source of records.
2. **Implement self-contained server-backed flows (selected).** Use the existing secret storage, employee, RBAC, and shift APIs; add TOTP login challenges and an attendance import/read/close API using a normalized CSV contract. This fulfills the requested workflows without assuming an unknown vendor or external OTP provider.
3. **Integrate vendor-specific services.** Connect a biometric vendor API and Email/SMS OTP. This requires provider documentation, account configuration, and authorized credentials that are not present.

The selected approach uses TOTP from a compatible Authenticator app and configurable CSV adapters. It does not call external QR, SMS, email, or device services. Because no machine model or protocol was supplied, the attendance integration must not claim universal device/API support.

## Design

### 1. Secure POS manager PIN

- Treat the existing `posPin` secret as the shared POS manager-approval PIN. It is not a cashier login credential. Update the employee security copy to describe this purpose accurately.
- Save the PIN through the existing admin-only `saveSystemConfig` API. Keep the actual value in Apps Script Script Properties; return only the existing configured/unconfigured indicator to the browser.
- Do not prefill the PIN input, write the PIN to localStorage, include it in toast text, or send it to logs.
- Add an authenticated server verifier that compares a submitted PIN with the server-side secret. Apply bounded failed-attempt throttling per authenticated actor and avoid returning the configured value or comparison details.
- Replace `MANAGER_PIN`, `rpos_manager_pin`, and any client-side fallback authorization with the asynchronous verifier. A protected action runs only after a successful server response; failed verification leaves the modal open and clears the entered PIN.
- PIN save and verification requests show an `ActionFeedback` spinner, disable conflicting controls, and restore the original state after success or failure.

### 2. TOTP two-factor authentication

- Support Authenticator-app TOTP only in this iteration. Remove or disable Email/SMS and configurable OTP-expiry options because no delivery providers are configured and TOTP has a fixed time-step.
- Enabling 2FA is an enrollment flow, not a local checkbox update:
  1. The authenticated user requests enrollment for their own account.
  2. The server creates a temporary pending secret and returns a provisioning URI/manual key for the Authenticator app.
  3. The user enters a current TOTP code; the server validates it before storing the secret and setting the account's existing `TwoFactor` flag.
  4. Disabling 2FA requires a valid TOTP code. An administrator-only reset path is available for a lost Authenticator device.
- Store active and pending TOTP secrets only in Script Properties, keyed by normalized username. Never place secrets in the Users sheet, browser storage, logs, or returned employee objects. Pending enrollment expires and is not accepted for login.
- On password success for an account with 2FA enabled, do not issue a purchase session. Return a short-lived, one-use challenge identifier. The client then requests an OTP; only a valid OTP can complete login and create the regular purchase session.
- Expire and consume challenges after verification or the attempt limit. Reuse the server-side login throttling pattern where appropriate, and reject invalid, expired, replayed, or malformed codes without creating a session.
- Use a 30-second TOTP time step with a narrow clock-skew window, and reject reuse of an already accepted time step for the same account.
- Keep the OTP challenge only in page memory. Canceling the challenge returns to the normal login form and discards it.
- The UI displays the provisioning URI/manual key only during enrollment. It must not claim 2FA is active until server verification succeeds.

### 3. OT policy and employee eligibility

- Keep `overtimeCalc` as the per-employee eligibility flag already represented in the Users sheet. Save changes to the authenticated employee through the employee API; do not mutate `allEmployees` as if that were persistence.
- Add a system OT multiplier setting with a default of `1.5`, saved through `saveSystemConfig`. The employee UI makes the configured multiplier visible; the default matches the current policy text.
- Calculate OT only from imported attendance records and a valid assigned shift in `Roster`/the configured shift catalog. For an eligible employee, OT minutes are positive net attendance duration beyond planned shift duration. Subtract the supplied break minutes. Non-work shift codes do not generate OT.
- If an attendance row cannot be matched to a valid employee, shift, or schedule, report it as unresolved rather than estimating hours. Do not treat salary fields or sample values as attendance.

### 4. Employee RBAC

- Remove the disabled local RBAC table implementation and its dead success-shaped handlers.
- Keep role, primary store, allowed stores, and approval limit in the existing employee record and persist changes with the existing server-validated employee API. Preserve all unrelated employee fields when sending an update.
- Use the existing `UserModulePermissions` APIs and module permission editor for per-module grants. Each employee row links to that editor for the selected username rather than keeping a second, incomplete set of local checkboxes.
- Enforce authorization on the server; visibility of a button or module does not grant permission. Preserve existing role, branch-scope, and admin/superadmin restrictions.
- Use per-employee save actions to keep the mutation and result explicit. Show a spinner on the row being saved, disable its controls during the request, and keep unsaved edits after failure.

### 5. Attendance device configuration modules

The employee workspace will have two admin-only configuration modules, separate from the monthly attendance data view:

- **Module 1 — Device/adapter profile.** Select an implemented adapter, set a profile name, source type, device/branch label, timezone, and enabled state. The first supported adapters are the normalized CSV template and configurable CSV mapping adapter. Profiles select prebuilt behavior; they do not execute arbitrary URLs or code.
- **Module 2 — Field mapping and import rules.** For a CSV adapter, configure the delimiter, header row, column mapping, date/time formats, and source event values. Support paired shift rows and, where a source provides one punch per row, a generic IN/OUT event mapping that can be validated against the assigned Roster shift. Include a preview/validation step before importing.
- Store non-secret mappings and profile metadata in a versioned, validated `EmployeeAttendanceConfig` sheet. Any future API adapter credentials must be stored only in Script Properties, never in the config sheet or browser storage.
- Switching between existing adapters and changing supported CSV mappings must be configuration-only and must not require rebuilding/deploying the app. A new vendor protocol, authentication scheme, or unsupported file format requires a separately reviewed adapter implementation and rollout; configuration alone cannot make arbitrary protocols compatible.
- Invalid profiles fail closed. The selected profile and mapping version are stored with each import batch so historical attendance can be traced to the configuration used at import time.

### 6. Attendance import, monthly view, and close

- Replace the simulated device-sync toast and unreachable demo-rendering code with real APIs. Do not claim to connect to FaceID/fingerprint devices directly.
- Provide a downloadable canonical CSV template with UTF-8 headers:

  `employeeId,workDate,checkIn,checkOut,breakMinutes`

  `workDate` is `yyyy-MM-dd`; `checkIn` and `checkOut` are local `yyyy-MM-dd HH:mm` timestamps, allowing overnight shifts; `breakMinutes` is a non-negative integer (blank means zero). One row represents one employee's shift for one work date; duplicate employee/date rows are invalid. Empty punches are retained and displayed as incomplete instead of being inferred.
- The canonical template is always supported. Configured CSV adapters may map supported vendor exports into the same canonical record shape. Import one selected month per file. Validate the complete file and preview mapped rows before writing: profile/mapping version, header, timestamp formats, employee IDs, duplicate rows, break values, selected-month date range, and month-lock state. Invalid rows are reported with source row numbers; no invalid or ambiguous row is silently accepted.
- For event-per-row files, map explicit IN/OUT values and pair punches only when they can be assigned unambiguously to the employee's scheduled shift. Ambiguous or unpaired events remain unresolved/incomplete; never infer missing events or silently pair across employees or shifts.
- Store canonical records in a dedicated `EmployeeAttendance` sheet. Add explicit admin-only initializers for attendance data and configuration sheets plus a separate monthly-lock ledger; do not silently seed example attendance or overwrite incompatible populated sheets.
- Make imports idempotent using the employee/work-date key. Exact repeated rows are skipped; a conflicting record for the same employee and work date is reported and left unchanged. Record the source adapter/profile and mapping version with each import batch. Return import counts and row-level diagnostics.
- Load monthly records from Sheets, then filter/search and calculate KPI totals from persisted records. Show incomplete punches and unresolved shift matches. Empty/error results must not display fabricated totals.
- Monthly close is an admin-only server operation protected by a script lock. It records who closed the month and when, and rejects later imports or edits for that month. Do not close a month if validation or required data reads fail.
- Import and close actions use real `ActionFeedback` state, prevent duplicate requests, and restore controls in both success and failure handlers.

### Shared request feedback and error handling

- Use the existing `ActionFeedback` helper for every asynchronous server request in these flows.
- Start feedback only after client-side validation passes and a valid session/API is available. If a request cannot start, show an explicit error and do not leave controls disabled.
- Disable only the affected action group; avoid duplicate saves, duplicate PIN verification, and duplicate monthly imports/close requests.
- On success, update client state only from the server response. On application-level or transport errors, preserve edits and display an actionable error. Never report success for a local-only mutation.
- Do not log PINs, TOTP secrets/codes, challenge identifiers, or raw authentication payloads.

## Verification

- Add isolated server tests for PIN redaction/verification/throttling, TOTP enrollment and login challenges, failed/replayed/expired OTPs, employee OT persistence, RBAC authorization/scope, adapter-profile and mapping validation, paired-row/event CSV parsing, import idempotency, monthly close, and prevention of writes to locked months.
- Add UI tests for enrollment and OTP login steps, PIN approval, per-employee RBAC save, device-profile configuration/preview, CSV import diagnostics, monthly loading and close, repeated-click prevention, and restoration after both server and transport failures.
- Verify that unauthorized callers cannot write security settings, permissions, attendance, or monthly locks.
- Run focused tests, existing employee/RBAC/auth/retail-POS suites, JavaScript/build validation, and the GAS bundle build. Tests must not use a production spreadsheet or send real OTP/device requests.
- Manual rollout validation is separate: configure the Authenticator enrollment and admin PIN, select a prebuilt CSV adapter, preview/import a test file into a disposable spreadsheet, and verify month close there. Do not deploy or migrate production data as part of implementation.

## Acceptance criteria

1. POS manager authorization succeeds only through a server-side PIN check; no default PIN or client-side secret is accepted, and the secret is never exposed.
2. An account with 2FA enabled cannot receive a purchase session until a valid one-use TOTP challenge is completed.
3. 2FA state and OT eligibility survive reloads and are updated only after server confirmation.
4. Employee role/store/approval changes persist through the employee API, while module permissions persist through the existing permissions API with server-side authorization.
5. Attendance records and monthly totals come only from validated Sheet records; CSV import is idempotent and reports conflicts/incomplete rows.
6. A closed month rejects subsequent writes, and no UI message claims that a save, sync, verification, or close succeeded before the server confirms it.
7. Supported device profiles and CSV mappings can be selected/updated through configuration without rebuilding; unsupported protocols fail explicitly and require an adapter rollout.
8. Every affected asynchronous action shows a real spinner, blocks duplicate submission, and restores controls after success or failure.
9. Automated verification uses isolated fixtures and does not alter live Sheets, configure providers, or deploy code.

## Explicit exclusions

- Direct API/protocol integration with an unnamed biometric-device vendor. Prebuilt CSV export adapters and configurable field mappings are in scope.
- Email or SMS OTP delivery.
- Production spreadsheet migration, deployment, or automatic seeding of attendance data.
- Changing unrelated employee, payroll, or module permission policies beyond the behavior required above.
