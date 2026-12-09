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

test('Unconfigured Non-VN/AU/US/EU locations keep statutory tables empty and default functional currency by country', () => {
  const { context, spreadsheet, adminToken } = createGasTestContext();

  for (const loc of ['CA', 'GB', 'SG', 'OTHER']) {
    const bundle = context.taxGetLocationLocalizationBundle(loc, '', adminToken);
    assert.equal(bundle.success, true);
    assert.equal(bundle.country, loc);
    assert.equal(bundle.isVietnam, false);
    assert.equal(bundle.isAustralia, false);
    assert.equal(bundle.pendingConfiguration, true);
    assert.equal(bundle.hasGlobalOperationalDefaults, true);
    assert.equal(bundle.taxSchedule.length, 0);
    assert.equal(bundle.chartOfAccounts.length, 0);
    const expectedCurrency = { CA: 'CAD', GB: 'GBP', SG: 'SGD' }[loc] || '';
    assert.equal(bundle.defaults.functionalCurrency, expectedCurrency);
    assert.equal(bundle.currencies.length, expectedCurrency ? 1 : 0);
    if (expectedCurrency) {
      assert.equal(bundle.currencies[0].currencyCode, expectedCurrency);
      assert.equal(bundle.currencies[0].isFunctional, true);
    }
    assert.equal(bundle.treasuryItems.length, 0);
    assert.equal(bundle.incomeTaxBrackets.length, 0);
    assert.equal(bundle.exciseTaxSchedule.length, 0);
    assert.equal(bundle.unitsOfMeasure.length, 36);
    assert.equal(bundle.voucherTypes.length, 22);
    assert.equal(bundle.costItems.length, 18);
    assert.equal(bundle.fixedAssetTypes.length, 15);
    assert.equal(bundle.cashFlowCategories.length, 37);
    assert.equal(bundle.defaults.accStandard, '');
    assert.equal(bundle.defaults.vatRate, '');

    const treasury = context.taxGetTreasuryItems(loc);
    assert.equal(treasury.isVietnam, false);
    assert.equal(treasury.data.length, 0);
  }

  // Country-scoped currencies survive applying another location.
  const vnApply = context.taxApplyLocationPreset({ country: 'VN', accStandard: 'TT99', overwriteExisting: true }, adminToken);
  assert.equal(vnApply.success, true);
  assert.ok(spreadsheet.getSheetByName('TaxSchedule').getLastRow() > 20);
  assert.ok(spreadsheet.getSheetByName('ChartOfAccounts').getLastRow() > 130);

  const gbApply = context.taxApplyLocationPreset({ country: 'GB', overwriteExisting: true }, adminToken);
  assert.equal(gbApply.success, true);
  assert.equal(gbApply.isVietnam, false);
  assert.equal(gbApply.pendingConfiguration, true);
  assert.equal(spreadsheet.getSheetByName('TaxSchedule').getLastRow(), 1);
  assert.equal(spreadsheet.getSheetByName('ChartOfAccounts').getLastRow(), 1);
  assert.ok(spreadsheet.getSheetByName('CurrencyCatalog').getLastRow() > 1);
  assert.ok(context.taxGetCurrencyCatalog(adminToken, { country: 'VN' }).data.some(item => item.currencyCode === 'VND'));
  assert.equal(context.taxGetCurrencyCatalog(adminToken, { country: 'GB' }).data[0].currencyCode, 'GBP');

  // Add custom GB VAT row & custom UK account & GBP currency
  assert.equal(context.taxSaveTaxScheduleRow({
    country: 'GB',
    taxCode: 'UK-VAT-20',
    taxName: 'UK Standard VAT',
    englishName: 'UK Standard VAT',
    accountCode: '2200',
    defaultRate: '20%',
    legalBasis: 'UK VAT Act 1994'
  }, adminToken).success, true);
  const gbSchedule = context.taxGetTaxSchedule(adminToken, { country: 'GB' });
  assert.equal(gbSchedule.data.length, 1);
  assert.equal(gbSchedule.data[0].taxCode, 'UK-VAT-20');

  assert.equal(context.taxSaveChartAccount({
    country: 'GB',
    accountingStandard: 'FRS102',
    accountCode: '2200',
    accountName: 'VAT Control Account',
    accountNature: 'Lưỡng tính',
    englishName: 'VAT Control Account'
  }, adminToken).success, true);
  assert.equal(context.taxSaveCurrencyRow({
    country: 'GB',
    currencyCode: 'GBP',
    currencyName: 'British Pound',
    exchangeRate: 1,
    isFunctional: true
  }, adminToken).success, true);

  assert.equal(context.taxGetChartOfAccounts(adminToken, { country: 'GB' }).data.length, 1);
  assert.equal(context.taxGetCurrencyCatalog(adminToken, { country: 'GB' }).data.length, 1);
});

