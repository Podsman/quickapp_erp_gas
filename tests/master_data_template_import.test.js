const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

const EXPECTED_BASE_64 = [
    'Data System Name', 'Product ID', 'Product Name', 'Product Name Price Tag',
    'Product Name Vi E Invoice', 'Product Name Vi Price Tag', 'Product Group ID',
    'Brand ID', 'Brand Name', 'Inventory Unit Id', 'Purchase Currency Id',
    'Purchase Unit Id', 'Purchase Tax Group Id', 'Sales Tax Group Id',
    'Zone 1 Sales Price', 'Zone 1 Sales Price Exclude Vat', 'Zone 1 Sales Currency Id',
    'Zone 1 Sales Price Quantity', 'Zone 1 Sales Unit Id',
    'Zone 2 Sales Price', 'Zone 2 Sales Price Exclude Vat', 'Zone 2 Sales Currency Id',
    'Zone 2 Sales Price Quantity', 'Zone 2 Sales Unit Id',
    'Category ID', 'Product Tracking Dimension Group ID', 'Category Name',
    'Category Name Level 1', 'Category Name Level 2', 'Category Name Level 3',
    'Category Name Level 4', 'Category Name Level 5', 'Category Name Level 6',
    'Category Name Level 7', 'Category Name Level 8', 'Category Name Level 9',
    'Net Weight', 'Vendor ID', 'Vendor Name', 'Vendor Group ID', 'Vendor Group Name',
    'Approved Vendor Check Method', 'Shelf Life', 'Guarantee Shelf Life',
    'Origin Country Region ID', 'Product Barcode', 'Purchasing Status',
    'Upc Supplier', 'UPC Kho Trung Tam', 'Charges Import Tax', 'Local Or Foreign',
    'Is Consignment Product', 'Is Wholesales', 'Regional', 'National',
    'Is On Hold For Purchase Transaction', 'Is On Hold For Sales Transaction',
    'Is On Hold For Inventory', 'Is Scale Product', 'Is Blocked On Pos',
    'AGM Product Type', 'Created Date', 'Harmonized Tariff Schedule Code',
    'Is On Ecommerce'
];

class MockSheet {
    constructor(name, rows = []) {
        this.name = name;
        this.rows = rows.map(r => [...r]);
        this.frozenRows = 0;
    }

    getName() { return this.name; }
    getLastRow() { return this.rows.length; }
    getLastColumn() { return Math.max(0, ...this.rows.map(r => r.length)); }
    setFrozenRows(n) { this.frozenRows = n; }
    appendRow(row) { this.rows.push([...row]); }

    getRange(row, column, rowCount, columnCount) {
        return {
            getValues: () => Array.from({ length: rowCount }, (_, ro) =>
                Array.from({ length: columnCount }, (_, co) =>
                    this.rows[row - 1 + ro]?.[column - 1 + co] ?? ''
                )
            ),
            setValues: values => {
                values.forEach((vals, ro) => {
                    const targetRow = row - 1 + ro;
                    if (!this.rows[targetRow]) this.rows[targetRow] = [];
                    vals.forEach((cell, co) => {
                        this.rows[targetRow][column - 1 + co] = cell;
                    });
                });
            },
            clearContent: () => {
                for (let ro = 0; ro < rowCount; ro++) {
                    const tr = row - 1 + ro;
                    if (!this.rows[tr]) continue;
                    for (let co = 0; co < columnCount; co++) {
                        this.rows[tr][column - 1 + co] = '';
                    }
                }
            }
        };
    }
}

function createBackendHarness(initialSheets) {
    const sheets = new Map();
    Object.entries(initialSheets || {}).forEach(([name, rows]) => {
        sheets.set(name, new MockSheet(name, rows));
    });
    const spreadsheet = {
        getSheetByName: name => sheets.get(name) || null,
        insertSheet: name => {
            const sheet = new MockSheet(name, []);
            sheets.set(name, sheet);
            return sheet;
        },
        getSheets: () => Array.from(sheets.values())
    };
    const ctx = {
        console,
        Logger: { log() {} },
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        LockService: {
            getScriptLock: () => ({
                tryLock: () => true,
                releaseLock() {}
            })
        },
        CacheService: {
            getScriptCache: () => ({ remove() {} })
        },
        getMasterSpreadsheet: () => spreadsheet,
        getPurchaseSpreadsheet_: () => spreadsheet,
        isUserAdminOrDev_: token => token === 'admin-token',
        getMasterDataSheet_: () => sheets.get('Query result') || sheets.get('Export') || null
    };
    vm.createContext(ctx);
    const backendSource = fs.readFileSync(path.join(root, 'released_products_backend.gs'), 'utf8');
    vm.runInContext(backendSource, ctx);
    return { ctx, sheets };
}

