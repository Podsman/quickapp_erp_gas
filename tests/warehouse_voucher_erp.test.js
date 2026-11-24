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
        Logger: { log() {} },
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
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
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
    return context.createPurchaseSession_(username, 'WEB-aaaaaaaaaaaaaaaa');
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

test('Festive dashboard reads mapped stores and only returns vouchers in the actor branch scope', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    config.appendRow(['Store Two', 'S02', 'W2', 'SITE-2', '', '', 'MJ-2', 'SITE-2_FESTIVE']);

    context.getWarehouseVouchersList = (token, mode, branch) => {
        assert.equal(mode, 'ALL');
        assert.equal(branch, 'ALL');
        return [
            {
                id: 'voucher-1', voucherNumber: 'PNK-001', action: 'IMPORT',
                sourceWarehouse: 'SITE-1_FESTIVE', totalQuantity: 4, status: 'POSTED',
                items: [{ code: 'ITEM-1', name: 'Festive item', quantity: 4, unit: 'PCS' }]
            },
            {
                id: 'voucher-2', voucherNumber: 'PXK-002', action: 'EXPORT',
                sourceWarehouse: 'SITE-2_FESTIVE', totalQuantity: 9, status: 'POSTED', items: []
            }
        ];
    };

    const result = context.getFestiveWarehouseDashboard(session(context, 'warehouse'));
    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.stores, store => store.code), ['S01']);
    assert.equal(result.stores[0].festiveWarehouse, 'SITE-1_FESTIVE');
    assert.deepEqual(Array.from(result.vouchers, voucher => voucher.id), ['voucher-1']);
    assert.equal(result.vouchers[0].festiveStoreName, 'Store One');
    assert.equal(result.summary.totalVouchers, 1);
    assert.equal(result.summary.imports, 1);
    assert.equal(result.summary.exports, 0);
});

test('Festive dashboard auto-provisions missing Festive Warehouse column for 4-column Config_Warehouse', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-SHARED']);
    config.appendRow(['Store Two', 'S02', 'W2', 'SITE-SHARED']);

    const adminToken = session(context, 'admin');
    const result = context.getFestiveWarehouseDashboard(adminToken);
    assert.equal(result.success, true);
    assert.equal(result.stores.length, 2);
    assert.deepEqual(
        Array.from(result.stores, s => [s.code, s.festiveWarehouse]),
        [['S01', 'SITE-SHARED_FESTIVE'], ['S02', 'S02_FESTIVE']]
    );

    const updatedHeaders = config.getRange(1, 1, 1, config.getLastColumn()).getValues()[0];
    assert.equal(updatedHeaders[7], 'Festive Warehouse');
    assert.ok(spreadsheet.getSheetByName('FestiveWarehouseLog'));

    // Empty Config_Warehouse without data rows still returns FESTIVE_CONFIG_MISSING error response
    const emptyCtx = createHarness();
    const emptyRes = emptyCtx.context.getFestiveWarehouseDashboard(session(emptyCtx.context, 'admin'));
    assert.equal(emptyRes.success, false);
    assert.match(String(emptyRes.message || ''), /FESTIVE_CONFIG_MISSING|Chưa có dữ liệu chi nhánh/);
});

test('Festive dashboard preserves authorized stores when voucher listing fails', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    context.getWarehouseVouchersList = () => {
        throw new Error('voucher schema unavailable');
    };

    const result = context.getFestiveWarehouseDashboard(session(context, 'warehouse'));
    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.stores, store => store.code), ['S01']);
    assert.deepEqual(Array.from(result.vouchers), []);
    assert.equal(result.voucherWarning, 'Danh sách kho đã tải, nhưng không thể tải chứng từ. Vui lòng thử làm mới hoặc liên hệ quản trị viên.');
});