test('Currency sync stores inverse reference rates, preserves catalog scope, and rebases functional currency safely', () => {
  const { context, spreadsheet, adminToken } = createGasTestContext();
  const fetchCalls = [];
  context.UrlFetchApp = {
    fetch(url) {
      fetchCalls.push(String(url));
      if (String(url).indexOf('/v2/currencies') >= 0) {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify([
            { iso_code: 'AUD', type: 'currency', name: 'Australian dollar', symbol: 'A$' },
            { iso_code: 'EUR', type: 'currency', name: 'Euro', symbol: '€' },
            { iso_code: 'USD', type: 'currency', name: 'US dollar', symbol: '$' }
          ])
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify([
          { base: 'AUD', quote: 'EUR', rate: 0.6, date: '2026-11-25' },
          { base: 'AUD', quote: 'USD', rate: 0.65, date: '2026-11-25' }
        ])
      };
    }
  };

  context.taxApplyLocationPreset({ country: 'VN', overwriteExisting: true }, adminToken);
  context.taxApplyLocationPreset({ country: 'AU', overwriteExisting: true }, adminToken);
  const sync = context.taxSyncCurrencyRates({ country: 'AU', source: 'FRANKFURTER' }, adminToken);
  assert.equal(sync.success, true);
  assert.equal(sync.functionalCurrency, 'AUD');
  assert.equal(sync.source, 'FRANKFURTER');
  assert.equal(fetchCalls.length, 2);
  assert.equal(sync.data.find(item => item.currencyCode === 'USD').exchangeRate, 1 / 0.65);
  assert.equal(sync.data.find(item => item.currencyCode === 'USD').rateSource, 'FRANKFURTER_REFERENCE');
  assert.ok(context.taxGetCurrencyCatalog(adminToken, { country: 'VN' }).data.some(item => item.currencyCode === 'VND'));

  const usd = sync.data.find(item => item.currencyCode === 'USD');
  const changeBase = context.taxSaveCurrencyRow(Object.assign({}, usd, { isFunctional: true }), adminToken);
  assert.equal(changeBase.success, true);
  const reloaded = context.taxGetCurrencyCatalog(adminToken, { country: 'AU' }).data;
  assert.equal(reloaded.find(item => item.currencyCode === 'USD').exchangeRate, 1);
  assert.ok(Math.abs(reloaded.find(item => item.currencyCode === 'AUD').exchangeRate - 0.65) < 1e-10);
  assert.equal(context.getSystemConfig().functionalCurrency, 'USD');

  const previousUsdRate = reloaded.find(item => item.currencyCode === 'USD').exchangeRate;
  context.UrlFetchApp.fetch = () => ({
    getResponseCode: () => 503,
    getContentText: () => 'unavailable'
  });
  const failedSync = context.taxSyncCurrencyRates({ country: 'AU', source: 'FRANKFURTER' }, adminToken);
  assert.equal(failedSync.success, false);
  assert.equal(
    context.taxCurrencyRowsForCountry_(spreadsheet.getSheetByName('CurrencyCatalog'), 'AU')
      .find(item => item.currencyCode === 'USD').exchangeRate,
    previousUsdRate
  );
});

test('Vietcombank XML rates use the transfer value and date', () => {
  const { context } = createGasTestContext();
  const rates = context.taxParseVietcombankRates_(
    '<ExrateList><DateTime>2026-11-25</DateTime><Exrate CurrencyCode="USD" CurrencyName="US Dollar" Buy="25,000.00" Transfer="25,500.00" Sell="25,800.00" /></ExrateList>'
  );
  assert.equal(rates.USD.exchangeRate, 25500);
  assert.equal(rates.USD.rateDate, '2026-11-25');
});

