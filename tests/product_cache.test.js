const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockSheet {
    constructor(name, rows) {
        this.name = name;
        this.rows = rows;
    }
    getLastRow() { return this.rows.length; }
    getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
    getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
    getRange(row, column, rowCount, columnCount) {
        return {
            getValues: () => Array.from({ length: rowCount }, (_, rowOffset) =>
                Array.from({ length: columnCount }, (_, columnOffset) =>
                    this.rows[row - 1 + rowOffset]?.[column - 1 + columnOffset] ?? ''
                )
            )
        };
    }
}

function createContext(productRows, mappingRows) {
    const productSheet = new MockSheet('Query result', productRows);
    const mappingSheet = mappingRows ? new MockSheet('Config_ColumnMapping', mappingRows) : null;
    const spreadsheet = {
        getId: () => 'test-spreadsheet',
        getSheetByName: name => name === 'Query result'
            ? productSheet
            : name === 'Config_ColumnMapping' ? mappingSheet : null,
        getSheets: () => mappingSheet ? [productSheet, mappingSheet] : [productSheet]
    };
    const context = {
        console,
        Logger: { log() {} },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        getPurchaseSpreadsheet_: () => spreadsheet,
        quickappActivationHasActiveBinding_: () => true
    };
    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(source, context);
    return context;
}

test('product data cache is denied unless the WebID is activated', () => {
    const context = createContext([['Product Name English', 'Product ID'], ['Test product', 'SKU-1']]);
    context.quickappActivationHasActiveBinding_ = () => false;
    assert.throws(() => context.getAllDataForCache(`WEB-${'b'.repeat(16)}`), /ACTIVATION_REQUIRED/);
});

test('product cache includes every non-Cancel code beyond the former limit', () => {
    const rows = [['Product Name English', 'Product ID', 'Purchasing Status']];
    for (let index = 0; index < 16502; index++) {
        const status = index === 10 ? 'Cancel' : index === 11 ? 'Discontinued' : 'Active';
        rows.push([`Product ${index}`, `SKU-${index}`, status]);
    }

    const products = createContext(rows).getAllDataForCache();
    assert.equal(products.length, 16501);
    assert.equal(products.at(-1).i, 'SKU-16501');
    assert.equal(products.some(product => product.i === 'SKU-10'), false);
    assert.equal(products.some(product => product.i === 'SKU-11'), true);
});

test('login options return only active usernames', () => {
    const rows = [['Product Name English', 'Product ID', 'Purchasing Status']];
    const context = createContext(rows);
    const users = [
        ['active.user', 'secret-hash', 'manager', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Active'],
        ['disabled.user', 'secret-hash', 'staff', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Disabled'],
        ['', 'secret-hash', 'staff', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Active']
    ];
    const userSheet = new MockSheet('Users', [['Username'], ...users]);
    const spreadsheet = context.getPurchaseSpreadsheet_();
    spreadsheet.getSheetByName = name => name === 'Users' ? userSheet : name === 'Query result' ? spreadsheet.getSheets()[0] : null;

    assert.deepEqual(Array.from(context.getLoginUserOptions()), ['active.user']);
});

test('product cache exposes all eight category levels from Query result', () => {
    const headers = ['Product Name English', 'Product ID', 'Purchasing Status'];
    const productRow = ['Test product', 'SKU-CATEGORY', 'Active'];
    for (let level = 1; level <= 8; level++) {
        headers.push(`Category Name Level ${level}`);
        productRow.push(`${level} - CATEGORY ${level}`);
    }

    const [product] = createContext([headers, productRow]).getAllDataForCache();
    for (let level = 1; level <= 8; level++) {
        assert.equal(product[`c${level}`], `${level} - CATEGORY ${level}`);
    }
});

test('product cache uses saved Query result column mappings for supplier and every category level', () => {
    const headers = ['Product Name English', 'Product ID', 'Supplier Code', 'Supplier Display Name'];
    const productRow = ['Existing product', 'SKU-OLD', 'VENDOR-01', 'Vendor One'];
    const mappingRows = [['Key', 'Header Name']];

    for (let level = 1; level <= 8; level++) {
        headers.push(`Custom Category ${level}`);
        productRow.push(`${level} - EXISTING CATEGORY ${level}`);
        mappingRows.push([`cat${level}`, `Custom Category ${level}`]);
    }
    mappingRows.push(['vendorId', 'Supplier Code'], ['vendorName', 'Supplier Display Name']);

    const [product] = createContext([headers, productRow], mappingRows).getAllDataForCache();
    assert.equal(product.vid, 'VENDOR-01');
    assert.equal(product.vname, 'Vendor One');
    for (let level = 1; level <= 8; level++) {
        assert.equal(product[`c${level}`], `${level} - EXISTING CATEGORY ${level}`);
    }
});

test('product cache recognizes Vietnamese supplier headers without a saved mapping', () => {
    const [product] = createContext([
        ['Product Name English', 'Product ID', 'Mã nhà cung cấp', 'Tên nhà cung cấp'],
        ['Existing product', 'SKU-VN', 'NCC-01', 'Nhà cung cấp Một']
    ]).getAllDataForCache();

    assert.equal(product.vid, 'NCC-01');
    assert.equal(product.vname, 'Nhà cung cấp Một');
});
