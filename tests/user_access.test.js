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
        return this.getValues().map(row => row.map(value => {
            if (value instanceof Date) {
                return `${String(value.getDate()).padStart(2, '0')}/${String(value.getMonth() + 1).padStart(2, '0')}/${value.getFullYear()}`;
            }
            return String(value == null ? '' : value);
        }));
    }
    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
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
    setNumberFormat() { }
}

class MockSheet {
    constructor(name, spreadsheet) { this.name = name; this.spreadsheet = spreadsheet; this.rows = []; }
    getLastRow() { return this.rows.length; }
    getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
    getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
    getIndex() { return this.spreadsheet.order.indexOf(this.name) + 1; }
    setIndex(index) {
        const order = this.spreadsheet.order;
        order.splice(order.indexOf(this.name), 1);
        order.splice(Math.max(0, Math.min(order.length, index - 1)), 0, this.name);
    }
    getRange(row, column, rowCount = 1, columnCount = 1) {
        return new MockRange(this, row, column, rowCount, columnCount);
    }
    appendRow(row) { this.rows.push(row.slice()); }
    deleteRow(row) { this.rows.splice(row - 1, 1); }
    setFrozenRows() { }
    protect() {
        return {
            setDescription() { },
            getEditors() { return []; },
            removeEditors() { },
            canDomainEdit() { return false; },
            setDomainEdit() { }
        };
    }
}

class MockSpreadsheet {
    constructor(id = 'erp-test-sheet') {
        this.sheets = new Map();
        this.order = [];
        this.id = id;
        this.insertSheet('FoodSafetyLog');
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
    getId() { return this.id; }
    getName() { return this.id; }
    getSheets() { return this.order.map(name => this.sheets.get(name)); }
    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name, index) {
        const sheet = new MockSheet(name, this);
        this.sheets.set(name, sheet);
        if (typeof index === 'number') this.order.splice(index, 0, name);
        else this.order.push(name);
        return sheet;
    }
}

function createHarness() {
    const spreadsheet = new MockSpreadsheet();
    const activationSpreadsheet = spreadsheet;
    const legacyActivationSpreadsheet = new MockSpreadsheet();
    const cache = new Map();
    const properties = new Map();
    const spreadsheetsById = new Map([
        [spreadsheet.getId(), spreadsheet],
        ['legacy-activation-test-sheet', legacyActivationSpreadsheet]
    ]);
    let activeUserKey = 'test-active-user';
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
        Logger: { log() { } },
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
            computeHmacSha1Signature(value, key) {
                const keyBuf = Array.isArray(key) ? Buffer.from(key) : Buffer.from(String(key), 'utf8');
                const valBuf = Array.isArray(value) ? Buffer.from(value) : Buffer.from(String(value), 'utf8');
                return Array.from(crypto.createHmac('sha1', keyBuf).update(valBuf).digest()).map(b => (b > 127 ? b - 256 : b));
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() { uuid++; return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
            formatDate(date, _timezone, pattern) {
                const value = new Date(date);
                const yyyy = value.getUTCFullYear();
                const mm = String(value.getUTCMonth() + 1).padStart(2, '0');
                const dd = String(value.getUTCDate()).padStart(2, '0');
                if (pattern === 'yyyy-MM-dd') return `${yyyy}-${mm}-${dd}`;
                if (pattern === 'dd/MM/yyyy') return `${dd}/${mm}/${yyyy}`;
                if (pattern === 'HH:mm') return `${String(value.getUTCHours()).padStart(2, '0')}:${String(value.getUTCMinutes()).padStart(2, '0')}`;
                return value.toISOString();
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
            getScriptLock() { return { waitLock() { }, releaseLock() { } }; }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; },
            openById(id) {
                if (spreadsheetsById.has(id)) return spreadsheetsById.get(id);
                throw new Error('Spreadsheet not found');
            },
            flush() { }
        },
        Session: {
            getScriptTimeZone() { return 'GMT+7'; },
            getTemporaryActiveUserKey() { return activeUserKey; }
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'dashboard_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'tenant_backend.gs'), 'utf8'), context);
    const deviceId = `WEB-${'a'.repeat(16)}`;
    const issuerCalls = [];
    context.UrlFetchApp = {
        fetch(url, options) {
            issuerCalls.push({ url, options: JSON.parse(options.payload) });
            return {
                getResponseCode() { return 200; },
                getContentText() {
                    return JSON.stringify({
                        success: true,
                        message: 'Key verified',
                        expiry: '2099-12-31 23:59:59'
                    });
                }
            };
        }
    };
    const activation = context.activateQuickapp('TEST-KEY-0001', deviceId);
    if (!activation.success) throw new Error(`Failed to initialize activation test fixture: ${activation.message}`);
    const originalLoginUser = context.loginUser;
    context.loginUser = function (username, password, requestedDeviceId, tenantEmail) {
        const selectedDeviceId = requestedDeviceId || deviceId;
        if (arguments.length < 3 &&
            !context.quickappActivationHasActiveBinding_(selectedDeviceId)) {
            const testKey = `TEST-${String(username || 'USER').toUpperCase().replace(/[^A-Z0-9-]/g, '')}-KEY`;
            context.activateQuickapp(testKey, selectedDeviceId);
        }
        return originalLoginUser(username, password, selectedDeviceId, tenantEmail);
    };
    const originalCreatePurchaseSession = context.createPurchaseSession_;
    context.createPurchaseSession_ = (username, requestedDeviceId = deviceId, tenantId, bootstrap) => {
        if (!bootstrap && !context.quickappActivationHasActiveBinding_(requestedDeviceId)) {
            const testKey = `TEST-${String(username || 'USER').toUpperCase().replace(/[^A-Z0-9-]/g, '')}-KEY`;
            context.activateQuickapp(testKey, requestedDeviceId);
        }
        return originalCreatePurchaseSession(username, requestedDeviceId, tenantId, bootstrap);
    };
    return {
        context,
        spreadsheet,
        activationSpreadsheet,
        cache,
        properties,
        spreadsheetsById,
        legacyActivationSpreadsheet,
        deviceId,
        issuerCalls,
        setActiveUserKey(value) { activeUserKey = value; }
    };
}

test('login upgrades a valid legacy password and rejects disabled accounts', () => {
    const { context, spreadsheet } = createHarness();
    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, true);
    assert.match(spreadsheet.getSheetByName('Users').rows[2][1], /^pbkdf2-sha256\$/);
    spreadsheet.getSheetByName('Users').rows[2][14] = 'Đã khóa';
    assert.equal(context.loginUser('worker', 'legacyPassword').success, false);
});

test('tenant login isolates identical usernames, binds sessions to one company, and fails closed without context', () => {
    const { context, properties, spreadsheetsById, deviceId } = createHarness();
    const tenantA = new MockSpreadsheet('tenant-a-spreadsheet');
    const tenantB = new MockSpreadsheet('tenant-b-spreadsheet');
    const registry = new MockSpreadsheet('tenant-registry');
    const tenants = registry.insertSheet('Tenants');
    tenants.appendRow(vm.runInContext('QUICKAPP_TENANT_HEADERS_', context));
    tenants.appendRow([
        'tenant-a-id-1234567890123456', 'a@example.com', 'google-subject-a',
        tenantA.getId(), 'ready', '1', new Date(), new Date(), ''
    ]);
    tenants.appendRow([
        'tenant-b-id-1234567890123456', 'b@example.com', 'google-subject-b',
        tenantB.getId(), 'ready', '1', new Date(), new Date(), ''
    ]);
    spreadsheetsById.set(tenantA.getId(), tenantA);
    spreadsheetsById.set(tenantB.getId(), tenantB);
    spreadsheetsById.set(registry.getId(), registry);
    properties.set('QUICKAPP_TENANT_REGISTRY_SPREADSHEET_ID', registry.getId());
    properties.set('QUICKAPP_TENANT_MODE', 'true');
    context.quickappActivationLoginStore_ = () => '';

    for (let attempt = 0; attempt < 5; attempt++) {
        context.loginUser('worker', 'wrongPassword', deviceId, 'a@example.com');
    }
    const tenantBLogin = context.loginUser('worker', 'legacyPassword', deviceId, 'b@example.com');
    assert.equal(tenantBLogin.success, true);
    assert.equal(context.getPurchaseActor_(tenantBLogin.purchaseSession).actor.tenantId, 'tenant-b-id-1234567890123456');
    assert.equal(context.getPurchaseSpreadsheet_().getId(), tenantB.getId());
    assert.notEqual(
        context.userAccessLoginLockoutKey_('worker', 'tenant-a-id-1234567890123456'),
        context.userAccessLoginLockoutKey_('worker', 'tenant-b-id-1234567890123456')
    );

    const tenantSwitch = context.loginUser('worker', 'legacyPassword', deviceId, 'a@example.com');
    assert.equal(tenantSwitch.success, false);
    assert.equal(tenantSwitch.code, 'TENANT_SESSION_CONFLICT');
    context.logoutPurchaseSession(tenantBLogin.purchaseSession);
    assert.throws(() => context.getPurchaseSpreadsheet_(), /TENANT_SESSION_REQUIRED/);
});

test('new tenant workbooks seed the requested default accounts and require changing both passwords', () => {
    const { context } = createHarness();
    const tenantSpreadsheet = new MockSpreadsheet('tenant-default-users');
    const users = tenantSpreadsheet.getSheetByName('Users');
    users.rows = [vm.runInContext('EMPLOYEE_COLUMNS', context).slice()];
    context.setupErpMasterSheets = () => ({ success: true });
    context.purchaseKnownWarehouses_ = () => ['RGSTBP'];

    context.quickappTenantInitializeWorkbook_(
        { tenantId: 'tenant-default-users-id', email: 'owner@example.com' },
        tenantSpreadsheet
    );

    const rows = users.getDataRange().getValues();
    const admin = rows.find(row => row[0] === 'admin');
    const employee = rows.find(row => row[0] === 'users');
    assert.equal(context.userAccessVerifyPassword_(admin[1], 'admin').valid, true);
    assert.equal(context.userAccessVerifyPassword_(employee[1], '123456').valid, true);
    assert.equal(admin[2], 'admin');
    assert.equal(employee[2], 'staff');
    assert.equal(employee[4], 'RGSTBP');
    assert.equal(admin[37], true);
    assert.equal(employee[37], true);
});

test('tenant mode issues one 30-day trial key bound to a new WebID without calling the paid license issuer', () => {
    const { context, properties, activationSpreadsheet, issuerCalls } = createHarness();
    context.quickappActivationGetSpreadsheet_ = () => activationSpreadsheet;
    properties.set('QUICKAPP_TENANT_MODE', 'true');
    const deviceId = `WEB-${'b'.repeat(16)}`;
    const status = context.getQuickappActivationStatus(deviceId);
    assert.equal(status.success, true);
    assert.equal(status.activated, true);
    assert.equal(status.isTrial, true);
    assert.match(status.trialKey, /^XPM-TRIAL-[A-F0-9]{32}$/);
    assert.equal(status.daysRemaining, 30);
    assert.equal(issuerCalls.length, 1);

    const renewedStatus = context.getQuickappActivationStatus(deviceId);
    assert.equal(renewedStatus.trialKey, status.trialKey);
    assert.equal(renewedStatus.isTrial, true);
    assert.equal(issuerCalls.length, 1);
    const otherDevice = `WEB-${'c'.repeat(16)}`;
    assert.equal(context.activateQuickapp(status.trialKey, otherDevice).success, false);
    const trialRow = activationSpreadsheet.getSheetByName('App_Activations').rows
        .find(row => row[0] === deviceId);
    assert.equal(trialRow[6], 'TRIAL');
});

test('QuickApp activation validates with xpods.vn and stores the key beside FoodSafetyLog', () => {
    const { context, activationSpreadsheet, deviceId, issuerCalls } = createHarness();
    const activationSheet = activationSpreadsheet.getSheetByName('App_Activations');
    assert.ok(activationSheet);
    assert.equal(activationSheet.rows.length, 2);
    const sheetOrder = activationSpreadsheet.order;
    assert.equal(sheetOrder[sheetOrder.indexOf('FoodSafetyLog') + 1], 'App_Activations');
    assert.deepEqual(issuerCalls.at(-1), {
        url: 'https://www.xpods.vn/api/validate-key.php',
        options: {
            key_value: 'TEST-KEY-0001',
            hwid: deviceId,
            remaining_trial_days: 0,
            platform: 'web'
        }
    });

    const status = context.getQuickappActivationStatus(deviceId);
    assert.equal(status.success, true);
    assert.equal(status.activated, true);
    assert.equal(status.expiry, '2099-12-31T16:59:59.000Z');
    const record = activationSheet.rows[1];
    assert.equal(record[0], deviceId);
    assert.equal(record[1], '');
    assert.equal(record[2], 'TEST-KEY-0001');
    assert.equal(record[6], 'ACTIVE');
    assert.equal(record[8].toISOString(), status.expiry);
    assert.ok(record[9] > 0);
});

test('multiple unique keys add time once and are restored without re-entry', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const sheet = activationSpreadsheet.getSheetByName('App_Activations');
    const firstExpiry = context.quickappActivationGetCumulativeExpiry_(
        context.quickappActivationFindAllByDevice_(sheet, deviceId)
    );

    const second = context.activateQuickapp('TEST-KEY-0002', deviceId);
    assert.equal(second.success, true);
    assert.equal(second.keyCount, 2);
    assert.ok(Date.parse(second.expiry) > firstExpiry.getTime());
    assert.equal(sheet.rows.length, 3);

    const repeated = context.activateQuickapp('TEST-KEY-0002', deviceId);
    assert.equal(repeated.success, true);
    assert.equal(repeated.keyCount, 2);
    assert.equal(repeated.expiry, second.expiry);
    assert.equal(sheet.rows.length, 3);

    const status = context.getQuickappActivationStatus(deviceId);
    assert.equal(status.success, true);
    assert.equal(status.activated, true);
    assert.equal(status.keyCount, 2);
    assert.equal(status.expiry, second.expiry);

    context.UrlFetchApp.fetch = () => ({
        getResponseCode() { return 200; },
        getContentText() { return JSON.stringify({ success: false, message: 'Key expired' }); }
    });
    const accumulated = context.getQuickappActivationStatus(deviceId);
    assert.equal(accumulated.success, true);
    assert.equal(accumulated.activated, true);
    assert.equal(accumulated.expiry, second.expiry);
    assert.equal(accumulated.keyCount, 2);
    assert.equal(context.quickappActivationHasActiveBinding_(deviceId), true);
});