test('Shared currency formatter and converter follow the configured company currency', () => {
  const core = fs.readFileSync(path.join(ROOT_DIR, 'js_core.html'), 'utf8');
  const start = core.indexOf('const ERPCurrency = (function()');
  const endMarker = 'window.formatERPAmount = function(value, currencyCode)';
  const end = core.indexOf('\n                };', core.indexOf(endMarker, start));
  const scriptEnd = end + '\n                };'.length;
  const context = {
    window: {},
    systemConfig: {},
    localStorage: {
      getItem: () => null,
      setItem() {}
    },
    console
  };
  vm.createContext(context);
  vm.runInContext(core.slice(start, scriptEnd), context);
  context.window.ERPCurrency.setConfig({ country: 'AU', functionalCurrency: 'AUD' });
  context.window.ERPCurrency.setCatalog([
    { currencyCode: 'AUD', exchangeRate: 1, decimalDigits: 2, isFunctional: true },
    { currencyCode: 'USD', exchangeRate: 1.5, decimalDigits: 2 }
  ]);
  assert.equal(context.window.ERPCurrency.getFunctionalCurrency(), 'AUD');
  assert.equal(context.window.ERPCurrency.convert(10, 'USD', 'AUD'), 15);
  assert.match(context.window.formatERPAmount(1234.5), /\$1,234\.50/);
  assert.throws(() => context.window.ERPCurrency.convert(10, 'EUR', 'AUD'), /Missing exchange rate/);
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

test('Cloud onboarding provisions VN, AU, and unconfigured country-specific flows with strict isolation', async () => {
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
    assert.equal(vnCreated.countryFlow.flowType, 'VIETNAM_TT99_VAS');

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

    // 2. Australia (AU) tenant: full ATO / AASB / GST / BAS / Peppol PINT A-NZ flow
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
          taxCode: '51 824 753 556',
          fiscalYear: 2026
        },
        branch: { storeName: 'Sydney HQ', deptCode: 'SYD01', warehouseCode: 'WH-SYD' },
        admin: { username: 'adminau', password: 'Password123' }
      })
    });
    const auCreated = await auRes.json();
    assert.equal(auRes.status, 201, auCreated.message);
    assert.equal(auCreated.companyProfile.country, 'AU');
    assert.equal(auCreated.companyProfile.functionalCurrency, 'AUD');
    assert.equal(auCreated.companyProfile.accStandard, 'AASB');
    assert.equal(auCreated.countryFlow.flowType, 'AUSTRALIA_ATO_PEPPOL');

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
    assert.equal(auCfg.functionalCurrency, 'AUD');
    assert.equal(auCfg.accStandard, 'AASB');
    assert.equal(auCfg.vatRate, '10');

    const auTaxRes = await fetch(`${baseUrl}/api/rpc/taxGetTaxSchedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [auToken, {}] })
    });
    const auTax = (await auTaxRes.json()).data;
    assert.equal(auTax.isVietnam, false);
    assert.equal(auTax.isAustralia, true);
    assert.equal(auTax.pendingConfiguration, false);
    assert.ok(auTax.data.some(t => t.taxCode === 'GST'));
    assert.ok(auTax.data.some(t => t.taxCode === 'ABN-WHT'));

    const auCoaRes = await fetch(`${baseUrl}/api/rpc/taxGetChartOfAccounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-01', 'X-Session-Token': auToken },
      body: JSON.stringify({ args: [auToken, {}] })
    });
    const auCoa = (await auCoaRes.json()).data;
    assert.equal(auCoa.isVietnam, false);
    assert.equal(auCoa.isAustralia, true);
    assert.ok(auCoa.data.length >= 50);

    // 3. Singapore onboarding provisions the invoice profile independently of the accounting catalogs.
    const sgRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-01' },
      body: JSON.stringify({
        webId: 'WEB-1111222233330003',
        openingMode: 'zero',
        company: {
          country: 'SG',
          companyName: 'Singapore Trading Pte Ltd',
          email: 'sg.tax@example.com',
          accStandard: '',
          vatRate: '',
          fiscalYear: 2026
        },
        branch: { storeName: 'SG HQ', deptCode: 'SG01', warehouseCode: 'WH-SG' },
        admin: { username: 'adminsg', password: 'Password123' }
      })
    });
    const sgCreated = await sgRes.json();
    assert.equal(sgRes.status, 201, sgCreated.message);
    assert.equal(sgCreated.companyProfile.country, 'SG');
    assert.equal(sgCreated.companyProfile.functionalCurrency, 'SGD');
    assert.equal(sgCreated.companyProfile.accStandard, undefined);
    assert.equal(sgCreated.countryFlow.flowType, 'SG_CONFIGURED_TAX_CODES');
    assert.ok(sgCreated.countryFlow.bundle.taxCodes.some(code => code.code === 'SG_STD' && code.rate === 0.09));

    const sgLoginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-01' },
      body: JSON.stringify({ args: ['adminsg', 'Password123', 'WEB-1111222233330003', sgCreated.tenantCode] })
    });
    const sgToken = (await sgLoginRes.json()).data.purchaseSession;

    const sgTaxRes = await fetch(`${baseUrl}/api/rpc/taxGetTaxSchedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-01', 'X-Session-Token': sgToken },
      body: JSON.stringify({ args: [sgToken, {}] })
    });
    const sgTax = (await sgTaxRes.json()).data;
    assert.equal(sgTax.isVietnam, false);
    assert.equal(sgTax.pendingConfiguration, true);
    assert.equal(sgTax.data.length, 0);

    const sgCurrRes = await fetch(`${baseUrl}/api/rpc/taxGetCurrencyCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-01', 'X-Session-Token': sgToken },
      body: JSON.stringify({ args: [sgToken, {}] })
    });
    const sgCurr = (await sgCurrRes.json()).data;
    assert.equal(sgCurr.data.length, 1);
    assert.equal(sgCurr.data[0].currencyCode, 'SGD');
    assert.equal(sgCurr.data[0].isFunctional, true);
  } finally {
    await srv.stop();
  }
});

