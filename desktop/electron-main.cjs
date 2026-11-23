const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, shell } = require('electron');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const {
  approveAppRedirect,
  DESKTOP_APP_ORIGIN,
  isAllowedExternalPurchaseUrl,
  isAllowedAppNavigation
} = require('./navigation.cjs');
const {
  createDeviceFingerprint,
  parseMachineGuid,
  parseSystemUuid
} = require('./device-fingerprint.cjs');
const {
  isCloudConfigReady,
  normalizeCloudConfig,
  readCloudConfigSync,
  validateCloudApiUrl,
  writeCloudConfigAtomically
} = require('./cloud-config.cjs');

const execFileAsync = promisify(execFile);
const ACTIVATION_CACHE_VERSION = 1;
const ROOT_DIR = path.resolve(__dirname, '..');
const RENDERER_ROOT = path.join(ROOT_DIR, 'dist-desktop', 'renderer');
const PARTIALS_ROOT = path.join(RENDERER_ROOT, 'partials');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject'
};

const LAZY_I18N_FILES = { vi: 'i18n_vi.html', en: 'i18n_en.html', fr: 'i18n_fr.html' };
const LAZY_MODAL_WHITELIST = new Set([
  'modal_lounge', 'modal_sales', 'modal_purchase', 'modal_employee',
  'modal_settings', 'modal_detention', 'modal_accounting', 'modal_reports',
  'modal_released_products', 'modal_warehouse', 'modal_promotions', 'modal_activation_admin'
]);

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    stream: true
  }
}]);

let mainWindow;
let cachedDeviceFingerprint;
let bundledConfig;
let cloudConfig;

function getBundledConfig() {
  if (bundledConfig) return bundledConfig;
  const configPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app-config.json')
    : path.join(__dirname, 'app-config.json');
  try {
    const parsed = JSON.parse(fsSync.readFileSync(configPath, 'utf8'));
    bundledConfig = {
      mode: 'cloud',
      defaultApiBaseUrl: String(parsed && parsed.defaultApiBaseUrl || '').trim()
    };
  } catch {
    bundledConfig = { mode: 'cloud', defaultApiBaseUrl: '' };
  }
  if (!app.isPackaged && process.env.XPODS_MINIERP_CLOUD_API_URL) {
    try {
      bundledConfig.defaultApiBaseUrl = validateCloudApiUrl(process.env.XPODS_MINIERP_CLOUD_API_URL);
    } catch {}
  }
  return bundledConfig;
}

function getCloudConfigPath() {
  return path.join(app.getPath('userData'), 'cloud-config.json');
}

async function ensureCloudConfigLoaded() {
  if (cloudConfig) return cloudConfig;
  const cfgPath = getCloudConfigPath();
  const existed = fsSync.existsSync(cfgPath);
  const loaded = readCloudConfigSync(cfgPath);
  if (!loaded.apiBaseUrl) {
    const defUrl = getBundledConfig().defaultApiBaseUrl;
    if (defUrl) {
      try { loaded.apiBaseUrl = validateCloudApiUrl(defUrl); } catch {}
    }
  }
  if (!existed) {
    cloudConfig = await writeCloudConfigAtomically(cfgPath, loaded);
  } else {
    cloudConfig = loaded;
  }
  return cloudConfig;
}

async function saveCloudConfig(patch) {
  const current = await ensureCloudConfigLoaded();
  const next = normalizeCloudConfig({ ...current, ...patch, clientId: current.clientId });
  cloudConfig = await writeCloudConfigAtomically(getCloudConfigPath(), next);
  return cloudConfig;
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
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
      !isAllowedAppNavigation(event.senderFrame.url, '', null)) {
    throw new Error('Desktop bridge is only available to the xPods-miniERP desktop application.');
  }
}

async function readLocalPartialFile(fileName) {
  const candidates = [
    path.join(PARTIALS_ROOT, fileName),
    path.join(ROOT_DIR, fileName)
  ];
  for (const p of candidates) {
    if (fsSync.existsSync(p)) {
      return fs.readFile(p, 'utf8');
    }
  }
  throw new Error(`Partial file not found: ${fileName}`);
}

