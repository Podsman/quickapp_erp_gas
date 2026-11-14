# QuickApp activation setup

QuickApp identifies the current browser profile with a `WEB-...` value stored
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
4. Set `desktop/app-config.json`'s `webAppUrl` to the deployed URL in the
   form `https://script.google.com/macros/s/DEPLOYMENT_ID/exec`. The URL must
   identify the exact QuickApp deployment; the desktop shell blocks navigation
   to other web applications.
5. On a Windows build machine, install dependencies and build the installer:

   ```powershell
   npm install
   npm run dist:windows
   ```

6. Distribute the installer from `release/`. The packaged app includes the
   deployment URL from `desktop/app-config.json`.

For development, set `QUICKAPP_WEB_APP_URL` to the deployed URL and run
`npm run desktop`; the environment variable takes precedence over the config
file. The Electron app requires Windows PowerShell, access to the
`Win32_ComputerSystemProduct` SMBIOS UUID, and the registry `MachineGuid`.

## Activation behavior

The first launch needs an internet connection. Users enter an xpods.vn-issued
key; no QuickApp username is needed to activate a device. Apps Script validates
the key with xpods.vn and stores each successful key in an `App_Activations`
tab in the existing ERP workbook, immediately after `FoodSafetyLog`. A row is
bound to a `WEB-...` browser ID and stores the key, issuer expiry, cumulative
expiry, and validation status. Existing records in the legacy
`QUICKAPP_ACTIVATION_SPREADSHEET_ID` workbook are copied into the ERP workbook
once, with duplicate WebID/key pairs skipped.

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
can view the workbook. Restrict access to the ERP workbook accordingly.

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
