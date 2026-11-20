const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const authHtml = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
const mobileJs = fs.readFileSync(path.join(root, 'js_module_mobile.html'), 'utf8').replace(/\r\n/g, '\n');
const movementHtml = fs.readFileSync(path.join(root, 'js_module_movement.html'), 'utf8');
const movementViewHtml = fs.readFileSync(path.join(root, 'view_movement.html'), 'utf8');
const mobileLayout = fs.readFileSync(path.join(root, 'layout_mobile.html'), 'utf8');
const mobileCss = fs.readFileSync(path.join(root, 'css_mobile.html'), 'utf8');
const mobileSettingsCss = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');
const settingsJs = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
const mobileScript = [...mobileJs.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];
const movementScript = [...movementHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];

function getHubModules() {
    const scripts = [...authHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    const script = scripts.map((match) => match[1]).find((value) => value.includes('const HUB_MODULES_CONFIG'));
    assert.ok(script, 'HUB_MODULES_CONFIG script must exist');

    const ast = acorn.parse(script, { ecmaVersion: 'latest', sourceType: 'script' });
    let config;
    const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'VariableDeclarator' && node.id.name === 'HUB_MODULES_CONFIG') {
            config = node.init;
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    };
    visit(ast);
    assert.ok(config && config.type === 'ObjectExpression', 'Hub module config must be an object');

    const keyOf = (property) => property.key.name || property.key.value;
    const valueOf = (node) => node && node.type === 'Literal' ? node.value : undefined;
    return Object.fromEntries(config.properties.map((moduleProperty) => {
        const cardsProperty = moduleProperty.value.properties.find((property) => keyOf(property) === 'cards');
        assert.ok(cardsProperty && cardsProperty.value.type === 'ArrayExpression',
            `Module ${keyOf(moduleProperty)} must define a card list`);
        return [
            keyOf(moduleProperty),
            cardsProperty.value.elements.map((card) => {
                const id = card.properties.find((property) => keyOf(property) === 'id');
                return valueOf(id && id.value);
            })
        ];
    }));
}

function getMovementOpenFunctionSource() {
    const ast = acorn.parse(movementScript, { ecmaVersion: 'latest', sourceType: 'script' });
    let functionSource = '';
    const visit = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'AssignmentExpression' &&
            node.left.type === 'MemberExpression' &&
            node.left.object.name === 'window' &&
            node.left.property.name === 'openMovementWorkspace' &&
            node.right.type === 'FunctionExpression') {
            functionSource = movementScript.slice(node.right.start, node.right.end);
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    };
    visit(ast);
    assert.ok(functionSource, 'Movement workspace opener must exist');
    return functionSource;
}

