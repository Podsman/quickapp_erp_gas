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

    setValues(values) {
        let rowsToWrite = values.length;
        const failAfterRows = this.sheet.failAfterRowsOnNextWrite;
        this.sheet.failAfterRowsOnNextWrite = null;
        if (failAfterRows !== null) rowsToWrite = Math.min(rowsToWrite, failAfterRows);
        values.slice(0, rowsToWrite).forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
        if (failAfterRows !== null) throw new Error('Injected partial sheet write failure');
        if (this.sheet.failNextWrite) {
            this.sheet.failNextWrite = false;
            throw new Error('Injected sheet write failure');
        }
    }

    setValue(value) { this.setValues([[value]]); }
}

class MockSheet {
    constructor(name) {
        this.name = name;
        this.values = [];
        this.failNextWrite = false;
        this.failAfterRowsOnNextWrite = null;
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
    deleteRow(row) { this.values.splice(row - 1, 1); }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        this.addUser('warehouse', 'warehouse', 'S01', 'active', 'S01');
        this.addUser('manager-a', 'manager', 'S01', 'active', 'S01,S02');
        this.addUser('manager-b', 'manager', 'S01', 'active', 'S01,S02');
        this.addUser('other-branch', 'manager', 'S02', 'active', 'S02');
        this.addUser('admin', 'admin', '', 'active', 'ALL');
    }

    addUser(username, role, store, status, allowedStores) {
        const row = Array(37).fill('');
        row[0] = username;
        row[2] = role;
        row[4] = store;
        row[14] = status;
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
        isFinite,
        VN_TIMEZONE: 'GMT+7',
        Logger: { log() {} },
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
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8'), context);
    context.warehouseResolveAuthorizedBranch_ = (actor, requestedCode) => {
        const code = String(requestedCode || '').trim().toUpperCase();
        if (!code || code === 'ALL') throw new Error('INVALID_BRANCH: A specific branch is required.');
        if (!context.purchaseBranchAllowed_(actor, code)) throw new Error('FORBIDDEN: Branch access denied.');
        if (!['S01', 'S02'].includes(code)) throw new Error('INVALID_BRANCH: Unknown branch.');
        return { code, name: code };
    };
    context.getInventoryForStockTake = (_token, branch) => {
        const log = spreadsheet.getSheetByName('WarehouseLog');
        const stock = {};
        if (!log || log.getLastRow() < 2) return [];
        log.getDataRange().getValues().slice(1).forEach(row => {
            if (String(row[7]).toUpperCase() !== String(branch).toUpperCase()) return;
            const code = String(row[2] || '');
            if (!code) return;
            if (!stock[code]) stock[code] = { code, name: String(row[3]), unit: String(row[4]), realQty: 0 };
            const action = String(row[1]).toUpperCase();
            const quantity = Number(row[5]) || 0;
            const status = String(row[11]).toUpperCase();
            if (['IMPORT', 'RETURN', 'TRANSFER_IN'].includes(action)) stock[code].realQty += quantity;
            if (['EXPORT', 'TRANSFER_OUT'].includes(action) &&
                ['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].includes(status)) stock[code].realQty -= quantity;
        });
        return Object.values(stock);
    };
    return { context, spreadsheet };
}

function session(context, username) {
    return context.createPurchaseSession_(username, 'WEB-aaaaaaaaaaaaaaaa');
}

function newKey() { return crypto.randomUUID(); }

function voucherPayload(overrides = {}) {
    return {
        action: 'IMPORT',
        voucherNumber: 'PNK-TEST-001',
        date: '2026-10-23',
        warehouse: 'S01',
        partner: 'Supplier',
        reason: 'Restock',
        items: [{ code: 'ITEM-1', name: 'Item One', unit: 'PCS', quantity: 10, price: 2 }],
        ...overrides
    };
}

function saveDraft(context, username, voucher, key = newKey(), expectedVersion) {
    return context.warehouseSaveVoucher(session(context, username), {
        voucher,
        idempotencyKey: key,
        expectedVersion
    });
}

function transition(context, username, voucher, action, key = newKey(), reason = '') {
    return context.warehouseVoucherTransition(session(context, username), {
        voucherId: voucher.id,
        expectedVersion: voucher.version,
        action,
        reason,
        idempotencyKey: key
    });
}

function setup(context) {
    return context.setupPurchaseBackend(session(context, 'admin'));
}

test('warehouse setup adds versioned tables and append-only ledger metadata', () => {
    const { context, spreadsheet } = createHarness();
    assert.equal(setup(context).success, true);
    assert.equal(spreadsheet.getSheetByName('WarehouseVouchers').values[0][0], 'SchemaVersion');
    assert.equal(spreadsheet.getSheetByName('WarehouseVoucherLines').values[0][1], 'VoucherId');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').values[0][13], 'VoucherId');
    assert.equal(spreadsheet.getSheetByName('FestiveWarehouseLog').values[0][15], 'LedgerLineId');
    assert.equal(context.setupPurchaseBackend(session(context, 'warehouse')).code, 'FORBIDDEN');
});

test('ordinary voucher reads do not initialize warehouse metadata implicitly', () => {
    const { context, spreadsheet } = createHarness();
    context.purchaseEnsureSheets_(true);
    context.warehouseVoucherEnsureSheets_(true);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastColumn(), 13);
    const actor = context.purchaseRequireActor_(session(context, 'warehouse'));
    assert.throws(
        () => context.warehouseVoucherListForActor_(actor, 'ALL', 'ALL'),
        /SCHEMA_NOT_INITIALIZED/
    );
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastColumn(), 13);
});

test('Festive import posts to FestiveWarehouseLog and inventory reads the new ledger', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    assert.equal(setup(context).success, true);

    const draft = saveDraft(context, 'manager-a', voucherPayload({
        voucherNumber: 'PNK-FESTIVE-001',
        warehouse: 'SITE-1_FESTIVE',
        items: [{ code: 'FEST-ITEM', name: 'Festive item', unit: 'PCS', quantity: 6, price: 2 }]
    }));
    assert.equal(draft.success, true, JSON.stringify(draft));
    const posted = transition(context, 'manager-a', draft.data, 'POST');
    assert.equal(posted.success, true, JSON.stringify(posted));

    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 1);
    const festiveRows = spreadsheet.getSheetByName('FestiveWarehouseLog').values.slice(1);
    assert.equal(festiveRows.length, 1);
    assert.equal(festiveRows[0][1], 'IMPORT');
    assert.equal(festiveRows[0][7], 'SITE-1_FESTIVE');
    assert.equal(festiveRows[0][15], draft.data.items[0].lineId);
    const inventory = context.getSimpleInventoryFromLog(session(context, 'warehouse'), 'SITE-1_FESTIVE');
    assert.equal(inventory[0].qty, 6);
});

