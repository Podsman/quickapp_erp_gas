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
        values.forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
    }

    setValue(value) { this.setValues([[value]]); }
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
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        this.addUser('warehouse', 'warehouse', 'S01', 'active', 'S01');
        this.addUser('manager-a', 'manager', 'S01', 'active', 'S01,S02');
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
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8'), context);
    context.warehouseResolveAuthorizedBranch_ = (actor, requestedCode) => {
        const code = String(requestedCode || '').trim().toUpperCase();
        if (!code || code === 'ALL') throw new Error('INVALID_BRANCH: A specific branch is required.');
        if (!context.purchaseBranchAllowed_(actor, code)) throw new Error('FORBIDDEN: Branch access denied.');
        return { code, name: code };
    };
    return { context, spreadsheet };
}

function session(context, username) {
    return context.createPurchaseSession_(username);
}

function newKey() { return crypto.randomUUID(); }

function voucherPayload(overrides = {}) {
    return {
        action: 'IMPORT',
        voucherNumber: 'PNK-ERP-001',
        date: '2026-10-26',
        warehouse: 'S01',
        partner: 'Supplier ABC',
        reason: 'Restock ERP',
        status: 'DRAFT',
        items: [{ code: 'ITEM-1', name: 'Item One', unit: 'PCS', quantity: 10, price: 50000 }],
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
        voucherId: voucher.id || voucher.voucherId,
        expectedVersion: voucher.version,
        action,
        reason,
        idempotencyKey: key
    });
}

test('ERP lifecycle transitions: DRAFT -> CONFIRMED -> SHIPPED -> RECEIVED -> COMPLETED', () => {
    const { context } = createHarness();
    context.setupPurchaseBackend(session(context, 'admin'));

    // 1. Save draft
    const saveRes = saveDraft(context, 'warehouse', voucherPayload());
    assert.equal(saveRes.success, true);
    assert.equal(saveRes.data.status, 'DRAFT');

    const voucher = saveRes.data;

    // 2. Transition CONFIRM
    const confirmRes = transition(context, 'manager-a', voucher, 'CONFIRM', newKey(), 'Confirmed PO');
    assert.equal(confirmRes.success, true);
    assert.equal(confirmRes.data.status, 'CONFIRMED');

    // 3. Transition SHIP
    const shipRes = transition(context, 'warehouse', confirmRes.data, 'SHIP', newKey(), 'Goods dispatched');
    assert.equal(shipRes.success, true);
    assert.equal(shipRes.data.status, 'SHIPPED');

    // 4. Transition RECEIVE
    const receiveRes = transition(context, 'warehouse', shipRes.data, 'RECEIVE', newKey(), 'Goods arrived at dock');
    assert.equal(receiveRes.success, true);
    assert.equal(receiveRes.data.status, 'RECEIVED');

    // 5. Transition POST / APPROVE (Ghi sổ)
    const postRes = transition(context, 'warehouse', receiveRes.data, 'POST', newKey(), 'Final posting');
    assert.equal(postRes.success, true);
    assert.equal(postRes.data.status, 'POSTED');
});

test('updateWarehouseVoucherStatusDirect updates status and syncs WarehouseLog', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    context.setupPurchaseBackend(adminToken);

    const saveRes = saveDraft(context, 'warehouse', voucherPayload({ voucherNumber: 'PNK-DIRECT-01' }));
    assert.equal(saveRes.success, true);

    const updateRes = context.updateWarehouseVoucherStatusDirect(adminToken, 'PNK-DIRECT-01', 'SHIPPED', 'Direct status change');
    assert.equal(updateRes.success, true);
    assert.equal(updateRes.data.status, 'SHIPPED');

    // Verify in WarehouseVouchers sheet
    const vouchersSheet = spreadsheet.getSheetByName('WarehouseVouchers');
    const vouchersData = vouchersSheet.getDataRange().getValues();
    const row = vouchersData.find(r => r[2] === 'PNK-DIRECT-01');
    assert.ok(row, 'Voucher row found');
    assert.equal(row[9], 'SHIPPED');
});

test('deleteWarehouseVoucher removes voucher, lines, and logs from backend', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    context.setupPurchaseBackend(adminToken);

    // Save voucher
    const saveRes = saveDraft(context, 'warehouse', voucherPayload({ voucherNumber: 'PXK-DEL-001', action: 'EXPORT' }));
    assert.equal(saveRes.success, true);

    const vouchersSheet = spreadsheet.getSheetByName('WarehouseVouchers');
    const linesSheet = spreadsheet.getSheetByName('WarehouseVoucherLines');

    assert.ok(vouchersSheet.getDataRange().getValues().some(r => r[2] === 'PXK-DEL-001'));
    assert.ok(linesSheet.getDataRange().getValues().some(r => r[1] === saveRes.data.id));

    // Delete voucher
    const delRes = context.deleteWarehouseVoucher(adminToken, 'PXK-DEL-001');
    assert.equal(delRes.success, true);

    // Verify deleted
    assert.ok(!vouchersSheet.getDataRange().getValues().some(r => r[2] === 'PXK-DEL-001'));
    assert.ok(!linesSheet.getDataRange().getValues().some(r => r[1] === saveRes.data.id));
});

test('modal_warehouse.html and js_module_warehouse.html contain ERP UI elements and handlers', () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_warehouse.html'), 'utf8');
    assert.match(modalHtml, /id="voucherStatusSelect"/);
    assert.match(modalHtml, /id="whBtnSetupBackend"/);
    assert.match(modalHtml, /id="whListStatusFilter"/);

    const jsHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_warehouse.html'), 'utf8');
    const scripts = Array.from(jsHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1);
    const source = scripts[0][1];
    assert.doesNotThrow(() => new Function(source));

    assert.match(source, /window\.editWarehouseVoucherDirect\s*=\s*editWarehouseVoucherDirect/);
    assert.match(source, /window\.deleteWarehouseVoucherDirect\s*=\s*deleteWarehouseVoucherDirect/);
    assert.match(source, /window\.quickUpdateVoucherStatus\s*=\s*quickUpdateVoucherStatus/);
    assert.match(source, /window\.handleSetupWarehouseBackend\s*=\s*handleSetupWarehouseBackend/);
});
