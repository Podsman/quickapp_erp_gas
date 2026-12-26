const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage, session, shell } = require('electron');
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
  isAllowedGasSubframeRedirect,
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
const {
  isCloudConfigReady,
  normalizeCloudConfig,
  readCloudConfigSync,
  sanitizeBrandShortName,
  sanitizeBusinessIndustry,
  sanitizeCompanyProfile,
  sanitizePriceRegions,
  validateBrandLogoDataUrl,
  validateCloudApiUrl,
  validatePostgresUrl,
  writeCloudConfigAtomically
} = require('./cloud-config.cjs');
const { createSupabaseDirectManager } = require('./supabase-direct.cjs');
const {
  CLOCK_ROLLBACK_TOLERANCE_MS,
  createTrialGuard,
  enforceFreshInstallResetIfNeeded,
  formatHardwareWebId
} = require('./trial-guard.cjs');
const { createDesktopAutoUpdater } = require('./auto-updater.cjs');

const execFileAsync = promisify(execFile);
const ACTIVATION_CACHE_VERSION = 1;
let trialGuardInstance = null;

function getTrialGuard() {
  if (!trialGuardInstance) {
    trialGuardInstance = createTrialGuard();
  }
  return trialGuardInstance;
}
const APP_PRODUCT_NAME = 'Annam Gourmet Distribution System';
const ROOT_DIR = path.resolve(__dirname, '..');
const RENDERER_ROOT = path.join(ROOT_DIR, 'dist-desktop', 'renderer');
const PARTIALS_ROOT = path.join(RENDERER_ROOT, 'partials');

if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('com.xpods.quickapp.desktop');
}

function getAppIconPath() {
  const candidates = [
    path.join(__dirname, 'assets', 'app-icon.ico'),
    path.join(__dirname, 'assets', 'app-icon.png')
  ];
  for (const rawPath of candidates) {
    const resolved = rawPath.includes('app.asar')
      ? rawPath.replace(/app\.asar(?=[\\/]|$)/, 'app.asar.unpacked')
      : rawPath;
    if (fsSync.existsSync(resolved)) return resolved;
    if (fsSync.existsSync(rawPath)) return rawPath;
  }
  return undefined;
}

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
  '.webp': 'image/webp',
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
let desktopAutoUpdater = null;
let cachedDeviceFingerprint;
let bundledConfig;
let cloudConfig;
let configuredGasUrl = '';
let trustedGoogleusercontentUrl = null;
let googleProvisioningSession = null;
let supabaseManager = null;

function getSupabaseManager() {
  if (!supabaseManager) {
    supabaseManager = createSupabaseDirectManager({
      userDataDir: app.getPath('userData'),
      rootDir: ROOT_DIR
    });
  }
  return supabaseManager;
}

function getBundledConfig() {
  if (bundledConfig) return bundledConfig;
  const configPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app-config.json')
    : path.join(__dirname, 'app-config.json');
  try {
    const parsed = JSON.parse(fsSync.readFileSync(configPath, 'utf8'));
    bundledConfig = {
      defaultMode: String(parsed && parsed.defaultMode || '').trim(),
      defaultApiBaseUrl: String(parsed && parsed.defaultApiBaseUrl || '').trim(),
      defaultGasWebAppUrl: String(parsed && parsed.defaultGasWebAppUrl || '').trim(),
      defaultGasOAuthClientId: String(parsed && parsed.defaultGasOAuthClientId || '').trim(),
      defaultGasBackendOwnerEmail: String(parsed && parsed.defaultGasBackendOwnerEmail || '').trim().toLowerCase()
    };
  } catch {
    bundledConfig = {
      defaultMode: '',
      defaultApiBaseUrl: '',
      defaultGasWebAppUrl: '',
      defaultGasOAuthClientId: '',
      defaultGasBackendOwnerEmail: ''
    };
  }
  if (!app.isPackaged) {
    if (process.env.XPODS_MINIERP_CLOUD_API_URL) {
      try { bundledConfig.defaultApiBaseUrl = validateCloudApiUrl(process.env.XPODS_MINIERP_CLOUD_API_URL); } catch {}
    }
    if (process.env.QUICKAPP_WEB_APP_URL || process.env.XPODS_MINIERP_WEB_APP_URL) {
      try {
        bundledConfig.defaultGasWebAppUrl = validateConfiguredAppUrl(
          process.env.QUICKAPP_WEB_APP_URL || process.env.XPODS_MINIERP_WEB_APP_URL
        );
      } catch {}
    }
    if (process.env.QUICKAPP_GOOGLE_OAUTH_CLIENT_ID || process.env.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID) {
      bundledConfig.defaultGasOAuthClientId = String(
        process.env.QUICKAPP_GOOGLE_OAUTH_CLIENT_ID || process.env.XPODS_MINIERP_GOOGLE_OAUTH_CLIENT_ID
      ).trim();
    }
    if (process.env.QUICKAPP_BACKEND_OWNER_EMAIL || process.env.XPODS_MINIERP_BACKEND_OWNER_EMAIL) {
      bundledConfig.defaultGasBackendOwnerEmail = String(
        process.env.QUICKAPP_BACKEND_OWNER_EMAIL || process.env.XPODS_MINIERP_BACKEND_OWNER_EMAIL
      ).trim().toLowerCase();
    }
  }
  return bundledConfig;
}

