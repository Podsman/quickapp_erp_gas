const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockSheet {
    constructor(headers, rows) {
        this.values = [headers, ...rows];
    }

    getLastColumn() {
        return Math.max(0, ...this.values.map(row => row.length));
    }

    getLastRow() {
        return this.values.length;
    }

    getRange(row, column, numRows, numColumns) {
        return {
            getValues: () => Array.from({ length: numRows }, (_, rowOffset) =>
                Array.from({ length: numColumns }, (_, columnOffset) =>
                    this.values[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
                )
            )
        };
    }
}

function createContext(sheet, partnerSheet) {
    const context = {
        getMasterSpreadsheet() {
            return {
                getSheetByName(name) {
                    return name === 'Query result' ? sheet : null;
                }
            };
        },
        partnersEnsureSheet_() {
            return partnerSheet || null;
        },
        getMasterDataSheet_() {
            return sheet;
        }
    };
    vm.createContext(context);
    vm.runInContext(
        fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'),
        context
    );
    return context;
}

test('reads header-mapped vendors and removes duplicates and placeholder rows', () => {
    const sheet = new MockSheet(
        ['Product ID', ' Vendor ID ', 'Vendor Name'],
        [
            ['ITEM-1', 'AFF 01', 'Cty TNHH Thực Phẩm Ăn Nam'],
            ['ITEM-2', 'AFF 01', 'Cty TNHH Thực Phẩm Ăn Nam'],
            ['ITEM-3', 'UNDEFINED', 'Undefined'],
            ['ITEM-4', '', ''],
            ['ITEM-5', 'LS0072', 'Cty TNHH TM DV Việt Thành Hưng']
        ]
    );
    const result = createContext(sheet).purchaseGetVendorMasterData();

    assert.equal(result.success, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [
        { id: 'AFF 01', code: 'AFF 01', name: 'Cty TNHH Thực Phẩm Ăn Nam', group: 'Nhà cung cấp (Query result)' },
        { id: 'LS0072', code: 'LS0072', name: 'Cty TNHH TM DV Việt Thành Hưng', group: 'Nhà cung cấp (Query result)' }
    ]);
});

test('uses AL and AM when Query result does not include vendor headers', () => {
    const headers = Array(39).fill('');
    headers[0] = 'Product ID';
    const row = Array(39).fill('');
    row[37] = 'LS1645';
    row[38] = 'Công Ty Cổ Phần Phúc Long Heritage';
    const result = createContext(new MockSheet(headers, [row])).purchaseGetVendorMasterData();

    assert.equal(result.success, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [
        { id: 'LS1645', code: 'LS1645', name: 'Công Ty Cổ Phần Phúc Long Heritage', group: 'Nhà cung cấp (Query result)' }
    ]);
});

test('reads vendors only from Query result even when a Partners sheet has other vendors', () => {
    const queryResult = new MockSheet(
        ['Vendor ID', 'Vendor Name'],
        [['AFF 01', 'Vendor from Query result']]
    );
    const partners = new MockSheet(
        ['PartnerCode', 'PartnerName', 'PartnerType', 'Status'],
        [['PARTNER-01', 'Vendor from Partners', 'NCC', 'ACTIVE']]
    );
    const result = createContext(queryResult, partners).purchaseGetVendorMasterData();

    assert.equal(result.success, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data)), [
        { id: 'AFF 01', code: 'AFF 01', name: 'Vendor from Query result', group: 'Nhà cung cấp (Query result)' }
    ]);
});

test('returns an explicit failure when required vendor columns cannot be found', () => {
    const result = createContext(new MockSheet(['Product ID'], [['ITEM-1']]))
        .purchaseGetVendorMasterData();

    assert.equal(result.success, false);
    assert.equal(result.code, 'MASTER_VENDOR_READ_FAILED');
    assert.match(result.message, /Vendor ID\/Vendor Name/);
});

test('does not fall back to another master-data sheet when Query result is missing', () => {
    const result = createContext(null).purchaseGetVendorMasterData();

    assert.equal(result.success, false);
    assert.equal(result.code, 'MASTER_VENDOR_READ_FAILED');
    assert.match(result.message, /Query result/);
});
