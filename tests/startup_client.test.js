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
    assert.doesNotThrow(() => new Function(readScript('js_module_employee.html')));
    assert.match(view, /<label for="loginUser"/);
    assert.match(view, /<select id="loginUser"[^>]*aria-describedby="loginUserStatus"/);
    assert.match(view, /id="loginUserStatus"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(auth, /\.getLoginUserOptions\(\)/);
    assert.match(auth, /function loadLoginUserOptions\(\)/);
    assert.doesNotMatch(auth, /populateHubPermTargetUserDropdown\(\);/);
    assert.match(settings, /window\.openSettings\s*=\s*openSettings/);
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
    assert.match(purchaseScript, /function extractPoProductFields\(found, fallbackCode\)/);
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
            body: { classList: { contains: () => false, add: () => {}, remove: () => {} } }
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
    let hanoiWidgets = sandbox.getAccountDashboardWidgets();
    assert.ok(hanoiWidgets.length > 0);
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
            addEventListener: () => {},
            getElementById: () => null,
            querySelectorAll: () => [],
            querySelector: () => null,
            body: { classList: { add: () => {}, remove: () => {} } }
        },
        addEventListener: () => {},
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
    assert.deepEqual(gasCalls.map(({ type }) => type), ['success-handler', 'getPartnersList']);
    assert.equal(gasCalls[1].token, 'test-session');

    // Verify buildVietQrImageUrl constructs a valid VietQR endpoint without raw // in source
    const qrUrl = sandbox.buildVietQrImageUrl('970422', '123456789', 500000, 'POS TEST', 'ANNAM GOURMET');
    assert.ok(qrUrl.startsWith('https://img.vietqr.io/image/970422-123456789-compact2.png'));
    assert.match(qrUrl, /amount=500000/);
    assert.match(qrUrl, /addInfo=POS%20TEST/);
    assert.match(qrUrl, /accountName=ANNAM%20GOURMET/);
});