test('normal voucher saves as a draft, posts once, and rejects idempotency conflicts', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const payload = voucherPayload();
    const key = newKey();
    const draft = saveDraft(context, 'warehouse', payload, key);
    assert.equal(draft.success, true);
    assert.equal(draft.data.status, 'DRAFT');

    const replay = saveDraft(context, 'warehouse', payload, key);
    assert.equal(replay.success, true);
    assert.equal(replay.data.id, draft.data.id);
    assert.equal(spreadsheet.getSheetByName('WarehouseVouchers').getLastRow(), 2);
    assert.equal(spreadsheet.getSheetByName('WarehouseVoucherLines').getLastRow(), 2);

    const changedPayload = voucherPayload({ reason: 'Changed reason' });
    assert.equal(saveDraft(context, 'warehouse', changedPayload, key).code, 'IDEMPOTENCY_CONFLICT');
    const postKey = newKey();
    const posted = transition(context, 'warehouse', draft.data, 'POST', postKey);
    assert.equal(posted.success, true);
    assert.equal(posted.data.status, 'POSTED');
    const log = spreadsheet.getSheetByName('WarehouseLog');
    assert.equal(log.getLastRow(), 2);
    assert.equal(log.values[1][1], 'IMPORT');
    assert.equal(log.values[1][11], 'DONE');
    assert.equal(log.values[1][13], draft.data.id);
    assert.equal(transition(context, 'warehouse', draft.data, 'POST', postKey).success, true);
    assert.equal(log.getLastRow(), 2);
});

test('FEFO export validates, records, and idempotently consumes the selected lot on posting', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    assert.equal(setup(context).success, true);

    const fefoSheet = spreadsheet.insertSheet('FEFO_Inventory');
    fefoSheet.appendRow([
        'ID', 'Mã SKU', 'Mã Barcode', 'Tên Hàng Hóa', 'Đơn Vị Tính', 'Ngành Hàng',
        'Nhà Cung Cấp', 'Số Lô (Lot/Batch)', 'Mã Kho Lưu Trữ', 'Vị Trí Kệ / Bin',
        'Ngày Sản Xuất (NSX)', 'Hạn Sử Dụng (HSD)', 'Số Lượng Tồn Lô',
        'Đơn Giá Tham Chiếu', 'Thành Tiền Ước Tính', 'Ghi Chú Kiểm Tra',
        'Ngày Kiểm Kê Gần Nhất', 'Người Kiểm Kê', 'Người Tạo', 'Ngày Tạo', 'Trạng Thái'
    ]);
    fefoSheet.appendRow([
        'BATCH-1', 'ITEM-1', 'BAR-1', 'Item One', 'PCS', 'Goods', 'NCC01',
        'LOT-1', 'SITE-1_FESTIVE', 'A-1', '', '2099-12-31', 10, 2, 20,
        '', '', '', 'manager-a', '2026-11-09', 'ACTIVE'
    ]);
    const metadata = {
        batchId: 'BATCH-1',
        sku: 'ITEM-1',
        lot: 'LOT-1',
        branch: 'SITE-1_FESTIVE',
        quantity: 4,
        orderNumber: 'SO-FEFO-001'
    };
    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'EXPORT',
        voucherNumber: 'PXK-FEFO-001',
        warehouse: 'SITE-1_FESTIVE',
        items: [{
            code: 'ITEM-1',
            name: 'Item One',
            unit: 'PCS',
            quantity: 4,
            price: 2,
            note: `FEFO [[FEFO:${encodeURIComponent(JSON.stringify(metadata))}]]`
        }]
    }));
    assert.equal(draft.success, true, JSON.stringify(draft));

    const postKey = newKey();
    const posted = transition(context, 'manager-a', draft.data, 'POST', postKey);
    assert.equal(posted.success, true, JSON.stringify(posted));
    const allocations = spreadsheet.getSheetByName('FEFO_Allocations');
    assert.equal(allocations.getLastRow(), 2);
    assert.equal(allocations.values[1][0], draft.data.id);
    assert.equal(allocations.values[1][2], 'BATCH-1');
    assert.equal(Number(allocations.values[1][6]), 4);
    assert.equal(context.fefoPostedAllocationTotals_(spreadsheet, true)['BATCH-1'], 4);

    const replay = transition(context, 'manager-a', draft.data, 'POST', postKey);
    assert.equal(replay.success, true);
    assert.equal(allocations.getLastRow(), 2);

    const available = context.getFefoBatchesData(session(context, 'manager-a'), 'SITE-1_FESTIVE');
    assert.equal(available.success, true, JSON.stringify(available));
    assert.equal(available.batches[0].availableQuantity, 6);
});

test('FEFO export rejects allocations that exceed real lot availability', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    assert.equal(setup(context).success, true);
    const fefoSheet = spreadsheet.insertSheet('FEFO_Inventory');
    fefoSheet.appendRow([
        'ID', 'Mã SKU', 'Mã Barcode', 'Tên Hàng Hóa', 'Đơn Vị Tính', 'Ngành Hàng',
        'Nhà Cung Cấp', 'Số Lô (Lot/Batch)', 'Mã Kho Lưu Trữ', 'Vị Trí Kệ / Bin',
        'Ngày Sản Xuất (NSX)', 'Hạn Sử Dụng (HSD)', 'Số Lượng Tồn Lô',
        'Đơn Giá Tham Chiếu', 'Thành Tiền Ước Tính', 'Ghi Chú Kiểm Tra',
        'Ngày Kiểm Kê Gần Nhất', 'Người Kiểm Kê', 'Người Tạo', 'Ngày Tạo', 'Trạng Thái'
    ]);
    fefoSheet.appendRow([
        'BATCH-1', 'ITEM-1', 'BAR-1', 'Item One', 'PCS', 'Goods', 'NCC01',
        'LOT-1', 'SITE-1_FESTIVE', 'A-1', '', '2099-12-31', 3, 2, 6,
        '', '', '', 'manager-a', '2026-11-09', 'ACTIVE'
    ]);
    const metadata = {
        batchId: 'BATCH-1',
        sku: 'ITEM-1',
        lot: 'LOT-1',
        branch: 'SITE-1_FESTIVE',
        quantity: 4,
        orderNumber: 'SO-FEFO-002'
    };
    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'EXPORT',
        voucherNumber: 'PXK-FEFO-002',
        warehouse: 'SITE-1_FESTIVE',
        items: [{
            code: 'ITEM-1',
            name: 'Item One',
            unit: 'PCS',
            quantity: 4,
            price: 2,
            note: `FEFO [[FEFO:${encodeURIComponent(JSON.stringify(metadata))}]]`
        }]
    }));
    assert.equal(draft.success, true, JSON.stringify(draft));
    const posted = transition(context, 'manager-a', draft.data, 'POST');
    assert.equal(posted.success, false);
    assert.match(posted.message, /tồn khả dụng|không hợp lệ/i);
    assert.equal(spreadsheet.getSheetByName('FEFO_Allocations'), null);
});

