const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

function makeDomHarness() {
  const elements = new Map();
  const makeEl = (tagName, id = '') => {
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      id,
      value: '',
      checked: false,
      disabled: false,
      selected: false,
      innerText: '',
      _innerHTML: '',
      textContent: '',
      text: '',
      className: '',
      style: {},
      options: [],
      get selectedIndex() {
        return this.options.findIndex(o => o.value === this.value);
      },
      get innerHTML() {
        return this._innerHTML;
      },
      set innerHTML(val) {
        this._innerHTML = String(val || '');
        if (this._innerHTML === '') {
          this.options = [];
          this.value = '';
        }
      },
      appendChild(child) {
        this.options.push(child);
        if (child.selected || this.options.length === 1) {
          this.value = child.value;
        }
        return child;
      },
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
      },
      setAttribute() {},
      hasAttribute: () => false
    };
    return el;
  };
  const getEl = id => {
    if (!elements.has(id)) {
      const tag = id.toLowerCase().includes('select') ? 'select' : 'div';
      elements.set(id, makeEl(tag, id));
    }
    return elements.get(id);
  };
  const storage = new Map();
  return {
    elements,
    getEl,
    storage,
    document: {
      readyState: 'complete',
      getElementById: getEl,
      createElement: tag => makeEl(tag),
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {}
    },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    }
  };
}

test('Quotation HTML & Print modal have no hardcoded Giá Hà Nội / Giá TP.HCM options', () => {
  const viewPos = fs.readFileSync(path.join(ROOT_DIR, 'view_pos.html'), 'utf8');
  const modalPrint = fs.readFileSync(path.join(ROOT_DIR, 'modal_print.html'), 'utf8');

  const locSelectBlock = viewPos.slice(
    viewPos.indexOf('id="locationSelect"'),
    viewPos.indexOf('</select>', viewPos.indexOf('id="locationSelect"'))
  );
  assert.doesNotMatch(locSelectBlock, /Giá Hà Nội|Giá TP\.HCM/);
  assert.match(locSelectBlock, /value="ZONE_1"/);

  const genLocBlock = viewPos.slice(
    viewPos.indexOf('id="genLocationSelect"'),
    viewPos.indexOf('</select>', viewPos.indexOf('id="genLocationSelect"'))
  );
  assert.doesNotMatch(genLocBlock, /Kho Hà Nội|Kho TP\. Hồ Chí Minh/);

  const branchSummaryMatch = modalPrint.match(/id="exportModalBranchSummary"[^>]*>([^<]+)</);
  assert.ok(branchSummaryMatch);
  assert.doesNotMatch(branchSummaryMatch[1], /Giá Hà Nội|Giá TP\.HCM/);
});