test('Settings & onboarding UI default company currency by location without applying VN tax presets', () => {
  const settingsJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_settings.html'), 'utf8');
  const settingsModal = fs.readFileSync(path.join(ROOT_DIR, 'modal_settings.html'), 'utf8');
  const onboardingHtml = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'onboarding.html'), 'utf8');

  assert.match(settingsModal, /id="taxScheduleTableBody"/);
  assert.match(settingsModal, /id="chartOfAccountsTableBody"/);
  assert.match(settingsModal, /id="currencyCatalogTableBody"/);
  assert.match(settingsModal, /onchange="onGlobalCountryChange\(this\.value\)"/);
  assert.match(onboardingHtml, /id="cCountry"/);
  assert.match(onboardingHtml, /id="countryStatutoryConfigBox"/);
  assert.match(onboardingHtml, /id="countryStatutoryFieldsGrid"/);
  assert.match(onboardingHtml, /key:\s*'isGstRegistered'/);
  assert.match(onboardingHtml, /key:\s*'basMethod'/);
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
    updateSettingsBrandLogoPreview() {},
    showToast() {},
    console
  };
  sandbox.window = sandbox;

  const startIdx = settingsJs.indexOf('function defaultFunctionalCurrencyForCountry(rawCountry)');
  const endIdx = settingsJs.indexOf('window.populateSettingsFormFromConfig = populateSettingsFormFromConfig;', startIdx);
  const locStart = settingsJs.indexOf('const taxLocalizationState = {');
  const locEnd = settingsJs.indexOf('window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;', locStart);

  vm.createContext(sandbox);
  vm.runInContext(settingsJs.slice(locStart, locEnd + 'window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;'.length), sandbox);
  vm.runInContext(settingsJs.slice(startIdx, endIdx + 'window.populateSettingsFormFromConfig = populateSettingsFormFromConfig;'.length), sandbox);

  // Unconfigured country (GB) gets a location-specific currency without inheriting VN tax defaults.
  sandbox.populateSettingsFormFromConfig({
    country: 'GB',
    functionalCurrency: '',
    reportingCurrency: '',
    fxSource: '',
    dateFormat: 'YYYY-MM-DD',
    accStandard: '',
    vatRate: '',
    certProvider: '',
    vatProvider: ''
  });
  assert.equal(getEl('cfgGlobalCountry').value, 'GB');
  assert.equal(getEl('cfgGlobalFunctionalCurrency').value, 'GBP');
  assert.equal(getEl('cfgGlobalReportingCurrency').value, 'GBP');
  assert.equal(getEl('cfgGlobalFxSource').value, 'FRANKFURTER');
  assert.equal(getEl('cfgAccStandard').value, '');
  assert.equal(getEl('cfgAccVatDefaultRate').value, '');
  assert.equal(getEl('cfgVatProvider').value, '');
  assert.equal(getEl('tt99ConversionBanner').classList.contains('hidden'), true);
  assert.match(getEl('taxScheduleTableBody').innerHTML, /đang để trống bảng thuế\/phí chờ cấu hình/i);
  assert.match(getEl('chartOfAccountsTableBody').innerHTML, /đang để trống Danh sách Hệ thống tài khoản/i);
  assert.match(getEl('currencyCatalogTableBody').innerHTML, /GBP/);

  // Australia (AU) loads AASB, GST 10%, AUD, Storecove Peppol, and AU tables
  sandbox.onGlobalCountryChange('AU');
  assert.equal(getEl('cfgGlobalFunctionalCurrency').value, 'AUD');
  assert.equal(getEl('cfgAccStandard').value, 'AASB');
  assert.equal(getEl('cfgAccVatDefaultRate').value, '10');
  assert.equal(getEl('cfgVatProvider').value, 'storecove');
  assert.equal(getEl('tt99ConversionBanner').classList.contains('hidden'), true);
  assert.match(getEl('taxScheduleTableBody').innerHTML, /GST/);
  assert.match(getEl('chartOfAccountsTableBody').innerHTML, /2110/);
  assert.match(getEl('currencyCatalogTableBody').innerHTML, /AUD/);
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /18,200/);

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