function createMobileWarehouseHarness(user, localStorageValues, sessionToken = 'test-token', rpcOutcome = 'success') {
    const values = new Map(Object.entries(localStorageValues || {}));
    const localStorage = {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(String(key), String(value)); },
        removeItem(key) { values.delete(key); }
    };
    const options = [];
    const select = {
        tagName: 'SELECT',
        value: '',
        disabled: true,
        options,
        set innerHTML(_value) {
            options.length = 0;
            this.value = '';
        },
        appendChild(option) {
            options.push(option);
            if (!this.value) this.value = option.value;
        }
    };
    const makeElement = (tagName) => ({
        tagName: String(tagName || '').toUpperCase(),
        children: [],
        attributes: {},
        listeners: {},
        style: { display: 'none' },
        classList: {
            values: new Set(),
            add(name) { this.values.add(name); },
            remove(name) { this.values.delete(name); },
            toggle(name, enabled) {
                if (enabled) this.values.add(name);
                else this.values.delete(name);
                return Boolean(enabled);
            },
            contains(name) { return this.values.has(name); }
        },
        appendChild(child) { this.children.push(child); return child; },
        removeChild(child) {
            const index = this.children.indexOf(child);
            if (index >= 0) this.children.splice(index, 1);
            return child;
        },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        removeAttribute(name) { delete this.attributes[name]; },
        addEventListener(name, handler) { this.listeners[name] = handler; },
        focus() { this.focused = true; },
        click() { if (this.listeners.click) this.listeners.click(); },
        get firstChild() { return this.children[0] || null; }
    });
    const trigger = makeElement('button');
    const reveal = makeElement('button');
    const header = makeElement('header');
    const loginLayer = makeElement('div');
    const activationLayer = makeElement('div');
    const shell = makeElement('div');
    const dashboardHub = makeElement('div');
    const backPill = makeElement('button');
    const movementWorkspace = makeElement('div');
    const bodyClasses = new Set();
    const body = {
        classList: {
            add(name) { bodyClasses.add(name); },
            remove(name) { bodyClasses.delete(name); },
            toggle(name, enabled) {
                if (enabled) bodyClasses.add(name);
                else bodyClasses.delete(name);
                return Boolean(enabled);
            },
            contains(name) { return bodyClasses.has(name); }
        }
    };
    const scrollBody = {
        scrollTop: 0,
        listeners: {},
        addEventListener(name, handler) { this.listeners[name] = handler; }
    };
    const label = { textContent: '' };
    const search = { value: '', focus() {} };
    const list = makeElement('ul');
    const empty = { hidden: true };
    const picker = {
        open: false,
        showModal() { this.open = true; },
        close() {
            this.open = false;
            window.MobileApp.onWarehousePickerClosed();
        }
    };
    const run = {
        successHandler: null,
        failureHandler: null,
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        getAuthorizedWarehouseOptions() {
            if (rpcOutcome === 'pending') return;
            if (rpcOutcome === 'failure') {
                this.failureHandler(new Error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'));
                return;
            }
            this.successHandler({
                stores: [
                    { code: 'RGSTBP', name: 'Branch One' },
                    { code: 'RGSHN', name: 'Branch Two' }
                ],
                canSelectAll: false,
                defaultStore: 'RGSTBP'
            });
        }
    };
    const window = {
        innerWidth: 390,
        matchMedia() { return { matches: true }; },
        addEventListener() {},
        getComputedStyle(element) { return { display: element.style.display }; },
        currentUserStore: 'RGSTBP',
        currentUserStoreName: 'Branch One'
    };
    const document = {
        body,
        activeElement: null,
        getElementById(id) {
            return {
                loginLayer,
                activationLayer,
                mobileShellLayer: shell,
                dashboardHubLayer: dashboardHub,
                mobBackToHomePill: backPill,
                movementMainWorkspace: movementWorkspace,
                mobTopbar: header,
                mobTopbarReveal: reveal,
                mobScrollBody: scrollBody,
                mobHeaderLocation: select,
                mobHeaderLocationTrigger: trigger,
                mobHeaderLocationLabel: label,
                mobWarehouseSearch: search,
                mobWarehouseOptions: list,
                mobWarehouseEmpty: empty,
                mobWarehousePicker: picker
            }[id] || null;
        },
        createElement(tagName) { return makeElement(tagName); },
        querySelectorAll() { return []; },
        addEventListener() {}
    };
    const context = {
        window,
        document,
        navigator: { userAgent: 'iPhone' },
        localStorage,
        sessionStorage: { getItem(key) { return key === 'purchaseSession' ? sessionToken : null; } },
        google: { script: { run } },
        currentUser: user,
        openMovementWorkspace() { movementWorkspace.style.display = 'flex'; },
        console
    };
    vm.runInNewContext(mobileScript, context);
    return {
        app: window.MobileApp,
        body,
        header,
        reveal,
        scrollBody,
        localStorage,
        select,
        trigger,
        label,
        picker,
        list,
        loginLayer,
        activationLayer,
        shell,
        movementWorkspace,
        run,
        context,
        values
    };
}

