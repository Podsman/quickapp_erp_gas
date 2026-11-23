const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require('electron');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const {
  approveAppRedirect,
  isAllowedExternalPurchaseUrl,
  isAllowedAppNavigation,
  validateConfiguredAppUrl
} = require('./navigation.cjs');
const {
  createDeviceFingerprint,
  parseMachineGuid,
  parseSystemUuid
} = require('./device-fingerprint.cjs');
const {
  authorizeGoogleAccount,
  createTenantSpreadsheet
} = require('./google-oauth.cjs');

const execFileAsync = promisify(execFile);
const ACTIVATION_CACHE_VERSION = 1;
let mainWindow;
let cachedDeviceFingerprint;
let configuredAppUrl;
let desktopConfig;
let trustedGoogleusercontentUrl;
let googleProvisioningSession;

function getConfiguredAppUrl() {
  try {
    return validateConfiguredAppUrl(getDesktopConfig().webAppUrl);
  } catch {
    throw new Error('Bản cài xPods-miniERP thiếu URL triển khai hợp lệ. Vui lòng tải lại bộ cài từ nhà cung cấp.');
  }
}

function getDesktopConfig() {
  if (desktopConfig) return desktopConfig;
  const configPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app-config.json')
    : path.join(__dirname, 'app-config.json');
  let fileConfig;
  try {
    fileConfig = JSON.parse(require('node:fs').readFileSync(configPath, 'utf8'));
  } catch {
    throw new Error('Bản cài xPods-miniERP thiếu cấu hình triển khai. Vui lòng tải lại bộ cài từ nhà cung cấp.');
  }
  if (!fileConfig || typeof fileConfig !== 'object' || Array.isArray(fileConfig)) {
    throw new Error('Cấu hình xPods-miniERP không hợp lệ. Vui lòng tải lại bộ cài từ nhà cung cấp.');
  }
  const developmentOverrides = app.isPackaged ? {} : {
    webAppUrl: process.env.QUICKAPP_WEB_APP_URL,
    googleOAuthClientId: process.env.QUICKAPP_GOOGLE_OAUTH_CLIENT_ID,
    backendOwnerEmail: process.env.QUICKAPP_BACKEND_OWNER_EMAIL
  };
  desktopConfig = {
    webAppUrl: String(developmentOverrides.webAppUrl || fileConfig.webAppUrl || '').trim(),
    googleOAuthClientId: String(developmentOverrides.googleOAuthClientId || fileConfig.googleOAuthClientId || '').trim(),
    backendOwnerEmail: String(developmentOverrides.backendOwnerEmail || fileConfig.backendOwnerEmail || '').trim().toLowerCase()
  };
  if (!/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(desktopConfig.googleOAuthClientId) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(desktopConfig.backendOwnerEmail)) {
    throw new Error('Bản cài xPods-miniERP chưa hoàn tất cấu hình. Vui lòng tải lại bộ cài từ nhà cung cấp.');
  }
  return desktopConfig;
}

function getTenantProfilePath() {
  return path.join(app.getPath('userData'), 'tenant-profile.json');
}

function getTenantProvisioningPath() {
  return path.join(app.getPath('userData'), 'tenant-provisioning.json');
}

async function writeJsonAtomically(destination, value) {
  const temporary = destination + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx' });
  try {
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

async function readTenantProfile() {
  try {
    const profile = JSON.parse(await fs.readFile(getTenantProfilePath(), 'utf8'));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email || '') ||
        !/^[a-f0-9]{32}$/i.test(profile.tenantId || '')) {
      throw new Error('The saved tenant profile is invalid.');
    }
    return { email: profile.email, tenantId: profile.tenantId };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('The saved tenant profile could not be read.');
  }
}

