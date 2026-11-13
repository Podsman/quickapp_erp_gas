# QuickApp Desktop activation setup

QuickApp's normal Google Apps Script URL cannot read Windows hardware IDs.
Users must open the deployed application through the Windows Electron desktop
shell; direct browser access displays an instruction instead of allowing
activation.

## Configure and deploy

1. Deploy the Apps Script project as a web app (`Execute as: Me`, access as
   required by the organization). Authorize the deployment owner to access the
   ERP spreadsheet and make external requests to `www.xpods.vn`.
2. Deploy the updated project, including `activation_backend.gs` and the
   activation HTML partials.
3. From the Apps Script editor, run `initializeQuickappActivationStorage`
   once as the deployment owner and approve the requested spreadsheet access.
   The activation spreadsheet is created privately and its ID is saved in
   Script Properties. The first xpods.vn validation may also require the owner
   to authorize external requests before users can activate.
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
key; no QuickApp username is needed to activate a device. Apps Script calls
the existing xpods.vn license validator and records only successful activations in an
`App_Activations` sheet inside a separate, private Google spreadsheet created
under the Apps Script deployment owner's account. Its ID is stored in the
`QUICKAPP_ACTIVATION_SPREADSHEET_ID` Script Property. Do not move this sheet
into the shared ERP workbook: sheet protection alone does not hide key values
from users who can view that workbook. The sheet stores the key because the
server uses it for future online validation. The activation record is bound
to the hardware fingerprint; all existing active users can still log in on
the activated computer with their own password.

The UI also displays a stable `WEB-...` machine label derived from the
hardware fingerprint for users to identify or copy. The full SHA-256
fingerprint remains the value sent to xpods.vn and stored for device matching.

The desktop shell stores the device fingerprint as a SHA-256 digest of the
SMBIOS UUID and Windows MachineGuid, never the source identifiers. It encrypts
the local activation cache using Windows-protected Electron storage. The
fingerprint can change after a motherboard or OS replacement and is not
tamper-proof hardware attestation. xpods.vn must support a signed native
challenge or TPM-backed key before stronger device authenticity can be
claimed.

On temporary network loss, a previously validated, unexpired cache keeps the
activation gate open. First activation still requires connectivity, and
revocation cannot be detected until the service is reachable. The app does
not store the user's password in the activation cache.