test('FEFO posting recovery reuses its lot reservation without double-consuming inventory', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    assert.equal(setup(context).success, true);
    const batches = spreadsheet.insertSheet('FEFO_Inventory');
    batches.appendRow([
        'ID', 'Mã SKU', 'Mã Barcode', 'Tên Hàng Hóa', 'Đơn Vị Tính', 'Ngành Hàng',
        'Nhà Cung Cấp', 'Số Lô (Lot/Batch)', 'Mã Kho Lưu Trữ', 'Vị Trí Kệ / Bin',
        'Ngày Sản Xuất (NSX)', 'Hạn Sử Dụng (HSD)', 'Số Lượng Tồn Lô',
        'Đơn Giá Tham Chiếu', 'Thành Tiền Ước Tính', 'Ghi Chú Kiểm Tra',
        'Ngày Kiểm Kê Gần Nhất', 'Người Kiểm Kê', 'Người Tạo', 'Ngày Tạo', 'Trạng Thái'
    ]);
    batches.appendRow([
        'BATCH-RECOVERY', 'ITEM-1', 'BAR-1', 'Item One', 'PCS', 'Goods', 'NCC01',
        'LOT-RECOVERY', 'SITE-1_FESTIVE', 'A-1', '', '2099-12-31', 10, 2, 20,
        '', '', '', 'manager-a', '2026-11-09', 'ACTIVE'
    ]);
    const metadata = {
        batchId: 'BATCH-RECOVERY',
        sku: 'ITEM-1',
        lot: 'LOT-RECOVERY',
        branch: 'SITE-1_FESTIVE',
        quantity: 4,
        orderNumber: 'SO-FEFO-RECOVERY'
    };
    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'EXPORT',
        voucherNumber: 'PXK-FEFO-RECOVERY',
        warehouse: 'SITE-1_FESTIVE',
        items: [{
            code: 'ITEM-1',
            name: 'Item One',
            unit: 'PCS',
            quantity: 4,
            price: 2,
            note: `FEFO [[FEFO:${encodeURIComponent(JSON.stringify(metadata))}]]`
        }]
    }));
    assert.equal(draft.success, true, JSON.stringify(draft));

    spreadsheet.getSheetByName('FestiveWarehouseLog').failNextWrite = true;
    const postKey = newKey();
    const interrupted = transition(context, 'manager-a', draft.data, 'POST', postKey);
    assert.equal(interrupted.success, false);
    assert.equal(interrupted.code, 'RECOVERY_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('FEFO_Allocations').getLastRow(), 2);
    assert.equal(context.fefoPostedAllocationTotals_(spreadsheet, true)['BATCH-RECOVERY'], 4);

    const recovered = context.warehouseVoucherRecover(session(context, 'manager-a'), draft.data.id);
    assert.equal(recovered.success, true, JSON.stringify(recovered));
    assert.equal(spreadsheet.getSheetByName('FEFO_Allocations').getLastRow(), 2);
    assert.equal(context.fefoPostedAllocationTotals_(spreadsheet, true)['BATCH-RECOVERY'], 4);
});

test('Festive FEFO data joins real orders with product, supplier, and authorized lot masters', () => {
    const { context, spreadsheet } = createHarness();
    context.Logger = { log() {} };
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);

    const orders = spreadsheet.insertSheet('FESTIVE_ORDERS');
    orders.appendRow([
        'Mã đơn hàng', 'Ngày đặt', 'Khách hàng', 'Số điện thoại', 'Kho Festive',
        'Số lượng mặt hàng', 'Tiền cọc (VNĐ)', 'Khả dụng kho', 'Trạng thái tồn',
        'Danh sách sản phẩm (JSON)', 'Ghi chú', 'Cập nhật lúc', 'Mã số thuế',
        'Email', 'Địa chỉ', 'Tổng tiền trước chiết khấu (VNĐ)', 'Chiết khấu (VNĐ)',
        'Thực thu sau chiết khấu (VNĐ)', 'Còn lại phải thu (VNĐ)', 'Ngày giao dự kiến',
        'Ca giao dự kiến'
    ]);
    orders.appendRow([
        'SO-FEFO-001', '2026-11-01', 'Customer', '', 'SITE-1_FESTIVE',
        5, 0, 'AVAILABLE', 'UNALLOCATED',
        JSON.stringify([{ code: 'ITEM-1', name: 'Order snapshot name', qty: 5, unit: 'PCS' }]),
        '', '', '', '', '', 0, 0, 0, 0, '2026-11-20', ''
    ]);
    const batches = spreadsheet.insertSheet('FEFO_Inventory');
    batches.appendRow([
        'ID', 'Mã SKU', 'Mã Barcode', 'Tên Hàng Hóa', 'Đơn Vị Tính', 'Ngành Hàng',
        'Nhà Cung Cấp', 'Số Lô (Lot/Batch)', 'Mã Kho Lưu Trữ', 'Vị Trí Kệ / Bin',
        'Ngày Sản Xuất (NSX)', 'Hạn Sử Dụng (HSD)', 'Số Lượng Tồn Lô',
        'Đơn Giá Tham Chiếu', 'Thành Tiền Ước Tính', 'Ghi Chú Kiểm Tra',
        'Ngày Kiểm Kê Gần Nhất', 'Người Kiểm Kê', 'Người Tạo', 'Ngày Tạo', 'Trạng Thái'
    ]);
    batches.appendRow([
        'BATCH-A', 'ITEM-1', 'BAR-1', 'Batch name', 'PCS', 'Goods', 'NCC01',
        'LOT-A', 'SITE-1_FESTIVE', 'A-1', '', '2099-12-31', 10, 2, 20,
        '', '', '', 'manager-a', '2026-11-09', 'ACTIVE'
    ]);
    batches.appendRow([
        'BATCH-EXPIRED', 'ITEM-1', 'BAR-1', 'Old batch', 'PCS', 'Goods', 'NCC01',
        'LOT-OLD', 'SITE-1_FESTIVE', 'A-2', '', '2020-01-01', 10, 2, 20,
        '', '', '', 'manager-a', '2026-11-09', 'ACTIVE'
    ]);
    context.getReleasedProductsMaster = () => ({
        success: true,
        data: [{ productId: 'ITEM-1', nameVn: 'Master product', unit: 'BOX', vendorId: 'NCC01' }]
    });
    context.getReleasedProductsVendorsList = () => ({
        success: true,
        data: [{ id: 'NCC01', name: 'Canonical supplier' }]
    });

    const result = context.getFestiveFefoData(session(context, 'manager-a'), 'SITE-1_FESTIVE');
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.orders.length, 1);
    assert.equal(result.orders[0].warehouse, 'SITE-1_FESTIVE');
    assert.equal(result.orders[0].items[0].name, 'Master product');
    assert.equal(result.orders[0].items[0].unit, 'BOX');
    assert.equal(result.orders[0].items[0].vendorId, 'NCC01');
    assert.equal(result.orders[0].items[0].vendorName, 'Canonical supplier');
    assert.deepEqual(
        Array.from(result.orders[0].items[0].lots, lot => lot.id),
        ['BATCH-A']
    );
    assert.equal(
        context.getFestiveFefoData(session(context, 'other-branch'), 'SITE-1_FESTIVE').success,
        false
    );
    assert.equal(
        context.getFestiveFefoData(session(context, 'manager-a'), 'UNKNOWN_FESTIVE').success,
        false
    );
});

test('interrupted draft line writes recover on the same idempotency key', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const payload = voucherPayload({
        voucherNumber: 'PNK-PARTIAL-001',
        items: [
            { code: 'ITEM-1', name: 'Item One', unit: 'PCS', quantity: 10, price: 2 },
            { code: 'ITEM-2', name: 'Item Two', unit: 'PCS', quantity: 4, price: 5 }
        ]
    });
    const key = newKey();
    spreadsheet.getSheetByName('WarehouseVoucherLines').failAfterRowsOnNextWrite = 1;
    const interrupted = saveDraft(context, 'warehouse', payload, key);
    assert.equal(interrupted.code, 'RECOVERY_REQUIRED');

    const recovered = saveDraft(context, 'warehouse', payload, key);
    assert.equal(recovered.success, true);
    assert.equal(recovered.data.items.length, 2);
    assert.equal(spreadsheet.getSheetByName('WarehouseVoucherLines').getLastRow(), 4);
    assert.equal(spreadsheet.getSheetByName('WarehouseVoucherAudit').getLastRow(), 2);
});

