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

function createContext(productRows, mappingRows) {
    const productSheet = new MockSheet('Query result', productRows);
    const mappingSheet = mappingRows ? new MockSheet('Config_ColumnMapping', mappingRows) : null;
    const spreadsheet = {
        getId: () => 'test-spreadsheet',
        getSheetByName: name => name === 'Query result'
            ? productSheet
            : name === 'Config_ColumnMapping' ? mappingSheet : null,
        getSheets: () => mappingSheet ? [productSheet, mappingSheet] : [productSheet]
    };
    const context = {
        console,
        quickappTenantModeEnabled_: () => false,
        Logger: { log() {} },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        getPurchaseSpreadsheet_: () => spreadsheet,
        quickappActivationHasActiveBinding_: () => true
    };
    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(source, context);
    return context;
}

test('product data cache is denied unless the WebID is activated', () => {
    const context = createContext([['Product Name English', 'Product ID'], ['Test product', 'SKU-1']]);
    context.quickappActivationHasActiveBinding_ = () => false;
    assert.throws(() => context.getAllDataForCache(`WEB-${'b'.repeat(16)}`), /ACTIVATION_REQUIRED/);
});

test('internal master data reads bypass the public WebID gate', () => {
    const context = createContext([['Product Name English', 'Product ID'], ['Test product', 'SKU-1']]);
    context.quickappActivationHasActiveBinding_ = () => false;
    const products = context.getAllDataForCacheInternal_();
    assert.equal(products.length, 1);
    assert.equal(products[0].i, 'SKU-1');
});

test('authorized server modules use internal master data reads', () => {
    const releasedSource = fs.readFileSync(path.join(__dirname, '..', 'released_products_backend.gs'), 'utf8');
    const coreSource = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    assert.match(releasedSource, /getAllDataForCacheInternal_\(\)/);
    assert.match(coreSource, /return getAllDataForCacheInternal_\(\)/);
});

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