async function handleStaticPartialRpc(method, args) {
  if (method === 'getI18nDictionary') {
    const lang = String(args && args[0] || '').toLowerCase();
    const fileName = LAZY_I18N_FILES[lang];
    if (!fileName) throw new Error('Unsupported language: ' + lang);
    const raw = await readLocalPartialFile(fileName);
    const match = raw.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
    return (match ? match[1] : raw).trim();
  }
  if (method === 'getModalPartial') {
    const name = String(args && args[0] || '').trim();
    if (!LAZY_MODAL_WHITELIST.has(name)) throw new Error('Unsupported modal partial: ' + name);
    return (await readLocalPartialFile(`${name}.html`)).trim();
  }
  if (method === 'getModalPartialsBatch') {
    const names = Array.isArray(args && args[0]) ? args[0] : String((args && args[0]) || '').split(',');
    const out = {};
    for (const rawName of names.slice(0, 12)) {
      const name = String(rawName || '').trim();
      if (!name || out[name]) continue;
      if (!LAZY_MODAL_WHITELIST.has(name)) throw new Error('Unsupported modal partial: ' + name);
      out[name] = (await readLocalPartialFile(`${name}.html`)).trim();
    }
    return out;
  }
  if (method === 'getUserManualHtml') {
    return (await readLocalPartialFile('user_manual.html')).trim();
  }
  return null;
}