test('Config_System table and dynamic configuration are referenced on startup, contracts, POS, and delivery notes', () => {
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    const coreScript = readScript('js_core.html');
    const posScript = readScript('js_module_retail_pos.html');
    const settingsScript = readScript('js_module_settings.html');
    const salesScript = readScript('js_module_sales.html');

    // 1. Backend code.gs verification
    assert.match(codeGs, /const SYSTEM_CONFIG_SHEET = 'Config_System';/);
    assert.match(codeGs, /function getSystemConfig\(\)/);
    assert.match(codeGs, /function saveSystemConfig\(config\)/);
    assert.match(codeGs, /Config_System/);

    // 2. Client core startup loading
    assert.match(coreScript, /window\.systemConfig\s*=/);
    assert.match(coreScript, /function applySystemConfigToClient\(cfg\)/);
    assert.match(coreScript, /google\.script\.run\.withSuccessHandler\(\s*sysCfg\s*=>/);
    assert.match(coreScript, /getSystemConfig\(\)/);

    // 3. Retail POS receipt references window.systemConfig
    assert.match(posScript, /window\.systemConfig/);
    assert.match(posScript, /sysCfg\.companyName/);
    assert.match(posScript, /sysCfg\.tradeName/);
    assert.match(posScript, /sysCfg\.taxCode/);
    assert.match(posScript, /sysCfg\.phone/);
    assert.match(posScript, /sysCfg\.printSlogan/);
    assert.match(posScript, /sysCfg\.printFooter/);

    // 4. Delivery note references window.systemConfig
    assert.match(settingsScript, /window\.systemConfig/);
    assert.match(settingsScript, /function renderDeliveryPDF\(data\)/);
    assert.match(settingsScript, /cfg\.companyName/);
    assert.match(settingsScript, /cfg\.legalRep/);
    assert.match(settingsScript, /saveSystemConfig/);

    // 5. Sales contracts reference window.systemConfig for Bên A
    assert.match(salesScript, /function printSalesContractA4\(contractNo\)/);
    assert.match(salesScript, /window\.systemConfig/);
    assert.match(salesScript, /BÊN A \(BÊN BÁN\)/);
    assert.match(salesScript, /printSalesContractA4\('\$\{c\.contractNo\}'\)/);
    assert.match(salesScript, /window\.printSalesContractA4\s*=\s*printSalesContractA4/);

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
                close() {}
            },
            focus() {},
            print() {}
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
        setTimeout: () => {}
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
        showToast: () => {}
    };
    taskContext.window = taskContext;

    // Run the Section 8 snippet in VM
    const match = authScript.match(/\/\/ 8\. REAL TODAY TASKS CONTROLLER[\s\S]*?window\.hubAddNewTaskPrompt = hubAddNewTaskPrompt;/);
    assert.ok(match, 'Section 8 Today tasks block must be present in js_module_auth.html');

    vm.createContext(taskContext);
    vm.runInContext(match[0], taskContext);

    // Initial state: default store is RGSTBP
    assert.equal(taskContext.getActiveStoreForTasks(), 'RGSTBP');
    const rgstbpTasks = taskContext.getStoredTasks(true);
    assert.ok(rgstbpTasks.length >= 3);
    assert.ok(rgstbpTasks.every(t => t.store === 'RGSTBP'));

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

    // Delete task 1 from RGSTBP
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
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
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

test('MTC report retrieves Montclair NCC items with status None, applies Regional exclusion rules (Hanoi excl RHCM, HCM excl RHN), and sorts store pass rates descending', () => {
    const detentionScript = readScript('js_module_detention.html');

    // 1. Verify Montclair supplier items, Purchasing Status None, and Regional column
    assert.match(detentionScript, /DEFAULT_MONTCLAIR_MTC_ITEMS/);
    assert.match(detentionScript, /vendor:\s*['"]Công Ty TNHH Montclair['"]/);
    assert.match(detentionScript, /status:\s*['"]None['"]/);
    assert.match(detentionScript, /regional:\s*['"]RHCM['"]/);
    assert.match(detentionScript, /regional:\s*['"]RHN['"]/);

    // 2. Verify Regional rule: Hanoi excl RHCM, HCM excl RHN
    assert.match(detentionScript, /isHana\s*\?\s*\(reg\s*!==\s*['"]RHCM['"]\)\s*:\s*\(reg\s*!==\s*['"]RHN['"]\)/);

    // 3. Verify SOH and Sales data join from IndexedDB
    assert.match(detentionScript, /buildLiveMtcItems\(sohList,\s*saleList\)/);
    assert.match(detentionScript, /getDbAll\(['"]store_onhand['"]\)/);
    assert.match(detentionScript, /getDbAll\(['"]store_sales['"]\)/);

    // 4. Verify store pass rates sorted descending (từ cao xuống thấp)
    assert.match(detentionScript, /storeStats\.sort\(\(a,\s*b\)\s*=>\s*b\.passRate\s*-\s*a\.passRate\)/);

    // 5. Verify store card click handler & Excel export
    assert.match(detentionScript, /window\.handleMtcStoreCardClick\s*=/);
    assert.match(detentionScript, /MTC_Montclair_Report/);

    // 6. Test sandbox logic
    const mockWindow = {};
    const detentionContext = {
        window: mockWindow,
        document: {
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
        indexedDB: null
    };
    detentionContext.window = detentionContext;
    vm.createContext(detentionContext);
    vm.runInContext(detentionScript, detentionContext);

    assert.equal(typeof detentionContext.window.handleMtcStoreCardClick, 'function');
});

test('MTC report resolves actual product names and calculates min stock as 10% monthly sale with KPI bonus rules', () => {
    const detentionScript = readScript('js_module_detention.html');

    // 1. Verify MTC known dictionary and actual names
    assert.match(detentionScript, /MTC_KNOWN_PRODUCT_NAMES/);
    assert.match(detentionScript, /F107006/);
    assert.match(detentionScript, /Xúc Xích Heo Tươi Truyền Thống Montclair/);
    assert.match(detentionScript, /F142349/);
    assert.match(detentionScript, /Bánh Sừng Trâu Bơ Pháp Mini/);

    // 2. Verify 10% monthly sale min stock formula & conditions
    assert.match(detentionScript, /monthlyQty\s*\*\s*0\.10/);
    assert.match(detentionScript, /Math\.max\(100,\s*Math\.round/);
    assert.match(detentionScript, /Math\.max\(1,\s*Math\.round/);

    // 3. Verify KPI bonus formula
    assert.match(detentionScript, /getMtcKpiBonus/);
    assert.match(detentionScript, /100%\s*Bonus/);
    assert.match(detentionScript, /80%\s*Bonus/);

    // 4. Verify stock status conditions (with stock, other stores stock, no transaction)
    assert.match(detentionScript, /WITH STOCK/);
    assert.match(detentionScript, /NO TRANSACTION/);
    assert.match(detentionScript, /HẾT TẠI STORE \(KHO KHÁC CÒN\)/);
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
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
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
    assert.match(detentionScript, /status\s*===\s*['"]none['"]\s*\|\|\s*status\s*===\s*['"]['"]/);
    assert.match(detentionScript, /vendor\.includes\(['"]montclair['"]\)/);
    assert.match(detentionScript, /prodType\.includes\(['"]service['"]\)/);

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
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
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

    // 4. Verify initial store profiles have numeric rate, avoiding undefined% and NaN%
    const profiles = detentionContext.window.STORE_DETENTION_PROFILES || {};
    const sample = Object.values(profiles)[0];
    assert.ok(sample);
    assert.equal(typeof sample.rate, 'number');
    assert.equal(typeof sample.detentionRate, 'number');
    assert.equal(typeof sample.bevRate, 'number');
    assert.equal(typeof sample.freshRate, 'number');
    assert.equal(typeof sample.dryRate, 'number');
});

test('Overview tab includes 18 stores from Config_Warehouse, createSvgDonutSlice draws complete 360-deg donut without arc collapse, and normalizeStoreCode resolves warehouse/site codes', () => {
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
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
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

    // 4. Verify 18 stores in store profiles
    const profiles = detentionContext.window.STORE_DETENTION_PROFILES || {};
    const keys = Object.keys(profiles);
    assert.equal(keys.length, 18, `Should contain exactly 18 stores, got ${keys.length}`);
    assert.ok(profiles['SHANAMTP'], 'Should contain Store Metropolis SHANAMTP');
    assert.ok(profiles['SHANAROC'], 'Should contain Store RoyalCity SHANAROC');
    assert.ok(profiles['RGSTBP'], 'Should contain Store Hanoi Centre RGSTBP');
    assert.ok(profiles['SSGNASOS'], 'Should contain Store Socar Sala SSGNASOS');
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
            addEventListener: () => {},
            getElementById: () => null
        },
        console: { log: () => {}, warn: () => {}, error: () => {} },
        indexedDB: null,
        localStorage: {
            getItem: () => null,
            setItem: () => {}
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