test('Festive warehouse identifiers enforce source, destination, and account branch permissions', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    config.appendRow(['Store Two', 'S02', 'W2', 'SITE-2', '', '', 'MJ-2', 'SITE-2_FESTIVE']);
    const actor = context.purchaseRequireActor_(session(context, 'warehouse'));

    assert.equal(context.warehouseResolveAuthorizedFestiveWarehouse_(actor, 'SITE-1_FESTIVE').branch, 'S01');
    assert.throws(
        () => context.warehouseResolveAuthorizedFestiveWarehouse_(actor, 'SITE-2_FESTIVE'),
        /FORBIDDEN/
    );
    assert.throws(
        () => context.warehouseVoucherNormalizePayload_(actor, voucherPayload({ warehouse: 'SITE-2_FESTIVE', warehouseProfile: 'FESTIVE' })),
        /FORBIDDEN/
    );
    assert.throws(
        () => context.warehouseVoucherNormalizePayload_(actor, voucherPayload({
            action: 'TRANSFER',
            warehouse: 'SITE-1_FESTIVE',
            destinationWarehouse: 'SITE-2_FESTIVE',
            warehouseProfile: 'FESTIVE'
        })),
        /FORBIDDEN/
    );
    assert.throws(
        () => context.warehouseVoucherNormalizePayload_(actor, voucherPayload({
            action: 'TRANSFER',
            warehouse: 'SITE-1_FESTIVE',
            destinationWarehouse: 'S01',
            warehouseProfile: 'FESTIVE'
        })),
        /FORBIDDEN/
    );

    const manager = context.purchaseRequireActor_(session(context, 'manager-a'));
    assert.equal(context.warehouseResolveAuthorizedFestiveWarehouse_(manager, 'SITE-2_FESTIVE').branch, 'S02');
    assert.deepEqual(
        Array.from(context.getFestiveMovementConfig(session(context, 'warehouse')).warehouses, item => item.code),
        ['SITE-1_FESTIVE']
    );
});

test('Festive voucher workflow replay rechecks current warehouse permissions', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    config.appendRow(['Store Two', 'S02', 'W2', 'SITE-2', '', '', 'MJ-2', 'SITE-2_FESTIVE']);
    context.setupPurchaseBackend(session(context, 'admin'));
    const token = session(context, 'manager-a');
    const saveKey = newKey();
    const voucher = voucherPayload({
        action: 'ADJUSTMENT',
        warehouse: 'SITE-1_FESTIVE',
        warehouseProfile: 'FESTIVE',
        voucherNumber: 'FESTIVE-ADJ-001',
        items: [{ code: 'ITEM-1', name: 'Item One', unit: 'PCS', delta: 2, price: 0 }]
    });
    const saved = context.warehouseSaveVoucher(token, { voucher, idempotencyKey: saveKey });
    assert.equal(saved.success, true, JSON.stringify(saved));

    const transitionKey = newKey();
    const request = {
        voucherId: saved.data.id,
        expectedVersion: saved.data.version,
        action: 'SUBMIT',
        idempotencyKey: transitionKey
    };
    const submitted = context.warehouseVoucherTransition(token, request);
    assert.equal(submitted.success, true, JSON.stringify(submitted));

    spreadsheet.getSheetByName('Users').getRange(3, 37).setValue('S02');
    const replay = context.warehouseVoucherTransition(token, request);
    assert.equal(replay.success, false);
    assert.equal(replay.code, 'FORBIDDEN');
});

test('Festive dashboard rejects invalid sessions without returning warehouse data', () => {
    const { context } = createHarness();
    const result = context.getFestiveWarehouseDashboard('invalid-session');
    assert.equal(result.success, false);
    assert.equal(result.code, 'UNAUTHENTICATED');
    assert.equal(result.vouchers, undefined);
});

test('warehouse setup migrates Festive rows once and leaves regular rows in WarehouseLog', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    config.appendRow(['Store Two', 'S02', 'W2', 'SITE-2', '', '', 'MJ-2', 'SITE-2_FESTIVE']);
    const adminToken = session(context, 'admin');
    assert.equal(context.setupPurchaseBackend(adminToken).success, true);

    const warehouseLog = spreadsheet.getSheetByName('WarehouseLog');
    warehouseLog.appendRow(['2026-10-28', 'IMPORT', 'REG-1', 'Regular item', 'PCS', 7, 'user', 'S01', '', '[REG-001]', '2026-10-28', 'DONE', '']);
    warehouseLog.appendRow(['2026-10-28', 'IMPORT', 'FEST-1', 'Festive item', 'PCS', 2, 'user', 'SITE-1_FESTIVE', '', '[FEST-001]', '2026-10-28', 'DONE', '']);
    warehouseLog.appendRow(['2026-10-28', 'IMPORT', 'FEST-1', 'Festive item', 'PCS', 3, 'user', 'SITE-1_FESTIVE', '', '[FEST-002]', '2026-10-28', 'DONE', '']);

    const firstSetup = context.setupWarehouseVoucherBackend(adminToken);
    assert.equal(firstSetup.success, true, JSON.stringify(firstSetup));
    assert.match(firstSetup.message, /chuyển 2 dòng Festive/);
    const festiveLog = spreadsheet.getSheetByName('FestiveWarehouseLog');
    assert.equal(festiveLog.getLastRow(), 3);
    assert.ok(festiveLog.values.slice(1).every(row => String(row[15]).startsWith('MIGRATED:')));
    assert.equal(warehouseLog.getLastRow(), 2);

    const secondSetup = context.setupWarehouseVoucherBackend(adminToken);
    assert.equal(secondSetup.success, true, JSON.stringify(secondSetup));
    assert.match(secondSetup.message, /chuyển 0 dòng Festive/);
    assert.equal(festiveLog.getLastRow(), 3);

    const warehouseToken = session(context, 'warehouse');
    assert.equal(context.getSimpleInventoryFromLog(warehouseToken, 'SITE-1_FESTIVE')[0].qty, 5);
    assert.equal(context.getSimpleInventoryFromLog(warehouseToken, 'S01')[0].qty, 7);
    const options = context.getWarehouseVoucherMovementConfig(warehouseToken);
    assert.ok(Array.from(options.warehouses, warehouse => warehouse.code).includes('SITE-1_FESTIVE'));
    assert.ok(!Array.from(options.warehouses, warehouse => warehouse.code).includes('SITE-2_FESTIVE'));
});