test('previously granted keys recover after generic issuer rejection but explicit revocations stay blocked', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const sheet = activationSpreadsheet.getSheetByName('App_Activations');
    const grantedExpiry = sheet.rows[1][8].toISOString();
    sheet.rows[1][6] = 'REVOKED';
    sheet.rows[1][7] = 'Key này không hợp lệ';
    context.UrlFetchApp.fetch = () => ({
        getResponseCode() { return 200; },
        getContentText() { return JSON.stringify({ success: false, message: 'Key này không hợp lệ' }); }
    });

    const restored = context.getQuickappActivationStatus(deviceId);
    assert.equal(restored.success, true);
    assert.equal(restored.activated, true);
    assert.equal(restored.expiry, grantedExpiry);
    assert.equal(sheet.rows[1][6], 'ACTIVE');

    sheet.rows[1][6] = 'REVOKED';
    sheet.rows[1][7] = 'Thu hồi bởi quản trị viên (administrator)';
    const adminRevoked = context.getQuickappActivationStatus(deviceId);
    assert.equal(adminRevoked.success, true);
    assert.equal(adminRevoked.activated, false);
    assert.equal(sheet.rows[1][6], 'REVOKED');

    sheet.rows[1][6] = 'ACTIVE';
    context.UrlFetchApp.fetch = () => ({
        getResponseCode() { return 200; },
        getContentText() { return JSON.stringify({ success: false, message: 'Key đã bị thu hồi' }); }
    });
    const issuerRevoked = context.getQuickappActivationStatus(deviceId);
    assert.equal(issuerRevoked.success, true);
    assert.equal(issuerRevoked.activated, false);
    assert.equal(sheet.rows[1][6], 'REVOKED');
});

test('only administrators can view, preview, assign and clear WebID stores', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const staff = context.createPurchaseSession_('worker');
    const admin = context.createPurchaseSession_('administrator');
    for (const token of [staff, '']) {
        assert.throws(() => context.getWebIdStoreSettings(token));
        assert.throws(() => context.previewWebIdStoreAccounts(token, 'RGSTBP'));
        assert.throws(() => context.saveWebIdStoreSettings(token, deviceId, 'RGSTBP'));
    }
    const settings = context.getWebIdStoreSettings(admin);
    assert.equal(settings.devices[0].id, deviceId);
    assert.ok(settings.stores.some(store => store.code === 'RGSTBP'));
    assert.deepEqual(Array.from(settings.accounts, acc => acc.username), ['administrator', 'worker']);
    assert.deepEqual(Array.from(context.previewWebIdStoreAccounts(admin, 'RGSTBP')), ['worker']);
    assert.throws(() => context.saveWebIdStoreSettings(admin, deviceId, 'MISSING'));
    context.saveWebIdStoreSettings(admin, deviceId, 'RGSTBP');
    assert.equal(context.activateQuickapp('TEST-RENEW-0002', deviceId).success, true);
    assert.equal(context.getWebIdStoreSettings(admin).devices[0].store, 'RGSTBP');
    context.saveWebIdStoreSettings(admin, deviceId, 'RGSHN');
    assert.equal(context.getLoginUserOptions('', deviceId).length, 0);
    context.saveWebIdStoreSettings(admin, deviceId, '');
    assert.ok(activationSpreadsheet.getSheetByName('App_Activations').rows.slice(1).every(row => !row[10]));
    assert.equal(context.getLoginUserOptions('', deviceId).length, 2);
});

test('tenant store assignments are confined to enrolled devices and the current company', () => {
    const { context, properties, deviceId } = createHarness();
    const admin = context.createPurchaseSession_('administrator');
    const actor = context.userAccessRequireAdmin_(admin);
    context.userAccessRequireAdmin_ = () => ({ ...actor, tenantId: 'company-a' });
    assert.equal(context.getWebIdStoreSettings(admin).devices.length, 0);
    assert.throws(() => context.saveWebIdStoreSettings(admin, deviceId, 'RGSTBP'));
    properties.set(context.quickappTenantDeviceStoreKey_('company-a', deviceId), 'inherit');
    context.saveWebIdStoreSettings(admin, deviceId, 'RGSTBP');
    assert.equal(context.quickappActivationLoginStore_(deviceId, 'company-a'), 'RGSTBP');
    assert.equal(context.quickappActivationLoginStore_(deviceId, 'company-b'), '');
    context.saveWebIdStoreSettings(admin, deviceId, '');
    assert.equal(context.quickappActivationLoginStore_(deviceId, 'company-a'), '');
});

