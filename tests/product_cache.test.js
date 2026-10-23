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

function createContext(productRows) {
    const productSheet = new MockSheet('Query result', productRows);
    const spreadsheet = {
        getId: () => 'test-spreadsheet',
        getSheetByName: name => name === 'Query result' ? productSheet : null,
        getSheets: () => [productSheet]
    };
    const context = {
        console,
        Logger: { log() {} },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        getPurchaseSpreadsheet_: () => spreadsheet
    };
    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(source, context);
    return context;
}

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
