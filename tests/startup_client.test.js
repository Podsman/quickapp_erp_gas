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
            transaction.objectStore = objectStoreName => {
                const storeName = objectStoreName || (Array.isArray(name) ? name[0] : name);
                return {
                    get(key) {
                        const request = { error: null, onsuccess: null, onerror: null };
                        queueMicrotask(() => {
                            request.result = stores.get(storeName).get(key);
                            if (request.onsuccess) request.onsuccess();
                            if (transaction.oncomplete) transaction.oncomplete();
                        });
                        return request;
                    },
                    put(value) {
                        queueMicrotask(() => {
                            stores.get(storeName).set(value.key, value);
                            if (transaction.oncomplete) transaction.oncomplete();
                        });
                    },
                    clear() {
                        queueMicrotask(() => {
                            stores.get(storeName).clear();
                            if (transaction.oncomplete) transaction.oncomplete();
                        });
                    },
                    getAll() {
                        const request = { error: null, onsuccess: null, onerror: null };
                        queueMicrotask(() => {
                            request.result = Array.from(stores.get(storeName).values());
                            if (request.onsuccess) request.onsuccess();
                            if (transaction.oncomplete) transaction.oncomplete();
                        });
                        return request;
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
        close() { }
    };

    let initialized = false;
    return {
        stores,
        open() {
            const request = { result: database, onupgradeneeded: null, onsuccess: null, onerror: null };
            queueMicrotask(() => {
                if (!initialized) {
                    initialized = true;
                    if (request.onupgradeneeded) request.onupgradeneeded({ target: { result: database } });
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
    assert.doesNotThrow(() => new Function(readScript('js_module_employee.html')));
    assert.match(view, /<label for="loginUser"/);
    assert.match(view, /<select id="loginUser"[^>]*aria-describedby="loginUserStatus"/);
    assert.match(view, /id="loginUserStatus"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(view, /id="loginPass"[^>]*onbeforeinput="return blockDisallowedLoginPasswordInput\(event\)"/);
    assert.match(view, /id="loginPass"[^>]*oninput="filterLoginPasswordInput\(this\)"/);
    assert.match(auth, /\.getLoginUserOptions\(effectiveTenantEmail, deviceWebId\)/);
    assert.match(auth, /function loadLoginUserOptions\(\)/);
    assert.doesNotMatch(auth, /populateHubPermTargetUserDropdown\(\);/);
    assert.match(settings, /window\.openSettings\s*=\s*openSettings/);
    assert.match(settings, /clearBrowserProductCache/);
    assert.doesNotMatch(settings, /forceReloadData[\s\S]*location\.reload\(\)/);

    const startupStart = core.indexOf('window.onload = async () => {');
    const startupEnd = core.indexOf('window.startQuickappAfterActivation = bootQuickapp', startupStart);
    assert.ok(startupStart >= 0 && startupEnd > startupStart, 'async startup block should be available');
    const startup = core.slice(startupStart, startupEnd);
    assert.match(startup, /loadLoginUserOptions\(\)/);
    if (/loadStoreConfigJS\(\)/.test(startup)) {
        assert.match(startup, /if \(storedUser\) \{[\s\S]*loadStoreConfigJS\(\)/);
        assert.match(startup, /if \(activeToken && typeof google/);
    }
    assert.match(core, /sessionStorage\.removeItem\('purchaseSession'\)/);
    assert.match(core, /!userToLoad \|\| !token \|\| typeof google === 'undefined'/);
});

test('login password input blocks and filters the prohibited characters', () => {
    const auth = readScript('js_module_auth.html');
    const start = auth.indexOf('const LOGIN_PASSWORD_DISALLOWED_CHARACTERS');
    const end = auth.indexOf('let loginAccountsForLanguage', start);
    assert.ok(start >= 0 && end > start, 'login password filters should be available');

    const context = {};
    vm.createContext(context);
    vm.runInContext(auth.slice(start, end), context);

    for (const character of '+-=/{}[]()') {
        let prevented = false;
        assert.equal(context.blockDisallowedLoginPasswordInput({
            data: character,
            preventDefault() { prevented = true; }
        }), false);
        assert.equal(prevented, true);
    }

    const input = {
        value: 'pa+ss/(word)',
        selectionStart: 8,
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    };
    context.filterLoginPasswordInput(input);
    assert.equal(input.value, 'password');
    assert.equal(input.selectionStart, 5);
    assert.equal(input.selectionEnd, 5);
});

test('settings screen appears before initialization and missing markup is reported', () => {
    const settings = readScript('js_module_settings.html');
    const openSettingsStart = settings.indexOf('function openSettings() {');
    const openSettingsEnd = settings.indexOf('window.openSettings = openSettings;', openSettingsStart);
    assert.ok(openSettingsStart >= 0 && openSettingsEnd > openSettingsStart, 'openSettings should be available for behavior testing');
    const openSettings = settings.slice(openSettingsStart, openSettingsEnd);

    const modalCalls = [];
    const modal = { style: { setProperty: (...args) => modalCalls.push(args) } };
    const context = {
        window: { SequentialModalManager: { canOpenDirectly: () => true } },
        document: { getElementById: id => id === 'settingsModal' ? modal : null },
        isDevOrAdminUser: () => true,
        isUserAdmin: () => true,
        loadUserManagement: () => { throw new Error('test initialization failure'); },
        localStorage: { getItem: () => null },
        console
    };

    assert.throws(() => vm.runInNewContext(`${openSettings}\nopenSettings();`, context), /test initialization failure/);
    assert.deepEqual(modalCalls, [
        ['display', 'flex', 'important'],
        ['z-index', '100280', 'important']
    ]);

    const toastMessages = [];
    const missingModalContext = {
        window: { SequentialModalManager: { canOpenDirectly: () => true } },
        document: { getElementById: () => null },
        isDevOrAdminUser: () => true,
        isUserAdmin: () => true,
        showToast: (message, type) => toastMessages.push({ message, type }),
        console
    };
    vm.runInNewContext(`${openSettings}\nopenSettings();`, missingModalContext);
    assert.deepEqual(toastMessages, [{
        message: 'Lỗi: Không tìm thấy màn hình Cài đặt hệ thống.',
        type: 'error'
    }]);

    const settingsMarkup = fs.readFileSync(path.join(__dirname, '..', 'modal_settings.html'), 'utf8');
    assert.match(settingsMarkup, /#settingsModal,[\s\S]*?#storeConfigManagementModal,[\s\S]*?#columnConfigModal\s*\{\s*z-index:\s*100280\s*!important;/);
    assert.match(settingsMarkup, /#branchEditorModal,[\s\S]*?#i18nEditModal\s*\{\s*z-index:\s*100290\s*!important;/);
    assert.match(settings, /modal\.style\.setProperty\('z-index', '100280', 'important'\)/);
    assert.match(settings, /modal\.style\.setProperty\('z-index', '100290', 'important'\)/);
});

test('sequential modal manager selects the visible modal with the highest z-index', () => {
    const core = readScript('js_core.html');
    const managerStart = core.indexOf('const SequentialModalManager = {');
    const managerEnd = core.indexOf('window.SequentialModalManager = SequentialModalManager;', managerStart);
    assert.ok(managerStart >= 0 && managerEnd > managerStart, 'sequential modal manager should be available for behavior testing');

    const keyModal = {
        id: 'softwareLicenseAdminModal',
        style: { display: 'flex', zIndex: '100040' },
        classList: { contains: () => false }
    };
    const employeeModal = {
        id: 'hubEmployeeManagementModal',
        style: { display: 'flex', zIndex: '100085' },
        classList: { contains: () => false },
        compareDocumentPosition: () => 4
    };
    const hiddenSettingsModal = {
        id: 'settingsModal',
        style: { display: 'flex', zIndex: '100280' },
        classList: { contains: () => false },
        getClientRects: () => []
    };
    const elements = new Map([
        [hiddenSettingsModal.id, hiddenSettingsModal],
        [keyModal.id, keyModal],
        [employeeModal.id, employeeModal]
    ]);
    const context = {
        window: { getComputedStyle: element => ({ zIndex: element.style.zIndex }) },
        document: {
            getElementById: id => elements.get(id) || null,
            querySelectorAll: () => []
        },
        Number,
        Set,
        console
    };
    vm.runInNewContext(
        `${core.slice(managerStart, managerEnd)}\nwindow.SequentialModalManager = SequentialModalManager;`,
        context
    );

    assert.equal(context.window.SequentialModalManager.getActiveModal().id, 'hubEmployeeManagementModal');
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


test('purchase, expiry, delivery, movement scripts parse and support PO code matching & Min/Max calculator', () => {
    const purchaseScript = readScript('js_module_purchase.html');
    const expiryScript = readScript('js_module_expiry.html');
    const deliveryScript = readScript('js_module_delivery.html');
    const movementScript = readScript('js_module_movement.html');
    const hubHtml = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    const modalPurchaseHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_purchase.html'), 'utf8');

    assert.doesNotThrow(() => new Function(purchaseScript));
    assert.doesNotThrow(() => new Function(expiryScript));
    assert.doesNotThrow(() => new Function(deliveryScript));
    assert.doesNotThrow(() => new Function(movementScript));

    // Silent startup config load on DOMContentLoaded so no red error toast appears before login
    assert.match(expiryScript, /initExpiryWarehouseConfig\(true\)/);

    // PO product matching supports minified productCache schema { i, b, v, u, t, pHCM }
    assert.match(purchaseScript, /function findProductForPo\(rawCode\)/);
    assert.match(purchaseScript, /function extractPoProductFields\(found,\s*fallbackCode,\s*targetWarehouse\)/);
    assert.match(purchaseScript, /function onPoItemCodeInput\(input\)/);

    // Dashboard Hub Favorites Dropdown replaces Collaborate and share
    assert.match(hubHtml, /id="hubFavoritesDropdownWrapper"/);
    assert.match(hubHtml, /id="hubFavoritesDropdownMenu"/);
    assert.match(hubHtml, /openMinMaxOrderModal\(\)/);

    // Min/Max Order Calculator modal and ERP Dynamics 365 Master Planning functions exist
    assert.match(modalPurchaseHtml, /id="minMaxOrderModal"/);
    assert.match(modalPurchaseHtml, /id="minMaxNetReqModal"/);
    assert.match(modalPurchaseHtml, /id="minMaxErpGuideWrapper"/);
    assert.match(modalPurchaseHtml, /value="D365_STRICT_LT_MIN"/);
    assert.match(modalPurchaseHtml, /handleMinMaxEnterScan\(this,\s*event\)/);
    assert.match(purchaseScript, /function openMinMaxOrderModal\(\)/);
    assert.match(purchaseScript, /function handleMinMaxEnterScan\(inputEl,\s*event\)/);
    assert.match(purchaseScript, /function onMinMaxRowSaleQtyChange\(input\)/);
    assert.match(purchaseScript, /function syncMinMaxCutOffInventory\(\)/);
    assert.match(purchaseScript, /function runMasterPlanningMRP\(mode\)/);
    assert.match(purchaseScript, /function openMinMaxNetReqModal\(code\)/);
    assert.match(purchaseScript, /function autoFixMinMaxRootCause\(code,\s*fixType\)/);
    assert.match(purchaseScript, /function reprocessMinMaxRawRows\(/);
    assert.match(purchaseScript, /function recalculateMinMaxTable\(\)/);
    assert.match(purchaseScript, /function pushMinMaxToPurchaseOrder\(\)/);
    assert.match(purchaseScript, /function computeOpenPoScheduledReceiptsBySku\(\)/);
    assert.match(purchaseScript, /window\.computeOpenPoScheduledReceiptsBySku\s*=/);
    assert.doesNotMatch(purchaseScript, /!Array\.isArray\(purchaseOrders\)/);

    // Expiry Control ERP SKU Dialog replaces window.prompt
    const expiryHtml = fs.readFileSync(path.join(__dirname, '..', 'view_expiry_control.html'), 'utf8');
    assert.match(expiryHtml, /id="expiryProductSelectorModal"/);
    assert.match(expiryHtml, /id="expiryProdSearchInput"/);
    assert.match(expiryHtml, /id="expiryProdCategoryFilter"/);
    assert.match(expiryHtml, /id="expiryProdTableTbody"/);
    assert.match(expiryHtml, /openProductSelectorForExpiry\(/);

    assert.doesNotMatch(expiryScript, /prompt\s*\(\s*["']Nhập mã SKU/);
    assert.match(expiryScript, /window\.openProductSelectorForExpiry\s*=/);
    assert.match(expiryScript, /window\.closeProductSelectorForExpiry\s*=/);
    assert.match(expiryScript, /window\.filterExpiryProductCatalog\s*=/);
    assert.match(expiryScript, /window\.selectProductForExpiry\s*=/);
    assert.match(expiryScript, /getExpiryMasterProductsList\(\)/);
});

test('food safety 3-step inspection module parses, binds tables, modals and GAS sync APIs', () => {
    const loungeScript = readScript('js_module_lounge.html');
    assert.doesNotThrow(() => new Function(loungeScript));

    // Client controller exports and state
    assert.match(loungeScript, /window\.initLoungeFoodSafetyScreen\s*=/);
    assert.match(loungeScript, /window\.loadLoungeFoodSafetyData\s*=/);
    assert.match(loungeScript, /window\.renderFoodSafetyStep1\s*=/);
    assert.match(loungeScript, /window\.renderFoodSafetyStep2\s*=/);
    assert.match(loungeScript, /window\.renderFoodSafetyStep3\s*=/);
    assert.match(loungeScript, /window\.saveCurrentStep1ToSheet\s*=/);
    assert.match(loungeScript, /window\.printCurrentLoungeFoodSafetyLog\s*=/);
    assert.match(loungeScript, /window\.foodSafetyState\s*=/);
    assert.match(loungeScript, /window\.openAddFoodSafetyStep1Modal\s*=/);
    assert.match(loungeScript, /window\.confirmAddFoodSafetyStep1\s*=/);
    assert.match(loungeScript, /window\.deleteFoodSafetyStep1\s*=/);
    assert.match(loungeScript, /window\.openAddFoodSafetyStep2Modal\s*=/);
    assert.match(loungeScript, /window\.confirmAddFoodSafetyStep2\s*=/);
    assert.match(loungeScript, /window\.deleteFoodSafetyStep2\s*=/);
    assert.match(loungeScript, /window\.updateStep2Field\s*=/);
    assert.match(loungeScript, /window\.updateStep2Name\s*=/);
    assert.match(loungeScript, /window\.updateStep2Qty\s*=/);

    // Modal & View HTML components
    const loungeModalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    assert.match(loungeModalHtml, /id="loungeFoodSafetyDateInput"/);
    assert.match(loungeModalHtml, /id="fsStep1TableBody"/);
    assert.match(loungeModalHtml, /id="fsStep2TableBody"/);
    assert.match(loungeModalHtml, /id="fsStep3TableBody"/);
    assert.match(loungeModalHtml, /id="modalAddFoodSafetyStep1"/);
    assert.match(loungeModalHtml, /id="modalAddFoodSafetyStep2"/);
    assert.match(loungeModalHtml, /loadLoungeFoodSafetyData\(\)/);
    assert.match(loungeModalHtml, /saveCurrentStep1ToSheet\(\)/);
    assert.match(loungeModalHtml, /printCurrentLoungeFoodSafetyLog\(\)/);

    // Backend Apps Script handlers
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    assert.match(codeGs, /function getDailyFoodSafetyData\(/);
    assert.match(codeGs, /function updateDailyFoodSafetyLog\(/);
});

test('lounge module eliminates hardcoded mock/seed data and standardizes dynamic data binding', () => {
    const loungeScript = readScript('js_module_lounge.html');

    // 1. Verify hardcoded demo products, raw materials, and recipes arrays are empty/dynamic
    assert.match(loungeScript, /const LOUNGE_MENU_DATABASE\s*=\s*\[\s*\];/);
    assert.doesNotMatch(loungeScript, /LNG-CF01/);
    assert.doesNotMatch(loungeScript, /NVL-001/);
    assert.doesNotMatch(loungeScript, /RCP-01/);

    // 2. Verify all 18 tables start clean (available, no pre-seated mock guests)
    assert.doesNotMatch(loungeScript, /status:\s*['"]occupied['"]/);
    assert.doesNotMatch(loungeScript, /status:\s*['"]billing['"]/);
    assert.doesNotMatch(loungeScript, /status:\s*['"]reserved['"]/);
    assert.match(loungeScript, /currentLoungeOrder\s*=\s*\[\s*\];/);

    // 3. Verify Food Safety has no hardcoded Oct 24, 2026 mock items (F202396, SadoEco)
    assert.doesNotMatch(loungeScript, /F202396/);
    assert.doesNotMatch(loungeScript, /seedStep1\s*=/);
    assert.match(loungeScript, /window\.clearAndInitFoodSafetyData\s*=/);

    // 4. Verify Subsystem Loaders and Exports for dynamic Stock & BOM Recipes
    assert.match(loungeScript, /window\.loadLoungeStockData\s*=/);
    assert.match(loungeScript, /window\.renderLoungeStockTable\s*=/);
    assert.match(loungeScript, /window\.loadLoungeRecipesFromBOM\s*=/);
    assert.match(loungeScript, /window\.renderLoungeRecipes\s*=/);
    assert.match(loungeScript, /window\.loungeStockStore\s*=/);
    assert.match(loungeScript, /window\.loungeRecipesStore\s*=/);

    // 5. Verify modal_lounge.html overview dynamic counter IDs
    const loungeModalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_lounge.html'), 'utf8');
    assert.match(loungeModalHtml, /id="loungeOverviewMenuCount"/);
    assert.match(loungeModalHtml, /id="loungeOverviewTableCount"/);
    assert.match(loungeModalHtml, /id="loungeOverviewStockCount"/);
    assert.match(loungeModalHtml, /id="loungeOverviewRecipeCount"/);
});

test('dashboard original layout restored and AI Assistant high stacking context', () => {
    // 1. Verify CSS rules exist for dashboard and AI assistant
    const cssBase = fs.readFileSync(path.join(__dirname, '..', 'css_base.html'), 'utf8');
    assert.match(cssBase, /\.hub-3col-grid\b/);
    assert.match(cssBase, /#dashboardHubLayer\s*\{[^}]*z-index:\s*99990;/);
    assert.match(cssBase, /#dashboardHubLayer\s+\.hub-calendar-days\s*\{[^}]*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/);

    const cssAi = fs.readFileSync(path.join(__dirname, '..', 'css_ai_assistant.html'), 'utf8');
    assert.match(cssAi, /#agAiLauncher\s*\{[^}]*z-index:\s*999999\s*!important;/);
    assert.match(cssAi, /#agAiPanel\s*\{[^}]*z-index:\s*999999\s*!important;/);

    // 2. Verify view_dashboard_hub.html contains restored original 3-column rows and AI triggers
    const hubView = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    assert.match(hubView, /class="hub-3col-grid"/);
    assert.match(hubView, /id="hubUpcomingTitle"/);
    assert.match(hubView, /id="hubAssignmentsContainer"/);
    assert.match(hubView, /id="hubCalendarMonthYear"/);
    assert.match(hubView, /id="hubCalendarWeekStrip"/);
    assert.match(hubView, /id="hubTasksContainer"/);
    assert.match(hubView, /id="hubMeetingDate"/);
    assert.match(hubView, /hubOpenQuickCreate\(\)/);
    assert.match(hubView, /openDeliveryModal\(\)/);
    assert.match(hubView, /toggleAgAiPanel\(\)/);

    // 3. Verify js_module_auth.html exports all required widget management functions
    const authScript = readScript('js_module_auth.html');
    assert.match(authScript, /const DASHBOARD_AVAILABLE_WIDGETS\s*=/);
    assert.match(authScript, /const DASHBOARD_PRESETS\s*=/);
    assert.match(authScript, /function getCurrentDashboardAccount\(/);
    assert.match(authScript, /function getAccountDashboardWidgets\(/);
    assert.match(authScript, /function saveAccountDashboardWidgets\(/);
    assert.match(authScript, /function renderCustomizedDashboardWidgets\(/);
    assert.match(authScript, /function hubRemoveWidget\(/);
    assert.match(authScript, /function hubAddWidget\(/);
    assert.match(authScript, /function applyWidgetPreset\(/);
    assert.match(authScript, /function resetAccountDashboardWidgets\(/);

    // 4. Test account-specific persistence isolation in sandboxed VM
    const mockLocalStorage = new Map();
    const sandbox = {
        currentUser: 'cashier_user_01',
        localStorage: {
            getItem: (k) => mockLocalStorage.get(k) || null,
            setItem: (k, v) => mockLocalStorage.set(k, String(v)),
            removeItem: (k) => mockLocalStorage.delete(k)
        },
        document: {
            getElementById: () => null,
            querySelectorAll: () => [],
            body: { classList: { contains: () => false, add: () => { }, remove: () => { } } }
        },
        window: {}
    };
    sandbox.window = sandbox;

    vm.createContext(sandbox);
    // Execute snippet extracting the widget logic
    const extractRegex = /\/\/ --- CUSTOMIZABLE DASHBOARD WIDGETS CONTROLLER[\s\S]*?window\.DASHBOARD_PRESETS = DASHBOARD_PRESETS;/;
    const match = authScript.match(extractRegex);
    assert.ok(match, 'Widget controller block must be present');
    vm.runInContext(match[0], sandbox);

    // Validate available visual widgets (original 12 + new ERP report widgets)
    assert.ok(sandbox.DASHBOARD_AVAILABLE_WIDGETS.length >= 12, 'Must provide at least 12 dashboard widgets');
    const widgetIds = sandbox.DASHBOARD_AVAILABLE_WIDGETS.map(w => w.id);
    assert.ok(widgetIds.includes('notifications'));
    assert.ok(widgetIds.includes('today_tasks'));
    assert.ok(widgetIds.includes('calendar_timeline'));
    assert.ok(widgetIds.includes('gauges_performance'));
    assert.ok(widgetIds.includes('board_meeting'));
    assert.ok(widgetIds.includes('quick_pos'));
    assert.ok(widgetIds.includes('fefo_expiry'));
    assert.ok(widgetIds.includes('minmax_po'));
    assert.ok(widgetIds.includes('inventory_stock'));
    assert.ok(widgetIds.includes('food_safety_fast'));
    assert.ok(widgetIds.includes('lounge_hero'));
    assert.ok(widgetIds.includes('festive_warehouse'));
    assert.ok(widgetIds.includes('assignments'));

    // Test account 1 customization
    sandbox.currentUser = 'store_hanoi_center';
    const primaryWidgets = ['lounge_hero', 'festive_warehouse', 'fefo_expiry'];
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), primaryWidgets);
    sandbox.isWidgetAllowedForIndustry = id => id !== 'festive_warehouse';
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), ['lounge_hero', 'fefo_expiry']);
    sandbox.isWidgetAllowedForIndustry = id => !primaryWidgets.includes(id);
    assert.ok(sandbox.getAccountDashboardWidgets().includes('notifications'));
    delete sandbox.isWidgetAllowedForIndustry;
    sandbox.saveAccountDashboardWidgets(['notifications', 'today_tasks', 'fefo_expiry']);

    // Test account 2 customization
    sandbox.currentUser = 'store_syrena';
    sandbox.saveAccountDashboardWidgets(['quick_pos', 'lounge_hero', 'food_safety_fast']);

    // Check account 1 remains unchanged (isolated)
    sandbox.currentUser = 'store_hanoi_center';
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), ['notifications', 'today_tasks', 'fefo_expiry', 'festive_warehouse']);

    // Check account 2 remains unchanged (isolated)
    sandbox.currentUser = 'store_syrena';
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), ['quick_pos', 'lounge_hero', 'food_safety_fast', 'festive_warehouse']);

    // Test add and remove for store_syrena
    sandbox.hubAddWidget('minmax_po');
    assert.ok(sandbox.getAccountDashboardWidgets().includes('minmax_po'));
    sandbox.hubRemoveWidget('quick_pos');
    assert.ok(!sandbox.getAccountDashboardWidgets().includes('quick_pos'));
    sandbox.applyWidgetPreset('default');
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), primaryWidgets);
    sandbox.saveAccountDashboardWidgets(['minmax_po']);
    sandbox.resetAccountDashboardWidgets();
    assert.deepEqual(Array.from(sandbox.getAccountDashboardWidgets()), primaryWidgets);

    // Test new ERP report widgets are registered
    assert.ok(widgetIds.includes('report_revenue_mini'), 'Revenue mini widget must be registered');
    assert.ok(widgetIds.includes('report_margin_mini'), 'Margin mini widget must be registered');
    assert.ok(widgetIds.includes('report_top_products'), 'Top products mini widget must be registered');
    assert.ok(widgetIds.includes('report_cash_flow'), 'Cash flow mini widget must be registered');

    // Test 3s long-press & rearrange controllers are exported
    assert.match(authScript, /function initDashboardLongPressAndDrag\(/);
    assert.match(authScript, /function enterDashboardRearrangeMode\(/);
    assert.match(authScript, /function exitDashboardRearrangeMode\(/);
    assert.match(authScript, /function saveCurrentDomCardOrder\(/);
});

test('retail POS client script parses cleanly, exports all window functions, and avoids Apps Script HTML Service truncation traps', () => {
    const posScript = readScript('js_module_retail_pos.html');
    assert.doesNotThrow(() => new Function(posScript), 'js_module_retail_pos.html must parse with zero syntax errors');

    // Apps Script HTML Service string safety: ensure no raw :// or unescaped // in string literals
    const lines = posScript.split('\n');
    lines.forEach((line, idx) => {
        if (line.includes('http://') || line.includes('https://')) {
            assert.fail(`Line ${idx + 1} contains raw protocol literal: ${line.trim()}`);
        }
    });

    const mockStorage = new Map();
    const sandbox = {
        localStorage: {
            getItem: (k) => mockStorage.get(k) || null,
            setItem: (k, v) => mockStorage.set(k, String(v)),
            removeItem: (k) => mockStorage.delete(k)
        },
        sessionStorage: {
            getItem: (k) => mockStorage.get(k) || null,
            setItem: (k, v) => mockStorage.set(k, String(v)),
            removeItem: (k) => mockStorage.delete(k)
        },
        document: {
            addEventListener: () => { },
            getElementById: () => null,
            querySelectorAll: () => [],
            querySelector: () => null,
            body: { classList: { add: () => { }, remove: () => { } } }
        },
        addEventListener: () => { },
        window: {}
    };
    sandbox.window = sandbox;

    vm.createContext(sandbox);
    assert.doesNotThrow(() => vm.runInContext(posScript, sandbox), 'IIFE execution must not throw ReferenceError or syntax errors');

    const expectedFunctions = [
        'switchRposMainTab',
        'handleRposSearch',
        'rposOpenVatInvoiceModal',
        'rposProcessPayment',
        'rposCheckManagerAuth',
        'syncRposUserDropdownUI',
        'rposToggleUserDropdown',
        'openRetailPosWorkspace',
        'isRposAdminUser',
        'buildVietQrImageUrl',
        'initRetailPosWorkspace',
        'rposSelectLine',
        'changeRposCatalogPage',
        'filterCatalogBySector',
        'filterCatalogByCategory',
        'filterRposCatalogProducts',
        'switchRposStore',
        'rposAddProductToCart',
        'switchRposRibbon',
        'rposNumpadPress',
        'rposApplyNumpadQuantity',
        'rposSubmitPin',
        'rposSetCashGiven',
        'rposSubmitCashPayment',
        'rposConfirmBankTransferPayment',
        'rposRenderK80ThermalBill',
        'rposPrintK80Direct',
        'rposStartNewTransaction',
        'closeRposModal',
        'openRposModal',
        'openRposCustomerModal',
        'rposSelectCustomer'
    ];

    expectedFunctions.forEach(fnName => {
        assert.equal(typeof sandbox[fnName], 'function', `${fnName} must be defined as a function on window`);
    });

    const gasCalls = [];
    const gasRunner = {
        withFailureHandler() { return this; },
        withSuccessHandler(handler) {
            gasCalls.push({ type: 'success-handler', handler });
            return this;
        },
        salesGetCustomers(token) {
            gasCalls.push({ type: 'salesGetCustomers', token });
        }
    };
    mockStorage.set('purchaseSession', 'test-session');
    sandbox.google = { script: { run: gasRunner } };
    sandbox.openRposCustomerModal();
    assert.deepEqual(gasCalls.map(({ type }) => type), ['success-handler', 'salesGetCustomers']);
    assert.equal(gasCalls[1].token, 'test-session');

    gasCalls.length = 0;
    sandbox.google.script.run = {
        withSuccessHandler(handler) {
            gasCalls.push({ type: 'success-handler', handler });
            return this;
        },
        getPartnersList(token) {
            gasCalls.push({ type: 'getPartnersList', token });
        }
    };
    sandbox.openRposCustomerModal();
    assert.deepEqual(gasCalls, [], 'POS must not fall back to the unrestricted partner list');

    // Verify buildVietQrImageUrl constructs a valid VietQR endpoint without raw // in source
    const qrUrl = sandbox.buildVietQrImageUrl('970422', '123456789', 500000, 'POS TEST', 'ANNAM GOURMET');
    assert.ok(qrUrl.startsWith('https://img.vietqr.io/image/970422-123456789-compact2.png'));
    assert.match(qrUrl, /amount=500000/);
    assert.match(qrUrl, /addInfo=POS%20TEST/);
    assert.match(qrUrl, /accountName=ANNAM%20GOURMET/);
});

test('Config_System applies only to VAT invoices and sales contracts, while POS, quotations, Movement, and 3-step logs use StoreConfigs', () => {
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const coreScript = readScript('js_core.html');
    const posScript = readScript('js_module_retail_pos.html');
    const settingsScript = readScript('js_module_settings.html');
    const salesScript = readScript('js_module_sales.html');
    const printScript = readScript('js_module_print.html');
    const reportsScript = readScript('js_module_reports.html');
    const festiveScript = readScript('js_module_festive_warehouse.html');

    // 1. Backend code.gs verification
    assert.match(codeGs, /const SYSTEM_CONFIG_SHEET = 'Config_System';/);
    assert.match(codeGs, /function getSystemConfig\(\)/);
    assert.match(codeGs, /function saveSystemConfig\(config,\s*token\)/);
    assert.match(codeGs, /function getStoreConfig\(username, requestedStore\)/);
    assert.doesNotMatch(
        codeGs.slice(codeGs.indexOf('function saveSystemConfig'), codeGs.indexOf('function getStoreConfig')),
        /Mirror to StoreConfigs/
    );

    // 2. Client core startup loads both separately without cross-polluting storeConfig
    assert.match(coreScript, /window\.systemConfig\s*=/);
    assert.match(coreScript, /function applySystemConfigToClient\(cfg\)/);
    assert.match(coreScript, /getSystemConfig\(\)/);
    assert.match(coreScript, /getStoreConfig\(userToLoad, activeStore\)/);

    // 3. Retail POS receipt and Quotations and 3-step print selector use StoreConfigs, never window.systemConfig
    assert.doesNotMatch(posScript, /window\.systemConfig/);
    assert.doesNotMatch(printScript.slice(0, printScript.indexOf('// --- PHẦN 3:')), /systemConfig\.(?:companyName|address|branchName|hotline|mst)/);

    // 4. Delivery note and ERP settings keep storeConfig separate from Config_System
    assert.match(settingsScript, /function renderDeliveryPDF\(data\)/);
    assert.match(settingsScript, /window\.storeConfig/);
    assert.match(settingsScript, /saveSystemConfig/);
    const taxSaveSlice = settingsScript.slice(
        settingsScript.indexOf('function saveTaxProfileSettingsJS()'),
        settingsScript.indexOf('function saveVatGatewaySettingsJS()')
    );
    assert.doesNotMatch(taxSaveSlice, /window\.storeConfig/);

    // 5. Sales contracts (regular + Festive) and VAT declaration XML reference window.systemConfig
    assert.match(salesScript, /function printSalesContractA4\(contractNo\)/);
    assert.match(salesScript, /window\.systemConfig/);
    assert.match(salesScript, /BÊN A \(BÊN BÁN\)/);
    assert.match(salesScript, /printSalesContractA4\('\$\{c\.contractNo\}'\)/);
    assert.match(salesScript, /window\.printSalesContractA4\s*=\s*printSalesContractA4/);
    assert.match(festiveScript, /window\.systemConfig/);
    assert.match(reportsScript, /window\.systemConfig/);

    // 6. Test evaluation of printSalesContractA4 and K80 receipt builder in VM
    const mockWindow = {
        systemConfig: {
            companyName: "CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU - CHI NHÁNH HÀ NỘI",
            englishName: "PREMIUM FOOD DISTRIBUTION COMPANY LIMITED",
            tradeName: "ANNAM GOURMET HANOI CENTRE",
            taxCode: "0311187079",
            address: "Tầng B1 tòa nhà Hanoi Centre số 175 Nguyễn Thái Học",
            phone: "0914 728 855",
            email: "finance@annam-gourmet.vn",
            website: "https://annam-gourmet.vn",
            legalRep: "Nguyễn Minh Quang",
            repTitle: "Tổng Giám Đốc",
            repId: "001095012345",
            bankAccount: "0909123456",
            bankName: "MBBank (Ngân hàng TMCP Quân Đội)",
            slogan: "Thực phẩm nhập khẩu cao cấp",
            footer: "Cảm ơn Quý Khách - Hẹn Gặp Lại!"
        },
        open: (url, target, features) => ({
            document: {
                written: '',
                write(html) { this.written += html; },
                close() { }
            },
            focus() { },
            print() { }
        })
    };

    const salesContext = {
        window: mockWindow,
        document: {
            getElementById: () => null
        },
        formatCurrency: n => n,
        fmtVND: n => `${n} đ`,
        salesContractsData: [
            { contractNo: 'HĐ-2026/01-METROPOLE', customer: 'Khách sạn Metropole Hanoi', signDate: '15/01/2026', validUntil: '31/12/2026', value: 1200000000, paid: 850000000, status: 'ACTIVE' }
        ],
        setTimeout: () => { }
    };

    vm.createContext(salesContext);
    vm.runInContext(salesScript, salesContext);

    assert.equal(typeof salesContext.window.printSalesContractA4, 'function');
    salesContext.window.printSalesContractA4('HĐ-2026/01-METROPOLE');
});

test('Today tasks widget isolates tasks by store and provides swipe-to-delete markup and methods', () => {
    // 1. Verify CSS styles for swipe-to-delete exist
    const css = fs.readFileSync(path.join(__dirname, '..', 'css_base.html'), 'utf8');
    assert.match(css, /\.hub-task-swipe-item/);
    assert.match(css, /\.hub-task-swipe-action/);
    assert.match(css, /\.hub-task-swipe-front/);
    assert.match(css, /\.hub-task-swipe-btn/);

    // 2. Verify HTML template contains task container and store badge
    const hubHtml = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    assert.match(hubHtml, /id="hubTasksContainer"/);
    assert.match(hubHtml, /id="hubTasksStoreBadge"/);

    // 3. Verify JavaScript logic in js_module_auth.html
    const authScript = readScript('js_module_auth.html');
    assert.match(authScript, /function getActiveStoreForTasks/);
    assert.match(authScript, /function getAllStoredTasks/);
    assert.match(authScript, /function getStoredTasks/);
    assert.match(authScript, /function renderHubTasks/);
    assert.match(authScript, /function hubToggleTaskSwipe/);
    assert.match(authScript, /function hubDeleteTask/);

    // 4. Test logic and store isolation in a VM sandbox
    const mockStorage = new Map();
    let innerHtmlWritten = '';
    const taskContext = {
        hubTr_: (_key, fallback) => fallback,
        currentUser: 'cashier_01',
        window: {},
        localStorage: {
            getItem: (k) => mockStorage.get(k) || null,
            setItem: (k, v) => mockStorage.set(k, String(v)),
            removeItem: (k) => mockStorage.delete(k)
        },
        document: {
            getElementById: (id) => {
                if (id === 'hubTasksContainer') {
                    return {
                        set innerHTML(val) { innerHtmlWritten = val; },
                        get innerHTML() { return innerHtmlWritten; }
                    };
                }
                if (id === 'hubTasksStoreBadge') {
                    return { innerText: '' };
                }
                return null;
            },
            querySelectorAll: () => []
        },
        confirm: () => true,
        showToast: () => { }
    };
    taskContext.window = taskContext;

    // Run the Section 8 snippet in VM
    const match = authScript.match(/\/\/ 8\. REAL TODAY TASKS CONTROLLER[\s\S]*?window\.hubAddNewTaskPrompt = hubAddNewTaskPrompt;/);
    assert.ok(match, 'Section 8 Today tasks block must be present in js_module_auth.html');

    vm.createContext(taskContext);
    vm.runInContext(match[0], taskContext);

    // Missing store selection and fresh storage must not seed sample business tasks.
    assert.equal(taskContext.getActiveStoreForTasks(), '');
    assert.deepEqual(Array.from(taskContext.getStoredTasks(true)), []);
    taskContext.window.currentUserStore = 'RGSTBP';
    const rgstbpTasks = taskContext.getAllStoredTasks();
    rgstbpTasks.push({
        id: 1,
        title: 'Kiểm kê hàng tại RGSTBP',
        time: '01h 00m',
        progress: 10,
        sub: 'Công việc đã nhập',
        store: 'RGSTBP'
    });
    taskContext.localStorage.setItem('quickapp_hub_tasks', JSON.stringify(rgstbpTasks));
    assert.equal(taskContext.getStoredTasks(true).length, 1);

    // Render for RGSTBP: verify swipe elements are generated
    taskContext.renderHubTasks();
    assert.match(innerHtmlWritten, /hub-task-swipe-item/);
    assert.match(innerHtmlWritten, /hub-task-swipe-action/);
    assert.match(innerHtmlWritten, /hub-task-swipe-front/);
    assert.match(innerHtmlWritten, /hubDeleteTask/);

    // Switch store to S01_17
    taskContext.window.currentUserStore = 'S01_17';
    assert.equal(taskContext.getActiveStoreForTasks(), 'S01_17');

    // S01_17 currently has 0 tasks: ensure complete isolation from RGSTBP
    const s01Tasks = taskContext.getStoredTasks(true);
    assert.equal(s01Tasks.length, 0);

    // Add a task for S01_17
    const all = taskContext.getAllStoredTasks();
    all.push({
        id: 9999,
        title: 'Nhiệm vụ riêng chi nhánh S01_17',
        time: '01h 00m',
        progress: 20,
        sub: 'Test isolation',
        store: 'S01_17'
    });
    taskContext.localStorage.setItem('quickapp_hub_tasks', JSON.stringify(all));

    // Verify S01_17 now sees only its task
    const s01Updated = taskContext.getStoredTasks(true);
    assert.equal(s01Updated.length, 1);
    assert.equal(s01Updated[0].id, 9999);
    assert.equal(s01Updated[0].store, 'S01_17');

    // Switch back to RGSTBP: ensure S01_17 task 9999 is NOT visible
    taskContext.window.currentUserStore = 'RGSTBP';
    const rgstbpCheck = taskContext.getStoredTasks(true);
    assert.ok(!rgstbpCheck.some(t => t.id === 9999));

    // Delete the user-created task for RGSTBP.
    taskContext.hubDeleteTask(1);
    const afterDelete = taskContext.getStoredTasks(true);
    assert.ok(!afterDelete.some(t => t.id === 1));
});

test('Detention Report Check module replaces Sync notes, provides SOH, Retail Sale, and MTC/Top4CATs/TotalProd reports', () => {
    // 1. Verify Card 2 on Dashboard Hub replaced with Detention report
    const hubHtml = fs.readFileSync(path.join(__dirname, '..', 'view_dashboard_hub.html'), 'utf8');
    assert.match(hubHtml, /openDetentionReportWorkspace\(\)/);
    assert.match(hubHtml, /Detention report/);
    assert.match(hubHtml, /Onhand, Sale &amp; KPI/);

    // 2. Verify modal_detention.html template structure
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');
    assert.match(modalHtml, /id="detentionWorkspaceLayer"/);
    assert.match(modalHtml, /detention-light-mode/);
    assert.match(modalHtml, /id="detentionTabBtnOverview"/);
    assert.match(modalHtml, /id="detentionTabBtnSOH"/);
    assert.match(modalHtml, /id="detentionTabBtnSale"/);
    assert.match(modalHtml, /id="detentionTabBtnMTC"/);
    assert.match(modalHtml, /id="detentionTabBtnTopCat"/);
    assert.match(modalHtml, /id="detentionTabBtnTotalProd"/);
    assert.match(modalHtml, /id="detentionTabBtnData"/);
    assert.match(modalHtml, /id="detentionViewOverview"/);
    assert.match(modalHtml, /id="overviewStoreFilterSelect"/);
    assert.match(modalHtml, /id="overviewRegionFilter"/);
    assert.match(modalHtml, /id="overviewStoreCardsGrid"/);
    assert.match(modalHtml, /id="sohTableBody"/);
    assert.match(modalHtml, /id="sohStoreFilter"/);
    assert.match(modalHtml, /id="sohPaginationBtns"/);
    assert.match(modalHtml, /id="saleTableBody"/);
    assert.match(modalHtml, /id="salePaginationBtns"/);
    assert.match(modalHtml, /id="mtcStoreFilter"/);
    assert.match(modalHtml, /id="mtcRegionFilter"/);
    assert.match(modalHtml, /id="mtcOpenFilter"/);
    assert.match(modalHtml, /id="topCatStoreFilter"/);
    assert.match(modalHtml, /id="topCatRegionFilter"/);
    assert.match(modalHtml, /id="topCatOpenFilter"/);
    assert.match(modalHtml, /id="totalProdStoreFilter"/);
    assert.match(modalHtml, /id="totalProdRegionFilter"/);
    assert.match(modalHtml, /id="hoStoreRankingTableBody"/);

    // 3. Verify js_module_detention.html script parsing and method exports
    const detentionScript = readScript('js_module_detention.html');
    assert.match(detentionScript, /window\.openDetentionReportWorkspace\s*=/);
    assert.match(detentionScript, /window\.closeDetentionReportWorkspace\s*=/);
    assert.match(detentionScript, /window\.syncDetentionThemeWithDashboard\s*=/);
    assert.match(detentionScript, /window\.switchDetentionTab\s*=/);
    assert.match(detentionScript, /window\.switchDetentionSubReport\s*=/);
    assert.match(detentionScript, /window\.handleOverviewStoreChange\s*=/);
    assert.match(detentionScript, /window\.handleDetentionGlobalStoreChange\s*=/);
    assert.match(detentionScript, /window\.applyMtcFilters\s*=/);
    assert.match(detentionScript, /window\.applyTopCatFilters\s*=/);
    assert.match(detentionScript, /window\.applyTotalProdFilters\s*=/);
    assert.match(detentionScript, /window\.handleSohFileUpload\s*=/);
    assert.match(detentionScript, /window\.handleSaleFileUpload\s*=/);
    assert.match(detentionScript, /window\.exportDetentionActiveReportToExcel\s*=/);

    // 4. Test script in sandboxed VM
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null // Fallback in-memory mode
    };
    detentionContext.window = detentionContext;

    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    // Assert exported global functions
    assert.equal(typeof detentionContext.window.openDetentionReportWorkspace, 'function');
    assert.equal(typeof detentionContext.window.closeDetentionReportWorkspace, 'function');
    assert.equal(typeof detentionContext.window.syncDetentionThemeWithDashboard, 'function');
    assert.equal(typeof detentionContext.window.switchDetentionTab, 'function');
    assert.equal(typeof detentionContext.window.switchDetentionSubReport, 'function');
    assert.equal(typeof detentionContext.window.handleOverviewStoreChange, 'function');
    assert.equal(typeof detentionContext.window.handleDetentionGlobalStoreChange, 'function');
    assert.equal(typeof detentionContext.window.applySohFilters, 'function');
    assert.equal(typeof detentionContext.window.applySaleFilters, 'function');
    assert.equal(typeof detentionContext.window.applyMtcFilters, 'function');
    assert.equal(typeof detentionContext.window.applyTopCatFilters, 'function');
    assert.equal(typeof detentionContext.window.applyTotalProdFilters, 'function');
    assert.equal(typeof detentionContext.window.setMtcRule, 'function');
    assert.equal(typeof detentionContext.window.handleMtcStoreCardClick, 'function');
    assert.equal(typeof detentionContext.window.exportDetentionActiveReportToExcel, 'function');
});

test('MTC masks only evaluate explicitly mapped stores while custom regional rules remain supported', () => {
    const detentionScript = readScript('js_module_detention.html');
    assert.match(detentionScript, /buildLiveMtcItems\(sohList,\s*saleList\)/);
    assert.match(detentionScript, /storeStats\.sort\(\(a,\s*b\)\s*=>\s*\(b\.passRate\s*\|\|\s*-1\)\s*-\s*\(a\.passRate\s*\|\|\s*-1\)\)/);

    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    assert.equal(detentionContext.window.isStoreOpenByMask(1, 'RGSAP'), true);
    assert.equal(detentionContext.window.isStoreOpenByMask(1, 'SSGNASOS'), false);
    assert.equal(detentionContext.window.isMtcItemOpenAtStore(
        { openByStore: { RGSAP: true } },
        { dept: 'SSGNASOS', region: 'SGN' }
    ), false);
    assert.equal(detentionContext.window.isMtcItemOpenAtStore(
        { regional: 'RHCM' },
        { dept: 'RGSAP', region: 'SGN' }
    ), true);
    assert.equal(detentionContext.window.isMtcItemOpenAtStore(
        { regional: 'RHCM' },
        { dept: 'RGSTBP', region: 'HANA' }
    ), false);
    assert.equal(typeof detentionContext.window.handleMtcStoreCardClick, 'function');
});

test('MTC detail and KPI use identical rule minimums and pass thresholds', () => {
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const getMinimum = detentionContext.window.getMtcMinimumStock;
    const isPass = detentionContext.window.isMtcStockPass;
    const currentItem = { unit: 'pcs', cat5Pct: 0.1, ruleType: 'current' };
    const threeDayItem = { unit: 'pcs', ruleType: '3days' };
    const gramItem = { unit: 'g', ruleType: '7days' };

    assert.equal(getMinimum(currentItem, 100, 'current', 0), 10);
    assert.equal(getMinimum(threeDayItem, 30, '3days', 0), 1);
    assert.equal(getMinimum({ unit: 'g' }, 30, '3days', 0), 100);
    assert.equal(getMinimum(gramItem, 3000, '7days', 0), 100);
    assert.equal(getMinimum({ unit: 'g' }, 0, 'current', 120), 100);
    assert.equal(isPass(currentItem, 100, 9.9, 'current'), false);
    assert.equal(isPass(currentItem, 100, 10, 'current'), true);
    assert.equal(isPass(currentItem, 0.3333, 3, 'current'), true);
    assert.equal(isPass({ ...gramItem, sales7DayQty: 99, movement7DayQty: 0 }, 3000, 700, '7days'), false);
    assert.equal(isPass({ ...gramItem, sales7DayQty: 100, movement7DayQty: 0 }, 3000, 0, '7days'), true);
    assert.equal(isPass({ ...gramItem, sales7DayQty: 0, movement7DayQty: -150 }, 3000, 0, '7days'), true);
    assert.equal(isPass(currentItem, 0, 1, 'current'), true);
    assert.equal(isPass(currentItem, 0, 0, 'current'), false);
    assert.equal(isPass({ unit: 'pcs', ruleType: '3days', salesDataAvailable: true }, 0, 1, 'all'), true);
    assert.equal(isPass({
        unit: 'pcs',
        ruleType: '3days',
        salesDataAvailable: true,
        salesWindowAvailable: false
    }, 0, 1, 'all'), false);
    assert.match(detentionScript, /const storeOnhandDataAvailable = storesWithSoh\.has\(store\.dept\)/);
    assert.match(detentionScript, /const onhandDataAvailable = storesWithSoh\.has\(store\.dept\)/);
    assert.match(detentionScript, /const storeSalesSourceAvailable = storesWithSale\.has\(store\.dept\)/);
    assert.match(detentionScript, /const salesSourceAvailable = storesWithSale\.has\(store\.dept\)/);
    assert.match(detentionScript, /const salesDataAvailable = storeOnhandDataAvailable \|\| storeSalesSourceAvailable/);
    assert.match(detentionScript, /const salesDataAvailable = onhandDataAvailable \|\| salesSourceAvailable/);
    assert.match(detentionScript, /selectedStatus !== 'ALL' && item\.salesDataAvailable === false/);
    assert.match(detentionScript, /const qtyLabel = item\.salesDataAvailable === false \? '—'/);
    assert.match(detentionScript, /const monthlyQtyLabel = row\.salesSourceAvailable === false \? '—'/);
    assert.match(detentionScript, /'Tồn Khả Dụng \(SOH\)': x\.onhandDataAvailable === false \? '' : x\.onhandQty/);
    assert.match(detentionScript, /'On-hand \(SOH\)': x\.qty/);
    assert.doesNotMatch(detentionScript, /KPI chỉ được tính sau khi import Onhand cùng Retail Sales Report/);
});

test('MTC dashboard and report preserve per-rule availability instead of reusing another rule rate', () => {
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const rows = [
        {
            store: 'RGSAP', isOpen: true, isMtc: true, ruleType: 'current',
            statusCode: 'PASS', qty: 10, monthlyQty: 100, cat5Pct: 0.1,
            salesDataAvailable: true, calculationAvailable: true
        },
        {
            store: 'RGSAP', isOpen: true, isMtc: true, ruleType: '3days',
            statusCode: 'SALES_PERIOD_INCOMPLETE', qty: 1, monthlyQty: 10,
            salesDataAvailable: true, calculationAvailable: false, salesWindowAvailable: false
        },
        {
            store: 'RGSAP', isOpen: true, isMtc: true, ruleType: '7days',
            statusCode: 'PASS', qty: 1, monthlyQty: 0,
            salesDataAvailable: true, calculationAvailable: true, salesWindowAvailable: true
        }
    ];
    const reportMetrics = detentionContext.window.getMtcReportMetrics(rows);
    const profile = detentionContext.window.computeDynamicStoreProfiles(rows).profiles.RGSAP;

    assert.equal(reportMetrics.overall.available, false);
    assert.equal(reportMetrics.overall.rate, null);
    assert.equal(reportMetrics.byRule.current.rate, 100);
    assert.equal(reportMetrics.byRule['3days'].available, false);
    assert.equal(reportMetrics.byRule['3days'].rate, null);
    assert.equal(reportMetrics.byRule['7days'].rate, 100);
    assert.equal(profile.mtcPassRate, null);
    assert.equal(profile.mtcCurrentRate, reportMetrics.byRule.current.rate);
    assert.equal(profile.mtc3DaysRate, reportMetrics.byRule['3days'].rate);
    assert.equal(profile.mtc7DaysRate, reportMetrics.byRule['7days'].rate);
    assert.equal(profile.hasMtcReportData, false);
    assert.match(detentionScript, /const overall = currentMtcRule === 'all' \? metrics\.overall : metrics\.byRule\[currentMtcRule\]/);
});

test('MTC Beef Tenderloin quantity override is shared by dashboard and report calculations', () => {
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const resolveQuantity = detentionContext.window.resolveMtcOnhandQuantity;
    const item = { itemNo: 'F999999', name: 'Beef Tenderloin TRAD' };
    assert.equal(resolveQuantity(item, 5, 120000, 100001), 120000);
    assert.equal(resolveQuantity(item, 5, 120000, 100000), 5);
    assert.equal(resolveQuantity({ ...item, name: 'Other item' }, 5, 120000, 100001), 5);
    assert.equal((detentionScript.match(/qty = resolveMtcOnhandQuantity\(/g) || []).length, 2);
});

test('Detention imports ERP sale/onhand keys and selects 20 days or the 10-day fallback', () => {
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const detectHeaders = detentionContext.window.detectDetentionFileHeaders;
    const onhandHeaders = detectHeaders([[
        'Warehouse ID', 'Product ID', 'Product Name', 'Available Physical Quantity'
    ]], 'soh');
    assert.equal(onhandHeaders.colMap.store, 0);
    assert.equal(onhandHeaders.colMap.itemNo, 1);
    assert.equal(onhandHeaders.colMap.qty, 3);

    const uploadedOnhandHeaders = detectHeaders([[
        'Item number', 'Product name', 'Search name', 'Configuration', 'Warehouse', 'Batch number',
        'Physical inventory', 'Physical reserved', 'Available physical', 'Shelf-life days'
    ]], 'soh');
    assert.equal(uploadedOnhandHeaders.colMap.itemNo, 0);
    assert.equal(uploadedOnhandHeaders.colMap.store, 4);
    assert.equal(uploadedOnhandHeaders.colMap.qty, 8);

    const saleHeaders = detectHeaders([
        ['AGM-Retail Sales Report'],
        ['Receipt date', 'Retail Store ID', 'Item number ', 'Quantity ', 'Posting Status']
    ], 'sale');
    assert.equal(saleHeaders.headerRowIdx, 1);
    assert.equal(saleHeaders.colMap.saleDate, 0);
    assert.equal(saleHeaders.colMap.store, 1);
    assert.equal(saleHeaders.colMap.itemNo, 2);
    assert.equal(saleHeaders.colMap.qty, 3);
    assert.equal(saleHeaders.colMap.postingStatus, 4);

    const matrixSaleHeaders = detectHeaders([
        ['Retail Sales By Item'],
        ['ItemID', 'Item Name', 'Section', 'Department', 'Sub Department', null, 'Category', 'Sub Category', 'Type', 'Sub Type', 'unit', 'RGSTBP', null]
    ], 'sale');
    assert.equal(matrixSaleHeaders.headerRowIdx, 1);
    assert.equal(matrixSaleHeaders.colMap.itemNo, 0);
    assert.equal(matrixSaleHeaders.colMap.store, undefined);
    assert.equal(matrixSaleHeaders.colMap.qty, undefined);

    const asOf = new Date('2026-11-02T12:00:00Z');
    const asOfDay = Date.UTC(2026, 10, 2);
    const makeDailySales = (days, quantity) => Array.from({ length: days }, (_, index) => ({
        itemNo: 'F123456',
        store: 'RGSAP',
        saleDate: new Date(asOfDay - index * 86400000).toISOString().slice(0, 10),
        quantity
    }));

    const fullWindow = detentionContext.window.buildDetentionSalesLookup(makeDailySales(20, 1), asOf);
    const fullWindowRow = fullWindow.lookup.get('RGSAP__F123456');
    assert.equal(fullWindow.status.baselineDays, 20);
    assert.equal(fullWindowRow.monthlyQty, 30);
    assert.equal(fullWindowRow.sales3DayQty, 3);
    assert.equal(fullWindowRow.sales7DayQty, 7);
    assert.equal(fullWindow.quantityLookup.get('RGSAP__F123456'), 20);
    const sameSkuOtherWarehouse = fullWindow.lookup.get('RGSHN__F123456');
    assert.equal(sameSkuOtherWarehouse, undefined);
    assert.equal(fullWindow.quantityLookup.get('RGSHN__F123456'), undefined);
    const groupedRows = detentionContext.window.buildDetentionSalesLookup([
        ...makeDailySales(20, 1),
        {
            itemNo: 'F123456',
            store: 'RGSHN',
            saleDate: '2026-11-02',
            quantity: 4
        },
        {
            itemNo: 'F123456',
            store: 'RGSAP',
            saleDate: '2026-11-02',
            quantity: 2
        }
    ], asOf);
    assert.equal(groupedRows.lookup.get('RGSAP__F123456').sales3DayQty, 5);
    assert.equal(groupedRows.lookup.get('RGSHN__F123456').sales3DayQty, 4);
    assert.equal(groupedRows.lookup.get('RGSAP__F123456').monthlyQty, 33);

    const fallbackWindow = detentionContext.window.buildDetentionSalesLookup(makeDailySales(10, 2), asOf);
    assert.equal(fallbackWindow.status.baselineDays, 10);
    assert.equal(fallbackWindow.lookup.get('RGSAP__F123456').monthlyQty, 60);
    assert.equal(fallbackWindow.lookup.get('RGSAP__F123456').sales3DayQty, 6);

    const insufficientWindow = detentionContext.window.buildDetentionSalesLookup(makeDailySales(9, 2), asOf);
    assert.equal(insufficientWindow.status.available, false);
    assert.equal(insufficientWindow.status.baselineDays, 0);
    assert.equal(detentionContext.window.isMtcStockPass(
        { unit: 'pcs', salesDataAvailable: false }, 0, 8, '3days'
    ), false);

    const staleSales = detentionContext.window.buildDetentionSalesLookup([{
        itemNo: 'F123456',
        store: 'RGSAP',
        saleDate: '2021-09-25',
        quantity: 3
    }], asOf);
    assert.equal(staleSales.status.available, false);
    assert.equal(staleSales.status.coverageDays, 0);
    assert.equal(staleSales.lookup.size, 0);
    assert.equal(staleSales.quantityLookup.get('RGSAP__F123456'), 3);
    detentionContext.window._detentionSnapshotDate = '2026-11-01';
    const snapshotSales = detentionContext.window.buildDetentionSalesLookup(makeDailySales(20, 1));
    assert.equal(detentionContext.window.getDetentionSalesEndDate([]), '2026-10-31');
    assert.equal(snapshotSales.status.asOfDate, '2026-10-31');
    const monthlyAverage = detentionContext.window.buildDetentionSalesLookup([{
        itemNo: 'F123456',
        store: 'RGSAP',
        monthlyQty: 12,
        salesBasis: 'monthly-average'
    }], asOf);
    assert.equal(monthlyAverage.lookup.get('RGSAP__F123456').monthlyQty, 12);
    assert.equal(monthlyAverage.quantityLookup.has('RGSAP__F123456'), false);
    assert.equal(monthlyAverage.storeCoverage.get('RGSAP').sales3DayAvailable, false);
    assert.match(detentionScript, /window\.addEventListener\('pagehide'/);
    assert.match(detentionScript, /window\.processDetentionFileBatch\s*=/);
    assert.match(detentionScript, /detention_slot_registry/);
});

test('Detention matrix workbooks retain reported units and monthly average revenue without inventing dates', () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__extractMatrixSalesFromWorkbook = extractMatrixSalesFromWorkbook;\n    })();');
    const matrixRows = [
        ['Product ID', 'Product Name', 'Unit', 'RGSTBP', null],
        ['', '', '', 'Average sale', 'Average revenue'],
        ['F123456', 'Matrix product', 'kg', 30, 900000]
    ];
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        XLSX: { utils: { sheet_to_json: () => matrixRows } }
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const extracted = detentionContext.window.__extractMatrixSalesFromWorkbook({
        SheetNames: ['Sale'],
        Sheets: { Sale: {} }
    });
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].store, 'RGSTBP');
    assert.equal(extracted[0].unit, 'kg');
    assert.equal(extracted[0].monthlyQty, 10);
    assert.equal(extracted[0].monthlyRevenue, 300000);
    assert.equal(extracted[0].salesBasis, 'monthly-average');
    assert.equal(extracted[0].saleDate, undefined);
});

test('Detention transaction upload filters Posted rows, preserves sale dates, replaces old data, and keeps old data on parse failure', async () => {
    let saleRows = [
        ['Transaction Date', 'Retail Store ID', 'Product ID', 'Quantity', 'Posting Status'],
        ['2026-10-27', 'RGSTBP', 'F123456', 2, 'Posted'],
        ['2026-10-28', 'RGSTBP', 'F123456', 3, 'Posted'],
        ['2026-10-29', 'RGSTBP', 'F123456', 50, 'Voided']
    ];
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null,
        XLSX: {
            read: () => ({ SheetNames: ['Sales'], Sheets: { Sales: {} } }),
            utils: { sheet_to_json: () => saleRows }
        }
    };
    detentionContext.FileReader = function () {
        this.readAsArrayBuffer = () => {
            this.onload({ target: { result: new Uint8Array([1]) } });
        };
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);
    detentionContext._detentionMemCache.store_sales = [{ store: 'RGSAP', itemNo: 'OLD-SKU' }];

    await detentionContext.window.handleSaleFileUpload({ files: [{ name: 'transactions.xlsx' }], value: 'selected' });
    const uploaded = detentionContext._detentionMemCache.store_sales;
    assert.equal(uploaded.length, 2);
    assert.deepEqual(Array.from(uploaded, row => row.quantity), [2, 3]);
    assert.deepEqual(Array.from(uploaded, row => row.saleDate), ['2026-10-27', '2026-10-28']);

    saleRows = [
        ['Transaction Date', 'Retail Store ID', 'Product ID', 'Quantity', 'Posting Status'],
        ['2026-10-29', 'RGSTBP', 'F123456', 50, 'Voided']
    ];
    await detentionContext.window.handleSaleFileUpload({ files: [{ name: 'invalid-transactions.xlsx' }], value: 'selected' });
    assert.equal(detentionContext._detentionMemCache.store_sales, uploaded);

    saleRows = [
        ['ItemID', 'Item Name', 'Section', 'Department', 'Sub Department', null, 'Category', 'Sub Category', 'Type', 'Sub Type', 'unit', 'RGSTBP', null],
        ['F123456', 'Matrix item', 'FRESH', 'FRESH', 'FRESH', null, 'Produce', 'Fruit', 'Item', 'Item', 'pcs', 12, 340000]
    ];
    await detentionContext.window.handleSaleFileUpload({ files: [{ name: 'retail-sales-by-item.xlsx' }], value: 'selected' });
    const matrixSale = detentionContext._detentionMemCache.store_sales;
    assert.equal(matrixSale.length, 1);
    assert.equal(matrixSale[0].store, 'RGSTBP');
    assert.equal(matrixSale[0].quantity, 12);
    assert.equal(matrixSale[0].monthlyQty, 0);
    assert.equal(matrixSale[0].monthlyRevenue, 340000);
    assert.equal(matrixSale[0].salesBasis, 'aggregate');
    assert.equal(matrixSale[0].saleDate, undefined);
});

test('Detention report adds all-date sales by warehouse and SKU while allowing onhand-only calculation', async () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__buildCustomizedDetentionSheet = buildCustomizedDetentionSheet; window.__buildLiveMtcItems = buildLiveMtcItems; window.__renderTopCategoryReportView = renderTopCategoryReportView; window.__getCurrentTopCategoryRows = function () { return currentFilteredTopCat; }; window.__getDetentionTodayKey = function () { return detentionDateKey(new Date()); };\n    })();');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const build = detentionContext.window.__buildCustomizedDetentionSheet;
    const onhand = [{
        store: 'RGSAP',
        itemNo: 'F123456',
        mappingNo: 'F123456',
        name: 'Test fresh item',
        dept: 'FRESH',
        onhandQuyDoi: 12,
        purchStatus: 'None'
    }];
    const sales = [
        { store: 'RGSAP', itemNo: 'F123456', combinedCode: 'F123456', quantity: 4, saleDate: '2021-09-25' },
        { store: 'RGSAP', itemNo: 'F123456', combinedCode: 'F123456', quantity: 3, saleDate: '2021-09-26' },
        { store: 'RGSTBP', itemNo: 'F123456', combinedCode: 'F123456', quantity: 8, saleDate: '2021-09-25' }
    ];

    const onhandOnlyRow = build(onhand, []).find(row => row.store === 'RGSAP' && row.itemNo === 'F123456');
    assert.equal(onhandOnlyRow.qty, 12);
    assert.equal(onhandOnlyRow.onhandQty, 12);
    assert.equal(onhandOnlyRow.salesDataAvailable, true);

    const combinedRows = build(onhand, sales);
    const combinedRow = combinedRows.find(row => row.store === 'RGSAP' && row.itemNo === 'F123456');
    const salesOnlyRow = combinedRows.find(row => row.store === 'RGSTBP' && row.itemNo === 'F123456');
    assert.equal(combinedRow.qty, 12);
    assert.equal(combinedRow.onhandQty, 12);
    assert.equal(combinedRow.salesQtyTotal, 7);
    assert.equal(combinedRow.reportQty, 19);
    assert.equal(combinedRow.monthlyQty, 0);
    assert.equal(salesOnlyRow.qty, 0);
    assert.equal(salesOnlyRow.reportQty, 8);
    assert.equal(salesOnlyRow.onhandQty, 0);
    assert.equal(salesOnlyRow.salesDataAvailable, true);

    const mtcOnhand = [{
        store: 'RGSAP',
        itemNo: 'F145184',
        mappingNo: 'F145184',
        name: 'MTC Toulouse Sausage (g)',
        dept: 'FRESH',
        onhandQuyDoi: 12,
        purchStatus: 'None'
    }];
    const mtcOnhandOnly = detentionContext.window.__buildLiveMtcItems(mtcOnhand, [])
        .find(row => row.store === 'RGSAP' && row.itemNo === 'F145184');
    assert.equal(mtcOnhandOnly.qty, 12);
    assert.equal(mtcOnhandOnly.salesDataAvailable, true);

    const asOfDay = Date.parse(`${detentionContext.window.__getDetentionTodayKey()}T00:00:00Z`);
    const mtcSales = Array.from({ length: 20 }, (_, index) => {
        const saleDate = new Date(asOfDay - index * 86400000);
        return {
            store: 'RGSAP',
            itemNo: 'F145184',
            combinedCode: 'F145184',
            quantity: 1,
            saleDate: saleDate.toISOString().slice(0, 10)
        };
    });
    mtcSales.push({
        store: 'RGSAP',
        itemNo: 'F145184',
        combinedCode: 'F145184',
        quantity: 5,
        saleDate: '2021-09-25'
    });
    const mtcCombined = detentionContext.window.__buildLiveMtcItems(mtcOnhand, mtcSales)
        .find(row => row.store === 'RGSAP' && row.itemNo === 'F145184');
    assert.equal(mtcCombined.qty, 12);
    assert.equal(mtcCombined.salesQtyTotal, 25);
    assert.equal(mtcCombined.monthlyQty, 30);
    assert.equal(mtcCombined.sales3DayQty, 3);
    assert.equal(mtcCombined.sales7DayQty, 7);

    detentionContext._detentionMemCache.store_onhand = [{
        store: 'RGSAP',
        itemNo: 'C102010',
        mappingNo: 'C102010',
        onhandQuyDoi: 5,
        purchStatus: 'None'
    }];
    detentionContext._detentionMemCache.store_sales = [{
        store: 'RGSAP',
        itemNo: 'C102010',
        combinedCode: 'C102010',
        quantity: 2,
        monthlyQty: 2
    }];
    await detentionContext.window.__renderTopCategoryReportView();
    const topCategoryRow = detentionContext.window.__getCurrentTopCategoryRows()
        .find(row => row.store === 'RGSAP' && row.itemNo === 'C102010');
    assert.equal(topCategoryRow.soh, 5);
    assert.equal(topCategoryRow.sale, 0);
    assert.equal(topCategoryRow.salesQtyTotal, 2);
    assert.equal(topCategoryRow.reportQty, 5);
    assert.equal(topCategoryRow.quantityWithSale, 7);
    assert.equal(topCategoryRow.detailedStatus, 'Sales period incomplete');
});

test('Detention clears uploaded data from memory when the session is closed', async () => {
    const detentionScript = readScript('js_module_detention.html');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null,
        localStorage: {},
        sessionStorage: {
            getItem: () => 'active',
            setItem: () => { },
            removeItem: () => { }
        }
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    detentionContext._detentionMemCache.store_onhand = [{ itemNo: 'F123456' }];
    detentionContext._detentionMemCache.store_sales = [{ itemNo: 'F123456', saleDate: '2026-11-02' }];
    detentionContext._detentionMemCache.store_customized = [{ itemNo: 'F123456' }];
    detentionContext._detentionSalesWindowStatus = { available: true };

    await detentionContext.window.clearDetentionSessionData(false);

    assert.equal(detentionContext._detentionMemCache.store_onhand.length, 0);
    assert.equal(detentionContext._detentionMemCache.store_sales.length, 0);
    assert.equal(detentionContext._detentionMemCache.store_customized.length, 0);
    assert.equal(detentionContext._detentionSalesWindowStatus, null);
});

test('Detention Clear Cache removes imported and derived persistence but preserves shared browser data', async () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__setDbBatch = setDbBatch; window.__setDbMeta = setDbMeta;\n    })();');
    const localStorage = {
        quickapp_detention_master_custom: 'detention master',
        detention_file_sale: 'sale file',
        localProductCache: 'shared product cache',
        quickapp_web_id: 'WEB-1122334455667788',
        quickapp_activation_cache: '{"webId":"WEB-1122334455667788"}',
        theme: 'dark'
    };
    localStorage.removeItem = key => { delete localStorage[key]; };
    const fakeIndexedDB = createFakeIndexedDB();
    const uiElements = new Map();
    ['mgrSohFileInput', 'mgrSaleFileInput', 'mgrMappingFileInput', 'mgrDetentionFileInput',
        'mgrMasterDataFileInput', 'sohFileInput', 'saleFileInput', 'detentionSnapshotDate']
        .forEach(id => uiElements.set(id, { value: 'uploaded' }));
    ['badgeFileSohStatus', 'badgeFileSaleStatus', 'badgeFileMappingStatus',
        'badgeFileDetentionStatus', 'badgeFileMasterStatus']
        .forEach(id => uiElements.set(id, { innerText: 'Uploaded', className: 'uploaded' }));
    uiElements.set('detentionSalesWindowStatus', { textContent: '', className: '' });
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: id => uiElements.get(id) || null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: fakeIndexedDB,
        localStorage,
        quickappDeviceWebId: 'WEB-1122334455667788',
        confirm: () => true
    };
    detentionContext.window = detentionContext;
    detentionContext.window.indexedDB = fakeIndexedDB;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);
    detentionContext.window.refreshDetentionDataView = () => { };

    await detentionContext.window.__setDbBatch('store_onhand', [{ id: 1, itemNo: 'F123456' }]);
    await detentionContext.window.__setDbBatch('store_sales', [{ id: 1, itemNo: 'F123456' }]);
    await detentionContext.window.__setDbBatch('store_customized', [{ id: 1, itemNo: 'F123456' }]);
    await detentionContext.window.__setDbMeta('custom_master_products', [{ itemNo: 'F123456' }]);
    await detentionContext.window.__setDbMeta('detention_snapshot_date', '2026-10-30');
    detentionContext._detentionSnapshotDate = '2026-10-30';

    await detentionContext.window.clearDetentionDatabase();

    for (const store of ['store_onhand', 'store_sales', 'store_mtc', 'store_customized', 'store_meta']) {
        assert.equal(fakeIndexedDB.stores.get(store).size, 0, `${store} should be empty`);
    }
    assert.equal(detentionContext._detentionSnapshotDate, '');
    assert.equal(uiElements.get('detentionSnapshotDate').value, '');
    assert.equal(uiElements.get('mgrSohFileInput').value, '');
    assert.equal(uiElements.get('mgrSaleFileInput').value, '');
    assert.equal(uiElements.get('badgeFileSohStatus').innerText, 'Chưa nạp');
    assert.equal(uiElements.get('badgeFileSaleStatus').innerText, 'Chưa nạp');
    assert.equal(uiElements.get('badgeFileMasterStatus').innerText, 'Chưa nạp');
    assert.equal(localStorage.quickapp_detention_master_custom, undefined);
    assert.equal(localStorage.detention_file_sale, undefined);
    assert.equal(localStorage.localProductCache, 'shared product cache');
    assert.equal(localStorage.theme, 'dark');
    assert.equal(localStorage.quickapp_web_id, 'WEB-1122334455667788');
    assert.equal(localStorage.quickapp_activation_cache, '{"webId":"WEB-1122334455667788"}');
    assert.equal(detentionContext.window.quickappDeviceWebId, 'WEB-1122334455667788');
    assert.equal(detentionContext._detentionMemCache.store_onhand.length, 0);
    assert.equal(detentionContext._detentionMemCache.store_sales.length, 0);
    assert.equal(detentionContext._detentionMemCache.store_customized.length, 0);
});

test('Detention discards legacy customized cache without the current calculation version', async () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__loadCurrentCustomizedDetentionSheet = loadCurrentCustomizedDetentionSheet;\n    })();');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    detentionContext._detentionMemCache.store_customized = [{
        store: 'RGSAP',
        isOpen: true,
        isMtc: true,
        statusCode: 'PASS',
        qty: 100,
        monthlyQty: 100,
        ruleType: 'current',
        dept: 'FRESH'
    }];

    const rebuilt = await detentionContext.__loadCurrentCustomizedDetentionSheet();
    assert.equal(rebuilt.length, 0);
    assert.equal(detentionContext._detentionMemCache.store_customized.length, 0);
    assert.equal(detentionContext.window.currentDynamicStoreProfiles.RGSAP.hasTotalProductsData, false);
});

test('MTC-only records remain available to MTC views but not overview Total Products metrics', () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__resolveOverviewMetric = resolveOverviewStoreMetricForCategory;\n    })();');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const profile = detentionContext.window.computeDynamicStoreProfiles([{
        store: 'RGSAP',
        isOpen: true,
        isMtc: true,
        statusCode: 'PASS',
        qty: 100,
        monthlyQty: 100,
        ruleType: 'current',
        dept: '10207'
    }]).profiles.RGSAP;

    const totalProductsMetric = detentionContext.__resolveOverviewMetric(profile, 'ALL');
    const mtcMetric = detentionContext.__resolveOverviewMetric(profile, 'MTC:10207');
    assert.equal(profile.hasMtcData, true);
    assert.equal(profile.hasTotalProductsData, false);
    assert.equal(totalProductsMetric.hasData, false);
    assert.equal(mtcMetric.hasData, true);
    assert.equal(mtcMetric.rate, 100);
});

test('Detention customized calculation sheet removes mock seed data and computes dynamic detention report from uploaded onhand and sale files', () => {
    const detentionScript = readScript('js_module_detention.html');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');

    // 1. Verify mock seed data removed (arrays are empty)
    assert.match(detentionScript, /const\s+SEED_SOH_ITEMS\s*=\s*\[\];/);
    assert.match(detentionScript, /const\s+SEED_SALE_ITEMS\s*=\s*\[\];/);
    assert.match(detentionScript, /const\s+SEED_MTC_ITEMS\s*=\s*\[\];/);
    assert.match(detentionScript, /const\s+SEED_TOP_CAT_ITEMS\s*=\s*\[\];/);

    // 2. Verify dedicated customized calculation sheet functions and IndexedDB store
    assert.match(detentionScript, /buildCustomizedDetentionSheet\(sohList,\s*saleList\)/);
    assert.match(detentionScript, /computeDynamicStoreProfiles\(/);
    assert.match(detentionScript, /rebuildCustomizedDetentionSheet/);
    assert.match(detentionScript, /store_customized/);

    // 3. Verify modal elements for Customized Sheet
    assert.match(modalHtml, /id="detentionTabBtnCustomized"/);
    assert.match(modalHtml, /id="detentionViewCustomized"/);
    assert.match(modalHtml, /id="customizedStoreFilter"/);
    assert.match(modalHtml, /id="customizedTableBody"/);
    assert.match(modalHtml, /id="customizedStatDetentionRate"/);
    assert.match(modalHtml, /exportCustomizedSheetToExcel/);

    // 4. Test VM execution: Verify dynamic calculation on user-provided uploaded SOH and Sale
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    assert.equal(typeof detentionContext.window.recalculateCustomizedSheet, 'function');
    assert.equal(typeof detentionContext.window.exportCustomizedSheetToExcel, 'function');
    assert.equal(typeof detentionContext.window.renderCustomizedDetentionSheetView, 'function');
    assert.equal(typeof detentionContext.window.applyCustomizedFilters, 'function');
    assert.equal(typeof detentionContext.window.resetCustomizedFilters, 'function');
});

test('Total Products report retrieves Master Data (Purchasing Status = None), excludes Montclair and Service, links to SOH and Sales, and prevents undefined% / NaN%', () => {
    const detentionScript = readScript('js_module_detention.html');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');

    // 1. Verify getMasterTotalProductsExcMtc and filter rules
    assert.match(detentionScript, /getMasterTotalProductsExcMtc/);
    assert.match(detentionScript, /if \(status && status !== ['"]none['"] && status !== ['"]active['"]\) return;/);
    assert.match(detentionScript, /vendor\.includes\(['"]montclair['"]\)/);
    assert.match(detentionScript, /prodType\.includes\(['"]service['"]\)/);
    assert.match(detentionScript, /const evalRows = totalProdRows;/);

    // 2. Verify modal elements for Total Products detailed SKU table
    assert.match(modalHtml, /id="totalProdSkuTableBody"/);
    assert.match(modalHtml, /id="totalProdSkuCountBadge"/);
    assert.match(modalHtml, /id="totalProdDetailDeptFilter"/);
    assert.match(modalHtml, /id="totalProdDetailStatusFilter"/);
    assert.match(modalHtml, /exportTotalProductsToExcel/);

    // 3. Test VM execution: Verify window functions and profile rates
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    assert.equal(typeof detentionContext.window.exportTotalProductsToExcel, 'function');
    assert.equal(typeof detentionContext.window.changeTotalProdPageSize, 'function');
    assert.equal(typeof detentionContext.window.goToTotalProdPage, 'function');
    assert.equal(typeof detentionContext.window.changeTotalProdDetailDept, 'function');
    assert.equal(typeof detentionContext.window.changeTotalProdDetailStatus, 'function');

    const profiles = detentionContext.window.computeDynamicStoreProfiles([
        {
            store: 'RGSAP',
            isOpen: true,
            isMtc: true,
            statusCode: 'PASS',
            qty: 100,
            monthlyQty: 100,
            ruleType: 'current',
            ratePercent: '100',
            dept: 'FRESH'
        }
    ]).profiles;
    assert.equal(profiles.RGSAP.mtcPassRate, 100);
    assert.equal(profiles.RGSAP.hasTotalProductsData, false);
    assert.equal(profiles.RGSAP.detentionRate, 0);
    assert.equal(profiles.RGSAP.totalProdRank, undefined);

    // 4. Verify initial store profiles have numeric rate, avoiding undefined% and NaN%
    const initialProfiles = detentionContext.window.STORE_DETENTION_PROFILES || {};
    const sample = Object.values(initialProfiles)[0];
    assert.ok(sample);
    assert.equal(typeof sample.rate, 'number');
    assert.equal(typeof sample.detentionRate, 'number');
    assert.equal(typeof sample.bevRate, 'number');
    assert.equal(typeof sample.freshRate, 'number');
    assert.equal(typeof sample.dryRate, 'number');
});

test('Overview includes 20 configured stores while mask data remains limited to its 17 defined stores', () => {
    const detentionScript = readScript('js_module_detention.html');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');

    // 1. Verify modal elements for overview
    assert.match(modalHtml, /id="overviewStoreCardsGrid"/);
    assert.match(modalHtml, /id="overviewChainAvgPercent"/);
    assert.match(modalHtml, /id="overviewTopStoreBadge"/);
    assert.match(modalHtml, /id="overviewTotalStoresCount"/);

    // 2. VM execution
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    // 3. Verify createSvgDonutSlice
    assert.equal(typeof detentionContext.window.createSvgDonutSlice, 'function');
    const fullSlice = detentionContext.window.createSvgDonutSlice(0, 360, 28, 46, '#10b981', 'Đạt chuẩn: 100%');
    assert.ok(fullSlice.length > 0, 'Full 360 slice should not be empty');
    assert.match(fullSlice, /fill="#10b981"/);
    assert.match(fullSlice, /<path d="M 50/);
    // Arc start and end must not be identical zero-distance singularity
    assert.doesNotMatch(fullSlice, /M 50\.00 4\.00 A 46 46 0 1 1 50\.00 4\.00/);

    const emptySlice = detentionContext.window.createSvgDonutSlice(0, 0, 28, 46, '#ef4444', '0%');
    assert.equal(emptySlice, '', '0-degree slice should return empty string');

    // 4. Store configuration and mask indices are intentionally separate.
    const profiles = detentionContext.window.STORE_DETENTION_PROFILES || {};
    const keys = Object.keys(profiles);
    assert.equal(keys.length, 20, `Should contain exactly 20 configured stores, got ${keys.length}`);
    assert.ok(profiles['SHANAMTP'], 'Should contain Store Metropolis SHANAMTP');
    assert.ok(profiles['SHANAROC'], 'Should contain Store RoyalCity SHANAROC');
    assert.ok(profiles['RGSTBP'], 'Should contain Store Hanoi Centre RGSTBP');
    assert.ok(profiles['SSGNASOS'], 'Should contain Store Socar Sala SSGNASOS');
    const maskStores = detentionScript.match(/const DETENTION_17_ACTIVE_STORES = \[([\s\S]*?)\];/);
    assert.ok(maskStores, 'The bitmask store mapping should be explicitly declared');
    assert.equal(Array.from(maskStores[1].matchAll(/'[^']+'/g)).length, 17);
    assert.equal(detentionContext.window.isStoreOpenByMask(131071, 'SHANAMTP'), false);
});

test('Stock On Hand retrieves selling prices according to store region (Hanoi -> Hanoi Sales Price, HCM -> Hcm Sales Price) and auto-calculates total amount', () => {
    const detentionScript = readScript('js_module_detention.html');
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');

    // 1. Verify modal elements for Master Data File 5 & DB status
    assert.match(modalHtml, /id="badgeFileMasterStatus"/);
    assert.match(modalHtml, /id="mgrMasterDataFileInput"/);
    assert.match(modalHtml, /id="dbCountMaster"/);

    // 2. VM execution
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => { },
            getElementById: () => null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null,
        localStorage: {
            getItem: () => null,
            setItem: () => { }
        }
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    // 3. Verify helper functions are exposed
    assert.equal(typeof detentionContext.window.isHanoiStore, 'function');
    assert.equal(typeof detentionContext.window.parseMasterPrice, 'function');
    assert.equal(typeof detentionContext.window.getItemPriceForStore, 'function');
    assert.equal(typeof detentionContext.window.registerMasterDataItem, 'function');
    assert.equal(typeof detentionContext.window.handleMasterDataFileUpload, 'function');
    assert.equal(typeof detentionContext.window.handleSohFileUpload, 'function');

    // 4. Verify region detection
    assert.equal(detentionContext.window.isHanoiStore('RGSTBP'), true, 'RGSTBP should be Hanoi');
    assert.equal(detentionContext.window.isHanoiStore('SHANAMTP'), true, 'SHANAMTP should be Hanoi');
    assert.equal(detentionContext.window.isHanoiStore('RGSAP'), false, 'RGSAP should be HCM');
    assert.equal(detentionContext.window.isHanoiStore('RGSPMH'), false, 'RGSPMH should be HCM');

    // 5. Verify price string parsing
    assert.equal(detentionContext.window.parseMasterPrice('150.000'), 150000);
    assert.equal(detentionContext.window.parseMasterPrice('1,500,000'), 1500000);
    assert.equal(detentionContext.window.parseMasterPrice('47.000 VND'), 47000);
    assert.equal(detentionContext.window.parseMasterPrice('INVALID'), 0);

    // 6. Register a test product with distinct Hanoi and HCM prices
    detentionContext.window.registerMasterDataItem(
        'B121884',
        'Nespresso Espresso Forte (x50)',
        '1 - FOOD',
        '101010401040101 - B2B',
        'box',
        0,
        185000, // Hanoi Sales Price
        165000  // Hcm Sales Price
    );

    // 7. Verify price lookup resolves Hanoi vs HCM correctly
    const priceHanoi = detentionContext.window.getItemPriceForStore('B121884', 'RGSTBP');
    assert.equal(priceHanoi, 185000, 'Hanoi store should retrieve Hanoi Sales Price (185,000)');

    const priceHcm = detentionContext.window.getItemPriceForStore('B121884', 'RGSAP');
    assert.equal(priceHcm, 165000, 'HCM store should retrieve Hcm Sales Price (165,000)');

    // 8. Verify auto-enrichment and amount calculation for SOH row
    const sohItemHanoi = {
        itemNo: 'B121884',
        store: 'RGSTBP',
        qty: 15,
        price: 0
    };
    detentionContext.window.enrichItemFromMasterData(sohItemHanoi);
    assert.equal(sohItemHanoi.price, 185000);
    assert.equal(sohItemHanoi.amount, 15 * 185000); // 2,775,000

    const sohItemHcm = {
        itemNo: 'B121884',
        store: 'RGSAP',
        qty: 25,
        price: 0
    };
    detentionContext.window.enrichItemFromMasterData(sohItemHcm);
    assert.equal(sohItemHcm.price, 165000);
    assert.equal(sohItemHcm.amount, 25 * 165000); // 4,125,000
});

test('StoreConfigs stays isolated from Config_System in backend resolvers and client print/POS helpers', () => {
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const makeSheet = (rows) => {
        const data = rows.map((r) => r.slice());
        return {
            getLastRow: () => data.length,
            getLastColumn: () => (data[0] ? data[0].length : 0),
            getDataRange: () => ({ getValues: () => data.map((r) => r.slice()) }),
            getRange: (r, c, nr, nc) => ({
                getValues: () => data.slice(r - 1, r - 1 + nr).map((row) => row.slice(c - 1, c - 1 + nc)),
                setValues: (vals) => {
                    for (let i = 0; i < vals.length; i++) {
                        while (data.length < r - 1 + i + 1) data.push([]);
                        for (let j = 0; j < vals[i].length; j++) {
                            data[r - 1 + i][c - 1 + j] = vals[i][j];
                        }
                    }
                }
            }),
            appendRow: (row) => data.push(row.slice()),
            insertSheet: () => null,
            deleteRow: (idx) => data.splice(idx - 1, 1)
        };
    };

    const sysSheet = makeSheet([
        ['Category', 'ConfigKey', 'ConfigValue', 'Description', 'UpdatedAt', 'UpdatedBy'],
        ['THONG_TIN_DOANH_NGHIEP', 'companyName', 'CÔNG TY SYSTEM VAT', '', '', ''],
        ['THONG_TIN_DOANH_NGHIEP', 'tradeName', 'ANNAM GOURMET HANOI CENTRE', '', '', ''],
        ['THONG_TIN_DOANH_NGHIEP', 'address', '175 Nguyễn Thái Học, Hà Nội', '', '', ''],
        ['THONG_TIN_DOANH_NGHIEP', 'taxCode', '0311187079', '', '', '']
    ]);
    const storeSheet = makeSheet([
        ['Username', 'CompanyName', 'Address', 'BranchName', 'MST', 'Hotline', 'FooterText', 'BankName', 'BankAccount', 'AccountHolder', 'BankBin'],
        ['admin', 'CTY HANOI', '175 Nguyễn Thái Học, Hà Nội', 'ANNAM GOURMET HANOI CENTRE', '0311187079', '0900111222', '', 'MBBank', '111', 'CTY HN', '970422'],
        ['RGSTBP', 'CTY THẢO ĐIỀN', '41 Thảo Điền, Phường An Khánh, Thành phố Hồ Chí Minh, Việt Nam', 'ANNAM GOURMET THẢO ĐIỀN', '0311187079-001', '02837442630', 'Thao Dien Footer', 'ACB', '999888', 'THAO DIEN', '970416']
    ]);
    const warehouseSheet = makeSheet([
        ['StoreName', 'StoreCode'],
        ['Annam Gourmet Hanoi Centre', 'RGSHN'],
        ['Annam Gourmet Thao Dien', 'RGSTBP']
    ]);
    const usersSheet = makeSheet([
        ['Username', 'PasswordHash', 'Role', 'FullName', 'Store', 'Status', 'Address'],
        ['admin', 'x', 'admin', 'Admin', 'RGSHN', 'ACTIVE', '175 Nguyễn Thái Học, Hà Nội'],
        ['tbp_staff', 'x', 'staff', 'Nhan vien TBP', 'RGSTBP', 'ACTIVE', '41 Thảo Điền, An Khánh, TP.HCM']
    ]);
    const sheets = {
        Config_System: sysSheet,
        StoreConfigs: storeSheet,
        Config_Warehouse: warehouseSheet,
        Users: usersSheet
    };
    const mockSS = {
        getSheetByName: (n) => sheets[n] || null,
        insertSheet: (n) => { sheets[n] = makeSheet([]); return sheets[n]; }
    };

    const sysStart = codeGs.indexOf('function ensureSystemConfigSheet_()');
    const sysEnd = codeGs.indexOf('function saveStoreConfig(', sysStart);
    const helperStart = codeGs.indexOf('function resolveStoreConfigForAccount_(');
    const helperEnd = codeGs.indexOf('const FOOD_SAFETY_CHEF_ROLES_', helperStart);
    const addrHelperStart = codeGs.indexOf('function userAccessAddressColumn_(');
    const addrHelperEnd = codeGs.indexOf('function getUsersListWithSync_', addrHelperStart);

    const ctx = {
        CONFIG_SHEET: 'StoreConfigs',
        SYSTEM_CONFIG_SHEET: 'Config_System',
        WAREHOUSE_CONFIG: 'Config_Warehouse',
        getPurchaseSpreadsheet_: () => mockSS,
        getPurchaseActor_: () => ({ actor: { username: 'admin', role: 'admin', store: 'ALL' } }),
        securityResolveActor_: () => ({ username: 'admin', role: 'admin', store: 'ALL' }),
        SpreadsheetApp: { getActiveSpreadsheet: () => mockSS },
        Logger: { log: () => { } },
        Date
    };
    vm.createContext(ctx);
    vm.runInContext(
        codeGs.slice(addrHelperStart, addrHelperEnd) + '\n' +
        codeGs.slice(sysStart, sysEnd) + '\n' +
        codeGs.slice(helperStart, helperEnd),
        ctx
    );

    // 1. saveSystemConfig must NOT overwrite StoreConfigs rows
    const saveRes = ctx.saveSystemConfig({
        companyName: 'CÔNG TY VAT MỚI',
        tradeName: 'SYSTEM VAT HUB',
        address: 'Số 1 Lê Duẩn, Quận 1'
    });
    assert.equal(saveRes.success, true);
    const tbpRowAfterSysSave = storeSheet.getDataRange().getValues()[2];
    assert.equal(tbpRowAfterSysSave[1], 'CTY THẢO ĐIỀN');
    assert.equal(tbpRowAfterSysSave[2], '41 Thảo Điền, Phường An Khánh, Thành phố Hồ Chí Minh, Việt Nam');
    assert.equal(tbpRowAfterSysSave[3], 'ANNAM GOURMET THẢO ĐIỀN');

    // 2. getStoreConfig for RGSTBP even when logged in as admin returns StoreConfigs RGSTBP row, NOT admin/Config_System
    const tbpCfg = ctx.getStoreConfig('admin', 'RGSTBP');
    assert.equal(tbpCfg.branchName, 'ANNAM GOURMET THẢO ĐIỀN');
    assert.equal(tbpCfg.address, '41 Thảo Điền, Phường An Khánh, Thành phố Hồ Chí Minh, Việt Nam');
    assert.equal(tbpCfg.mst, '0311187079-001');
    assert.equal(tbpCfg.bankAccount, '999888');

    // 3. Even when StoreConfigs lacks a requested branch row, resolver uses Config_Warehouse/Users and NEVER falls back to Config_System or row 1
    storeSheet.deleteRow(3);
    const fallbackTbp = ctx.getStoreConfig('admin', 'RGSTBP');
    assert.equal(fallbackTbp.branchName, 'Annam Gourmet Thao Dien');
    assert.equal(fallbackTbp.address, '41 Thảo Điền, An Khánh, TP.HCM');
    assert.notEqual(fallbackTbp.branchName, 'ANNAM GOURMET HANOI CENTRE');
    assert.notEqual(fallbackTbp.address, 'Số 1 Lê Duẩn, Quận 1');

    // 4. Client applySystemConfigToClient leaves window.storeConfig & currentUserStoreName untouched
    const coreScript = readScript('js_core.html');
    const applyStart = coreScript.indexOf('function applySystemConfigToClient(cfg)');
    const applyEnd = coreScript.indexOf('function renderTabs()', applyStart);
    const lsMap = new Map();
    const clientCtx = {
        storeConfig: { storeCode: 'RGSTBP', branchName: 'ANNAM GOURMET THẢO ĐIỀN', address: '41 Thảo Điền' },
        systemConfig: null,
        window: {
            storeConfig: { storeCode: 'RGSTBP', branchName: 'ANNAM GOURMET THẢO ĐIỀN', address: '41 Thảo Điền' },
            currentUserStoreName: 'ANNAM GOURMET THẢO ĐIỀN'
        },
        localStorage: {
            getItem: (k) => lsMap.get(k) || null,
            setItem: (k, v) => lsMap.set(k, String(v))
        },
        document: { getElementById: () => null },
        updateHubUserStoreUI: () => { throw new Error('Should not overwrite Hub store UI from Config_System'); },
        currentUser: 'tbp_staff',
        sessionStorage: { getItem: () => 'tok' }
    };
    vm.createContext(clientCtx);
    vm.runInContext(coreScript.slice(applyStart, applyEnd), clientCtx);
    clientCtx.applySystemConfigToClient({
        companyName: 'CÔNG TY VAT MỚI',
        tradeName: 'SYSTEM VAT HUB',
        address: 'Số 1 Lê Duẩn, Quận 1',
        bankAccount: '777666'
    });
    assert.equal(clientCtx.window.systemConfig.tradeName, 'SYSTEM VAT HUB');
    assert.equal(clientCtx.window.storeConfig.branchName, 'ANNAM GOURMET THẢO ĐIỀN');
    assert.equal(clientCtx.window.storeConfig.address, '41 Thảo Điền');
    assert.equal(clientCtx.window.currentUserStoreName, 'ANNAM GOURMET THẢO ĐIỀN');
    assert.equal(lsMap.get('rpos_bank_config'), undefined);
});

test('Unified Detention engine supports Pcs&SSL, FV custom %, Cat 5%, NON-FOOD, TOP-4CATs Foreign exceptions, Mapping Group Fresh+BOM, and 254 MTC items', async () => {
    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__buildCustomizedDetentionSheet = buildCustomizedDetentionSheet; window.__renderTopCategoryReportView = renderTopCategoryReportView; window.__getCurrentTopCategoryRows = function () { return currentFilteredTopCat; }; window.__MTC_RAW_254 = MTC_RAW_254;\n    })();');
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: () => null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: null,
        XLSX: {
            utils: {
                sheet_to_json: () => [
                    ['MAPPING FRESH'],
                    ['Product code', 'Detailed Item Group', 'Mapping name', 'Product name', 'Product name Vietnamese', 'Unit mapping', 'Status', 'Vendor', 'Region', 'Region2', 'YES'],
                    ['F131154', 'Apple Tessa', 'Apple Tessa', 'Apple Tessa Netherlands (g)', 'Táo Tessa (g)', 'G', 'None', 'Local', '0', 'HCM', 'YES'],
                    ['MAPPING BOM'],
                    ['Code', 'Mapping', 'Mapping name', 'Product name VietNamese', 'Type', 'Unit', 'Status', 'Vendor type', 'Dept2', 'Dept3', 'Dept4', 'Dept5', 'Dept6', 'Group', 'Sale Ratio', 'Inv Unit', 'Sale Unit', 'Onhand Ratio', 'Price Excl VAT'],
                    ['F130536', 'B102726', 'Perrier Sparkling Glass 330ml', 'Nước khoáng Perrier', 'BOM', 'PCS', 'None', 'Local in CL', '202 - NON ALCOHOL', '20205 - WATER', '2020502 - SPARKLING WATER', '', '', 'BEVERAGE', 1, 'PCS', 'PCS', 0.5, 46296]
                ]
            }
        }
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    // 1. 254 MTC items catalog + 10% Current rule
    assert.equal(detentionContext.window.__MTC_RAW_254.length, 254);

    // 2. Retail group classification: 10101 is DRY (not BEVERAGE), NON-FOOD is included
    assert.equal(detentionContext.window.resolveRetailGroup('101 - DRY FOOD', '10101 - SWEET GROCERY', '', ''), 'DRY');
    assert.equal(detentionContext.window.resolveRetailGroup('NON-FOOD', '401 - NON FOOD', '', ''), 'NON-FOOD');
    assert.equal(detentionContext.window.resolveRetailGroup('STORES CONSUMPTION', '', '', ''), 'NON_GOOD');

    // 3. Standard Detention 4-tier minimum stock priority
    const evalStd = detentionContext.window.evaluateStandardDetentionItem;
    // Tier 1: Pcs & SSL => minStock = 2
    const pcsSslFail = evalStd({ isOpen: true, unit: 'pcs', pcsSsl: true, shelfLife: 3, qty: 1, monthlyQty: 100, totalRetailSoh: 5, vendorType: 'Local' }, 'total_products');
    assert.equal(pcsSslFail.minStock, 2);
    assert.equal(pcsSslFail.statusCode, 'WARN');
    const pcsSslPass = evalStd({ isOpen: true, unit: 'pcs', pcsSsl: true, shelfLife: 3, qty: 2, monthlyQty: 100, totalRetailSoh: 5, vendorType: 'Local' }, 'total_products');
    assert.equal(pcsSslPass.statusCode, 'PASS');

    // Tier 2: FV custom %detention (7% / 10% / 15%)
    const fv15Fail = evalStd({ isOpen: true, unit: 'g', fvPct: 0.15, qty: 149, monthlyQty: 1000, totalRetailSoh: 500, vendorType: 'Local' }, 'total_products');
    assert.equal(fv15Fail.minStock, 150);
    assert.equal(fv15Fail.statusCode, 'WARN');
    const fv7Pass = evalStd({ isOpen: true, unit: 'g', fvPct: 0.07, qty: 70, monthlyQty: 1000, totalRetailSoh: 500, vendorType: 'Local' }, 'total_products');
    assert.equal(fv7Pass.statusCode, 'PASS');

    // Tier 3: Cat 5% (10205 BAKERY, 10207 BUTCHERY, 10208 SEAFOOD)
    const cat5Pass = evalStd({ isOpen: true, unit: 'pcs', cat2: '10205 - BAKERY', qty: 5, monthlyQty: 100, totalRetailSoh: 50, vendorType: 'Local' }, 'total_products');
    assert.equal(cat5Pass.minStock, 5);
    assert.equal(cat5Pass.statusCode, 'PASS');

    // Tier 4: Standard 10%
    const stdFail = evalStd({ isOpen: true, unit: 'pcs', cat2: '10101 - SWEET GROCERY', qty: 9, monthlyQty: 100, totalRetailSoh: 50, vendorType: 'Local' }, 'total_products');
    assert.equal(stdFail.minStock, 10);
    assert.equal(stdFail.statusCode, 'WARN');

    // 4. TOP-4CATs Store KPI Foreign exceptions vs Total Products HO KPI
    const foreignOosAllHo = evalStd({
        isOpen: true, store: 'RGSAP', region: 'SGN', unit: 'pcs', qty: 0, monthlyQty: 10,
        clQty: 0, nbQty: 0, totalRetailSoh: 0, regionalRetailSoh: 0, vendorType: 'Foreign'
    }, 'total_products');
    assert.equal(foreignOosAllHo.detailedStatus, 'OOS import all stores');

    const foreignOosAllStore = evalStd({
        isOpen: true, store: 'RGSAP', region: 'SGN', unit: 'pcs', qty: 0, monthlyQty: 10,
        clQty: 0, nbQty: 0, totalRetailSoh: 0, regionalRetailSoh: 0, vendorType: 'Foreign'
    }, 'top_4cats');
    assert.equal(foreignOosAllStore.detailedStatus, 'With stock');

    const foreignLowHcmStore = evalStd({
        isOpen: true, store: 'RGSAP', region: 'SGN', unit: 'pcs', qty: 0, monthlyQty: 10,
        clQty: 0, nbQty: 0, totalRetailSoh: 15, regionalRetailSoh: 15, vendorType: 'Foreign'
    }, 'top_4cats');
    assert.equal(foreignLowHcmStore.detailedStatus, 'With stock');

    // 5. Mapping Group Fresh + BOM parser
    const parsedMap = detentionContext.window.parseMappingGroupWorkbook({
        SheetNames: ['Mapping 03.Nov.26'],
        Sheets: { 'Mapping 03.Nov.26': {} },
        Workbook: { Sheets: [{ Hidden: 0 }] }
    });
    assert.equal(parsedMap.freshCount, 1);
    assert.equal(parsedMap.bomCount, 1);
    assert.equal(parsedMap.fresh['F131154'].isCombined, true);
    assert.equal(parsedMap.bom['F130536'].mappingNo, 'B102726');
    assert.equal(parsedMap.bom['F130536'].onhandRatio, 0.5);

    // 6. Cross-tab consistency: WCLCK excluded from retail stores, NON-FOOD included, Overview & TOP-4CATs aligned
    const soh = [
        { store: 'RGSAP', itemNo: 'N401001', mappingNo: 'N401001', name: 'Kitchen Towel', dept: 'NON-FOOD', onhandQuyDoi: 10, purchStatus: 'None' },
        { store: 'WCLCK', itemNo: 'N401001', mappingNo: 'N401001', name: 'Kitchen Towel', dept: 'NON-FOOD', onhandQuyDoi: 50, purchStatus: 'None' },
        { store: 'RGSAP', itemNo: 'C102010', mappingNo: 'C102010', name: 'Comte Cheese', dept: 'FRESH', cat4: '1020102 - CHEESE_TRADITIONAL', onhandQuyDoi: 0, purchStatus: 'None' },
        { store: 'RGSEST', itemNo: 'C102010', mappingNo: 'C102010', name: 'Comte Cheese', dept: 'FRESH', cat4: '1020102 - CHEESE_TRADITIONAL', onhandQuyDoi: 100, purchStatus: 'None' }
    ];
    const sheet = detentionContext.window.__buildCustomizedDetentionSheet(soh, []);
    const profiles = detentionContext.window.computeDynamicStoreProfiles(sheet).profiles;
    assert.equal(profiles.RGSAP.hasNonFoodData, true);
    assert.equal(profiles.RGSAP.nonFoodRate, 100);
    // C102010 is Foreign (cheese), SOH=0 at RGSAP, SOH=100g <= 1000g HCM threshold, CL=0 => TOP-4CATs Store KPI = With stock (PASS), HO KPI = CHAIN_HAS
    const c102010Row = sheet.find(r => r.store === 'RGSAP' && r.itemNo === 'C102010');
    assert.equal(c102010Row.statusCode, 'CHAIN_HAS');
    assert.equal(c102010Row.topCatStatusCode, 'PASS');
    assert.equal(c102010Row.topCatDetailedStatus, 'With stock');
});

test('Detention batch uploader classifies 4-file folder, persists slots across sessions, reuses missing files on partial updates, and removes slots cleanly', async () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');
    [
        'id="mgrBatchDetentionFilesInput"',
        'id="detentionBatchDropZone"',
        'id="detentionBatchRunSummary"',
        'id="mgrMtcDetentionFileInput"',
        'id="badgeFileMtcDetentionStatus"',
        'id="mgrSohFileInput"',
        'id="mgrSaleFileInput"',
        'id="mgrMappingFileInput"',
        'id="mgrDetentionFileInput"',
        'id="mgrMasterDataFileInput"'
    ].forEach(attr => {
        assert.ok(modalHtml.includes(attr), `Expected ${attr} in modal_detention.html`);
    });

    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__getDbMeta = getDbMeta; window.__getDbAll = getDbAll; window.__buildCustomizedDetentionSheet = buildCustomizedDetentionSheet; window.__ensureDetentionSessionData = ensureDetentionSessionData;\n    })();');

    const fakeIndexedDB = createFakeIndexedDB();
    const uiElements = new Map();
    ['detentionBatchRunSummary', 'detentionSnapshotDate', 'detentionLastUpdatedLabel',
        'badgeFileSohStatus', 'badgeFileMappingStatus', 'badgeFileDetentionStatus', 'badgeFileMtcDetentionStatus',
        'badgeFileSaleStatus', 'badgeFileMasterStatus',
        'slotMetaSoh', 'slotMetaMapping', 'slotMetaDetentionMain', 'slotMetaDetentionMtc', 'slotMetaSale', 'slotMetaMaster',
        'dbCountMaster', 'detentionWorkspaceLayer', 'dashboardHubLayer',
        'overviewStoreCardsGrid', 'overviewSummaryMatrixContainer', 'overviewChainAvgPercent',
        'overviewTopStoreBadge', 'detentionOverviewBadge', 'overviewReportSource',
        'overviewTotalStoresCount', 'overviewVisibleCountBadge']
        .forEach(id => uiElements.set(id, { innerText: '', textContent: '', innerHTML: '', className: '', value: '', style: {} }));

    const sessionStore = new Map();
    const detentionContext = {
        window: {},
        document: { addEventListener: () => { }, getElementById: id => uiElements.get(id) || null },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: fakeIndexedDB,
        sessionStorage: {
            getItem: k => sessionStore.get(k) || null,
            setItem: (k, v) => sessionStore.set(k, String(v)),
            removeItem: k => sessionStore.delete(k)
        },
        XLSX: {
            utils: {
                sheet_to_json: ws => (ws && ws._rows) || []
            }
        }
    };
    detentionContext.window = detentionContext;
    detentionContext.window.indexedDB = fakeIndexedDB;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    const makeSohWb = (qtyAp) => ({
        SheetNames: ['Sheet1'],
        Sheets: {
            Sheet1: {
                _rows: [
                    ['Item number', 'Product name', 'Department', 'Purchasing status', 'Category name level 2', 'Warehouse', 'Available physical', 'Onhand quy đổi'],
                    ['F900001', 'Fresh Tomato Component', 'FRESH', 'None', '10206 - VEGETABLES', 'RGSAP', qtyAp, qtyAp],
                    ['D900002', 'Dry Pasta Penne', 'DRY FOOD', 'None', '10101 - SWEET GROCERY', 'RGSAP', 12, 12]
                ]
            }
        }
    });

    const makeMappingWb = (targetMapCode) => ({
        SheetNames: ['Mapping 03.Nov.26'],
        Workbook: { Sheets: [{ Hidden: 0 }] },
        Sheets: {
            'Mapping 03.Nov.26': {
                _rows: [
                    ['MAPPING FRESH'],
                    ['Product code', 'Product mapping', 'Mapping name', 'Product name Vietnamese', 'Type', 'Unit', 'Status', 'Vendor', 'Region', 'Region2', 'Is combined code'],
                    ['F900001', targetMapCode, targetMapCode, 'Cà chua chuẩn', 'Fresh', 'g', 'None', 'Local', '0', 'HCM', 'NO'],
                    ['MAPPING BOM'],
                    ['Code', 'Mapping', 'Mapping name', 'Product name Vietnamese', 'Type', 'Unit', 'Status', 'Vendor type', 'Dept2', 'Dept3', 'Dept4', 'Dept5', 'Dept6', 'Group', 'Sale Ratio', 'Inv Unit', 'Sale Unit', 'Onhand Ratio', 'Price Excl VAT'],
                    ['B900010', 'B109999', 'Gift Hamper BOM', 'Giỏ quà', 'BOM', 'pcs', 'None', 'Local', '101', '', '', '', '', 'DRY', 1, 'pcs', 'pcs', 1, 50000]
                ]
            }
        }
    });

    const makeMainDetentionWb = () => {
        const hdr4 = new Array(110).fill('');
        const hdr5 = new Array(110).fill('');
        hdr5[0] = 'Product ID';
        hdr5[1] = 'Product Name';
        hdr5[2] = 'Group';
        hdr5[4] = 'Sub-dept';
        hdr5[5] = 'Category Name Level 4';
        hdr5[8] = 'Is combined code';
        hdr5[26] = 'Vendor type';
        hdr5[29] = 'Unit';
        hdr5[30] = 'Pcs & SSL';
        hdr5[105] = 'Shelf life';
        hdr5[107] = '%detention';
        hdr4[32] = 'RGSAP';
        hdr5[32] = 'Average sale';
        hdr4[51] = 'RGSAP';
        hdr5[51] = 'SOH';

        const row1 = new Array(110).fill('');
        row1[0] = 'D900002';
        row1[1] = 'Dry Pasta Penne';
        row1[2] = 'DRY';
        row1[4] = '10101 - SWEET GROCERY';
        row1[8] = 'NO';
        row1[9] = 'YES'; // RGSAP open
        row1[26] = 'Local';
        row1[29] = 'pcs';
        row1[32] = 100; // monthly sale 100 -> minStock 10
        row1[51] = 12;

        return {
            SheetNames: ['Total Products', 'TOP-4CATs'],
            Sheets: {
                'Total Products': { _rows: [[], [], [], hdr4, hdr5, row1] },
                'TOP-4CATs': { _rows: [[], [], [], hdr4, hdr5, row1] }
            }
        };
    };

    const makeMtcWb = (mvQty) => {
        const hdr4 = new Array(90).fill('');
        const hdr5 = new Array(90).fill('');
        hdr5[0] = 'Product ID';
        hdr5[1] = 'Product Name';
        hdr5[2] = 'Group';
        hdr5[4] = 'Sub-dept';
        hdr5[8] = 'Is combined code';
        hdr5[29] = 'Unit';
        hdr4[32] = 'RGSAP';
        hdr5[32] = 'Sales Qty';
        hdr4[52] = 'RGSAP';
        hdr5[52] = 'Damaged/Expred/Lounge';

        const row3d = new Array(90).fill('');
        row3d[0] = 'F000180';
        row3d[1] = 'Banh mi nuong MTC';
        row3d[2] = 'FRESH';
        row3d[4] = '10205 - BAKERY';
        row3d[8] = 'NO';
        row3d[9] = 'YES'; // RGSAP open
        row3d[29] = 'pcs';
        row3d[32] = 0; // Sales Qty = 0
        row3d[52] = mvQty; // Movement Journal >= 1 => PASS

        return {
            SheetNames: ['Total Products (Current rule)', 'Total Products (3 days rule)', 'Total Products (7 days rule)'],
            Sheets: {
                'Total Products (Current rule)': { _rows: [[], [], [], hdr4, hdr5] },
                'Total Products (3 days rule)': { _rows: [[], [], [], hdr4, hdr5, row3d] },
                'Total Products (7 days rule)': { _rows: [[], [], [], hdr4, hdr5] }
            }
        };
    };

    const saleWb = {
        SheetNames: ['Sales'],
        Sheets: {
            Sales: {
                _rows: [
                    ['Transaction Date', 'Retail Store ID', 'Product ID', 'Quantity', 'Posting Status'],
                    ['2026-11-25', 'RGSAP', 'D900002', 5, 'Posted']
                ]
            }
        }
    };
    const masterWb = {
        SheetNames: ['Master'],
        Sheets: {
            Master: {
                _rows: [
                    ['Product ID', 'Product Name', 'Hcm Sales Price', 'Hanoi Sales Price'],
                    ['D900002', 'Dry Pasta Penne', 55000, 58000]
                ]
            }
        }
    };

    // 1. Auto-classifier detects all 6 file types accurately
    const classify = detentionContext.window.classifyDetentionWorkbook;
    assert.deepEqual(Array.from(classify(makeSohWb(20), 'OH 26 Nov 2026 (ALL) 1.xlsx')), ['soh']);
    assert.deepEqual(Array.from(classify(makeMappingWb('TOMATO_M1'), 'Mapping Group - update 2026.03.11 2.xlsx')), ['mapping']);
    assert.deepEqual(Array.from(classify(makeMainDetentionWb(), 'AGM_Stock_detention_2026.11.26.xlsx')), ['detention_main']);
    assert.deepEqual(Array.from(classify(makeMtcWb(1), 'AGM MTC_Stock_detention_2026.11.26 (1).xlsx')), ['detention_mtc']);
    assert.deepEqual(Array.from(classify(saleWb, 'Retail_Sales_26Nov.xlsx')), ['sale']);
    assert.deepEqual(Array.from(classify(masterWb, 'Master_Price.xlsx')), ['master']);

    // 2. Full 4-file batch run
    const fullRun = await detentionContext.window.processDetentionFileBatch([
        { name: 'OH 26 Nov 2026 (ALL) 1.xlsx', workbook: makeSohWb(250) },
        { name: 'Mapping Group - update 2026.03.11 2.xlsx', workbook: makeMappingWb('TOMATO_V1') },
        { name: 'AGM_Stock_detention_2026.11.26.xlsx', workbook: makeMainDetentionWb() },
        { name: 'AGM MTC_Stock_detention_2026.11.26 (1).xlsx', workbook: makeMtcWb(2) }
    ]);
    assert.deepEqual(Array.from(fullRun.updatedSlots).sort(), ['detention_main', 'detention_mtc', 'mapping', 'soh']);
    assert.equal(fullRun.errors.length, 0);
    assert.equal(fullRun.reusedSlots.length, 0);
    assert.equal(detentionContext._detentionSlotRegistry.detention_mtc.importedPartial, false);
    assert.equal(detentionContext._detentionSnapshotDate, '2026-11-26');
    assert.equal(detentionContext._detentionMtcMovements['RGSAP__F000180'].movement3DayQty, 2);
    assert.equal(detentionContext._detentionMappingRules.fresh['F900001'].mappingNo, 'TOMATO_V1');
    const custom1 = await detentionContext.__getDbAll('store_customized');
    assert.ok(custom1.some(r => r.itemNo === 'TOMATO_V1' && r.qty === 250));
    assert.ok(custom1.some(r => r.itemNo === 'D900002' && r.minStock === 10 && r.statusCode === 'PASS'));
    assert.ok(custom1.some(r => r.itemNo === 'F000180' && r.isMtc && r.statusCode === 'PASS'));

    // 3. Persistence across workspace close and reload
    detentionContext.window.closeDetentionReportWorkspace();
    await detentionContext.__ensureDetentionSessionData();
    assert.equal(detentionContext._detentionSlotRegistry.soh.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.mapping.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.detention_main.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.detention_mtc.status, 'loaded');

    // 4. Partial 1-file update: ONLY new SOH file -> updates soh, auto-reuses mapping, detention_main, detention_mtc
    const sohOnlyRun = await detentionContext.window.processDetentionFileBatch([
        { name: 'OH 03 Dec 2026 (ALL).xlsx', workbook: makeSohWb(999) }
    ]);
    assert.deepEqual(Array.from(sohOnlyRun.updatedSlots), ['soh']);
    assert.deepEqual(Array.from(sohOnlyRun.reusedSlots).sort(), ['detention_main', 'detention_mtc', 'mapping']);
    assert.equal(detentionContext._detentionSnapshotDate, '2026-12-03');
    const custom2 = await detentionContext.__getDbAll('store_customized');
    assert.ok(custom2.some(r => r.itemNo === 'TOMATO_V1' && r.qty === 999), 'Reused mapping applied to updated SOH');
    assert.ok(custom2.some(r => r.itemNo === 'D900002' && r.minStock === 10), 'Reused detention_main rules preserved');
    assert.ok(custom2.some(r => r.itemNo === 'F000180' && r.statusCode === 'PASS'), 'Reused detention_mtc movement preserved');

    // 5. Late Mapping update without re-uploading SOH immediately re-maps SOH rows
    const mapOnlyRun = await detentionContext.window.processDetentionFileBatch([
        { name: 'Mapping Group - update 2026.12.03.xlsx', workbook: makeMappingWb('TOMATO_V2') }
    ]);
    assert.deepEqual(Array.from(mapOnlyRun.updatedSlots), ['mapping']);
    assert.deepEqual(Array.from(mapOnlyRun.reusedSlots).sort(), ['detention_main', 'detention_mtc', 'soh']);
    const custom3 = await detentionContext.__getDbAll('store_customized');
    assert.ok(custom3.some(r => r.itemNo === 'TOMATO_V2' && r.qty === 999));

    // 6. Partial MTC update resets stale MTC movements cleanly
    const mtcOnlyRun = await detentionContext.window.processDetentionFileBatch([
        { name: 'AGM MTC_Stock_detention_2026.12.03.xlsx', workbook: makeMtcWb(0) }
    ]);
    assert.deepEqual(Array.from(mtcOnlyRun.updatedSlots), ['detention_mtc']);
    assert.equal(detentionContext._detentionMtcMovements['RGSAP__F000180'].movement3DayQty, 0);
    const custom4 = await detentionContext.__getDbAll('store_customized');
    const f180Row = custom4.find(r => r.itemNo === 'F000180' && r.store === 'RGSAP');
    assert.equal(f180Row.statusCode, 'NO_TRANSACTION');

    // 7. Removing MTC slot clears only MTC slot while keeping SOH, Mapping & Detention Main intact
    await detentionContext.window.removeDetentionSlot('detention_mtc');
    assert.equal(detentionContext._detentionSlotRegistry.detention_mtc, undefined);
    assert.equal(detentionContext._detentionSlotRegistry.soh.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.mapping.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.detention_main.status, 'loaded');
    assert.deepEqual(Object.keys(detentionContext._detentionMtcMovements), []);

    // 8. Browser close / new browser session wipes all Detention cache automatically while preserving WebID
    detentionContext.window.localStorage = { quickapp_web_id: 'WEB-9988776655443322', removeItem: k => { delete detentionContext.window.localStorage[k]; } };
    sessionStore.clear(); // Simulates closing and reopening the browser (new sessionStorage)
    await detentionContext.__ensureDetentionSessionData();
    assert.equal(Object.keys(detentionContext._detentionSlotRegistry).length, 0);
    assert.equal((await detentionContext.__getDbAll('store_onhand')).length, 0);
    assert.equal((await detentionContext.__getDbAll('store_customized')).length, 0);
    assert.equal(detentionContext.window.localStorage.quickapp_web_id, 'WEB-9988776655443322');

    // 9. Zero fake seeds: modal_detention has no hardcoded RGSTBP 88.5% or fake achieved %, and DETENTION_MASTER_CATALOG starts empty
    assert.doesNotMatch(modalHtml, /88\.5%|RGSTBP\s*\(88\.5%|muc_tieu_95_dat_/);
    const cleanSheet = detentionContext.window.__buildCustomizedDetentionSheet(
        [{ store: 'RGSAP', itemNo: 'D900002', mappingNo: 'D900002', name: 'Dry Item', dept: 'DRY', onhandQuyDoi: 5, purchStatus: 'None' }],
        []
    );
    assert.equal(cleanSheet.some(r => r.itemNo === 'C102010' || r.itemNo === 'M102040'), false);

    // 10. UI: global top Xóa Cache button is removed, all 6 slots have per-slot Xóa buttons, and Stock Detention inputs allow multiple files
    assert.doesNotMatch(modalHtml, /onclick="clearDetentionDatabase\(\)"/);
    assert.match(modalHtml, /id="mgrDetentionFileInput"[^>]*\bmultiple\b/);
    assert.match(modalHtml, /id="mgrMtcDetentionFileInput"[^>]*\bmultiple\b/);
    ['soh', 'mapping', 'detention_main', 'detention_mtc', 'sale', 'master'].forEach(slotKey => {
        assert.match(modalHtml, new RegExp(`onclick="removeDetentionSlot\\('${slotKey}'\\)"`));
    });

    // 11. Multi-file upload inside Stock Detention input routes both AGM_Stock_detention and AGM MTC_Stock_detention
    const dualDetentionRes = await detentionContext.window.handleDetentionFileUpload({
        files: [
            { name: 'AGM_Stock_detention_2026.11.26.xlsx', workbook: makeMainDetentionWb() },
            { name: 'AGM MTC_Stock_detention_2026.11.26 (1).xlsx', workbook: makeMtcWb(3) }
        ],
        value: 'selected'
    });
    assert.deepEqual(Array.from(dualDetentionRes.updatedSlots).sort(), ['detention_main', 'detention_mtc']);
    assert.equal(detentionContext._detentionSlotRegistry.detention_main.status, 'loaded');
    assert.equal(detentionContext._detentionSlotRegistry.detention_mtc.status, 'loaded');

    // 12. Master Data alias deduplication (no 2x count inflation) + automatic replacement when uploading new Master Data
    detentionContext.window.registerMasterDataItem('ITEM001', 'Cheese', 'FRESH', 'CHEESE', 'pcs', 0, 120000, 115000, 0, 0, '8930000000001');
    detentionContext.window.registerMasterDataItem('ITEM002', 'Wine', 'BEVERAGE', 'WINE', 'pcs', 0, 350000, 340000, 0, 0, '8930000000002');
    assert.equal(detentionContext.window.__getDetentionMasterCatalogCount(), 2);
    assert.equal(detentionContext.window.getItemPriceForStore('ITEM001', 'RGSTBP'), 120000);
    assert.equal(detentionContext.window.getItemPriceForStore('8930000000001', 'RGSTBP'), 120000);
    assert.equal(detentionContext.window.getItemPriceForStore('8930000000001', 'RGSAP'), 115000);

    const masterDupRes = await detentionContext.window.processMasterDataRows([
        ['Product ID', 'Product Name', 'Hanoi Sales Price', 'Hcm Sales Price'],
        ['ITEM003', 'Olive Oil 500ml', 210000, 200000],
        ['ITEM003', 'Olive Oil 500ml', 215000, 205000]
    ], 0, { itemNo: 0, name: 1, pHN: 2, pHCM: 3 }, 'Master_V2.xlsx', { skipRebuild: true });
    assert.equal(masterDupRes.registeredCount, 1);
    assert.equal(detentionContext.window.__getDetentionMasterCatalogCount(), 1);
    assert.equal(detentionContext.window.getItemPriceForStore('ITEM001', 'RGSTBP'), 0);
    assert.equal(detentionContext.window.getItemPriceForStore('ITEM003', 'RGSTBP'), 215000);

    await detentionContext.window.removeDetentionSlot('master');
    assert.equal(detentionContext.window.__getDetentionMasterCatalogCount(), 0);
    assert.equal(detentionContext.document.getElementById('dbCountMaster').innerText, '0 products');

    // 13. AGM Summary sheets populate Overview via reported store map, and missing MTC rule sheets mark importedPartial
    const makeMainWithSummary = () => {
        const base = makeMainDetentionWb();
        base.SheetNames = ['Summary', 'Chart-all', 'Total Products', 'TOP-4CATs'];
        base.Sheets.Summary = {
            _rows: [
                ['', 'Average per store', 'RGSAP'],
                ['', 'Dry', 0.96],
                ['', 'Fresh', 0.94],
                ['', 'Beverage', 0.98],
                ['', 'Total (excl. MTC)', 0.962]
            ]
        };
        base.Sheets['Chart-all'] = {
            _rows: [
                ['', 'RGSAP'],
                ['Stock detention', 0.962],
                ['Not enough minimum stock', 0.025]
            ]
        };
        return base;
    };
    const makePartialMtcWithSummary = () => {
        const base = makeMtcWb(2);
        base.SheetNames = ['Summary', 'Total Products (Current rule)', 'Total Products (3 days rule)'];
        delete base.Sheets['Total Products (7 days rule)'];
        base.Sheets.Summary = {
            _rows: [
                ['', 'Average per store', 'RGSAP'],
                ['', 'Current rule', 0.91],
                ['', '3 days', 0.89],
                ['', 'Total (excl. ...)', 0.90]
            ]
        };
        return base;
    };
    const mainSummaryRun = await detentionContext.window.processDetentionFileBatch([
        { name: 'AGM_Stock_detention_2026.11.26.xlsx', workbook: makeMainWithSummary() },
        { name: 'AGM MTC_Stock_detention_2026.11.26 (1).xlsx', workbook: makePartialMtcWithSummary() }
    ]);
    assert.deepEqual(Array.from(mainSummaryRun.updatedSlots).sort(), ['detention_main', 'detention_mtc']);
    assert.equal(mainSummaryRun.errors.length, 0);
    assert.equal(detentionContext._detentionSlotRegistry.detention_main.importedPartial, false);
    assert.equal(detentionContext._detentionSlotRegistry.detention_mtc.importedPartial, true);
    await detentionContext.window.renderDetentionOverview();
    assert.equal(uiElements.get('overviewChainAvgPercent').innerText, '96.2%');
    assert.equal(uiElements.get('overviewTotalStoresCount').innerText, '1 Chi Nhánh');
    assert.equal(uiElements.get('overviewReportSource').textContent, 'AGM_Stock_detention_2026.11.26.xlsx');
    assert.match(uiElements.get('overviewStoreCardsGrid').innerHTML, /RGSAP/);
});

test('Detention upload and recalculate buttons expose loading progress %, lock inputs, restore cleanly, and readDetentionFile falls back when Worker fails', async () => {
    const modalHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_detention.html'), 'utf8');
    [
        'id="btnDetentionHeaderUpload"',
        'id="btnOverviewBatchUpload"',
        'id="btnOverviewSohUpload"',
        'id="btnOverviewSaleUpload"',
        'id="btnTabSohUpload"',
        'id="btnTabSaleUpload"',
        'id="btnTabRecalculateDetention"',
        'id="btnMgrRecalculateDetention"',
        'id="btnMgrBatchUpload"',
        'id="btnMgrSohUpload"',
        'id="btnMgrMappingUpload"',
        'id="btnMgrDetentionMainUpload"',
        'id="btnMgrDetentionMtcUpload"',
        'id="btnMgrSaleUpload"',
        'id="btnMgrMasterUpload"'
    ].forEach(attr => {
        assert.ok(modalHtml.includes(attr), `Expected ${attr} in modal_detention.html`);
    });
    assert.match(modalHtml, /\.detention-progress-btn\.detention-btn-loading/);
    assert.match(modalHtml, /var\(--detention-progress,\s*0%\)/);

    const detentionScript = readScript('js_module_detention.html')
        .replace(/\}\)\(\);\s*$/, 'window.__readDetentionFile = readDetentionFile;\n    })();');

    const fakeIndexedDB = createFakeIndexedDB();
    const makeDomStub = (id, initialHtml, tagName = 'LABEL') => {
        const classes = new Set();
        const attrs = new Map();
        const styleMap = {};
        const el = {
            id,
            tagName,
            disabled: false,
            value: '',
            innerHTML: initialHtml,
            innerText: '',
            textContent: '',
            attrs,
            classList: {
                add: (...names) => names.forEach(n => classes.add(n)),
                remove: (...names) => names.forEach(n => classes.delete(n)),
                contains: name => classes.has(name)
            },
            setAttribute: (k, v) => attrs.set(k, String(v)),
            getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
            removeAttribute: k => attrs.delete(k),
            style: {
                setProperty: (k, v) => { styleMap[k] = v; },
                removeProperty: k => { delete styleMap[k]; },
                getPropertyValue: k => styleMap[k] || ''
            }
        };
        return el;
    };

    const uiElements = new Map();
    [
        ['btnDetentionHeaderUpload', '<span>Nạp File</span>', 'BUTTON'],
        ['btnOverviewBatchUpload', '<span>Nạp bộ 3–4 File</span>', 'LABEL'],
        ['btnOverviewSohUpload', '<span>Upload Onhand</span>', 'LABEL'],
        ['btnOverviewSaleUpload', '<span>Upload Sale</span>', 'LABEL'],
        ['btnTabSohUpload', '<span>Upload SOH</span>', 'LABEL'],
        ['btnTabSaleUpload', '<span>Upload Sale</span>', 'LABEL'],
        ['btnTabRecalculateDetention', '<span>Tính lại Sheet</span>', 'BUTTON'],
        ['btnMgrRecalculateDetention', '<span>Tính Toán Lại Sheet Detention</span>', 'BUTTON'],
        ['btnMgrBatchUpload', '<span>Chọn bộ 1–4 File để phân tích</span>', 'LABEL'],
        ['btnMgrSohUpload', '<span>Chọn File Onhand</span>', 'LABEL'],
        ['btnMgrMappingUpload', '<span>Chọn File Mapping</span>', 'LABEL'],
        ['btnMgrDetentionMainUpload', '<span>Chọn File Detention</span>', 'LABEL'],
        ['btnMgrDetentionMtcUpload', '<span>Chọn file MTC Detention</span>', 'LABEL'],
        ['btnMgrSaleUpload', '<span>Chọn File Sale</span>', 'LABEL'],
        ['btnMgrMasterUpload', '<span>Chọn File Master Data</span>', 'LABEL']
    ].forEach(([id, html, tag]) => uiElements.set(id, makeDomStub(id, html, tag)));

    [
        'mgrBatchDetentionFilesInput', 'mgrSohFileInput', 'sohFileInput',
        'mgrMappingFileInput', 'mgrDetentionFileInput', 'mgrMtcDetentionFileInput',
        'mgrSaleFileInput', 'saleFileInput', 'mgrMasterDataFileInput'
    ].forEach(id => uiElements.set(id, makeDomStub(id, '', 'INPUT')));

    [
        'detentionBatchRunSummary', 'detentionSnapshotDate', 'detentionLastUpdatedLabel',
        'badgeFileSohStatus', 'badgeFileMappingStatus', 'badgeFileDetentionStatus', 'badgeFileMtcDetentionStatus',
        'badgeFileSaleStatus', 'badgeFileMasterStatus',
        'slotMetaSoh', 'slotMetaMapping', 'slotMetaDetentionMain', 'slotMetaDetentionMtc', 'slotMetaSale', 'slotMetaMaster',
        'dbCountMaster', 'dbCountOnhand', 'dbCountSales', 'dbCountCustomized', 'dbCountMtc',
        'detentionSohCountBadge', 'detentionSaleCountBadge', 'detentionCustomizedCountBadge'
    ].forEach(id => uiElements.set(id, makeDomStub(id, '', 'DIV')));

    const observedSohBtn = [];
    const btnMgrSoh = uiElements.get('btnMgrSohUpload');
    const origSetAttr = btnMgrSoh.setAttribute;
    btnMgrSoh.setAttribute = (k, v) => {
        origSetAttr(k, v);
        if (k === 'data-progress') {
            observedSohBtn.push({
                pct: Number(v),
                loading: btnMgrSoh.classList.contains('detention-btn-loading'),
                inputDisabled: uiElements.get('mgrSohFileInput').disabled,
                headerPct: uiElements.get('btnDetentionHeaderUpload').getAttribute('data-progress'),
                text: btnMgrSoh.textContent
            });
        }
    };

    const observedRecalcBtn = [];
    const btnMgrRecalc = uiElements.get('btnMgrRecalculateDetention');
    const origRecalcSetAttr = btnMgrRecalc.setAttribute;
    btnMgrRecalc.setAttribute = (k, v) => {
        origRecalcSetAttr(k, v);
        if (k === 'data-progress') {
            observedRecalcBtn.push({
                pct: Number(v),
                loading: btnMgrRecalc.classList.contains('detention-btn-loading'),
                disabled: btnMgrRecalc.disabled,
                text: btnMgrRecalc.textContent
            });
        }
    };

    const sessionStore = new Map();
    const workbookPayload = {
        SheetNames: ['Sheet1', 'Sheet2'],
        Sheets: {
            Sheet1: {
                _rows: [
                    ['Item number', 'Product name', 'Department', 'Purchasing status', 'Category name level 2', 'Warehouse', 'Available physical', 'Onhand quy đổi'],
                    ['D900010', 'Test Olive Oil', 'DRY FOOD', 'None', '10101 - SWEET GROCERY', 'RGSAP', 15, 15]
                ]
            },
            Sheet2: { _rows: [['Empty']] }
        }
    };
    const detentionContext = {
        window: {},
        setTimeout,
        clearTimeout,
        document: {
            scripts: [{ src: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js' }],
            addEventListener: () => { },
            getElementById: id => uiElements.get(id) || null
        },
        console: { log: () => { }, warn: () => { }, error: () => { } },
        indexedDB: fakeIndexedDB,
        sessionStorage: {
            getItem: k => sessionStore.get(k) || null,
            setItem: (k, v) => sessionStore.set(k, String(v)),
            removeItem: k => sessionStore.delete(k)
        },
        URL: { createObjectURL: () => 'blob:mock-worker', revokeObjectURL: () => { } },
        Blob: function (parts) { this.parts = parts; },
        Worker: function () { throw new Error('Simulated CSP Worker restriction'); },
        XLSX: {
            read: () => ({
                SheetNames: ['Sheet1', 'Sheet2'],
                Sheets: {
                    Sheet1: workbookPayload.Sheets.Sheet1,
                    Sheet2: workbookPayload.Sheets.Sheet2
                },
                Workbook: { Sheets: [{ Hidden: 0 }, { Hidden: 0 }] }
            }),
            utils: {
                sheet_to_json: ws => (ws && ws._rows) || []
            }
        }
    };
    detentionContext.window = detentionContext;
    detentionContext.window.indexedDB = fakeIndexedDB;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    // 1. Worker failure triggers main-thread fallback with incremental % progress
    const fallbackEvents = [];
    const fallbackBook = await detentionContext.window.__readDetentionFile(
        { name: 'OH 26 Nov 2026 (ALL).xlsx', arrayBuffer: async () => new ArrayBuffer(8) },
        (percent, stage) => fallbackEvents.push({ percent, stage })
    );
    assert.deepEqual(fallbackBook.SheetNames, ['Sheet1', 'Sheet2']);
    assert.ok(fallbackEvents.some(e => e.percent === 20 && /Giải mã/i.test(e.stage)));
    assert.ok(fallbackEvents.some(e => e.percent === 70 && /Sheet2/.test(e.stage)));

    // 2. Upload button shows live % progress, locks paired inputs, and restores original markup
    const sohInput = uiElements.get('mgrSohFileInput');
    sohInput.files = [{ name: 'OH 26 Nov 2026 (ALL).xlsx', arrayBuffer: async () => new ArrayBuffer(8) }];
    sohInput.value = 'selected';
    const sohRes = await detentionContext.window.handleSohFileUpload(sohInput);
    assert.deepEqual(Array.from(sohRes.updatedSlots), ['soh']);
    assert.ok(observedSohBtn.some(s => s.pct > 0 && s.pct < 100 && s.loading && s.inputDisabled), 'Soh button should show intermediate % while busy');
    assert.ok(observedSohBtn.some(s => s.pct === 100 && /100%/.test(s.text)), 'Soh button should reach 100%');
    assert.equal(btnMgrSoh.innerHTML, '<span>Chọn File Onhand</span>');
    assert.equal(btnMgrSoh.classList.contains('detention-btn-loading'), false);
    assert.equal(btnMgrSoh.getAttribute('aria-busy'), null);
    assert.equal(btnMgrSoh.getAttribute('data-progress'), null);
    assert.equal(sohInput.disabled, false);
    assert.equal(uiElements.get('btnDetentionHeaderUpload').innerHTML, '<span>Nạp File</span>');
    assert.match(uiElements.get('slotMetaSoh').innerText, /OH 26 Nov 2026/);

    // 3. Recalculate button shows live % progress and restores disabled=false + original label
    await detentionContext.window.recalculateCustomizedSheet({ skipToast: true });
    assert.ok(observedRecalcBtn.some(s => s.pct > 0 && s.pct < 100 && s.loading && s.disabled), 'Recalculate button should show intermediate % while busy');
    assert.ok(observedRecalcBtn.some(s => s.pct === 100 && /100%/.test(s.text)));
    assert.equal(btnMgrRecalc.innerHTML, '<span>Tính Toán Lại Sheet Detention</span>');
    assert.equal(btnMgrRecalc.disabled, false);
    assert.equal(btnMgrRecalc.classList.contains('detention-btn-loading'), false);

    // 4. Error during batch upload still cleans up button loading state via finally
    await detentionContext.window.processDetentionFileBatch([
        { name: 'Broken.xlsx', arrayBuffer: async () => { throw new Error('Read failed'); } }
    ]);
    assert.equal(uiElements.get('btnMgrBatchUpload').innerHTML, '<span>Chọn bộ 1–4 File để phân tích</span>');
    assert.equal(uiElements.get('btnMgrBatchUpload').classList.contains('detention-btn-loading'), false);
    assert.equal(uiElements.get('mgrBatchDetentionFilesInput').disabled, false);

    // 5. Removing SOH slot refreshes slotMetaSoh immediately
    await detentionContext.window.removeDetentionSlot('soh');
    assert.equal(uiElements.get('slotMetaSoh').innerText, 'Chưa có file lưu trong kho');
});