test('admin can toggle per-WebID login account visibility and hidden accounts are blocked from login and MFA', () => {
    const { context, spreadsheet, activationSpreadsheet, deviceId } = createHarness();
    const actSheet = activationSpreadsheet.getSheetByName('App_Activations');
    const staff = context.createPurchaseSession_('worker');
    const admin = context.createPurchaseSession_('administrator');
    assert.throws(() => context.getWebIdStoreAccountsList(staff, deviceId, ''));
    assert.throws(() => context.getWebIdStoreAccountsList('', deviceId, ''));

    spreadsheet.addUser('ANNAM GOURMET SYRENA', 'staff', 'RGSTBP', 'RGSTBP', 'StaffPassword2026');

    const initialList = context.getWebIdStoreAccountsList(admin, deviceId, '');
    assert.equal(initialList.deviceId, deviceId);
    assert.equal(initialList.accounts.length, 3);
    assert.equal(initialList.accounts.every(acc => acc.visible === true), true);

    const savedHidden = context.saveWebIdStoreSettings(admin, deviceId, '', ['WORKER', 'ANNAM GOURMET SYRENA']);
    assert.deepEqual(Array.from(savedHidden.hiddenAccounts), ['annam gourmet syrena', 'worker']);
    assert.equal(actSheet.rows[1][11], 'annam gourmet syrena, worker');
    assert.deepEqual(
        Array.from(context.getLoginUserOptions('', deviceId), x => x.username),
        ['administrator']
    );

    const blockedLogin = context.loginUser('worker', 'legacyPassword', deviceId);
    assert.equal(blockedLogin.success, false);
    assert.match(blockedLogin.message, /tắt hiển thị đăng nhập/);
    assert.equal(context.loginUser('ANNAM GOURMET SYRENA', 'StaffPassword2026', deviceId).success, false);

    const updatedList = context.getWebIdStoreAccountsList(admin, deviceId, '');
    const workerEntry = updatedList.accounts.find(acc => acc.username === 'worker');
    assert.equal(workerEntry.visible, false);

    context.saveWebIdStoreSettings(admin, deviceId, '', []);
    assert.equal(actSheet.rows[1][11], '');
    assert.deepEqual(
        Array.from(context.getLoginUserOptions('', deviceId), x => x.username),
        ['administrator', 'worker', 'ANNAM GOURMET SYRENA']
    );
    assert.equal(context.loginUser('worker', 'legacyPassword', deviceId).success, true);

    const workerToken = context.createPurchaseSession_('worker');
    const enrollment = context.userAccessBeginTotpEnrollment(workerToken);
    const counter = Math.floor(Date.now() / 30000);
    context.userAccessConfirmTotpEnrollment(workerToken, context.userAccessTotpCode_(enrollment.secret, counter));
    const mfaLogin = context.loginUser('worker', 'legacyPassword', deviceId);
    assert.equal(mfaLogin.requiresTwoFactor, true);

    context.saveWebIdStoreSettings(admin, deviceId, '', ['worker']);
    const mfaResult = context.verifyUserLoginTotp(mfaLogin.challengeId, context.userAccessTotpCode_(enrollment.secret, counter + 1));
    assert.equal(mfaResult.success, false);
    assert.match(mfaResult.message, /tắt hiển thị đăng nhập/);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][0], 'worker');
});

test('loginUser succeeds after logout even when global ScriptLock is busy', () => {
    const { context, deviceId } = createHarness();
    let released = false;
    context.LockService.getScriptLock = () => ({
        tryLock: () => false,
        releaseLock: () => { released = true; }
    });
    const first = context.loginUser('administrator', 'SecureAdminPass!123', deviceId);
    assert.equal(first.success, true);
    context.logoutPurchaseSession(first.purchaseSession);
    const second = context.loginUser('administrator', 'SecureAdminPass!123', deviceId);
    assert.equal(second.success, true);
    assert.equal(released, false);
});

test('saveWebIdStoreSettings persists store and hidden accounts even when global ScriptLock is busy', () => {
    const { context, deviceId } = createHarness();
    const admin = context.createPurchaseSession_('administrator');
    let released = false;
    context.LockService.getScriptLock = () => ({
        tryLock: () => false,
        releaseLock: () => { released = true; }
    });
    const saved = context.saveWebIdStoreSettings(admin, deviceId, 'RGSTBP', ['worker']);
    assert.equal(saved.id, deviceId);
    assert.equal(saved.store, 'RGSTBP');
    assert.deepEqual(Array.from(saved.hiddenAccounts), ['worker']);
    assert.equal(released, false);
    const settings = context.getWebIdStoreSettings(admin);
    assert.equal(settings.devices[0].store, 'RGSTBP');
    assert.deepEqual(Array.from(settings.devices[0].hiddenAccounts), ['worker']);
});

test('WebID login uses the last assigned store across renewals', () => {
    const { context, spreadsheet, activationSpreadsheet, deviceId } = createHarness();
    const sheet = activationSpreadsheet.getSheetByName('App_Activations');
    const users = spreadsheet.getSheetByName('Users');
    users.rows[2][7] = 'Employee Full Name';
    spreadsheet.addUser('other', 'staff', 'OTHER', 'OTHER', 'StaffPassword2026');
    spreadsheet.addUser('locked', 'staff', 'RGSTBP', 'RGSTBP', 'StaffPassword2026');
    users.rows[4][14] = 'Disabled';
    spreadsheet.addUser('second', 'staff', 'RGSTBP', 'RGSTBP', 'StaffPassword2026');
    sheet.rows[1][10] = ' rgstbp ';
    assert.equal(context.activateQuickapp('TEST-RENEW-0002', deviceId).success, true);
    assert.deepEqual(Array.from(context.getLoginUserOptions('', deviceId), x => [x.username, x.fullName]), [['worker', 'worker'], ['second', 'second']]);
    assert.equal(context.loginUser('other', 'StaffPassword2026', deviceId).success, false);
    assert.equal(context.loginUser('worker', 'legacyPassword', deviceId).success, true);
    sheet.rows.at(-1)[10] = 'OTHER';
    assert.deepEqual(Array.from(context.getLoginUserOptions('', deviceId), x => x.username), ['other']);
    assert.equal(context.loginUser('worker', 'legacyPassword', deviceId).success, false);
    assert.equal(context.getLoginUserOptions('', 'WEB-0000000000000000').length, 0);
    assert.equal(context.getLoginUserOptions('').length, 0);
});

test('activation storage migrates legacy key records into the ERP workbook', () => {
    const { context, properties, spreadsheet, legacyActivationSpreadsheet } = createHarness();
    const currentSheet = spreadsheet.getSheetByName('App_Activations');
    currentSheet.rows[0] = [
        'WebID', 'Username', 'License Key', 'Activated At', 'Expires At',
        'Last Validated At', 'Status', 'Validator Message'
    ];
    currentSheet.rows[1] = currentSheet.rows[1].slice(0, 8);
    properties.set('QUICKAPP_ACTIVATION_SPREADSHEET_ID', 'legacy-activation-test-sheet');
    properties.delete('QUICKAPP_ACTIVATION_MIGRATION_DONE');
    const oldSheet = legacyActivationSpreadsheet.insertSheet('App_Activations');
    oldSheet.appendRow([
        'WebID', 'Username', 'License Key', 'Activated At', 'Expires At',
        'Last Validated At', 'Status', 'Validator Message'
    ]);
    oldSheet.appendRow([
        `WEB-${'c'.repeat(16)}`, '', 'LEGACY-KEY-0001',
        new Date('2026-01-01T00:00:00.000Z'), new Date('2099-12-31T23:59:59.000Z'),
        new Date('2026-01-01T00:00:00.000Z'), 'ACTIVE', 'Key verified'
    ]);

    context.initializeQuickappActivationStorage();

    const migrated = spreadsheet.getSheetByName('App_Activations');
    assert.equal(migrated.rows.length, 3);
    assert.equal(migrated.rows[0][8], 'Cumulative Expires At');
    assert.equal(migrated.rows[0][9], 'Granted Days');
    assert.equal(migrated.rows[0][10], 'Store');
    assert.equal(migrated.rows[0][11], 'Hidden Login Accounts');
    assert.equal(migrated.rows[1][2], 'TEST-KEY-0001');
    assert.equal(migrated.rows[2][0], `WEB-${'c'.repeat(16)}`);
    assert.equal(migrated.rows[2][2], 'LEGACY-KEY-0001');
    assert.equal(migrated.rows[2][8].toISOString(), '2099-12-31T23:59:59.000Z');
    assert.equal(properties.get('QUICKAPP_ACTIVATION_MIGRATION_DONE'), spreadsheet.getId());
});

test('QuickApp activation rejects issuer failures, non-WebID identifiers, and conflicting WebID bindings', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const otherWebId = `WEB-${'b'.repeat(16)}`;
    const activationSheet = activationSpreadsheet.getSheetByName('App_Activations');
    const legacyHardwareReject = context.activateQuickapp('TEST-KEY-0001', 'a'.repeat(64));
    assert.equal(legacyHardwareReject.success, false);
    assert.match(legacyHardwareReject.message, /WebID/);

    const originalFetch = context.UrlFetchApp.fetch;
    context.UrlFetchApp.fetch = () => ({
        getResponseCode() { return 200; },
        getContentText() { return JSON.stringify({ success: false, message: 'Key không hợp lệ' }); }
    });
    const invalid = context.activateQuickapp('INVALID-KEY-123', otherWebId);
    assert.equal(invalid.success, false);
    assert.match(invalid.message, /Key không hợp lệ/);
    assert.equal(activationSheet.rows.length, 2);

    context.UrlFetchApp.fetch = originalFetch;
    const conflict = context.activateQuickapp('TEST-KEY-0001', otherWebId);
    assert.equal(conflict.success, false);
    assert.match(conflict.message, /WebID khác/);
    assert.equal(activationSheet.rows.length, 2);
    assert.equal(context.quickappActivationHasActiveBinding_(deviceId), true);
});

