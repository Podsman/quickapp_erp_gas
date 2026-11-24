const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function extractScript(fileName) {
  const html = fs.readFileSync(path.join(__dirname, '..', fileName), 'utf8');
  const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
  assert.ok(scripts.length >= 1, `${fileName} should contain script tag`);
  return scripts[0][1];
}

function createAuthHarness({ dbMode = 'supabase_direct', isCloudMode = true } = {}) {
  const elements = new Map();
  const makeEl = (id, attrs = {}) => ({
    id,
    innerText: '',
    innerHTML: '',
    style: {},
    className: '',
    dataset: {},
    attributes: attrs,
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    querySelectorAll: () => [],
    querySelector: () => null,
    appendChild(child) {
      this._children = this._children || [];
      this._children.push(child);
    },
    setAttribute() {}
  });

  ['hubSubmodulesGrid', 'hubSubmoduleCount', 'hubPermGroupsContainer', 'hubPermStatsCount'].forEach(id => {
    elements.set(id, makeEl(id));
  });
  const gsOnlyElems = [makeEl('tile1', { 'data-google-sheets-only': 'true' }), makeEl('tile2', { 'data-google-sheets-only': 'true' })];

  const storage = new Map();
  const context = {
    window: {
      __XPODS_DB_MODE: dbMode,
      quickappDesktop: { isCloudMode },
      __xpodsRpcBridge: isCloudMode ? { invoke: async () => ({}) } : null,
      addEventListener() {}
    },
    document: {
      getElementById: id => elements.get(id) || null,
      createElement: () => makeEl('dyn'),
      querySelectorAll: sel => (sel === '[data-google-sheets-only="true"]' ? gsOnlyElems : []),
      addEventListener() {}
    },
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    },
    sessionStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {}
    },
    currentUser: 'admin',
    currentRole: 'admin',
    currentActiveHubModule: 'settings',
    console
  };
  context.window.window = context.window;

  const authScript = extractScript('js_module_auth.html');
  vm.runInNewContext(authScript, context);
  return { context, elements, gsOnlyElems };
}

test('database mode gating hides column_mapping and gsheets_sync outside Google Sheets mode', () => {
  // 1. Supabase Direct (non-Google Sheets)
  const supa = createAuthHarness({ dbMode: 'supabase_direct', isCloudMode: true });
  assert.equal(supa.context.window.isGoogleSheetsDatabaseMode(), false);
  assert.equal(supa.context.window.isSubmoduleAllowedForDatabaseMode('settings', 'column_mapping'), false);
  assert.equal(supa.context.window.isSubmoduleAllowedForDatabaseMode('settings', 'gsheets_sync'), false);
  assert.equal(supa.context.window.isSubmoduleAllowedForDatabaseMode('settings', 'store_config'), true);

  supa.context.window.applyDatabaseModeVisibility();
  assert.equal(supa.gsOnlyElems[0].style.display, 'none');
  assert.equal(supa.gsOnlyElems[1].style.display, 'none');

  supa.context.renderSubModulesGrid('settings');
  const gridChildrenSupa = supa.elements.get('hubSubmodulesGrid')._children || [];
  const cardIdsSupa = gridChildrenSupa.map(el => el.id);
  assert.equal(cardIdsSupa.includes('hubCard-column_mapping'), false);
  assert.equal(cardIdsSupa.includes('hubCard-gsheets_sync'), false);
  assert.equal(cardIdsSupa.includes('hubCard-store_config'), true);

  supa.context.renderPermissionsMatrix('default_staff');
  const permHtmlSupa = supa.elements.get('hubPermGroupsContainer').innerHTML;
  assert.equal(permHtmlSupa.includes('permCard-settings-column_mapping'), false);
  assert.equal(permHtmlSupa.includes('permCard-settings-gsheets_sync'), false);

  // 2. Cloud API (non-Google Sheets)
  const cloud = createAuthHarness({ dbMode: 'cloud_api', isCloudMode: true });
  assert.equal(cloud.context.window.isGoogleSheetsDatabaseMode(), false);

  // 3. Google Sheets mode (Desktop GAS or Web GAS)
  const gs = createAuthHarness({ dbMode: 'google_sheets', isCloudMode: false });
  assert.equal(gs.context.window.isGoogleSheetsDatabaseMode(), true);
  assert.equal(gs.context.window.isSubmoduleAllowedForDatabaseMode('settings', 'column_mapping'), true);
  assert.equal(gs.context.window.isSubmoduleAllowedForDatabaseMode('settings', 'gsheets_sync'), true);

  gs.context.window.applyDatabaseModeVisibility();
  assert.equal(gs.gsOnlyElems[0].style.display, '');

  gs.context.renderSubModulesGrid('settings');
  const gridChildrenGs = gs.elements.get('hubSubmodulesGrid')._children || [];
  const cardIdsGs = gridChildrenGs.map(el => el.id);
  assert.equal(cardIdsGs.includes('hubCard-column_mapping'), true);
  assert.equal(cardIdsGs.includes('hubCard-gsheets_sync'), true);

  gs.context.renderPermissionsMatrix('default_staff');
  const permHtmlGs = gs.elements.get('hubPermGroupsContainer').innerHTML;
  assert.equal(permHtmlGs.includes('permCard-settings-column_mapping'), true);
  assert.equal(permHtmlGs.includes('permCard-settings-gsheets_sync'), true);
});