test('transfer needs both branch scopes, another manager, and balanced ledger pairs', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const payload = voucherPayload({
        action: 'TRANSFER',
        voucherNumber: 'PCK-TEST-001',
        sourceWarehouse: 'S01',
        warehouse: 'S01',
        destinationWarehouse: 'S02'
    });
    const draft = saveDraft(context, 'manager-a', payload).data;
    const submitted = transition(context, 'manager-a', draft, 'SUBMIT');
    assert.equal(submitted.data.status, 'PENDING_APPROVAL');
    assert.equal(transition(context, 'manager-a', submitted.data, 'APPROVE').code, 'SEGREGATION_OF_DUTIES');

    const hidden = context.warehouseVoucherGetById(session(context, 'other-branch'), draft.id);
    assert.equal(hidden.code, 'FORBIDDEN');
    const approved = transition(context, 'manager-b', submitted.data, 'APPROVE');
    assert.equal(approved.success, true);
    assert.equal(approved.data.status, 'POSTED');
    const rows = spreadsheet.getSheetByName('WarehouseLog').values.slice(1);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row[1]), ['TRANSFER_OUT', 'TRANSFER_IN']);
    assert.deepEqual(rows.map(row => row[7]), ['S01', 'S02']);
    assert.equal(rows[0][14], rows[1][14]);
    assert.equal(rows[0][15], `${approved.data.items[0].lineId}:OUT`);
    assert.equal(rows[1][15], `${approved.data.items[0].lineId}:IN`);
});

test('regular-to-Festive transfer recovers across separate ledgers without duplicate legs', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    setup(context);

    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'TRANSFER',
        voucherNumber: 'PCK-FESTIVE-001',
        warehouse: 'S01',
        destinationWarehouse: 'SITE-1_FESTIVE'
    })).data;
    const submitted = transition(context, 'manager-a', draft, 'SUBMIT');
    const approveKey = newKey();
    const request = {
        voucherId: submitted.data.id,
        expectedVersion: submitted.data.version,
        action: 'APPROVE',
        idempotencyKey: approveKey
    };
    const festiveLog = spreadsheet.getSheetByName('FestiveWarehouseLog');
    festiveLog.failAfterRowsOnNextWrite = 0;
    const interrupted = context.warehouseVoucherTransition(session(context, 'manager-b'), request);
    assert.equal(interrupted.code, 'RECOVERY_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 2);
    assert.equal(festiveLog.getLastRow(), 1);

    const recovered = context.warehouseVoucherTransition(session(context, 'manager-b'), request);
    assert.equal(recovered.success, true, JSON.stringify(recovered));
    assert.equal(recovered.data.status, 'POSTED');
    const outbound = spreadsheet.getSheetByName('WarehouseLog').values.slice(1);
    const inbound = festiveLog.values.slice(1);
    assert.equal(outbound.length, 1);
    assert.equal(inbound.length, 1);
    assert.equal(outbound[0][1], 'TRANSFER_OUT');
    assert.equal(inbound[0][1], 'TRANSFER_IN');
    assert.equal(outbound[0][7], 'S01');
    assert.equal(inbound[0][7], 'SITE-1_FESTIVE');
    assert.equal(outbound[0][14], inbound[0][14]);
});

test('Festive-to-regular transfer recovers across separate ledgers without duplicate legs', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    setup(context);

    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'TRANSFER',
        voucherNumber: 'PCK-FESTIVE-002',
        warehouse: 'SITE-1_FESTIVE',
        destinationWarehouse: 'S01'
    })).data;
    const submitted = transition(context, 'manager-a', draft, 'SUBMIT');
    const approveKey = newKey();
    const request = {
        voucherId: submitted.data.id,
        expectedVersion: submitted.data.version,
        action: 'APPROVE',
        idempotencyKey: approveKey
    };
    const warehouseLog = spreadsheet.getSheetByName('WarehouseLog');
    warehouseLog.failAfterRowsOnNextWrite = 0;
    const interrupted = context.warehouseVoucherTransition(session(context, 'manager-b'), request);
    assert.equal(interrupted.code, 'RECOVERY_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('FestiveWarehouseLog').getLastRow(), 2);
    assert.equal(warehouseLog.getLastRow(), 1);

    const recovered = context.warehouseVoucherTransition(session(context, 'manager-b'), request);
    assert.equal(recovered.success, true, JSON.stringify(recovered));
    assert.equal(recovered.data.status, 'POSTED');
    const outbound = spreadsheet.getSheetByName('FestiveWarehouseLog').values.slice(1);
    const inbound = warehouseLog.values.slice(1);
    assert.equal(outbound.length, 1);
    assert.equal(inbound.length, 1);
    assert.equal(outbound[0][1], 'TRANSFER_OUT');
    assert.equal(inbound[0][1], 'TRANSFER_IN');
    assert.equal(outbound[0][7], 'SITE-1_FESTIVE');
    assert.equal(inbound[0][7], 'S01');
    assert.equal(outbound[0][14], inbound[0][14]);
});

test('returned draft can be edited and resubmitted with a fresh version', () => {
    const { context } = createHarness();
    setup(context);
    const payload = voucherPayload({
        action: 'ADJUSTMENT',
        voucherNumber: 'ADJ-TEST-001',
        items: [{ code: 'ITEM-1', name: 'Item One', unit: 'PCS', delta: 2 }]
    });
    const draft = saveDraft(context, 'manager-a', payload).data;
    const pending = transition(context, 'manager-a', draft, 'SUBMIT').data;
    const returned = transition(context, 'manager-b', pending, 'RETURN', newKey(), 'Cần bổ sung biên bản kiểm đếm.');
    assert.equal(returned.data.status, 'RETURNED');

    const edited = saveDraft(context, 'manager-a', {
        ...payload,
        id: returned.data.id,
        reason: 'Adjusted after review'
    }, newKey(), returned.data.version);
    assert.equal(edited.success, true);
    assert.equal(edited.data.status, 'DRAFT');
    assert.ok(edited.data.version > returned.data.version);
    assert.equal(transition(context, 'manager-a', edited.data, 'SUBMIT').data.status, 'PENDING_APPROVAL');
});