test('login options return only active accounts with display names', () => {
    const rows = [['Product Name English', 'Product ID', 'Purchasing Status']];
    const context = createContext(rows);
    context.quickappTenantModeEnabled_ = () => false;
    context.quickappActivationLoginStore_ = () => '';
    const users = [
        ['active.user', 'secret-hash', 'manager', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Active'],
        ['disabled.user', 'secret-hash', 'staff', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Disabled'],
        ['', 'secret-hash', 'staff', '', 'RGSTBP', '', '', '', '', '', '', '', '', '', 'Active']
    ];
    const userSheet = new MockSheet('Users', [['Username'], ...users]);
    const spreadsheet = context.getPurchaseSpreadsheet_();
    spreadsheet.getSheetByName = name => name === 'Users' ? userSheet : name === 'Query result' ? spreadsheet.getSheets()[0] : null;

    assert.deepEqual(
        JSON.parse(JSON.stringify(Array.from(context.getLoginUserOptions()))),
        [{ username: 'active.user', fullName: 'active.user' }]
    );
});

test('product cache exposes all eight category levels from Query result', () => {
    const headers = ['Product Name English', 'Product ID', 'Purchasing Status'];
    const productRow = ['Test product', 'SKU-CATEGORY', 'Active'];
    for (let level = 1; level <= 8; level++) {
        headers.push(`Category Name Level ${level}`);
        productRow.push(`${level} - CATEGORY ${level}`);
    }

    const [product] = createContext([headers, productRow]).getAllDataForCache();
    for (let level = 1; level <= 8; level++) {
        assert.equal(product[`c${level}`], `${level} - CATEGORY ${level}`);
    }
});

test('product cache uses saved Query result column mappings for supplier and every category level', () => {
    const headers = ['Product Name English', 'Product ID', 'Supplier Code', 'Supplier Display Name'];
    const productRow = ['Existing product', 'SKU-OLD', 'VENDOR-01', 'Vendor One'];
    const mappingRows = [['Key', 'Header Name']];

    for (let level = 1; level <= 8; level++) {
        headers.push(`Custom Category ${level}`);
        productRow.push(`${level} - EXISTING CATEGORY ${level}`);
        mappingRows.push([`cat${level}`, `Custom Category ${level}`]);
    }
    mappingRows.push(['vendorId', 'Supplier Code'], ['vendorName', 'Supplier Display Name']);

    const [product] = createContext([headers, productRow], mappingRows).getAllDataForCache();
    assert.equal(product.vid, 'VENDOR-01');
    assert.equal(product.vname, 'Vendor One');
    for (let level = 1; level <= 8; level++) {
        assert.equal(product[`c${level}`], `${level} - EXISTING CATEGORY ${level}`);
    }
});

test('product cache recognizes Vietnamese supplier headers without a saved mapping', () => {
    const [product] = createContext([
        ['Product Name English', 'Product ID', 'Mã nhà cung cấp', 'Tên nhà cung cấp'],
        ['Existing product', 'SKU-VN', 'NCC-01', 'Nhà cung cấp Một']
    ]).getAllDataForCache();

    assert.equal(product.vid, 'NCC-01');
    assert.equal(product.vname, 'Nhà cung cấp Một');
});

test('master data sync UI merges into 1 unified button that clears old caches (keeping WebID) and reloads sheets', () => {
    const settingsSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');
    const coreSource = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
    const settingsModal = fs.readFileSync(path.join(__dirname, '..', 'modal_settings.html'), 'utf8');

    assert.match(settingsModal, /id="btnGSheetsSyncMain"/);
    assert.match(settingsModal, /Xóa Cache &amp; Đồng Bộ Dữ Liệu \(Giữ WebID\)/);
    assert.doesNotMatch(settingsModal, /btnGSheetsSyncProducts/);
    assert.doesNotMatch(settingsModal, /Chỉ Xóa Cache \(Giữ WebID\)/);
    assert.match(settingsSource, /clearAndReloadMasterData\(completeSync\)/);
    assert.doesNotMatch(settingsSource, /1\.250 sản phẩm nạp thành công/);
    assert.match(coreSource, /window\.clearAndReloadMasterData\s*=\s*clearAndReloadMasterData/);
    assert.match(coreSource, /window\.clearAllCachedStorageExceptWebId\s*=\s*clearAllCachedStorageExceptWebId/);
    assert.match(coreSource, /['"]localProductCache['"]/);
    assert.match(coreSource, /['"]rpos_product_cache['"]/);
    assert.match(coreSource, /clearProductCacheFromIndexedDB/);
    assert.match(coreSource, /\.getAllDataForCache\(window\.quickappDeviceWebId \|\| ''\)/);
});

test('cache-only reset and unified sync preserve WebID and activation cache', async () => {
    const coreSource = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
    const settingsSource = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');

    assert.match(coreSource, /function clearBrowserProductCache/);
    assert.doesNotMatch(coreSource, /clearBrowserProductCache[\s\S]*quickapp_web_id/s);
    assert.doesNotMatch(coreSource, /clearBrowserProductCache[\s\S]*quickapp_activation_cache/s);
    assert.match(settingsSource, /function clearMasterDataCacheOnly/);
    assert.match(settingsSource, /WebID, phiên đăng nhập và quyền kích hoạt sẽ được giữ nguyên/);

    const scripts = Array.from(coreSource.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    const coreScript = scripts[0][1];
    const start = coreScript.indexOf('const PRODUCT_CACHE_DATABASE');
    const end = coreScript.indexOf('// Safe global fallbacks for POS action modals', start);
    assert.ok(start >= 0 && end > start);

    const lsMap = new Map([
        ['quickapp_web_id', 'WEB-KEEP-1234'],
        ['quickapp_activation_cache', '{"active":true}'],
        ['currentUser', 'admin.hn'],
        ['currentStore', 'RGSTBP'],
        ['localProductCache', '[{"i":"OLD"}]'],
        ['rpos_product_cache', '[{"i":"OLD"}]'],
        ['quickapp_store_config_RGSTBP', '{"branch":"RGSTBP"}'],
        ['lounge_products_cache', '[{"i":"OLD_LOUNGE"}]'],
        ['erp_vat_tax_settings', '{"vat":8}'],
        ['annam_tax_cache_v2', '{"tax":10}'],
        ['custom_stale_cache_key', 'stale']
    ]);
    const ssMap = new Map([
        ['purchaseSession', 'token-keep-xyz'],
        ['quickapp_lazy_modal_sig', 'old-sig']
    ]);
    const deletedDbs = [];
    let clearedIdb = false;
    let reloadedStoreConfig = false;
    let reloadedUsers = false;

    const fakeDb = {
        open() {
            const db = {
                objectStoreNames: { contains: () => true },
                transaction() {
                    const tx = { error: null, oncomplete: null, onerror: null, onabort: null };
                    tx.objectStore = () => ({
                        delete() {
                            clearedIdb = true;
                            queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                        },
                        put() {
                            queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
                        }
                    });
                    return tx;
                },
                close() {}
            };
            const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null };
            queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
            return req;
        },
        deleteDatabase(name) {
            deletedDbs.push(name);
        }
    };

    const makeStorage = (backing) => ({
        get length() { return backing.size; },
        key(idx) { return Array.from(backing.keys())[idx] || null; },
        getItem(k) { return backing.has(k) ? backing.get(k) : null; },
        setItem(k, v) { backing.set(k, String(v)); },
        removeItem(k) { backing.delete(k); }
    });

    const context = {
        productCache: [{ i: 'OLD' }],
        localProductCache: [{ i: 'OLD' }],
        storeConfig: { branch: 'OLD' },
        isDataReady: true,
        updatePosEmptyState: () => {},
        loadStoreConfigJS: () => { reloadedStoreConfig = true; },
        loadLoginUserOptions: () => { reloadedUsers = true; },
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        window: {
            indexedDB: fakeDb,
            quickappDeviceWebId: 'WEB-KEEP-1234',
            addEventListener: () => {},
            dispatchEvent: () => {}
        },
        document: { getElementById: () => null },
        localStorage: makeStorage(lsMap),
        sessionStorage: makeStorage(ssMap),
        google: {
            script: {
                run: {
                    withSuccessHandler(fn) { this._onSuccess = fn; return this; },
                    withFailureHandler(fn) { this._onFailure = fn; return this; },
                    getAllDataForCache(webId) {
                        assert.equal(webId, 'WEB-KEEP-1234');
                        queueMicrotask(() => {
                            this._onSuccess([{ i: 'NEW-01', pHN: 55000, pHCM: 60000 }]);
                        });
                    }
                }
            }
        },
        Date,
        Promise,
        Set,
        Object,
        setTimeout: (fn) => { fn(); },
        console
    };

    vm.createContext(context);
    vm.runInContext(coreScript.slice(start, end), context);

    await new Promise((resolve) => {
        context.clearAndReloadMasterData((ok, count) => {
            assert.equal(ok, true);
            assert.equal(count, 1);
            resolve();
        });
    });

    // Preserved keys remain intact
    assert.equal(lsMap.get('quickapp_web_id'), 'WEB-KEEP-1234');
    assert.equal(lsMap.get('quickapp_activation_cache'), '{"active":true}');
    assert.equal(lsMap.get('currentUser'), 'admin.hn');
    assert.equal(lsMap.get('currentStore'), 'RGSTBP');
    assert.equal(ssMap.get('purchaseSession'), 'token-keep-xyz');

    // Old caches removed, fresh products reloaded
    assert.equal(lsMap.has('quickapp_store_config_RGSTBP'), false);
    assert.equal(lsMap.has('lounge_products_cache'), false);
    assert.equal(lsMap.has('erp_vat_tax_settings'), false);
    assert.equal(lsMap.has('annam_tax_cache_v2'), false);
    assert.equal(lsMap.has('custom_stale_cache_key'), false);
    assert.equal(ssMap.has('quickapp_lazy_modal_sig'), false);
    assert.equal(clearedIdb, true);
    assert.ok(deletedDbs.includes('quickapp-i18n-cache'));
    assert.equal(reloadedStoreConfig, true);
    assert.equal(reloadedUsers, true);
    assert.equal(context.window.localProductCache.length, 1);
    assert.equal(context.window.localProductCache[0].i, 'NEW-01');
});

test('startup loadDataWithCache revalidates Query result from server even when IndexedDB is warm and clears stale localStorage on quota error', async () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
    const scripts = Array.from(core.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1);
    const coreScript = scripts[0][1];

    // Confirm bootQuickapp explicitly requests server revalidation
    assert.match(coreScript, /loadDataWithCache\(false,\s*null,\s*\{\s*revalidateFromServer:\s*true\s*\}\)/);

    const start = coreScript.indexOf('const PRODUCT_CACHE_DATABASE');
    const end = coreScript.indexOf('// Safe global fallbacks for POS action modals', start);
    assert.ok(start >= 0 && end > start, 'product cache loader block should be isolated');

    const storageMap = new Map([
        ['localProductCache', JSON.stringify([{ i: 'OLD-SKU', pHN: 10000 }])],
        ['rpos_product_cache', JSON.stringify([{ i: 'OLD-SKU', pHN: 10000 }])],
        ['quickapp_products_cache', JSON.stringify([{ i: 'OLD-SKU', pHN: 10000 }])]
    ]);
    const dispatchedEvents = [];
    let serverCallCount = 0;

    const fakeDb = (() => {
        const stores = new Map([
            ['products', new Map([
                ['all', { key: 'all', updatedAt: 1, products: [{ i: 'F132065', pHN: 20000, pHCM: 20000 }] }]
            ])]
        ]);
        const database = {
            objectStoreNames: { contains: name => stores.has(name) },
            createObjectStore(name) { stores.set(name, new Map()); },
            transaction(name) {
                const transaction = { error: null, oncomplete: null, onerror: null, onabort: null };
                transaction.objectStore = objectStoreName => {
                    const storeName = objectStoreName || (Array.isArray(name) ? name[0] : name);
                    return {
                        get(key) {
                            const req = { error: null, onsuccess: null, onerror: null };
                            queueMicrotask(() => {
                                req.result = stores.get(storeName).get(key);
                                if (req.onsuccess) req.onsuccess();
                                if (transaction.oncomplete) transaction.oncomplete();
                            });
                            return req;
                        },
                        put(val) {
                            queueMicrotask(() => {
                                stores.get(storeName).set(val.key, val);
                                if (transaction.oncomplete) transaction.oncomplete();
                            });
                        },
                        delete(key) {
                            queueMicrotask(() => {
                                stores.get(storeName).delete(key);
                                if (transaction.oncomplete) transaction.oncomplete();
                            });
                        }
                    };
                };
                return transaction;
            },
            close() {}
        };
        return {
            open() {
                const req = { result: database, onupgradeneeded: null, onsuccess: null, onerror: null };
                queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
                return req;
            }
        };
    })();

    const statusEl = { innerHTML: '', innerText: '', style: {} };
    const context = {
        productCache: [],
        localProductCache: [],
        isDataReady: false,
        updatePosEmptyState: () => {},
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init ? init.detail : undefined;
            }
        },
        window: {
            indexedDB: fakeDb,
            quickappDeviceWebId: 'WEB-TEST',
            addEventListener: () => {},
            dispatchEvent: (ev) => { dispatchedEvents.push(ev); }
        },
        document: {
            getElementById: (id) => id === 'cacheStatusText' ? statusEl : null
        },
        localStorage: {
            getItem: (k) => storageMap.get(k) || null,
            setItem: () => { throw new Error('QuotaExceededError'); },
            removeItem: (k) => { storageMap.delete(k); }
        },
        google: {
            script: {
                run: {
                    withSuccessHandler(fn) { this._onSuccess = fn; return this; },
                    withFailureHandler(fn) { this._onFailure = fn; return this; },
                    getAllDataForCache() {
                        serverCallCount += 1;
                        queueMicrotask(() => {
                            this._onSuccess([
                                { i: 'F132065', pHN: 35000, pHCM: 36000 },
                                { i: 'NEW-SKU-99', pHN: 99000, pHCM: 99000 }
                            ]);
                        });
                    }
                }
            }
        },
        Date,
        Promise,
        setTimeout: (fn) => { fn(); },
        console
    };

    vm.createContext(context);
    vm.runInContext(coreScript.slice(start, end), context);

    await new Promise((resolve) => {
        context.loadDataWithCache(false, (ok, count) => {
            assert.equal(ok, true);
            assert.equal(count, 2);
            resolve();
        }, { revalidateFromServer: true });
    });

    assert.equal(serverCallCount, 1, 'loadDataWithCache must still fetch Query result from server when IndexedDB is warm');
    assert.equal(context.window.localProductCache.length, 2);
    assert.equal(context.window.localProductCache[0].pHN, 35000);
    assert.equal(context.window.localProductCache[1].i, 'NEW-SKU-99');
    assert.ok(context.window._productCacheVersion >= 2, 'cache version increments on warm load and server refresh');
    assert.ok(dispatchedEvents.some(e => e.type === 'quickapp:masterdata-updated' && e.detail.count === 2));
    assert.equal(storageMap.has('localProductCache'), false, 'stale localStorage cleared when QuotaExceededError occurs');
    assert.equal(storageMap.has('rpos_product_cache'), false);
    assert.equal(storageMap.has('quickapp_products_cache'), false);
});
