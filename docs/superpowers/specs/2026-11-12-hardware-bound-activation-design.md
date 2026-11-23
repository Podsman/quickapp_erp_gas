# Hardware-Bound Software Activation Design

## Context

Quickapp is a Google Apps Script web application. Its browser frontend cannot
read a physical device identifier. The referenced `minh-quang-enterprise`
project has an Electron desktop shell and a license activation flow that calls
`https://www.xpods.vn/api/validate-key.php` with `key_value`, `hwid`, and
`platform`. The key is issued and validated by xpods.vn; Quickapp should record
the successful activation and use that record to recognize a device on later
visits.

The existing Quickapp login is backed by `Users` and creates a
`purchaseSession`. Activation must run before that login without replacing
password authentication or changing account permissions.

## Design

Add a Windows Electron desktop shell to Quickapp. It opens the deployed
Quickapp web application and exposes a narrow, read-only native bridge for the
device identifier. The Electron main process derives a stable fingerprint
from the Windows SMBIOS system UUID and Windows MachineGuid, normalizes the
values, and returns only a domain-separated SHA-256 digest to the renderer.
Raw hardware identifiers are not sent to Apps Script or stored in the
activation sheet. If either required identifier is unavailable or invalid,
activation fails with an actionable error; it must not silently fall back to a
browser-generated UUID.

The hardware fingerprint is a stable identifier, not a cryptographic proof
that a request originated from that physical computer. It can change after
motherboard/OS replacement and may be spoofed or cloned. Strong device
attestation would require xpods.vn to support a native-held signing key or
TPM-backed challenge. The first implementation does not claim that guarantee.

The original web URL cannot obtain a hardware identifier. When opened in a
regular browser without the native bridge, the app displays a clear
instruction to use the Quickapp desktop application instead of accepting a
browser ID.

## Activation flow

1. Electron obtains the device fingerprint and provides it to the frontend
   through a context-isolated preload API.
2. Before login, the frontend asks Apps Script to check the activation sheet
   for an unexpired record bound to that fingerprint.
3. If an active record exists, the app proceeds to the existing login screen.
   The user must still enter their normal password.
4. If there is no active record, the activation screen requests only an
   xpods.vn-issued key. The native shell automatically retrieves the hardware
   fingerprint and displays a stable `WEB-...` label derived from it. Apps
   Script validates the key with the xpods.vn validation endpoint using the
   full hardware fingerprint and its existing `platform: "web"` request
   contract.
5. Only a successful xpods.vn response with a valid expiry may create or
   update an activation record. A failed, malformed, or expired response
   never activates the app. Do not copy the hard-coded success-key exception
   present in the reference project's client/server code.
6. On success, store the key, fingerprint, activation/expiry timestamps,
   validation status, and validator response metadata in a dedicated
   `App_Activations` sheet. Enforce one active activation per fingerprint and
   reject conflicting device/key bindings with a clear reactivation message.
   The full key is retained because the validator must be able to recheck it;
   protect the sheet as sensitive license data.
7. Cache the successful activation locally using Electron's OS-protected
   storage. The cache is bound to the same fingerprint and contains the
   validator expiry and last successful server-validation time. On temporary
   network failure, an unexpired cache keeps the activation gate open and
   does not clear an already signed-in UI session. Initial activation still
   requires a network connection. When connectivity returns, the server
   record and xpods.vn validator are checked again; revocation cannot be
   learned while offline.
8. A changed fingerprint, expired key, invalid cache, or explicit validator
   rejection requires online revalidation/reactivation. Replacing a device
   may also require the key issuer to reset its prior device binding.

## Server and data boundaries

- Add activation check and activation mutation functions in Apps Script.
- Perform xpods.vn requests from Apps Script with `UrlFetchApp`; never put
  validator credentials or bypass rules in frontend code.
- Treat client-provided fingerprint as an identifier, not trusted proof.
  Bind activation checks, login progression, and any activation-scoped
  session state to the server's activation record.
- Keep activation data separate from `Users` in a dedicated private
  spreadsheet whose ID is stored in Script Properties; do not store passwords
  or login sessions in the activation sheet.
- Preserve `loginUser`, password validation, lockout behavior, and
  `purchaseSession` semantics. Activation success only advances to login.
- Bind the activated desktop device to the authenticated session. Any active
  xPods-miniERP user may sign in on the activated PC.
- Keep `App_Activations` in the private activation spreadsheet created by the
  deployment owner. Do not place license keys in the shared ERP workbook or
  return stored keys to the frontend.

## Failure behavior

- Missing desktop bridge or invalid hardware identifiers: show a desktop-app
  or device-support message; do not allow activation or login.
- Missing/invalid key, xpods rejection, timeout, malformed response, or
  missing expiry: show an explicit error and keep the activation form open.
- Existing conflicting activation: explain that the key/device binding needs
  review or issuer reset; do not overwrite another device's record.
- Apps Script or xpods.vn unavailable: allow a previously validated,
  unexpired, fingerprint-matched local cache to keep the activation gate
  open; otherwise show a retryable connectivity error.
- Expired cache or validator expiry: require online validation and do not
  turn an offline error into a successful activation.

## Scope

- Initial native target is Windows desktop.
- Activation does not require an xPods-miniERP username; existing password login
  remains mandatory after device activation.
- This work does not change the xpods.vn key-generation service or implement
  TPM/client-key attestation.
- The web-only deployment remains unable to activate without the desktop
  shell.

## Verification

- Test native fingerprint normalization, hashing, missing/default SMBIOS
  values, and stable output for the same machine inputs.
- Test browser-only access is blocked from activation and directs users to
  the desktop shell.
- Stub the xpods.vn response and verify valid keys create one device-bound
  sheet record, while invalid keys, errors, expired/missing expiry, and
  conflicting bindings do not.
- Verify a matching active record skips activation but still requires the
  existing login password; another fingerprint requires activation.
- Verify cached activation is accepted only for its matching fingerprint and
  before expiry, and transient outages do not clear an already active UI
  session. Verify first activation and expired cache fail closed offline.
- Run focused Apps Script activation/login tests, Electron bridge tests, and
  the existing Quickapp regression checks.