function encodeColRef(c) {
    let col = c;
    let out = '';
    while (col >= 0) {
        out = String.fromCharCode((col % 26) + 65) + out;
        col = Math.floor(col / 26) - 1;
    }
    return out;
}

function createClientWorkbookSandbox(extraWindowProps = {}) {
    const jsRaw = fs.readFileSync(path.join(root, 'js_module_released_products.html'), 'utf8');
    const scriptContent = jsRaw.replace(/<\/?script>/g, '');

    const clientWindow = Object.assign({ addEventListener() {} }, extraWindowProps);
    const fakeXlsx = {
        utils: {
            encode_cell: pos => encodeColRef(pos.c) + String(pos.r + 1),
            aoa_to_sheet(aoa) {
                const ws = { aoa: aoa.map(r => [...r]) };
                aoa.forEach((row, r) => {
                    row.forEach((val, c) => {
                        const addr = encodeColRef(c) + String(r + 1);
                        ws[addr] = { t: typeof val === 'number' ? 'n' : 's', v: val };
                    });
                });
                return ws;
            },
            book_new() {
                return { SheetNames: [], Sheets: {} };
            },
            book_append_sheet(wb, ws, name) {
                wb.SheetNames.push(name);
                wb.Sheets[name] = ws;
            }
        }
    };
    const sandbox = {
        window: clientWindow,
        document: {
            readyState: 'complete',
            addEventListener() {},
            getElementById: () => null,
            querySelectorAll: () => [],
            body: { appendChild() {}, removeChild() {} }
        },
        XLSX: fakeXlsx,
        console,
        sessionStorage: { getItem: () => 'admin-token' },
        setTimeout: fn => fn(),
        clearTimeout() {}
    };
    vm.createContext(sandbox);
    vm.runInContext(scriptContent, sandbox);
    return clientWindow;
}

test('Master Data template includes exact 64 base XP FO headers + 20 multi-industry ERP extension columns', () => {
    const { ctx } = createBackendHarness({});
    const schema = ctx.getMasterDataTemplateSchema('admin-token');
    assert.equal(schema.success, true);
    assert.equal(schema.baseHeaders.length, 64);
    assert.deepEqual(Array.from(schema.baseHeaders), EXPECTED_BASE_64);
    assert.equal(schema.extensionHeaders.length, 20);
    assert.equal(schema.headers.length, 84);
    assert.equal(schema.baseHeaders.includes('UPC Kho Trung Tam'), true);
    assert.equal(schema.baseHeaders.includes('Upc Cat Lai'), false);
    assert.equal(schema.baseHeaders.includes('Hanoi Sales Price'), false);
    assert.equal(schema.baseHeaders.includes('Hcm Sales Price'), false);

    const clientWindow = createClientWorkbookSandbox();
    assert.deepEqual(Array.from(clientWindow.MASTER_DATA_TEMPLATE_BASE_HEADERS), EXPECTED_BASE_64);
    assert.deepEqual(Array.from(clientWindow.MASTER_DATA_TEMPLATE_HEADERS), Array.from(schema.headers));
});

