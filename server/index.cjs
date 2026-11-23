const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { hashJoinSecret, verifyJoinSecret } = require('./runtime/crypto-utils.cjs');
const { GasHostPool } = require('./runtime/gas-host.cjs');
const { MemoryStorageDriver } = require('./storage/memory-driver.cjs');
const { PostgresStorageDriver } = require('./storage/postgres-driver.cjs');

const TENANTS_HEADERS = [
  'TenantId', 'TenantEmail', 'GoogleSubject', 'SpreadsheetId',
  'State', 'SchemaVersion', 'CreatedAt', 'UpdatedAt', 'LastError'
];
const ACTIVATION_HEADERS = [
  'WebID', 'Username', 'License Key', 'Activated At', 'Expires At',
  'Last Validated At', 'Status', 'Validator Message', 'Cumulative Expires At', 'Granted Days'
];
const PURCHASE_SESSION_CACHE_PREFIX = 'purchase_session_';
const MAX_JSON_BODY_BYTES = 15 * 1024 * 1024;
const MAX_BRAND_LOGO_DATA_URL_LENGTH = 350000;
const TENANT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function sanitizeBrandShortNameServer(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 48);
}

const COMPANY_PROFILE_FIELD_LIMITS = {
  companyName: 240,
  tradeName: 120,
  brandShortName: 48,
  taxCode: 32,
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
  priceRegion: 16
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
  const storeName = String(rawBranch.storeName || companyName || '').trim();
  const deptCode = String(rawBranch.deptCode || rawBranch.departmentCode || 'MAIN').trim().toUpperCase();
  const warehouseCode = String(rawBranch.warehouseCode || ('WH-' + deptCode)).trim().toUpperCase();
  const siteCode = String(rawBranch.siteCode || ('SITE-' + deptCode)).trim().toUpperCase();
  const priceRegion = String(rawBranch.priceRegion || 'HCM').trim().toUpperCase() === 'HN' ? 'HN' : 'HCM';

  const company = {
    ...rawCompany,
    companyName,
    tradeName: String(rawCompany.tradeName || brandShortName || storeName || '').trim(),
    taxCode: String(rawCompany.taxCode || '').trim(),
    address: String(rawCompany.address || '').trim(),
    phone: String(rawCompany.phone || '').trim(),
    email: ownerEmail,
    legalRep: String(rawCompany.legalRep || rawCompany.legalRepresentative || '').trim(),
    accStandard: String(rawCompany.accStandard || rawCompany.accountingStandard || 'TT200').trim(),
    vatRate: String(rawCompany.vatRate !== undefined ? rawCompany.vatRate : (rawCompany.defaultVatRate !== undefined ? rawCompany.defaultVatRate : '8')).trim(),
    fiscalYear: String(rawCompany.fiscalYear || rawCompany.fiscalYearStart || new Date().getFullYear()).trim(),
    invMethod: String(rawCompany.invMethod || rawCompany.inventoryCostMethod || 'FIFO').trim(),
    brandShortName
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

      if (req.method === 'POST' && pathname === '/api/onboarding/lookup-tax') {
        const body = await readJsonBody(req, 64 * 1024);
        const taxCode = String(body.taxCode || '').replace(/[^0-9-]/g, '').trim();
        if (!/^\d{10}(-\d{3})?$/.test(taxCode)) {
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

      if (req.method === 'POST' && pathname === '/api/onboarding/create-tenant') {
        await ensureReady();
        const body = await readJsonBody(req, 1024 * 1024);
        const normalized = normalizeOnboardingPayload(body);
        const { company, branch, admin, integrations, openingMode, webId, joinCode, companyProfile } = normalized;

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

          sendJson(res, 201, {
            success: true,
            tenantId,
            tenantCode,
            tenantEmail: ownerEmail,
            companyName,
            brandShortName,
            brandLogoDataUrl,
            companyProfile,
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

        const context = {
          clientId,
          sessionToken,
          tenantId: '',
          webId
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

      sendJson(res, 404, { success: false, code: 'NOT_FOUND', message: 'Endpoint không tồn tại.' });
    } catch (error) {
      const statusCode = error && Number(error.statusCode) >= 400 ? Number(error.statusCode) : 500;
      sendJson(res, statusCode, {
        ok: false,
        success: false,
        code: error && error.code ? String(error.code) : 'INTERNAL_ERROR',
        message: String(error && error.message ? error.message : error)
      });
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
