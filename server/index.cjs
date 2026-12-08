const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { hashJoinSecret, verifyJoinSecret } = require('./runtime/crypto-utils.cjs');
const { GasHostPool } = require('./runtime/gas-host.cjs');
const { MemoryStorageDriver } = require('./storage/memory-driver.cjs');
const { PostgresStorageDriver } = require('./storage/postgres-driver.cjs');
const {
  auTaxRuleEngine,
  createCountryErpStore,
  getCountryFlowMetadata,
  listSupportedCountryFlows
} = require('./country-flows/index.cjs');

const TENANTS_HEADERS = [
  'TenantId', 'TenantEmail', 'GoogleSubject', 'SpreadsheetId',
  'State', 'SchemaVersion', 'CreatedAt', 'UpdatedAt', 'LastError'
];
const ACTIVATION_HEADERS = [
  'WebID', 'Username', 'License Key', 'Activated At', 'Expires At',
  'Last Validated At', 'Status', 'Validator Message', 'Cumulative Expires At', 'Granted Days', 'Store'
];
const PURCHASE_SESSION_CACHE_PREFIX = 'purchase_session_';
const MAX_JSON_BODY_BYTES = 15 * 1024 * 1024;
const MAX_BRAND_LOGO_DATA_URL_LENGTH = 350000;
const TENANT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const BUSINESS_INDUSTRY_CODES_SERVER = [
  'all_erp_dynamic',
  'retail_fmcg',
  'fnb_bakery',
  'apparel_fashion',
  'construction_materials',
  'manufacturing',
  'furniture_interior',
  'pharma_cosmetics'
];

const DEFAULT_PRICE_REGIONS_SERVER = [
  { code: 'ZONE_1', name: 'Vùng giá 1 (Zone 1)', description: 'Bảng giá khu vực 1 (nhiều kho dùng chung)' },
  { code: 'ZONE_2', name: 'Vùng giá 2 (Zone 2)', description: 'Bảng giá khu vực 2 (nhiều kho dùng chung)' }
];

function sanitizePriceRegionsServer(raw) {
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
    return DEFAULT_PRICE_REGIONS_SERVER.map(item => ({ ...item }));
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
  return out.length ? out : DEFAULT_PRICE_REGIONS_SERVER.map(item => ({ ...item }));
}

function sanitizeBusinessIndustryServer(raw) {
  const code = String(raw || '').trim().toLowerCase();
  return BUSINESS_INDUSTRY_CODES_SERVER.includes(code) ? code : 'all_erp_dynamic';
}

function sanitizeTimeZoneServer(raw) {
  const val = String(raw || '').trim();
  if (!val || val.toUpperCase() === 'AUTO') return 'AUTO';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: val }).format(new Date(0));
    return val.slice(0, 64);
  } catch {
    return 'AUTO';
  }
}

function sanitizeBrandShortNameServer(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 48);
}

function sanitizeCountryCodeServer(raw) {
  if (raw === undefined || raw === null) return 'VN';
  const trimmed = String(raw).trim().toUpperCase();
  if (!trimmed) return 'VN';
  if (trimmed === 'VIETNAM' || trimmed === 'VIỆT NAM' || trimmed === 'VN') return 'VN';
  return trimmed.replace(/[^A-Z0-9_-]+/g, '_').slice(0, 12) || 'OTHER';
}

function defaultFunctionalCurrencyServer(country) {
  const defaults = {
    VN: 'VND',
    AU: 'AUD',
    RU: 'RUB',
    GB: 'GBP',
    US: 'USD',
    SG: 'SGD',
    JP: 'JPY',
    FR: 'EUR',
    DE: 'EUR',
    CA: 'CAD'
  };
  return defaults[String(country || '').trim().toUpperCase()] || '';
}