test('Quotation dropdowns, store restriction & multi-zone pricing adapt dynamically to configured priceRegions', () => {
  const authJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_auth.html'), 'utf8');
  const posJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_pos.html'), 'utf8');
  const dom = makeDomHarness();
  const toasts = [];
  let renderCount = 0;
  let calcCount = 0;

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    Set,
    RegExp,
    parseFloat,
    isFinite,
    setTimeout: fn => fn(),
    clearTimeout() {},
    document: dom.document,
    localStorage: dom.localStorage,
    sessionStorage: { getItem: () => null },
    window: {},
    tableData: [],
    currentUserStore: '',
    storeConfig: null,
    systemConfig: null,
    saveAppCompanyProfile() {},
    getAppCompanyProfile: () => ({}),
    renderTable() { renderCount++; },
    calculateTotal() { calcCount++; },
    showToast(msg, type) { toasts.push({ msg, type }); }
  };
  sandbox.window = sandbox;

  const authConsts = authJs.slice(
    authJs.indexOf("const XPODS_COMPANY_PROFILE_STORAGE_KEY = 'xpods_company_profile';"),
    authJs.indexOf('function getActiveDatabaseMode()')
  );
  const priceRegionHelpers = authJs.slice(
    authJs.indexOf('function sanitizeClientPriceRegions(raw)'),
    authJs.indexOf('window.getActiveDatabaseMode = getActiveDatabaseMode;')
  ) + '\n' + authJs.slice(
    authJs.indexOf('window.sanitizeClientPriceRegions = sanitizeClientPriceRegions;'),
    authJs.indexOf('window.syncQuotationPriceRegionSelects = syncQuotationPriceRegionSelects;') + 'window.syncQuotationPriceRegionSelects = syncQuotationPriceRegionSelects;'.length
  );
  const restrictionBlock = authJs.slice(
    authJs.indexOf("const STORES_HN = ['RGSHN'"),
    authJs.indexOf('function loadUserManagement()')
  );
  const exportBlock = authJs.slice(
    authJs.indexOf('function openExportModal()'),
    authJs.indexOf('function closeExportModal()')
  );

  const posLocHelpers = posJs.slice(
    posJs.indexOf('function getSelectedLocation()'),
    posJs.indexOf('// --- 5 DIV CHỨC NĂNG POS')
  );
  const posAddAndUpdate = posJs.slice(
    posJs.indexOf('function addProductWithCustomQty(i, customQty)'),
    posJs.indexOf('function addProductToTable(i)')
  ) + '\n' + posJs.slice(
    posJs.indexOf('function updatePricesByLocation()'),
    posJs.indexOf('// ==================================================================\n                // ==================================================================\n                // HÀM RENDER BẢNG HÀNG HÓA')
  );

  vm.createContext(sandbox);
  vm.runInContext(authConsts, sandbox);
  vm.runInContext(priceRegionHelpers, sandbox);
  vm.runInContext(restrictionBlock, sandbox);
  vm.runInContext(exportBlock, sandbox);
  vm.runInContext(posLocHelpers, sandbox);
  vm.runInContext(posAddAndUpdate, sandbox);

  // 1. Configure 3 custom global price zones
  sandbox.setAppPriceRegions([
    { code: 'SYD', name: 'Sydney Retail Price', description: 'NSW & ACT' },
    { code: 'MEL', name: 'Melbourne Metro Price', description: 'VIC' },
    { code: 'BNE', name: 'Brisbane North Price', description: 'QLD' }
  ]);

  const hSel = dom.getEl('locationSelect');
  const gSel = dom.getEl('genLocationSelect');
  assert.deepEqual(hSel.options.map(o => [o.value, o.textContent]), [
    ['SYD', 'Sydney Retail Price'],
    ['MEL', 'Melbourne Metro Price'],
    ['BNE', 'Brisbane North Price']
  ]);
  assert.deepEqual(gSel.options.map(o => [o.value, o.textContent]), [
    ['SYD', 'Sydney Retail Price'],
    ['MEL', 'Melbourne Metro Price'],
    ['BNE', 'Brisbane North Price']
  ]);
  assert.equal(hSel.value, 'SYD');

  // 2. applyStoreRestriction picks storeConfig.priceRegion or first configured zone (never forces 'HN'/'HCM')
  sandbox.storeConfig = { priceRegion: 'MEL', branch: 'MEL01' };
  sandbox.applyStoreRestriction('MEL01');
  assert.equal(hSel.value, 'MEL');

  // 3. Add product with dynamic prices across SYD / MEL / BNE, then switch zones
  sandbox.addProductWithCustomQty({
    i: 'SKU-AU-01',
    b: '9300123456',
    e: 'Organic Oat Milk',
    v: 'Sữa yến mạch hữu cơ',
    u: 'Box',
    t: '10%',
    prices: {
      SYD: { sales: 110, cost: 100 },
      MEL: { sales: 121, cost: 110 },
      BNE: { sales: 132, cost: 120 }
    }
  }, 2);

  assert.equal(sandbox.tableData.length, 1);
  assert.equal(sandbox.tableData[0].priceWithVat, 121);
  assert.equal(sandbox.tableData[0].priceNoVat, 110);

  hSel.value = 'BNE';
  sandbox.updatePricesByLocation();
  assert.equal(sandbox.tableData[0].priceWithVat, 132);
  assert.equal(sandbox.tableData[0].priceNoVat, 120);
  assert.equal(dom.getEl('exportModalBranchSummary').innerText, 'Brisbane North Price');
  assert.ok(renderCount >= 2);
  assert.ok(calcCount >= 2);
  assert.match(toasts[toasts.length - 1].msg, /Brisbane North Price/);

  // 4. openExportModal reflects configured label
  dom.getEl('grandTotal').innerText = '264 AUD';
  sandbox.openExportModal();
  assert.equal(dom.getEl('exportModalBranchSummary').innerText, 'Brisbane North Price');

  // 5. Backward compatibility with legacy pHN / wHN / pHCM / wHCM when product.prices is absent
  const legacyRes1 = sandbox.resolveProductPriceForZone({ pHN: 54000, wHN: 50000, pHCM: 59400, wHCM: 55000 }, 'SYD', 0.08);
  assert.equal(legacyRes1.priceWithVat, 54000);
  assert.equal(legacyRes1.priceNoVat, 50000);
  const legacyRes2 = sandbox.resolveProductPriceForZone({ pHN: 54000, wHN: 50000, pHCM: 59400, wHCM: 55000 }, 'MEL', 0.08);
  assert.equal(legacyRes2.priceWithVat, 59400);
  assert.equal(legacyRes2.priceNoVat, 55000);
});

