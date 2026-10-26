const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockRange {
    constructor(sheet, row, column, rowCount, columnCount) {
        this.sheet = sheet;
        this.row = row;
        this.column = column;
        this.rowCount = rowCount;
        this.columnCount = columnCount;
    }
    getValues() {
        return Array.from({ length: this.rowCount }, (_, r) =>
            Array.from({ length: this.columnCount }, (_, c) =>
                this.sheet.rows[this.row - 1 + r]?.[this.column - 1 + c] ?? ''
            )
        );
    }
    setFontWeight() { return this; }
    setBackground() { return this; }
    setValues(values) {
        values.forEach((row, r) => {
            const targetRow = this.row - 1 + r;
            if (!this.sheet.rows[targetRow]) this.sheet.rows[targetRow] = [];
            row.forEach((value, c) => {
                this.sheet.rows[targetRow][this.column - 1 + c] = value;
            });
        });
    }
    setValue(value) { this.setValues([[value]]); }
    setNumberFormat() {}
}

class MockSheet {
    constructor(name) { this.name = name; this.rows = []; }
    getLastRow() { return this.rows.length; }
    getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
    getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
    getRange(row, column, rowCount = 1, columnCount = 1) {
        return new MockRange(this, row, column, rowCount, columnCount);
    }
    appendRow(row) { this.rows.push(row.slice()); }
    deleteRow(row) { this.rows.splice(row - 1, 1); }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array(37).fill('Column'));
        this.addUser('administrator', 'admin', '', 'ALL', 'SecureAdminPass!123');
        this.addUser('worker', 'staff', 'RGSTBP', 'RGSTBP', 'legacyPassword');
        const warehouses = this.insertSheet('Config_Warehouse');
        warehouses.appendRow(['Store Name', 'Dept', 'Warehouse', 'Site']);
        warehouses.appendRow(['Branch One', 'RGSTBP', 'WH-01', 'SITE-01']);
        warehouses.appendRow(['Branch Two', 'RGSHN', 'WH-02', 'SITE-02']);
    }
    addUser(username, role, store, allowedStores, password) {
        const row = Array(37).fill('');
        row[0] = username;
        row[1] = password;
        row[2] = role;
        row[4] = store;
        row[7] = username;
        row[14] = 'Đang sử dụng';
        row[36] = allowedStores;
        this.getSheetByName('Users').appendRow(row);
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
        Buffer,
        Logger: { log() {} },
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_algorithm, value) {
                const buf = Array.isArray(value) ? Buffer.from(value) : Buffer.from(String(value), 'utf8');
                return Array.from(crypto.createHash('sha256').update(buf).digest()).map(b => (b > 127 ? b - 256 : b));
            },
            computeHmacSha256Signature(value, key, charset) {
                if (Array.isArray(value) && (typeof key === 'string' || charset !== undefined)) {
                    throw new Error('Exception: Tham số (number[],String,Utilities.Charset) không khớp với chữ ký của phương thức dành cho Utilities.computeHmacSha256Signature.');
                }
                if (Array.isArray(value) && value.some(b => b < -128 || b > 127)) {
                    throw new Error('Exception: Cannot convert unsigned byte > 127 to Java Byte.');
                }
                if (Array.isArray(key) && key.some(b => b < -128 || b > 127)) {
                    throw new Error('Exception: Cannot convert unsigned key byte > 127 to Java Byte.');
                }
                const keyBuf = Array.isArray(key) ? Buffer.from(key) : Buffer.from(String(key), 'utf8');
                const valBuf = Array.isArray(value) ? Buffer.from(value) : Buffer.from(String(value), 'utf8');
                return Array.from(crypto.createHmac('sha256', keyBuf).update(valBuf).digest()).map(b => (b > 127 ? b - 256 : b));
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() { uuid++; return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
            formatDate(date) { return date.toISOString(); }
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
            getActiveSpreadsheet() { return spreadsheet; },
            flush() {}
        },
        Session: { getScriptTimeZone() { return 'GMT+7'; } }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    return { context, spreadsheet };
}

test('login upgrades a valid legacy password and rejects disabled accounts', () => {
    const { context, spreadsheet } = createHarness();
    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, true);
    assert.match(spreadsheet.getSheetByName('Users').rows[2][1], /^pbkdf2-sha256\$/);
    spreadsheet.getSheetByName('Users').rows[2][14] = 'Đã khóa';
    assert.equal(context.loginUser('worker', 'legacyPassword').success, false);
});