const COMPANY_PROFILE_FIELD_LIMITS = {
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

function sanitizeCompanyProfileServer(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const profile = {};
  for (const [key, maxLen] of Object.entries(COMPANY_PROFILE_FIELD_LIMITS)) {
    const rawVal = src[key];
    if (rawVal !== undefined && rawVal !== null) {
      const cleaned = String(rawVal).replace(/\s+/g, ' ').trim().slice(0, maxLen);
      if (cleaned) profile[key] = cleaned;
    }
  }
  if (src.priceRegions !== undefined) {
    profile.priceRegions = sanitizePriceRegionsServer(src.priceRegions);
  }
  if (src.statutoryProfile && typeof src.statutoryProfile === 'object' && !Array.isArray(src.statutoryProfile)) {
    const cleanStatutory = {};
    for (const [k, v] of Object.entries(src.statutoryProfile)) {
      if (v !== undefined && v !== null && typeof v !== 'function' && typeof v !== 'object') {
        cleanStatutory[String(k).slice(0, 64)] = String(v).trim().slice(0, 200);
      }
    }
    if (Object.keys(cleanStatutory).length) profile.statutoryProfile = cleanStatutory;
  }
  return profile;
}

function normalizeOnboardingPayload(body = {}) {
  const rawCompany = body.company || {};
  const rawBranch = body.branch || {};
  const rawAdmin = body.admin || {};
  const rawIntegrations = body.integrations || {};

  const companyName = String(rawCompany.companyName || rawCompany.name || '').trim();
  const ownerEmail = String(rawCompany.email || '').trim().toLowerCase();
  const brandShortName = sanitizeBrandShortNameServer(rawCompany.brandShortName);
  const businessIndustry = sanitizeBusinessIndustryServer(rawCompany.businessIndustry || body.businessIndustry);
  const storeName = String(rawBranch.storeName || companyName || '').trim();
  const deptCode = String(rawBranch.deptCode || rawBranch.departmentCode || 'MAIN').trim().toUpperCase();
  const warehouseCode = String(rawBranch.warehouseCode || ('WH-' + deptCode)).trim().toUpperCase();
  const siteCode = String(rawBranch.siteCode || ('SITE-' + deptCode)).trim().toUpperCase();
  const rawPriceRegions = rawCompany.priceRegions !== undefined
    ? rawCompany.priceRegions
    : (body.priceRegions !== undefined ? body.priceRegions : rawBranch.priceRegions);
  const hasExplicitPriceRegions = rawPriceRegions !== undefined;
  const priceRegions = sanitizePriceRegionsServer(rawPriceRegions);
  const rawPriceRegion = String(rawBranch.priceRegion || '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').slice(0, 24);
  const priceRegion = /^[A-Z0-9_-]{1,24}$/.test(rawPriceRegion)
    ? rawPriceRegion
    : (hasExplicitPriceRegions ? priceRegions[0].code : 'HCM');

  const country = sanitizeCountryCodeServer(rawCompany.country !== undefined ? rawCompany.country : body.country);
  const isVietnam = country === 'VN';
  const isAustralia = country === 'AU';
  const defaultCurrency = defaultFunctionalCurrencyServer(country);
  const rawAccStandard = rawCompany.accStandard !== undefined ? rawCompany.accStandard : rawCompany.accountingStandard;
  const rawVatRate = rawCompany.vatRate !== undefined ? rawCompany.vatRate : rawCompany.defaultVatRate;
  const auGstRegistered = rawCompany.isGstRegistered !== undefined
    ? (rawCompany.isGstRegistered === true || String(rawCompany.isGstRegistered).toLowerCase() === 'true')
    : true;
  const cleanAuAbn = isAustralia ? auTaxRuleEngine.normalizeAustralianABN(rawCompany.taxCode || '') : '';
  const auAccountingBasis = String(rawCompany.accountingBasis || 'ACCRUAL').trim().toUpperCase() === 'CASH' ? 'CASH' : 'ACCRUAL';
  const auReportingFreq = ['MONTHLY', 'QUARTERLY', 'ANNUALLY'].includes(String(rawCompany.reportingFrequency || '').trim().toUpperCase())
    ? String(rawCompany.reportingFrequency).trim().toUpperCase()
    : 'QUARTERLY';
  const auBasMethod = String(rawCompany.basMethod || 'SIMPLER').trim().toUpperCase() === 'FULL' ? 'FULL' : 'SIMPLER';
  const auPeppolId = String(rawCompany.peppolParticipantId || (cleanAuAbn ? `0151:${cleanAuAbn}` : '')).trim();

  const company = {
    ...rawCompany,
    country,
    companyName,
    tradeName: String(rawCompany.tradeName || brandShortName || storeName || '').trim(),
    taxCode: isAustralia && cleanAuAbn ? cleanAuAbn : String(rawCompany.taxCode || '').trim(),
    acn: isAustralia ? String(rawCompany.acn || '').replace(/\D/g, '').slice(0, 9) : String(rawCompany.acn || '').trim(),
    address: String(rawCompany.address || '').trim(),
    phone: String(rawCompany.phone || '').trim(),
    email: ownerEmail,
    legalRep: String(rawCompany.legalRep || rawCompany.legalRepresentative || '').trim(),
    accStandard: rawAccStandard !== undefined && rawAccStandard !== null && String(rawAccStandard).trim() !== ''
      ? String(rawAccStandard).trim()
      : (isVietnam ? 'TT200' : (isAustralia ? 'AASB' : '')),
    vatRate: rawVatRate !== undefined && rawVatRate !== null && String(rawVatRate).trim() !== ''
      ? String(rawVatRate).trim()
      : (isVietnam ? '8' : (isAustralia ? (auGstRegistered ? '10' : '0') : '')),
    functionalCurrency: String(rawCompany.functionalCurrency || '').trim().toUpperCase() || defaultCurrency,
    reportingCurrency: rawCompany.reportingCurrency !== undefined && rawCompany.reportingCurrency !== null
      ? String(rawCompany.reportingCurrency).trim().toUpperCase()
      : (isVietnam ? 'USD' : defaultCurrency),
    fxSource: rawCompany.fxSource !== undefined && rawCompany.fxSource !== null
      ? (String(rawCompany.fxSource).trim() || (isVietnam ? 'VIETCOMBANK' : 'FRANKFURTER'))
      : (isVietnam ? 'VIETCOMBANK' : 'FRANKFURTER'),
    dateFormat: rawCompany.dateFormat !== undefined && rawCompany.dateFormat !== null
      ? String(rawCompany.dateFormat).trim()
      : (isVietnam ? 'DD/MM/YYYY' : 'YYYY-MM-DD'),
    fiscalYear: String(rawCompany.fiscalYear || rawCompany.fiscalYearStart || new Date().getFullYear()).trim(),
    fiscalYearStartMonth: isAustralia ? 7 : Number(rawCompany.fiscalYearStartMonth || 1),
    isGstRegistered: isAustralia ? auGstRegistered : rawCompany.isGstRegistered,
    accountingBasis: isAustralia ? auAccountingBasis : undefined,
    reportingFrequency: isAustralia ? auReportingFreq : undefined,
    basMethod: isAustralia ? auBasMethod : undefined,
    peppolParticipantId: isAustralia ? auPeppolId : undefined,
    peppolApProvider: isAustralia ? String(rawCompany.peppolApProvider || rawIntegrations.vatProvider || '').trim() : undefined,
    invMethod: String(rawCompany.invMethod || rawCompany.inventoryCostMethod || 'FIFO').trim(),
    brandShortName,
    businessIndustry,
    priceRegions,
    timezone: sanitizeTimeZoneServer(rawCompany.timezone || body.timezone || 'AUTO')
  };

  const branch = {
    ...rawBranch,
    storeName,
    deptCode,
    warehouseCode,
    siteCode,
    priceRegion
  };

  const admin = {
    ...rawAdmin,
    username: String(rawAdmin.username || '').trim(),
    password: String(rawAdmin.password || ''),
    fullName: String(rawAdmin.fullName || rawAdmin.username || '').trim()
  };

  const integrations = {
    ...rawIntegrations,
    vatProvider: String(rawIntegrations.vatProvider || rawIntegrations.einvoiceProvider || '').trim(),
    vatUsername: String(rawIntegrations.vatUsername || rawIntegrations.einvoiceUsername || '').trim(),
    vatPassword: String(rawIntegrations.vatPassword || rawIntegrations.einvoicePassword || '').trim(),
    posPin: String(rawIntegrations.posPin || rawIntegrations.posCashierPin || '').trim(),
    licenseKey: String(rawIntegrations.licenseKey || rawAdmin.licenseKey || '').trim()
  };

  const joinCode = String(body.joinCode || rawAdmin.joinCode || '').trim();
  const openingRaw = String(body.openingMode || rawAdmin.openingBalanceMode || 'zero').trim();
  const openingMode = openingRaw === 'later' ? 'later' : 'zero';
  const webId = String(body.webId || '').trim();

  const companyProfile = sanitizeCompanyProfileServer({
    ...company,
    storeName,
    deptCode,
    warehouseCode,
    siteCode,
    priceRegion
  });

  return {
    company,
    branch,
    admin,
    integrations,
    joinCode,
    openingMode,
    webId,
    companyProfile
  };
}

function validateBrandLogoDataUrlServer(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  if (input.length > MAX_BRAND_LOGO_DATA_URL_LENGTH) {
    const err = new Error('Dung lượng logo vượt quá giới hạn cho phép (tối đa ~250 KB sau khi nén).');
    err.statusCode = 400;
    err.code = 'BRAND_LOGO_TOO_LARGE';
    throw err;
  }
  const match = input.match(/^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    const err = new Error('Logo doanh nghiệp phải là tệp ảnh PNG, JPG, WebP hoặc SVG hợp lệ.');
    err.statusCode = 400;
    err.code = 'INVALID_BRAND_LOGO';
    throw err;
  }
  const subtype = match[1].toLowerCase();
  const payload = match[2];
  const decoded = Buffer.from(payload, 'base64');
  if (!decoded.length) {
    const err = new Error('Dữ liệu logo bị rỗng hoặc không hợp lệ.');
    err.statusCode = 400;
    err.code = 'INVALID_BRAND_LOGO';
    throw err;
  }
  if (subtype === 'svg+xml') {
    const svgText = decoded.toString('utf8');
    if (!/<svg[\s>]/i.test(svgText) ||
        /(?:<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|javascript\s*:|vbscript\s*:|\son[a-z]+\s*=)/i.test(svgText)) {
      const err = new Error('Tệp SVG không hợp lệ hoặc chứa nội dung không an toàn.');
      err.statusCode = 400;
      err.code = 'INVALID_BRAND_LOGO_SVG';
      throw err;
    }
  }
  return `data:image/${subtype};base64,${payload}`;
}

function purchaseHashServer(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('base64url');
}

function generateTenantCode() {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += TENANT_CODE_ALPHABET[bytes[i] % TENANT_CODE_ALPHABET.length];
  }
  return `XPM-${suffix}`;
}

