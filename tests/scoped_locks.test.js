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
    getDisplayValues() {
        return this.getValues().map(row => row.map(value => String(value == null ? '' : value)));
    }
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
    clearContent() {
        for (let r = 0; r < this.rowCount; r++) {
            const targetRow = this.row - 1 + r;
            if (!this.sheet.rows[targetRow]) continue;
            for (let c = 0; c < this.columnCount; c++) {
                this.sheet.rows[targetRow][this.column - 1 + c] = '';
            }
        }
    }
    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
    setNumberFormat() { return this; }
}

class MockSheet {
    constructor(name, spreadsheet) {
        this.name = name;
        this.spreadsheet = spreadsheet;
        this.rows = [];
    }
    getName() { return this.name; }
    getLastRow() {
        return this.rows.reduce((last, row, idx) =>
            row.some(v => v !== '' && v !== null && v !== undefined) ? idx + 1 : last, 0);
    }
    getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
    getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
    getRange(row, column, rowCount = 1, columnCount = 1) {
        return new MockRange(this, row, column, rowCount, columnCount);
    }
    appendRow(row) { this.rows.push(row.slice()); }
    clearContents() { this.rows = []; }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor(id = 'test-ss') {
        this.id = id;
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array(38).fill('Column'));
        this.addUser('administrator', 'admin', '', 'ALL', 'SecureAdminPass!123');
        this.addUser('worker', 'staff', 'RGSTBP', 'RGSTBP', 'WorkerPass!123');

        const warehouses = this.insertSheet('Config_Warehouse');
        warehouses.appendRow(['Details Store', 'Dept', 'Warehouse', 'Site']);
        warehouses.appendRow(['Branch TBP', 'RGSTBP', 'WH-01', 'SITE-01']);
        warehouses.appendRow(['Branch HN', 'RGSHN', 'WH-02', 'SITE-02']);