async function cloudApiRequest(apiBaseUrl, endpoint, options = {}) {
  const baseUrl = validateCloudApiUrl(apiBaseUrl);
  const target = `${baseUrl}${endpoint}`;
  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs || 45000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(target, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    const text = await response.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Cloud API trả về dữ liệu không hợp lệ (HTTP ${response.status}).`);
    }
    if (!response.ok || json.ok === false || json.success === false) {
      throw new Error(json.message || `Cloud API lỗi HTTP ${response.status}.`);
    }
    return json;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('Kết nối tới Cloud API quá thời gian chờ. Vui lòng thử lại.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function renderHtmlToPdfBuffer(htmlBuffer) {
  const hiddenWin = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  try {
    const dataUrl = 'data:text/html;charset=utf-8;base64,' + htmlBuffer.toString('base64');
    await hiddenWin.loadURL(dataUrl);
    return await hiddenWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4'
    });
  } finally {
    if (!hiddenWin.isDestroyed()) hiddenWin.destroy();
  }
}

function registerAppProtocol() {
  protocol.handle('app', async request => {
    try {
      const reqUrl = new URL(request.url);
      if (reqUrl.hostname !== 'xpods-minierp') {
        return new Response('Not found', { status: 404 });
      }
      const pathname = decodeURIComponent(reqUrl.pathname || '/');
      let filePath;
      if (pathname === '/onboarding.html') {
        filePath = path.join(__dirname, 'onboarding.html');
      } else if (pathname === '/' || pathname === '/index.html') {
        filePath = path.join(RENDERER_ROOT, 'index.html');
      } else {
        const rel = pathname.replace(/^\/+/, '');
        const resolved = path.resolve(RENDERER_ROOT, rel);
        if (resolved !== RENDERER_ROOT && !resolved.startsWith(RENDERER_ROOT + path.sep)) {
          return new Response('Forbidden', { status: 403 });
        }
        filePath = resolved;
      }
      const content = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      return new Response(content, {
        status: 200,
        headers: { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' }
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function registerBridgeHandlers() {
  ipcMain.handle('quickapp:get-onboarding-info', async event => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    return { mode: 'cloud', apiBaseUrl: cfg.apiBaseUrl };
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
    const cfg = await ensureCloudConfigLoaded();
    if (!isCloudConfigReady(cfg)) return null;
    return {
      email: cfg.tenantEmail,
      tenantId: cfg.tenantId,
      tenantCode: cfg.tenantCode,
      companyName: cfg.companyName,
      apiBaseUrl: cfg.apiBaseUrl
    };
  });

  ipcMain.handle('xpods:open-onboarding', async event => {
    assertTrustedSender(event);
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`${DESKTOP_APP_ORIGIN}/onboarding.html`);
    }
    return true;
  });

  ipcMain.handle('xpods:rpc', async (event, { method, args, meta }) => {
    assertTrustedSender(event);
    const cleanMethod = String(method || '').trim();
    if (!cleanMethod) throw new Error('Missing RPC method.');

    const staticResult = await handleStaticPartialRpc(cleanMethod, args);
    if (staticResult !== null) return staticResult;

    const cfg = await ensureCloudConfigLoaded();
    if (!cfg.apiBaseUrl) {
      throw new Error('Ứng dụng chưa cấu hình Cloud API Server. Vui lòng hoàn tất Onboarding.');
    }

    const res = await cloudApiRequest(cfg.apiBaseUrl, `/api/rpc/${encodeURIComponent(cleanMethod)}`, {
      method: 'POST',
      headers: {
        'X-Client-Id': cfg.clientId,
        'X-Tenant-Id': cfg.tenantId || '',
        'X-Tenant-Email': (meta && meta.tenantEmail) || cfg.tenantEmail || '',
        'X-Session-Token': (meta && meta.sessionToken) || '',
        'X-Web-Id': (meta && meta.webId) || ''
      },
      body: { args: Array.isArray(args) ? args : [] }
    });
    return res.data;
  });

  ipcMain.handle('xpods:download-cloud-file', async (event, { url, sessionToken }) => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    if (!cfg.apiBaseUrl) throw new Error('Chưa cấu hình Cloud API Server.');
    const cleanPath = String(url || '').trim();
    if (!/^\/api\/(?:files|backups)\//.test(cleanPath)) {
      throw new Error('Đường dẫn tải tệp không hợp lệ.');
    }
    const response = await fetch(`${cfg.apiBaseUrl}${cleanPath}`, {
      headers: {
        Authorization: `Bearer ${String(sessionToken || '')}`
      }
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      let msg = `Không thể tải tệp (HTTP ${response.status}).`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed && parsed.message) msg = parsed.message;
      } catch {}
      throw new Error(msg);
    }

    let fileBuffer = Buffer.from(await response.arrayBuffer());
    const originalHeader = response.headers.get('x-original-file-name');
    let suggestedName = originalHeader ? decodeURIComponent(originalHeader) : path.basename(cleanPath);
    if (response.headers.get('x-render-pdf-from-html') === '1') {
      fileBuffer = await renderHtmlToPdfBuffer(fileBuffer);
      if (!/\.pdf$/i.test(suggestedName)) suggestedName += '.pdf';
    }

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('downloads'), suggestedName)
    });
    if (canceled || !filePath) return { saved: false };
    await fs.writeFile(filePath, fileBuffer);
    shell.openPath(filePath).catch(() => {});
    return { saved: true, filePath };
  });

  ipcMain.handle('xpods:onboarding-get-state', async event => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    return {
      ...cfg,
      defaultApiBaseUrl: getBundledConfig().defaultApiBaseUrl,
      isReady: isCloudConfigReady(cfg)
    };
  });

  ipcMain.handle('xpods:onboarding-test-connection', async (event, { apiBaseUrl }) => {
    assertTrustedSender(event);
    const normalizedUrl = validateCloudApiUrl(apiBaseUrl);
    const health = await cloudApiRequest(normalizedUrl, '/api/health', { method: 'GET', timeoutMs: 12000 });
    return { ...health, apiBaseUrl: normalizedUrl };
  });

  ipcMain.handle('xpods:onboarding-lookup-tax', async (event, { apiBaseUrl, taxCode }) => {
    assertTrustedSender(event);
    const normalizedUrl = validateCloudApiUrl(apiBaseUrl);
    return cloudApiRequest(normalizedUrl, '/api/onboarding/lookup-tax', {
      method: 'POST',
      body: { taxCode },
      timeoutMs: 15000
    });
  });

  ipcMain.handle('xpods:onboarding-create-tenant', async (event, payload) => {
    assertTrustedSender(event);
    const current = await ensureCloudConfigLoaded();
    const apiBaseUrl = validateCloudApiUrl(payload && payload.apiBaseUrl);
    const result = await cloudApiRequest(apiBaseUrl, '/api/onboarding/create-tenant', {
      method: 'POST',
      headers: { 'X-Client-Id': current.clientId },
      body: payload,
      timeoutMs: 60000
    });
    await saveCloudConfig({
      apiBaseUrl,
      tenantId: result.tenantId,
      tenantCode: result.tenantCode,
      tenantEmail: result.tenantEmail,
      companyName: result.companyName
    });
    return result;
  });

  ipcMain.handle('xpods:onboarding-join-tenant', async (event, payload) => {
    assertTrustedSender(event);
    const current = await ensureCloudConfigLoaded();
    const apiBaseUrl = validateCloudApiUrl(payload && payload.apiBaseUrl);
    const result = await cloudApiRequest(apiBaseUrl, '/api/onboarding/join-tenant', {
      method: 'POST',
      headers: { 'X-Client-Id': current.clientId },
      body: payload,
      timeoutMs: 25000
    });
    await saveCloudConfig({
      apiBaseUrl,
      tenantId: result.tenantId,
      tenantCode: result.tenantCode,
      tenantEmail: result.tenantEmail,
      companyName: result.companyName
    });
    return result;
  });

  ipcMain.handle('xpods:onboarding-launch-app', async event => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    if (!isCloudConfigReady(cfg)) {
      throw new Error('Vui lòng hoàn tất thiết lập kết nối doanh nghiệp trước khi vào ứng dụng.');
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`${DESKTOP_APP_ORIGIN}/index.html`);
    }
    return true;
  });

  ipcMain.handle('xpods:onboarding-reset-config', async event => {
    assertTrustedSender(event);
    await saveCloudConfig({
      tenantId: '',
      tenantCode: '',
      tenantEmail: '',
      companyName: ''
    });
    return true;
  });
}

function installMenu() {
  const template = [
    {
      label: 'Hệ thống',
      submenu: [
        {
          label: 'Thiết lập Cloud / Đổi doanh nghiệp',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.loadURL(`${DESKTOP_APP_ORIGIN}/onboarding.html`);
            }
          }
        },
        {
          label: 'Tải lại ứng dụng',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload();
          }
        },
        { type: 'separator' },
        { role: 'quit', label: 'Thoát' }
      ]
    },
    {
      label: 'Chỉnh sửa',
      submenu: [
        { role: 'undo', label: 'Hoàn tác' },
        { role: 'redo', label: 'Làm lại' },
        { type: 'separator' },
        { role: 'cut', label: 'Cắt' },
        { role: 'copy', label: 'Sao chép' },
        { role: 'paste', label: 'Dán' },
        { role: 'selectAll', label: 'Chọn tất cả' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(startUrl) {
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
    if (!isAllowedAppNavigation(targetUrl, '', null)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('will-redirect', (event, targetUrl, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) {
      event.preventDefault();
      return;
    }
    const approval = approveAppRedirect(targetUrl, mainWindow.webContents.getURL(), '', null);
    if (!approval.allowed) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('xPods-miniERP renderer stopped:', details.reason);
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.loadURL(startUrl).catch(error => {
    console.error('Unable to load xPods-miniERP desktop shell:', error);
    dialog.showErrorBox('xPods-miniERP', 'Không thể khởi chạy giao diện xPods-miniERP. Hãy kiểm tra bản dựng dist-desktop/renderer.');
    app.quit();
  });
}

app.whenReady().then(async () => {
  try {
    if (!fsSync.existsSync(path.join(RENDERER_ROOT, 'index.html'))) {
      throw new Error('Thiếu giao diện đã biên dịch (dist-desktop/renderer/index.html). Vui lòng chạy `npm run build:desktop` trước.');
    }
    registerAppProtocol();
    installMenu();
    registerBridgeHandlers();
    const cfg = await ensureCloudConfigLoaded();
    const startUrl = isCloudConfigReady(cfg)
      ? `${DESKTOP_APP_ORIGIN}/index.html`
      : `${DESKTOP_APP_ORIGIN}/onboarding.html`;
    createWindow(startUrl);
  } catch (error) {
    dialog.showErrorBox('xPods-miniERP lỗi khởi tạo', error.message || String(error));
    app.quit();
  }
});

app.on('activate', async () => {
  if (!mainWindow) {
    const cfg = await ensureCloudConfigLoaded();
    const startUrl = isCloudConfigReady(cfg)
      ? `${DESKTOP_APP_ORIGIN}/index.html`
      : `${DESKTOP_APP_ORIGIN}/onboarding.html`;
    createWindow(startUrl);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