test('QuickApp activation fails closed on missing expiry and distinguishes temporary outages', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const otherWebId = `WEB-${'b'.repeat(16)}`;
    const activationSheet = activationSpreadsheet.getSheetByName('App_Activations');
    context.UrlFetchApp.fetch = () => ({
        getResponseCode() { return 200; },
        getContentText() { return JSON.stringify({ success: true, message: 'Key verified without expiry' }); }
    });
    const missingExpiry = context.activateQuickapp('NO-EXPIRY-KEY', otherWebId);
    assert.equal(missingExpiry.success, false);
    assert.match(missingExpiry.message, /thời hạn hợp lệ/);
    assert.equal(activationSheet.rows.length, 2);

    context.UrlFetchApp.fetch = () => { throw new Error('SSL Error for OFFLINE-KEY-001'); };
    const offline = context.activateQuickapp('OFFLINE-KEY-001', otherWebId);
    assert.equal(offline.success, false);
    assert.equal(offline.temporaryFailure, true);
    assert.equal(offline.diagnostic, 'SSL Error for ***');
    assert.match(offline.message, /SSL Error for \*\*\*/);
    assert.doesNotMatch(offline.message, /OFFLINE-KEY-001/);
    const existingDevice = context.getQuickappActivationStatus(deviceId);
    assert.equal(existingDevice.success, false);
    assert.equal(existingDevice.temporaryFailure, true);
    assert.equal(activationSheet.rows[1][6], 'ACTIVE');

    context.UrlFetchApp.fetch = () => {
        throw new Error('Bạn không có quyền thực hiện lệnh gọi UrlFetchApp.fetch. Các quyền cần có: https://www.googleapis.com/auth/script.external_request.');
    };
    const missingScope = context.activateQuickapp('OFFLINE-KEY-001', otherWebId);
    assert.equal(missingScope.success, false);
    assert.equal(missingScope.temporaryFailure, true);
    assert.match(missingScope.message, /script\.external_request/);

    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'appsscript.json'), 'utf8'));
    assert.ok(Array.isArray(manifest.oauthScopes));
    assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.external_request'));
});

test('login and authenticated purchase sessions require a matching active WebID binding', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const missingBindingLogin = context.loginUser('worker', 'legacyPassword', `WEB-${'b'.repeat(16)}`);
    assert.equal(missingBindingLogin.success, false);
    assert.equal(missingBindingLogin.code, 'ACTIVATION_REQUIRED');
    assert.equal(context.loginUser('worker', 'legacyPassword', deviceId).success, true);

    const session = context.createPurchaseSession_('administrator', deviceId);
    assert.equal(context.getPurchaseActor_(session).actor.username, 'administrator');
    const activationSheet = activationSpreadsheet.getSheetByName('App_Activations');
    activationSheet.rows[1][4] = new Date('2000-01-01T00:00:00.000Z');
    activationSheet.rows[1][8] = new Date('2000-01-01T00:00:00.000Z');
    assert.equal(context.getPurchaseActor_(session).error.code, 'ACTIVATION_REQUIRED');

    const expiredAdminActor = context.getPurchaseActor_(session, ['admin', 'superadmin'], {
        allowExpiredActivation: true
    });
    assert.equal(expiredAdminActor.actor.username, 'administrator');

    const activationList = context.listQuickappActivations(session);
    assert.equal(activationList.success, true);
    assert.equal(activationList.summary.expired, 1);
    assert.equal(activationList.records[0].daysRemaining, 0);

    const updateResult = context.updateQuickappActivationStatusAdmin(session, deviceId, 'REVOKED');
    assert.equal(updateResult.success, true);

    const workerSession = context.createPurchaseSession_('worker', deviceId);
    assert.throws(() => context.listQuickappActivations(workerSession), /FORBIDDEN/);
});

test('login locks an account for five minutes after five incorrect passwords', () => {
    const { context, properties } = createHarness();
    const beforeAttempts = Date.now();
    for (let attempt = 0; attempt < 4; attempt++) {
        assert.match(context.loginUser('worker', 'wrongPassword').message, /Sai tài khoản hoặc mật khẩu/);
    }

    const locked = context.loginUser('worker', 'wrongPassword');
    assert.match(locked.message, /sau 5 phút/);
    assert.equal(context.loginUser('worker', 'legacyPassword').success, false);
    const failureKey = context.userAccessLoginLockoutKey_('worker');
    const failureValue = properties.get(failureKey);
    const lockedUntil = Number(failureValue.split('|')[1]);
    assert.ok(lockedUntil >= beforeAttempts + 5 * 60 * 1000);
    assert.ok(lockedUntil <= Date.now() + 5 * 60 * 1000);

    properties.set(failureKey, '5|' + (Date.now() - 1));
    assert.equal(context.loginUser('worker', 'legacyPassword').success, true);
    assert.equal(properties.has(failureKey), false);
    assert.equal(properties.get('QUICKAPP_ACTIVATION_MIGRATION_DONE'), 'erp-test-sheet');
});

test('successful login resets consecutive failures and prohibited password characters do not count', () => {
    const { context, properties } = createHarness();
    for (let attempt = 0; attempt < 3; attempt++) {
        context.loginUser('worker', 'wrongPassword');
    }
    const failureKey = context.userAccessLoginLockoutKey_('worker');
    const failureStateBeforeRejectedInput = properties.get(failureKey);
    for (const character of '+-=/{}[]()') {
        const rejected = context.loginUser('worker', `wrong${character}Password`);
        assert.equal(rejected.success, false);
        assert.match(rejected.message, /không được chứa các ký tự/);
    }
    assert.equal(properties.get(failureKey), failureStateBeforeRejectedInput);
    assert.equal(context.loginUser('worker', 'legacyPassword').success, true);

    for (let attempt = 0; attempt < 4; attempt++) {
        assert.match(context.loginUser('worker', 'wrongPassword').message, /Sai tài khoản hoặc mật khẩu/);
    }
    assert.match(context.loginUser('worker', 'wrongPassword').message, /sau 5 phút/);
});

test('TOTP codes match RFC 6238 and enrollment stores the secret only after code verification', () => {
    const { context, spreadsheet, properties } = createHarness();
    assert.equal(context.userAccessTotpCode_('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1), '287082');

    const token = context.createPurchaseSession_('worker');
    const pending = context.userAccessBeginTotpEnrollment(token);
    assert.equal(pending.success, true);
    assert.match(pending.provisioningUri, /^otpauth:\/\/totp\//);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][28], '');
    assert.equal(
        properties.has(context.userAccessTotpPropertyKey_('USER_TOTP_SECRET_', 'worker')),
        false
    );

    const currentCounter = Math.floor(Date.now() / 30000);
    const invalid = context.userAccessConfirmTotpEnrollment(token, '00000x');
    assert.equal(invalid.success, false);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][28], '');

    const confirmed = context.userAccessConfirmTotpEnrollment(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter)
    );
    assert.equal(confirmed.success, true);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][28], 'Có');
    assert.equal(
        properties.get(context.userAccessTotpPropertyKey_('USER_TOTP_SECRET_', 'worker')),
        pending.secret
    );
});

test('TOTP login withholds purchase session until a one-use challenge is verified', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const pending = context.userAccessBeginTotpEnrollment(token);
    const currentCounter = Math.floor(Date.now() / 30000);
    assert.equal(context.userAccessConfirmTotpEnrollment(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter)
    ).success, true);

    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, false);
    assert.equal(login.requiresTwoFactor, true);
    assert.equal(typeof login.challengeId, 'string');
    assert.equal(login.purchaseSession, undefined);

    const completed = context.verifyUserLoginTotp(
        login.challengeId,
        context.userAccessTotpCode_(pending.secret, currentCounter + 1)
    );
    assert.equal(completed.success, true, JSON.stringify(completed));
    assert.equal(context.getPurchaseActor_(completed.purchaseSession).actor.username, 'worker');
    assert.equal(context.verifyUserLoginTotp(login.challengeId, '123456').success, false);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][28], 'Có');
});

test('changing the device store during MFA prevents session creation', () => {
    const { context, activationSpreadsheet, deviceId } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const enrollment = context.userAccessBeginTotpEnrollment(token);
    const counter = Math.floor(Date.now() / 30000);
    context.userAccessConfirmTotpEnrollment(token, context.userAccessTotpCode_(enrollment.secret, counter));
    const login = context.loginUser('worker', 'legacyPassword', deviceId);
    assert.equal(login.requiresTwoFactor, true);
    activationSpreadsheet.getSheetByName('App_Activations').rows[1][10] = 'OTHER';
    const result = context.verifyUserLoginTotp(login.challengeId, context.userAccessTotpCode_(enrollment.secret, counter + 1));
    assert.equal(result.success, false);
    assert.match(result.message, /store/);
    assert.equal(result.purchaseSession, undefined);
});

