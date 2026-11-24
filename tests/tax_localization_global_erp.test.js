const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { startCloudServer } = require('../server/index.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');

const ROOT_DIR = path.resolve(__dirname, '..');

class MockRange {
  constructor(sheet, row, column, numRows = 1, numColumns = 1) {
    this.sheet = sheet;
    this.row = row;
    this.column = column;
    this.numRows = numRows;
    this.numColumns = numColumns;
  }
  getValues() {
    return Array.from({ length: this.numRows }, (_, rOff) =>
      Array.from({ length: this.numColumns }, (_, cOff) =>
        this.sheet.values[this.row - 1 + rOff]?.[this.column - 1 + cOff] ?? ''
      )
    );
  }
  getValue() {
    return this.sheet.values[this.row - 1]?.[this.column - 1] ?? '';
  }
  setValues(values) {
    values.forEach((row, rOff) => {
      const targetRow = this.row - 1 + rOff;
      if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
      row.forEach((value, cOff) => {
        this.sheet.values[targetRow][this.column - 1 + cOff] = value;
      });
    });
  }
  setValue(value) {
    this.setValues([[value]]);
  }
  setFontWeight() { return this; }
  setBackground() { return this; }
  setFontColor() { return this; }
}

class MockSheet {
  constructor(name) {
    this.name = name;
    this.values = [];
  }
  getName() { return this.name; }
  getLastRow() { return this.values.length; }
  getLastColumn() { return Math.max(0, ...this.values.map(r => r.length)); }
  getRange(row, column, numRows = 1, numColumns = 1) {
    return new MockRange(this, row, column, numRows, numColumns);
  }
  getDataRange() {
    return new MockRange(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  appendRow(row) {
    this.values.push(row.slice());
  }
  clearContents() {
    this.values = [];
  }
  deleteRow(rowIndex) {
    if (rowIndex > 0 && rowIndex <= this.values.length) {
      this.values.splice(rowIndex - 1, 1);
    }
  }
  setFrozenRows() {}
}

class MockSpreadsheet {
  constructor() {
    this.sheets = new Map();
    const users = this.insertSheet('Users');
    users.appendRow(Array.from({ length: 37 }, (_, i) => `Col${i}`));
    const uRow = Array(37).fill('');
    uRow[0] = 'admin';
    uRow[2] = 'admin';
    uRow[4] = 'ALL';
    uRow[14] = 'active';
    uRow[36] = 'ALL';
    users.appendRow(uRow);
  }
  getSheetByName(name) {
    return this.sheets.get(name) || null;
  }
  insertSheet(name) {
    const s = new MockSheet(name);
    this.sheets.set(name, s);
    return s;
  }
  getUrl() { return 'https://mock.local/spreadsheet'; }
}

function createGasTestContext() {
  const spreadsheet = new MockSpreadsheet();
  const cacheMap = new Map();
  const propsMap = new Map();
  const context = {
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Intl,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => spreadsheet,
      openById: () => spreadsheet,
      flush: () => {}
    },
    CacheService: {
      getScriptCache: () => ({
        get: k => cacheMap.get(k) ?? null,
        put: (k, v) => cacheMap.set(k, String(v)),
        remove: k => cacheMap.delete(k)
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => propsMap.get(k) ?? null,
        setProperty: (k, v) => propsMap.set(k, String(v)),
        deleteProperty: k => propsMap.delete(k)
      })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {},
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5', SHA_1: 'SHA_1' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg, val) => Array.from(crypto.createHash('sha256').update(String(val)).digest(), b => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: bytes => Buffer.from(bytes.map(b => b & 0xff)).toString('base64url'),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d) => new Date(d).toISOString().slice(0, 10)
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Ho_Chi_Minh'
    },
    Logger: { log: () => {} }
  };
  vm.createContext(context);
  for (const file of ['code.gs', 'purchase_backend.gs', 'schemas_backend.gs', 'accounting_backend.gs', 'tax_backend.gs', 'system_backend.gs']) {
    const src = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    vm.runInContext(src, context, { filename: file });
  }
  const adminToken = crypto.randomBytes(32).toString('hex');
  cacheMap.set(context.purchaseSessionCacheKey_(adminToken), JSON.stringify({
    username: 'admin',
    role: 'admin',
    store: 'ALL',
    branch: 'ALL',
    isGlobal: true,
    bootstrap: true,
    issuedAt: Date.now()
  }));
  return { context, spreadsheet, adminToken };
}

test('Vietnam (VN) localization bundle includes complete Tax/Fee schedule, 137+ Chart of Accounts, Treasury items, and ISO currencies', () => {
  const { context, adminToken } = createGasTestContext();

  const vnBundle = context.taxGetLocationLocalizationBundle('VN', 'TT99', adminToken);
  assert.equal(vnBundle.success, true);
  assert.equal(vnBundle.country, 'VN');
  assert.equal(vnBundle.isVietnam, true);
  assert.equal(vnBundle.pendingConfiguration, false);
  assert.equal(vnBundle.defaults.functionalCurrency, 'VND');
  assert.equal(vnBundle.defaults.reportingCurrency, 'USD');
  assert.equal(vnBundle.defaults.accStandard, 'TT99');
  assert.equal(vnBundle.defaults.vatRate, '8');

  const expectedTaxAccounts = [
    '133', '1331', '1332',
    '333', '3331', '33311', '33312',
    '3332', '3333', '3334', '3335', '3336', '3337', '3338', '33381', '33382', '3339',
    '3382', '3383', '3384', '3385', '3386',
    '821'
  ];
  for (const acc of expectedTaxAccounts) {
    assert.ok(vnBundle.taxSchedule.some(t => t.accountCode === acc), `Expected VN taxSchedule to contain TK ${acc}`);
  }
  for (const vatCode of ['VAT-KCT', 'VAT-0', 'VAT-5', 'VAT-8', 'VAT-10']) {
    assert.ok(vnBundle.taxSchedule.some(t => t.taxCode === vatCode), `Expected VN taxSchedule to contain ${vatCode}`);
  }

  // Chart of accounts matches uploaded DANH SÁCH HỆ THỐNG TÀI KHOẢN (137+ accounts with nature & English names)
  assert.ok(vnBundle.chartOfAccounts.length >= 137, `Expected >= 137 VN accounts, got ${vnBundle.chartOfAccounts.length}`);
  const coa111 = vnBundle.chartOfAccounts.find(a => a.accountCode === '111');
  assert.equal(coa111.accountName, 'Tiền mặt');
  assert.equal(coa111.accountNature, 'Dư Nợ');
  assert.equal(coa111.englishName, 'Cash in hand');
  const coa33311 = vnBundle.chartOfAccounts.find(a => a.accountCode === '33311');
  assert.equal(coa33311.accountNature, 'Lưỡng tính');
  assert.equal(coa33311.englishName, 'VAT output');
  const coa214 = vnBundle.chartOfAccounts.find(a => a.accountCode === '214');
  assert.equal(coa214.accountNature, 'Dư Có');

  // Currency catalog matches DANH SÁCH LOẠI TIỀN
  assert.ok(vnBundle.currencies.length >= 100);
  const vnd = vnBundle.currencies.find(c => c.currencyCode === 'VND');
  assert.equal(vnd.status, 'Đang sử dụng');
  assert.equal(vnd.exchangeRate, 1);
  assert.equal(vnd.isFunctional, true);
  const usd = vnBundle.currencies.find(c => c.currencyCode === 'USD');
  assert.equal(usd.status, 'Đang sử dụng');

  // Expanded treasury items
  const treasury = context.taxGetTreasuryItems('VN');
  assert.equal(treasury.isVietnam, true);
  for (const code of ['1701', '1702', '1052', '1001', '2862', '1751', '1752', '1801', '1901', '1551', '1351', '2001', '2601']) {
    assert.ok(treasury.data.some(item => item.code === code), `Expected treasury item ${code}`);
  }
});

test('Non-Vietnam locations (AU, US, GB, SG, OTHER) return empty tax/account/currency tables awaiting country setup', () => {
  const { context, spreadsheet, adminToken } = createGasTestContext();

  for (const loc of ['AU', 'US', 'GB', 'SG', 'OTHER']) {
    const bundle = context.taxGetLocationLocalizationBundle(loc, '', adminToken);
    assert.equal(bundle.success, true);
    assert.equal(bundle.country, loc);
    assert.equal(bundle.isVietnam, false);
    assert.equal(bundle.pendingConfiguration, true);
    assert.equal(bundle.hasGlobalOperationalDefaults, true);
    assert.equal(bundle.taxSchedule.length, 0);
    assert.equal(bundle.chartOfAccounts.length, 0);
    assert.equal(bundle.currencies.length, 0);
    assert.equal(bundle.treasuryItems.length, 0);
    assert.equal(bundle.incomeTaxBrackets.length, 0);
    assert.equal(bundle.exciseTaxSchedule.length, 0);
    assert.equal(bundle.unitsOfMeasure.length, 36);
    assert.equal(bundle.voucherTypes.length, 22);
    assert.equal(bundle.costItems.length, 18);
    assert.equal(bundle.fixedAssetTypes.length, 15);
    assert.equal(bundle.cashFlowCategories.length, 37);
    assert.equal(bundle.defaults.functionalCurrency, '');
    assert.equal(bundle.defaults.accStandard, '');
    assert.equal(bundle.defaults.vatRate, '');

    const treasury = context.taxGetTreasuryItems(loc);
    assert.equal(treasury.isVietnam, false);
    assert.equal(treasury.data.length, 0);
  }

  // Apply VN first, then switch to AU -> clears VN presets cleanly and allows custom AU rows
  const vnApply = context.taxApplyLocationPreset({ country: 'VN', accStandard: 'TT99', overwriteExisting: true }, adminToken);
  assert.equal(vnApply.success, true);
  assert.ok(spreadsheet.getSheetByName('TaxSchedule').getLastRow() > 20);
  assert.ok(spreadsheet.getSheetByName('ChartOfAccounts').getLastRow() > 130);

  const auApply = context.taxApplyLocationPreset({ country: 'AU', overwriteExisting: true }, adminToken);
  assert.equal(auApply.success, true);
  assert.equal(auApply.isVietnam, false);
  assert.equal(auApply.pendingConfiguration, true);
  assert.equal(spreadsheet.getSheetByName('TaxSchedule').getLastRow(), 1);
  assert.equal(spreadsheet.getSheetByName('ChartOfAccounts').getLastRow(), 1);
  assert.equal(spreadsheet.getSheetByName('CurrencyCatalog').getLastRow(), 1);

  // Add custom AU GST row & custom AU account & AUD currency
  assert.equal(context.taxSaveTaxScheduleRow({
    country: 'AU',
    taxCode: 'AU-GST-10',
    taxName: 'Goods and Services Tax (GST)',
    englishName: 'GST 10%',
    accountCode: '2100',
    defaultRate: '10%',
    legalBasis: 'A New Tax System (Goods and Services Tax) Act 1999'
  }, adminToken).success, true);
  const auSchedule = context.taxGetTaxSchedule(adminToken, { country: 'AU' });
  assert.equal(auSchedule.data.length, 1);
  assert.equal(auSchedule.data[0].taxCode, 'AU-GST-10');

  assert.equal(context.taxSaveChartAccount({
    country: 'AU',
    accountingStandard: 'AASB',
    accountCode: '2100',
    accountName: 'GST Collected',
    accountNature: 'Lưỡng tính',
    englishName: 'GST Collected'
  }, adminToken).success, true);
  assert.equal(context.taxSaveCurrencyRow({
    country: 'AU',
    currencyCode: 'AUD',
    currencyName: 'Australian Dollar',
    exchangeRate: 1,
    isFunctional: true
  }, adminToken).success, true);

  assert.equal(context.taxGetChartOfAccounts(adminToken, { country: 'AU' }).data.length, 1);
  assert.equal(context.taxGetCurrencyCatalog(adminToken, { country: 'AU' }).data.length, 1);
});

test('accountingSaveAccountMapping supports 5-digit accounts (33311, 33381) and BOTH normalSide', () => {
  const { context, adminToken } = createGasTestContext();
  assert.equal(context.setupAccountingBackend(adminToken).success, true);

  const res = context.accountingSaveAccountMappingsBatch([
    { accountCode: '33311', accountName: 'Thuế GTGT đầu ra', normalSide: 'BOTH', active: true },
    { accountCode: '33381', accountName: 'Thuế bảo vệ môi trường', normalSide: 'LƯỠNG TÍNH', active: true },
    { accountCode: '1331', accountName: 'Thuế GTGT được khấu trừ HHDV', normalSide: 'DƯ NỢ', active: true }
  ], adminToken);
  assert.equal(res.success, true, res.message);

  const foundation = context.accountingGetGoLiveFoundation(2026, adminToken);
  assert.equal(foundation.data.mappings['33311'].normalSide, 'BOTH');
  assert.equal(foundation.data.mappings['33381'].normalSide, 'BOTH');
  assert.equal(foundation.data.mappings['1331'].normalSide, 'DEBIT');
});

test('Cloud onboarding provisions full VN tax/COA/currency sheets for VN and leaves them blank for AU', async () => {
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;

  try {
    // 1. Vietnam tenant
    const vnRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-vn-01' },
      body: JSON.stringify({
        webId: 'WEB-1111222233330001',
        openingMode: 'zero',
        company: {
          country: 'VN',
          companyName: 'Cong ty Viet Nam Chuan Phap Luat',
          email: 'vn.tax@example.com',
          taxCode: '0312345678',
          accStandard: 'TT99',
          vatRate: '8',
          fiscalYear: 2026
        },
        branch: { storeName: 'Chi nhanh HCM', deptCode: 'HCM01', warehouseCode: 'WH-HCM' },
        admin: { username: 'adminvn', password: 'Password123' }
      })
    });
    const vnCreated = await vnRes.json();
    assert.equal(vnRes.status, 201, vnCreated.message);
    assert.equal(vnCreated.companyProfile.country, 'VN');
    assert.equal(vnCreated.companyProfile.functionalCurrency, 'VND');

    const vnLoginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-vn-01' },
      body: JSON.stringify({ args: ['adminvn', 'Password123', 'WEB-1111222233330001', vnCreated.tenantCode] })
    });
    const vnToken = (await vnLoginRes.json()).data.purchaseSession;

    const vnTaxRes = await fetch(`${baseUrl}/api/rpc/taxGetTaxSchedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-vn-01', 'X-Session-Token': vnToken },
      body: JSON.stringify({ args: [vnToken, {}] })
    });
    const vnTax = (await vnTaxRes.json()).data;
    assert.equal(vnTax.success, true);
    assert.equal(vnTax.isVietnam, true);
    assert.ok(vnTax.data.length >= 25);

    const vnCoaRes = await fetch(`${baseUrl}/api/rpc/taxGetChartOfAccounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-vn-01', 'X-Session-Token': vnToken },
      body: JSON.stringify({ args: [vnToken, {}] })
    });
    const vnCoa = (await vnCoaRes.json()).data;
    assert.ok(vnCoa.data.length >= 137);

    // 2. Non-VN (AU) tenant: must remain blank awaiting country setup
    const auRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01' },
      body: JSON.stringify({
        webId: 'WEB-1111222233330002',
        openingMode: 'zero',
        company: {
          country: 'AU',
          companyName: 'Sydney Harbor Trading Pty Ltd',
          email: 'au.tax@example.com',
          accStandard: '',
          vatRate: '',
          fiscalYear: 2026
        },
        branch: { storeName: 'Sydney HQ', deptCode: 'SYD01', warehouseCode: 'WH-SYD' },
        admin: { username: 'adminau', password: 'Password123' }
      })
    });
    const auCreated = await auRes.json();
    assert.equal(auRes.status, 201, auCreated.message);
    assert.equal(auCreated.companyProfile.country, 'AU');
    assert.equal(auCreated.companyProfile.functionalCurrency, undefined);
    assert.equal(auCreated.companyProfile.accStandard, undefined);

    const auLoginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01' },
      body: JSON.stringify({ args: ['adminau', 'Password123', 'WEB-1111222233330002', auCreated.tenantCode] })
    });
    const auToken = (await auLoginRes.json()).data.purchaseSession;

    const auCfgRes = await fetch(`${baseUrl}/api/rpc/getSystemConfig`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [] })
    });
    const auCfg = (await auCfgRes.json()).data;
    assert.equal(auCfg.country, 'AU');
    assert.equal(auCfg.functionalCurrency, '');
    assert.equal(auCfg.accStandard, '');
    assert.equal(auCfg.vatRate, '');

    const auTaxRes = await fetch(`${baseUrl}/api/rpc/taxGetTaxSchedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [auToken, {}] })
    });
    const auTax = (await auTaxRes.json()).data;
    assert.equal(auTax.isVietnam, false);
    assert.equal(auTax.pendingConfiguration, true);
    assert.equal(auTax.data.length, 0);

    const auCoaRes = await fetch(`${baseUrl}/api/rpc/taxGetChartOfAccounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [auToken, {}] })
    });
    const auCoa = (await auCoaRes.json()).data;
    assert.equal(auCoa.isVietnam, false);
    assert.equal(auCoa.data.length, 0);

    const auCurrRes = await fetch(`${baseUrl}/api/rpc/taxGetCurrencyCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [auToken, {}] })
    });
    const auCurr = (await auCurrRes.json()).data;
    assert.equal(auCurr.isVietnam, false);
    assert.equal(auCurr.data.length, 0);
  } finally {
    await srv.stop();
  }
});

test('Settings & Onboarding UI keep non-VN fields blank and load VN presets only for VN', () => {
  const settingsJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_settings.html'), 'utf8');
  const settingsModal = fs.readFileSync(path.join(ROOT_DIR, 'modal_settings.html'), 'utf8');
  const onboardingHtml = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'onboarding.html'), 'utf8');

  assert.match(settingsModal, /id="taxScheduleTableBody"/);
  assert.match(settingsModal, /id="chartOfAccountsTableBody"/);
  assert.match(settingsModal, /id="currencyCatalogTableBody"/);
  assert.match(settingsModal, /onchange="onGlobalCountryChange\(this\.value\)"/);
  assert.match(onboardingHtml, /id="cCountry"/);
  assert.match(onboardingHtml, /function syncOnboardingLocationUi/);

  // Extract settings functions into minimal DOM sandbox
  const elements = new Map();
  const makeEl = id => ({
    id,
    value: '',
    checked: false,
    innerText: '',
    innerHTML: '',
    textContent: '',
    placeholder: '',
    className: '',
    classList: {
      classes: new Set(),
      add(c) { this.classes.add(c); },
      remove(c) { this.classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (this.classes.has(c)) this.classes.delete(c);
          else this.classes.add(c);
        } else if (force) this.classes.add(c);
        else this.classes.delete(c);
      },
      contains(c) { return this.classes.has(c); }
    }
  });
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };
  const sandbox = {
    document: { getElementById: getEl },
    window: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null },
    updateBusinessIndustrySettingsPreview() {},
    showToast() {},
    console
  };
  sandbox.window = sandbox;

  const startIdx = settingsJs.indexOf('function populateSettingsFormFromConfig(cfg)');
  const endIdx = settingsJs.indexOf('window.populateSettingsFormFromConfig = populateSettingsFormFromConfig;', startIdx);
  const locStart = settingsJs.indexOf('const taxLocalizationState = {');
  const locEnd = settingsJs.indexOf('window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;', locStart);

  vm.createContext(sandbox);
  vm.runInContext(settingsJs.slice(locStart, locEnd + 'window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;'.length), sandbox);
  vm.runInContext(settingsJs.slice(startIdx, endIdx + 'window.populateSettingsFormFromConfig = populateSettingsFormFromConfig;'.length), sandbox);

  // Non-VN tenant must stay blank (no snapping back to VND / TT99 / 8%)
  sandbox.populateSettingsFormFromConfig({
    country: 'AU',
    functionalCurrency: '',
    reportingCurrency: '',
    fxSource: '',
    dateFormat: 'YYYY-MM-DD',
    accStandard: '',
    vatRate: '',
    certProvider: '',
    vatProvider: ''
  });
  assert.equal(getEl('cfgGlobalCountry').value, 'AU');
  assert.equal(getEl('cfgGlobalFunctionalCurrency').value, '');
  assert.equal(getEl('cfgAccStandard').value, '');
  assert.equal(getEl('cfgAccVatDefaultRate').value, '');
  assert.equal(getEl('cfgVatProvider').value, '');
  assert.equal(getEl('tt99ConversionBanner').classList.contains('hidden'), true);
  assert.match(getEl('taxScheduleTableBody').innerHTML, /đang để trống bảng thuế\/phí chờ cấu hình/i);
  assert.match(getEl('chartOfAccountsTableBody').innerHTML, /đang để trống Danh sách Hệ thống tài khoản/i);
  assert.match(getEl('currencyCatalogTableBody').innerHTML, /đang để trống danh sách loại tiền/i);

  // Switching back to VN loads VN defaults & tables
  sandbox.onGlobalCountryChange('VN');
  assert.equal(getEl('cfgGlobalFunctionalCurrency').value, 'VND');
  assert.equal(getEl('cfgAccStandard').value, 'TT99');
  assert.equal(getEl('cfgAccVatDefaultRate').value, '8');
  assert.equal(getEl('tt99ConversionBanner').classList.contains('hidden'), false);
  assert.match(getEl('taxScheduleTableBody').innerHTML, /33311/);
  assert.match(getEl('chartOfAccountsTableBody').innerHTML, /1331/);
  assert.match(getEl('currencyCatalogTableBody').innerHTML, /VND/);
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /10,000,000/);
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /1,200,000,000/);
});

test('VN location loads all 7 new statutory & master catalogs with exact presets and full CRUD', () => {
  const { context, spreadsheet, adminToken } = createGasTestContext();

  const setupRes = context.setupTaxBackend(adminToken);
  assert.equal(setupRes.success, true);
  assert.ok(spreadsheet.getSheetByName('IncomeTaxBrackets'));
  assert.ok(spreadsheet.getSheetByName('ExciseTaxSchedule'));
  assert.ok(spreadsheet.getSheetByName('UnitsOfMeasure'));
  assert.ok(spreadsheet.getSheetByName('VoucherTypes'));
  assert.ok(spreadsheet.getSheetByName('CostItems'));
  assert.ok(spreadsheet.getSheetByName('FixedAssetTypes'));
  assert.ok(spreadsheet.getSheetByName('CashFlowCategories'));

  const bundle = context.taxGetLocationLocalizationBundle('VN', 'TT99', adminToken);
  assert.equal(bundle.success, true);
  assert.equal(bundle.incomeTaxBrackets.length, 5);
  assert.ok(bundle.exciseTaxSchedule.length >= 25);
  assert.equal(bundle.unitsOfMeasure.length, 39);
  assert.equal(bundle.voucherTypes.length, 35);
  assert.equal(bundle.costItems.length, 17);
  assert.equal(bundle.fixedAssetTypes.length, 16);
  assert.equal(bundle.cashFlowCategories.length, 42);

  // Income Tax Brackets CRUD: Add Bậc 6, Edit Bậc 2, Delete Bậc 6
  const addBracket = context.taxSaveIncomeTaxBracket({
    country: 'VN',
    bracketNo: 6,
    monthlyFrom: 150000000,
    monthlyTo: '',
    taxRatePercent: 38,
    note: 'Thử nghiệm bậc mới',
    status: 'Đang sử dụng'
  }, adminToken);
  assert.equal(addBracket.success, true);

  let bracketsRes = context.taxGetIncomeTaxBrackets(adminToken, { country: 'VN' });
  assert.equal(bracketsRes.data.length, 6);
  const b6 = bracketsRes.data.find(b => b.bracketNo === 6);
  assert.equal(b6.yearlyFrom, 1800000000);
  assert.equal(b6.taxRatePercent, 38);

  const editBracket = context.taxSaveIncomeTaxBracket({
    country: 'VN',
    originalBracketNo: 2,
    bracketNo: 2,
    monthlyFrom: 10000000,
    monthlyTo: 35000000,
    taxRatePercent: 12,
    note: 'Điều chỉnh Bậc 2'
  }, adminToken);
  assert.equal(editBracket.success, true);
  bracketsRes = context.taxGetIncomeTaxBrackets(adminToken, { country: 'VN' });
  const b2 = bracketsRes.data.find(b => b.bracketNo === 2);
  assert.equal(b2.monthlyTo, 35000000);
  assert.equal(b2.yearlyTo, 420000000);
  assert.equal(b2.taxRatePercent, 12);

  const delBracket = context.taxDeleteIncomeTaxBracket(6, adminToken, 'VN');
  assert.equal(delBracket.success, true);
  bracketsRes = context.taxGetIncomeTaxBrackets(adminToken, { country: 'VN' });
  assert.equal(bracketsRes.data.length, 5);

  // Master Catalogs CRUD across all 6 catalogs
  const catalogFixtures = [
    ['excise_tax', { itemCode: 'TTDB-CUSTOM', groupName: 'Hàng hóa', itemName: 'Đồ uống có đường test', unit: 'Lít', taxRatePercent: 8, legalBasis: 'Dự thảo' }, 'TTDB-CUSTOM2', 'itemCode'],
    ['units_of_measure', { unitCode: 'Pallet', description: 'Kiện pallet gỗ' }, 'PalletXL', 'unitCode'],
    ['voucher_types', { voucherCode: 'CTDT', voucherName: 'Chứng từ điện tử test' }, 'CTDT2', 'voucherCode'],
    ['cost_items', { costItemCode: 'SXC.TEST', costItemName: 'Chi phí thử nghiệm', parentCode: 'SXC', description: 'Test' }, 'SXC.TEST2', 'costItemCode'],
    ['fixed_asset_types', { assetTypeCode: '19', assetTypeName: 'Thiết bị đặc thù test', parentCode: '10', originalCostAccount: '21118', depreciationAccount: '2141' }, '19B', 'assetTypeCode'],
    ['cash_flow_categories', { itemCode: '299', itemName: 'Chi thử nghiệm', itemType: 'Mục chi', isRecurring: true }, '298', 'itemCode']
  ];
  for (const [catKey, rowPayload, renamedKey, keyProp] of catalogFixtures) {
    const saveRes = context.taxSaveMasterCatalogRow(catKey, Object.assign({ country: 'VN' }, rowPayload), adminToken);
    assert.equal(saveRes.success, true, `Save failed for ${catKey}: ${JSON.stringify(saveRes)}`);

    const renamePayload = Object.assign({ country: 'VN', originalKey: rowPayload[keyProp] }, rowPayload, { [keyProp]: renamedKey });
    const renameRes = context.taxSaveMasterCatalogRow(catKey, renamePayload, adminToken);
    assert.equal(renameRes.success, true, `Rename failed for ${catKey}`);

    const listRes = context.taxGetMasterCatalog(catKey, adminToken, { country: 'VN' });
    assert.equal(listRes.success, true);
    assert.ok(listRes.data.some(r => String(r[keyProp]).toUpperCase() === renamedKey.toUpperCase()), `Renamed key missing for ${catKey}`);

    const delRes = context.taxDeleteMasterCatalogRow(catKey, renamedKey, adminToken, 'VN');
    assert.equal(delRes.success, true, `Delete failed for ${catKey}`);
    const afterDel = context.taxGetMasterCatalog(catKey, adminToken, { country: 'VN' });
    assert.equal(afterDel.data.some(r => String(r[keyProp]).toUpperCase() === renamedKey.toUpperCase()), false);
  }
});

test('Non-VN locations keep statutory catalogs empty while seeding 5 Global ERP operational defaults with zero VN leakage', async () => {
  const { context, adminToken } = createGasTestContext();
  const applyAu = context.taxApplyLocationPreset({ country: 'AU', overwriteExisting: true }, adminToken);
  assert.equal(applyAu.success, true);
  assert.equal(applyAu.isVietnam, false);
  assert.equal(applyAu.hasGlobalOperationalDefaults, true);
  assert.equal(applyAu.unitsOfMeasureCount, 36);
  assert.equal(applyAu.voucherTypesCount, 22);
  assert.equal(applyAu.costItemsCount, 18);
  assert.equal(applyAu.fixedAssetTypesCount, 15);
  assert.equal(applyAu.cashFlowCategoriesCount, 37);

  // Statutory catalogs stay blank pending AU configuration
  const auBrackets = context.taxGetIncomeTaxBrackets(adminToken, { country: 'AU' });
  assert.equal(auBrackets.isVietnam, false);
  assert.equal(auBrackets.pendingConfiguration, true);
  assert.equal(auBrackets.data.length, 0);

  const auExcise = context.taxGetMasterCatalog('excise_tax', adminToken, { country: 'AU' });
  assert.equal(auExcise.isVietnam, false);
  assert.equal(auExcise.pendingConfiguration, true);
  assert.equal(auExcise.data.length, 0);

  // Operational catalogs seeded with Global ISO/SI & IFRS defaults and zero VN leakage
  const expectedCounts = [
    ['units_of_measure', 36, 'pcs', 'Kilôgam'],
    ['voucher_types', 22, 'INV', 'BHCTT'],
    ['cost_items', 18, 'COGS', 'CPSX'],
    ['fixed_asset_types', 15, 'Tangible Fixed Assets', '21111'],
    ['cash_flow_categories', 37, 'Receipt', 'Mục thu']
  ];
  for (const [catKey, count, expectedToken, forbiddenVnToken] of expectedCounts) {
    const res = context.taxGetMasterCatalog(catKey, adminToken, { country: 'AU' });
    assert.equal(res.isVietnam, false);
    assert.equal(res.pendingConfiguration, false);
    assert.equal(res.data.length, count, `Expected ${count} rows for ${catKey}`);
    const serialized = JSON.stringify(res.data);
    assert.ok(serialized.includes(expectedToken), `Missing global token ${expectedToken} in ${catKey}`);
    assert.equal(serialized.includes(forbiddenVnToken), false, `Forbidden VN leakage ${forbiddenVnToken} in ${catKey}`);
    if (catKey === 'fixed_asset_types') {
      assert.ok(res.data.every(r => r.originalCostAccount === '' && r.depreciationAccount === ''), 'Global fixed assets must leave COA codes blank');
    }
  }

  // Add AU custom bracket & custom unit (preserving 36 global units -> 37 total, then delete back to 36)
  const saveAuBracket = context.taxSaveIncomeTaxBracket({
    country: 'AU',
    bracketNo: 1,
    monthlyFrom: 0,
    monthlyTo: 1516,
    taxRatePercent: 0,
    note: 'AU Tax-free threshold'
  }, adminToken);
  assert.equal(saveAuBracket.success, true);
  const auBracketsAfter = context.taxGetIncomeTaxBrackets(adminToken, { country: 'AU' });
  assert.equal(auBracketsAfter.data.length, 1);
  assert.equal(auBracketsAfter.data[0].note, 'AU Tax-free threshold');

  const saveAuUnit = context.taxSaveMasterCatalogRow('units_of_measure', {
    country: 'AU',
    unitCode: 'AUD-Unit',
    description: 'Australian custom unit'
  }, adminToken);
  assert.equal(saveAuUnit.success, true);
  const auUnitsAfter = context.taxGetMasterCatalog('units_of_measure', adminToken, { country: 'AU' });
  assert.equal(auUnitsAfter.data.length, 37);
  assert.ok(auUnitsAfter.data.some(u => u.unitCode === 'AUD-Unit'));

  const delAuUnit = context.taxDeleteMasterCatalogRow('units_of_measure', 'AUD-Unit', adminToken, 'AU');
  assert.equal(delAuUnit.success, true);
  assert.equal(context.taxGetMasterCatalog('units_of_measure', adminToken, { country: 'AU' }).data.length, 36);

  // Cloud HTTP Server tenant creation check for US location
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;
  try {
    const usRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02' },
      body: JSON.stringify({
        webId: 'WEB-1111222233330099',
        openingMode: 'zero',
        company: {
          country: 'US',
          companyName: 'Global US LLC',
          email: 'tax@globalus.example',
          accStandard: '',
          vatRate: '',
          fiscalYear: 2026
        },
        branch: { storeName: 'NY HQ', deptCode: 'NY01', warehouseCode: 'WH-NY' },
        admin: { username: 'usadmin', password: 'UsPassword123!' }
      })
    });
    const usCreated = await usRes.json();
    assert.equal(usRes.status, 201, usCreated.message);

    const usLoginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02' },
      body: JSON.stringify({ args: ['usadmin', 'UsPassword123!', 'WEB-1111222233330099', usCreated.tenantCode] })
    });
    const usToken = (await usLoginRes.json()).data.purchaseSession;

    const usBracketsRes = await fetch(`${baseUrl}/api/rpc/taxGetIncomeTaxBrackets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02', 'X-Session-Token': usToken },
      body: JSON.stringify({ args: [usToken, {}] })
    });
    const usBrackets = (await usBracketsRes.json()).data;
    assert.equal(usBrackets.isVietnam, false);
    assert.equal(usBrackets.pendingConfiguration, true);
    assert.equal(usBrackets.data.length, 0);

    const usExciseRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02', 'X-Session-Token': usToken },
      body: JSON.stringify({ args: ['excise_tax', usToken, {}] })
    });
    const usExcise = (await usExciseRes.json()).data;
    assert.equal(usExcise.isVietnam, false);
    assert.equal(usExcise.pendingConfiguration, true);
    assert.equal(usExcise.data.length, 0);

    const usUnitsRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02', 'X-Session-Token': usToken },
      body: JSON.stringify({ args: ['units_of_measure', usToken, {}] })
    });
    const usUnits = (await usUnitsRes.json()).data;
    assert.equal(usUnits.isVietnam, false);
    assert.equal(usUnits.data.length, 36);
    assert.ok(usUnits.data.some(u => u.unitCode === 'pcs'));
    assert.ok(usUnits.data.some(u => u.unitCode === 'kg'));

    const usVouchersRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-02', 'X-Session-Token': usToken },
      body: JSON.stringify({ args: ['voucher_types', usToken, {}] })
    });
    const usVouchers = (await usVouchersRes.json()).data;
    assert.equal(usVouchers.isVietnam, false);
    assert.equal(usVouchers.data.length, 22);
    assert.ok(usVouchers.data.some(v => v.voucherCode === 'INV'));
  } finally {
    await srv.stop();
  }
});