test('saveSystemConfig and getSystemConfig in code.gs preserve priceRegions as JSON array', () => {
  const codeSrc = fs.readFileSync(path.join(ROOT_DIR, 'code.gs'), 'utf8');

  class MockRange {
    constructor(sheet, r, c, nr = 1, nc = 1) {
      this.sheet = sheet; this.r = r; this.c = c; this.nr = nr; this.nc = nc;
    }
    getValues() {
      return Array.from({ length: this.nr }, (_, ro) =>
        Array.from({ length: this.nc }, (_, co) => this.sheet.values[this.r - 1 + ro]?.[this.c - 1 + co] ?? '')
      );
    }
    setValues(vals) {
      vals.forEach((row, ro) => {
        const tr = this.r - 1 + ro;
        if (!this.sheet.values[tr]) this.sheet.values[tr] = [];
        row.forEach((v, co) => { this.sheet.values[tr][this.c - 1 + co] = v; });
      });
    }
    setValue(v) { this.setValues([[v]]); }
  }
  const sheet = {
    values: [['Category', 'Key', 'Value', 'Description', 'UpdatedAt']],
    getLastRow() { return this.values.length; },
    getLastColumn() { return 5; },
    getRange(r, c, nr = 1, nc = 1) { return new MockRange(this, r, c, nr, nc); },
    getDataRange() { return new MockRange(this, 1, 1, this.values.length, 5); }
  };

  const props = new Map();
  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    RegExp,
    Error,
    Logger: { log() {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, String(v))
      })
    },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    ensureSystemConfigSheet_: () => sheet,
    getPurchaseSpreadsheet_: () => ({}),
    securityResolveActor_: token => (token ? { username: 'admin', role: 'admin' } : null)
  };
  vm.createContext(sandbox);

  const fnStart = codeSrc.indexOf('var SYSTEM_CONFIG_SECRET_KEYS_');
  const fnEnd = codeSrc.indexOf('function saveAllSettingsMinhQuang') > -1
    ? codeSrc.indexOf('function saveAllSettingsMinhQuang')
    : codeSrc.indexOf('    return { success: true, message: "Đã lưu toàn bộ cấu hình hệ thống vào bảng Config_System thành công!" };') + 120;
  // Extract exact slice through end of saveSystemConfig
  const saveStart = codeSrc.indexOf('function saveSystemConfig(config, token)');
  const afterSave = codeSrc.indexOf('\nfunction ', saveStart + 10);
  vm.runInContext(codeSrc.slice(fnStart, afterSave), sandbox);

  const token = crypto.randomBytes(16).toString('hex');
  const saveRes = sandbox.saveSystemConfig({
    country: 'AU',
    priceRegion: 'MEL',
    priceRegions: [
      { code: 'SYD', name: 'Sydney Price', description: 'NSW' },
      { code: 'MEL', name: 'Melbourne Price', description: 'VIC' }
    ]
  }, token);
  assert.equal(saveRes.success, true);

  const loaded = sandbox.getSystemConfig();
  assert.equal(loaded.country, 'AU');
  assert.equal(loaded.priceRegion, 'MEL');
  assert.ok(Array.isArray(loaded.priceRegions), 'priceRegions must deserialize back to an Array');
  assert.equal(loaded.priceRegions.length, 2);
  assert.equal(loaded.priceRegions[0].code, 'SYD');
  assert.equal(loaded.priceRegions[1].name, 'Melbourne Price');
});

