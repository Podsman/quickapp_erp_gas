# xPods-miniERP activation setup

xPods-miniERP identifies the current browser profile with a `WEB-...` value stored
in local storage; it does not use a Windows hardware ID for this activation
flow. A new deployment link in the same browser storage origin reuses that
WebID. If the origin or browser profile changes, the browser cannot read the
old WebID and the user may need to activate that new browser context again.

## Configure and deploy

1. Deploy the Apps Script project as a web app (`Execute as: Me`, access as
   required by the organization). Authorize the deployment owner to access the
   ERP spreadsheet and make external requests to `www.xpods.vn`.
2. Deploy the updated project, including `activation_backend.gs` and the
   activation HTML partials.
3. From the Apps Script editor, run `initializeQuickappActivationStorage`
   once as the deployment owner and approve the requested spreadsheet access.
   This creates `App_Activations` in the existing ERP workbook immediately
   after `FoodSafetyLog` and migrates legacy activation records when configured.
   The first xpods.vn validation may also require the owner to authorize
   external requests before users can activate.
4. On the Windows build machine, configure the publisher environment. These
   deployment-wide values are embedded into the installer; customers do not
   edit `app-config.json`:

   ```powershell
   npm install
   $env:XPODS_MINIERP_WEB_APP_URL = "https://script.google.com/macros/s/DEPLOYMENT_ID/exec"
   $env:XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID = "DESKTOP_OAUTH_CLIENT_ID"
   $env:XPODS_MINIERP_BACKEND_OWNER_EMAIL = "runtime-owner@example.com"
   npm run dist:windows
   ```

   The build validates all three values and stops with a clear message if any
   are missing or invalid. It removes its temporary config after packaging.
5. Distribute `release/xPods-miniERP-Setup-<version>.exe`. The first launch
   opens a Vietnamese setup wizard automatically for a new tenant.

For development, use `desktop/app-config.json` or set `QUICKAPP_WEB_APP_URL`,
`QUICKAPP_GOOGLE_OAUTH_CLIENT_ID`, and `QUICKAPP_BACKEND_OWNER_EMAIL`, then
run `npm run desktop`. The Electron app requires Windows PowerShell, access to the
`Win32_ComputerSystemProduct` SMBIOS UUID, and the registry `MachineGuid`.

## New company database onboarding

Tenant mode creates a separate, empty ERP spreadsheet in each business owner's
Google Drive. It creates the default ERP schema and the initial administrator;
it does not copy data from the legacy workbook. The deployment owner remains
the Apps Script runtime account, employees continue to use their existing ERP
login flow, and all tenant spreadsheets must grant that runtime account Editor
access.

Before enabling tenant mode:

1. In Google Cloud, create an OAuth client with application type **Desktop app**
   and configure the OAuth consent screen for the intended business accounts.
   The desktop app requests `openid`, `email`, and `drive.file`. For an app in
   Testing status, add the business owner's account as a test user.
2. Set the three `XPODS_MINIERP_*` publisher environment variables before
   building the installer as described above.
3. In Apps Script **Project Settings → Script properties**, set
   `QUICKAPP_GOOGLE_OAUTH_CLIENT_ID` to the same Desktop OAuth client ID.
4. Deploy the Apps Script web app as the existing runtime owner and confirm
   that the owner can access Sheets and make external requests. In the editor,
   run `setupQuickappTenantOnboarding()` as that owner to create the private
   tenant registry, then run `enableQuickappTenantMode()` as the owner. The
   second function refuses to enable the mode if the OAuth client ID is missing.
   Enabling tenant mode switches ERP reads and writes to registered tenant
   spreadsheets; there is no fallback to the old workbook.
5. Re-deploy the Apps Script web app after the code changes, then build and
   distribute the installer using the steps above.

On first launch, a Vietnamese setup wizard appears automatically. The business
owner connects Google in the system browser; the wizard displays the runtime
account that will receive Editor access, then creates a new Sheet in the owner's
Drive and initializes the blank ERP schema and two initial accounts:
`admin` / `admin` and `users` / `123456`. Both accounts must change their
password on first login; the server blocks ERP operations until that change
succeeds. The `users` account is assigned the first configured branch, or
remains unassigned until the administrator configures a branch. Each Google
account can register one company database; employees do not need Google OAuth
or a separate Sheet.

The tenant registry and activation records are private to the deployment
owner. Keep the Apps Script deployment and registry restricted to trusted
administrators. A Google Workspace administrator may need to approve the
OAuth consent screen or allow the Desktop OAuth client for the organization.

## Activation behavior

The first launch needs an internet connection. Users enter an xpods.vn-issued
key; no xPods-miniERP username is needed to activate a device. Apps Script validates
the key with xpods.vn and stores each successful key in an `App_Activations`
tab. In legacy single-workbook mode, that tab is in the existing ERP workbook,
immediately after `FoodSafetyLog`; in tenant mode, it is in the private tenant
registry so activation can be checked before an ERP user signs in. A row is
bound to a `WEB-...` browser ID and stores the key, issuer expiry, cumulative
expiry, and validation status. Existing records in the legacy
`QUICKAPP_ACTIVATION_SPREADSHEET_ID` workbook are migrated once when activation
storage is initialized, with duplicate WebID/key pairs skipped.

In tenant mode, a new WebID is automatically issued one server-recorded
`XPM-TRIAL-...` trial key for 30 days. The trial is bound to that browser's
WebID and cannot be reused on another WebID; after it expires, the device must
be activated with a valid xpods.vn-issued key. Clearing browser storage creates
a new WebID and may qualify for a separate trial.

The `QUICKAPP_*` Script Properties and internal bridge/storage identifiers
remain unchanged for compatibility with existing deployments. They are
internal configuration names, not the product or installer name.

Each distinct key contributes its remaining xpods.vn term to the WebID's
cumulative expiry once. Re-validating the same key does not grant the same
days again; an issuer-side increase to that key's expiry only credits the
whole-day difference. On startup, the app checks the WebID's active keys with
xpods.vn. Previously validated term remains available until the cumulative
expiry, so deployment changes do not require entering the same keys again.
Generic issuer validation failures do not erase a previously granted term;
explicit issuer revocations and administrator revocations still block access.
The activation screen and Settings show the remaining cumulative days. The
browser cache contains the WebID and expiry, not the key.

**Workbook access warning:** `App_Activations` stores full product keys.
Protecting the tab prevents edits but does not hide its values from people who
can view the workbook. Restrict access to the ERP workbook or tenant registry
accordingly.

The UI displays a stable `WEB-...` browser ID for users to identify or copy.
The stored key is validated against that same WebID when the app is opened.

The WebID is generated once and saved in the browser's local storage. It
continues to identify the same browser profile across deployment versions
served from the same storage origin. Clearing browser storage or changing
browser profiles creates a new WebID. The local cache stores the WebID and
expiry only; the full product key remains server-side in the ERP workbook.

On temporary network loss, a previously validated, unexpired cache keeps the
activation gate open. First activation still requires connectivity, and
revocation cannot be detected until the service is reachable. The app does
not store the user's password in the activation cache.