test('openColumnConfigModal and openGSheetsSyncModal block opening when not in Google Sheets mode', () => {
  const settingsScript = extractScript('js_module_settings.html');
  const openStart = settingsScript.indexOf('function openColumnConfigModal()');
  const openEnd = settingsScript.indexOf('window.openColumnConfigModal = openColumnConfigModal;', openStart);
  const syncStart = settingsScript.indexOf('function openGSheetsSyncModal()');
  const syncEnd = settingsScript.indexOf('function saveGSheetsSyncSettings()', syncStart);
  assert.ok(openStart > -1 && openEnd > openStart);
  assert.ok(syncStart > -1 && syncEnd > syncStart);

  const toasts = [];
  const ctx = {
    window: {},
    document: { getElementById: () => null },
    isGoogleSheetsDatabaseMode: () => false,
    isDevOrAdminUser: () => true,
    isUserAdmin: () => true,
    showToast: (msg, type) => toasts.push({ msg, type }),
    console
  };
  vm.runInNewContext(
    `${settingsScript.slice(openStart, openEnd)}\n${settingsScript.slice(syncStart, syncEnd)}\n` +
    `const r1 = openColumnConfigModal(); const r2 = openGSheetsSyncModal(); this._res = [r1, r2];`,
    ctx
  );
  assert.equal(ctx._res[0], false);
  assert.equal(ctx._res[1], false);
  assert.equal(toasts.length, 2);
  assert.equal(toasts[0].type, 'warning');
  assert.equal(toasts[1].type, 'warning');
});