test('Movement HTML & JS adapt dropdown and pricing to global priceRegions without hardcoded Hanoi/HCM options', () => {
  const viewMovement = fs.readFileSync(path.join(ROOT_DIR, 'view_movement.html'), 'utf8');
  const movementJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_movement.html'), 'utf8');
  const authJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_auth.html'), 'utf8');

  const moveSelectBlock = viewMovement.slice(
    viewMovement.indexOf('id="movementLocationSelect"'),
    viewMovement.indexOf('</select>', viewMovement.indexOf('id="movementLocationSelect"'))
  );
  assert.doesNotMatch(moveSelectBlock, /Giá Hà Nội|Giá TP\.HCM/);
  assert.match(moveSelectBlock, /value="ZONE_1"/);

  const dom = makeDomHarness();
  const toasts = [];
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    JSON,
    Set,
    RegExp,
    parseFloat,
    isFinite,
    setTimeout: fn => fn(),
    clearTimeout() {},
    document: dom.document,
    localStorage: dom.localStorage,
    sessionStorage: { getItem: () => 'admin' },
    window: {},
    currentUserStore: 'ALL',
    currentUserRole: 'admin',
    currentMovementMode: 'export',
    movementSource: 'hub',
    movementTableData: [],
    getMovementProductsPool: () => [],
    renderMovementTable() {},
    saveAppCompanyProfile() {},
    getAppCompanyProfile: () => ({}),
    showToast(msg, type) { toasts.push({ msg, type }); }
  };
  sandbox.window = sandbox;

  const authConsts = authJs.slice(
    authJs.indexOf("const XPODS_COMPANY_PROFILE_STORAGE_KEY = 'xpods_company_profile';"),
    authJs.indexOf('function getActiveDatabaseMode()')
  );
  const priceRegionHelpers = authJs.slice(
    authJs.indexOf('function sanitizeClientPriceRegions(raw)'),
    authJs.indexOf('window.getActiveDatabaseMode = getActiveDatabaseMode;')
  ) + '\n' + authJs.slice(
    authJs.indexOf('window.sanitizeClientPriceRegions = sanitizeClientPriceRegions;'),
    authJs.indexOf('window.syncQuotationPriceRegionSelects = syncQuotationPriceRegionSelects;') + 'window.syncQuotationPriceRegionSelects = syncQuotationPriceRegionSelects;'.length
  );
  const moveZoneSlice = movementJs.slice(
    movementJs.indexOf('// --- HỆ THỐNG VÙNG GIÁ MOVEMENT'),
    movementJs.indexOf('window.updateMovementWhPreview = function()')
  );
  const movePriceSlice = movementJs.slice(
    movementJs.indexOf('// --- HÀM TÍNH TOÁN ĐƠN GIÁ MOVEMENT'),
    movementJs.indexOf('// THÊM SẢN PHẨM:')
  );
  const moveUpdateSlice = movementJs.slice(
    movementJs.indexOf('window.updateMovementPricesByLocation = function(silent)'),
    movementJs.indexOf('// --- HÀM XUẤT FILE CSV CHUẨN Annam Gourmet Distribution System')
  );

  vm.createContext(sandbox);
  vm.runInContext(authConsts, sandbox);
  vm.runInContext(priceRegionHelpers, sandbox);
  vm.runInContext(moveZoneSlice, sandbox);
  vm.runInContext(movePriceSlice, sandbox);
  vm.runInContext(moveUpdateSlice, sandbox);

  sandbox.setAppPriceRegions([
    { code: 'ZONE_1', name: 'Zone 1 (Miền Bắc)', description: 'Khu vực 1' },
    { code: 'ZONE_2', name: 'Zone 2 (Miền Nam)', description: 'Khu vực 2' },
    { code: 'ZONE_3', name: 'Zone 3 (Miền Trung)', description: 'Khu vực 3' }
  ]);

  sandbox.syncMovementLocationWithStore({ code: 'ALL', label: 'Kho Trung Tâm' }, 'ALL');
  const moveSel = dom.getEl('movementLocationSelect');
  assert.deepEqual(moveSel.options.map(o => [o.value, o.textContent]), [
    ['ZONE_1', 'Zone 1 (Miền Bắc)'],
    ['ZONE_2', 'Zone 2 (Miền Nam)'],
    ['ZONE_3', 'Zone 3 (Miền Trung)']
  ]);

  const prod = {
    i: 'SKU-Z-1',
    prices: {
      ZONE_1: { sales: 110000, cost: 100000 },
      ZONE_2: { sales: 120000, cost: 110000 },
      ZONE_3: { sales: 135000, cost: 125000 }
    }
  };
  assert.equal(sandbox.resolveMovementProductPrice(prod, 'ZONE_1'), 110000);
  assert.equal(sandbox.resolveMovementProductPrice(prod, 'ZONE_3'), 135000);

  sandbox.movementTableData = [{ sku: 'SKU-Z-1', rawProduct: prod, price: 110000, quantity: 1 }];
  moveSel.value = 'ZONE_3';
  sandbox.updateMovementPricesByLocation(false);
  assert.equal(sandbox.movementTableData[0].price, 135000);
  assert.match(toasts[toasts.length - 1].msg, /Zone 3 \(Miền Trung\)/);
});

test('Tailwind config uses class-based darkMode so Lounge icon cards stay bright in light mode', () => {
  const twConfig = require(path.join(ROOT_DIR, 'tailwind.config.cjs'));
  assert.equal(twConfig.darkMode, 'class');

  const builtHtmlPath = path.join(ROOT_DIR, 'dist-desktop', 'renderer', 'index.html');
  assert.ok(fs.existsSync(builtHtmlPath), 'dist-desktop/renderer/index.html must exist');
  const builtHtml = fs.readFileSync(builtHtmlPath, 'utf8');
  assert.match(builtHtml, /\.dark\\:bg-rose-950\\\/50:is\(\.dark \*\)/);
  assert.equal(/@media \(prefers-color-scheme: dark\)\{[^}]*dark\\:bg-rose-950/.test(builtHtml), false);
});
