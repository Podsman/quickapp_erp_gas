const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockSheet {
    constructor(rows) {
        this.rows = rows.map(row => [...row]);
        this.writeCalls = [];
    }

    getLastRow() {
        return this.rows.length;
    }

    getLastColumn() {
        return Math.max(0, ...this.rows.map(row => row.length));
    }

    getName() {
        return 'Query result';
    }

    getRange(row, column, rowCount, columnCount) {
        return {
            getValues: () => Array.from({ length: rowCount }, (_, rowOffset) =>
                Array.from({ length: columnCount }, (_, columnOffset) =>
                    this.rows[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
                )
            ),
            setValues: values => {
                this.writeCalls.push({ row, column, values: values.map(value => [...value]) });
                values.forEach((value, rowOffset) => {
                    const targetRow = row - 1 + rowOffset;
                    if (!this.rows[targetRow]) this.rows[targetRow] = [];
                    value.forEach((cell, columnOffset) => {
                        this.rows[targetRow][column - 1 + columnOffset] = cell;
                    });
                });
            }
        };
    }
}

const targetHeaders = [
    'Product ID',
    'Hanoi Sales Price',
    'Hanoi Sales Price Exclude Vat',
    'Hcm Sales Price',
    'Hcm Sales Price Exclude Vat',
    'Purchasing Status',
    'Product Name',
    'Extra'
];

function createContext(rows) {
    const sheet = new MockSheet(rows);
    const spreadsheet = {
        getSheetByName: name => name === 'Query result' ? sheet : null,
        getSheets: () => [sheet]
    };
    const context = {
        console,
        Logger: { log() {} },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
        quickappTenantModeEnabled_: () => false,
        getPurchaseSpreadsheet_: () => spreadsheet,
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        LockService: {
            getScriptLock: () => ({
                tryLock: () => true,
                releaseLock() {}
            })
        },
        getPurchaseActor_: (token, allowedRoles) => {
            if (token === 'admin-session-token') {
                return { actor: { username: 'Admin', role: 'admin', store: 'ALL' } };
            }
            if (token === 'staff-session-token') {
                if (Array.isArray(allowedRoles) && !allowedRoles.includes('staff')) {
                    return { error: { code: 'FORBIDDEN', message: 'Không đủ quyền truy cập.' } };
                }
                return { actor: { username: 'staff', role: 'staff', store: 'RGS' } };
            }
            return { error: { code: 'UNAUTHENTICATED', message: 'Phiên đăng nhập không hợp lệ.' } };
        }
    };
    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(source, context);
    return { context, sheet };
}

test('Master Data update skips unchanged products without writing', () => {
    const { context, sheet } = createContext([
        targetHeaders,
        ['SKU-1', 100, 90, 200, 180, 'Active', 'Soap', 'keep']
    ]);

    const result = context.updateMasterDataPriceStatus('admin-session-token', {
        sourceHeaders: targetHeaders,
        updates: [['SKU-1', '100', 90, 200, 180, 'Active']],
        newProducts: []
    });

    assert.equal(result.success, true);
    assert.equal(result.updatedProducts, 0);
    assert.equal(result.unchangedProducts, 1);
    assert.equal(sheet.writeCalls.length, 0);
});

test('Master Data update writes only changed fields and preserves blank inputs', () => {
    const { context, sheet } = createContext([
        targetHeaders,
        ['SKU-1', 100, 90, 200, 180, 'Active', 'Soap', 'keep'],
        ['SKU-2', 120, 110, 220, 210, 'Active', 'Shampoo', 'keep']
    ]);

    const result = context.updateMasterDataPriceStatus('admin-session-token', {
        sourceHeaders: targetHeaders,
        updates: [
            ['SKU-1', 110, '', 210, '', 'Discontinued'],
            ['SKU-2', 120, 110, 220, 210, '']
        ],
        newProducts: []
    });

    assert.equal(result.success, true);
    assert.equal(result.updatedProducts, 1);
    assert.equal(result.updatedFields, 3);
    assert.equal(result.unchangedProducts, 1);
    assert.deepEqual(sheet.rows[1], ['SKU-1', 110, 90, 210, 180, 'Discontinued', 'Soap', 'keep']);
    assert.equal(sheet.rows[2][5], 'Active');
    assert.deepEqual(sheet.writeCalls.map(call => call.column), [2, 4, 6]);
});

test('new Master Data products append at the bottom with fields mapped by header', () => {
    const { context, sheet } = createContext([
        targetHeaders,
        ['SKU-1', 100, 90, 200, 180, 'Active', 'Existing', 'keep']
    ]);
    const sourceHeaders = [
        'Purchasing Status',
        'Product Name',
        'Product ID',
        'Hcm Sales Price',
        'Hanoi Sales Price',
        'Hcm Sales Price Exclude Vat',
        'Hanoi Sales Price Exclude Vat'
    ];

    const result = context.updateMasterDataPriceStatus('admin-session-token', {
        sourceHeaders,
        updates: [],
        newProducts: [['SKU-2', ['Active', 'New Soap', 'SKU-2', 220, 120, 200, 100]]]
    });

    assert.equal(result.success, true);
    assert.equal(result.addedProducts, 1);
    assert.deepEqual(sheet.rows[2], ['SKU-2', 120, 100, 220, 200, 'Active', 'New Soap', '']);
    assert.equal(sheet.writeCalls.at(-1).row, 3);
});

test('invalid duplicate product IDs fail before any Master Data writes', () => {
    const { context, sheet } = createContext([
        targetHeaders,
        ['SKU-1', 100, 90, 200, 180, 'Active', 'Soap', 'keep']
    ]);

    const result = context.updateMasterDataPriceStatus('admin-session-token', {
        sourceHeaders: targetHeaders,
        updates: [
            ['SKU-1', 110, 90, 200, 180, 'Active'],
            ['SKU-1', 120, 90, 200, 180, 'Active']
        ],
        newProducts: []
    });

    assert.equal(result.success, false);
    assert.match(result.message, /Product ID bị trùng/);
    assert.equal(sheet.writeCalls.length, 0);
    assert.equal(sheet.rows[1][1], 100);
});

test('Master Data update rejects users without Admin or Developer access', () => {
    const { context, sheet } = createContext([
        targetHeaders,
        ['SKU-1', 100, 90, 200, 180, 'Active', 'Soap', 'keep']
    ]);

    const result = context.updateMasterDataPriceStatus('staff-session-token', {
        sourceHeaders: targetHeaders,
        updates: [['SKU-1', 110, 90, 200, 180, 'Active']],
        newProducts: []
    });

    assert.equal(result.success, false);
    assert.match(result.message, /Admin hoặc Developer/);
    assert.equal(sheet.writeCalls.length, 0);
});

test('Master Data settings expose a guarded XLSX upload action', () => {
    const modal = fs.readFileSync(path.join(__dirname, '..', 'modal_settings.html'), 'utf8');
    const module = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');

    assert.match(modal, /id="masterDataUpdateFile" type="file" accept="\.xlsx"/);
    assert.match(modal, /id="btnMasterDataUpdate"/);
    assert.match(module, /window\.handleMasterDataUpdateFileSelect = handleMasterDataUpdateFileSelect/);
    assert.match(module, /window\.startMasterDataUpdate = startMasterDataUpdate/);
    assert.match(module, /\.updateMasterDataPriceStatus\(sessionToken, payload\)/);
});