async function readPendingTenantProvisioning() {
  try {
    const pending = JSON.parse(await fs.readFile(getTenantProvisioningPath(), 'utf8'));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pending.email || '') ||
        !/^[a-zA-Z0-9_-]{20,}$/.test(pending.spreadsheetId || '') ||
        typeof pending.subject !== 'string' || !pending.subject) {
      throw new Error('The pending tenant state is invalid.');
    }
    return pending;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('The pending tenant provisioning state could not be read.');
  }
}

async function authenticateGoogleAccount() {
  const config = getDesktopConfig();
  if (googleProvisioningSession && googleProvisioningSession.expiresAt > Date.now()) {
    return { email: googleProvisioningSession.email, idToken: googleProvisioningSession.idToken };
  }
  googleProvisioningSession = await authorizeGoogleAccount({
    clientId: String(config.googleOAuthClientId || '').trim(),
    openExternal: url => shell.openExternal(url)
  });
  return {
    email: googleProvisioningSession.email,
    idToken: googleProvisioningSession.idToken
  };
}

async function createTenantDriveSpreadsheet() {
  if (!googleProvisioningSession || googleProvisioningSession.expiresAt <= Date.now()) {
    throw new Error('Google authorization expired. Connect Google again.');
  }
  const config = getDesktopConfig();
  const pending = await readPendingTenantProvisioning();
  const matchingPending = pending &&
    pending.email === googleProvisioningSession.email &&
    pending.subject === googleProvisioningSession.subject
    ? pending
    : null;
  const created = await createTenantSpreadsheet({
    accessToken: googleProvisioningSession.accessToken,
    email: googleProvisioningSession.email,
    subject: googleProvisioningSession.subject,
    backendOwnerEmail: config.backendOwnerEmail,
    pendingFileId: matchingPending && matchingPending.spreadsheetId,
    onCreated: async spreadsheetId => {
      await writeJsonAtomically(getTenantProvisioningPath(), {
        email: googleProvisioningSession.email,
        subject: googleProvisioningSession.subject,
        spreadsheetId
      });
    }
  });
  return created;
}

async function saveTenantProfile(profile) {
  const email = String(profile && profile.email || '').trim().toLowerCase();
  const tenantId = String(profile && profile.tenantId || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{32}$/i.test(tenantId)) {
    throw new Error('The tenant profile returned by Apps Script is invalid.');
  }
  await writeJsonAtomically(getTenantProfilePath(), { email, tenantId });
  await fs.rm(getTenantProvisioningPath(), { force: true });
  googleProvisioningSession = null;
  return { email, tenantId };
}

async function getDeviceFingerprint() {
  if (cachedDeviceFingerprint) return cachedDeviceFingerprint;
  if (process.platform !== 'win32') {
    throw new Error('xPods-miniERP hardware activation is currently supported on Windows only.');
  }

  const [systemResult, machineResult] = await Promise.all([
    execFileAsync('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop).UUID'
    ], { timeout: 8000, windowsHide: true }),
    execFileAsync('reg.exe', [
      'query',
      'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
      '/v',
      'MachineGuid'
    ], { timeout: 5000, windowsHide: true })
  ]);
  cachedDeviceFingerprint = createDeviceFingerprint(
    parseSystemUuid(systemResult.stdout),
    parseMachineGuid(machineResult.stdout)
  );
  return cachedDeviceFingerprint;
}

function activationCachePath() {
  return path.join(app.getPath('userData'), 'activation-cache.enc');
}

function validateActivationCache(cache) {
  return cache &&
    cache.version === ACTIVATION_CACHE_VERSION &&
    /^[a-f0-9]{64}$/.test(cache.deviceId || '') &&
    Number.isFinite(Date.parse(cache.expiry)) &&
    Number.isFinite(Date.parse(cache.serverCheckedAt));
}

async function readActivationCache() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows encrypted storage is unavailable.');
  }
  try {
    const encrypted = await fs.readFile(activationCachePath());
    const cache = JSON.parse(safeStorage.decryptString(encrypted));
    return validateActivationCache(cache) ? cache : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('The encrypted activation cache could not be read.');
  }
}