test('TOTP login challenge expires and failed codes apply the existing account lockout', () => {
    const { context, cache, properties } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const pending = context.userAccessBeginTotpEnrollment(token);
    const currentCounter = Math.floor(Date.now() / 30000);
    assert.equal(context.userAccessConfirmTotpEnrollment(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter)
    ).success, true);

    const expiredLogin = context.loginUser('worker', 'legacyPassword');
    const expiredKey = context.userAccessMfaChallengeKey_(expiredLogin.challengeId);
    const expiredState = JSON.parse(cache.get(expiredKey));
    expiredState.expiresAt = Date.now() - 1;
    cache.set(expiredKey, JSON.stringify(expiredState));
    assert.equal(context.verifyUserLoginTotp(expiredLogin.challengeId, '000000').code, 'MFA_CHALLENGE_EXPIRED');

    const failureKey = context.userAccessLoginLockoutKey_('worker');
    const login = context.loginUser('worker', 'legacyPassword');
    for (let attempt = 0; attempt < 4; attempt++) {
        assert.equal(context.verifyUserLoginTotp(login.challengeId, 'not-a-code').success, false);
    }
    const locked = context.verifyUserLoginTotp(login.challengeId, 'not-a-code');
    assert.equal(locked.code, 'LOGIN_LOCKED');
    assert.match(properties.get(failureKey), /^5\|\d+$/);
    assert.equal(context.loginUser('worker', 'legacyPassword').success, false);
});

test('TOTP disable requires a fresh code and admin reset is restricted to administrators', () => {
    const { context, spreadsheet, properties } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const pending = context.userAccessBeginTotpEnrollment(token);
    const currentCounter = Math.floor(Date.now() / 30000);
    assert.equal(context.userAccessConfirmTotpEnrollment(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter)
    ).success, true);
    assert.equal(context.userAccessDisableTotp(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter)
    ).success, false);
    assert.equal(context.userAccessDisableTotp(
        token,
        context.userAccessTotpCode_(pending.secret, currentCounter + 1)
    ).success, true);
    assert.equal(spreadsheet.getSheetByName('Users').rows[2][28], 'Không');

    const reEnrollment = context.userAccessBeginTotpEnrollment(token);
    assert.equal(reEnrollment.success, true);
    const denied = context.userAccessAdminResetTotp(token, 'worker');
    assert.equal(denied.success, false);
    assert.equal(context.userAccessAdminResetTotp(context.createPurchaseSession_('administrator'), 'worker').success, true);
    assert.equal(
        properties.has(context.userAccessTotpPropertyKey_('USER_TOTP_SECRET_', 'worker')),
        false
    );
});

test('POS manager PIN is saved server-side, verified without disclosure, and throttled', () => {
    const { context, properties } = createHarness();
    const adminToken = context.createPurchaseSession_('administrator');
    const staffToken = context.createPurchaseSession_('worker');
    assert.equal(context.savePosManagerPin(staffToken, '2468').success, false);
    assert.equal(context.savePosManagerPin(adminToken, '24a8').success, false);
    assert.equal(context.savePosManagerPin(adminToken, '2468').success, true);
    assert.equal(properties.get('SYSCFG_SECRET_posPin'), '2468');
    assert.equal(context.verifyPosManagerPin(staffToken, '2468').success, true);

    for (let attempt = 0; attempt < 4; attempt++) {
        assert.equal(context.verifyPosManagerPin(staffToken, '9999').code, 'INVALID_PIN');
    }
    assert.equal(context.verifyPosManagerPin(staffToken, '9999').code, 'PIN_LOCKED');
    assert.equal(context.verifyPosManagerPin(staffToken, '2468').code, 'PIN_LOCKED');
});

test('password changes require the active account password and persist a hash', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('administrator');
    const invalidResult = context.changePassword('administrator', 'SecureAdminPass!123', 'SecureAdmin+Pass!456', token);
    assert.equal(invalidResult.success, false);
    const result = context.changePassword('administrator', 'SecureAdminPass!123', 'SecureAdminPass!456', token);
    assert.equal(result.success, true);
    assert.match(spreadsheet.getSheetByName('Users').rows[1][1], /^pbkdf2-sha256\$/);
    const updatedLogin = context.loginUser('administrator', 'SecureAdminPass!456');
    assert.equal(updatedLogin.success, true, JSON.stringify(updatedLogin));
    assert.equal(context.changePassword('worker', 'legacyPassword', 'SecureWorkerPass!456', token).success, false);
});

test('default accounts are blocked from ERP APIs until their required first-login password change', () => {
    const { context, spreadsheet } = createHarness();
    const users = spreadsheet.getSheetByName('Users');
    users.rows[0].push('MustChangePassword');
    users.rows[1].push(true);
    const login = context.loginUser('administrator', 'SecureAdminPass!123');
    assert.equal(login.success, true);
    assert.equal(login.mustChangePassword, true);
    assert.equal(context.getPurchaseActor_(login.purchaseSession).error.code, 'PASSWORD_CHANGE_REQUIRED');

    const changed = context.changePassword(
        'administrator',
        'SecureAdminPass!123',
        'NewSecureAdminPass!456',
        login.purchaseSession
    );
    assert.equal(changed.success, true);
    assert.equal(users.rows[1][37], false);
    assert.equal(context.getPurchaseActor_(login.purchaseSession).actor.username, 'administrator');
});

test('new accounts reject passwords that the login form does not accept', () => {
    const { context } = createHarness();
    const token = context.createPurchaseSession_('administrator');
    const result = context.addNewUser(
        'administrator',
        'newaccount',
        'Strong+Password!2026',
        'staff',
        token,
        'RGSTBP'
    );
    assert.equal(result.success, false);
    assert.match(result.message, /không được chứa các ký tự/);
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

test('login dropdown exposes active usernames with full names and warehouse lookup uses the configured spreadsheet', () => {
    const { context, spreadsheet } = createHarness();
    const usersSheet = spreadsheet.getSheetByName('Users');
    usersSheet.rows[0][0] = 'Username';
    usersSheet.rows[0][7] = 'FullName';
    usersSheet.rows[0][8] = 'Address';
    usersSheet.rows[1][7] = 'Administrator Full Name';
    usersSheet.rows[1][8] = '18 Hai Ba Trung, Hanoi';
    usersSheet.rows[2][7] = 'Worker Full Name';
    usersSheet.rows[2][8] = '51 Xuan Dieu, Hanoi';
    spreadsheet.addUser('disabled', 'staff', 'RGSTBP', 'RGSTBP', 'StrongDisabledPass!2026');
    usersSheet.rows[3][14] = 'Đã khóa';

    const options = context.getLoginUserOptions('', `WEB-${'a'.repeat(16)}`);
    assert.deepEqual(JSON.parse(JSON.stringify(Array.from(options))), [
        { username: 'administrator', fullName: 'Administrator Full Name' },
        { username: 'worker', fullName: 'Worker Full Name' }
    ]);

    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, true);
    assert.equal(login.username, 'worker');
    assert.equal(login.fullName, 'Worker Full Name');
    assert.equal(login.address, '51 Xuan Dieu, Hanoi');
    const profile = context.getUserStoreDetails(login.purchaseSession);
    assert.equal(profile.username, 'worker');
    assert.equal(profile.fullName, 'Worker Full Name');
    assert.equal(profile.address, '51 Xuan Dieu, Hanoi');

    context.SpreadsheetApp.getActiveSpreadsheet = () => null;
    context.getMasterSpreadsheet = () => spreadsheet;
    assert.deepEqual(
        Array.from(context.getStoreListFromConfig_(), store => store.code),
        ['RGSTBP', 'RGSHN']
    );
    assert.equal(context.resolveStoreName('RGSTBP', 'worker'), 'Branch One');

    spreadsheet.addUser(
        'multiWarehouseStaff',
        'staff',
        'RGSTBP',
        'RGSTBP,RGSHN',
        'StrongMultiStorePass!2026'
    );
    spreadsheet.getSheetByName('Users').rows[4][8] = 'Account specific address';
    const multiStoreLogin = context.loginUser('multiWarehouseStaff', 'StrongMultiStorePass!2026');
    assert.equal(context.getUserStoreDetails(multiStoreLogin.purchaseSession).address, 'Account specific address');
    assert.deepEqual(
        Array.from(context.getStoreListFromConfig(multiStoreLogin.purchaseSession), store => store.code),
        ['RGSTBP', 'RGSHN']
    );
    const multiStoreOptions = context.getAuthorizedWarehouseOptions(multiStoreLogin.purchaseSession);
    assert.deepEqual(Array.from(multiStoreOptions.stores, store => store.code), ['RGSTBP', 'RGSHN']);
    assert.equal(multiStoreOptions.canSelectAll, false);
    assert.equal(multiStoreOptions.defaultStore, 'RGSTBP');

    const adminOptions = context.getAuthorizedWarehouseOptions(context.createPurchaseSession_('administrator'));
    assert.deepEqual(Array.from(adminOptions.stores, store => store.code), ['RGSTBP', 'RGSHN']);
    assert.equal(adminOptions.canSelectAll, true);
    assert.equal(adminOptions.defaultStore, 'ALL');
    assert.throws(() => context.getAuthorizedWarehouseOptions(''));
});

test('login fullname lookup falls back to the schema FullName column when its header is unrecognized', () => {
    const { context, spreadsheet } = createHarness();
    const usersSheet = spreadsheet.getSheetByName('Users');
    usersSheet.rows[0][0] = 'Username';
    usersSheet.rows[0][7] = 'Employee Display Name';
    usersSheet.rows[1][7] = 'Administrator Full Name';
    usersSheet.rows[2][7] = 'Worker Full Name';

    assert.deepEqual(
        JSON.parse(JSON.stringify(Array.from(context.getLoginUserOptions('', `WEB-${'a'.repeat(16)}`)))),
        [
            { username: 'administrator', fullName: 'Administrator Full Name' },
            { username: 'worker', fullName: 'Worker Full Name' }
        ]
    );

    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, true);
    assert.equal(login.username, 'worker');
    assert.equal(login.fullName, 'Worker Full Name');
});