test('buildMasterDataTemplateWorkbook uses XP FO, Zone headers, plain-text row-1 cells, and dynamic price regions', () => {
    const clientWindow = createClientWorkbookSandbox();

    const wbWithSamples = clientWindow.buildMasterDataTemplateWorkbook(true);
    assert.deepEqual(Array.from(wbWithSamples.SheetNames), ['Export', 'Huong_Dan_Cot', 'Danh_Muc_Gia_Tri']);
    assert.equal(wbWithSamples.Sheets.Export.aoa.length, 4); // 1 header + 3 multi-industry sample products
    assert.equal(wbWithSamples.Sheets.Export.aoa[0].length, 84);
    assert.equal(wbWithSamples.Sheets.Huong_Dan_Cot.aoa.length, 85); // 1 header + 84 descriptions

    // Every sample row must use Data System Name = 'XP FO' and Zone 1 / Zone 2 prices
    const exportHeaders = wbWithSamples.Sheets.Export.aoa[0];
    const dsnIdx = exportHeaders.indexOf('Data System Name');
    const z1Idx = exportHeaders.indexOf('Zone 1 Sales Price');
    const z2Idx = exportHeaders.indexOf('Zone 2 Sales Price');
    assert.equal(dsnIdx, 0);
    assert.equal(z1Idx, 14); // Column O
    assert.equal(z2Idx, 19); // Column T
    for (let r = 1; r <= 3; r++) {
        assert.equal(wbWithSamples.Sheets.Export.aoa[r][dsnIdx], 'XP FO');
        assert.ok(wbWithSamples.Sheets.Export.aoa[r][z1Idx] > 0);
        assert.ok(wbWithSamples.Sheets.Export.aoa[r][z2Idx] > 0);
    }

    // All header cells (row 1) on every sheet must be plain string (t === 's', no formula f, no leading formula prefix)
    ['Export', 'Huong_Dan_Cot', 'Danh_Muc_Gia_Tri'].forEach(sheetName => {
        const ws = wbWithSamples.Sheets[sheetName];
        const colLen = ws.aoa[0].length;
        for (let c = 0; c < colLen; c++) {
            const addr = encodeColRef(c) + '1';
            const cell = ws[addr];
            assert.equal(cell.t, 's', `${sheetName}!${addr} should be string type`);
            assert.equal(cell.f, undefined, `${sheetName}!${addr} must not contain formula`);
            assert.equal(/^[=+\-@]/.test(String(cell.v)), false, `${sheetName}!${addr} must not start with formula char`);
        }
    });

    const wbEmpty = clientWindow.buildMasterDataTemplateWorkbook(false);
    assert.equal(wbEmpty.Sheets.Export.aoa.length, 1);

    // Dynamic configured Price Zones (including sanitization against accidental '=O1:X1 Price')
    const customWindow = createClientWorkbookSandbox({
        getAppPriceRegions: () => [
            { code: 'ZONE_1', name: 'Vùng giá 1 (Zone 1)' },
            { code: 'ZONE_2', name: 'Vùng giá 2 (Zone 2)' },
            { code: '=O1:X1 Zone 3', name: 'Zone 3' }
        ]
    });
    const customWb = customWindow.buildMasterDataTemplateWorkbook(true);
    const customHeaders = customWb.Sheets.Export.aoa[0];
    assert.equal(customHeaders.length, 89); // 84 + 5 cols for 3rd zone
    assert.equal(customHeaders.includes('Zone 1 Sales Price'), true);
    assert.equal(customHeaders.includes('Zone 2 Sales Price'), true);
    assert.equal(customHeaders.includes('Zone 3 Sales Price'), true);
    assert.equal(customHeaders.some(h => /^[=+\-@]/.test(h) || /O1:X1/i.test(h)), false);
});