function loadLocalEnvFile(rootDir) {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

async function ensureGlobalRegistryInitialized(storage) {
  const tenantsSheet = await storage.getSheet('__GLOBAL__', 'Tenants');
  const changes = [];
  if (!tenantsSheet) {
    changes.push({ op: 'upsert', sheetName: 'Tenants', order: 0, rows: [TENANTS_HEADERS] });
  }
  const activationsSheet = await storage.getSheet('__GLOBAL__', 'App_Activations');
  if (!activationsSheet) {
    changes.push({ op: 'upsert', sheetName: 'App_Activations', order: 1, rows: [ACTIVATION_HEADERS] });
  }
  if (changes.length) {
    await storage.saveSheetsBatch('__GLOBAL__', changes);
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req, limitBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > limitBytes) {
        const err = new Error('PAYLOAD_TOO_LARGE: Dữ liệu gửi lên vượt quá giới hạn cho phép.');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('INVALID_JSON: Dữ liệu JSON không hợp lệ.');
        err.statusCode = 400;
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function resolveAuthenticatedSession(storage, token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;
  const key = PURCHASE_SESSION_CACHE_PREFIX + purchaseHashServer(cleanToken);
  const raw = await storage.cacheGet(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && parsed.tenantId ? parsed : null;
  } catch {
    return null;
  }
}

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return String(req.headers['x-session-token'] || '').trim();
}

function createCloudServer({ storage, host, version = '1.0.0', localAuthToken = '' }) {
  const countryStore = createCountryErpStore(storage);
  let globalReadyPromise = null;
  const ensureReady = () => {
    if (!globalReadyPromise) {
      globalReadyPromise = ensureGlobalRegistryInitialized(storage).catch(err => {
        globalReadyPromise = null;
        throw err;
      });
    }
    return globalReadyPromise;
  };

  async function requireAuSession(req, res) {
    const token = extractBearerToken(req);
    const session = await resolveAuthenticatedSession(storage, token);
    if (!session || !session.tenantId) {
      sendJson(res, 401, { success: false, code: 'UNAUTHENTICATED', message: 'Cần đăng nhập hợp lệ để truy cập phân hệ Australia.' });
      return null;
    }
    return session;
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (localAuthToken) {
        const provided = String(req.headers['x-local-bridge-secret'] || '');
        const expectedBuf = Buffer.from(String(localAuthToken), 'utf8');
        const providedBuf = Buffer.from(provided, 'utf8');
        if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
          sendJson(res, 401, {
            ok: false,
            success: false,
            code: 'UNAUTHORIZED_LOCAL_BRIDGE',
            message: 'Missing or invalid local bridge secret.'
          });
          return;
        }
      }
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        await storage.ping();
        await host.start();
        await ensureReady();
        sendJson(res, 200, {
          ok: true,
          mode: 'cloud',
          version,
          dbConnected: true
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/onboarding/country-flows') {
        const countryParam = reqUrl.searchParams.get('country');
        if (countryParam) {
          const schema = await countryStore.getCountrySchema(countryParam);
          const flow = {
            ...getCountryFlowMetadata(countryParam),
            name: schema.name,
            status: schema.status,
            functionalCurrency: (schema.defaults && schema.defaults.functionalCurrency) || '',
            accountingStandard: (schema.defaults && schema.defaults.accountingStandard) || '',
            fiscalYearStartMonth: Number((schema.defaults && schema.defaults.fiscalYearStartMonth) || 1),
            taxEngine: schema.taxEngine,
            einvoiceStandard: schema.einvoiceStandard,
            schema
          };
          sendJson(res, 200, { success: true, flow, schema });
          return;
        }
        const schemas = await countryStore.listCountrySchemas();
        const flows = schemas.map(schema => ({
          countryCode: schema.countryCode,
          name: schema.name,
          status: schema.status,
          functionalCurrency: (schema.defaults && schema.defaults.functionalCurrency) || '',
          accountingStandard: (schema.defaults && schema.defaults.accountingStandard) || '',
          fiscalYearStartMonth: Number((schema.defaults && schema.defaults.fiscalYearStartMonth) || 1),
          taxEngine: schema.taxEngine,
          einvoiceStandard: schema.einvoiceStandard,
          schema
        }));
        sendJson(res, 200, { success: true, flows, schemas });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/onboarding/lookup-tax') {
        const body = await readJsonBody(req, 64 * 1024);
        const country = sanitizeCountryCodeServer(body.country || 'VN');
        const check = await countryStore.validateTaxId(country, body.taxCode || '');
        if (country === 'AU') {
          if (!check.valid) {
            sendJson(res, 400, {
              success: false,
              code: 'INVALID_ABN',
              message: 'Mã số ABN Úc không hợp lệ (phải gồm 11 chữ số vượt qua thuật toán checksum của ATO).'
            });
            return;
          }
          sendJson(res, 200, {
            success: true,
            result: {
              found: true,
              country: 'AU',
              taxCode: check.taxId,
              abnFormatted: check.formatted,
              peppolParticipantId: check.peppolParticipantId,
              einvoiceParticipantId: check.einvoiceParticipantId,
              source: check.validator
            },
            message: `ABN ${check.formatted} hợp lệ theo chuẩn ATO.`
          });
          return;
        }
        if (country === 'VN') {
          const taxCode = check.taxId;
          if (!check.valid) {
            sendJson(res, 400, { success: false, code: 'INVALID_TAX_CODE', message: 'Mã số thuế không hợp lệ (10 hoặc 13 chữ số).' });
            return;
          }
          const result = await host.lookupTax(taxCode);
          sendJson(res, 200, {
            success: Boolean(result && result.found),
            result: result || null,
            message: result && result.found ? 'Đã tìm thấy thông tin doanh nghiệp.' : 'Không tra cứu được MST từ cổng tự động.'
          });
          return;
        }
        if (!check.valid) {
          sendJson(res, 400, {
            success: false,
            code: 'INVALID_TAX_CODE',
            message: `Mã số thuế (${country}) không hợp lệ theo quy chuẩn đã cấu hình.`
          });
          return;
        }
        sendJson(res, 200, {
          success: true,
          result: {
            found: true,
            country,
            taxCode: check.taxId,
            formatted: check.formatted,
            source: check.validator
          },
          message: `Mã số thuế ${check.formatted} (${country}) hợp lệ theo schema hiện hành.`
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/onboarding/create-tenant') {
        await ensureReady();
        const body = await readJsonBody(req, 1024 * 1024);
        const normalized = normalizeOnboardingPayload(body);
        const { company, branch, admin, integrations, openingMode, webId, joinCode, companyProfile } = normalized;
        const activeCountrySchema = await countryStore.getCountrySchema(company.country);
        if (activeCountrySchema && activeCountrySchema.status === 'READY' && activeCountrySchema.defaults) {
          const d = activeCountrySchema.defaults;
          if (!company.functionalCurrency && d.functionalCurrency) company.functionalCurrency = d.functionalCurrency;
          if (!company.reportingCurrency && d.reportingCurrency) company.reportingCurrency = d.reportingCurrency;
          if (!company.fxSource && d.fxSource) company.fxSource = d.fxSource;
          if (!company.accStandard && d.accountingStandard) company.accStandard = d.accountingStandard;
          if (!company.vatRate && !activeCountrySchema.invoiceProfile && d.defaultTaxRate !== undefined && d.defaultTaxRate !== '') company.vatRate = String(d.defaultTaxRate);
          if ((!body.company || !body.company.fiscalYearStartMonth) && d.fiscalYearStartMonth) {
            company.fiscalYearStartMonth = Number(d.fiscalYearStartMonth);
          }
          if ((!body.company || !body.company.dateFormat) && d.dateFormat) {
            company.dateFormat = String(d.dateFormat);
          }
          Object.assign(companyProfile, sanitizeCompanyProfileServer(company));
        }

        const companyName = company.companyName;
        const ownerEmail = company.email;
        const adminUsername = admin.username;
        const adminPassword = admin.password;
        const brandShortName = company.brandShortName;
        let brandLogoDataUrl = '';
        try {
          brandLogoDataUrl = validateBrandLogoDataUrlServer(company.brandLogoDataUrl);
        } catch (logoError) {
          sendJson(res, logoError.statusCode || 400, {
            success: false,
            code: logoError.code || 'INVALID_BRAND_LOGO',
            message: logoError.message
          });
          return;
        }
        const enrichedCompany = {
          ...company,
          brandShortName,
          brandLogoDataUrl
        };

        if (!companyName) {
          sendJson(res, 400, { success: false, code: 'COMPANY_NAME_REQUIRED', message: 'Vui lòng nhập tên doanh nghiệp.' });
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
          sendJson(res, 400, { success: false, code: 'EMAIL_REQUIRED', message: 'Vui lòng nhập email doanh nghiệp hợp lệ.' });
          return;
        }
        if (adminUsername.length < 2 || adminUsername.length > 80) {
          sendJson(res, 400, { success: false, code: 'INVALID_ADMIN_USERNAME', message: 'Tên tài khoản quản trị phải từ 2 đến 80 ký tự.' });
          return;
        }
        if (adminPassword.length < 6 || /[+\-=/{}\[\]()]/.test(adminPassword)) {
          sendJson(res, 400, { success: false, code: 'INVALID_ADMIN_PASSWORD', message: 'Mật khẩu tối thiểu 6 ký tự và không chứa + - = / { } [ ] ( ).' });
          return;
        }

        if (company.country === 'AU' && company.taxCode && !auTaxRuleEngine.isValidAustralianABN(company.taxCode)) {
          sendJson(res, 400, { success: false, code: 'INVALID_ABN', message: 'Mã số ABN (11 chữ số) không hợp lệ theo chuẩn kiểm tra của ATO.' });
          return;
        }
        const invoiceProfile = activeCountrySchema.invoiceProfile;
        if (invoiceProfile?.pattern && invoiceProfile.standard === activeCountrySchema.einvoiceStandard) {
          const taxId = String(company.taxCode || company.taxId || '').trim().toUpperCase();
          const registered = String(company.isGstRegistered ?? company.statutoryProfile?.isTaxRegistered).toLowerCase() === 'true';
          if ((registered || taxId) && !new RegExp(invoiceProfile.pattern).test(taxId)) {
            sendJson(res, 400, { success: false, code: 'INVALID_TAX_ID', message: activeCountrySchema.onboardingSchema.taxIdField.errorMessage });
            return;
          }
        }

        const existingByEmail = await storage.findTenantByIdentifier(ownerEmail);
        if (existingByEmail) {
          sendJson(res, 409, {
            success: false,
            code: 'TENANT_EMAIL_EXISTS',
            message: 'Email doanh nghiệp này đã có CSDL trên Cloud. Nếu là máy trạm, hãy chọn "Tham gia doanh nghiệp đã có".'
          });
          return;
        }

        const tenantId = crypto.randomUUID().replace(/-/g, '');
        let tenantCode = generateTenantCode();
        while (await storage.findTenantByIdentifier(tenantCode)) {
          tenantCode = generateTenantCode();
        }

        await storage.createTenantRecord({
          tenantId,
          tenantCode,
          ownerEmail,
          companyName,
          brandShortName,
          brandLogoDataUrl,
          state: 'initializing',
          schemaVersion: '1',
          joinSecretHash: joinCode ? hashJoinSecret(joinCode) : '',
          onboardingCompleted: false
        });

        try {
          const bootstrapped = await host.bootstrapTenant({
            tenantId,
            ownerEmail,
            company: enrichedCompany,
            branch,
            admin,
            integrations,
            webId,
            openingMode
          }, {
            clientId: String(req.headers['x-client-id'] || 'onboarding'),
            tenantId,
            webId
          });

          await storage.updateTenantState(tenantId, {
            state: 'ready',
            companyName,
            brandShortName,
            brandLogoDataUrl,
            onboardingCompleted: true,
            lastError: ''
          });

          const countryFlow = await countryStore.provisionTenantCountryFlow({
            erpTenantId: tenantId,
            country: company.country,
            company: enrichedCompany
          });

          sendJson(res, 201, {
            success: true,
            tenantId,
            tenantCode,
            tenantEmail: ownerEmail,
            companyName,
            brandShortName,
            brandLogoDataUrl,
            businessIndustry: company.businessIndustry,
            priceRegions: company.priceRegions,
            companyProfile,
            countryFlow,
            adminUsername: bootstrapped.adminUsername,
            activation: bootstrapped.activation || null
          });
        } catch (bootstrapError) {
          await storage.updateTenantState(tenantId, {
            state: 'failed',
            lastError: String(bootstrapError && bootstrapError.message || bootstrapError)
          }).catch(() => {});
          sendJson(res, 400, {
            success: false,
            code: bootstrapError && bootstrapError.code ? bootstrapError.code : 'TENANT_INIT_FAILED',
            message: String(bootstrapError && bootstrapError.message || 'Không khởi tạo được CSDL doanh nghiệp.')
          });
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/api/onboarding/join-tenant') {
        await ensureReady();
        const body = await readJsonBody(req, 256 * 1024);
        const identifier = String(body.tenantIdentifier || '').trim();
        const joinCode = String(body.joinCode || '').trim();
        const webId = String(body.webId || '').trim();

        if (!identifier) {
          sendJson(res, 400, { success: false, code: 'TENANT_IDENTIFIER_REQUIRED', message: 'Nhập Mã doanh nghiệp hoặc Email doanh nghiệp.' });
          return;
        }
        const tenant = await storage.findTenantByIdentifier(identifier);
        if (!tenant || tenant.state !== 'ready') {
          sendJson(res, 404, { success: false, code: 'TENANT_NOT_FOUND', message: 'Không tìm thấy doanh nghiệp hoạt động với mã hoặc email này.' });
          return;
        }
        if (tenant.joinSecretHash && !verifyJoinSecret(joinCode, tenant.joinSecretHash)) {
          sendJson(res, 403, { success: false, code: 'INVALID_JOIN_CODE', message: 'Mã mời tham gia doanh nghiệp không đúng.' });
          return;
        }

        let activation = null;
        if (webId) {
          activation = await host.invoke('getQuickappActivationStatus', [webId], {
            clientId: String(req.headers['x-client-id'] || 'onboarding'),
            tenantId: tenant.tenantId,
            webId
          });
        }

        let systemCfg = {};
        try {
          systemCfg = await host.getTenantCompanyProfile(tenant.tenantId);
        } catch {
          systemCfg = {};
        }

        const companyProfile = sanitizeCompanyProfileServer({
          ...(systemCfg && typeof systemCfg === 'object' ? systemCfg : {}),
          companyName: (systemCfg && systemCfg.companyName) || tenant.companyName,
          brandShortName: tenant.brandShortName || (systemCfg && systemCfg.brandShortName) || '',
          businessIndustry: sanitizeBusinessIndustryServer(systemCfg && systemCfg.businessIndustry),
          priceRegions: systemCfg && systemCfg.priceRegions,
          email: (systemCfg && systemCfg.email) || tenant.ownerEmail
        });

        sendJson(res, 200, {
          success: true,
          tenantId: tenant.tenantId,
          tenantCode: tenant.tenantCode,
          tenantEmail: tenant.ownerEmail,
          companyName: tenant.companyName,
          brandShortName: tenant.brandShortName || '',
          brandLogoDataUrl: tenant.brandLogoDataUrl || '',
          businessIndustry: companyProfile.businessIndustry || 'all_erp_dynamic',
          priceRegions: companyProfile.priceRegions || sanitizePriceRegionsServer(),
          companyProfile,
          activation
        });
        return;
      }

      if (req.method === 'POST' && pathname.startsWith('/api/rpc/')) {
        await ensureReady();
        const method = decodeURIComponent(pathname.slice('/api/rpc/'.length)).trim();
        await host.start();
        if (!host.isPublicMethod(method)) {
          sendJson(res, 403, {
            ok: false,
            code: 'METHOD_NOT_ALLOWED',
            message: `Hàm ${method} không được phép gọi qua Cloud RPC.`
          });
          return;
        }

        const body = await readJsonBody(req);
        const args = Array.isArray(body.args) ? body.args : [];
        const clientId = String(req.headers['x-client-id'] || 'cloud-client').trim() || 'cloud-client';
        const sessionToken = String(req.headers['x-session-token'] || '').trim();
        const headerTenantId = String(req.headers['x-tenant-id'] || '').trim();
        const headerTenantEmail = String(req.headers['x-tenant-email'] || '').trim();
        const webId = String(req.headers['x-web-id'] || '').trim();
        const rawClientTz = String(req.headers['x-client-timezone'] || '').trim();
        const clientTimeZone = sanitizeTimeZoneServer(rawClientTz);

        const context = {
          clientId,
          sessionToken,
          tenantId: '',
          webId,
          timeZone: clientTimeZone === 'AUTO' ? '' : clientTimeZone
        };

        if (sessionToken) {
          const session = await resolveAuthenticatedSession(storage, sessionToken);
          if (session && session.tenantId) {
            if (headerTenantId && headerTenantId !== session.tenantId) {
              sendJson(res, 403, {
                ok: false,
                code: 'TENANT_SESSION_MISMATCH',
                message: 'Phiên đăng nhập không khớp với doanh nghiệp hiện tại.'
              });
              return;
            }
            context.tenantId = String(session.tenantId);
          }
        }

        if ((method === 'loginUser' || method === 'getLoginUserOptions') && !context.tenantId) {
          const argIdx = method === 'loginUser' ? 3 : 0;
          const lookupVal = String(args[argIdx] || headerTenantEmail || headerTenantId || '').trim();
          if (lookupVal) {
            const tenant = await storage.findTenantByIdentifier(lookupVal);
            if (tenant) {
              context.tenantId = tenant.tenantId;
              args[argIdx] = tenant.ownerEmail;
            }
          }
        } else if (!context.tenantId && (headerTenantId || headerTenantEmail)) {
          const tenant = await storage.findTenantByIdentifier(headerTenantId || headerTenantEmail);
          if (tenant) {
            context.tenantId = tenant.tenantId;
          }
        }

        const result = await host.invoke(method, args, context);
        sendJson(res, 200, { ok: true, data: result });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/files/')) {
        const fileId = decodeURIComponent(pathname.slice('/api/files/'.length)).trim();
        const token = extractBearerToken(req);
        const session = await resolveAuthenticatedSession(storage, token);
        if (!session) {
          sendJson(res, 401, { success: false, code: 'UNAUTHENTICATED', message: 'Cần đăng nhập hợp lệ để tải tệp.' });
          return;
        }
        const file = await storage.getFile(fileId);
        if (!file || file.trashed) {
          sendJson(res, 404, { success: false, code: 'FILE_NOT_FOUND', message: 'Không tìm thấy tệp hoặc tệp đã bị xóa.' });
          return;
        }
        if (file.tenantId !== session.tenantId) {
          sendJson(res, 403, { success: false, code: 'FORBIDDEN', message: 'Bạn không có quyền tải tệp của doanh nghiệp khác.' });
          return;
        }
        const isHtmlForPdf = file.mimeType.startsWith('text/html') && /\.pdf$/i.test(file.fileName);
        const downloadName = isHtmlForPdf ? file.fileName.replace(/\.pdf$/i, '.html') : file.fileName;
        res.writeHead(200, {
          'Content-Type': file.mimeType,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
          'X-Original-File-Name': encodeURIComponent(file.fileName),
          'X-Render-Pdf-From-Html': isHtmlForPdf ? '1' : '0',
          'Cache-Control': 'no-store'
        });
        res.end(file.content);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/backups/')) {
        const backupId = decodeURIComponent(pathname.slice('/api/backups/'.length)).trim();
        const token = extractBearerToken(req);
        const session = await resolveAuthenticatedSession(storage, token);
        if (!session) {
          sendJson(res, 401, { success: false, code: 'UNAUTHENTICATED', message: 'Cần đăng nhập hợp lệ để tải bản sao lưu.' });
          return;
        }
        const backup = await storage.getBackup(backupId);
        if (!backup) {
          sendJson(res, 404, { success: false, code: 'BACKUP_NOT_FOUND', message: 'Không tìm thấy bản sao lưu.' });
          return;
        }
        if (backup.tenantId !== session.tenantId) {
          sendJson(res, 403, { success: false, code: 'FORBIDDEN', message: 'Bạn không có quyền tải bản sao lưu của doanh nghiệp khác.' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/gzip',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(backup.backupName + '.json.gz')}`,
          'Cache-Control': 'no-store'
        });
        res.end(backup.snapshotGz);
        return;
      }

      // =====================================================================
      // Australia (AU) Country-Isolated ERP Endpoints
      // =====================================================================
      if (req.method === 'POST' && pathname === '/api/au/validate-abn') {
        const body = await readJsonBody(req, 32 * 1024);
        const digits = auTaxRuleEngine.normalizeAustralianABN(body.abn || body.taxCode || '');
        const valid = auTaxRuleEngine.isValidAustralianABN(digits);
        sendJson(res, 200, {
          success: true,
          valid,
          abn: digits,
          abnFormatted: auTaxRuleEngine.formatAustralianABN(digits),
          peppolParticipantId: valid ? `0151:${digits}` : ''
        });
        return;
      }

      if (pathname === '/api/au/entity-profile') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const bundle = await countryStore.getAuEntityBundle(session.tenantId);
          if (!bundle) {
            sendJson(res, 404, { success: false, code: 'AU_ENTITY_NOT_FOUND', message: 'Doanh nghiệp chưa cấu hình pháp nhân Úc (AU).' });
            return;
          }
          sendJson(res, 200, { success: true, ...bundle });
          return;
        }
        if (req.method === 'PUT' || req.method === 'PATCH') {
          const body = await readJsonBody(req, 128 * 1024);
          const bundle = await countryStore.updateAuEntityProfile(session.tenantId, body);
          sendJson(res, 200, { success: true, ...bundle });
          return;
        }
      }

      if (pathname === '/api/au/contacts') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const contacts = await countryStore.listAuContacts(session.tenantId);
          sendJson(res, 200, { success: true, data: contacts });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 256 * 1024);
          const contact = await countryStore.createAuContact(session.tenantId, body);
          sendJson(res, 201, { success: true, data: contact });
          return;
        }
      }

      if (req.method === 'POST' && pathname === '/api/au/invoices/evaluate') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 512 * 1024);
        const evaluated = await countryStore.evaluateAuInvoice(session.tenantId, body);
        sendJson(res, 200, { success: true, ...evaluated });
        return;
      }

      if (pathname === '/api/au/invoices') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const invoices = await countryStore.listAuInvoices(session.tenantId);
          sendJson(res, 200, { success: true, data: invoices });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 1024 * 1024);
          const invoice = await countryStore.createAuInvoice(session.tenantId, body);
          sendJson(res, 201, { success: true, data: invoice });
          return;
        }
      }

      if (pathname.startsWith('/api/au/invoices/')) {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const rest = pathname.slice('/api/au/invoices/'.length);
        const peppolMatch = rest.match(/^([^/]+)\/peppol-xml$/);
        if (peppolMatch && req.method === 'POST') {
          const invoiceId = decodeURIComponent(peppolMatch[1]);
          const body = await readJsonBody(req, 256 * 1024);
          const result = await countryStore.generateAndStorePeppolXml(session.tenantId, invoiceId, body);
          sendJson(res, 200, { success: true, ...result });
          return;
        }
        const invoiceId = decodeURIComponent(rest);
        if (invoiceId && !invoiceId.includes('/')) {
          if (req.method === 'GET') {
            const invoice = await countryStore.getAuInvoiceById(session.tenantId, invoiceId);
            if (!invoice) {
              sendJson(res, 404, { success: false, code: 'INVOICE_NOT_FOUND', message: 'Không tìm thấy hóa đơn.' });
              return;
            }
            sendJson(res, 200, { success: true, data: invoice });
            return;
          }
          if (req.method === 'PATCH') {
            const body = await readJsonBody(req, 256 * 1024);
            const updated = await countryStore.updateAuInvoice(session.tenantId, invoiceId, body);
            sendJson(res, 200, { success: true, data: updated });
            return;
          }
          if (req.method === 'DELETE') {
            const deleted = await countryStore.deleteAuInvoice(session.tenantId, invoiceId);
            sendJson(res, 200, { success: true, ...deleted });
            return;
          }
        }
      }

      if (req.method === 'POST' && pathname === '/api/au/bas/preview') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 128 * 1024);
        const summary = await countryStore.previewAuBas(session.tenantId, body);
        sendJson(res, 200, { success: true, data: summary });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/au/bas/lodge') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 128 * 1024);
        const lodgment = await countryStore.lodgeAuBas(session.tenantId, body);
        sendJson(res, 201, { success: true, data: lodgment });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/au/bas') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const list = await countryStore.listAuBasLodgments(session.tenantId);
        sendJson(res, 200, { success: true, data: list });
        return;
      }

      if (pathname === '/api/au/pay-runs') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const runs = await countryStore.listAuPayRuns(session.tenantId);
          sendJson(res, 200, { success: true, data: runs });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 512 * 1024);
          const run = await countryStore.createAuPayRun(session.tenantId, body);
          sendJson(res, 201, { success: true, data: run });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/au/audit-logs') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const audit = await countryStore.listAuAuditLogs(session.tenantId);
        sendJson(res, 200, { success: true, ...audit });
        return;
      }

      // =====================================================================
      // Dynamic Multi-Country Metadata & ERP Flow Endpoints (/api/country-erp/*)
      // =====================================================================
      if (req.method === 'GET' && pathname === '/api/country-erp/schemas') {
        const schemas = await countryStore.listCountrySchemas();
        sendJson(res, 200, { success: true, schemas });
        return;
      }

      if (pathname.startsWith('/api/country-erp/schemas/')) {
        const code = decodeURIComponent(pathname.slice('/api/country-erp/schemas/'.length)).trim();
        if (code && !code.includes('/')) {
          if (req.method === 'GET') {
            const schema = await countryStore.getCountrySchema(code);
            sendJson(res, 200, { success: true, schema });
            return;
          }
          if (req.method === 'PUT' || req.method === 'POST' || req.method === 'PATCH') {
            const body = await readJsonBody(req, 512 * 1024);
            const schema = await countryStore.upsertCountrySchema(code, body);
            sendJson(res, 200, { success: true, schema });
            return;
          }
        }
      }

      if (req.method === 'POST' && pathname === '/api/country-erp/validate-tax-id') {
        const body = await readJsonBody(req, 32 * 1024);
        const result = await countryStore.validateTaxId(body.country || body.countryCode || 'VN', body.taxId || body.taxCode || '');
        sendJson(res, 200, { success: true, ...result });
        return;
      }

      if (pathname === '/api/country-erp/entity-profile') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const bundle = await countryStore.getEntityBundle(session.tenantId);
          if (!bundle) {
            sendJson(res, 404, { success: false, code: 'ENTITY_NOT_FOUND', message: 'Doanh nghiệp chưa được khởi tạo hồ sơ pháp nhân quốc gia.' });
            return;
          }
          sendJson(res, 200, { success: true, ...bundle });
          return;
        }
        if (req.method === 'PUT' || req.method === 'PATCH') {
          const body = await readJsonBody(req, 256 * 1024);
          const bundle = await countryStore.updateEntityProfile(session.tenantId, body);
          sendJson(res, 200, { success: true, ...bundle });
          return;
        }
      }

      if (pathname === '/api/country-erp/tax-codes') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listTaxCodes(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST' || req.method === 'PUT') {
          const body = await readJsonBody(req, 128 * 1024);
          const item = await countryStore.upsertTaxCode(session.tenantId, body);
          sendJson(res, 201, { success: true, data: item });
          return;
        }
      }

      if (pathname === '/api/country-erp/contacts') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listContacts(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 256 * 1024);
          const contact = await countryStore.createContact(session.tenantId, body);
          sendJson(res, 201, { success: true, data: contact });
          return;
        }
      }

      if (req.method === 'POST' && pathname === '/api/country-erp/invoices/evaluate') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 512 * 1024);
        const evaluated = await countryStore.evaluateInvoice(session.tenantId, body);
        sendJson(res, 200, { success: true, ...evaluated });
        return;
      }

      if (pathname === '/api/country-erp/invoices') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listInvoices(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 1024 * 1024);
          const invoice = await countryStore.createInvoice(session.tenantId, body);
          sendJson(res, 201, { success: true, data: invoice });
          return;
        }
      }

      if (pathname.startsWith('/api/country-erp/invoices/')) {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const rest = pathname.slice('/api/country-erp/invoices/'.length);
        const einvMatch = rest.match(/^([^/]+)\/einvoice$/);
        if (einvMatch && req.method === 'POST') {
          const invoiceId = decodeURIComponent(einvMatch[1]);
          const body = await readJsonBody(req, 256 * 1024);
          const result = await countryStore.generateEInvoicePayload(session.tenantId, invoiceId, body);
          sendJson(res, 200, { success: true, ...result });
          return;
        }
        const invoiceId = decodeURIComponent(rest);
        if (invoiceId && !invoiceId.includes('/')) {
          if (req.method === 'GET') {
            const invoice = await countryStore.getInvoiceById(session.tenantId, invoiceId);
            if (!invoice) {
              sendJson(res, 404, { success: false, code: 'INVOICE_NOT_FOUND', message: 'Không tìm thấy hóa đơn.' });
              return;
            }
            sendJson(res, 200, { success: true, data: invoice });
            return;
          }
          if (req.method === 'PATCH') {
            const body = await readJsonBody(req, 256 * 1024);
            const updated = await countryStore.updateInvoice(session.tenantId, invoiceId, body);
            sendJson(res, 200, { success: true, data: updated });
            return;
          }
          if (req.method === 'DELETE') {
            const deleted = await countryStore.deleteInvoice(session.tenantId, invoiceId);
            sendJson(res, 200, { success: true, ...deleted });
            return;
          }
        }
      }

      if (req.method === 'POST' && pathname === '/api/country-erp/tax-returns/preview') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 128 * 1024);
        const summary = await countryStore.previewTaxReturn(session.tenantId, body);
        sendJson(res, 200, { success: true, data: summary });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/country-erp/tax-returns/lodge') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 128 * 1024);
        const lodgment = await countryStore.lodgeTaxReturn(session.tenantId, body);
        sendJson(res, 201, { success: true, data: lodgment });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/country-erp/tax-returns') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const data = await countryStore.listTaxReturns(session.tenantId);
        sendJson(res, 200, { success: true, data });
        return;
      }

      if (pathname === '/api/country-erp/pay-runs') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listPayRuns(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 512 * 1024);
          const run = await countryStore.createPayRun(session.tenantId, body);
          sendJson(res, 201, { success: true, data: run });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/country-erp/audit-logs') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const audit = await countryStore.listAuditLogs(session.tenantId);
        sendJson(res, 200, { success: true, ...audit });
        return;
      }

      if (pathname === '/api/country-erp/nexus-registrations') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listNexusRegistrations(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 128 * 1024);
          const item = await countryStore.upsertNexusRegistration(session.tenantId, body);
          sendJson(res, 201, { success: true, data: item });
          return;
        }
      }

      if (pathname === '/api/country-erp/exemption-certificates') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listExemptionCertificates(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 128 * 1024);
          const cert = await countryStore.createExemptionCertificate(session.tenantId, body);
          sendJson(res, 201, { success: true, data: cert });
          return;
        }
      }

      if (req.method === 'POST' && pathname === '/api/country-erp/pos/fiscalize-receipt') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const body = await readJsonBody(req, 256 * 1024);
        const receipt = await countryStore.fiscalizePosReceipt(session.tenantId, body);
        sendJson(res, 201, { success: true, data: receipt });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/country-erp/pos/receipts') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        const data = await countryStore.listPosFiscalReceipts(session.tenantId);
        sendJson(res, 200, { success: true, data });
        return;
      }

      if (pathname === '/api/country-erp/saas/schedules') {
        const session = await requireAuSession(req, res);
        if (!session) return;
        if (req.method === 'GET') {
          const data = await countryStore.listSaaSRevenueSchedules(session.tenantId);
          sendJson(res, 200, { success: true, data });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 128 * 1024);
          const sched = await countryStore.createSaaSRevenueSchedule(session.tenantId, body);
          sendJson(res, 201, { success: true, data: sched });
          return;
        }
      }

      sendJson(res, 404, { success: false, code: 'NOT_FOUND', message: 'Endpoint không tồn tại.' });
    } catch (error) {
      const statusCode = error && Number(error.statusCode) >= 400 ? Number(error.statusCode) : 500;
      const errPayload = {
        ok: false,
        success: false,
        code: error && error.code ? String(error.code) : 'INTERNAL_ERROR',
        message: String(error && error.message ? error.message : error)
      };
      if (error && error.details !== undefined) errPayload.details = error.details;
      sendJson(res, statusCode, errPayload);
    }
  });

  return server;
}

