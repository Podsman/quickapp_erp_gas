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

const execFileAsync = promisify(execFile);
const ACTIVATION_CACHE_VERSION = 1;
let mainWindow;
let cachedDeviceFingerprint;
let configuredAppUrl;
let trustedGoogleusercontentUrl;

function getConfiguredAppUrl() {
  const environmentUrl = String(process.env.QUICKAPP_WEB_APP_URL || '').trim();
  if (environmentUrl) return validateConfiguredAppUrl(environmentUrl);
  let config;
  try {
    config = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, 'app-config.json'), 'utf8'));
  } catch (error) {
    throw new Error('desktop/app-config.json is missing or invalid. Configure the deployed /exec URL before building.');
  }
  return validateConfiguredAppUrl(config && config.webAppUrl);
}

async function getDeviceFingerprint() {
  if (cachedDeviceFingerprint) return cachedDeviceFingerprint;
  if (process.platform !== 'win32') {
    throw new Error('QuickApp Desktop hardware activation is currently supported on Windows only.');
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
    throw new Error('Activation bridge is only available to the QuickApp web application.');
  }
}

function registerBridgeHandlers() {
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
}

function createWindow(appUrl) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    title: 'Mini ERP Desktop',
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
    console.error('QuickApp renderer stopped:', details.reason);
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(appUrl).catch(error => {
    console.error('Unable to load QuickApp web app:', error);
    dialog.showErrorBox('Mini ERP Desktop', 'Không thể mở Mini ERP. Hãy kiểm tra URL triển khai và kết nối mạng.');
    app.quit();
  });
}

app.whenReady().then(() => {
  try {
    configuredAppUrl = getConfiguredAppUrl();
    registerBridgeHandlers();
    createWindow(configuredAppUrl);
  } catch (error) {
    dialog.showErrorBox('Mini ERP Desktop chưa được cấu hình', error.message);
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
