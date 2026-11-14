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
        if (this.sheet.failNextWrite) {
            this.sheet.failNextWrite = false;
            throw new Error('Injected sheet write failure');
        }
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
        this.failNextWrite = false;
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
    appendRow(row) {
        this.values.push(row.slice());
    }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        const warehouses = this.insertSheet('Config_Warehouse');
        warehouses.appendRow(['Store Name', 'Dept', 'Warehouse', 'Site']);
        warehouses.appendRow(['Hanoi Centre', 'RGSTBP', 'S01_17 Kho Tổng Miền Bắc', 'HAN']);
        warehouses.appendRow(['HCM Store', 'RGSHN', 'S02_14 Kho Tổng Miền Nam', 'HCM']);
        this.addUser('buyer', 'buyer', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('approver', 'manager', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('warehouse', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('other-branch', 'manager', 'RGSHN', 'active', 'RGSHN');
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
            getUuid() { uuid++; return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
            formatDate(date, _timezone, _format) {
                const part = value => String(value).padStart(2, '0');
                return `${String(date.getFullYear()).slice(-2)}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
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
            getScriptLock() {
                return { waitLock() {}, releaseLock() {} };
            }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; }
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8'), context);
    return { context, spreadsheet };
}

function token(context, username) {
    return context.createPurchaseSession_(username, 'WEB-aaaaaaaaaaaaaaaa');
}

function orderPayload(orderNumber = 'PO-TEST-001', quantity = 10) {
    return {
        order: {
            orderNumber,
            orderDate: '2026-10-22',
            deliveryDate: '2026-10-27',
            vendorCode: 'SUP-001',
            vendorName: 'Supplier One',
            warehouse: 'S02_14 Kho Tổng Miền Nam',
            items: [{
                code: 'ITEM-001',
                name: 'Test product',
                unit: 'Cái',
                quantity,
                unitPrice: 10000,
                discountPercent: 0,
                vatPercent: 8
            }]
        },
        idempotencyKey: crypto.randomUUID()
    };
}

function createOrder(context, username, payload) {
    return context.purchaseSaveOrder(payload, token(context, username));
}

function approveOrder(context, po, username = 'approver') {
    return context.purchaseApproveOrder({
        poId: po.id,
        expectedVersion: po.version,
        idempotencyKey: crypto.randomUUID()
    }, token(context, username));
}

function receiptRequest(po, quantity, idempotencyKey = crypto.randomUUID()) {
    return {
        poId: po.id,
        warehouse: po.warehouse,
        receiptDate: '2026-10-22',
        deliverer: 'Test driver',
        lines: [{ lineId: po.items[0].lineId, quantity }],
        idempotencyKey
    };
}

test('setup is restricted to global admins and creates the declared schema', () => {
    const { context, spreadsheet } = createHarness();
    const denied = context.setupPurchaseBackend(token(context, 'buyer'));
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'FORBIDDEN');

    const setup = context.setupPurchaseBackend(token(context, 'admin'));
    assert.equal(setup.success, true);
    assert.equal(spreadsheet.getSheetByName('PurchaseOrders').values[0][0], 'SchemaVersion');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').values[0][1], 'Action Type');
});

test('purchase sessions are revalidated against current account status', () => {
    const { context, spreadsheet } = createHarness();
    const buyerToken = token(context, 'buyer');
    assert.equal(context.getPurchaseActor_(buyerToken, null).actor.username, 'buyer');
    assert.equal(context.purchaseGetOrders('invalid-token').code, 'UNAUTHENTICATED');
    spreadsheet.getSheetByName('Users').values[1][14] = 'disabled';
    assert.equal(context.getPurchaseActor_(buyerToken, null).error.code, 'ACCOUNT_DISABLED');
});

test('draft save is idempotent and incomplete header writes require reconciliation', () => {
    const { context, spreadsheet } = createHarness();
    context.setupPurchaseBackend(token(context, 'admin'));
    const payload = orderPayload();
    const first = createOrder(context, 'buyer', payload);
    assert.equal(first.success, true);
    assert.equal(first.data.version, 1);
    const replay = createOrder(context, 'buyer', payload);
    assert.equal(replay.success, true);
    assert.equal(spreadsheet.getSheetByName('PurchaseOrders').getLastRow(), 2);
    assert.equal(spreadsheet.getSheetByName('PurchaseOrderLines').getLastRow(), 2);

    spreadsheet.getSheetByName('PurchaseOrderLines').failNextWrite = true;
    const brokenPayload = orderPayload('PO-TEST-002');
    const failed = createOrder(context, 'buyer', brokenPayload);
    assert.equal(failed.success, false);
    assert.equal(createOrder(context, 'buyer', brokenPayload).code, 'RECOVERY_REQUIRED');
});

test('approval enforces branch, role and separation of duties without corrupting line versions', () => {
    const { context } = createHarness();
    context.setupPurchaseBackend(token(context, 'admin'));
    const payload = orderPayload();
    const created = createOrder(context, 'buyer', payload);
    const forbidden = approveOrder(context, created.data, 'other-branch');
    assert.equal(forbidden.code, 'FORBIDDEN');
    assert.equal(approveOrder(context, created.data, 'buyer').code, 'FORBIDDEN');
    const selfOwned = createOrder(context, 'approver', orderPayload('PO-SELF-001')).data;
    const selfApproval = approveOrder(context, selfOwned, 'approver');
    assert.equal(selfApproval.code, 'SEGREGATION_OF_DUTIES');

    const request = {
        poId: created.data.id,
        expectedVersion: created.data.version,
        idempotencyKey: crypto.randomUUID()
    };
    const approverToken = token(context, 'approver');
    const approved = context.purchaseApproveOrder(request, approverToken);
    assert.equal(approved.success, true);
    assert.equal(approved.data.status, 'APPROVED');
    assert.equal(approved.data.version, created.data.version);
    assert.equal(approved.data.items.length, 1);
    assert.equal(context.purchaseApproveOrder(request, approverToken).success, true);
});

test('partial and complete receipts reconcile with the warehouse ledger and are idempotent', () => {
    const { context, spreadsheet } = createHarness();
    context.setupPurchaseBackend(token(context, 'admin'));
    const saved = createOrder(context, 'buyer', orderPayload()).data;
    const approved = approveOrder(context, saved).data;
    const key = crypto.randomUUID();
    const firstRequest = receiptRequest(approved, 4, key);
    const first = context.purchasePostReceipt(firstRequest, token(context, 'warehouse'));
    assert.equal(first.success, true);
    assert.equal(first.data.status, 'APPROVED');
    assert.equal(first.data.version, approved.version + 1);

    const firstLedgerRows = spreadsheet.getSheetByName('WarehouseLog').getLastRow();
    const firstAuditRows = spreadsheet.getSheetByName('ErpAuditLog').getLastRow();
    const replay = context.purchasePostReceipt(firstRequest, token(context, 'warehouse'));
    assert.equal(replay.success, true);
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), firstLedgerRows);
    assert.equal(spreadsheet.getSheetByName('ErpAuditLog').getLastRow(), firstAuditRows);

    const updatedPo = context.purchaseGetOrders(token(context, 'buyer')).data[0];
    assert.equal(updatedPo.items[0].receivedQuantity, 4);
    const second = context.purchasePostReceipt(receiptRequest(updatedPo, 6), token(context, 'warehouse'));
    assert.equal(second.success, true);
    assert.equal(second.data.status, 'RECEIVED');

    const receiptQuantity = spreadsheet.getSheetByName('PurchaseReceiptLines').values
        .slice(1).reduce((sum, row) => sum + Number(row[7]), 0);
    const ledgerQuantity = spreadsheet.getSheetByName('WarehouseLog').values
        .slice(1).reduce((sum, row) => sum + Number(row[5]), 0);
    assert.equal(receiptQuantity, 10);
    assert.equal(ledgerQuantity, receiptQuantity);
    const auditActions = spreadsheet.getSheetByName('ErpAuditLog').values.slice(1).map(row => row[5]);
    assert.equal(auditActions.filter(action => action === 'CREATE_DRAFT').length, 1);
    assert.equal(auditActions.filter(action => action === 'APPROVE').length, 1);
    assert.equal(auditActions.filter(action => action === 'RECEIVE').length, 2);
    assert.equal(context.purchasePostReceipt(receiptRequest(updatedPo, 1), token(context, 'warehouse')).code, 'INVALID_STATE');
});

test('over-receipt is rejected and a partial-write receipt blocks further postings', () => {
    const { context, spreadsheet } = createHarness();
    context.setupPurchaseBackend(token(context, 'admin'));
    const saved = createOrder(context, 'buyer', orderPayload('PO-TEST-003', 5)).data;
    const approved = approveOrder(context, saved).data;
    assert.equal(context.purchasePostReceipt(receiptRequest(approved, 6), token(context, 'warehouse')).code, 'OVER_RECEIPT');

    spreadsheet.getSheetByName('WarehouseLog').failNextWrite = true;
    const failed = context.purchasePostReceipt(receiptRequest(approved, 5), token(context, 'warehouse'));
    assert.equal(failed.code, 'RECOVERY_REQUIRED');
    const blocked = context.purchasePostReceipt(receiptRequest(approved, 1), token(context, 'warehouse'));
    assert.equal(blocked.code, 'RECOVERY_REQUIRED');
});

test('stale versions, invalid quantities, and cross-branch reads are rejected', () => {
    const { context } = createHarness();
    context.setupPurchaseBackend(token(context, 'admin'));
    const invalidQuantity = createOrder(context, 'buyer', orderPayload('PO-INVALID-001', 0));
    assert.equal(invalidQuantity.code, 'VALIDATION');
    const saved = createOrder(context, 'buyer', orderPayload('PO-TEST-004', 5)).data;
    const stale = context.purchaseSaveOrder({
        ...orderPayload('PO-TEST-004', 7),
        order: { ...orderPayload('PO-TEST-004', 7).order, id: saved.id },
        expectedVersion: 999
    }, token(context, 'buyer'));
    assert.equal(stale.code, 'VERSION_CONFLICT');
    assert.equal(context.purchaseGetOrders(token(context, 'other-branch')).data.length, 0);
});