test('stocktake applies variance to live stock after its snapshot', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const openingDraft = saveDraft(context, 'warehouse', voucherPayload()).data;
    assert.equal(transition(context, 'warehouse', openingDraft, 'POST').success, true);

    const startKey = newKey();
    const started = context.warehouseVoucherStartStockTake(session(context, 'warehouse'), {
        branch: 'S01',
        date: '2026-10-23',
        idempotencyKey: startKey
    });
    assert.equal(started.success, true);
    assert.equal(started.data.items[0].snapshotQty, 10);
    const replay = context.warehouseVoucherStartStockTake(session(context, 'warehouse'), {
        branch: 'S01',
        date: '2026-10-23',
        idempotencyKey: startKey
    });
    assert.equal(replay.data.id, started.data.id);

    const concurrentDraft = saveDraft(context, 'warehouse', voucherPayload({
        voucherNumber: 'PNK-TEST-002',
        items: [{ code: 'ITEM-1', name: 'Item One', unit: 'PCS', quantity: 5, price: 2 }]
    })).data;
    assert.equal(transition(context, 'warehouse', concurrentDraft, 'POST').success, true);

    const submitRequest = {
        voucherId: started.data.id,
        expectedVersion: started.data.version,
        items: [{ lineId: started.data.items[0].lineId, actualQty: 8 }],
        idempotencyKey: newKey()
    };
    spreadsheet.getSheetByName('WarehouseVoucherLines').failAfterRowsOnNextWrite = 1;
    const interruptedSubmit = context.warehouseVoucherSubmitStockTake(session(context, 'warehouse'), submitRequest);
    assert.equal(interruptedSubmit.code, 'RECOVERY_REQUIRED');
    const submitted = context.warehouseVoucherSubmitStockTake(session(context, 'warehouse'), submitRequest);
    assert.equal(submitted.success, true);
    assert.equal(submitted.data.status, 'PENDING_APPROVAL');
    const approved = transition(context, 'manager-b', submitted.data, 'APPROVE');
    assert.equal(approved.success, true);
    assert.equal(approved.data.status, 'POSTED');
    assert.equal(context.getInventoryForStockTake(session(context, 'warehouse'), 'S01')[0].realQty, 13);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 4);
});

test('a stocktake with no variance is approved and audited without a ledger entry', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const openingDraft = saveDraft(context, 'warehouse', voucherPayload()).data;
    assert.equal(transition(context, 'warehouse', openingDraft, 'POST').success, true);
    const started = context.warehouseVoucherStartStockTake(session(context, 'warehouse'), {
        branch: 'S01',
        date: '2026-10-23',
        idempotencyKey: newKey()
    });
    const submitted = context.warehouseVoucherSubmitStockTake(session(context, 'warehouse'), {
        voucherId: started.data.id,
        expectedVersion: started.data.version,
        items: [{ lineId: started.data.items[0].lineId, actualQty: 10 }],
        idempotencyKey: newKey()
    });
    const approved = transition(context, 'manager-b', submitted.data, 'APPROVE');
    assert.equal(approved.success, true);
    assert.equal(approved.data.status, 'POSTED');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 2);
    const audit = spreadsheet.getSheetByName('WarehouseVoucherAudit').getDataRange().getValues();
    assert.ok(audit.some(row => row[2] === approved.data.id && row[7] === 'POSTED'));
});

test('partial transfer posting is recovered without duplicating either ledger leg', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'TRANSFER',
        voucherNumber: 'PCK-RECOVER-001',
        warehouse: 'S01',
        sourceWarehouse: 'S01',
        destinationWarehouse: 'S02'
    })).data;
    const pending = transition(context, 'manager-a', draft, 'SUBMIT').data;
    spreadsheet.getSheetByName('WarehouseLog').failAfterRowsOnNextWrite = 1;
    const failed = transition(context, 'manager-b', pending, 'APPROVE');
    assert.equal(failed.code, 'RECOVERY_REQUIRED');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 2);

    const recovered = context.warehouseVoucherRecover(session(context, 'manager-b'), draft.id);
    assert.equal(recovered.success, true);
    assert.equal(recovered.data.status, 'POSTED');
    const rows = spreadsheet.getSheetByName('WarehouseLog').values.slice(1);
    assert.equal(rows.length, 2);
    assert.equal(new Set(rows.map(row => row[15])).size, 2);
    assert.equal(rows.filter(row => row[1] === 'TRANSFER_OUT').length, 1);
    assert.equal(rows.filter(row => row[1] === 'TRANSFER_IN').length, 1);
});

test('posted voucher is immutable and correction is a linked reversal', () => {
    const { context, spreadsheet } = createHarness();
    setup(context);
    const draft = saveDraft(context, 'warehouse', voucherPayload()).data;
    const posted = transition(context, 'warehouse', draft, 'POST').data;
    const edit = saveDraft(context, 'warehouse', {
        ...voucherPayload(),
        id: posted.id,
        voucherNumber: posted.voucherNumber
    }, newKey(), posted.version);
    assert.equal(edit.code, 'INVALID_STATE');

    const reversal = context.warehouseVoucherCreateReversal(session(context, 'manager-a'), {
        voucherId: posted.id,
        idempotencyKey: newKey()
    });
    assert.equal(reversal.success, true);
    assert.equal(reversal.data.reversedFromVoucherId, posted.id);
    const submitted = transition(context, 'manager-a', reversal.data, 'SUBMIT');
    assert.equal(submitted.data.status, 'PENDING_APPROVAL');
    const reversed = transition(context, 'manager-b', submitted.data, 'APPROVE');
    assert.equal(reversed.success, true);
    assert.equal(reversed.data.status, 'POSTED');
    const rows = spreadsheet.getSheetByName('WarehouseLog').values.slice(1);
    assert.deepEqual(rows.map(row => row[1]), ['IMPORT', 'EXPORT']);
    assert.equal(rows[0][5], rows[1][5]);
    assert.equal(rows[1][9].includes(posted.voucherNumber), true);
});

test('Festive Movement Journal posts positive lines as IMPORT and negative lines as EXPORT directly to FestiveWarehouseLog', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    assert.equal(setup(context).success, true);

    const draft = saveDraft(context, 'manager-a', {
        action: 'MOVEMENT_JOURNAL',
        type: 'MJ',
        voucherNumber: 'MJ-FESTIVE-001',
        date: '2026-11-07',
        warehouse: 'SITE-1_FESTIVE',
        reason: 'Hàng hết date & Bổ sung tồn',
        items: [
            { code: 'ITEM-ADD', name: 'Thêm số lượng', unit: 'PCS', quantity: 15 },
            { code: 'ITEM-EXP', name: 'Hết hạn sử dụng', unit: 'PCS', quantity: -5 }
        ]
    });
    assert.equal(draft.success, true, JSON.stringify(draft));
    assert.equal(draft.data.items.length, 2);
    assert.equal(draft.data.items[0].ledgerAction, 'IMPORT');
    assert.equal(draft.data.items[0].quantity, 15);
    assert.equal(draft.data.items[1].ledgerAction, 'EXPORT');
    assert.equal(draft.data.items[1].quantity, 5);

    const posted = transition(context, 'manager-a', draft.data, 'POST');
    assert.equal(posted.success, true, JSON.stringify(posted));
    assert.equal(posted.data.status, 'POSTED');

    const festiveRows = spreadsheet.getSheetByName('FestiveWarehouseLog').values.slice(1);
    assert.equal(festiveRows.length, 2);
    // Line 1: ITEM-ADD with IMPORT of 15
    assert.equal(festiveRows[0][1], 'IMPORT');
    assert.equal(festiveRows[0][2], 'ITEM-ADD');
    assert.equal(festiveRows[0][5], 15);
    // Line 2: ITEM-EXP with EXPORT of 5
    assert.equal(festiveRows[1][1], 'EXPORT');
    assert.equal(festiveRows[1][2], 'ITEM-EXP');
    assert.equal(festiveRows[1][5], 5);

    // Verify inventory reflects the addition and subtraction
    const inventory = context.getSimpleInventoryFromLog(session(context, 'warehouse'), 'SITE-1_FESTIVE');
    const itemAdd = inventory.find(i => i.code === 'ITEM-ADD');
    const itemExp = inventory.find(i => i.code === 'ITEM-EXP');
    assert.equal(itemAdd.qty, 15);
    assert.equal(itemExp.qty, -5);
});

