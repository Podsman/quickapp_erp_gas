const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockRange {
    constructor(sheet, row, column, numRows = 1, numColumns = 1) {
        this.sheet = sheet;
        this.row = row;
        this.column = column;
        this.numRows = numRows;
        this.numColumns = numColumns;
    }

    getValues() {
        return Array.from({ length: this.numRows }, (_, rowOffset) =>
            Array.from({ length: this.numColumns }, (_, columnOffset) =>
                this.sheet.values[this.row - 1 + rowOffset]?.[this.column - 1 + columnOffset] ?? ''
            )
        );
    }

    getValue() {
        return this.getValues()[0][0];
    }

    setValues(values) {
        values.forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
    }

    setValue(value) {
        this.setValues([[value]]);
    }
}

class MockSheet {
    constructor(name) {
        this.name = name;
        this.values = [];
    }

    getName() { return this.name; }
    getLastRow() { return this.values.length; }
    getLastColumn() { return Math.max(0, ...this.values.map(row => row.length)); }
    getRange(row, column, numRows, numColumns) {
        return new MockRange(this, row, column, numRows, numColumns);
    }
    getDataRange() {
        return new MockRange(this, 1, 1, this.getLastRow(), this.getLastColumn());
    }
    appendRow(row) { this.values.push(row.slice()); }
    deleteRow(rowPosition) {
        if (rowPosition >= 1 && rowPosition <= this.values.length) {
            this.values.splice(rowPosition - 1, 1);
        }
    }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
    }

    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
        const sheet = new MockSheet(name);
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createHarness() {
    const spreadsheet = new MockSpreadsheet();
    const cache = new Map();
    let uuid = 0;

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        RegExp,
        isFinite,
        VN_TIMEZONE: 'GMT+7',
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_algorithm, value) {
                return Array.from(crypto.createHash('sha256').update(String(value)).digest());
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() {
                uuid++;
                return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`;
            },
            formatDate(date, _timezone, format) {
                if (format === 'yyyy-MM-dd') {
                    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
                }
                return date.toISOString();
            }
        },
        CacheService: {
            getScriptCache() {
                return {
                    put(key, value) { cache.set(key, value); },
                    get(key) { return cache.get(key) || null; },
                    remove(key) { cache.delete(key); }
                };
            }
        },
        LockService: {
            getScriptLock() { return { waitLock() {}, releaseLock() {} }; }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; }
        },
        getPurchaseSpreadsheet_() { return spreadsheet; }
    };

    const rootDir = path.resolve(__dirname, '..');
    const partnersBackend = fs.readFileSync(path.join(rootDir, 'partners_backend.gs'), 'utf8');
    const warehouseBackend = fs.readFileSync(path.join(rootDir, 'warehouse_voucher_backend.gs'), 'utf8');
    const purchaseBackend = fs.readFileSync(path.join(rootDir, 'purchase_backend.gs'), 'utf8');

    vm.createContext(context);
    vm.runInContext(partnersBackend, context);
    vm.runInContext(warehouseBackend, context);
    vm.runInContext(purchaseBackend, context);

    return { context, spreadsheet };
}

function savePartner(context, payload) {
    const result = context.partnersSaveMasterData('mock-token', payload);
    assert.equal(result.success, true, result.message);
    return result.data;
}

test('partnersEnsureSheet_ creates Partners sheet with standard headers and no sample records', () => {
    const { context, spreadsheet } = createHarness();
    const sheet = context.partnersEnsureSheet_(true);
    assert.ok(sheet, 'Partners sheet should be created');
    assert.equal(sheet.getName(), 'Partners');
    assert.equal(sheet.values[0][0], 'SchemaVersion');
    assert.equal(sheet.values[0][1], 'PartnerCode');
    assert.equal(sheet.values[0][2], 'PartnerName');
    assert.equal(sheet.values[0][3], 'PartnerType');

    assert.deepEqual(sheet.values.slice(1), [], 'New partner sheets should not contain sample business data');
});

test('partnersGetMasterData returns partners and filters by NCC / KHACH_HANG / ALL', () => {
    const { context } = createHarness();
    savePartner(context, { name: 'Test supplier one', type: 'NCC' });
    savePartner(context, { name: 'Test supplier two', type: 'NCC' });
    savePartner(context, { name: 'Test customer one', type: 'KHACH_HANG' });
    savePartner(context, { name: 'Test customer and supplier', type: 'CA_HAI' });

    const allRes = context.partnersGetMasterData('mock-token', 'ALL');
    assert.equal(allRes.success, true);
    assert.equal(allRes.data.length, 4);

    const nccRes = context.partnersGetMasterData('mock-token', 'NCC');
    assert.equal(nccRes.success, true);
    assert.equal(nccRes.data.length, 3);
    nccRes.data.forEach(p => assert.ok(p.type === 'NCC' || p.type === 'CA_HAI'));

    const khRes = context.partnersGetMasterData('mock-token', 'KHACH_HANG');
    assert.equal(khRes.success, true);
    assert.equal(khRes.data.length, 2);
    khRes.data.forEach(p => assert.ok(p.type === 'KHACH_HANG' || p.type === 'CA_HAI'));
});

test('partnersSaveMasterData adds a new partner and updates an existing partner', () => {
    const { context, spreadsheet } = createHarness();
    
    // Add new supplier
    const newPartner = {
        name: 'Công ty TNHH Sữa Tươi Đà Lạt (Dalat Milk)',
        type: 'NCC',
        group: 'Bơ sữa tươi',
        taxId: '5800456789',
        contactPerson: 'Anh Hoàng Minh',
        phone: '02633888999',
        address: 'Đơn Dương, Lâm Đồng'
    };
    const addRes = context.partnersSaveMasterData('mock-token', newPartner);
    assert.equal(addRes.success, true);
    assert.ok(addRes.data.code.startsWith('NCC'));
    const savedCode = addRes.data.code;

    // Verify it can be retrieved
    const listRes = context.partnersGetMasterData('mock-token', 'NCC');
    const dalat = listRes.data.find(p => p.code === savedCode);
    assert.ok(dalat);
    assert.equal(dalat.name, newPartner.name);
    assert.equal(dalat.taxId, '5800456789');

    // Update existing partner
    const updateRes = context.partnersSaveMasterData('mock-token', {
        code: savedCode,
        name: 'Công ty CP Sữa Tươi Đà Lạt - CN Sài Gòn',
        type: 'NCC',
        taxId: '5800456789'
    });
    assert.equal(updateRes.success, true);
    const updated = context.partnersGetMasterData('mock-token', 'NCC').data.find(p => p.code === savedCode);
    assert.equal(updated.name, 'Công ty CP Sữa Tươi Đà Lạt - CN Sài Gòn');
});

test('partnersDeleteMasterData soft-deletes partner by marking INACTIVE', () => {
    const { context } = createHarness();
    const partner = savePartner(context, { name: 'Temporary supplier', type: 'NCC' });
    const delRes = context.partnersDeleteMasterData('mock-token', partner.code);
    assert.equal(delRes.success, true);

    const sheet = context.partnersEnsureSheet_(false);
    const partnerRow = sheet.values.find(r => r[1] === partner.code);
    assert.equal(partnerRow[17], 'INACTIVE'); // Status column
});

test('warehouseNormalizeDateString_ normalizes MM/DD/YYYY, DD/MM/YYYY, and YYYY-MM-DD cleanly', () => {
    const { context } = createHarness();
    // Reference image test case: 10/25/2026
    assert.equal(context.warehouseNormalizeDateString_('10/25/2026'), '2026-10-25');
    // DD/MM/YYYY
    assert.equal(context.warehouseNormalizeDateString_('25/10/2026'), '2026-10-25');
    // Standard YYYY-MM-DD
    assert.equal(context.warehouseNormalizeDateString_('2026-10-25'), '2026-10-25');
    // YYYY/MM/DD
    assert.equal(context.warehouseNormalizeDateString_('2026/10/25'), '2026-10-25');
    // Invalid
    assert.equal(context.warehouseNormalizeDateString_('invalid-date'), '');
});

test('purchaseGetVendorMasterData requires Query result instead of sample Partners rows', () => {
    const { context } = createHarness();
    savePartner(context, { name: 'Sample-only supplier', type: 'NCC' });
    const res = context.purchaseGetVendorMasterData();
    assert.equal(res.success, false);
    assert.equal(res.code, 'MASTER_VENDOR_READ_FAILED');
    assert.match(res.message, /Query result/);
});

test('modal_warehouse.html and js_module_warehouse.html contain Partner CSDL elements and handlers', () => {
    const rootDir = path.resolve(__dirname, '..');
    const modalHtml = fs.readFileSync(path.join(rootDir, 'modal_warehouse.html'), 'utf8');
    const jsHtml = fs.readFileSync(path.join(rootDir, 'js_module_warehouse.html'), 'utf8');

    // UI elements
    assert.match(modalHtml, /voucherPartnerCodeDatalist/);
    assert.match(modalHtml, /voucherPartnerNameDatalist/);
    assert.match(modalHtml, /openPartnerSelectModal/);
    assert.match(modalHtml, /openQuickAddPartnerModal/);
    assert.match(modalHtml, /id="partnerSelectModal"/);
    assert.match(modalHtml, /id="quickAddPartnerModal"/);

    // JS handlers & exports
    assert.match(jsHtml, /window\.loadPartnersMasterData\s*=\s*loadPartnersMasterData/);
    assert.match(jsHtml, /window\.openPartnerSelectModal\s*=\s*openPartnerSelectModal/);
    assert.match(jsHtml, /window\.selectPartnerForVoucher\s*=\s*selectPartnerForVoucher/);
    assert.match(jsHtml, /window\.submitQuickAddPartner\s*=\s*submitQuickAddPartner/);
    assert.match(jsHtml, /window\.formatWarehouseDateToYMD\s*=\s*formatWarehouseDateToYMD/);
});