test('login and profile resolve fullname headers with Vietnamese labels and non-canonical column positions', () => {
    const { context, spreadsheet } = createHarness();
    const usersSheet = spreadsheet.getSheetByName('Users');
    usersSheet.rows[0][0] = 'Username';
    usersSheet.rows[0][9] = 'Họ tên nhân viên';
    usersSheet.rows[1][9] = 'Administrator Full Name';
    usersSheet.rows[2][9] = 'Worker Full Name';

    const login = context.loginUser('worker', 'legacyPassword');
    assert.equal(login.success, true);
    assert.equal(login.username, 'worker');
    assert.equal(login.fullName, 'Worker Full Name');

    const profile = context.getUserStoreDetails(login.purchaseSession);
    assert.equal(profile.username, 'worker');
    assert.equal(profile.fullName, 'Worker Full Name');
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

test('replacing permissions batches existing keys and leaves other users intact', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('administrator');
    const grants = Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['inventory:item' + i, true]));
    assert.equal(context.saveUserModulePermissions(token, 'worker', grants).success, true);
    assert.equal(context.saveUserModulePermissions(token, 'manager', grants).success, true);
    const sheet = spreadsheet.getSheetByName('UserModulePermissions');
    const getRange = sheet.getRange.bind(sheet);
    let writes = 0;
    sheet.getRange = (...args) => {
        const range = getRange(...args);
        const setValues = range.setValues.bind(range);
        range.setValues = values => { writes++; return setValues(values); };
        return range;
    };
    delete grants['inventory:item1'];
    grants['inventory:new'] = true;
    assert.equal(context.saveUserModulePermissions(token, 'worker', grants).success, true);
    assert.equal(writes, 2);
    const worker = context.getUserModulePermissions(token, 'worker').data.permissions;
    assert.equal(worker['inventory:item1'], false);
    assert.equal(worker['inventory:new'], true);
    assert.equal(context.getUserModulePermissions(token, 'manager').data.permissions['inventory:item1'], true);
});

test('employee access is restricted to assigned branches and generated IDs use Sheet rows', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('branchManager', 'manager', 'RGSTBP', 'RGSTBP', 'StrongManagerPass!2026');
    spreadsheet.addUser('otherBranchStaff', 'staff', 'RGSHN', 'RGSHN', 'StrongStaffPass!2026');
    spreadsheet.addUser('sharedAccessStaff', 'staff', 'RGSHN', 'RGSTBP', 'StrongStaffPass!2026');
    const token = context.createPurchaseSession_('branchManager');

    const result = context.getEmployeesFullData(token);
    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.employees, employee => employee.username), ['worker', 'branchManager']);
    const sharedStoreUser = spreadsheet.getSheetByName('Users').rows.find(row => row[0] === 'sharedAccessStaff');
    const deniedEdit = context.saveEmployeeFullData({
        username: 'sharedAccessStaff',
        fullName: 'Changed Across Stores',
        workStatus: 'Đang làm việc',
        accountStatus: 'Đang sử dụng'
    }, 'branchManager', token);
    assert.equal(deniedEdit.success, false);
    assert.equal(sharedStoreUser[7], 'sharedAccessStaff');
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

    const updated = context.saveEmployeeFullData({
        empId: created.empId,
        username: 'newStaff',
        fullName: 'Updated Staff',
        role: 'staff',
        store: 'RGSTBP',
        allowedStores: 'RGSTBP',
        workStatus: 'Đang làm việc',
        accountStatus: 'Đang sử dụng',
        twoFactor: 'Có'
    }, 'branchManager', token);
    assert.equal(updated.success, true);
    assert.equal(spreadsheet.getSheetByName('Users').rows.at(-1)[7], 'Updated Staff');
    assert.equal(spreadsheet.getSheetByName('Users').rows.at(-1)[28], 'Không');
});

test('managers can soft-delete only staff whose primary store is in their scope', () => {
    const { context, spreadsheet } = createHarness();
    spreadsheet.addUser('branchManager', 'manager', 'RGSTBP', 'RGSTBP', 'StrongManagerPass!2026');
    spreadsheet.addUser('branchStaff', 'staff', 'RGSTBP', 'RGSTBP', 'StrongStaffPass!2026');
    spreadsheet.addUser('otherBranchStaff', 'staff', 'RGSHN', 'RGSTBP', 'StrongStaffPass!2026');
    spreadsheet.addUser('branchAdmin', 'admin', 'RGSTBP', 'RGSTBP', 'StrongAdminPass!2026');
    spreadsheet.addUser('adminStoreStaff', 'staff', 'RGSTBP', 'RGSTBP', 'StrongStaffPass!2026');
    const token = context.createPurchaseSession_('branchManager');

    const allowed = context.deleteEmployeeData('branchStaff', 'branchManager', token);
    assert.equal(allowed.success, true);
    assert.equal(spreadsheet.getSheetByName('Users').rows.find(row => row[0] === 'branchStaff')[14], 'Đã khóa');

    const outOfScope = context.deleteEmployeeData('otherBranchStaff', 'branchManager', token);
    assert.equal(outOfScope.success, false);
    assert.match(outOfScope.message, /FORBIDDEN/);
    assert.equal(spreadsheet.getSheetByName('Users').rows.find(row => row[0] === 'otherBranchStaff')[14], 'Đang sử dụng');

    const adminToken = context.createPurchaseSession_('branchAdmin');
    const adminDelete = context.deleteEmployeeData('adminStoreStaff', 'branchAdmin', adminToken);
    assert.equal(adminDelete.success, true);
    assert.equal(spreadsheet.getSheetByName('Users').rows.find(row => row[0] === 'adminStoreStaff')[14], 'Đã khóa');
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

test('dashboard KPIs read live store-scoped data and reject unauthorized stores', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const invoice = spreadsheet.insertSheet('InvoiceLog');
    invoice.appendRow(['Invoice ID', 'Date', 'Store', 'Grand Total', 'Details']);
    const today = new Date();
    invoice.appendRow(['INV-1', today, 'RGSTBP', 120, JSON.stringify([{ code: 'SKU-1', name: 'One', q: 2, total: 120 }])]);
    invoice.appendRow(['INV-2', today, 'RGSHN', 900, JSON.stringify([{ code: 'SKU-2', name: 'Two', q: 9, total: 900 }])]);

    const sales = spreadsheet.insertSheet('SalesOrders');
    sales.appendRow(['OrderId', 'OrderDate', 'Branch', 'GrandTotal', 'Status']);
    sales.appendRow(['SO-1', today, 'RGSTBP', 80, 'COMPLETED']);
    sales.appendRow(['SO-2', today, 'RGSTBP', 500, 'CANCELLED']);

    const lines = spreadsheet.insertSheet('SalesOrderLines');
    lines.appendRow(['OrderId', 'ItemCode', 'ItemName', 'Quantity', 'TotalAmount']);
    lines.appendRow(['SO-1', 'SKU-1', 'One', 1, 80]);

    const master = spreadsheet.insertSheet('Query result');
    master.appendRow(['i', 'wHN']);
    master.appendRow(['SKU-1', 40]);

    const result = context.getDashboardKpis(token, 'RGSTBP');
    assert.equal(result.success, true);
    assert.equal(result.store, 'RGSTBP');
    assert.deepEqual(Array.from(result.stores), ['RGSTBP']);
    assert.equal(result.kpis.posInvoices.status, 'ready');
    assert.equal(result.kpis.posInvoices.value.count, 1);
    assert.equal(result.kpis.revenueTrend.value.today, 200);
    assert.deepEqual(Array.from(result.kpis.bestSellers.value, item => [item.code, item.quantity]), [['SKU-1', 3]]);
    assert.deepEqual(JSON.parse(JSON.stringify(result.kpis.grossMargin.value)), {
        revenue: 200,
        cost: 120,
        grossMargin: 80,
        costCoverage: 1
    });

    const unauthorized = context.getDashboardKpis(token, 'RGSHN');
    assert.equal(unauthorized.success, false);
    assert.match(unauthorized.error, /FORBIDDEN/);
});

test('dashboard KPI source failures remain unavailable instead of becoming zero', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const invoice = spreadsheet.insertSheet('InvoiceLog');
    invoice.appendRow(['Invoice ID', 'Date', 'Store']);

    const result = context.getDashboardKpis(token, 'RGSTBP');
    assert.equal(result.success, true);
    assert.equal(result.kpis.posInvoices.status, 'unavailable');
    assert.equal(result.kpis.posInvoices.value, null);
    assert.match(result.kpis.posInvoices.reason, /Grand Total/);
    assert.equal(result.kpis.detention.status, 'unavailable');
});

test('dashboard ALL scope contains only authorized stores and calculates real day periods', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('administrator');
    const invoice = spreadsheet.insertSheet('InvoiceLog');
    invoice.appendRow(['Invoice ID', 'Date', 'Store', 'Grand Total', 'Details']);
    const today = context.dashboardDateKey_(new Date());
    const previousBusinessDay = context.dashboardPreviousBusinessDay_(today);
    const sevenDaysAgo = context.dashboardAddDays_(today, -6);
    invoice.appendRow(['INV-TODAY', today, 'RGSTBP', 100, '[]']);
    invoice.appendRow(['INV-PREV', previousBusinessDay, 'RGSHN', 200, '[]']);
    invoice.appendRow(['INV-SEVEN', sevenDaysAgo, 'RGSHN', 300, '[]']);
    invoice.appendRow(['INV-OUTSIDE', today, 'UNCONFIGURED', 9000, '[]']);

    const sales = spreadsheet.insertSheet('SalesOrders');
    sales.appendRow(['OrderId', 'OrderDate', 'Branch', 'GrandTotal', 'Status']);

    const result = context.getDashboardKpis(token, 'ALL');
    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.stores), ['RGSTBP', 'RGSHN']);
    assert.equal(result.kpis.revenueTrend.value.today, 100);
    assert.equal(result.kpis.revenueTrend.value.previousBusinessDay, 200);
    assert.equal(result.kpis.revenueTrend.value.trailingSevenDays[0].date, sevenDaysAgo);
    assert.equal(result.kpis.revenueTrend.value.trailingSevenDays[0].total, 300);
    assert.deepEqual(
        JSON.parse(JSON.stringify(result.kpis.branchComparison.value.stores)),
        [{ store: 'RGSTBP', revenue: 100 }, { store: 'RGSHN', revenue: 0 }]
    );
});