test('password changes require the active account password and persist a hash', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('administrator');
    const result = context.changePassword('administrator', 'SecureAdminPass!123', 'SecureAdminPass!456', token);
    assert.equal(result.success, true);
    assert.match(spreadsheet.getSheetByName('Users').rows[1][1], /^pbkdf2-sha256\$/);
    const updatedLogin = context.loginUser('administrator', 'SecureAdminPass!456');
    assert.equal(updatedLogin.success, true, JSON.stringify(updatedLogin));
    assert.equal(context.changePassword('worker', 'legacyPassword', 'SecureWorkerPass!456', token).success, false);
});

test('user administration requires an admin session and never returns password fields', () => {
    const { context } = createHarness();
    const users = context.getAllUsers(context.createPurchaseSession_('administrator'));
    assert.equal(users.length, 2);
    assert.equal(Object.hasOwn(users[1], 'password'), false);
    assert.throws(() => context.getAllUsers(''));
    assert.throws(() => context.getUsersList(''));
    assert.deepEqual(Array.from(context.getUsersList(context.createPurchaseSession_('administrator'))), [
        'administrator',
        'worker'
    ]);
});

test('login dropdown exposes active usernames only and warehouse lookup uses the configured spreadsheet', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('disabled', 'staff', 'RGSTBP', 'RGSTBP', 'StrongDisabledPass!2026');
    spreadsheet.getSheetByName('Users').rows[3][14] = 'Đã khóa';

    const options = context.getLoginUserOptions();
    assert.deepEqual(Array.from(options), ['administrator', 'worker']);
    assert.ok(options.every(option => typeof option === 'string'));

    context.SpreadsheetApp.getActiveSpreadsheet = () => null;
    context.getMasterSpreadsheet = () => spreadsheet;
    assert.deepEqual(
        Array.from(context.getStoreListFromConfig_(), store => store.code),
        ['RGSTBP', 'RGSHN']
    );
    assert.equal(context.resolveStoreName('RGSTBP', 'worker'), 'Branch One');
});

test('module permissions are persisted by username in the permission sheet', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = context.createPurchaseSession_('administrator');
    assert.equal(context.initializeUserModulePermissions(adminToken).success, true);
    const saved = context.saveUserModulePermissions(adminToken, 'worker', {
        'inventory:stock_movement': true,
        'purchase:po_list': false
    });
    assert.equal(saved.success, true);
    const result = context.getUserModulePermissions(adminToken, 'worker');
    assert.equal(result.data.permissions['inventory:stock_movement'], true);
    assert.equal(result.data.permissions['purchase:po_list'], false);
    assert.equal(spreadsheet.getSheetByName('UserModulePermissions').getLastRow(), 3);
});

test('employee access is restricted to assigned branches and generated IDs use Sheet rows', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('branchManager', 'manager', 'RGSTBP', 'RGSTBP', 'StrongManagerPass!2026');
    spreadsheet.addUser('otherBranchStaff', 'staff', 'RGSHN', 'RGSHN', 'StrongStaffPass!2026');
    const token = context.createPurchaseSession_('branchManager');

    const result = context.getEmployeesFullData(token);
    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.employees, employee => employee.username), ['worker', 'branchManager']);
    assert.deepEqual(Array.from(result.stores, store => store.code), ['RGSTBP']);
    assert.deepEqual(Array.from(context.getStoreListFromConfig(token), store => store.code), ['RGSTBP']);
    assert.deepEqual(Array.from(context.getDeptListFromConfig(token)), ['RGSTBP']);
    assert.throws(() => context.getStoreListFromConfig(''));
    assert.throws(() => context.getDeptListFromConfig(''));

    const denied = context.saveEmployeeFullData({
        username: 'unauthorizedStaff',
        fullName: 'Unauthorized Staff',
        role: 'staff',
        store: 'RGSHN',
        allowedStores: 'RGSHN',
        password: 'StrongPassword!2026'
    }, 'branchManager', token);
    assert.equal(denied.success, false);

    const created = context.saveEmployeeFullData({
        username: 'newStaff',
        fullName: 'New Staff',
        role: 'staff',
        store: 'RGSTBP',
        allowedStores: 'RGSTBP',
        workStatus: 'Đang làm việc',
        accountStatus: 'Đang sử dụng',
        password: 'StrongPassword!2026'
    }, 'branchManager', token);
    assert.equal(created.success, true);
    assert.match(created.empId, /^NV\d{6}$/);
    assert.equal(spreadsheet.getSheetByName('Users').rows.at(-1)[1].startsWith('pbkdf2-sha256$'), true);
});