async function writeActivationCache(cache) {
  const deviceId = await getDeviceFingerprint();
  if (!validateActivationCache(cache) || cache.deviceId !== deviceId ||
      Date.parse(cache.expiry) <= Date.now()) {
    throw new Error('The activation cache data is invalid or belongs to another device.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows encrypted storage is unavailable.');
  }
  const destination = activationCachePath();
  const temporary = destination + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  const encrypted = safeStorage.encryptString(JSON.stringify(cache));
  await fs.writeFile(temporary, encrypted, { flag: 'wx' });
  try {
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

async function clearActivationCache() {
  await fs.rm(activationCachePath(), { force: true });
}

function assertTrustedSender(event) {
  if (event.senderFrame !== event.sender.mainFrame ||
      !isAllowedAppNavigation(event.senderFrame.url, configuredAppUrl, trustedGoogleusercontentUrl)) {
    throw new Error('Desktop bridge is only available to the xPods-miniERP web application.');
  }
}

function registerBridgeHandlers() {
  ipcMain.handle('quickapp:get-onboarding-info', async event => {
    assertTrustedSender(event);
    const config = getDesktopConfig();
    return { backendOwnerEmail: config.backendOwnerEmail };
  });
  ipcMain.handle('quickapp:get-device-fingerprint', async event => {
    assertTrustedSender(event);
    return getDeviceFingerprint();
  });
  ipcMain.handle('quickapp:read-activation-cache', async event => {
    assertTrustedSender(event);
    return readActivationCache();
  });
  ipcMain.handle('quickapp:write-activation-cache', async (event, cache) => {
    assertTrustedSender(event);
    return writeActivationCache(cache);
  });
  ipcMain.handle('quickapp:clear-activation-cache', async event => {
    assertTrustedSender(event);
    return clearActivationCache();
  });
  ipcMain.handle('quickapp:read-tenant-profile', async event => {
    assertTrustedSender(event);
    return readTenantProfile();
  });
  ipcMain.handle('quickapp:authenticate-google', async event => {
    assertTrustedSender(event);
    return authenticateGoogleAccount();
  });
  ipcMain.handle('quickapp:create-tenant-spreadsheet', async event => {
    assertTrustedSender(event);
    return createTenantDriveSpreadsheet();
  });
  ipcMain.handle('quickapp:save-tenant-profile', async (event, profile) => {
    assertTrustedSender(event);
    return saveTenantProfile(profile);
  });
}

function createWindow(appUrl) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    title: 'xPods-miniERP',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalPurchaseUrl(url)) {
      shell.openExternal(url).catch(error => {
        console.error('Unable to open the Podsman Enterprise license shop:', error);
      });
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl, configuredAppUrl, trustedGoogleusercontentUrl)) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-redirect', (event, targetUrl, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) {
      event.preventDefault();
      return;
    }
    const approval = approveAppRedirect(
      targetUrl,
      mainWindow.webContents.getURL(),
      configuredAppUrl,
      trustedGoogleusercontentUrl
    );
    if (!approval.allowed) {
      event.preventDefault();
      return;
    }
    trustedGoogleusercontentUrl = approval.trustedGoogleusercontentUrl;
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('xPods-miniERP renderer stopped:', details.reason);
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(appUrl).catch(error => {
    console.error('Unable to load xPods-miniERP web app:', error);
    dialog.showErrorBox('xPods-miniERP', 'Không thể mở xPods-miniERP. Hãy kiểm tra URL triển khai và kết nối mạng.');
    app.quit();
  });
}

app.whenReady().then(() => {
  try {
    desktopConfig = null;
    getDesktopConfig();
    configuredAppUrl = getConfiguredAppUrl();
    registerBridgeHandlers();
    createWindow(configuredAppUrl);
  } catch (error) {
    dialog.showErrorBox('xPods-miniERP chưa được cấu hình', error.message);
    app.quit();
  }
});

app.on('activate', () => {
  if (!mainWindow && configuredAppUrl) {
    createWindow(configuredAppUrl);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
