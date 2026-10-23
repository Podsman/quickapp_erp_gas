const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadWarehouseApi() {
    const context = {
        SpreadsheetApp: {
            getActiveSpreadsheet() {
                return { getId() { return 'mock-spreadsheet'; } };
            }
        },
        Logger: { log() {} },
        purchaseRequireActor_() { return { username: 'test-user' }; },
        purchaseResult_(success, code, message) { return { success, code, message }; }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    return context;
}

function loadWarehouseApiWithLog(rows) {
    const sheet = {
        rows,
        getDataRange() {
            return { getValues: () => this.rows };
        },
        getRange(row, column) {
            return {
                setValue(value) {
                    sheet.rows[row - 1][column - 1] = value;
                }
            };
        }
    };
    const api = loadWarehouseApi();
    api.LockService = {
        getScriptLock() {
            return { waitLock() {}, releaseLock() {} };
        }
    };
    api.getPurchaseSpreadsheet_ = () => ({
        getSheetByName(name) {
            return name === 'WarehouseLog' ? sheet : null;
        }
    });
    api.warehouseResolveAuthorizedBranch_ = () => ({ code: 'S01' });
    api.purchaseRequireActor_ = () => ({ username: 'test-manager', role: 'manager' });
    api.purchaseValidateDate_ = () => true;
    return { api, sheet };
}

function warehouseExportRow(voucherId, status) {
    const row = Array(14).fill('');
    row[1] = 'EXPORT';
    row[2] = 'ITEM-1';
    row[5] = 3;
    row[7] = 'S01';
    row[8] = 'Customer One';
    row[10] = '2026-10-23';
    row[11] = status;
    row[13] = voucherId;
    return row;
}

test('legacy warehouse and stocktake write APIs require the voucher workflow', () => {
    const api = loadWarehouseApi();
    const token = 'session-token';
    for (const action of ['IMPORT', 'EXPORT', 'RETURN', 'TRANSFER', 'ADJUSTMENT']) {
        const result = api.processWarehouseAction_Dyn(token, {
            action,
            voucherNumber: 'LEGACY-001',
            items: [{ code: 'ITEM-1', name: 'Item One', quantity: 1 }]
        });
        assert.equal(result.success, false);
        assert.equal(result.code, 'WORKFLOW_REQUIRED');
    }
    assert.equal(api.handleWarehouseTransaction(token, {
        action: 'TRANSFER',
        branch: 'S01',
        items: [{ code: 'ITEM-1', name: 'Item One', quantity: 1 }]
    }).code, 'WORKFLOW_REQUIRED');
    assert.equal(api.performStockAdjustment(token, {}).code, 'WORKFLOW_REQUIRED');
    assert.equal(api.saveStockTakeResult(token, {}).code, 'WORKFLOW_REQUIRED');
    assert.equal(api.processStockTake(token, {}).code, 'WORKFLOW_REQUIRED');
});

test('legacy order status API does not mutate voucher-linked ledger rows', () => {
    const { api, sheet } = loadWarehouseApiWithLog([
        Array(14).fill('Header'),
        warehouseExportRow('VOUCHER-1', 'PENDING'),
        warehouseExportRow('', 'PENDING')
    ]);

    const result = api.updateOrderStatus('session-token', {
        branch: 'S01',
        date: '2026-10-23',
        customer: 'Customer One',
        status: 'DONE'
    });

    assert.equal(result.success, true);
    assert.equal(sheet.rows[1][11], 'PENDING');
    assert.equal(sheet.rows[2][11], 'DONE');
});

test('legacy export completion API does not mutate voucher-linked ledger rows', () => {
    const { api, sheet } = loadWarehouseApiWithLog([
        Array(14).fill('Header'),
        warehouseExportRow('VOUCHER-1', 'PENDING')
    ]);

    const result = api.completeExportTransaction('session-token', 'ITEM-1', 3, 'S01');

    assert.equal(result.success, false);
    assert.equal(sheet.rows[1][11], 'PENDING');
});

test('legacy delivery-date API leaves voucher-linked ledger rows immutable', () => {
    const { api, sheet } = loadWarehouseApiWithLog([
        Array(14).fill('Header'),
        warehouseExportRow('VOUCHER-1', 'PENDING'),
        warehouseExportRow('', 'PENDING')
    ]);

    const result = api.updateOrderDeliveryDate('session-token', {
        customer: 'Customer One',
        oldDate: '2026-10-23',
        newDate: '2026-10-24',
        storeCode: 'S01'
    });

    assert.equal(result.success, true);
    assert.equal(sheet.rows[1][10], '2026-10-23');
    assert.equal(sheet.rows[2][10], '2026-10-24');
});

test('simple inventory includes posted transfers and preserves legacy export calculations', () => {
    const importRow = warehouseExportRow('', 'DONE');
    importRow[1] = 'IMPORT';
    importRow[5] = 10;
    const pendingExport = warehouseExportRow('', 'PENDING');
    pendingExport[5] = 2;
    const pendingTransferOut = warehouseExportRow('VOUCHER-2', 'PENDING');
    pendingTransferOut[1] = 'TRANSFER_OUT';
    pendingTransferOut[5] = 3;
    const postedTransferOut = warehouseExportRow('VOUCHER-3', 'DONE');
    postedTransferOut[1] = 'TRANSFER_OUT';
    postedTransferOut[5] = 1;
    const postedTransferIn = warehouseExportRow('VOUCHER-4', 'DONE');
    postedTransferIn[1] = 'TRANSFER_IN';
    postedTransferIn[5] = 4;
    const { api } = loadWarehouseApiWithLog([
        Array(14).fill('Header'),
        importRow,
        pendingExport,
        pendingTransferOut,
        postedTransferOut,
        postedTransferIn
    ]);

    const inventory = api.getSimpleInventoryFromLog('session-token', 'S01');

    assert.equal(inventory.length, 1);
    assert.equal(inventory[0].qty, 11);
});