function configureDeliveryHarness(harness) {
    const { context, spreadsheet } = harness;
    context.warehouseFestiveMappingsOrEmpty_ = () => [
        { code: 'GLB_FESTIVE', branch: 'GLB', name: 'Global Festive' }
    ];
    context.warehouseIsFestiveWarehouseCode_ = code =>
        String(code || '').trim().toUpperCase() === 'GLB_FESTIVE';
    context.warehouseResolveAuthorizedBranch_ = (actor, requestedCode) => {
        const code = String(requestedCode || '').trim().toUpperCase();
        if (!context.purchaseBranchAllowed_(actor, code)) throw new Error('FORBIDDEN: Branch access denied.');
        if (!['GHN', 'GLB'].includes(code)) throw new Error('INVALID_BRANCH: Unknown branch.');
        return { code, name: code, warehouse: code, site: '' };
    };
    context.getAuthorizedStoreListForActor_ = actor =>
        ['GHN', 'GLB']
            .filter(code => actor.isGlobal || actor.allowedStores.includes(code))
            .map(code => ({ code, name: code, fullName: `Kho ${code}` }));

    const deliveryLog = spreadsheet.insertSheet('DeliveryLogs');
    deliveryLog.appendRow(['Date', 'ID', 'Customer', 'Total', 'Deposit', 'CreatedBy', 'Contact', 'Discount', 'Detail Items (JSON)', 'Store']);

    const lockState = { held: false, acquisitions: 0, releases: 0 };
    context.LockService.getScriptLock = () => ({
        waitLock() {
            assert.equal(lockState.held, false, 'delivery lock should not be acquired recursively');
            lockState.held = true;
            lockState.acquisitions++;
        },
        releaseLock() {
            assert.equal(lockState.held, true, 'delivery lock should be held before release');
            lockState.held = false;
            lockState.releases++;
        }
    });
    const appendRow = deliveryLog.appendRow.bind(deliveryLog);
    deliveryLog.appendRow = row => {
        assert.equal(lockState.held, true, 'delivery rows must be appended while the script lock is held');
        appendRow(row);
    };
    return { deliveryLog, lockState };
}

function deliveryPayload(store) {
    return {
        store,
        customerName: 'Customer',
        grandTotal: 125,
        deposit: 0,
        deliverer: 'Driver',
        contact: '0900000000',
        discPercent: 0,
        items: [{ code: 'ITEM-1', qty: 1 }]
    };
}

test('delivery notes use tenant-wide warehouse sequences and enforce warehouse access', () => {
    const firstTenant = createHarness();
    const { context, spreadsheet } = firstTenant;
    const { deliveryLog, lockState } = configureDeliveryHarness(firstTenant);
    spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    spreadsheet.addUser('ghn-user-2', 'warehouse', 'GHN', 'active', 'GHN');
    spreadsheet.addUser('glb-user', 'warehouse', 'GLB', 'active', 'GLB');

    deliveryLog.values.push(['2026-12-11', 'DN000001', 'Legacy scoped', 10, 0, '', '', 0, '[]', 'GHN']);
    deliveryLog.values.push(['2026-12-11', 'DN000002', 'Legacy unscoped', 10, 0, '', '', 0, '[]', '']);

    const ghnToken = session(context, 'ghn-user');
    const secondGhnToken = session(context, 'ghn-user-2');
    const glbToken = session(context, 'glb-user');
    const ghnNote = context.saveDeliveryNote(ghnToken, deliveryPayload('GHN'));
    const secondGhnNote = context.saveDeliveryNote(secondGhnToken, deliveryPayload('GHN'));
    const glbNote = context.saveDeliveryNote(glbToken, deliveryPayload('GLB'));
    assert.equal(ghnNote.success, true);
    assert.equal(ghnNote.newId, 'GHN-DN00001');
    assert.equal(secondGhnNote.success, true);
    assert.equal(secondGhnNote.newId, 'GHN-DN00002', 'employees in one tenant share the warehouse sequence');
    assert.equal(glbNote.success, true);
    assert.equal(glbNote.newId, 'GLB-DN00001');
    assert.equal(context.getNextDeliveryId(ghnToken, 'GHN'), 'GHN-DN00003');

    deliveryLog.values.push(['2026-12-11', 'GHN-DN00009', 'Imported scoped', 10, 0, '', '', 0, '[]', 'GHN']);
    assert.equal(context.getNextDeliveryId(ghnToken, 'GHN'), 'GHN-DN00010');
    assert.equal(lockState.held, false);
    assert.equal(lockState.acquisitions, lockState.releases);
    assert.deepEqual(
        Array.from(context.getDeliveryWarehouseOptions(ghnToken).warehouses, warehouse => warehouse.code),
        ['GHN']
    );

    assert.deepEqual(
        Array.from(context.getDeliveryList(ghnToken), note => note.store),
        ['GHN', 'GHN', 'GHN', 'GHN']
    );
    assert.throws(() => context.getDeliveryList(ghnToken, 'GLB'), /FORBIDDEN/);
    assert.equal(context.getDeliveryNoteDetail(glbNote.newId, ghnToken).success, false);
    assert.equal(context.getDeliveryNoteDetail(ghnNote.newId, ghnToken).success, true);

    const deniedSave = context.saveDeliveryNote(ghnToken, deliveryPayload('GLB'));
    assert.equal(deniedSave.success, false);
    assert.match(deniedSave.error, /FORBIDDEN/);
    assert.equal(context.saveDeliveryNote(deliveryPayload('GHN')).success, false, 'legacy unauthenticated save must be rejected');
    assert.throws(() => context.getDeliveryList('GHN', 'admin'));

    const festiveNote = context.saveFestiveDeliveryNote(glbToken, deliveryPayload('GLB_FESTIVE'));
    assert.equal(festiveNote.success, true);
    assert.equal(festiveNote.newId, 'GLB_FESTIVE-DN00001');
    assert.equal(context.getNextFestiveDeliveryId(glbToken, 'GLB_FESTIVE'), 'GLB_FESTIVE-DN00002');
    assert.deepEqual(Array.from(context.getFestiveDeliveryList(glbToken, 'GLB_FESTIVE'), note => note.id), [festiveNote.newId]);
    assert.equal(context.getFestiveDeliveryNoteDetail(glbToken, festiveNote.newId).success, true);
    assert.equal(context.getDeliveryNoteDetail(festiveNote.newId, ghnToken).success, false);
    assert.throws(() => context.getFestiveDeliveryList(ghnToken, 'GLB_FESTIVE'), /FORBIDDEN/);

    const adminToken = session(context, 'admin');
    assert.ok(context.getDeliveryList(adminToken).some(note => !note.store), 'global administrators can review unscoped legacy notes');

    const secondTenant = createHarness();
    const secondContext = secondTenant.context;
    configureDeliveryHarness(secondTenant);
    secondTenant.spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    assert.equal(
        secondContext.saveDeliveryNote(session(secondContext, 'ghn-user'), deliveryPayload('GHN')).newId,
        'GHN-DN00001',
        'the same warehouse in another tenant starts its own sequence'
    );
});

