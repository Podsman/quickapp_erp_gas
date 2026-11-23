# Google Drive per-tenant onboarding design

## Status

Approved for specification. The first-time provisioning flow must create a new,
empty ERP database in the tenant owner's Google Drive. Employees continue to
use the existing ERP username/password login and share that tenant database.

## Context

The Windows installer is an Electron shell that loads the deployed Apps Script
web application; it does not contain the ERP backend. The Apps Script project
currently runs as its deployer, allows public web-app access, and uses a
hard-coded spreadsheet fallback plus globally stored spreadsheet configuration.
The ERP also has a `Users` sheet and supports multiple employee accounts.

Consequently, making the entire Apps Script deployment run as each accessing
Google user would route employees to different workbooks and break the existing
shared-company login model. Google OAuth is therefore used only to provision
and authorize the tenant owner's spreadsheet. Normal ERP operations continue
to run as the Apps Script deployment owner and must select a workbook by the
authenticated ERP tenant/session.

## Goals

- On first use, let a tenant owner authenticate with Google and create one
  spreadsheet owned by that Google account.
- Create ERP sheet structure and default configuration only. Do not copy
  products, users, transactions, settings, or other content from the existing
  workbook.
- Let employees continue using their existing ERP login flow against the same
  company database.
- Reuse the tenant's workbook on later launches and recover safely from
  interrupted setup without creating duplicate workbooks.
- Keep tenant selection server-validated; never accept an arbitrary spreadsheet
  ID from an ERP client request.
- Leave the legacy workbook untouched and never silently fall back to it for a
  newly provisioned tenant.

## Non-goals

- Migrating or cloning historical data from the old workbook.
- Replacing ERP username/password authentication with Google sign-in for every
  employee.
- Creating a separate Apps Script deployment for every tenant.
- Supporting a shared database across different tenant owners.

## Recommended architecture

### Provisioning identity and ownership

The Electron app starts a Google OAuth 2.0 authorization-code flow with PKCE in
the system browser. The requested identity is the tenant owner's verified
Google account; the user is never asked to provide a Google password to
xPods-miniERP. Request only the scopes needed to identify the account and create and
share the newly created file. Use a public desktop OAuth client ID; do not ship
a client secret. Keep access and ID tokens only for the provisioning session
and do not save them in the desktop configuration or activation cache.

After consent, the desktop main process creates a new Google spreadsheet in the
authenticated user's Drive using the Google Sheets/Drive APIs. It shares that
file as an editor with the configured Apps Script deployment-owner account.
The onboarding UI must disclose that the application backend owner receives
editor access so the existing execute-as-deployer backend can operate the
workbook. The tenant owner remains the file owner and can revoke this access;
revocation makes the ERP unavailable until access is restored.

The Electron app stores only the non-secret tenant locator needed to reopen
the ERP (verified tenant email and registry tenant ID) in its per-user
configuration. It does not store OAuth tokens or accept a spreadsheet ID from
the renderer. The employee login is scoped to this tenant locator while
username/password validation continues to use the tenant's ERP `Users` sheet.

The desktop sends the tenant email, spreadsheet ID, and short-lived Google
identity proof to a dedicated Apps Script registration function over HTTPS.
The backend validates the token's issuer, audience, expiration, verified-email
claim, and stable subject. It also checks that the spreadsheet is accessible
to the deployment owner and owned by the verified tenant account before
registering it. Email text alone is never treated as proof of identity.

### Tenant registry and database routing

Maintain a restricted tenant registry owned by the Apps Script deployment
owner. Each row records a normalized tenant email, verified Google subject,
spreadsheet ID, provisioning state, schema version, and timestamps. Do not put
tenant spreadsheet IDs in shared `ScriptProperties` as one global active
database setting.

The tenant owner email acts as the organization identifier during setup and
ERP login. The existing employee username/password flow remains in use. The
server resolves the organization to a registry entry during login, validates
the employee against that tenant's `Users` sheet, and binds the resolved
tenant ID to the server-issued session. Subsequent backend operations resolve
the spreadsheet from the validated session, not a client-provided ID or email.
Unknown, disabled, or uninitialized tenants fail closed.

Refactor spreadsheet access behind an explicit tenant-aware resolver. All
backend modules that currently use the fixed spreadsheet ID, a shared
`MASTER_DATA_SHEET_ID`, or an unqualified active spreadsheet must either use
the resolved tenant spreadsheet or be explicitly classified as deployment
administration. Master-data configuration must not leak a global workbook
choice across tenants.

