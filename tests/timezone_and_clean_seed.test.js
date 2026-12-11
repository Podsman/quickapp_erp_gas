const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractScriptFromHtml(htmlPath) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    const scripts = [];
    const regex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = regex.exec(html)) !== null) {
        scripts.push(m[1]);
    }
    return scripts.join('\n');
}

function createCoreContext() {
    const storage = new Map();
    const elements = new Map();
    const makeEl = (id) => ({
        id,
        value: '',
        innerText: '',
        innerHTML: '',
        placeholder: '',
        style: { setProperty(k, v) { this[k] = v; } },
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return false; }
        },
        closest() { return null; },
        querySelectorAll() { return []; },
        appendChild() {},
        addEventListener() {},
        setAttribute() {},
        getAttribute() { return ''; }
    });
    const getEl = (id) => {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
    };

    const windowObj = {
        localStorage: {
            getItem(k) { return storage.has(k) ? storage.get(k) : null; },
            setItem(k, v) { storage.set(k, String(v)); },
            removeItem(k) { storage.delete(k); }
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {},
            removeItem() {}
        },
        addEventListener() {},
        matchMedia() { return { matches: false, addEventListener() {} }; }
    };

    const context = {
        console,
        Intl,
        Date,
        Math,
        JSON,
        Array,
        Object,
        String,
        Number,
        Boolean,
        RegExp,
        Error,
        setTimeout: () => 0,
        clearTimeout: () => {},
        localStorage: windowObj.localStorage,
        sessionStorage: windowObj.sessionStorage,
        document: {
            getElementById: getEl,
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: () => makeEl('created'),
            body: { appendChild() {}, classList: { contains() { return false; }, toggle() {}, add() {}, remove() {} } },
            documentElement: { style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } },
            addEventListener() {}
        },
        navigator: { language: 'vi-VN', onLine: true },
        location: { href: 'http://localhost/' },
        window: null
    };
    context.window = context;
    Object.assign(context, windowObj);
    vm.createContext(context);
    vm.runInContext(extractScriptFromHtml(path.join(__dirname, '..', 'js_core.html')), context);
    return { context, storage, elements, getEl };
}

test('No legacy Annam Gourmet / Phan Phoi Sanh Dieu / 0311187079 seeds or placeholders in core views and configs', () => {
    const filesToCheck = [
        'modal_settings.html',
        'modal_warehouse.html',
        'modal_released_products.html',
        'modal_sales.html',
        'view_retail_pos.html',
        'view_festive_warehouse.html',
        'view_expiry_control.html',
        'view_dashboard_hub.html',
        path.join('desktop', 'onboarding.html')
    ];

    const forbiddenPatterns = [
        /Annam\s*Gourmet(?!\s*Distribution\s*System)/i,
        /Ph[aâ]n\s*Ph[oố]i\s*S[aà]nh\s*[ĐD]i[eệ]u/i,
        /0311187079/,
        /S01_17/,
        /HANATBP/,
        /SYRENA/i,
        /\(0246\)\s*6673\s*9661/
    ];

    for (const relPath of filesToCheck) {
        const fullPath = path.join(__dirname, '..', relPath);
        const content = fs.readFileSync(fullPath, 'utf8');
        for (const pattern of forbiddenPatterns) {
            assert.equal(
                pattern.test(content),
                false,
                `Expected ${relPath} not to match legacy seed/placeholder pattern ${pattern}`
            );
        }
    }
});

test('js_core getActiveCompanyDefaults & getActiveBrandDisplayName reflect active tenant without legacy brand fallback', () => {
    const { context, storage } = createCoreContext();

    // Unconfigured tenant should return neutral app title, not Annam Gourmet
    const initialDefaults = context.getActiveCompanyDefaults();
    assert.equal(initialDefaults.companyName, '');
    assert.equal(initialDefaults.taxCode, '');
    assert.equal(context.getActiveBrandDisplayName(), 'Annam Gourmet Distribution System');

    // Configured tenant (e.g., Australian or US company)
    context.systemConfig = {
        companyName: 'Sydney Harbor Trading Pty Ltd',
        brandShortName: 'Harbor Trading',
        taxCode: 'AU-99887766',
        timezone: 'Australia/Sydney',
        bankName: 'CBA',
        bankAccount: '11223344',
        warehouseCode: 'SYD-WH-01'
    };
    const configured = context.getActiveCompanyDefaults();
    assert.equal(configured.companyName, 'Sydney Harbor Trading Pty Ltd');
    assert.equal(configured.brandShortName, 'Harbor Trading');
    assert.equal(configured.taxCode, 'AU-99887766');
    assert.equal(configured.timezone, 'Australia/Sydney');
    assert.equal(context.getActiveBrandDisplayName(), 'Harbor Trading');

    // Product cache offline seed fallback must not inject legacy Annam Gourmet products
    assert.equal(storage.get('erp_branch_network_v1'), undefined);
});

