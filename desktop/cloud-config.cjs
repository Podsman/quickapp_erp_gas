const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { validateConfiguredAppUrl } = require('./navigation.cjs');

const CONNECTION_MODES = ['supabase_direct', 'google_sheets', 'cloud_api'];
const GOOGLE_DESKTOP_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateCloudApiUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    throw new Error('Vui lòng nhập địa chỉ Cloud API Server (ví dụ: https://erp-api.example.com).');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Địa chỉ Cloud API Server không hợp lệ.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Địa chỉ Cloud API Server phải bắt đầu bằng https:// hoặc http://.');
  }
  if (!parsed.hostname) {
    throw new Error('Địa chỉ Cloud API Server thiếu tên miền hoặc IP.');
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function validatePostgresUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    throw new Error('Vui lòng nhập chuỗi kết nối Supabase PostgreSQL (Session pooler).');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Chuỗi kết nối PostgreSQL không hợp lệ. Nếu mật khẩu có ký tự đặc biệt (@, #, /), hãy mã hóa URL.');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('Chuỗi kết nối phải bắt đầu bằng postgresql:// hoặc postgres://.');
  }
  if (!parsed.hostname) {
    throw new Error('Chuỗi kết nối PostgreSQL thiếu tên máy chủ (host).');
  }
  const host = parsed.hostname;
  const port = parsed.port || '5432';
  const database = (parsed.pathname || '/postgres').replace(/^\//, '') || 'postgres';
  return {
    uri: input,
    host,
    port,
    database,
    isSupabaseTransactionPooler: port === '6543',
    isSupabaseDirectIpv6: /^db\.[^.]+\.supabase\.co$/i.test(host)
  };
}

function deriveSharedSupabaseMasterKey(databaseUrl, customSecret = '') {
  const custom = String(customSecret || '').trim();
  if (custom) {
    return crypto.createHash('sha256').update(`custom:${custom}`, 'utf8').digest('hex');
  }
  const parsed = validatePostgresUrl(databaseUrl);
  return crypto.createHash('sha256')
    .update(`${parsed.host.toLowerCase()}/${parsed.database}:xpods-direct-v1`, 'utf8')
    .digest('hex');
}

function generateClientId() {
  return `CLT-${crypto.randomBytes(16).toString('hex')}`;
}

function normalizeCloudConfig(raw = {}) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  let apiBaseUrl = '';
  if (String(obj.apiBaseUrl || '').trim()) {
    try {
      apiBaseUrl = validateCloudApiUrl(obj.apiBaseUrl);
    } catch {
      apiBaseUrl = '';
    }
  }

  let gasWebAppUrl = '';
  if (String(obj.gasWebAppUrl || '').trim()) {
    try {
      gasWebAppUrl = validateConfiguredAppUrl(obj.gasWebAppUrl);
    } catch {
      gasWebAppUrl = '';
    }
  }

  const rawOAuthId = String(obj.gasOAuthClientId || '').trim();
  const gasOAuthClientId = GOOGLE_DESKTOP_CLIENT_ID_PATTERN.test(rawOAuthId) ? rawOAuthId : '';

  const rawOwnerEmail = String(obj.gasBackendOwnerEmail || '').trim().toLowerCase();
  const gasBackendOwnerEmail = EMAIL_PATTERN.test(rawOwnerEmail) ? rawOwnerEmail : '';

  const tenantId = /^[a-f0-9]{32}$/i.test(String(obj.tenantId || '').trim())
    ? String(obj.tenantId).trim().toLowerCase()
    : '';
  const tenantEmailRaw = String(obj.tenantEmail || '').trim().toLowerCase();
  const tenantEmail = EMAIL_PATTERN.test(tenantEmailRaw) ? tenantEmailRaw : '';
  const tenantCode = String(obj.tenantCode || '').trim().toUpperCase();
  const companyName = String(obj.companyName || '').trim();

  const supabaseHasUrl = Boolean(obj.supabaseHasUrl);
  const supabaseHostLabel = String(obj.supabaseHostLabel || '').trim();

  let connectionMode = String(obj.connectionMode || '').trim();
  if (!CONNECTION_MODES.includes(connectionMode)) {
    if (apiBaseUrl && tenantId && tenantEmail) connectionMode = 'cloud_api';
    else if (supabaseHasUrl && tenantId && tenantEmail) connectionMode = 'supabase_direct';
    else if (gasWebAppUrl) connectionMode = 'google_sheets';
    else connectionMode = '';
  }

  const language = ['vi', 'en', 'fr'].includes(String(obj.language || '').trim())
    ? String(obj.language).trim()
    : 'vi';
  const clientId = /^CLT-[a-f0-9]{16,64}$/i.test(String(obj.clientId || '').trim())
    ? String(obj.clientId).trim()
    : generateClientId();

  return {
    connectionMode,
    apiBaseUrl,
    tenantId,
    tenantCode,
    tenantEmail,
    companyName,
    supabaseHasUrl,
    supabaseHostLabel,
    gasWebAppUrl,
    gasOAuthClientId,
    gasBackendOwnerEmail,
    language,
    clientId
  };
}

function isCloudConfigReady(config, options = {}) {
  if (!config || typeof config !== 'object') return false;
  if (config.connectionMode === 'cloud_api') {
    return Boolean(
      config.apiBaseUrl &&
      /^[a-f0-9]{32}$/i.test(config.tenantId || '') &&
      EMAIL_PATTERN.test(config.tenantEmail || '')
    );
  }
  if (config.connectionMode === 'supabase_direct') {
    return Boolean(
      config.supabaseHasUrl &&
      options.hasSupabaseSecret !== false &&
      /^[a-f0-9]{32}$/i.test(config.tenantId || '') &&
      EMAIL_PATTERN.test(config.tenantEmail || '')
    );
  }
  if (config.connectionMode === 'google_sheets') {
    if (!config.gasWebAppUrl) return false;
    try {
      validateConfiguredAppUrl(config.gasWebAppUrl);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function readCloudConfigSync(configPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return normalizeCloudConfig(raw);
  } catch {
    return normalizeCloudConfig({});
  }
}

async function writeCloudConfigAtomically(configPath, config) {
  const dir = path.dirname(configPath);
  await fsp.mkdir(dir, { recursive: true });
  const normalized = normalizeCloudConfig(config);
  const temporary = `${configPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify(normalized, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  try {
    await fsp.rename(temporary, configPath);
  } catch (err) {
    await fsp.rm(temporary, { force: true });
    throw err;
  }
  return normalized;
}

module.exports = {
  CONNECTION_MODES,
  deriveSharedSupabaseMasterKey,
  generateClientId,
  isCloudConfigReady,
  normalizeCloudConfig,
  readCloudConfigSync,
  validateCloudApiUrl,
  validatePostgresUrl,
  writeCloudConfigAtomically
};