test('delivery save reports lock timeout without releasing an unacquired lock or writing a row', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    const { deliveryLog } = configureDeliveryHarness(harness);
    spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    context.LockService.getScriptLock = () => ({
        waitLock() { throw new Error('Delivery lock timeout'); },
        releaseLock() { assert.fail('an unacquired lock must not be released'); }
    });
    context.CacheService.getScriptCache().put('DELIVERY_WRITE_LOCK:ACTIVE:GHN', 'other-worker', 45);

    const result = context.saveDeliveryNote(session(context, 'ghn-user'), deliveryPayload('GHN'));
    assert.equal(result.success, false);
    assert.match(result.error, /Delivery lock timeout/);
    assert.equal(deliveryLog.getLastRow(), 1);
    assert.equal(
        context.getNextDeliveryId(session(context, 'ghn-user'), 'GHN'),
        'GHN-DN00001',
        'previews must not acquire the delivery write lock'
    );
    assert.equal(deliveryLog.getLastRow(), 1, 'preview must not create or append delivery rows');
});

test('delivery save succeeds via dedicated per-warehouse lock even when global ScriptLock is busy', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    const { deliveryLog } = configureDeliveryHarness(harness);
    deliveryLog.appendRow = row => {
        const cache = context.CacheService.getScriptCache();
        const store = String(row[9] || '').trim().toUpperCase();
        assert.ok(cache.get(`DELIVERY_WRITE_LOCK:ACTIVE:${store}`), 'dedicated per-warehouse lock must be held on append');
        deliveryLog.values.push(row.slice());
    };
    spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    spreadsheet.addUser('glb-user', 'warehouse', 'GLB', 'active', 'GLB');
    context.LockService.getScriptLock = () => ({
        tryLock() { return false; },
        releaseLock() { assert.fail('unacquired ScriptLock must not be released'); }
    });

    const regular = context.saveDeliveryNote(session(context, 'ghn-user'), deliveryPayload('GHN'));
    const festive = context.saveFestiveDeliveryNote(session(context, 'glb-user'), deliveryPayload('GLB_FESTIVE'));

    assert.equal(regular.success, true);
    assert.equal(regular.newId, 'GHN-DN00001');
    assert.equal(festive.success, true);
    assert.equal(festive.newId, 'GLB_FESTIVE-DN00001');
    assert.equal(deliveryLog.getLastRow(), 3);
    assert.equal(context.CacheService.getScriptCache().get('DELIVERY_WRITE_LOCK:ACTIVE:GHN'), null);
    assert.equal(context.CacheService.getScriptCache().get('DELIVERY_WRITE_LOCK:ACTIVE:GLB_FESTIVE'), null);
});

test('delivery save repairs duplicate ID if a concurrent write raced without ScriptLock', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    const { deliveryLog } = configureDeliveryHarness(harness);
    spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    context.LockService.getScriptLock = () => ({
        tryLock() { return false; },
        releaseLock() { assert.fail('unacquired ScriptLock must not be released'); }
    });

    let raced = false;
    deliveryLog.appendRow = row => {
        if (!raced) {
            raced = true;
            deliveryLog.values.push(['2026-12-11', 'GHN-DN00001', 'Raced Worker', 50, 0, '', '', 0, '[]', 'GHN', 'race-key-1']);
        }
        deliveryLog.values.push(row.slice());
    };

    const result = context.saveDeliveryNote(
        session(context, 'ghn-user'),
        Object.assign(deliveryPayload('GHN'), { idempotencyKey: 'race-key-2' })
    );
    assert.equal(result.success, true);
    assert.equal(result.newId, 'GHN-DN00002');
    assert.equal(deliveryLog.values[1][1], 'GHN-DN00001');
    assert.equal(deliveryLog.values[2][1], 'GHN-DN00002');
});

test('delivery save deduplicates by idempotencyKey within the same warehouse but isolates across warehouses', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    const { deliveryLog } = configureDeliveryHarness(harness);
    spreadsheet.addUser('multi-user', 'warehouse', 'GHN', 'active', 'GHN,GLB');
    const token = session(context, 'multi-user');

    const first = context.saveDeliveryNote(token, Object.assign(deliveryPayload('GHN'), {
        idempotencyKey: 'idem-key-1'
    }));
    assert.equal(first.success, true);
    assert.equal(first.newId, 'GHN-DN00001');
    assert.equal(deliveryLog.getLastRow(), 2);

    const duplicate = context.saveDeliveryNote(token, Object.assign(deliveryPayload('GHN'), {
        idempotencyKey: 'idem-key-1'
    }));
    assert.equal(duplicate.success, true);
    assert.equal(duplicate.newId, 'GHN-DN00001');
    assert.equal(duplicate.duplicate, true);
    assert.equal(deliveryLog.getLastRow(), 2);

    const otherWarehouse = context.saveDeliveryNote(token, Object.assign(deliveryPayload('GLB'), {
        idempotencyKey: 'idem-key-1'
    }));
    assert.equal(otherWarehouse.success, true);
    assert.equal(otherWarehouse.newId, 'GLB-DN00001');
    assert.notEqual(otherWarehouse.duplicate, true);
    assert.equal(deliveryLog.getLastRow(), 3);
});

test('delivery note saves and reopens every manual line, including a zero-value line', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    configureDeliveryHarness(harness);
    spreadsheet.addUser('ghn-user', 'warehouse', 'GHN', 'active', 'GHN');
    const token = session(context, 'ghn-user');
    const items = [
        { code: '-', name: 'Hamper', unit: 'Lô', qty: 22, price: 0, total: 0 },
        { code: '-', name: 'Delivery box', unit: 'Lô', qty: 2, price: 60000, total: 120000 }
    ];
    const saved = context.saveDeliveryNote(token, {
        ...deliveryPayload('GHN'),
        mode: 'manual',
        manDesc: items[0].name,
        manQty: String(items[0].qty),
        manAmount: '120000',
        items
    });
    assert.equal(saved.success, true, saved.message);
    const reopened = context.getDeliveryNoteDetail(saved.newId, token);
    assert.equal(reopened.success, true, reopened.message);
    assert.equal(reopened.data.mode, 'manual');
    assert.equal(JSON.stringify(reopened.data.items), JSON.stringify(items));
});