function getCloudConfigPath() {
  return path.join(app.getPath('userData'), 'cloud-config.json');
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

async function readGasTenantProfile() {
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

async function ensureCloudConfigLoaded() {
  if (cloudConfig) return cloudConfig;
  const cfgPath = getCloudConfigPath();
  const existed = fsSync.existsSync(cfgPath);
  const loaded = readCloudConfigSync(cfgPath);
  const bundled = getBundledConfig();
  if (!loaded.apiBaseUrl && bundled.defaultApiBaseUrl) {
    try { loaded.apiBaseUrl = validateCloudApiUrl(bundled.defaultApiBaseUrl); } catch {}
  }
  if (!loaded.gasWebAppUrl && bundled.defaultGasWebAppUrl) {
    try { loaded.gasWebAppUrl = validateConfiguredAppUrl(bundled.defaultGasWebAppUrl); } catch {}
  }
  if (!loaded.gasOAuthClientId && bundled.defaultGasOAuthClientId) {
    loaded.gasOAuthClientId = bundled.defaultGasOAuthClientId;
  }
  if (!loaded.gasBackendOwnerEmail && bundled.defaultGasBackendOwnerEmail) {
    loaded.gasBackendOwnerEmail = bundled.defaultGasBackendOwnerEmail;
  }
  if (!loaded.connectionMode && bundled.defaultMode) {
    loaded.connectionMode = bundled.defaultMode;
  }
  if (!loaded.connectionMode && loaded.gasWebAppUrl) {
    loaded.connectionMode = 'google_sheets';
  }
  if (!existed || (loaded.connectionMode === 'google_sheets' && loaded.gasWebAppUrl && !readCloudConfigSync(cfgPath).connectionMode)) {
    cloudConfig = await writeCloudConfigAtomically(cfgPath, loaded);
  } else {
    cloudConfig = normalizeCloudConfig(loaded);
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

async function getHardwareDeviceBinding() {
  const fingerprint = await getDeviceFingerprint();
  return {
    fingerprint,
    webId: formatHardwareWebId(fingerprint)
  };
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
    if (!validateActivationCache(cache)) return null;
    const maxSeen = Number(cache.maxSeenUtcMs) || Date.parse(cache.serverCheckedAt) || 0;
    if (maxSeen > 0 && Date.now() < maxSeen - CLOCK_ROLLBACK_TOLERANCE_MS) {
      return null;
    }
    return cache;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('The encrypted activation cache could not be read.');
  }
}

async function writeActivationCache(cache) {
  const deviceId = await getDeviceFingerprint();
  const maxSeen = Number(cache && cache.maxSeenUtcMs) || Date.parse((cache && cache.serverCheckedAt) || '') || 0;
  const effectiveNow = Math.max(Date.now(), maxSeen);
  if (maxSeen > 0 && Date.now() < maxSeen - CLOCK_ROLLBACK_TOLERANCE_MS) {
    throw new Error('Phát hiện đồng hồ máy tính bị chỉnh lùi ngày. Không thể ghi cache kích hoạt.');
  }
  if (!validateActivationCache(cache) || cache.deviceId !== deviceId ||
      Date.parse(cache.expiry) <= effectiveNow) {
    throw new Error('The activation cache data is invalid or belongs to another device.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows encrypted storage is unavailable.');
  }
  const normalizedCache = {
    ...cache,
    maxSeenUtcMs: effectiveNow
  };
  const destination = activationCachePath();
  const temporary = destination + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  const encrypted = safeStorage.encryptString(JSON.stringify(normalizedCache));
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
      !isAllowedAppNavigation(event.senderFrame.url, configuredGasUrl, trustedGoogleusercontentUrl)) {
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
  const baseUrl = String(apiBaseUrl || '').replace(/\/+$/, '');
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
      throw new Error(`Máy chủ API trả về dữ liệu không hợp lệ (HTTP ${response.status}).`);
    }
    if (!response.ok || json.ok === false || json.success === false) {
      throw new Error(json.message || `Máy chủ API lỗi HTTP ${response.status}.`);
    }
    return json;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('Kết nối quá thời gian chờ. Vui lòng thử lại.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveRuntimeTarget(cfg) {
  if (cfg.connectionMode === 'supabase_direct') {
    const secret = await getSupabaseManager().readSupabaseSecret();
    if (!secret || !secret.databaseUrl) {
      throw new Error('Thiếu chuỗi kết nối Supabase đã lưu. Vui lòng mở lại Onboarding (Ctrl+Shift+O).');
    }
    const started = await getSupabaseManager().ensureEmbeddedServer(secret.databaseUrl, secret.customMasterKey);
    return {
      baseUrl: started.url,
      headers: { 'X-Local-Bridge-Secret': started.localAuthToken }
    };
  }
  if (cfg.connectionMode === 'cloud_api') {
    return {
      baseUrl: validateCloudApiUrl(cfg.apiBaseUrl),
      headers: {}
    };
  }
  throw new Error('Chế độ hiện tại không sử dụng Cloud RPC.');
}

async function resolveOnboardingTarget(payload = {}) {
  const mode = String(payload.connectionMode || 'cloud_api');
  if (mode === 'supabase_direct') {
    let databaseUrl = String(payload.databaseUrl || '').trim();
    let customMasterKey = String(payload.customMasterKey || '').trim();
    if (!databaseUrl) {
      const saved = await getSupabaseManager().readSupabaseSecret();
      if (!saved) throw new Error('Vui lòng nhập chuỗi kết nối Supabase PostgreSQL.');
      databaseUrl = saved.databaseUrl;
      if (!customMasterKey) customMasterKey = saved.customMasterKey;
    }
    const started = await getSupabaseManager().ensureEmbeddedServer(databaseUrl, customMasterKey);
    return {
      mode: 'supabase_direct',
      databaseUrl,
      customMasterKey,
      baseUrl: started.url,
      headers: { 'X-Local-Bridge-Secret': started.localAuthToken }
    };
  }
  return {
    mode: 'cloud_api',
    baseUrl: validateCloudApiUrl(payload.apiBaseUrl),
    headers: {}
  };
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
      if (pathname === '/onboarding-invoice-presets.js') {
        const { INVOICE_PRESET_COUNTRIES, getBuiltinCountrySchema } = require('../server/country-flows/countrySchemaRegistry.cjs');
        const schemas = INVOICE_PRESET_COUNTRIES.map(code => {
          const { countryCode, name, status, defaults, onboardingSchema, invoiceProfile } = getBuiltinCountrySchema(code);
          return { countryCode, name, status, defaults, onboardingSchema, invoiceProfile };
        });
        return new Response(`window.onboardingInvoicePresets = ${JSON.stringify(schemas)};`, {
          headers: { 'Content-Type': 'application/javascript; charset=utf-8' }
        });
      }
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
        if (!fsSync.existsSync(filePath) && (rel.startsWith('assets/') || rel.startsWith(`assets${path.sep}`))) {
          const desktopAssetsRoot = path.join(__dirname, 'assets');
          const altPath = path.resolve(__dirname, rel);
          if (altPath.startsWith(desktopAssetsRoot + path.sep) && fsSync.existsSync(altPath)) {
            filePath = altPath;
          }
        }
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

async function resolveStartUrl() {
  const cfg = await ensureCloudConfigLoaded();
  const hasSecret = getSupabaseManager().hasSupabaseSecret();
  if (!isCloudConfigReady(cfg, { hasSupabaseSecret: hasSecret })) {
    configuredGasUrl = '';
    return `${DESKTOP_APP_ORIGIN}/onboarding.html`;
  }
  if (cfg.connectionMode === 'google_sheets') {
    await getSupabaseManager().stopEmbeddedServer();
    configuredGasUrl = cfg.gasWebAppUrl;
    trustedGoogleusercontentUrl = null;
    return cfg.gasWebAppUrl;
  }
  if (cfg.connectionMode === 'supabase_direct') {
    try {
      const secret = await getSupabaseManager().readSupabaseSecret();
      if (!secret) return `${DESKTOP_APP_ORIGIN}/onboarding.html`;
      await getSupabaseManager().ensureEmbeddedServer(secret.databaseUrl, secret.customMasterKey);
      configuredGasUrl = '';
      return `${DESKTOP_APP_ORIGIN}/index.html`;
    } catch {
      configuredGasUrl = '';
      return `${DESKTOP_APP_ORIGIN}/onboarding.html`;
    }
  }
  await getSupabaseManager().stopEmbeddedServer();
  configuredGasUrl = '';
  return `${DESKTOP_APP_ORIGIN}/index.html`;
}

function registerBridgeHandlers() {
  ipcMain.handle('quickapp:get-onboarding-info', async event => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    return {
      mode: cfg.connectionMode || 'cloud_api',
      apiBaseUrl: cfg.apiBaseUrl,
      backendOwnerEmail: cfg.gasBackendOwnerEmail || '',
      companyName: cfg.companyName || '',
      brandShortName: cfg.brandShortName || '',
      brandLogoDataUrl: cfg.brandLogoDataUrl || '',
      businessIndustry: cfg.businessIndustry || 'all_erp_dynamic',
      priceRegions: sanitizePriceRegions(cfg.priceRegions || (cfg.companyProfile && cfg.companyProfile.priceRegions)),
      companyProfile: cfg.companyProfile || {}
    };
  });

  ipcMain.handle('quickapp:get-app-version', event => {
    assertTrustedSender(event);
    return app.getVersion();
  });

  ipcMain.handle('quickapp:check-for-updates', async event => {
    assertTrustedSender(event);
    if (!desktopAutoUpdater) return { ok: false, reason: 'not-initialized' };
    return desktopAutoUpdater.checkForUpdates({ manual: true });
  });

  ipcMain.handle('quickapp:reload-app', async (event, payload) => {
    assertTrustedSender(event);
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
    trustedGoogleusercontentUrl = null;
    const requestedUrl = String(payload && payload.url || '').trim();
    if (requestedUrl && isAllowedAppNavigation(requestedUrl, configuredGasUrl, trustedGoogleusercontentUrl)) {
      await mainWindow.loadURL(requestedUrl);
      return { ok: true, reloadedUrl: requestedUrl };
    }
    if (configuredGasUrl) {
      await mainWindow.loadURL(configuredGasUrl);
      return { ok: true, reloadedUrl: configuredGasUrl };
    }
    mainWindow.reload();
    return { ok: true };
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
    const priceRegions = sanitizePriceRegions(cfg.priceRegions || (cfg.companyProfile && cfg.companyProfile.priceRegions));
    if (cfg.connectionMode === 'google_sheets') {
      const gasProfile = await readGasTenantProfile();
      if (!gasProfile) return null;
      return {
        ...gasProfile,
        brandShortName: cfg.brandShortName || '',
        brandLogoDataUrl: cfg.brandLogoDataUrl || '',
        businessIndustry: cfg.businessIndustry || 'all_erp_dynamic',
        priceRegions
      };
    }
    if (!isCloudConfigReady(cfg, { hasSupabaseSecret: getSupabaseManager().hasSupabaseSecret() })) {
      return null;
    }
    return {
      email: cfg.tenantEmail,
      tenantId: cfg.tenantId,
      tenantCode: cfg.tenantCode,
      companyName: cfg.companyName,
      brandShortName: cfg.brandShortName || '',
      brandLogoDataUrl: cfg.brandLogoDataUrl || '',
      businessIndustry: cfg.businessIndustry || 'all_erp_dynamic',
      priceRegions,
      companyProfile: cfg.companyProfile || {},
      apiBaseUrl: cfg.apiBaseUrl,
      connectionMode: cfg.connectionMode
    };
  });

  // Google Sheets OAuth provisioning handlers (for google_sheets mode)
  ipcMain.handle('quickapp:authenticate-google', async event => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    const clientId = String(cfg.gasOAuthClientId || '').trim();
    if (!clientId) {
      throw new Error('Chưa cấu hình Google OAuth Client ID (Desktop) trong màn hình Onboarding.');
    }
    if (googleProvisioningSession && googleProvisioningSession.expiresAt > Date.now()) {
      return { email: googleProvisioningSession.email, idToken: googleProvisioningSession.idToken };
    }
    googleProvisioningSession = await authorizeGoogleAccount({
      clientId,
      openExternal: url => shell.openExternal(url)
    });
    return {
      email: googleProvisioningSession.email,
      idToken: googleProvisioningSession.idToken
    };
  });

  ipcMain.handle('quickapp:create-tenant-spreadsheet', async event => {
    assertTrustedSender(event);
    if (!googleProvisioningSession || googleProvisioningSession.expiresAt <= Date.now()) {
      throw new Error('Phiên Google OAuth đã hết hạn. Vui lòng kết nối lại Google.');
    }
    const cfg = await ensureCloudConfigLoaded();
    const pending = await readPendingTenantProvisioning();
    const matchingPending = pending &&
      pending.email === googleProvisioningSession.email &&
      pending.subject === googleProvisioningSession.subject
      ? pending
      : null;
    return createTenantSpreadsheet({
      accessToken: googleProvisioningSession.accessToken,
      email: googleProvisioningSession.email,
      subject: googleProvisioningSession.subject,
      backendOwnerEmail: cfg.gasBackendOwnerEmail,
      pendingFileId: matchingPending && matchingPending.spreadsheetId,
      onCreated: async spreadsheetId => {
        await writeJsonAtomically(getTenantProvisioningPath(), {
          email: googleProvisioningSession.email,
          subject: googleProvisioningSession.subject,
          spreadsheetId
        });
      }
    });
  });

  ipcMain.handle('quickapp:save-tenant-profile', async (event, profile) => {
    assertTrustedSender(event);
    const email = String(profile && profile.email || '').trim().toLowerCase();
    const tenantId = String(profile && profile.tenantId || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{32}$/i.test(tenantId)) {
      throw new Error('Hồ sơ doanh nghiệp do Apps Script trả về không hợp lệ.');
    }
    await writeJsonAtomically(getTenantProfilePath(), { email, tenantId });
    await fs.rm(getTenantProvisioningPath(), { force: true });
    googleProvisioningSession = null;
    return { email, tenantId };
  });

  ipcMain.handle('xpods:open-onboarding', async event => {
    assertTrustedSender(event);
    trustedGoogleusercontentUrl = null;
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
    const target = await resolveRuntimeTarget(cfg);
    const hw = await getHardwareDeviceBinding();
    const rpcArgs = Array.isArray(args) ? [...args] : [];
    if (cleanMethod === 'getQuickappActivationStatus') {
      rpcArgs[0] = hw.webId;
    } else if (cleanMethod === 'activateQuickapp') {
      rpcArgs[1] = hw.webId;
    } else if (cleanMethod === 'loginUser') {
      rpcArgs[2] = hw.webId;
    } else if (['getAllDataForCache', 'getExportSyncState', 'downloadRequiredExport'].includes(cleanMethod)) {
      rpcArgs[0] = hw.webId;
    }

    const res = await cloudApiRequest(target.baseUrl, `/api/rpc/${encodeURIComponent(cleanMethod)}`, {
      method: 'POST',
      headers: {
        ...target.headers,
        'X-Client-Id': cfg.clientId,
        'X-Tenant-Id': cfg.tenantId || '',
        'X-Tenant-Email': (meta && meta.tenantEmail) || cfg.tenantEmail || '',
        'X-Session-Token': (meta && meta.sessionToken) || '',
        'X-Web-Id': hw.webId,
        'X-Client-Timezone': String((meta && meta.timeZone) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
      },
      body: { args: rpcArgs }
    });
    if (cleanMethod === 'getQuickappActivationStatus') {
      return getTrialGuard().reconcileActivationStatus({
        fingerprint: hw.fingerprint,
        dbStatus: res.data,
        dbServerNowMs: (res.data && Number(res.data.serverNowMs)) || 0
      });
    }
    if (cleanMethod === 'activateQuickapp' && res.data && res.data.success === true) {
      await getTrialGuard().recordPaidActivation({
        fingerprint: hw.fingerprint,
        result: res.data
      }).catch(() => {});
    }
    return res.data;
  });

  ipcMain.handle('xpods:download-cloud-file', async (event, { url, sessionToken }) => {
    assertTrustedSender(event);
    const cfg = await ensureCloudConfigLoaded();
    const target = await resolveRuntimeTarget(cfg);
    const cleanPath = String(url || '').trim();
    if (!/^\/api\/(?:files|backups)\//.test(cleanPath)) {
      throw new Error('Đường dẫn tải tệp không hợp lệ.');
    }
    const response = await fetch(`${target.baseUrl}${cleanPath}`, {
      headers: {
        ...target.headers,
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
    const bundled = getBundledConfig();
    const hasSupabaseSecret = getSupabaseManager().hasSupabaseSecret();
    return {
      ...cfg,
      hasSupabaseSecret,
      defaultMode: bundled.defaultMode,
      defaultApiBaseUrl: bundled.defaultApiBaseUrl,
      defaultGasWebAppUrl: bundled.defaultGasWebAppUrl,
      defaultGasOAuthClientId: bundled.defaultGasOAuthClientId,
      defaultGasBackendOwnerEmail: bundled.defaultGasBackendOwnerEmail,
      isReady: isCloudConfigReady(cfg, { hasSupabaseSecret })
    };
  });

  ipcMain.handle('xpods:onboarding-test-connection', async (event, { apiBaseUrl }) => {
    assertTrustedSender(event);
    const normalizedUrl = validateCloudApiUrl(apiBaseUrl);
    const health = await cloudApiRequest(normalizedUrl, '/api/health', { method: 'GET', timeoutMs: 12000 });
    return { ...health, apiBaseUrl: normalizedUrl };
  });

  ipcMain.handle('xpods:onboarding-test-supabase', async (event, { databaseUrl }) => {
    assertTrustedSender(event);
    return getSupabaseManager().testDirectSupabaseConnection(databaseUrl);
  });

  ipcMain.handle('xpods:onboarding-test-gas', async (event, { webAppUrl }) => {
    assertTrustedSender(event);
    const normalized = validateConfiguredAppUrl(webAppUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(normalized, { method: 'GET', redirect: 'follow', signal: controller.signal });
      if (!response.ok && response.status >= 400) {
        throw new Error(`Google Apps Script phản hồi HTTP ${response.status}. Hãy kiểm tra quyền truy cập Web App (Anyone).`);
      }
      return { ok: true, status: response.status, webAppUrl: normalized };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Kết nối Google Apps Script quá thời gian chờ.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('xpods:onboarding-save-gas', async (event, payload) => {
    assertTrustedSender(event);
    const gasWebAppUrl = validateConfiguredAppUrl(payload && payload.webAppUrl);
    const gasOAuthClientId = String(payload && payload.googleOAuthClientId || '').trim();
    const gasBackendOwnerEmail = String(payload && payload.backendOwnerEmail || '').trim().toLowerCase();

    if (gasOAuthClientId && !/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(gasOAuthClientId)) {
      throw new Error('Google OAuth Client ID (Desktop) không đúng định dạng.');
    }
    if (gasBackendOwnerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(gasBackendOwnerEmail)) {
      throw new Error('Email tài khoản vận hành Apps Script không hợp lệ.');
    }

    const brandShortName = sanitizeBrandShortName(payload && payload.brandShortName);
    const brandLogoDataUrl = validateBrandLogoDataUrl(payload && payload.brandLogoDataUrl, { strict: true });
    const current = await ensureCloudConfigLoaded();
    const businessIndustry = payload && payload.businessIndustry !== undefined
      ? sanitizeBusinessIndustry(payload.businessIndustry)
      : sanitizeBusinessIndustry(current.businessIndustry);
    const priceRegions = payload && payload.priceRegions !== undefined
      ? sanitizePriceRegions(payload.priceRegions)
      : sanitizePriceRegions(current.priceRegions || (current.companyProfile && current.companyProfile.priceRegions));
    const nextProfile = sanitizeCompanyProfile({
      ...(current.companyProfile || {}),
      brandShortName,
      businessIndustry,
      priceRegions
    });

    await getSupabaseManager().stopEmbeddedServer();
    await saveCloudConfig({
      connectionMode: 'google_sheets',
      gasWebAppUrl,
      gasOAuthClientId,
      gasBackendOwnerEmail,
      brandShortName,
      brandLogoDataUrl,
      businessIndustry,
      priceRegions,
      companyProfile: nextProfile
    });
    return { ok: true, success: true, gasWebAppUrl, brandShortName, brandLogoDataUrl, businessIndustry, priceRegions };
  });

  ipcMain.handle('xpods:onboarding-save-branding', async (event, payload) => {
    assertTrustedSender(event);
    const current = await ensureCloudConfigLoaded();
    const brandShortName = sanitizeBrandShortName(payload && payload.brandShortName);
    const brandLogoDataUrl = validateBrandLogoDataUrl(payload && payload.brandLogoDataUrl, { strict: true });
    const businessIndustry = payload && payload.businessIndustry !== undefined
      ? sanitizeBusinessIndustry(payload.businessIndustry)
      : sanitizeBusinessIndustry(current.businessIndustry);
    const priceRegions = payload && payload.priceRegions !== undefined
      ? sanitizePriceRegions(payload.priceRegions)
      : sanitizePriceRegions(current.priceRegions || (current.companyProfile && current.companyProfile.priceRegions));
    const nextProfile = sanitizeCompanyProfile({
      ...(current.companyProfile || {}),
      brandShortName,
      businessIndustry,
      priceRegions
    });
    await saveCloudConfig({
      brandShortName,
      brandLogoDataUrl,
      businessIndustry,
      priceRegions,
      companyProfile: nextProfile
    });
    return { success: true, brandShortName, brandLogoDataUrl, businessIndustry, priceRegions, companyProfile: nextProfile };
  });

  ipcMain.handle('xpods:onboarding-lookup-tax', async (event, payload) => {
    assertTrustedSender(event);
    const target = await resolveOnboardingTarget(payload);
    return cloudApiRequest(target.baseUrl, '/api/onboarding/lookup-tax', {
      method: 'POST',
      headers: target.headers,
      body: {
        taxCode: payload && payload.taxCode,
        country: payload && payload.country
      },
      timeoutMs: 15000
    });
  });

  async function persistOnboardedTenantConfig(target, result, fallbackCompany = {}) {
    const businessIndustry = sanitizeBusinessIndustry(
      result.businessIndustry ||
      (result.companyProfile && result.companyProfile.businessIndustry) ||
      fallbackCompany.businessIndustry
    );
    const priceRegions = sanitizePriceRegions(
      result.priceRegions ||
      (result.companyProfile && result.companyProfile.priceRegions) ||
      fallbackCompany.priceRegions
    );
    const companyProfile = sanitizeCompanyProfile({
      ...(result.companyProfile && typeof result.companyProfile === 'object' ? result.companyProfile : fallbackCompany),
      companyName: result.companyName || fallbackCompany.companyName || '',
      brandShortName: result.brandShortName || fallbackCompany.brandShortName || '',
      businessIndustry,
      priceRegions,
      email: result.tenantEmail || fallbackCompany.email || ''
    });
    const baseFields = {
      tenantId: result.tenantId,
      tenantCode: result.tenantCode,
      tenantEmail: result.tenantEmail,
      companyName: result.companyName,
      brandShortName: result.brandShortName || '',
      brandLogoDataUrl: result.brandLogoDataUrl || '',
      businessIndustry,
      priceRegions,
      companyProfile
    };
    if (target.mode === 'supabase_direct') {
      const parsed = validatePostgresUrl(target.databaseUrl);
      await getSupabaseManager().writeSupabaseSecret({
        databaseUrl: target.databaseUrl,
        customMasterKey: target.customMasterKey
      });
      await saveCloudConfig({
        connectionMode: 'supabase_direct',
        supabaseHasUrl: true,
        supabaseHostLabel: `${parsed.host}:${parsed.port}`,
        apiBaseUrl: '',
        ...baseFields
      });
    } else {
      await getSupabaseManager().stopEmbeddedServer();
      await saveCloudConfig({
        connectionMode: 'cloud_api',
        apiBaseUrl: target.baseUrl,
        supabaseHasUrl: false,
        supabaseHostLabel: '',
        ...baseFields
      });
    }
  }

  ipcMain.handle('xpods:onboarding-create-tenant', async (event, payload) => {
    assertTrustedSender(event);
    const current = await ensureCloudConfigLoaded();
    const target = await resolveOnboardingTarget(payload);
    const hw = await getHardwareDeviceBinding();
    const result = await cloudApiRequest(target.baseUrl, '/api/onboarding/create-tenant', {
      method: 'POST',
      headers: { ...target.headers, 'X-Client-Id': current.clientId, 'X-Web-Id': hw.webId },
      body: { ...(payload && typeof payload === 'object' ? payload : {}), webId: hw.webId },
      timeoutMs: 60000
    });
    const rawCompany = (payload && payload.company) || {};
    const rawBranch = (payload && payload.branch) || {};
    await persistOnboardedTenantConfig(target, result, {
      ...rawCompany,
      ...rawBranch,
      companyName: rawCompany.companyName || rawCompany.name || result.companyName || ''
    });
    await getTrialGuard().reconcileActivationStatus({
      fingerprint: hw.fingerprint,
      dbStatus: result && result.activation ? result.activation : null,
      dbServerNowMs: (result && result.activation && Number(result.activation.serverNowMs)) || 0,
      isFreshInstall: true
    }).catch(() => {});
    return result;
  });

  ipcMain.handle('xpods:onboarding-join-tenant', async (event, payload) => {
    assertTrustedSender(event);
    const current = await ensureCloudConfigLoaded();
    const target = await resolveOnboardingTarget(payload);
    const hw = await getHardwareDeviceBinding();
    const result = await cloudApiRequest(target.baseUrl, '/api/onboarding/join-tenant', {
      method: 'POST',
      headers: { ...target.headers, 'X-Client-Id': current.clientId, 'X-Web-Id': hw.webId },
      body: { ...(payload && typeof payload === 'object' ? payload : {}), webId: hw.webId },
      timeoutMs: 25000
    });
    await persistOnboardedTenantConfig(target, result);
    await getTrialGuard().reconcileActivationStatus({
      fingerprint: hw.fingerprint,
      dbStatus: null,
      isFreshInstall: true
    }).catch(() => {});
    return result;
  });

  ipcMain.handle('xpods:onboarding-launch-app', async event => {
    assertTrustedSender(event);
    const startUrl = await resolveStartUrl();
    if (startUrl === `${DESKTOP_APP_ORIGIN}/onboarding.html`) {
      throw new Error('Vui lòng hoàn tất cấu hình kết nối trước khi vào ứng dụng.');
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(startUrl);
    }
    return true;
  });

  ipcMain.handle('xpods:onboarding-reset-config', async event => {
    assertTrustedSender(event);
    await getSupabaseManager().stopEmbeddedServer();
    await getSupabaseManager().clearSupabaseSecret();
    await saveCloudConfig({
      connectionMode: '',
      supabaseHasUrl: false,
      supabaseHostLabel: '',
      tenantId: '',
      tenantCode: '',
      tenantEmail: '',
      companyName: '',
      brandShortName: '',
      brandLogoDataUrl: '',
      businessIndustry: 'all_erp_dynamic'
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
          label: 'Thiết lập kết nối / Đổi chế độ (Onboarding)',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: () => {
            trustedGoogleusercontentUrl = null;
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.loadURL(`${DESKTOP_APP_ORIGIN}/onboarding.html`);
            }
          }
        },
        {
          label: 'Tải lại ứng dụng',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            trustedGoogleusercontentUrl = null;
            if (configuredGasUrl) {
              mainWindow.loadURL(configuredGasUrl).catch(() => mainWindow.reload());
            } else {
              mainWindow.reload();
            }
          }
        },
        {
          label: 'Kiểm tra cập nhật...',
          click: () => {
            if (desktopAutoUpdater) {
              desktopAutoUpdater.checkForUpdates({ manual: true }).catch(() => {});
            }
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
    title: APP_PRODUCT_NAME,
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const cleanUrl = String(url || '').trim();
    // Cho phép mở cửa sổ Xem trước bản in (Print Preview) được tạo qua window.open('', '_blank')
    if (!cleanUrl || cleanUrl === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1200,
          height: 860,
          autoHideMenuBar: false,
          title: `Xem trước bản in — ${APP_PRODUCT_NAME}`,
          icon: getAppIconPath(),
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true
          }
        }
      };
    }
    if (isAllowedAppNavigation(cleanUrl, configuredGasUrl, trustedGoogleusercontentUrl)) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(cleanUrl).catch(error => {
          console.error('Unable to reload app window to updated URL:', error);
        });
      }
      return { action: 'deny' };
    }
    if (isAllowedExternalPurchaseUrl(cleanUrl)) {
      shell.openExternal(cleanUrl).catch(error => {
        console.error('Unable to open the Podsman Enterprise license shop:', error);
      });
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', childWindow => {
    const printMenu = Menu.buildFromTemplate([
      {
        label: 'In ấn',
        submenu: [
          {
            label: 'In trang này',
            accelerator: 'CmdOrCtrl+P',
            click: () => {
              if (!childWindow.isDestroyed()) {
                childWindow.webContents.print({ silent: false, printBackground: true }, () => {});
              }
            }
          },
          { type: 'separator' },
          { role: 'close', label: 'Đóng cửa sổ in' }
        ]
      }
    ]);
    childWindow.setMenu(printMenu);
    childWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (targetUrl && targetUrl !== 'about:blank') {
        event.preventDefault();
      }
    });
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl, configuredGasUrl, trustedGoogleusercontentUrl)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('will-redirect', (event, targetUrl, _isInPlace, isMainFrame) => {
    if (isMainFrame === false) {
      if (!isAllowedGasSubframeRedirect(targetUrl)) {
        event.preventDefault();
      }
      return;
    }
    const approval = approveAppRedirect(
      targetUrl,
      mainWindow.webContents.getURL(),
      configuredGasUrl,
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

  mainWindow.loadURL(startUrl).catch(error => {
    console.error('Unable to load desktop shell:', error);
    dialog.showErrorBox(APP_PRODUCT_NAME, 'Không thể mở ứng dụng Annam Gourmet Distribution System. Hãy kiểm tra lại kết nối hoặc cấu hình trong Onboarding (Ctrl+Shift+O).');
    app.quit();
  });
}

app.whenReady().then(async () => {
  try {
    if (!fsSync.existsSync(path.join(RENDERER_ROOT, 'index.html'))) {
      throw new Error('Thiếu giao diện đã biên dịch (dist-desktop/renderer/index.html). Vui lòng chạy `npm run build:desktop` trước.');
    }
    registerAppProtocol();
    const installReset = await enforceFreshInstallResetIfNeeded({
      userDataDir: app.getPath('userData'),
      resourcesPath: process.resourcesPath || '',
      clearSessionStorage: () => session.defaultSession.clearStorageData({
        storages: ['localstorage', 'indexdb', 'cookies', 'cachestorage']
      })
    });
    if (installReset && installReset.reset) {
      cloudConfig = null;
    }
    installMenu();
    registerBridgeHandlers();
    desktopAutoUpdater = createDesktopAutoUpdater({
      app,
      dialog,
      getMainWindow: () => mainWindow,
      productName: APP_PRODUCT_NAME
    });
    const startUrl = await resolveStartUrl();
    createWindow(startUrl);
    desktopAutoUpdater.start();
  } catch (error) {
    dialog.showErrorBox(`${APP_PRODUCT_NAME} — Lỗi khởi tạo`, error.message || String(error));
    app.quit();
  }
});

app.on('activate', async () => {
  if (!mainWindow) {
    const startUrl = await resolveStartUrl();
    createWindow(startUrl);
  }
});

app.on('before-quit', () => {
  if (desktopAutoUpdater) {
    desktopAutoUpdater.stop();
  }
  if (supabaseManager) {
    supabaseManager.stopEmbeddedServer().catch(() => {});
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