        const automate = this.insertSheet('AutomateConfig');
        automate.appendRow(Array(14).fill('Header'));
    }
    addUser(username, role, store, allowedStores, password) {
        const row = Array(38).fill('');
        row[0] = username;
        row[1] = password;
        row[2] = role;
        row[4] = store;
        row[7] = username;
        row[14] = 'Đang sử dụng';
        row[36] = allowedStores;
        this.getSheetByName('Users').appendRow(row);
    }
    getId() { return this.id; }
    getName() { return this.id; }
    getSheets() { return Array.from(this.sheets.values()); }
    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
        const sheet = new MockSheet(name, this);
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createScopedLockHarness() {
    const spreadsheet = new MockSpreadsheet('test-ss');
    const cache = new Map();
    const properties = new Map();
    const deviceId = `WEB-${'a'.repeat(16)}`;
    let uuid = 0;

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Boolean,
        Array,
        Object,
        RegExp,
        Set,
        Map,
        Error,
        isFinite,
        isNaN,
        parseInt,
        parseFloat,
        Logger: { log() {} },
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_alg, value) {
                return Array.from(crypto.createHash('sha256').update(String(value)).digest()).map(b => (b > 127 ? b - 256 : b));
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() {
                uuid++;
                return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`;
            },
            formatDate(date, _tz, pattern) {
                const d = new Date(date);
                if (pattern === 'yyyy-MM-dd') return d.toISOString().slice(0, 10);
                return d.toISOString();
            }
        },
        CacheService: {
            getScriptCache() {
                return {
                    get(key) { return cache.has(key) ? cache.get(key) : null; },
                    put(key, value) { cache.set(key, String(value)); },
                    remove(key) { cache.delete(key); }
                };
            }
        },
        PropertiesService: {
            getScriptProperties() {
                return {
                    getProperty(key) { return properties.has(key) ? properties.get(key) : null; },
                    setProperty(key, value) { properties.set(key, String(value)); },
                    deleteProperty(key) { properties.delete(key); }
                };
            }
        },
        LockService: {
            getScriptLock() {
                return {
                    tryLock() { return false; },
                    waitLock() { throw new Error('Global ScriptLock busy'); },
                    releaseLock() { assert.fail('poisoned global ScriptLock must not be released'); }
                };
            }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; },
            flush() {}
        },
        Session: {
            getScriptTimeZone() { return 'Asia/Ho_Chi_Minh'; },
            getTemporaryActiveUserKey() { return 'test-active-user'; }
        }
    };

    vm.createContext(context);
    for (const file of [
        'purchase_backend.gs',
        'code.gs',
        'activation_backend.gs',
        'tenant_backend.gs',
        'system_backend.gs',
        'retail_pos_backend.gs',
        'tax_backend.gs'
    ]) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
    }

    const activations = context.quickappActivationEnsureSheet_();
    activations.appendRow([
        deviceId, '', 'XPM-TRIAL-001', new Date(), new Date('2099-12-31T23:59:59Z'),
        new Date(), 'TRIAL', 'active test key', new Date('2099-12-31T23:59:59Z'), 30, ''
    ]);

    const adminToken = context.createPurchaseSession_('administrator', deviceId);
    return { context, spreadsheet, cache, properties, deviceId, adminToken };
}

test('user config, system config, chef, activation, and tax currency bypass busy global ScriptLock via scoped locks', () => {
    const { context, spreadsheet, deviceId, adminToken } = createScopedLockHarness();

    // 1. Chef CRUD
    const savedChef = context.saveFoodSafetyChef(adminToken, {
        role: 'Head chef',
        name: 'Chef Minh',
        storeCode: 'RGSTBP'
    });
    assert.equal(savedChef.success, true);
    assert.equal(savedChef.chef.storeCode, 'RGSTBP');
    const deletedChef = context.deleteFoodSafetyChef(adminToken, savedChef.chef.rowNumber, 'RGSTBP');
    assert.equal(deletedChef.success, true);

    // 2. User Permissions + Accounts CRUD
    const savedPerm = context.saveUserModulePermissions(adminToken, 'worker', { 'inventory:view': true });
    assert.equal(savedPerm.success, true);

    const addedUser = context.addNewUser('administrator', 'newstaff', 'StrongPass!123', 'staff', adminToken, 'RGSTBP');
    assert.equal(addedUser.success, true);

    const updatedUser = context.updateUser('newstaff', '', 'manager', adminToken, 'RGSHN', true);
    assert.equal(updatedUser.success, true);

    // 3. System Config, Store Config, POS Manager PIN, Attendance Config
    const savedSys = context.saveSystemConfig({
        companyName: 'Annam Gourmet Co',
        posPin: '123456'
    }, adminToken);
    assert.equal(savedSys.success, true);

    const savedStore = context.saveStoreConfig(adminToken, {
        companyName: 'Branch TBP',
        address: '123 Nguyen Hue'
    });
    assert.equal(savedStore.success, true);

    const verifiedPin = context.verifyPosManagerPin(adminToken, '123456');
    assert.equal(verifiedPin.success, true, verifiedPin.message);

    const initAttendance = context.initializeEmployeeAttendanceSheets(adminToken);
    assert.equal(initAttendance.success, true);
    const savedAttendance = context.saveEmployeeAttendanceConfig(adminToken, {
        profiles: [{
            id: 'canonical-csv',
            name: 'CSV Standard',
            adapter: 'canonical_csv',
            enabled: true,
            delimiter: ',',
            headerRow: 1,
            dateFormat: 'yyyy-MM-dd',
            timeFormat: 'datetime',
            mapping: { employeeId: 0, workDate: 1, checkIn: 2, checkOut: 3, breakMinutes: 4 }
        }]
    });
    assert.equal(savedAttendance.success, true);

    // 4. WebID Activation settings & status
    const savedWebId = context.saveWebIdStoreSettings(adminToken, deviceId, 'RGSTBP', ['worker']);
    assert.equal(savedWebId.store, 'RGSTBP');
    const revokedWebId = context.updateQuickappActivationStatusAdmin(adminToken, deviceId, 'REVOKED');
    assert.equal(revokedWebId.success, true);
    assert.equal(revokedWebId.status, 'REVOKED');

    // 5. Tax functional currency initialization
    const currencyRecords = context.taxEnsureCountryFunctionalCurrency_(spreadsheet, 'AU');
    assert.ok(Array.isArray(currencyRecords) && currencyRecords.length >= 1);
    assert.equal(currencyRecords[0].currencyCode, 'AUD');
});

test('scoped locks isolate contention per store and per module without releasing another owner lock', () => {
    const { context, cache, adminToken } = createScopedLockHarness();

    // Occupy Chef lock only for RGSTBP
    cache.set('QUICKAPP_LOCK:FOOD_SAFETY_CHEF:test-ss:RGSTBP', 'busy-owner');

    const blockedTbpChef = context.saveFoodSafetyChef(adminToken, {
        role: 'Chef',
        name: 'Test TBP',
        storeCode: 'RGSTBP'
    });
    assert.equal(blockedTbpChef.success, false);
    assert.match(blockedTbpChef.message, /LOCK_TIMEOUT/);
    assert.equal(cache.get('QUICKAPP_LOCK:FOOD_SAFETY_CHEF:test-ss:RGSTBP'), 'busy-owner');

    // Different store (RGSHN) and different modules remain unblocked
    const allowedHnChef = context.saveFoodSafetyChef(adminToken, {
        role: 'Chef',
        name: 'Test HN',
        storeCode: 'RGSHN'
    });
    assert.equal(allowedHnChef.success, true);

    const allowedSysCfg = context.saveSystemConfig({ companyName: 'Test Co' }, adminToken);
    assert.equal(allowedSysCfg.success, true);

    const allowedPerm = context.saveUserModulePermissions(adminToken, 'worker', { 'inventory:view': true });
    assert.equal(allowedPerm.success, true);

    // Occupy SYSTEM_CONFIG lock and verify clean failure without deleting the owner's lock
    cache.set('QUICKAPP_LOCK:SYSTEM_CONFIG:test-ss', 'other-owner');
    const blockedSysCfg = context.saveSystemConfig({ companyName: 'Blocked Co' }, adminToken);
    assert.equal(blockedSysCfg.success, false);
    assert.match(blockedSysCfg.error, /LOCK_TIMEOUT/);
    assert.equal(cache.get('QUICKAPP_LOCK:SYSTEM_CONFIG:test-ss'), 'other-owner');
});