test('delivery notes support metadata persistence, update, delete, and Festive ALL listing with authorization', () => {
    const harness = createHarness();
    const { context, spreadsheet } = harness;
    const { deliveryLog } = configureDeliveryHarness(harness);
    context.warehouseFestiveMappingsOrEmpty_ = () => [
        { code: 'GHN_FESTIVE', branch: 'GHN', name: 'GHN Festive' },
        { code: 'GLB_FESTIVE', branch: 'GLB', name: 'Global Festive' }
    ];
    context.warehouseIsFestiveWarehouseCode_ = code =>
        ['GHN_FESTIVE', 'GLB_FESTIVE'].includes(String(code || '').trim().toUpperCase());
    spreadsheet.addUser('multi-user', 'warehouse', 'GHN', 'active', 'GHN,GLB');
    spreadsheet.addUser('other-user', 'warehouse', 'GLB', 'active', 'GLB');
    spreadsheet.addUser('ghn-only', 'warehouse', 'GHN', 'active', 'GHN');
    const multiToken = session(context, 'multi-user');
    const otherToken = session(context, 'other-user');
    const ghnOnlyToken = session(context, 'ghn-only');

    const created = context.saveDeliveryNote(multiToken, Object.assign(deliveryPayload('GHN'), {
        address: '18 Minh Khai, HN',
        shipping: '35.000 đ',
        isCompany: true,
        compName: 'CÔNG TY TEST',
        compTax: '0101234567',
        compAddr: 'Hà Nội',
        payMethod: 'bank',
        bankRef: 'VCB-999',
        datePay: '2026-12-20'
    }));
    assert.equal(created.success, true);
    assert.equal(created.newId, 'GHN-DN00001');

    const detail = context.getDeliveryNoteDetail(created.newId, multiToken);
    assert.equal(detail.success, true);
    assert.equal(detail.data.address, '18 Minh Khai, HN');
    assert.equal(detail.data.shipping, '35.000 đ');
    assert.equal(detail.data.isCompany, true);
    assert.equal(detail.data.compTax, '0101234567');
    assert.equal(detail.data.payMethod, 'bank');
    assert.equal(detail.data.bankRef, 'VCB-999');

    // Update authorized note
    const updated = context.updateDeliveryNote(multiToken, {
        id: created.newId,
        customerName: 'Khách Đã Sửa',
        grandTotal: '250.000 đ',
        deposit: '50.000 đ',
        deliverer: 'Shipper B',
        contact: '0999888777',
        discPercent: 5,
        address: '99 Phố Huế',
        shipping: '20.000 đ',
        payMethod: 'cash',
        items: [{ code: 'SKU-2', name: 'Quà Tết', unit: 'Hộp', qty: 2, price: 125000, total: 250000 }]
    });
    assert.equal(updated.success, true);
    assert.equal(updated.newId, 'GHN-DN00001');
    const updatedDetail = context.getDeliveryNoteDetail(created.newId, multiToken);
    assert.equal(updatedDetail.data.customerName, 'Khách Đã Sửa');
    assert.equal(updatedDetail.data.address, '99 Phố Huế');
    assert.equal(updatedDetail.data.items.length, 1);

    // Unauthorized update / delete must be denied
    const forbiddenUpdate = context.updateDeliveryNote(otherToken, { id: created.newId, customerName: 'Hack' });
    assert.equal(forbiddenUpdate.success, false);
    assert.match(forbiddenUpdate.error, /FORBIDDEN/);
    const forbiddenDelete = context.deleteDeliveryNote(otherToken, created.newId);
    assert.equal(forbiddenDelete.success, false);
    assert.match(forbiddenDelete.error, /FORBIDDEN/);

    // Festive ALL listing returns all authorized Festive warehouses and excludes regular warehouses
    const f1 = context.saveFestiveDeliveryNote(multiToken, deliveryPayload('GHN_FESTIVE'));
    const f2 = context.saveFestiveDeliveryNote(multiToken, deliveryPayload('GLB_FESTIVE'));
    assert.equal(f1.success, true);
    assert.equal(f2.success, true);

    const allFestive = context.getFestiveDeliveryList(multiToken, 'ALL');
    assert.deepEqual(Array.from(allFestive, r => r.id).sort(), ['GHN_FESTIVE-DN00001', 'GLB_FESTIVE-DN00001'].sort());
    const otherFestiveAll = context.getFestiveDeliveryList(otherToken, 'ALL');
    assert.deepEqual(Array.from(otherFestiveAll, r => r.id), ['GLB_FESTIVE-DN00001']);
    assert.throws(() => context.getFestiveDeliveryList(otherToken, 'GHN_FESTIVE'), /FORBIDDEN/);
    assert.throws(() => context.getFestiveDeliveryList(ghnOnlyToken, 'GLB_FESTIVE'), /FORBIDDEN/);

    // Festive update & delete
    const updFestive = context.updateFestiveDeliveryNote(multiToken, {
        id: f1.newId,
        customerName: 'Festive Updated',
        grandTotal: '500.000 đ',
        deposit: '0 đ',
        deliverer: 'Shipper Festive',
        contact: '090111222',
        discPercent: 0,
        address: 'Festive Addr',
        items: [{ code: 'HAMPER-1', name: 'Hamper', unit: 'Set', qty: 1, price: 500000, total: 500000 }]
    });
    assert.equal(updFestive.success, true);
    assert.equal(context.getFestiveDeliveryNoteDetail(multiToken, f1.newId).data.customerName, 'Festive Updated');

    const delFestive = context.deleteFestiveDeliveryNote(multiToken, f1.newId);
    assert.equal(delFestive.success, true);
    assert.equal(context.getFestiveDeliveryNoteDetail(multiToken, f1.newId).success, false);

    // Delete regular note
    const rowsBeforeDelete = deliveryLog.getLastRow();
    const delRegular = context.deleteDeliveryNote(multiToken, created.newId);
    assert.equal(delRegular.success, true);
    assert.equal(delRegular.deletedId, created.newId);
    assert.equal(deliveryLog.getLastRow(), rowsBeforeDelete - 1);
});

test('deleteFestiveMovementVouchers inserts a blank row before deleting all non-frozen rows', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    setup(context);

    const draft = saveDraft(context, 'manager-a', voucherPayload({
        action: 'MOVEMENT_JOURNAL',
        voucherNumber: 'MJTFO-SITE-1_FESTIVE-000001',
        warehouse: 'SITE-1_FESTIVE',
        sourceWarehouse: 'SITE-1_FESTIVE'
    })).data;

    // Simulate Google Sheets strict non-frozen row constraint on every voucher sheet
    ['WarehouseVouchers', 'WarehouseVoucherLines', 'WarehouseVoucherOperations', 'WarehouseVoucherAudit', 'FestiveWarehouseLog'].forEach(name => {
        const sheet = spreadsheet.getSheetByName(name);
        if (!sheet) return;
        sheet._frozenRows = 1;
        sheet._maxRows = sheet.values.length;
        sheet.getFrozenRows = () => sheet._frozenRows;
        sheet.getMaxRows = () => sheet._maxRows;
        sheet.insertRowsAfter = (afterPos, howMany) => {
            sheet._maxRows += howMany;
        };
        sheet.deleteRows = (start, count) => {
            if (sheet._maxRows - count <= sheet._frozenRows) {
                throw new Error('Rất tiếc, không thể xóa tất cả các hàng không được cố định.');
            }
            sheet.values.splice(start - 1, count);
            sheet._maxRows -= count;
        };
    });

    const result = context.deleteFestiveMovementVouchers(session(context, 'manager-a'), [
        { id: draft.id, version: draft.version }
    ]);
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.count, 1);
    assert.equal(spreadsheet.getSheetByName('WarehouseVouchers').getLastRow(), 1);
    assert.ok(spreadsheet.getSheetByName('WarehouseVouchers').getMaxRows() >= 2);
});
