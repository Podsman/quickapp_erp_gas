const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function readScript(fileName) {
    const html = fs.readFileSync(path.join(__dirname, '..', fileName), 'utf8');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1, `${fileName} should contain one script`);
    return scripts[0][1];
}

function createFakeIndexedDB() {
    const stores = new Map();
    const database = {
        objectStoreNames: { contains: name => stores.has(name) },
        createObjectStore(name) {
            stores.set(name, new Map());
        },
        transaction(name) {
            const transaction = { error: null, oncomplete: null, onerror: null, onabort: null };
            transaction.objectStore = () => ({
                get(key) {
                    const request = { error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                        request.result = stores.get(name).get(key);
                        if (request.onsuccess) request.onsuccess();
                        if (transaction.oncomplete) transaction.oncomplete();
                    });
                    return request;
                },
                put(value) {
                    queueMicrotask(() => {
                        stores.get(name).set(value.key, value);
                        if (transaction.oncomplete) transaction.oncomplete();
                    });
                },
                delete(key) {
                    queueMicrotask(() => {
                        stores.get(name).delete(key);
                        if (transaction.oncomplete) transaction.oncomplete();
                    });
                }
            });
            return transaction;
        },
        close() {}
    };

    let initialized = false;
    return {
        open() {
            const request = { result: database, onupgradeneeded: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
                if (!initialized) {
                    initialized = true;
                    if (request.onupgradeneeded) request.onupgradeneeded();
                }
                if (request.onsuccess) request.onsuccess();
            });
            return request;
        }
    };
}

test('core and auth client scripts parse and login selector is accessible', () => {
    const core = readScript('js_core.html');
    const auth = readScript('js_module_auth.html');
    const view = fs.readFileSync(path.join(__dirname, '..', 'view_auth.html'), 'utf8');
    const settings = readScript('js_module_settings.html');

    assert.doesNotThrow(() => new Function(core));
    assert.doesNotThrow(() => new Function(auth));
    assert.doesNotThrow(() => new Function(settings));
    assert.match(view, /<label for="loginUser"/);
    assert.match(view, /<select id="loginUser"[^>]*aria-describedby="loginUserStatus"/);
    assert.match(view, /id="loginUserStatus"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(auth, /\.getLoginUserOptions\(\)/);
    assert.match(auth, /function loadLoginUserOptions\(\)/);
    assert.doesNotMatch(auth, /populateHubPermTargetUserDropdown\(\);/);
    assert.match(settings, /clearProductCacheFromIndexedDB\(\)[\s\S]*location\.reload\(\)/);

    const startup = core.slice(core.indexOf('window.onload = () => {'), core.indexOf('// 3. Khôi phục giao diện người dùng'));
    assert.match(startup, /loadLoginUserOptions\(\)/);
    if (/loadStoreConfigJS\(\)/.test(startup)) {
        assert.match(startup, /storedUser && activeToken/);
    }
    assert.match(core, /sessionStorage\.removeItem\('purchaseSession'\)/);
    assert.match(core, /!userToLoad \|\| !token \|\| typeof google === 'undefined'/);
});

test('IndexedDB product cache round-trips every item without a LocalStorage cap', async () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
    const start = core.indexOf('const PRODUCT_CACHE_DATABASE');
    const end = core.indexOf('// --- HÀM TẢI DỮ LIỆU THÔNG MINH (CÓ CACHE) ---', start);
    assert.ok(start >= 0 && end > start, 'IndexedDB helpers should be isolated before the cache loader');

    const context = {
        window: { indexedDB: createFakeIndexedDB() },
        Date,
        Promise
    };
    vm.createContext(context);
    vm.runInContext(core.slice(start, end), context);

    const products = Array.from({ length: 16501 }, (_, index) => ({ i: `SKU-${index}` }));
    await context.writeProductCacheToIndexedDB(products);
    const restored = await context.readProductCacheFromIndexedDB();
    assert.equal(restored.length, 16501);
    assert.equal(restored.at(-1).i, 'SKU-16500');
    assert.doesNotMatch(core, /localStorage\.setItem\('localProductCache', JSON\.stringify\(data\.slice\(0,\s*10000\)\)\)/);
    await context.clearProductCacheFromIndexedDB();
    assert.equal(await context.readProductCacheFromIndexedDB(), null);
});

test('IndexedDB failure rejects so the UI can report persistence failure', async () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'js_core.html'), 'utf8');
    const start = core.indexOf('const PRODUCT_CACHE_DATABASE');
    const end = core.indexOf('// --- HÀM TẢI DỮ LIỆU THÔNG MINH (CÓ CACHE) ---', start);
    const context = { window: {}, Date, Promise };
    vm.createContext(context);
    vm.runInContext(core.slice(start, end), context);

    await assert.rejects(
        () => context.writeProductCacheToIndexedDB([]),
        /IndexedDB/
    );
    assert.match(core, /không lưu được cache ngoại tuyến/i);
});