async function startCloudServer(options = {}) {
  const rootDir = options.rootDir || path.resolve(__dirname, '..');
  loadLocalEnvFile(rootDir);

  const storage = options.storage || (process.env.DATABASE_URL
    ? new PostgresStorageDriver({ connectionString: process.env.DATABASE_URL })
    : new MemoryStorageDriver());

  await storage.init();
  await ensureGlobalRegistryInitialized(storage);

  const extraHosts = String(process.env.ALLOWED_EXTERNAL_HOSTS || '')
    .split(',')
    .map(h => h.trim())
    .filter(Boolean);

  const host = options.host || new GasHostPool({
    storage,
    rootDir,
    extraAllowedHosts: extraHosts,
    poolSize: options.poolSize
  });
  await host.start();

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const server = createCloudServer({
    storage,
    host,
    version: pkg.version || '1.0.0',
    localAuthToken: options.localAuthToken || ''
  });
  const port = options.port !== undefined ? Number(options.port) : Number(process.env.PORT || 8080);
  const listenHost = options.listenHost || process.env.HOST || '0.0.0.0';

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, listenHost, resolve);
  });

  const addr = server.address();
  return {
    server,
    storage,
    host,
    port: addr && typeof addr === 'object' ? addr.port : port,
    url: `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : port}`,
    async stop() {
      await new Promise(resolve => server.close(resolve));
      await host.shutdown();
      await storage.close();
    }
  };
}

if (require.main === module) {
  startCloudServer().then(started => {
    const mode = process.env.DATABASE_URL ? 'PostgreSQL/Supabase' : 'Memory (DEV ONLY - set DATABASE_URL for Supabase)';
    console.log(`[xPods-miniERP Cloud API] Listening on ${started.url} (Storage: ${mode})`);
    const shutdown = () => {
      started.stop().then(() => process.exit(0)).catch(() => process.exit(1));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }).catch(err => {
    console.error('[xPods-miniERP Cloud API] Failed to start:', err);
    process.exit(1);
  });
}

module.exports = {
  createCloudServer,
  ensureGlobalRegistryInitialized,
  startCloudServer
};
