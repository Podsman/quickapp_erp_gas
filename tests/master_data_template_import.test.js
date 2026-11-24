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
    'Hanoi Sales Price', 'Hanoi Sales Price Exclude Vat', 'Hanoi Sales Currency Id',
    'Hanoi Sales Price Quantity', 'Hanoi Sales Unit Id',
    'Hcm Sales Price', 'Hcm Sales Price Exclude Vat', 'Hcm Sales Currency Id',
    'Hcm Sales Price Quantity', 'Hcm Sales Unit ID',
    'Category ID', 'Product Tracking Dimension Group ID', 'Category Name',
    'Category Name Level 1', 'Category Name Level 2', 'Category Name Level 3',
    'Category Name Level 4', 'Category Name Level 5', 'Category Name Level 6',
    'Category Name Level 7', 'Category Name Level 8', 'Category Name Level 9',
    'Net Weight', 'Vendor ID', 'Vendor Name', 'Vendor Group ID', 'Vendor Group Name',
    'Approved Vendor Check Method', 'Shelf Life', 'Guarantee Shelf Life',
    'Origin Country Region ID', 'Product Barcode', 'Purchasing Status',
    'Upc Supplier', 'Upc Cat Lai', 'Charges Import Tax', 'Local Or Foreign',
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

test('Master Data template includes exact 64 base D365 FO headers + 20 multi-industry ERP extension columns', () => {
    const { ctx } = createBackendHarness({});
    const schema = ctx.getMasterDataTemplateSchema('admin-token');
    assert.equal(schema.success, true);
    assert.equal(schema.baseHeaders.length, 64);
    assert.deepEqual(Array.from(schema.baseHeaders), EXPECTED_BASE_64);
    assert.equal(schema.extensionHeaders.length, 20);
    assert.equal(schema.headers.length, 84);

    // Client JS header list must match backend schema identically
    const jsRaw = fs.readFileSync(path.join(root, 'js_module_released_products.html'), 'utf8');
    const scriptContent = jsRaw.replace(/<\/?script>/g, '');
    const clientWindow = { addEventListener() {} };
    const clientSandbox = {
        window: clientWindow,
        document: {
            readyState: 'complete',
            addEventListener() {},
            getElementById: () => null,
            querySelectorAll: () => [],
            body: { appendChild() {}, removeChild() {} }
        },
        console,
        sessionStorage: { getItem: () => 'admin-token' },
        setTimeout: fn => fn(),
        clearTimeout() {},
        Blob: class {},
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }
    };
    vm.createContext(clientSandbox);
    vm.runInContext(scriptContent, clientSandbox);

    assert.deepEqual(Array.from(clientWindow.MASTER_DATA_TEMPLATE_BASE_HEADERS), EXPECTED_BASE_64);
    assert.deepEqual(Array.from(clientWindow.MASTER_DATA_TEMPLATE_HEADERS), Array.from(schema.headers));
});

test('buildMasterDataTemplateWorkbook builds 3 sheets (Export, Huong_Dan_Cot, Danh_Muc_Gia_Tri) with optional samples', () => {
    const jsRaw = fs.readFileSync(path.join(root, 'js_module_released_products.html'), 'utf8');
    const scriptContent = jsRaw.replace(/<\/?script>/g, '');

    const clientWindow = { addEventListener() {} };
    const fakeXlsx = {
        utils: {
            aoa_to_sheet(aoa) {
                return { aoa: aoa.map(r => [...r]) };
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

    const wbWithSamples = clientWindow.buildMasterDataTemplateWorkbook(true);
    assert.deepEqual(Array.from(wbWithSamples.SheetNames), ['Export', 'Huong_Dan_Cot', 'Danh_Muc_Gia_Tri']);
    assert.equal(wbWithSamples.Sheets.Export.aoa.length, 4); // 1 header + 3 multi-industry sample products
    assert.equal(wbWithSamples.Sheets.Export.aoa[0].length, 84);
    assert.equal(wbWithSamples.Sheets.Huong_Dan_Cot.aoa.length, 85); // 1 header + 84 descriptions

    const wbEmpty = clientWindow.buildMasterDataTemplateWorkbook(false);
    assert.equal(wbEmpty.Sheets.Export.aoa.length, 1);
});

test('importMasterDataTemplateRows expands Query result columns, computes Exclude VAT, syncs ReleasedProducts_Config, and supports upsert/insert_only', () => {
    const { ctx, sheets } = createBackendHarness({
        'Query result': [
            ['Product ID', 'Product Name', 'Sales Tax Group Id', 'Hanoi Sales Price', 'Hanoi Sales Price Exclude Vat', 'Purchasing Status', 'Product Barcode'],
            ['SKU-EX-1', 'Old Name', 'VATIT8', 108000, 100000, 'Active', '8930001']
        ]
    });

    const schema = ctx.getMasterDataTemplateSchema('admin-token');
    const headers = Array.from(schema.headers);
    const makeRow = values => headers.map(h => Object.prototype.hasOwnProperty.call(values, h) ? values[h] : '');

    // Run 1: upsert -> updates SKU-EX-1 (preserving non-overwritten Sales Tax Group Id / Barcode if blank) and adds SKU-NEW-1
    const res1 = ctx.importMasterDataTemplateRows('admin-token', {
        headers,
        mode: 'upsert',
        syncExtendedConfig: true,
        rows: [
            makeRow({
                'Product ID': 'SKU-EX-1',
                'Product Name': 'Updated Name',
                'Hanoi Sales Price': 216000,
                'Industry Sector': 'FMCG',
                'Cost Price': 140000,
                'VAS Account Stock': '1561'
            }),
            makeRow({
                'Product ID': 'SKU-NEW-1',
                'Product Name': 'New Electronics Item',
                'Sales Tax Group Id': 'VAT10',
                'Hanoi Sales Price': 1100000,
                'Hcm Sales Price': 1100000,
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
    const hnExCol = qrHeaders.indexOf('Hanoi Sales Price Exclude Vat');
    const serialCol = qrHeaders.indexOf('Serial / IMEI Tracking');
    assert.ok(serialCol > -1);

    const rowEx = qr.rows.find(r => r[idCol] === 'SKU-EX-1');
    assert.equal(rowEx[nameCol], 'Updated Name');
    assert.equal(rowEx[qrHeaders.indexOf('Product Barcode')], '8930001'); // blank cell preserved

    const rowNew = qr.rows.find(r => r[idCol] === 'SKU-NEW-1');
    assert.equal(rowNew[hnExCol], 1000000); // auto-calculated 1100000 / 1.10
    assert.equal(rowNew[serialCol], 'TRUE');

    const cfgSheet = sheets.get('ReleasedProducts_Config');
    assert.ok(cfgSheet, 'ReleasedProducts_Config should be created/synced');
    const cfgHeaders = cfgSheet.rows[0];
    const cfgCostIdx = cfgHeaders.indexOf('CostPrice');
    assert.equal(cfgSheet.rows.some(r => r[0] === 'SKU-EX-1' && r[cfgCostIdx] === 140000), true);

    // Run 2: insert_only skips existing IDs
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