test('importMasterDataTemplateRows expands Query result columns, computes Zone & legacy Exclude VAT, maps UPC Kho Trung Tam, and supports upsert/insert_only', () => {
    const { ctx, sheets } = createBackendHarness({
        'Query result': [
            ['Product ID', 'Product Name', 'Sales Tax Group Id', 'Zone 1 Sales Price', 'Zone 1 Sales Price Exclude Vat', 'Purchasing Status', 'Product Barcode'],
            ['SKU-EX-1', 'Old Name', 'VATIT8', 108000, 100000, 'Active', '8930001']
        ]
    });

    const schema = ctx.getMasterDataTemplateSchema('admin-token');
    const headers = Array.from(schema.headers);
    const makeRow = values => headers.map(h => Object.prototype.hasOwnProperty.call(values, h) ? values[h] : '');

    // Run 1: upsert -> strips both XP FO and MS D365 FO prefixes, updates SKU-EX-1, adds SKU-NEW-1 with Zone 1 & Zone 2 auto Exclude VAT
    const res1 = ctx.importMasterDataTemplateRows('admin-token', {
        headers,
        mode: 'upsert',
        syncExtendedConfig: true,
        rows: [
            makeRow({
                'Data System Name': 'XP FO',
                'Product ID': 'XP FO SKU-EX-1',
                'Product Name': 'Updated Name',
                'Zone 1 Sales Price': 216000,
                'UPC Kho Trung Tam': 'UPC-KTT-001',
                'Industry Sector': 'FMCG',
                'Cost Price': 140000,
                'VAS Account Stock': '1561'
            }),
            makeRow({
                'Data System Name': 'XP FO',
                'Product ID': 'MS D365 FO SKU-NEW-1',
                'Product Name': 'New Electronics Item',
                'Sales Tax Group Id': 'VAT10',
                'Zone 1 Sales Price': 1100000,
                'Zone 2 Sales Price': 1210000,
                'Product Barcode': '8930099',
                'Purchasing Status': 'Active',
                'Industry Sector': 'Electronics',
                'Serial / IMEI Tracking': 'TRUE',
                'Warranty Months': 12,
                'VAS Account Stock': '1561'
            })
        ]
    });

    assert.equal(res1.success, true, res1.message);
    assert.equal(res1.addedProducts, 1);
    assert.equal(res1.updatedProducts, 1);
    assert.ok(res1.addedColumnsCount > 0, 'Should expand Query result with new template columns');

    const qr = sheets.get('Query result');
    const qrHeaders = qr.rows[0];
    const idCol = qrHeaders.indexOf('Product ID');
    const nameCol = qrHeaders.indexOf('Product Name');
    const z1ExCol = qrHeaders.indexOf('Zone 1 Sales Price Exclude Vat');
    const z2ExCol = qrHeaders.indexOf('Zone 2 Sales Price Exclude Vat');
    const upcKttCol = qrHeaders.indexOf('UPC Kho Trung Tam');
    const serialCol = qrHeaders.indexOf('Serial / IMEI Tracking');
    assert.ok(serialCol > -1);
    assert.ok(upcKttCol > -1);

    const rowEx = qr.rows.find(r => r[idCol] === 'SKU-EX-1');
    assert.equal(rowEx[nameCol], 'Updated Name');
    assert.equal(rowEx[upcKttCol], 'UPC-KTT-001');
    assert.equal(rowEx[qrHeaders.indexOf('Product Barcode')], '8930001'); // blank cell preserved

    const rowNew = qr.rows.find(r => r[idCol] === 'SKU-NEW-1');
    assert.equal(rowNew[z1ExCol], 1000000); // auto-calculated 1100000 / 1.10
    assert.equal(rowNew[z2ExCol], 1100000); // auto-calculated 1210000 / 1.10
    assert.equal(rowNew[serialCol], 'TRUE');

    const cfgSheet = sheets.get('ReleasedProducts_Config');
    assert.ok(cfgSheet, 'ReleasedProducts_Config should be created/synced');
    const cfgHeaders = cfgSheet.rows[0];
    const cfgCostIdx = cfgHeaders.indexOf('CostPrice');
    assert.equal(cfgSheet.rows.some(r => r[0] === 'SKU-EX-1' && r[cfgCostIdx] === 140000), true);

    // Run 2: backward compatibility importing legacy Upc Cat Lai maps into existing UPC Kho Trung Tam without creating duplicate column
    const colCountBeforeLegacy = qr.rows[0].length;
    const resLegacy = ctx.importMasterDataTemplateRows('admin-token', {
        headers: ['Product ID', 'Product Name', 'Sales Tax Group Id', 'Hanoi Sales Price', 'Hanoi Sales Price Exclude Vat', 'Upc Cat Lai'],
        mode: 'upsert',
        syncExtendedConfig: false,
        rows: [
            ['SKU-EX-1', 'Updated Name', 'VATIT8', 216000, '', 'UPC-LEGACY-002']
        ]
    });
    assert.equal(resLegacy.success, true, resLegacy.message);
    assert.equal(rowEx[upcKttCol], 'UPC-LEGACY-002');
    assert.equal(qr.rows[0].includes('Upc Cat Lai'), false);
    assert.equal(qr.rows[0].length, colCountBeforeLegacy + 2); // only Hanoi Sales Price & Exclude Vat added, not duplicate Upc Cat Lai

    // Run 3: insert_only skips existing IDs
    const res2 = ctx.importMasterDataTemplateRows('admin-token', {
        headers,
        mode: 'insert_only',
        rows: [
            makeRow({ 'Product ID': 'SKU-NEW-1', 'Product Name': 'Should Be Skipped' })
        ]
    });
    assert.equal(res2.success, true);
    assert.equal(res2.skippedProducts, 1);
    assert.equal(res2.addedProducts, 0);
});

test('importMasterDataTemplateRows rejects non-admin callers and duplicate Product IDs before writing', () => {
    const { ctx, sheets } = createBackendHarness({
        'Query result': [
            ['Product ID', 'Product Name'],
            ['SKU-1', 'Original']
        ]
    });

    const denied = ctx.importMasterDataTemplateRows('staff-token', {
        headers: ['Product ID', 'Product Name'],
        rows: [['SKU-2', 'Denied']]
    });
    assert.equal(denied.success, false);
    assert.match(denied.message, /Admin hoặc Developer/);
    assert.equal(sheets.get('Query result').rows.length, 2);

    const dup = ctx.importMasterDataTemplateRows('admin-token', {
        headers: ['Product ID', 'Product Name'],
        rows: [['SKU-2', 'A'], ['SKU-2', 'B']]
    });
    assert.equal(dup.success, false);
    assert.match(dup.message, /trùng lặp/);
    assert.equal(sheets.get('Query result').rows.length, 2);
});

test('modal_released_products.html and modal_settings.html expose Master Data Template & Import UI hooks', () => {
    const modalRp = fs.readFileSync(path.join(root, 'modal_released_products.html'), 'utf8');
    const modalSettings = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');

    assert.match(modalRp, /id="rpBtnDownloadMasterTemplate"/);
    assert.match(modalRp, /id="rpBtnImportMasterData"/);
    assert.match(modalRp, /id="rpMasterDataImportModal"/);
    assert.match(modalRp, /id="rpMasterImportFile"/);
    assert.match(modalRp, /id="rpBtnExecuteMasterImport"/);

    assert.match(modalSettings, /id="btnDownloadMasterDataTemplateSettings"/);
    assert.match(modalSettings, /id="btnOpenMasterDataTemplateImportSettings"/);
});