test('mobile sales tiles cover every configured sales submodule', () => {
    const modules = getHubModules();
    const mobileSalesCards = new Set(
        [...mobileLayout.matchAll(/data-sales-card="([^"]+)"/g)].map((match) => match[1])
    );

    assert.equal(Object.keys(modules).length, 8);
    for (const cardId of modules.sales) {
        assert.ok(mobileSalesCards.has(cardId), `Sales submodule ${cardId} must be listed on mobile`);
    }
    assert.equal(mobileSalesCards.size, modules.sales.length, 'Mobile sales tiles must not be duplicated');
    assert.match(mobileJs, /consignment:\s*\{\s*title:/, 'Consignment must have a mobile detail screen');
});

test('mobile function screens omit redundant shortcut navigation', () => {
    assert.doesNotMatch(mobileLayout, /id="mobSalesPills"/);
    assert.doesNotMatch(mobileLayout, /id="mobErpHeroActions"/);
    assert.doesNotMatch(mobileJs, /mobSalesPills|mobErpHeroActions|Thao tác nhanh trên Mobile|Mở dữ liệu Live|Lịch sử đơn POS/);
    assert.match(mobileLayout, /id="mobTabSales"[\s\S]*?data-sales-card="quotes"/);
    assert.match(mobileLayout, /id="mobTabErpModule"[\s\S]*?id="mobErpGrid"/);
});

test('mobile FEFO quick action uses the shared Festive order allocation flow', () => {
    assert.match(mobileJs, /id:\s*'inventory:festive_fefo'/);
    assert.match(mobileJs, /actionId\s*===\s*'inventory:festive_fefo'/);
    assert.match(mobileJs, /launchDesktopModule\('festive_fefo'\)/);
    assert.match(mobileJs, /modKey\s*===\s*'festive_fefo'/);
    assert.match(mobileJs, /launchFestiveWarehouseAction\('FEFO',\s*selectedWarehouse\s*\|\|\s*'ALL'\)/);
    assert.doesNotMatch(mobileJs, /actionId\s*===\s*'inventory:stock_expiry'/);
});

test('mobile FEFO branch filter uses actual Festive warehouse codes', () => {
    assert.match(
        mobileJs,
        /festiveWarehouse:\s*s\.festiveWarehouse\s*\|\|\s*s\.warehouse\s*\|\|\s*s\.wh\s*\|\|\s*s\.code\s*\|\|\s*s\.dept/
    );
    assert.match(
        mobileJs,
        /const code = String\(s\.festiveWarehouse \|\| s\.warehouse \|\| s\.wh \|\| s\.code \|\| s\.dept/
    );
    assert.match(mobileJs, /festiveWarehouse\s*:\s*String\(store\.festiveWarehouse\s*\|\|\s*store\.warehouse\s*\|\|\s*store\.wh/);
    assert.match(mobileJs, /desktopFestiveFilter\.value\s*=\s*festiveWarehouse/);
});

test('mobile dashboard carousel fills one viewport card and keeps swipe dots aligned', () => {
    assert.match(mobileCss, /\.mob-hero-track\s*\{[^}]*gap: 24px/);
    assert.match(mobileCss, /\.mob-hero-track\s*\{[^}]*padding: 0 24px/);
    assert.match(mobileCss, /\.mob-hero-card\s*\{[^}]*flex: 0 0 100%;[^}]*scroll-snap-stop: always/);
    assert.match(mobileCss, /\.mob-rec-track\s*\{[^}]*gap: 16px[\s\S]*?padding: 2px 32px 6px 32px/);
    assert.match(mobileJs, /onHeroScroll: function[\s\S]*?firstCard\.offsetWidth \+ 24/);
});

test('mobile top bar collapses on downward scroll and opens from the reveal handle', () => {
    assert.match(mobileLayout, /<header class="mob-topbar" id="mobTopbar">/);
    assert.match(mobileLayout, /id="mobTopbarReveal"[\s\S]*?aria-controls="mobTopbar"[\s\S]*?aria-expanded="true"/);
    assert.match(mobileCss, /body\.mobile-flow-active\.mob-topbar-collapsed #mobileShellLayer \.mob-topbar\s*\{[^}]*max-height: 0/);

    const mobile = createMobileWarehouseHarness('alice', { currentUser: 'alice', currentStore: 'RGSTBP' });
    mobile.app.bindTopbarAutoCollapse();
    mobile.scrollBody.scrollTop = 80;
    mobile.scrollBody.listeners.scroll();
    assert.equal(mobile.body.classList.contains('mob-topbar-collapsed'), true);
    assert.equal(mobile.header.inert, true);
    assert.equal(mobile.reveal.attributes['aria-expanded'], 'false');

    mobile.app.toggleTopbar();
    assert.equal(mobile.body.classList.contains('mob-topbar-collapsed'), false);
    assert.equal(mobile.header.inert, false);
    assert.equal(mobile.trigger.focused, true);
    assert.equal(mobile.reveal.attributes['aria-expanded'], 'true');

    mobile.trigger.focused = false;
    mobile.scrollBody.scrollTop = 100;
    mobile.scrollBody.listeners.scroll();
    assert.equal(mobile.body.classList.contains('mob-topbar-collapsed'), true);
    mobile.scrollBody.scrollTop = 0;
    mobile.scrollBody.listeners.scroll();
    assert.equal(mobile.body.classList.contains('mob-topbar-collapsed'), false);
    assert.equal(mobile.trigger.focused, false, 'scrolling to the top must not steal keyboard focus');
});

test('mobile branch settings and Sheets sync use compact card layouts without clipped columns', () => {
    assert.match(mobileSettingsCss, /@media \(max-width: 767px\)[\s\S]*?#storeConfigManagementModal #branchesTableBody > tr\s*\{[^}]*display: grid/);
    assert.match(mobileSettingsCss, /#gsheetsSyncCenterModal > div:nth-child\(2\)\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) !important/);
    assert.match(mobileSettingsCss, /#gsheetsSyncCenterModal #gsheetsSyncLogsTableBody > tr\s*\{[^}]*display: grid/);
    assert.match(mobileSettingsCss, /<th class="p-2\.5 text-center w-24">Thời Lượng<\/th>\s*<th class="p-2\.5 text-center w-28">Trạng Thái<\/th>/);
    for (const label of ['Thời gian', 'Loại đồng bộ', 'Phân hệ / Sheet', 'Bản ghi', 'Thời lượng', 'Trạng thái']) {
        assert.ok(settingsJs.includes(`data-label="${label}"`), `sync log column ${label} must have a mobile label`);
    }
    assert.match(settingsJs, /mobileApp\.showShell\(\)/);
    assert.match(mobileJs, /'storeConfigManagementModal', 'gsheetsSyncCenterModal'/);
});

test('all configured ERP modules use the mobile shell and shared submodule dispatcher', () => {
    const modules = getHubModules();
    for (const moduleId of Object.keys(modules)) {
        assert.ok(
            mobileLayout.includes(`MobileApp.openErpModule('${moduleId}')`),
            `ERP module ${moduleId} must be reachable from mobile navigation`
        );
    }

    assert.match(mobileJs, /HUB_MODULES_CONFIG\[moduleId\]/);
    assert.match(mobileJs, /MobileApp\.triggerErpSubmodule\('\$\{moduleId\}', '\$\{c\.id\}'/);
    assert.match(mobileJs, /canOpenMobileSubmodule: function/);
});

test('mobile tile icons support the bundled Font Awesome version and narrow screens', () => {
    assert.match(mobileJs, /'fa-boxes-packing': 'fa-solid fa-boxes-stacked'/);
    assert.match(mobileJs, /'fa-money-bill-transfer': 'fa-solid fa-money-bill-wave'/);
    assert.match(mobileJs, /'fa-ranking-star': 'fa-solid fa-trophy'/);
    assert.match(mobileJs, /aria-label="\$\{safeTitle\}"/);
    assert.match(mobileJs, /cards\.filter\(function \(card\)[\s\S]*?typeof card\.title === 'string'/);
    assert.match(mobileJs, /Chưa có chức năng khả dụng trong phân hệ này/);
    assert.match(mobileJs, /typeof window\.handleSubModuleClick !== 'function'[\s\S]*?Chức năng đang tải chưa sẵn sàng/);
    assert.match(mobileCss, /@media \(max-width: 430px\)[\s\S]*?#mobileShellLayer \.mob-grid-4x2[\s\S]*?repeat\(3, minmax\(0, 1fr\)\)/);
    assert.match(mobileCss, /#mobileShellLayer \.mob-tile-label[\s\S]*?-webkit-line-clamp: 3/);
});

test('mobile header warehouse selector uses authorized per-account options', () => {
    assert.match(mobileLayout, /<button id="mobHeaderLocationTrigger"[^>]*aria-haspopup="dialog"[^>]*aria-controls="mobWarehousePicker"/);
    assert.match(mobileLayout, /<select id="mobHeaderLocation" class="mob-warehouse-select-source" aria-hidden="true"[\s\S]*?MobileApp\.changeWarehouse\(this\.value\)/);
    assert.match(mobileLayout, /<dialog id="mobWarehousePicker"[^>]*aria-labelledby="mobWarehousePickerTitle"/);
    assert.match(mobileJs, /getAuthorizedWarehouseOptions\(token\)/);
    assert.match(mobileJs, /quickapp_mobile_warehouse_' \+ user\.toLowerCase\(\)/);
    assert.match(mobileJs, /openWarehousePicker: function[\s\S]*?picker\.showModal\(\)/);
    assert.match(mobileJs, /renderWarehouseOptions: function[\s\S]*?select\.options/);
    assert.match(mobileJs, /canSelectAllWarehouses = result\.canSelectAll === true/);
    assert.match(mobileJs, /applyStoreRestriction\(code\)/);
    assert.match(mobileJs, /refreshStoreConfigForActiveStore\(code\)/);
    assert.match(mobileCss, /mob-warehouse-picker-content[\s\S]*?max-height: min\(58dvh, 520px\)/);
    assert.match(mobileCss, /\.mob-warehouse-options[\s\S]*?overflow-y: auto/);
});

test('mobile app and Movement stay locked until server validates the session', () => {
    assert.match(mobileCss, /body\.mobile-flow-active\.mob-auth-unverified #mobileShellLayer\s*\{[^}]*display: none !important/);
    assert.doesNotMatch(mobileCss, /mobileAuthPendingLayer|mob-auth-pending/);
    assert.doesNotMatch(mobileLayout, /mobileAuthPendingLayer/);
    assert.match(authHtml, /loadAuthorizedWarehouses\(function \(isReady\)[\s\S]*?if \(isReady\) finishLogin\(\)/);

    const unauthenticated = createMobileWarehouseHarness('alice', { currentUser: 'alice' }, null);
    unauthenticated.app.loadAuthorizedWarehouses();
    unauthenticated.app.showShell();
    unauthenticated.app.launchDesktopModule('movement');
    assert.equal(unauthenticated.shell.style.display, 'none');
    assert.equal(unauthenticated.movementWorkspace.style.display, 'none');
    assert.equal(unauthenticated.loginLayer.style.display, 'flex');
    assert.equal(unauthenticated.body.classList.contains('mob-login-active'), true);

    const authenticated = createMobileWarehouseHarness('alice', {
        currentUser: 'alice',
        currentStore: 'RGSTBP'
    });
    authenticated.app.loadAuthorizedWarehouses();
    assert.equal(authenticated.app.mobileSessionStatus, 'valid');
    assert.equal(authenticated.shell.style.display, 'flex');
    assert.equal(authenticated.body.classList.contains('mob-auth-unverified'), false);

    const pending = createMobileWarehouseHarness('alice', {
        currentUser: 'alice',
        currentStore: 'RGSTBP'
    }, 'pending-token', 'pending');
    pending.loginLayer.style.display = 'flex';
    pending.app.syncLoginVisibility();
    const loginResults = [];
    pending.app.loadAuthorizedWarehouses(isReady => loginResults.push(isReady));
    pending.app.showShell();
    assert.equal(pending.app.mobileSessionStatus, 'pending');
    assert.equal(pending.shell.style.display, 'none');
    assert.equal(pending.loginLayer.style.display, 'flex');
    assert.equal(pending.body.classList.contains('mob-login-active'), true);
    assert.deepEqual(loginResults, []);
    pending.run.successHandler({
        stores: [{ code: 'RGSTBP', name: 'Branch One' }],
        canSelectAll: false,
        defaultStore: 'RGSTBP'
    });
    assert.deepEqual(loginResults, [true]);
    assert.equal(pending.loginLayer.style.display, 'flex');
    pending.loginLayer.style.display = 'none';
    pending.app.syncLoginVisibility();
    assert.equal(pending.app.showShell(), true);
    assert.equal(pending.app.mobileSessionStatus, 'valid');
    assert.equal(pending.shell.style.display, 'flex');

    const expired = createMobileWarehouseHarness('alice', { currentUser: 'alice' }, 'expired-token', 'failure');
    const failedLoginResults = [];
    expired.app.loadAuthorizedWarehouses(isReady => failedLoginResults.push(isReady));
    expired.app.launchDesktopModule('movement');
    assert.deepEqual(failedLoginResults, [false]);
    assert.equal(expired.app.mobileSessionStatus, 'invalid');
    assert.equal(expired.shell.style.display, 'none');
    assert.equal(expired.movementWorkspace.style.display, 'none');
    assert.equal(expired.loginLayer.style.display, 'flex');

    const movementWindow = {
        MobileApp: {
            isMobileFlow: () => true,
            requireMobileAuthentication: () => false
        }
    };
    vm.runInNewContext(
        `window.openMovementWorkspace = ${getMovementOpenFunctionSource()}`,
        { window: movementWindow }
    );
    assert.equal(movementWindow.openMovementWorkspace(), false);
});

test('mobile warehouse choice restores per account and rejects unauthorized values', () => {
    const first = createMobileWarehouseHarness('alice', {
        currentUser: 'alice',
        currentStore: 'RGSTBP',
        quickapp_mobile_warehouse_alice: 'RGSHN'
    });
    first.app.loadAuthorizedWarehouses();
    assert.deepEqual(first.select.options.map(option => option.value), ['RGSTBP', 'RGSHN']);
    assert.equal(first.select.value, 'RGSHN');
    assert.equal(first.localStorage.getItem('currentStore'), 'RGSHN');
    assert.equal(first.label.textContent, 'RGSHN • Branch Two');

    first.app.openWarehousePicker();
    assert.equal(first.picker.open, true);
    assert.equal(first.trigger.attributes['aria-expanded'], 'true');
    assert.equal(first.list.children.length, 2);
    first.app.filterWarehouseOptions('branch two');
    assert.equal(first.list.children.length, 1);
    first.list.children[0].children[0].click();
    assert.equal(first.select.value, 'RGSHN');
    assert.equal(first.picker.open, false);
    assert.equal(first.trigger.attributes['aria-expanded'], 'false');

    first.app.changeWarehouse('NOT_AUTHORIZED');
    assert.equal(first.select.value, 'RGSHN');
    assert.equal(first.localStorage.getItem('currentStore'), 'RGSHN');

    first.app.changeWarehouse('RGSTBP');
    assert.equal(first.localStorage.getItem('quickapp_mobile_warehouse_alice'), 'RGSTBP');

    const second = createMobileWarehouseHarness('bob', {
        currentUser: 'bob',
        currentStore: 'RGSHN',
        quickapp_mobile_warehouse_alice: 'RGSTBP'
    });
    second.app.loadAuthorizedWarehouses();
    assert.equal(second.select.value, 'RGSHN');
    assert.equal(second.localStorage.getItem('quickapp_mobile_warehouse_alice'), 'RGSTBP');
});

test('mobile POS routes use the native cart and preserve the Retail POS permission gate', () => {
    assert.match(
        mobileJs,
        /moduleId === 'sales' && cardId === 'pos'[\s\S]*?this\.switchTab\('pos'\)/,
        'The quick-sale card must open the native mobile cart'
    );
    assert.match(
        mobileJs,
        /moduleId === 'sales' && cardId === 'retailpos'[\s\S]*?this\.launchDesktopModule\('retailpos'\)/,
        'Retail POS must use the full-screen module route'
    );
    assert.match(
        mobileJs,
        /modKey === 'retailpos'[\s\S]*?openModule\('retailpos'\)[\s\S]*?retailPosLayer\.style\.display === 'flex'[\s\S]*?this\.hideShell\(\)/,
        'The mobile shell must remain visible when the Retail POS permission check rejects access'
    );
});

test('Lounge is reachable from mobile operations and returns cleanly to the shell', () => {
    assert.match(mobileLayout, /launchDesktopModule\('lounge'\)/);
    assert.match(mobileJs, /modKey === 'lounge'[\s\S]*?openModule\('lounge'\)/);
    assert.match(mobileJs, /fullscreenIds\s*=\s*\[[\s\S]*?'loungeWorkspaceLayer'/);
    assert.match(mobileJs, /moduleId === 'lounge'[\s\S]*?this\.launchDesktopModule\('lounge'\)/);
    assert.match(mobileJs, /returnToMobileHome: function \(\) \{[\s\S]*?backPill\.style\.display = 'none'/);
});

test('warehouse shortcuts share configured permission checks', () => {
    const warehouseShortcuts = [
        'stock_in',
        'stock_out',
        'stock_timeline',
        'stock_schedule',
        'stock_history',
        'stock_return',
        'stock_view',
        'stock_audit',
        'stock_movement',
        'stock_expiry'
    ];
    for (const cardId of warehouseShortcuts) {
        assert.ok(
            mobileLayout.includes(`MobileApp.triggerErpSubmodule('inventory', '${cardId}',`),
            `Warehouse shortcut ${cardId} must use the shared permission-checked dispatcher`
        );
    }
    assert.match(mobileJs, /modKey === 'festive' && !this\.canOpenMobileSubmodule\('inventory', 'hamper', true\)/);
    assert.match(mobileJs, /openErpModule: function \(moduleId\) \{\s*if \(!this\.requireMobileAuthentication\(\)\) return;\s*if \(moduleId === 'employees'\) \{\s*if \(!this\.canOpenMobileSubmodule\('employees', 'user_list', true\)\)/);
});

test('Lounge mobile styles are isolated to the mobile flow', () => {
    assert.match(mobileCss, /body\.mobile-flow-active #loungeWorkspaceLayer/);
    assert.match(mobileCss, /body\.mobile-flow-active #loungeWorkspaceLayer \.lounge-top-header/);
    assert.match(mobileCss, /body\.mobile-flow-active #loungeWorkspaceLayer \.lounge-screen-view input/);
});

test('FEFO, Hamper order entry, and Festive warehouse have mobile layouts and a clean return path', () => {
    assert.match(mobileCss, /body\.mobile-flow-active #fefoOrderModal #fefoTableBody > tr[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(mobileCss, /body\.mobile-flow-active #newFestiveOrderModal #festiveOrderHeaderSection[\s\S]*?max-height: 42dvh/);
    assert.match(mobileCss, /body\.mobile-flow-active #newFestiveOrderModal > div > div:nth-child\(4\) > table[\s\S]*?min-width: 980px/);
    assert.match(mobileCss, /body\.mobile-flow-active #festiveWarehouseWorkspace \.hub-submodules-grid[\s\S]*?grid-template-columns: minmax\(0, 1fr\) !important/);

    const returnHandler = mobileJs.match(/returnToMobileHome: function \(\) \{([\s\S]*?)\n            \},\n\n            switchToDesktopWeb/);
    assert.ok(returnHandler, 'Mobile return handler must exist');
    for (const modalId of ['fefoOrderModal', 'orderReservationModal', 'newFestiveOrderModal', 'festiveOrderDetailModal']) {
        assert.ok(returnHandler[1].includes(`'${modalId}'`), `${modalId} must be closed before returning to mobile`);
    }
    assert.match(returnHandler[1], /if \(el\) el\.style\.display = 'none'/);
});

test('mobile home recommendation carousel uses existing permission-aware mobile routes', () => {
    assert.match(mobileLayout, /<div class="mob-rec-track"[^>]*>[\s\S]*?class="mob-rec-card"/);
    assert.match(mobileLayout, /MobileApp\.triggerErpSubmodule\('inventory', 'stock_movement', false\)/);
    assert.match(mobileLayout, /MobileApp\.launchDesktopModule\('festive'\)/);
    assert.match(mobileLayout, /MobileApp\.switchTab\('pos'\)/);
});

test('Movement workspace respects its hidden state until opened on mobile', () => {
    assert.match(movementViewHtml, /body\.mobile-flow-active #movementMainWorkspace\.hidden\s*\{\s*display:\s*none !important;/);
    assert.match(getMovementOpenFunctionSource(), /workspace\.classList\.remove\('hidden'\)/);
    assert.match(movementHtml, /workspace\.classList\.add\('hidden'\)/);
});

test('mobile employee detail renders the shared employee snapshot without submodule tabs', () => {
    assert.match(mobileJs, /renderMobileEmpDetail: function \(subKey\) \{[\s\S]*?window\.getMobileEmployeeSnapshot\(\)/);
    assert.match(mobileJs, /reloadEmployeesData\(false, renderLoadedData\)/);
    assert.match(mobileJs, /loadStatus === 'error'[\s\S]*?Thử tải lại[\s\S]*?loadStatus === 'loaded'[\s\S]*?Chưa có dữ liệu nhân sự/);
    assert.match(mobileJs, /mob-emp-state-card[\s\S]*?role="alert"[\s\S]*?mob-emp-state-retry/);
    assert.match(mobileJs, /mob-employee-state-screen[\s\S]*?mob-employee-error-state/);
    assert.match(mobileCss, /#mobScrollBody\.mob-employee-state-screen[\s\S]*?justify-content: center/);
    assert.match(mobileCss, /\.mob-emp-state-message[\s\S]*?color: #718078/);
    assert.doesNotMatch(mobileLayout, /id="mobEmpPills"/);
    assert.match(mobileJs, /class="mob-emp-pills"[\s\S]*?setMobEmpRoleFilter/,
        'Employee role filters remain available in the employee list');
});