test('js_module_settings openBranchEditorModal(-1) starts clean without 0311187079 / S01_17 / Phan Phoi Sanh Dieu defaults', () => {
    const { context, getEl } = createCoreContext();
    vm.runInContext(extractScriptFromHtml(path.join(__dirname, '..', 'js_module_settings.html')), context);

    assert.equal(context.DEFAULT_ERP_BRANCHES.length, 0);
    context.openBranchEditorModal(-1);

    assert.equal(getEl('editBranchTaxCode').value, '');
    assert.equal(getEl('editBranchWarehouse').value, '');
    assert.equal(getEl('editBranchSite').value, '');
    assert.doesNotMatch(getEl('editBranchAccountHolder').value, /PHAN\s*PHOI\s*SANH\s*DIEU|ANNAM/i);
    assert.equal(getEl('editBranchPhone').value, '');
    assert.doesNotMatch(getEl('editBranchName').placeholder, /ANNAM|SYRENA/i);
});

test('window.ERPDateTime formats UTC instants & local date keys accurately across AU, RU, UK, US, and VN timezones', () => {
    const { context } = createCoreContext();
    const dt = context.ERPDateTime;
    assert.ok(dt, 'window.ERPDateTime should be defined');

    // UTC instant: 2026-11-24T00:30:00.000Z
    // - America/New_York (UTC-5): 2026-11-23 19:30
    // - Europe/London (UTC+0):    2026-11-24 00:30
    // - Europe/Moscow (UTC+3):    2026-11-24 03:30
    // - Asia/Ho_Chi_Minh (UTC+7): 2026-11-24 07:30
    // - Australia/Sydney (UTC+11 AEDT in Nov): 2026-11-24 11:30
    const utcInstant = '2026-11-24T00:30:00.000Z';

    assert.equal(dt.getLocalDateKey(utcInstant, 'America/New_York'), '2026-11-23');
    assert.equal(dt.getLocalDateKey(utcInstant, 'Europe/London'), '2026-11-24');
    assert.equal(dt.getLocalDateKey(utcInstant, 'Europe/Moscow'), '2026-11-24');
    assert.equal(dt.getLocalDateKey(utcInstant, 'Asia/Ho_Chi_Minh'), '2026-11-24');
    assert.equal(dt.getLocalDateKey(utcInstant, 'Australia/Sydney'), '2026-11-24');

    // Time parts in target timezones
    assert.match(dt.formatTime(utcInstant, { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }), /19:30/);
    assert.match(dt.formatTime(utcInstant, { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }), /00:30/);
    assert.match(dt.formatTime(utcInstant, { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' }), /03:30/);
    assert.match(dt.formatTime(utcInstant, { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit' }), /11:30/);

    // Date-only strings MUST NOT shift backward across negative UTC offsets (e.g. America/New_York)
    dt.setActiveTimeZone('America/New_York');
    assert.equal(dt.getLocalDateKey('2026-11-24'), '2026-11-24');

    // Invalid timezones must be rejected safely
    assert.equal(dt.isValidTimeZone('Australia/Sydney'), true);
    assert.equal(dt.isValidTimeZone('Europe/Moscow'), true);
    assert.equal(dt.isValidTimeZone('Europe/London'), true);
    assert.equal(dt.isValidTimeZone('America/New_York'), true);
    assert.equal(dt.isValidTimeZone('Invalid/Zone_XYZ'), false);
    assert.equal(dt.toUtcIso('2026-11-24T00:30:00.000Z'), '2026-11-24T00:30:00.000Z');
});

test('code.gs & gas-worker.cjs accept global IANA timezones (Australia, Russia, UK, USA, UTC)', () => {
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    assert.match(codeGs, /function isValidTimeZone_\s*\(/);
    assert.match(codeGs, /function getSystemTimeZone_\s*\(/);

    const sandbox = { Intl, console };
    vm.createContext(sandbox);
    const fnMatch = codeGs.match(/function isValidTimeZone_\s*\([\s\S]*?\n\}/);
    assert.ok(fnMatch, 'isValidTimeZone_ should exist in code.gs');
    vm.runInContext(fnMatch[0], sandbox);

    for (const tz of ['Australia/Sydney', 'Europe/Moscow', 'Europe/London', 'America/New_York', 'Asia/Ho_Chi_Minh', 'UTC']) {
        assert.equal(sandbox.isValidTimeZone_(tz), true, `code.gs isValidTimeZone_ should accept ${tz}`);
    }
    assert.equal(sandbox.isValidTimeZone_('Invalid/TimeZone_Test'), false);
});