test('code.gs dynamic column mapping supports global price zones, custom fields, and legacy fallback', () => {
  const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');

  function makeSheet(rows) {
    let data = rows.map(r => r.slice());
    return {
      getLastRow: () => data.length,
      getLastColumn: () => (data[0] ? data[0].length : 0),
      getRange: (r, c, nr, nc) => ({
        getValues: () => data.slice(r - 1, r - 1 + nr).map(row => row.slice(c - 1, c - 1 + nc)),
        setValues: vals => {
          for (let i = 0; i < nr; i++) {
            const rowIdx = r - 1 + i;
            if (!data[rowIdx]) data[rowIdx] = [];
            for (let j = 0; j < nc; j++) {
              data[rowIdx][c - 1 + j] = vals[i][j];
            }
          }
        }
      }),
      getDataRange: () => ({
        getValues: () => data.map(r => r.slice())
      }),
      clearContents: () => { data = []; },
      appendRow: row => { data.push(row.slice()); }
    };
  }

  const masterSheet = makeSheet([
    ['SystemID', 'Product ID', 'Barcode', 'Item Name', 'Item Name 2', 'Unit', 'VAT', 'Zone1 Sales', 'Zone1 Cost', 'US East Price', 'US East Cost', 'HS Code', 'Category Name Level 2', 'Purchasing Status'],
    ['SYS1', 'SKU-100', '893100', 'Cà phê Arabica', 'Arabica Coffee', 'BAG', 'VAT8', 180000, 120000, 22, 14, '0901.21', 'Coffee', 'Active']
  ]);
  const mapSheet = makeSheet([['Key', 'Header Name (Do not edit)']]);
  const ss = {
    getSheetByName: name => (name === 'Config_ColumnMapping' ? mapSheet : masterSheet),
    insertSheet: () => mapSheet
  };

  const ctx = {
    MAPPING_SHEET: 'Config_ColumnMapping',
    Logger: { log() {} },
    console
  };
  vm.runInNewContext(codeGs, ctx);
  ctx.getMasterDataSheet_ = () => masterSheet;
  ctx.getMasterSpreadsheet = () => ss;
  ctx.getPurchaseSpreadsheet_ = () => ss;

  const schema = {
    version: 2,
    core: { id: 'Product ID', barcode: 'Barcode', nameVn: 'Item Name', nameEn: 'Item Name 2', unit: 'Unit', vat: 'VAT', cat2: 'Category Name Level 2' },
    zones: [
      { code: 'ZONE_1', name: 'Vùng giá 1', salesHeader: 'Zone1 Sales', costHeader: 'Zone1 Cost' },
      { code: 'US_EAST', name: 'US East', salesHeader: 'US East Price', costHeader: 'US East Cost' }
    ],
    customFields: [
      { key: 'hs_code', label: 'HS Code', type: 'text', header: 'HS Code' }
    ]
  };
  const saveRes = ctx.saveColumnMapping({
    id: 'Product ID',
    barcode: 'Barcode',
    nameVn: 'Item Name',
    nameEn: 'Item Name 2',
    unit: 'Unit',
    vat: 'VAT',
    cat2: 'Category Name Level 2',
    price_ZONE_1: 'Zone1 Sales',
    cost_ZONE_1: 'Zone1 Cost',
    price_US_EAST: 'US East Price',
    cost_US_EAST: 'US East Cost',
    pHN: 'Zone1 Sales',
    wHN: 'Zone1 Cost',
    pHCM: 'US East Price',
    wHCM: 'US East Cost',
    hs_code: 'HS Code',
    _SCHEMA_V2: JSON.stringify(schema)
  });
  assert.equal(saveRes.success, true);

  const headersMeta = ctx.getSheetHeadersAndMapping();
  assert.equal(headersMeta.headers[7], 'Zone1 Sales');
  assert.equal(headersMeta.samples[7], '180000');
  assert.equal(headersMeta.schema.zones.length, 2);
  assert.equal(headersMeta.schema.zones[1].code, 'US_EAST');

  const cached = ctx.getAllDataForCacheInternal_();
  assert.equal(cached.length, 1);
  assert.equal(cached[0].i, 'SKU-100');
  assert.equal(cached[0].prices.ZONE_1.sales, 180000);
  assert.equal(cached[0].prices.ZONE_1.cost, 120000);
  assert.equal(cached[0].prices.US_EAST.sales, 22);
  assert.equal(cached[0].prices.US_EAST.cost, 14);
  assert.equal(cached[0].custom.hs_code, '0901.21');
  // Legacy compatibility
  assert.equal(cached[0].pHN, 180000);
  assert.equal(cached[0].wHN, 120000);
  assert.equal(cached[0].pHCM, 22);
  assert.equal(cached[0].wHCM, 14);
});