test('legacy warehouse transfer APIs require the voucher workflow', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Supplier']);
    const payload = {
        action: 'TRANSFER',
        voucherNumber: 'TR-20261022-01',
        sourceWarehouse: 'RGSTBP',
        destinationWarehouse: 'RGSHN',
        items: [{ code: 'SKU-1', name: 'Item One', unit: 'EA', quantity: 2 }]
    };
    assert.equal(context.processWarehouseAction_Dyn('', payload).success, false);
    const result = context.processWarehouseAction_Dyn(context.createPurchaseSession_('administrator'), payload);
    assert.equal(result.success, false);
    assert.equal(result.code, 'WORKFLOW_REQUIRED');
    assert.equal(warehouseLog.getLastRow(), 1);
    const legacyTransaction = context.handleWarehouseTransaction(
        context.createPurchaseSession_('administrator'),
        { action: 'TRANSFER', branch: 'RGSTBP', items: payload.items }
    );
    assert.equal(legacyTransaction.success, false);
    assert.equal(legacyTransaction.code, 'WORKFLOW_REQUIRED');
});

test('inventory reads require a session and constrain ALL to the actor branch scope', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-1', 'Item One', 'EA', 5, 'worker', 'RGSTBP', '', '', '', 'COMPLETED']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-2', 'Item Two', 'EA', 7, 'other', 'RGSHN', '', '', '', 'COMPLETED']);
    const token = context.createPurchaseSession_('worker');

    assert.equal(context.getCurrentUserBranchDetails(token).code, 'RGSTBP');
    assert.throws(() => context.getCurrentUserBranchDetails(''));
    const scoped = context.getInventoryOnlyLog(token, 'ALL');
    assert.deepEqual(Array.from(scoped, item => item.code), ['SKU-1']);
    assert.throws(() => context.getInventoryOnlyLog(token, 'RGSHN'));
    assert.throws(() => context.getInventoryOnlyLog('', 'ALL'));
});

test('warehouse history requires a session and filters rows to assigned branches', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-1', 'Item One', 'EA', 5, 'worker', 'RGSTBP', '', '', '', 'COMPLETED', '']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-2', 'Item Two', 'EA', 7, 'other', 'RGSHN', '', '', '', 'COMPLETED', '']);
    const token = context.createPurchaseSession_('worker');

    const scoped = context.getWarehouseLogHistory(token, 'ALL', '', '');
    assert.deepEqual(Array.from(scoped, row => row.code), ['SKU-1']);
    assert.throws(() => context.getWarehouseLogHistory(token, 'RGSHN', '', ''));
    assert.throws(() => context.getWarehouseLogHistory('', 'ALL', '', ''));
});

test('legacy warehouse reads require a session and stay within assigned branches', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-1', 'Item One', 'EA', 5, 'worker', 'RGSTBP', '', '', '', 'COMPLETED', '']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-2', 'Item Two', 'EA', 7, 'other', 'RGSHN', '', '', '', 'COMPLETED', '']);
    const token = context.createPurchaseSession_('worker');

    assert.throws(() => context.getWarehouseMasterData(''));
    const master = context.getWarehouseMasterData(token);
    assert.equal(master.success, true);
    assert.deepEqual(Array.from(master.warehouses, item => item.dept), ['RGSTBP']);
    assert.throws(() => context.getSimpleInventoryFromLog('', 'ALL'));
    assert.deepEqual(Array.from(context.getSimpleInventoryFromLog(token, 'ALL'), item => item.code), ['SKU-1']);
    assert.throws(() => context.getInventoryDataWithBOM('', 'ALL'));
    assert.throws(() => context.getInventoryReport('', 'ALL'));
    const inventory = context.getInventoryDataWithBOM(token, 'ALL');
    assert.deepEqual(Object.keys(inventory.stock), ['SKU-1']);
    assert.throws(() => context.getSimpleInventoryFromLog(token, 'RGSHN'));
});

