const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  BUSINESS_INDUSTRY_CODES,
  DEFAULT_BRAND_SHORT_NAME,
  DEFAULT_BUSINESS_INDUSTRY,
  DEFAULT_PRICE_REGIONS,
  deriveSharedSupabaseMasterKey,
  isCloudConfigReady,
  normalizeCloudConfig,
  readCloudConfigSync,
  sanitizeBrandShortName,
  sanitizeBusinessIndustry,
  sanitizePriceRegions,
  validateBrandLogoDataUrl,
  validateCloudApiUrl,
  validatePostgresUrl,
  writeCloudConfigAtomically
} = require('./cloud-config.cjs');
const { createSupabaseDirectManager } = require('./supabase-direct.cjs');
const { createRunProxy } = require('./cloud-bridge.js');
const { buildDesktop, LAZY_PARTIAL_FILES } = require('../scripts/build_desktop.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');

test('cloud-config validates all 3 modes (supabase_direct, google_sheets, cloud_api) and Postgres URLs', async () => {
  assert.equal(validateCloudApiUrl('https://erp.example.com/'), 'https://erp.example.com');
  assert.equal(validateCloudApiUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.throws(() => validateCloudApiUrl('ftp://erp.example.com'), /https:\/\/ hoặc http:\/\//);

  const sessionPooler = validatePostgresUrl('postgresql://postgres.abc:pass123@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres');
  assert.equal(sessionPooler.port, '5432');
  assert.equal(sessionPooler.isSupabaseTransactionPooler, false);
  assert.equal(sessionPooler.isSupabaseDirectIpv6, false);

  const txPooler = validatePostgresUrl('postgresql://postgres.abc:pass123@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres');
  assert.equal(txPooler.isSupabaseTransactionPooler, true);

  const directIpv6 = validatePostgresUrl('postgresql://postgres:pass123@db.abcdef.supabase.co:5432/postgres');
  assert.equal(directIpv6.isSupabaseDirectIpv6, true);

  assert.throws(() => validatePostgresUrl('https://not-postgres.example.com'), /postgresql:\/\/ hoặc postgres:\/\//);

  // Key derivation is deterministic across machines for the same DB
  const k1 = deriveSharedSupabaseMasterKey('postgresql://postgres.abc:passA@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres');
  const k2 = deriveSharedSupabaseMasterKey('postgresql://postgres.abc:passB@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres');
  assert.equal(k1, k2);

  // Check readiness for all 3 modes
  assert.equal(isCloudConfigReady(normalizeCloudConfig({
    connectionMode: 'supabase_direct',
    supabaseHasUrl: true,
    tenantId: '0123456789abcdef0123456789abcdef',
    tenantEmail: 'boss@example.com'
  }), { hasSupabaseSecret: true }), true);
  assert.equal(isCloudConfigReady(normalizeCloudConfig({
    connectionMode: 'supabase_direct',
    supabaseHasUrl: true,
    tenantId: '0123456789abcdef0123456789abcdef',
    tenantEmail: 'boss@example.com'
  }), { hasSupabaseSecret: false }), false);

  assert.equal(isCloudConfigReady(normalizeCloudConfig({
    connectionMode: 'google_sheets',
    gasWebAppUrl: 'https://script.google.com/macros/s/Deploy123/exec'
  })), true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpods-cfg-'));
  const cfgPath = path.join(tmpDir, 'cloud-config.json');
  try {
    const empty = normalizeCloudConfig({});
    assert.equal(isCloudConfigReady(empty), false);
    assert.match(empty.clientId, /^CLT-[a-f0-9]{32}$/);

    const saved = await writeCloudConfigAtomically(cfgPath, {
      connectionMode: 'cloud_api',
      apiBaseUrl: 'https://cloud.xpods.test/',
      tenantId: '0123456789abcdef0123456789abcdef',
      tenantCode: 'xpm-ab12cd',
      tenantEmail: 'Boss@Example.com',
      companyName: 'Test Co',
      clientId: empty.clientId
    });
    assert.equal(isCloudConfigReady(saved), true);
    assert.equal(saved.tenantCode, 'XPM-AB12CD');
    assert.equal(saved.tenantEmail, 'boss@example.com');

    const reloaded = readCloudConfigSync(cfgPath);
    assert.deepEqual(reloaded, saved);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('supabase-direct manager encrypts credentials and protects embedded loopback server with local bridge secret', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpods-sb-'));
  const mockCrypto = {
    isAvailable: () => true,
    encrypt: str => Buffer.from('ENC:' + Buffer.from(str, 'utf8').toString('base64'), 'utf8'),
    decrypt: buf => {
      const s = buf.toString('utf8');
      assert.ok(s.startsWith('ENC:'));
      return Buffer.from(s.slice(4), 'base64').toString('utf8');
    }
  };

  const sharedMemory = new MemoryStorageDriver();
  const manager = createSupabaseDirectManager({
    userDataDir: tmpDir,
    cryptoBackend: mockCrypto,
    storageFactory: () => sharedMemory
  });

  try {
    const dbUrl6543 = 'postgresql://postgres.demo:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';
    await manager.writeSupabaseSecret({ databaseUrl: dbUrl6543, customMasterKey: '' });
    assert.equal(manager.hasSupabaseSecret(), true);
    const rawDisk = fs.readFileSync(path.join(tmpDir, 'supabase-secret.enc'), 'utf8');
    assert.equal(rawDisk.includes('secret'), false);

    const readBack = await manager.readSupabaseSecret();
    assert.equal(readBack.databaseUrl, dbUrl6543);

    const testConn = await manager.testDirectSupabaseConnection(dbUrl6543);
    assert.equal(testConn.ok, true);
    assert.match(testConn.warning, /6543/);

    const embedded = await manager.ensureEmbeddedServer(dbUrl6543, '');
    assert.match(embedded.url, /^http:\/\/127\.0\.0\.1:\d+$/);

    // Reject missing local bridge secret
    const unauth = await fetch(`${embedded.url}/api/health`);
    assert.equal(unauth.status, 401);

    // Accept valid local bridge secret
    const authed = await fetch(`${embedded.url}/api/health`, {
      headers: { 'X-Local-Bridge-Secret': embedded.localAuthToken }
    });
    assert.equal(authed.status, 200);
    assert.equal((await authed.json()).ok, true);
  } finally {
    await manager.stopEmbeddedServer();
    await sharedMemory.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cloud-bridge createRunProxy forwards chained GAS calls and avoids thenable traps', async () => {
  const calls = [];
  globalThis.window = {
    quickappDeviceWebId: 'WEB-1111222233334444',
    __xpodsRpcBridge: {
      async invoke(method, args, meta) {
        calls.push({ method, args, meta });
        if (method === 'failMe') throw new Error('Simulated failure');
        return { ok: true, echo: args };
      }
    }
  };

  try {
    const run = createRunProxy();
    assert.equal(typeof run.getSystemConfig, 'function');
    assert.equal(run.then, undefined);

    const successResult = await new Promise((resolve, reject) => {
      run
        .withUserObject({ tag: 'u1' })
        .withSuccessHandler((res, userObj) => resolve({ res, userObj }))
        .withFailureHandler(reject)
        .getSystemConfig('arg1', 42);
    });
    assert.deepEqual(successResult, { res: { ok: true, echo: ['arg1', 42] }, userObj: { tag: 'u1' } });
    assert.equal(calls[0].method, 'getSystemConfig');
    assert.equal(calls[0].meta.webId, 'WEB-1111222233334444');

    const failureErr = await new Promise(resolve => {
      run.withFailureHandler(resolve).failMe();
    });
    assert.match(failureErr.message, /Simulated failure/);
  } finally {
    delete globalThis.window;
  }
});

test('buildDesktop emits index.html with cloud-bridge.js, lazy partials, and 3-option onboarding UI', async () => {
  const res = await buildDesktop();
  const indexPath = path.join(res.outDir, 'index.html');
  assert.ok(fs.existsSync(indexPath));
  assert.ok(fs.existsSync(path.join(res.outDir, 'cloud-bridge.js')));

  const html = fs.readFileSync(indexPath, 'utf8');
  assert.ok(html.includes('<script src="cloud-bridge.js"></script>'));
  const headMatch = html.match(/<head>[\s\S]*?<\/head>/i);
  assert.ok(headMatch);
  assert.equal(/<base\s+target=["']_top["']/i.test(headMatch[0]), false);
  assert.equal(/<\?!=/.test(html), false);

  for (const partial of LAZY_PARTIAL_FILES) {
    assert.ok(fs.existsSync(path.join(res.partialsDir, partial)), `Missing partial ${partial}`);
  }

  const onboardingHtml = fs.readFileSync(path.join(__dirname, 'onboarding.html'), 'utf8');
  assert.ok(onboardingHtml.includes('data-conn="supabase_direct"'));
  assert.ok(onboardingHtml.includes('data-conn="google_sheets"'));
  assert.ok(onboardingHtml.includes('data-conn="cloud_api"'));
  assert.ok(onboardingHtml.includes('id="cBrandShortName"'));
  assert.ok(onboardingHtml.includes('id="cBrandLogoFile"'));
  assert.ok(onboardingHtml.includes('id="cBusinessIndustry"'));
  assert.ok(onboardingHtml.includes('id="gasBusinessIndustry"'));
  assert.ok(onboardingHtml.includes('id="existingBusinessIndustry"'));
  assert.ok(onboardingHtml.includes('id="gasPriceZonesList"'));
  assert.ok(onboardingHtml.includes('id="branchPriceZonesList"'));
  assert.ok(onboardingHtml.includes('id="bPriceRegion"'));
  assert.ok(onboardingHtml.includes('Annam Gourmet Distribution System'));

  assert.ok(fs.existsSync(path.join(res.assetsDir, 'podsman-logo.svg')), 'Missing assets/podsman-logo.svg');
  assert.ok(fs.existsSync(path.join(res.assetsDir, 'app-icon.ico')), 'Missing assets/app-icon.ico');
  assert.ok(fs.existsSync(path.join(res.assetsDir, 'app-icon.png')), 'Missing assets/app-icon.png');
  assert.ok(fs.existsSync(path.join(res.assetsDir, 'login-hero-bg.jpg')), 'Missing assets/login-hero-bg.jpg');

  assert.ok(html.includes('id="agAiHeaderLogo"'));
  assert.ok(html.includes('id="agAiLauncherLogo"'));
  assert.ok(html.includes('id="agAiHeaderTitleText"'));
  assert.ok(html.includes('id="rposTopbarBrandLogo"'));
  assert.equal(html.includes('<span>ANNAM GOURMET AI</span>'), false);

  const retailPosHtml = fs.readFileSync(path.join(__dirname, '..', 'view_retail_pos.html'), 'utf8');
  assert.ok(retailPosHtml.includes('id="rposTopbarBrandLogo"'));
  assert.ok(retailPosHtml.includes('js-app-brand-logo'));
  assert.ok(retailPosHtml.includes('toggleRposRibbonRail'));
  assert.equal(retailPosHtml.includes('viewBox="0 0 160 161"'), false);
  assert.equal(retailPosHtml.includes('#DDC89B'), false);

  const viewAuthHtml = fs.readFileSync(path.join(__dirname, '..', 'view_auth.html'), 'utf8');
  const layoutMobileHtml = fs.readFileSync(path.join(__dirname, '..', 'layout_mobile.html'), 'utf8');
  for (const loginMarkup of [viewAuthHtml, layoutMobileHtml]) {
    assert.ok(loginMarkup.includes('Start your journey here'));
    assert.ok(loginMarkup.includes('js-app-brand-logo'));
    assert.ok(loginMarkup.includes('js-app-brand-name'));
    assert.ok(loginMarkup.includes('Annam Gourmet Distribution System'));
  }
});

test('branding config defaults to Annam Gourmet Distribution System and rejects unsafe SVG or oversized logos', () => {
  assert.equal(DEFAULT_BRAND_SHORT_NAME, 'Annam Gourmet Distribution System');
  assert.equal(sanitizeBrandShortName('  ABC   Corp  '), 'ABC Corp');

  const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(validateBrandLogoDataUrl(pngDataUrl, { strict: true }), pngDataUrl);

  const safeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', 'utf8').toString('base64');
  assert.equal(validateBrandLogoDataUrl(safeSvg, { strict: true }), safeSvg);

  const unsafeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8').toString('base64');
  assert.throws(() => validateBrandLogoDataUrl(unsafeSvg, { strict: true }), /SVG không hợp lệ/);
  assert.equal(validateBrandLogoDataUrl(unsafeSvg), '');

  const cfg = normalizeCloudConfig({
    brandShortName: '  Acme   Retail ',
    brandLogoDataUrl: pngDataUrl,
    companyName: 'Cong ty Co phan Acme',
    businessIndustry: 'apparel_fashion',
    companyProfile: {
      companyName: 'Cong ty Co phan Acme',
      taxCode: '0312345678',
      address: '123 Le Loi, Q1',
      accStandard: 'TT200',
      storeName: 'Chi nhanh Trung Tam',
      warehouseCode: 'WH-MAIN'
    }
  });
  assert.equal(cfg.brandShortName, 'Acme Retail');
  assert.equal(cfg.brandLogoDataUrl, pngDataUrl);
  assert.equal(cfg.businessIndustry, 'apparel_fashion');
  assert.equal(cfg.companyProfile.businessIndustry, 'apparel_fashion');
  assert.equal(cfg.companyProfile.companyName, 'Cong ty Co phan Acme');
  assert.equal(cfg.companyProfile.taxCode, '0312345678');
  assert.equal(cfg.companyProfile.address, '123 Le Loi, Q1');
  assert.equal(cfg.companyProfile.accStandard, 'TT200');
  assert.equal(cfg.companyProfile.warehouseCode, 'WH-MAIN');
});

test('business industry config defaults to all_erp_dynamic and validates supported industry codes', () => {
  assert.equal(DEFAULT_BUSINESS_INDUSTRY, 'all_erp_dynamic');
  assert.ok(BUSINESS_INDUSTRY_CODES.includes('apparel_fashion'));
  assert.ok(BUSINESS_INDUSTRY_CODES.includes('construction_materials'));
  assert.equal(sanitizeBusinessIndustry('construction_materials'), 'construction_materials');
  assert.equal(sanitizeBusinessIndustry('UNKNOWN_INDUSTRY'), 'all_erp_dynamic');
  assert.equal(normalizeCloudConfig({}).businessIndustry, 'all_erp_dynamic');
  assert.equal(normalizeCloudConfig({ companyProfile: { businessIndustry: 'fnb_bakery' } }).businessIndustry, 'fnb_bakery');
});

test('global priceRegions config defaults to 2 commercial zones and sanitizes custom regions', () => {
  assert.equal(DEFAULT_PRICE_REGIONS.length, 2);
  assert.equal(DEFAULT_PRICE_REGIONS[0].code, 'ZONE_1');
  assert.equal(DEFAULT_PRICE_REGIONS[1].code, 'ZONE_2');

  const defaults = normalizeCloudConfig({}).priceRegions;
  assert.deepEqual(defaults.map(z => z.code), ['ZONE_1', 'ZONE_2']);

  const sanitized = sanitizePriceRegions([
    { code: 'us-east 1', name: '  US East & Canada  ', description: 'Warehouses 1, 2' },
    { code: 'us-east 1', name: 'EU Central', description: 'Warehouses 3, 4' },
    { code: 'apac', name: 'APAC Hub' }
  ]);
  assert.equal(sanitized.length, 3);
  assert.equal(sanitized[0].code, 'US-EAST_1');
  assert.equal(sanitized[0].name, 'US East & Canada');
  assert.equal(sanitized[1].code, 'US-EAST_1_2');
  assert.equal(sanitized[2].code, 'APAC');

  const cfg = normalizeCloudConfig({
    priceRegions: [{ code: 'EU_WEST', name: 'Europe West' }]
  });
  assert.equal(cfg.priceRegions[0].code, 'EU_WEST');
  assert.equal(cfg.companyProfile.priceRegions[0].code, 'EU_WEST');
});