test('dashboard gross margin does not estimate missing cost data', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('worker');
    const invoice = spreadsheet.insertSheet('InvoiceLog');
    invoice.appendRow(['Invoice ID', 'Date', 'Store', 'Grand Total', 'Details']);
    invoice.appendRow(['INV-1', new Date(), 'RGSTBP', 120, JSON.stringify([{ code: 'SKU-1', name: 'One', q: 2, total: 120 }])]);
    const sales = spreadsheet.insertSheet('SalesOrders');
    sales.appendRow(['OrderId', 'OrderDate', 'Branch', 'GrandTotal', 'Status']);
    const lines = spreadsheet.insertSheet('SalesOrderLines');
    lines.appendRow(['OrderId', 'ItemCode', 'ItemName', 'Quantity', 'TotalAmount']);

    const result = context.getDashboardKpis(token, 'RGSTBP');
    assert.equal(result.kpis.grossMargin.status, 'unavailable');
    assert.equal(result.kpis.grossMargin.value, null);
    assert.match(result.kpis.grossMargin.reason, /Query result/);
});

test('warehouse timeline, schedule, export data, and status updates require token and branch scope', () => {
    const { context, spreadsheet } = createHarness();
    const warehouseConfig = spreadsheet.getSheetByName('Config_Warehouse');
    warehouseConfig.getRange(1, 5).setValue('Festive Warehouse');
    warehouseConfig.getRange(2, 5).setValue('RGSTBP_FESTIVE');
    const festiveWarehouseLog = spreadsheet.insertSheet('FestiveWarehouseLog');
    festiveWarehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    const warehouseLog = spreadsheet.insertSheet('WarehouseLog');
    warehouseLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Vendor']);
    warehouseLog.appendRow([new Date(), 'EXPORT', 'SKU-1', 'Item One', 'EA', 2, 'worker', 'RGSTBP', 'HAMPER-ONE', '', '2026-10-23', 'PENDING', 'Vendor One']);
    warehouseLog.appendRow([new Date(), 'EXPORT', 'SKU-2', 'Item Two', 'EA', 3, 'other', 'RGSHN', 'HAMPER-TWO', '', '2026-10-23', 'PENDING', 'Vendor Two']);
    const token = context.createPurchaseSession_('worker');
    const festiveOrder = context.saveFestiveHamperOrder(token, {
        orderNumber: 'SO-FESTIVE-SCHEDULE-1',
        customer: 'HAMPER-ONE',
        phone: '0900000000',
        address: 'Delivery address',
        festiveWarehouse: 'RGSTBP_FESTIVE',
        deliveryDate: '2026-10-23',
        items: [{ code: 'GIFT-1', name: 'Hamper One', qty: 2, unit: 'Giỏ' }]
    });
    assert.equal(festiveOrder.success, true, festiveOrder.message);

    assert.throws(() => context.getOrderTimelineData('', 'ALL'));
    const timeline = context.getOrderTimelineData(token, 'ALL');
    assert.deepEqual(Array.from(timeline.orders, order => order.branch), ['RGSTBP']);
    const schedule = context.getHamperSchedule(token, 'RGSTBP_FESTIVE');
    assert.deepEqual(Array.from(schedule, item => item.branch), ['RGSTBP_FESTIVE']);
    assert.equal(schedule[0].orderNumber, 'SO-FESTIVE-SCHEDULE-1');
    assert.equal(schedule[0].date, '2026-10-23');
    assert.equal(schedule[0].items[0].code, 'GIFT-1');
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

function configureShiftSheets(spreadsheet, weekStart = '2026-10-19') {
    const dataRoster = spreadsheet.insertSheet('Data Roster');
    dataRoster.appendRow(['Time Shift', 'Shift']);
    dataRoster.appendRow(['OFF', 'O']);
    dataRoster.appendRow(['AL', 'S3']);
    dataRoster.appendRow(['PH', 'PH']);
    dataRoster.appendRow(['CD', 'S3']);
    dataRoster.appendRow(['UP', 'S3']);
    dataRoster.appendRow(['6.00-14.00', 'S1']);
    dataRoster.appendRow(['22.00-6.30', 'NS1']);
    dataRoster.appendRow(['7.00-14.00', 'S3']);

    const roster = spreadsheet.insertSheet('Roster');
    roster.appendRow(['SCHEDULE OF WEEK']);
    roster.appendRow(['DEPARTMENT/DIVISION']);
    roster.appendRow(['WORK LOCATION']);
    roster.appendRow(['', '']);
    const monday = new Date(`${weekStart}T12:00:00Z`);
    roster.appendRow(['DATE/TIME', '', ...Array.from({ length: 7 }, (_, index) => {
        const date = new Date(monday);
        date.setUTCDate(date.getUTCDate() + index);
        return date;
    })]);
    roster.appendRow(['AN005747', 'Nguyen Thi Xuan', '6.00-14.00', '', 'OFF', '', '', '', '']);
    roster.appendRow(['AN005749', 'Nguyen Thi Y', '', '22.00-6.30', '', '', '', '', '']);
    const users = spreadsheet.getSheetByName('Users');
    const employee = Array(37).fill('');
    employee[0] = 'an005747';
    employee[2] = 'manager';
    employee[4] = 'RGSTBP';
    employee[6] = 'AN005747';
    employee[7] = 'Nguyen Thi Xuan';
    employee[10] = 'Supervisor';
    employee[14] = 'Đang sử dụng';
    employee[36] = 'RGSTBP';
    users.appendRow(employee);
    const secondEmployee = employee.slice();
    secondEmployee[0] = 'an005749';
    secondEmployee[4] = 'RGSHN';
    secondEmployee[6] = 'AN005749';
    secondEmployee[7] = 'Nguyen Thi Y';
    secondEmployee[36] = 'RGSHN';
    users.appendRow(secondEmployee);
    return { dataRoster, roster };
}

test('employee shift schedule reads the Data Roster catalog and selected Roster week', () => {
    const { context, spreadsheet } = createHarness();
    const { dataRoster, roster } = configureShiftSheets(spreadsheet);
    const legacyList = spreadsheet.insertSheet('List');
    legacyList.appendRow(['Time Shift', 'Shift']);
    legacyList.appendRow(['6.00-14.00', 'LEGACY']);
    const token = context.createPurchaseSession_('an005747');
    const result = context.getEmployeeShiftSchedule(token, '2026-10-19');

    assert.equal(result.success, true, result.message);
    assert.equal(result.data.catalog.length, 8);
    assert.equal(result.data.catalog.find(item => item.value === '6.00-14.00').shiftCode, 'S1');
    assert.equal(result.data.catalog.find(item => item.value === '22.00-6.30').hours, 8.5);
    assert.equal(result.data.catalog.find(item => item.value === 'AL').hours, 0);
    assert.deepEqual(Array.from(result.data.dateColumns, item => item.key), [
        '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'
    ]);
    assert.deepEqual(Array.from(result.data.employees, item => item.employeeId), ['AN005747']);
    assert.deepEqual(Array.from(result.data.stores, item => item.code), ['RGSTBP']);
    assert.equal(result.data.defaultStore, 'RGSTBP');
    assert.equal(result.data.employees[0].shifts['2026-10-19'], '6.00-14.00');
    assert.equal(result.data.employees[0].shifts['2026-10-21'], 'OFF');
    assert.equal(roster.rows[5][2], '6.00-14.00');
    assert.equal(dataRoster.rows[6][1], 'S1');
});

test('employee shift schedule finds Data Roster headers below a title row and normalizes whitespace', () => {
    const { context, spreadsheet } = createHarness();
    configureShiftSheets(spreadsheet);
    const dataRoster = spreadsheet.getSheetByName('Data Roster');
    dataRoster.rows.unshift(['Shift catalog title']);
    dataRoster.rows[1] = ['Time\nShift', ' Shift '];
    const token = context.createPurchaseSession_('an005747');

    const result = context.getEmployeeShiftSchedule(token, '2026-10-19');

    assert.equal(result.success, true, result.message);
    assert.equal(result.data.catalog.length, 8);
    assert.equal(result.data.catalog[0].value, 'OFF');
});

test('employee shift schedule uses List only when Data Roster is absent', () => {
    const { context, spreadsheet } = createHarness();
    const { dataRoster } = configureShiftSheets(spreadsheet);
    const legacyList = spreadsheet.insertSheet('List');
    dataRoster.rows.forEach(row => legacyList.appendRow(row));
    legacyList.rows[6][0] = '9.00-17.00';
    spreadsheet.sheets.delete('Data Roster');
    const token = context.createPurchaseSession_('an005747');

    const result = context.getEmployeeShiftSchedule(token, '2026-10-19');

    assert.equal(result.success, true, result.message);
    assert.ok(result.data.catalog.some(item => item.value === '9.00-17.00'));
});

test('employee shift schedule does not create a default catalog when both source sheets are missing', () => {
    const { context, spreadsheet } = createHarness();
    const token = context.createPurchaseSession_('administrator');

    const result = context.getEmployeeShiftSchedule(token, '2026-10-19');

    assert.equal(result.success, false);
    assert.match(result.message, /Data Roster/);
    assert.equal(spreadsheet.getSheetByName('Data Roster'), null);
    assert.equal(spreadsheet.getSheetByName('List'), null);
});

test('employee shift schedule reports an invalid Data Roster instead of masking it with List', () => {
    const { context, spreadsheet } = createHarness();
    const { dataRoster } = configureShiftSheets(spreadsheet);
    dataRoster.rows[0] = ['Invalid header', 'Shift'];
    const legacyList = spreadsheet.insertSheet('List');
    legacyList.appendRow(['Time Shift', 'Shift']);
    legacyList.appendRow(['6.00-14.00', 'S1']);
    const token = context.createPurchaseSession_('an005747');

    const result = context.getEmployeeShiftSchedule(token, '2026-10-19');

    assert.equal(result.success, false);
    assert.match(result.message, /Data Roster/);
});

test('employee shift writes validate the batch and update only requested Roster cells', () => {
    const { context, spreadsheet } = createHarness();
    const { roster } = configureShiftSheets(spreadsheet);
    const token = context.createPurchaseSession_('administrator');
    const before = roster.rows.map(row => row.slice());
    const invalid = context.saveEmployeeShiftSchedule(token, [
        { employeeId: 'AN005747', date: '2026-10-21', timeShift: 'INVALID' }
    ]);
    assert.equal(invalid.success, false);
    assert.deepEqual(roster.rows, before);

    const saved = context.saveEmployeeShiftSchedule(token, [
        { employeeId: 'AN005747', date: '2026-10-21', timeShift: '7.00-14.00' },
        { employeeId: 'AN005749', date: '2026-10-22', timeShift: '' }
    ]);
    assert.equal(saved.success, true, saved.message);
    assert.equal(roster.rows[5][4], '7.00-14.00');
    assert.equal(roster.rows[6][5], '');
    assert.equal(roster.rows[5][2], before[5][2]);
    assert.equal(roster.rows[5][3], before[5][3]);
    assert.equal(roster.rows[5][8], before[5][8]);
});

test('branch managers cannot load or save another store employee shift', () => {
    const { context, spreadsheet } = createHarness();
    const { roster } = configureShiftSheets(spreadsheet);
    const token = context.createPurchaseSession_('an005747');

    const schedule = context.getEmployeeShiftSchedule(token, '2026-10-19');
    assert.equal(schedule.success, true);
    assert.deepEqual(Array.from(schedule.data.employees, employee => employee.employeeId), ['AN005747']);

    const before = roster.rows.map(row => row.slice());
    const save = context.saveEmployeeShiftSchedule(token, [
        { employeeId: 'AN005749', date: '2026-10-21', timeShift: 'OFF' }
    ]);
    assert.equal(save.success, false);
    assert.match(save.message, /FORBIDDEN/);
    assert.deepEqual(roster.rows, before);
});

test('employee shift writes report partial failures instead of claiming success', () => {
    const { context, spreadsheet } = createHarness();
    const { roster } = configureShiftSheets(spreadsheet);
    const token = context.createPurchaseSession_('administrator');
    const getRange = roster.getRange.bind(roster);
    let writeAttempts = 0;
    roster.getRange = function (row, column, rowCount, columnCount) {
        const range = getRange(row, column, rowCount, columnCount);
        const setValue = range.setValue.bind(range);
        range.setValue = value => {
            writeAttempts++;
            if (writeAttempts === 2) throw new Error('simulated Sheet write failure');
            return setValue(value);
        };
        return range;
    };

    const result = context.saveEmployeeShiftSchedule(token, [
        { employeeId: 'AN005747', date: '2026-10-21', timeShift: '7.00-14.00' },
        { employeeId: 'AN005749', date: '2026-10-22', timeShift: 'OFF' }
    ]);
    assert.equal(result.success, false);
    assert.equal(result.code, 'PARTIAL_WRITE');
    assert.match(result.message, /1\/2/);
    assert.equal(roster.rows[5][4], '7.00-14.00');
    assert.equal(roster.rows[6][5], '');
});

test('employee shift schedule rejects unauthorized callers and incompatible date headers', () => {
    const { context, spreadsheet } = createHarness();
    const { roster } = configureShiftSheets(spreadsheet);
    const workerToken = context.createPurchaseSession_('worker');
    assert.equal(context.getEmployeeShiftSchedule(workerToken, '2026-10-19').success, false);
    assert.equal(context.saveEmployeeShiftSchedule(workerToken, [
        { employeeId: 'AN005747', date: '2026-10-21', timeShift: 'OFF' }
    ]).success, false);
    const invalidDate = context.getEmployeeShiftSchedule(context.createPurchaseSession_('an005747'), '2026-02-30');
    assert.equal(invalidDate.success, false);
    assert.match(invalidDate.message, /VALIDATION_ERROR/);

    roster.rows[4][8] = '';
    const before = roster.rows.map(row => row.slice());
    const invalidSchema = context.saveEmployeeShiftSchedule(
        context.createPurchaseSession_('an005747'),
        [{ employeeId: 'AN005747', date: '2026-10-21', timeShift: 'OFF' }]
    );
    assert.equal(invalidSchema.success, false);
    assert.match(invalidSchema.message, /SCHEMA_MISMATCH/);
    assert.deepEqual(roster.rows, before);
    roster.rows[4][2] = '#REF!';
    const brokenDateFormula = context.getEmployeeShiftSchedule(
        context.createPurchaseSession_('an005747'),
        '2026-10-19'
    );
    assert.equal(brokenDateFormula.success, false);
    assert.match(brokenDateFormula.message, /#REF!/);
});

test('attendance CSV imports validate employee/date data, skip exact duplicates, and reject writes after close', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = context.createPurchaseSession_('administrator');
    const workerToken = context.createPurchaseSession_('worker');
    spreadsheet.getSheetByName('Users').rows[2][6] = 'NV000001';

    assert.equal(context.initializeEmployeeAttendanceSheets(workerToken).success, false);
    assert.equal(context.initializeEmployeeAttendanceSheets(adminToken).success, true);
    assert.equal(context.saveSystemConfig({ overtimeMultiplier: '2' }, adminToken).success, true);
    assert.equal(context.getSystemConfig().overtimeMultiplier, '2');
    assert.equal(context.saveSystemConfig({ overtimeMultiplier: '2.5' }, adminToken).success, false);
    const configResult = context.getEmployeeAttendanceConfig(adminToken);
    assert.equal(configResult.success, true);
    assert.equal(configResult.config.version, 1);
    const invalidConfig = context.saveEmployeeAttendanceConfig(adminToken, {
        profiles: [{ id: 'bad', name: 'Bad', adapter: 'arbitrary', enabled: true }]
    });
    assert.equal(invalidConfig.success, false);

    const rows = [{
        employeeId: 'NV000001',
        workDate: '2026-10-12',
        checkIn: '2026-10-12 09:00',
        checkOut: '2026-10-12 18:00',
        breakMinutes: 60
    }];
    const invalidImport = context.importEmployeeAttendance(
        adminToken, '2026-10', 'canonical-csv', 1,
        [{ ...rows[0], workDate: '2026-10-32' }]
    );
    assert.equal(invalidImport.success, false);
    assert.equal(spreadsheet.getSheetByName('EmployeeAttendance').getLastRow(), 1);

    const imported = context.importEmployeeAttendance(adminToken, '2026-10', 'canonical-csv', 1, rows);
    assert.equal(imported.success, true, imported.message);
    assert.equal(imported.imported, 1);
    const duplicate = context.importEmployeeAttendance(adminToken, '2026-10', 'canonical-csv', 1, rows);
    assert.equal(duplicate.success, true);
    assert.equal(duplicate.imported, 0);
    assert.equal(duplicate.skipped, 1);

    const conflict = context.importEmployeeAttendance(adminToken, '2026-10', 'canonical-csv', 1, [{
        ...rows[0], checkOut: '2026-10-12 19:00'
    }]);
    assert.equal(conflict.success, true);
    assert.equal(conflict.conflicts.length, 1);
    assert.equal(spreadsheet.getSheetByName('EmployeeAttendance').rows[1][3], '2026-10-12 18:00');

    const locked = context.lockEmployeeAttendanceMonth(adminToken, '2026-10');
    assert.equal(locked.success, true, locked.message);
    assert.equal(context.getEmployeeAttendanceMonth(adminToken, '2026-10').closed, true);
    const afterClose = context.importEmployeeAttendance(adminToken, '2026-10', 'canonical-csv', 1, rows);
    assert.equal(afterClose.success, false);
    assert.match(afterClose.message, /MONTH_LOCKED/);
    const mapped = context.saveEmployeeAttendanceConfig(adminToken, {
        profiles: [{
            id: 'mapped-csv',
            name: 'Máy chi nhánh',
            adapter: 'mapped_csv',
            enabled: true,
            delimiter: ';',
            headerRow: 2,
            dateFormat: 'dd/MM/yyyy',
            timeFormat: 'time',
            timezone: 'UTC',
            deviceLabel: 'Máy 01',
            mapping: { employeeId: 0, workDate: 1, checkIn: 2, checkOut: 3, breakMinutes: 4 }
        }]
    });
    assert.equal(mapped.success, true, mapped.message);
    assert.equal(mapped.config.version, 2);
    const staleProfileVersion = context.importEmployeeAttendance(adminToken, '2026-10', 'canonical-csv', 1, rows);
    assert.equal(staleProfileVersion.success, false);
    assert.match(staleProfileVersion.message, /CONFIG_CHANGED/);
});