test('Non-VN/Non-AU locations keep statutory catalogs empty while seeding 5 Global ERP operational defaults with zero VN leakage', async () => {
  const { context, adminToken } = createGasTestContext();
  const applySg = context.taxApplyLocationPreset({ country: 'SG', overwriteExisting: true }, adminToken);
  assert.equal(applySg.success, true);
  assert.equal(applySg.isVietnam, false);
  assert.equal(applySg.hasGlobalOperationalDefaults, true);
  assert.equal(applySg.unitsOfMeasureCount, 36);
  assert.equal(applySg.voucherTypesCount, 22);
  assert.equal(applySg.costItemsCount, 18);
  assert.equal(applySg.fixedAssetTypesCount, 15);
  assert.equal(applySg.cashFlowCategoriesCount, 37);

  // Statutory catalogs stay blank pending SG configuration
  const sgBrackets = context.taxGetIncomeTaxBrackets(adminToken, { country: 'SG' });
  assert.equal(sgBrackets.isVietnam, false);
  assert.equal(sgBrackets.pendingConfiguration, true);
  assert.equal(sgBrackets.data.length, 0);

  const sgExcise = context.taxGetMasterCatalog('excise_tax', adminToken, { country: 'SG' });
  assert.equal(sgExcise.isVietnam, false);
  assert.equal(sgExcise.pendingConfiguration, true);
  assert.equal(sgExcise.data.length, 0);

  // Operational catalogs seeded with Global ISO/SI & IFRS defaults and zero VN leakage
  const expectedCounts = [
    ['units_of_measure', 36, 'pcs', 'Kilôgam'],
    ['voucher_types', 22, 'INV', 'BHCTT'],
    ['cost_items', 18, 'COGS', 'CPSX'],
    ['fixed_asset_types', 15, 'Tangible Fixed Assets', '21111'],
    ['cash_flow_categories', 37, 'Receipt', 'Mục thu']
  ];
  for (const [catKey, count, expectedToken, forbiddenVnToken] of expectedCounts) {
    const res = context.taxGetMasterCatalog(catKey, adminToken, { country: 'SG' });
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

  // Add SG custom bracket & custom unit (preserving 36 global units -> 37 total, then delete back to 36)
  const saveSgBracket = context.taxSaveIncomeTaxBracket({
    country: 'SG',
    bracketNo: 1,
    monthlyFrom: 0,
    monthlyTo: 1666,
    taxRatePercent: 0,
    note: 'SG Tax-free threshold'
  }, adminToken);
  assert.equal(saveSgBracket.success, true);
  const sgBracketsAfter = context.taxGetIncomeTaxBrackets(adminToken, { country: 'SG' });
  assert.equal(sgBracketsAfter.data.length, 1);
  assert.equal(sgBracketsAfter.data[0].note, 'SG Tax-free threshold');

  const saveSgUnit = context.taxSaveMasterCatalogRow('units_of_measure', {
    country: 'SG',
    unitCode: 'SGD-Unit',
    description: 'Singapore custom unit'
  }, adminToken);
  assert.equal(saveSgUnit.success, true);
  const sgUnitsAfter = context.taxGetMasterCatalog('units_of_measure', adminToken, { country: 'SG' });
  assert.equal(sgUnitsAfter.data.length, 37);
  assert.ok(sgUnitsAfter.data.some(u => u.unitCode === 'SGD-Unit'));

  const delSgUnit = context.taxDeleteMasterCatalogRow('units_of_measure', 'SGD-Unit', adminToken, 'SG');
  assert.equal(delSgUnit.success, true);
  assert.equal(context.taxGetMasterCatalog('units_of_measure', adminToken, { country: 'SG' }).data.length, 36);

  // Cloud HTTP Server tenant creation check for US location
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;
  try {
    const gbRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02' },
      body: JSON.stringify({
        webId: 'WEB-1111222233330099',
        openingMode: 'zero',
        company: {
          country: 'GB',
          companyName: 'Global UK Ltd',
          email: 'tax@globaluk.example',
          accStandard: '',
          vatRate: '',
          fiscalYear: 2026
        },
        branch: { storeName: 'London HQ', deptCode: 'LON01', warehouseCode: 'WH-LON' },
        admin: { username: 'gbadmin', password: 'GbPassword123!' }
      })
    });
    const gbCreated = await gbRes.json();
    assert.equal(gbRes.status, 201, gbCreated.message);

    const gbLoginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02' },
      body: JSON.stringify({ args: ['gbadmin', 'GbPassword123!', 'WEB-1111222233330099', gbCreated.tenantCode] })
    });
    const gbToken = (await gbLoginRes.json()).data.purchaseSession;

    const gbBracketsRes = await fetch(`${baseUrl}/api/rpc/taxGetIncomeTaxBrackets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02', 'X-Session-Token': gbToken },
      body: JSON.stringify({ args: [gbToken, {}] })
    });
    const gbBrackets = (await gbBracketsRes.json()).data;
    assert.equal(gbBrackets.isVietnam, false);
    assert.equal(gbBrackets.pendingConfiguration, true);
    assert.equal(gbBrackets.data.length, 0);

    const gbExciseRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02', 'X-Session-Token': gbToken },
      body: JSON.stringify({ args: ['excise_tax', gbToken, {}] })
    });
    const gbExcise = (await gbExciseRes.json()).data;
    assert.equal(gbExcise.isVietnam, false);
    assert.equal(gbExcise.pendingConfiguration, true);
    assert.equal(gbExcise.data.length, 0);

    const gbUnitsRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02', 'X-Session-Token': gbToken },
      body: JSON.stringify({ args: ['units_of_measure', gbToken, {}] })
    });
    const gbUnits = (await gbUnitsRes.json()).data;
    assert.equal(gbUnits.isVietnam, false);
    assert.equal(gbUnits.data.length, 36);
    assert.ok(gbUnits.data.some(u => u.unitCode === 'pcs'));
    assert.ok(gbUnits.data.some(u => u.unitCode === 'kg'));

    const gbVouchersRes = await fetch(`${baseUrl}/api/rpc/taxGetMasterCatalog`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-gb-02', 'X-Session-Token': gbToken },
      body: JSON.stringify({ args: ['voucher_types', gbToken, {}] })
    });
    const gbVouchers = (await gbVouchersRes.json()).data;
    assert.equal(gbVouchers.isVietnam, false);
    assert.equal(gbVouchers.data.length, 22);
    assert.ok(gbVouchers.data.some(v => v.voucherCode === 'INV'));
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
  const helperStart = settingsJs.indexOf('function defaultFunctionalCurrencyForCountry(rawCountry)');
  const helperEnd = settingsJs.indexOf('function populateSettingsFormFromConfig(cfg)', helperStart);
  vm.runInContext(settingsJs.slice(helperStart, helperEnd), sandbox);

  // Switch to GB (unconfigured) -> statutory (Income Tax & Excise) stay empty, while 5 Global ERP operational catalogs show ISO/SI & IFRS defaults
  sandbox.onGlobalCountryChange('GB');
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

  // Add bracket on US via UI helpers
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

  // Switch to AU -> configured statutory ATO brackets render (5 bậc) while excise_tax remains empty
  sandbox.onGlobalCountryChange('AU');
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  assert.equal(getEl('incomeTaxBracketsCountBadge').textContent, '5 bậc');
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /190,000/);
  assert.match(getEl('incomeTaxBracketsTableBody').innerHTML, /45\.00/);
  sandbox.switchTaxCatalogSubtab('excise_tax');
  assert.match(getEl('masterCatalogTableBody').innerHTML, /đang để trống/i);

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