### Provisioning and initialization lifecycle

1. On first launch, show a setup screen that asks the tenant owner to connect
   Google. A plain email field may be used for confirmation/display, but not
   for authentication.
2. If the verified Google account already has an active registry entry, reuse
   its spreadsheet and do not create another one.
3. Otherwise create the owner-owned spreadsheet, share it with the backend
   owner, and register it as `initializing`.
4. Run an idempotent bootstrap initializer against that explicit spreadsheet.
   Create required system sheets, headers, schema/configuration defaults, and
   the initial ERP administrator account. Do not invoke broad public setup
   methods using an untrusted client token; the bootstrap must accept the
   explicit workbook and enforce its own server-side authorization.
5. Mark the tenant `ready` only after all required initialization steps succeed.
   The tenant can then use its existing ERP login flow.

Use a per-tenant lock and persist the spreadsheet ID before schema setup. If
the process stops after file creation, the next attempt resumes initialization
on the same spreadsheet. Keep the pending file ID in the Electron user's
non-secret provisioning state and mark app-created files with an
application-private Drive property so a retry can find the file after local
state is lost. Re-authenticate Google before retrying; never persist OAuth
tokens to make recovery work. Initializers must be safe to run more than once.
Expose actionable failure status and permit retry; do not report success until
the registry and required sheets are consistent.

The first tenant owner is the initial ERP administrator. Bootstrap must
provide a secure first-login/password enrollment flow rather than storing a
default or plaintext password.

## Security and privacy

- Keep the Apps Script deployment in execute-as-deployer mode for the normal
  ERP runtime so employee accounts share one database.
- Treat the verified Google subject as the stable tenant-owner identity; use
  normalized email for display and login organization selection.
- Validate the OAuth identity on the server and verify file ownership and
  backend-owner access before adding the tenant to the registry.
- Keep the registry and any tenant-routing/session state inaccessible to
  clients. Bind sessions to a tenant, and reject cross-tenant spreadsheet
  selection.
- Keep the old fixed spreadsheet ID out of tenant-mode fallbacks. Existing
  workbook contents remain untouched and must not be copied by onboarding.
- Do not log OAuth tokens, passwords, or sensitive sheet contents.
- Show the user which deployment-owner account receives editor permission.

## Failure handling

- Google consent denied or identity unavailable: stop onboarding and show that
  Google authorization is required; do not create or select a database.
- Spreadsheet creation or sharing fails: report the step and actionable
  recovery. Do not register a ready tenant.
- Token invalid, email unverified, wrong OAuth audience, or file owner mismatch:
  reject registration without changing the tenant registry.
- Registry write fails after file creation: retain enough authenticated
  provisioning state to locate and reuse the file on retry; do not create a
  second file automatically.
- Schema setup partially fails: keep the tenant in `initializing`, return
  module-level errors, and allow idempotent retry.
- Registry entry missing/disabled, tenant session invalid, or database access
  revoked: fail with a visible error; never fall back to the old workbook.

## Rollout

1. Configure and verify the Google OAuth consent screen and desktop OAuth
   client; keep secrets out of the installer.
2. Provision and protect the deployment-owner tenant registry.
3. Add tenant routing and explicit-workbook initialization while preserving
   existing behavior for the current deployment until tenant onboarding is
   ready.
4. Build and deploy the onboarding-capable Apps Script and Electron versions.
5. Test a new tenant end to end using a non-production Google account.
6. Enable the new first-run flow. Preserve the legacy workbook and a documented
   administrative recovery path; do not migrate it implicitly.

## Validation plan

- OAuth flow rejects wrong audience, expired tokens, unverified emails, and
  email-only requests.
- Provisioned spreadsheet owner equals the authenticated Google account; the
  deployment owner receives only the explicitly disclosed editor access.
- The first launch creates the required empty schema/configuration and an
  initial administrator, with no legacy data copied.
- Reopening or retrying for the same tenant reuses one spreadsheet.
- Simulated interruptions at creation, sharing, registry write, and schema
  setup recover without duplicates or false-ready status.
- Two tenants with identical employee usernames authenticate and read/write
  only their own spreadsheets; invalid or swapped tenant identifiers are
  rejected.
- Existing employee login behavior and activation flows remain functional.
- No tenant request can reach the old hard-coded database through fallback,
  active-spreadsheet behavior, or global master-data configuration.