test('legacy stock-count APIs require the voucher workflow and do not append adjustments', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('branchManager', 'manager', 'RGSTBP', 'RGSTBP', 'StrongManagerPass!2026');
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'IMPORT', 'SKU-1', 'Item One', 'EA', 5, 'worker', 'RGSTBP', '', '', '', 'COMPLETED', '']);
    const managerToken = context.createPurchaseSession_('branchManager');
    const workerToken = context.createPurchaseSession_('worker');

    const denied = context.performStockAdjustment(workerToken, {
        user: 'administrator',
        branch: 'RGSTBP',
        items: [{ code: 'SKU-1', calculatedQty: 500, actualQty: 2 }]
    });
    assert.equal(denied.success, false);
    assert.equal(warehouseLog.getLastRow(), 2);

    const wrongBranch = context.saveStockTakeResult(managerToken, {
        user: 'administrator',
        branch: 'RGSHN',
        items: [{ code: 'SKU-1', systemQty: 500, actualQty: 2 }]
    });
    assert.equal(wrongBranch.success, false);
    assert.equal(wrongBranch.code, 'WORKFLOW_REQUIRED');
    assert.equal(warehouseLog.getLastRow(), 2);

    const result = context.saveStockTakeResult(managerToken, {
        user: 'administrator',
        branch: 'RGSTBP',
        items: [{ code: 'SKU-1', systemQty: 500, actualQty: 2 }]
    });
    assert.equal(result.success, false);
    assert.equal(result.code, 'WORKFLOW_REQUIRED');
    assert.equal(warehouseLog.getLastRow(), 2);
    assert.throws(() => context.saveStockTakeResult('', {
        branch: 'RGSTBP',
        items: [{ code: 'SKU-1', actualQty: 0 }]
    }));
});

test('export completion and BOM management enforce server session and branch/role access', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('branchManager', 'manager', 'RGSTBP', 'RGSTBP', 'StrongManagerPass!2026');
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'EXPORT', 'SKU-1', 'Item One', 'EA', 2, 'worker', 'RGSTBP', '', '', '', 'PENDING', '']);
    const managerToken = context.createPurchaseSession_('branchManager');
    const workerToken = context.createPurchaseSession_('worker');

    assert.equal(context.completeExportTransaction('', 'SKU-1', 2, 'RGSTBP').success, false);
    assert.equal(context.completeExportTransaction(workerToken, 'SKU-1', 2, 'RGSHN').success, false);
    assert.equal(context.completeExportTransaction(managerToken, 'SKU-1', 2, 'RGSTBP').success, true);
    assert.equal(warehouseLog.rows[1][11], 'DONE');
    assert.throws(() => context.getBOMList(''));
    assert.deepEqual(Array.from(context.getBOMList(managerToken)), []);
    assert.throws(() => context.saveBOMItem(workerToken, 'PARENT', 'CHILD', 1));
    assert.throws(() => context.deleteBOMItem(workerToken, 'PARENT', 'CHILD'));
    assert.equal(context.saveBOMItem(managerToken, 'PARENT', 'CHILD', 1).length, 1);
    assert.equal(context.deleteBOMItem(managerToken, 'PARENT', 'CHILD').length, 0);
    assert.equal(context.getDashboardStats('', 'ALL').success, false);
});

test('warehouse timeline, schedule, export data, and status updates require token and branch scope', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'EXPORT', 'SKU-1', 'Item One', 'EA', 2, 'worker', 'RGSTBP', 'HAMPER-ONE', '', '2026-10-23', 'PENDING', 'Vendor One']);
    warehouseLog.appendRow([new Date(), 'EXPORT', 'SKU-2', 'Item Two', 'EA', 3, 'other', 'RGSHN', 'HAMPER-TWO', '', '2026-10-23', 'PENDING', 'Vendor Two']);
    const token = context.createPurchaseSession_('worker');

    assert.throws(() => context.getOrderTimelineData('', 'ALL'));
    const timeline = context.getOrderTimelineData(token, 'ALL');
    assert.deepEqual(Array.from(timeline.orders, order => order.branch), ['RGSTBP']);
    assert.deepEqual(Array.from(context.getHamperSchedule(token), item => item.branch), ['RGSTBP']);
    assert.throws(() => context.getExportDataWithSortingAndVendor('', 'ALL'));
    const exportData = context.getExportDataWithSortingAndVendor(token, 'ALL');
    assert.deepEqual(Object.keys(exportData.vendorMap), ['SKU-1']);

    assert.equal(context.updateOrderStatus('', {
        customer: 'HAMPER-ONE', date: '2026-10-23', branch: 'RGSTBP', status: 'DONE'
    }).success, false);
    assert.equal(context.updateOrderStatus(token, {
        customer: 'HAMPER-TWO', date: '2026-10-23', branch: 'RGSHN', status: 'DONE'
    }).success, false);
    assert.equal(context.updateOrderStatus(token, {
        customer: 'HAMPER-ONE', date: '2026-10-23', branch: 'RGSTBP', status: 'DONE'
    }).success, true);
    assert.equal(warehouseLog.rows[1][11], 'DONE');
    assert.equal(warehouseLog.rows[2][11], 'PENDING');
});