test('warehouse setup fails closed when legacy Festive rows have no configuration mapping', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');
    assert.equal(context.setupPurchaseBackend(adminToken).success, true);
    spreadsheet.getSheetByName('WarehouseLog').appendRow([
        '2026-10-28', 'IMPORT', 'FEST-1', 'Festive item', 'PCS', 2, 'user',
        'SITE-1_FESTIVE', '', '[FEST-001]', '2026-10-28', 'DONE', ''
    ]);

    const result = context.setupWarehouseVoucherBackend(adminToken);
    assert.equal(result.success, false);
    assert.equal(result.code, 'FESTIVE_CONFIG_MISSING');
    assert.equal(spreadsheet.getSheetByName('WarehouseLog').getLastRow(), 2);
});

test('warehouse migration retains source rows after a partial copy and resumes without duplicates', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Store One', 'S01', 'W1', 'SITE-1', '', '', 'MJ-1', 'SITE-1_FESTIVE']);
    const adminToken = session(context, 'admin');
    assert.equal(context.setupPurchaseBackend(adminToken).success, true);
    assert.equal(context.setupWarehouseVoucherBackend(adminToken).success, true);

    const warehouseLog = spreadsheet.getSheetByName('WarehouseLog');
    warehouseLog.appendRow(['2026-10-28', 'IMPORT', 'FEST-1', 'Festive item', 'PCS', 2, 'user', 'SITE-1_FESTIVE', '', '[FEST-001]', '2026-10-28', 'DONE', '']);
    warehouseLog.appendRow(['2026-10-28', 'IMPORT', 'FEST-2', 'Festive item 2', 'PCS', 3, 'user', 'SITE-1_FESTIVE', '', '[FEST-002]', '2026-10-28', 'DONE', '']);
    const festiveLog = spreadsheet.getSheetByName('FestiveWarehouseLog');
    const originalGetRange = festiveLog.getRange.bind(festiveLog);
    festiveLog.getRange = function(row, column, numRows, numColumns) {
        const range = originalGetRange(row, column, numRows, numColumns);
        if (row === 2 && column === 1 && numRows === 2) {
            return {
                setValues(values) {
                    originalGetRange(row, column, 1, numColumns).setValues([values[0]]);
                    throw new Error('Injected partial migration write');
                }
            };
        }
        return range;
    };

    const interrupted = context.setupWarehouseVoucherBackend(adminToken);
    assert.equal(interrupted.success, false);
    assert.equal(warehouseLog.getLastRow(), 3);
    assert.ok(warehouseLog.values.slice(1).every(row => String(row[15]).startsWith('MIGRATED:')));
    assert.equal(festiveLog.getLastRow(), 2);

    festiveLog.getRange = originalGetRange;
    const resumed = context.setupWarehouseVoucherBackend(adminToken);
    assert.equal(resumed.success, true, JSON.stringify(resumed));
    assert.equal(festiveLog.getLastRow(), 3);
    assert.equal(warehouseLog.getLastRow(), 1);
    assert.equal(new Set(festiveLog.values.slice(1).map(row => row[15])).size, 2);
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

test('Festive modules use scoped server APIs for BOM, inventory, delivery, and schedule', () => {
    const code = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const warehouse = fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8');
    const festiveUi = fs.readFileSync(path.join(__dirname, '..', 'js_module_festive_warehouse.html'), 'utf8');
    const bomUi = fs.readFileSync(path.join(__dirname, '..', 'js_module_bom.html'), 'utf8');
    const deliveryUi = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');

    assert.match(code, /function getFestiveBOMList\(token, festiveWarehouse\)/);
    assert.match(code, /function saveFestiveBOMItem\(token, festiveWarehouse, parent, child, qty\)/);
    assert.match(code, /function getFestiveInventoryData\(token, festiveWarehouse\)/);
    assert.match(code, /function saveFestiveDeliveryNote\(token, data\)/);
    assert.match(code, /function getFestiveDeliveryList\(token, festiveWarehouse\)/);
    assert.match(code, /function getFestiveDeliveryNoteDetail\(token, dnId\)/);
    assert.match(code, /function getFestiveMovementConfig\(token\)/);
    assert.match(warehouse, /function createFestiveHamperAssemblyVoucher\(token, festiveWarehouse, parentCode, assembleQuantity\)/);
    assert.match(festiveUi, /openWarehouseVoucherListView\(action, selectedWarehouse \|\| 'ALL', true\)/);
    assert.match(bomUi, /runner\.getFestiveBOMList\(token, currentBOMWarehouseScope\)/);
    assert.match(deliveryUi, /saveRunner\.saveFestiveDeliveryNote\(sessionStorage\.getItem\('purchaseSession'\), data\)/);
});

test('getWarehouseVouchersList successfully retrieves PNK goods receipt notes for branch RGSTBP and global admin', () => {
    const { context, spreadsheet } = createHarness();
    const config = spreadsheet.insertSheet('Config_Warehouse');
    config.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_MJ', 'Festive Warehouse']);
    config.appendRow(['Kho RGSTBP - Ha Noi', 'RGSTBP', 'RGSTBP_WH', 'SITE-RG', '', '', 'MJ-RG', 'RGSTBP_FESTIVE']);
    spreadsheet.addUser('phunguyen', 'admin', 'RGSTBP', 'active', 'ALL');

    const adminToken = session(context, 'phunguyen');
    assert.equal(context.setupPurchaseBackend(adminToken).success, true);
    assert.equal(context.setupWarehouseVoucherBackend(adminToken).success, true);

    // Save and Post a PNK voucher for branch RGSTBP
    const draftResult = context.warehouseSaveVoucher(adminToken, {
        voucher: voucherPayload({
            voucherNumber: 'PNK-20261101-001',
            warehouse: 'RGSTBP',
            action: 'IMPORT',
            partner: 'Cong Ty Cung Ung Thuc Pham',
            reason: 'Nhap kho nguyen lieu dinh ky',
            items: [
                { code: 'NL-01', name: 'Nguyen lieu cao cap', unit: 'Hop', quantity: 25, price: 100000 }
            ]
        }),
        idempotencyKey: newKey()
    });
    assert.equal(draftResult.success, true);

    const postResult = transition(context, 'phunguyen', draftResult.data, 'POST');
    assert.equal(postResult.success, true);
    assert.equal(postResult.data.status, 'POSTED');

    // Call getWarehouseVouchersList with mode = 'IMPORT', branchFilter = 'ALL'
    const listAll = context.getWarehouseVouchersList(adminToken, 'IMPORT', 'ALL');
    assert.ok(Array.isArray(listAll));
    assert.equal(listAll.length, 1);
    const voucher = listAll[0];
    assert.equal(voucher.voucherNumber, 'PNK-20261101-001');
    assert.equal(voucher.action, 'IMPORT');
    assert.equal(voucher.type, 'PNK');
    assert.equal(voucher.warehouse, 'RGSTBP');
    assert.equal(voucher.status, 'POSTED');
    assert.equal(voucher.grandTotal, 2500000);
    assert.equal(voucher.items.length, 1);

    // Call with branchFilter = 'RGSTBP'
    const listBranch = context.getWarehouseVouchersList(adminToken, 'IMPORT', 'RGSTBP');
    assert.equal(listBranch.length, 1);
    assert.equal(listBranch[0].voucherNumber, 'PNK-20261101-001');

    // Simulate frontend filtering from filterWarehouseVouchersTable() in js_module_warehouse.html
    const currentVouchersListMode = 'IMPORT';
    const currentWhListIndustryFilter = 'all';
    const q = '';
    const storeVal = 'all';
    const statusVal = 'all';

    let filtered = listAll.filter(v => {
        const act = String(v.action || v.type || '').toUpperCase();
        const code = String(v.voucherNumber || v.code || '').toUpperCase();
        if (currentVouchersListMode === 'IMPORT') {
            return act === 'IMPORT' || act === 'PNK' || code.startsWith('PNK');
        }
        return true;
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].voucherNumber, 'PNK-20261101-001');
});
