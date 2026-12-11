const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { validateConfiguredAppUrl } = require('./navigation.cjs');

const CONNECTION_MODES = ['supabase_direct', 'google_sheets', 'cloud_api'];
const DEFAULT_BRAND_SHORT_NAME = 'Annam Gourmet Distribution System';
const MAX_BRAND_LOGO_DATA_URL_LENGTH = 350000;
const BUSINESS_INDUSTRY_CODES = [
  'all_erp_dynamic',
  'retail_fmcg',
  'fnb_bakery',
  'apparel_fashion',
  'construction_materials',
  'manufacturing',
  'furniture_interior',
  'pharma_cosmetics'
];
const DEFAULT_BUSINESS_INDUSTRY = 'all_erp_dynamic';
const DEFAULT_PRICE_REGIONS = [
  { code: 'ZONE_1', name: 'Vùng giá 1 (Zone 1)', description: 'Bảng giá khu vực 1 (nhiều kho dùng chung)' },
  { code: 'ZONE_2', name: 'Vùng giá 2 (Zone 2)', description: 'Bảng giá khu vực 2 (nhiều kho dùng chung)' }
];
const GOOGLE_DESKTOP_CLIENT_ID_PATTERN = /^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizePriceRegions(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        list = JSON.parse(trimmed);
      } catch {
        list = null;
      }
    } else {
      list = null;
    }
  }
  if (!Array.isArray(list) || !list.length) {
    return DEFAULT_PRICE_REGIONS.map(item => ({ ...item }));
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < list.length && out.length < 12; i++) {
    const entry = list[i] && typeof list[i] === 'object' ? list[i] : {};
    const idx = out.length + 1;
    let code = String(entry.code || entry.id || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
    if (!code) code = `ZONE_${idx}`;
    if (seen.has(code)) {
      let suffix = 2;
      while (seen.has(`${code.slice(0, 20)}_${suffix}`)) suffix++;
      code = `${code.slice(0, 20)}_${suffix}`;
    }
    seen.add(code);
    const name = String(entry.name || entry.label || `Vùng giá ${idx}`)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64) || `Vùng giá ${idx}`;
    const description = String(entry.description || entry.desc || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    out.push({ code, name, description });
  }
  return out.length ? out : DEFAULT_PRICE_REGIONS.map(item => ({ ...item }));
}

function sanitizeBusinessIndustry(raw) {
  const code = String(raw || '').trim().toLowerCase();
  return BUSINESS_INDUSTRY_CODES.includes(code) ? code : DEFAULT_BUSINESS_INDUSTRY;
}

function sanitizeBrandShortName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 48);
}

const COMPANY_PROFILE_FIELDS = {
  companyName: 240,
  tradeName: 120,
  brandShortName: 48,
  businessIndustry: 48,
  country: 16,
  functionalCurrency: 16,
  reportingCurrency: 16,
  taxCode: 32,
  acn: 16,
  isGstRegistered: 8,
  accountingBasis: 16,
  reportingFrequency: 16,
  basMethod: 16,
  fiscalYearStartMonth: 4,
  peppolParticipantId: 64,
  peppolApProvider: 50,
  address: 320,
  phone: 48,
  email: 160,
  legalRep: 120,
  accStandard: 32,
  vatRate: 16,
  fiscalYear: 16,
  invMethod: 32,
  storeName: 160,
  deptCode: 48,
  warehouseCode: 48,
  siteCode: 48,
  priceRegion: 24,
  timezone: 64
};

function sanitizeCompanyProfile(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [key, maxLen] of Object.entries(COMPANY_PROFILE_FIELDS)) {
    const val = src[key];
    if (val !== undefined && val !== null) {
      const text = String(val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
      if (text) out[key] = text;
    }
  }
  if (src.priceRegions !== undefined) {
    out.priceRegions = sanitizePriceRegions(src.priceRegions);
  }
  if (src.statutoryProfile && typeof src.statutoryProfile === 'object' && !Array.isArray(src.statutoryProfile)) {
    const cleanStatutory = {};
    for (const [k, v] of Object.entries(src.statutoryProfile)) {
      if (v !== undefined && v !== null && typeof v !== 'function' && typeof v !== 'object') {
        cleanStatutory[String(k).slice(0, 64)] = String(v).trim().slice(0, 200);
      }
    }
    if (Object.keys(cleanStatutory).length) out.statutoryProfile = cleanStatutory;
  }
  return out;
}

function validateBrandLogoDataUrl(raw, options = {}) {
  const strict = Boolean(options && options.strict);
  const input = String(raw || '').trim();
  if (!input) return '';
  if (input.length > MAX_BRAND_LOGO_DATA_URL_LENGTH) {
    if (strict) {
      throw new Error('Dung lượng logo vượt quá giới hạn cho phép (tối đa ~250 KB sau khi nén).');
    }
    return '';
  }
  const match = input.match(/^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    if (strict) {
      throw new Error('Logo doanh nghiệp phải là tệp ảnh PNG, JPG, WebP hoặc SVG hợp lệ.');
    }
    return '';
  }
  const subtype = match[1].toLowerCase();
  const payload = match[2];
  const decoded = Buffer.from(payload, 'base64');
  if (!decoded.length) {
    if (strict) {
      throw new Error('Dữ liệu logo bị rỗng hoặc không hợp lệ.');
    }
    return '';
  }
  if (subtype === 'svg+xml') {
    const svgText = decoded.toString('utf8');
    if (!/<svg[\s>]/i.test(svgText) ||
        /(?:<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|javascript\s*:|vbscript\s*:|\son[a-z]+\s*=)/i.test(svgText)) {
      if (strict) {
        throw new Error('Tệp SVG không hợp lệ hoặc chứa nội dung không an toàn.');
      }
      return '';
    }
  }
  return `data:image/${subtype};base64,${payload}`;
}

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
  const brandShortName = sanitizeBrandShortName(obj.brandShortName);
  const brandLogoDataUrl = validateBrandLogoDataUrl(obj.brandLogoDataUrl);
  const businessIndustry = sanitizeBusinessIndustry(
    obj.businessIndustry || (obj.companyProfile && obj.companyProfile.businessIndustry)
  );
  const priceRegions = sanitizePriceRegions(
    obj.priceRegions !== undefined
      ? obj.priceRegions
      : (obj.companyProfile && obj.companyProfile.priceRegions)
  );
  const companyProfile = sanitizeCompanyProfile({
    ...(obj.companyProfile && typeof obj.companyProfile === 'object' ? obj.companyProfile : {}),
    companyName: (obj.companyProfile && obj.companyProfile.companyName) || companyName,
    brandShortName: (obj.companyProfile && obj.companyProfile.brandShortName) || brandShortName,
    businessIndustry,
    priceRegions,
    email: (obj.companyProfile && obj.companyProfile.email) || tenantEmail
  });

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
    brandShortName,
    brandLogoDataUrl,
    businessIndustry,
    priceRegions,
    companyProfile,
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
  BUSINESS_INDUSTRY_CODES,
  CONNECTION_MODES,
  DEFAULT_BRAND_SHORT_NAME,
  DEFAULT_BUSINESS_INDUSTRY,
  DEFAULT_PRICE_REGIONS,
  MAX_BRAND_LOGO_DATA_URL_LENGTH,
  deriveSharedSupabaseMasterKey,
  generateClientId,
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
};