test('Settings UI subtabs support editing Income Tax Brackets and all 6 Master Catalogs', () => {
  const settingsJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_settings.html'), 'utf8');
  const settingsModal = fs.readFileSync(path.join(ROOT_DIR, 'modal_settings.html'), 'utf8');

  for (const id of [
    'subtabBtn-income_tax_brackets', 'subtabBtn-excise_tax', 'subtabBtn-units_of_measure',
    'subtabBtn-voucher_types', 'subtabBtn-cost_items', 'subtabBtn-fixed_asset_types',
    'subtabBtn-cash_flow_categories', 'incomeTaxBracketsTableBody', 'masterCatalogTableBody'
  ]) {
    assert.match(settingsModal, new RegExp(`id="${id}"`), `Missing #${id} in modal_settings.html`);
  }

  const elements = new Map();
  const makeEl = id => ({
    id,
    value: '',
    checked: false,
    innerText: '',
    innerHTML: '',
    textContent: '',
    placeholder: '',
    className: '',
    classList: {
      classes: new Set(),
      add(c) { this.classes.add(c); },
      remove(c) { this.classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (this.classes.has(c)) this.classes.delete(c);
          else this.classes.add(c);
        } else if (force) this.classes.add(c);
        else this.classes.delete(c);
      },
      contains(c) { return this.classes.has(c); }
    }
  });
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  };
  const sandbox = {
    document: { getElementById: getEl },
    window: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null },
    updateBusinessIndustrySettingsPreview() {},
    showToast() {},
    console
  };
  sandbox.window = sandbox;

  const locStart = settingsJs.indexOf('const taxLocalizationState = {');
  const locEnd = settingsJs.indexOf('window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;', locStart);
  vm.createContext(sandbox);
  vm.runInContext(settingsJs.slice(locStart, locEnd + 'window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;'.length), sandbox);

  // Switch to AU -> statutory (Income Tax & Excise) stay empty, while 5 Global ERP operational catalogs show ISO/SI & IFRS defaults
  sandbox.onGlobalCountryChange('AU');
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /đang để trống Biểu tính thuế thu nhập/i);
  sandbox.switchTaxCatalogSubtab('excise_tax');
  assert.match(getEl('masterCatalogTableBody').innerHTML, /đang để trống/i);

  for (const [catKey, globalSample] of [
    ['units_of_measure', 'Kilogram \\(SI\\)'],
    ['voucher_types', 'INV'],
    ['cost_items', 'COGS'],
    ['fixed_asset_types', 'Tangible Fixed Assets'],
    ['cash_flow_categories', 'Receipt']
  ]) {
    sandbox.switchTaxCatalogSubtab(catKey);
    assert.match(getEl('masterCatalogTableBody').innerHTML, new RegExp(globalSample));
  }
  assert.match(getEl('masterCatalogFilterSelect').innerHTML, /Receipt/);

  // Add bracket on AU via UI helpers
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  sandbox.openIncomeTaxBracketForm();
  getEl('itbBracketNo').value = '1';
  getEl('itbMonthlyFrom').value = '0';
  getEl('itbMonthlyTo').value = '5000';
  sandbox.syncIncomeTaxYearlyFromMonthly();
  assert.equal(getEl('itbYearlyTo').value, '60000');
  getEl('itbTaxRatePercent').value = '16';
  sandbox.saveIncomeTaxBracketFromSettings();
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /16\.00/);

  // Switch to VN -> edit Bậc 1 and delete Bậc 5, then browse all 6 master catalogs & verify filter resets to VN options
  sandbox.onGlobalCountryChange('VN');
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  assert.equal(getEl('incomeTaxBracketsCountBadge').textContent, '5 bậc');
  sandbox.openIncomeTaxBracketForm(1);
  assert.equal(getEl('editIncomeTaxOriginalBracket').value, '1');
  getEl('itbTaxRatePercent').value = '4';
  sandbox.saveIncomeTaxBracketFromSettings();
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /4\.00/);
  sandbox.deleteIncomeTaxBracketFromSettings(5);
  assert.equal(getEl('incomeTaxBracketsCountBadge').textContent, '4 bậc');

  for (const [catKey, sampleText] of [
    ['excise_tax', 'TTDB-BIA'],
    ['units_of_measure', 'Kilôgam'],
    ['voucher_types', 'BHCTT'],
    ['cost_items', 'CPSX'],
    ['fixed_asset_types', '21111'],
    ['cash_flow_categories', '100']
  ]) {
    sandbox.switchTaxCatalogSubtab(catKey);
    assert.match(getEl('masterCatalogTableBody').innerHTML, new RegExp(sampleText));
  }
  assert.match(getEl('masterCatalogFilterSelect').innerHTML, /Mục thu/);

  // Add & delete custom row in cash_flow_categories
  sandbox.switchTaxCatalogSubtab('cash_flow_categories');
  sandbox.openMasterCatalogForm();
  getEl('mcField_itemCode').value = '299';
  getEl('mcField_itemName').value = 'Chi hỗ trợ nhân viên test';
  getEl('mcField_itemType').value = 'Mục chi';
  getEl('mcField_isRecurring').checked = true;
  getEl('mcField_status').value = 'Đang sử dụng';
  sandbox.saveMasterCatalogRowFromSettings();
  assert.match(getEl('masterCatalogTableBody').innerHTML, /299/);
  sandbox.deleteMasterCatalogRowFromSettings('299');
  assert.doesNotMatch(getEl('masterCatalogTableBody').innerHTML, /Chi hỗ trợ nhân viên test/);
});

