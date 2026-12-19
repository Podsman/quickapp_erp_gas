const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_activation.html'), 'utf8');
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
const WEB_ID = `WEB-${'a'.repeat(16)}`;
const OTHER_WEB_ID = `WEB-${'b'.repeat(16)}`;

function createHarness(options = {}) {
    const listeners = {};
    const storage = new Map();
    if (options.initialWebId !== undefined) {
        if (options.initialWebId !== null) storage.set('quickapp_web_id', options.initialWebId);
    } else {
        storage.set('quickapp_web_id', WEB_ID);
    }
    if (options.cache) {
        storage.set('quickapp_activation_cache', JSON.stringify(options.cache));
    }

    const elements = {
        activationLayer: {
            style: {},
            addEventListener(name, handler) { this.keydownHandler = handler; },
            querySelectorAll() { return [elements.activationKey]; }
        },
        activationForm: { style: {}, addEventListener(name, handler) { this.submitHandler = handler; } },
        activationStatus: { dataset: {}, textContent: '' },
        activationLicenseSummary: { hidden: true, textContent: '' },
        activationRemainingDays: { textContent: '' },
        activationKeyCount: { textContent: '' },
        activationDevice: { hidden: true },
        activationDeviceId: { textContent: '' },
        activationCopyDeviceId: { addEventListener(name, handler) { this.clickHandler = handler; } },
        activationKey: { value: '', focus() { this.focused = true; }, getClientRects() { return [{}]; } },
        activationSubmit: { disabled: false, innerHTML: '<i>Activate</i>' },
        quickappActivationSettingsForm: { addEventListener(name, handler) { this.submitHandler = handler; } },
        quickappActivationKey: { value: '' },
        quickappActivationSubmit: { disabled: false, innerHTML: '<i>Activate</i>' },
        quickappActivationSettingsMessage: { dataset: {}, textContent: '' },
        quickappActivationStatus: { dataset: {}, textContent: '' },
        quickappActivationExpiry: { textContent: '' },
        quickappActivationDaysRemaining: { textContent: '' },
        quickappActivationDeviceId: { textContent: '' },
        quickappActivationCopyDeviceId: { addEventListener(name, handler) { this.clickHandler = handler; } }
    };
    const localStorage = {
        getItem: key => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: key => storage.delete(key)
    };
    const window = {
        addEventListener(name, handler) { listeners[name] = handler; },
        removeEventListener(name, handler) { if (listeners[name] === handler) delete listeners[name]; },
        location: { reload() { options.reloaded = true; } },
        startQuickappAfterActivation() { options.startedAfterActivation = true; },
        ActionFeedback: {
            begin(button, config) {
                if (button.disabled) return null;
                const originalHtml = button.innerHTML;
                button.disabled = true;
                button.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${config.label}`;
                return () => {
                    button.disabled = false;
                    button.innerHTML = originalHtml;
                };
            }
        }
    };
    const runner = {};
    runner.withSuccessHandler = handler => {
        runner.successHandler = handler;
        return runner;
    };
    runner.withFailureHandler = handler => {
        runner.failureHandler = handler;
        return runner;
    };
    runner[options.serverMethod || 'getQuickappActivationStatus'] = (...args) => {
        options.statusArguments = args;
        if (options.serverError) runner.failureHandler(options.serverError);
        else runner.successHandler(options.serverResult || { success: true, activated: false });
    };
    runner.activateQuickapp = (...args) => {
        options.activationArguments = args;
        options.activationCallCount = (options.activationCallCount || 0) + 1;
        if (options.deferActivation) {
            options.activationHandlers = {
                success: runner.successHandler,
                failure: runner.failureHandler
            };
            return;
        }
        if (options.activationError) runner.failureHandler(options.activationError);
        else runner.successHandler(options.activationResult || {
            success: true,
            expiry: '2099-12-31T16:59:59.000Z',
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        });
    };
    const google = { script: { run: runner } };
    vm.runInNewContext(script, {
        window,
        localStorage,
        crypto: {
            getRandomValues(arr) {
                for (let i = 0; i < arr.length; i++) arr[i] = 0xab;
                return arr;
            }
        },
        document: {
            getElementById: id => elements[id] || null,
            body: { appendChild() {} },
            createElement() {
                const button = {};
                options.retryButton = button;
                return { style: {}, addEventListener() {}, showModal() {}, close() {}, remove() {},
                    querySelector: sel => sel === 'button' ? button : {} };
            }
        },
        sessionStorage: { getItem: () => options.token || '' },
        setInterval(fn, ms) { options.poll = fn; options.interval = ms; return 1; },
        navigator: { clipboard: { async writeText(value) { options.copiedValue = value; } } },
        google,
        console,
        Date,
        Number,
        setTimeout,
        clearTimeout
    });
    return { window, elements, listeners, options, storage, runner };
}

test('browser-only activation generates a persistent WebID without requiring Mini ERP Desktop', async () => {
    const { window, elements, options, storage } = createHarness({ initialWebId: null });
    assert.equal(await window.initializeQuickappActivation(), false);
    assert.equal(elements.activationLayer.style.display, 'flex');
    assert.equal(elements.activationForm.style.display, 'grid');
    assert.equal(elements.activationSubmit.disabled, false);
    assert.doesNotMatch(elements.activationStatus.textContent, /Mini ERP Desktop|hardware ID/i);
    assert.match(window.quickappDeviceWebId, /^WEB-[a-f0-9]{16,64}$/);
    assert.equal(storage.get('quickapp_web_id'), window.quickappDeviceWebId);
    assert.deepEqual(options.statusArguments, [window.quickappDeviceWebId]);
    assert.equal(elements.activationDevice.hidden, false);
    assert.equal(elements.activationDeviceId.textContent, window.quickappDeviceWebId);
    assert.equal(elements.quickappActivationDeviceId.textContent, window.quickappDeviceWebId);
    assert.equal(elements.activationKey.focused, true);
});

test('license region cards use equal-height responsive containers without clipped content', () => {
    const root = path.join(__dirname, '..');
    const markup = fs.readFileSync(path.join(root, 'modal_activation_admin.html'), 'utf8');
    const componentsCss = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    const mobileCss = fs.readFileSync(path.join(root, 'css_mobile.html'), 'utf8');

    assert.equal((markup.match(/license-region-card/g) || []).length, 6);
    assert.match(markup, /class="license-region-grid grid/);
    assert.match(componentsCss, /#softwareLicenseAdminModal \.license-region-grid/);
    assert.match(componentsCss, /#softwareLicenseAdminModal \.license-region-grid > \.license-region-card/);
    assert.doesNotMatch(componentsCss, /#softwareLicenseAdminModal \.license-region-card \{[^}]*max-height:\s*110px/s);
    assert.match(mobileCss, /#softwareLicenseAdminModal \.license-region-grid/);
});

test('initial and settings activation screens ask for a key, expose WebID, and remove desktop/HWID requirements', () => {
    const root = path.join(__dirname, '..');
    const activationMarkup = fs.readFileSync(path.join(root, 'view_activation.html'), 'utf8');
    const settingsMarkup = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');
    assert.match(activationMarkup, /<a class="activation-pill activation-pill-outline" href="#activationWebIdSection">[\s\S]*?WebID Browser Auth[\s\S]*?<\/a>/);
    assert.match(activationMarkup, /<a class="activation-pill activation-pill-primary" href="https:\/\/xpods\.vn\/license-shop\.html"[\s\S]*?target="_blank" rel="noopener noreferrer"[\s\S]*?Podsman Enterprise Verify[\s\S]*?<\/a>/);
    assert.match(activationMarkup, /<section id="activationWebIdSection" class="activation-panel" tabindex="-1">/);
    assert.match(source, /a\[href\], button:not\(\[disabled\]\)/);
    assert.match(activationMarkup, /id="activationKey"/);
    assert.doesNotMatch(activationMarkup, /activationUsername|Tài khoản QuickApp/);
    assert.doesNotMatch(activationMarkup, /Mini ERP Desktop|Hardware ID|HWID/i);
    assert.match(activationMarkup, /id="activationDeviceId"/);
    assert.match(activationMarkup, /WebID/);
    assert.match(settingsMarkup, /id="tabBtn-activation"/);
    assert.match(settingsMarkup, /id="quickappActivationSettingsForm"/);
    assert.match(settingsMarkup, /id="quickappActivationDeviceId"/);
    assert.doesNotMatch(settingsMarkup, /Mini ERP Desktop|HWID/i);
    assert.match(settingsMarkup, /WebID/);

    const adminModalMarkup = fs.readFileSync(path.join(root, 'modal_activation_admin.html'), 'utf8');
    assert.match(adminModalMarkup, /id="softwareLicenseAdminModal"/);
    assert.match(adminModalMarkup, /id="licenseAdminActivateForm"/);
    assert.match(adminModalMarkup, /id="licenseAdminTableBody"/);
    assert.match(adminModalMarkup, /id="licenseAdminWebId"/);
    assert.match(adminModalMarkup, /<option value="TRIAL">Dùng thử<\/option>/);
    assert.match(adminModalMarkup, /id="softwareLicenseAdminModal"[^>]*z-index:\s*100040/);
    assert.match(adminModalMarkup, /<th[^>]*>Còn lại<\/th>/);
    assert.match(source, /rec\.daysRemaining/);
    assert.match(source, /rec\.status === 'TRIAL'[\s\S]*?Dùng thử/);
    assert.match(source, /rec\.status === 'ACTIVE' \|\| rec\.status === 'TRIAL'/);
    assert.match(source, /colspan="8"/);

    const componentStyles = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    assert.match(componentStyles, /#softwareLicenseAdminModal > \.mq-modal-shell/);
    assert.match(componentStyles, /height:\s*100dvh/);
    assert.match(componentStyles, /#softwareLicenseAdminModal\.modal-overlay[\s\S]*?z-index:\s*100040/);
    assert.match(source, /modal\.style\.setProperty\('z-index', '100040', 'important'\)/);
});

test('first-run tenant onboarding is automatic, explains sharing, and keeps setup errors accessible', () => {
    const root = path.join(__dirname, '..');
    const authSource = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const authMarkup = fs.readFileSync(path.join(root, 'view_auth.html'), 'utf8');
    const loginStyles = fs.readFileSync(path.join(root, 'css_base.html'), 'utf8');
    const preload = fs.readFileSync(path.join(root, 'desktop', 'preload.cjs'), 'utf8');
    const loginContainerStyles = loginStyles.match(/\.login-container\s*\{[^}]*\}/)[0];

    assert.match(authMarkup, /id="tenantSetupTitle"/);
    assert.match(authMarkup, /id="tenantBackendOwnerEmail"/);
    assert.match(authMarkup, /id="tenantSetupSuccessDetails"[^>]*hidden/);
    assert.match(authMarkup, /id="tenantSetupStatus"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(authSource, /window\.quickappDesktop\.readTenantProfile\(\)\.then\(profile => \{[\s\S]*?else \{\s*showTenantSetup\(true\);/);
    assert.match(authSource, /setTenantSetupStatus\([\s\S]*?'error'\)/);
    assert.match(preload, /getOnboardingInfo: \(\) => ipcRenderer\.invoke\('quickapp:get-onboarding-info'\)/);
    assert.doesNotMatch(loginContainerStyles, /backdrop-filter:\s*blur/);
});

test('online server activation is cached and allows startup', async () => {
    const result = {
        success: true,
        activated: true,
        expiry: '2099-12-31T16:59:59.000Z',
        keyCount: 2,
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements, storage } = createHarness({ serverResult: result });
    assert.equal(await window.initializeQuickappActivation(), true, elements.activationStatus.textContent);
    assert.equal(window.quickappDeviceFingerprint, undefined);
    assert.equal(window.quickappDeviceWebId, WEB_ID);
    assert.equal(elements.activationDeviceId.textContent, WEB_ID);
    assert.equal(elements.quickappActivationDeviceId.textContent, WEB_ID);
    assert.equal(elements.activationLayer.style.display, 'none');
    assert.equal(elements.activationLicenseSummary.hidden, false);
    assert.match(elements.activationLicenseSummary.textContent, /2 key/);
    assert.match(elements.activationRemainingDays.textContent, /ngày/);
    const saved = JSON.parse(storage.get('quickapp_activation_cache'));
    assert.equal(saved.webId, WEB_ID);
    assert.equal(saved.expiry, result.expiry);
});

test('temporary server failure uses only an unexpired cache matching this WebID', async () => {
    const cache = {
        version: 1,
        webId: WEB_ID,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements } = createHarness({ serverError: new Error('offline'), cache });
    assert.equal(await window.initializeQuickappActivation(), true);
    assert.equal(elements.activationLayer.style.display, 'none');
});

test('expired or different-WebID cache cannot bypass an unavailable server', async () => {
    for (const cache of [
        {
            version: 1,
            webId: WEB_ID,
            expiry: '2000-01-01T00:00:00.000Z',
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        },
        {
            version: 1,
            webId: OTHER_WEB_ID,
            expiry: '2099-12-31T16:59:59.000Z',
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        }
    ]) {
        const { window, elements } = createHarness({ serverError: new Error('offline'), cache });
        assert.equal(await window.initializeQuickappActivation(), false, elements.activationStatus.textContent);
        assert.equal(elements.activationLayer.style.display, 'flex');
    }
});

test('an explicit server revocation clears cache instead of falling back offline', async () => {
    const cache = {
        version: 1,
        webId: WEB_ID,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements, storage } = createHarness({
        serverResult: { success: true, activated: false, requiresActivation: true, message: 'Key revoked' },
        cache
    });
    assert.equal(await window.initializeQuickappActivation(), false);
    assert.equal(elements.activationStatus.textContent, 'Key revoked');
    assert.equal(elements.activationLayer.style.display, 'flex');
    assert.equal(storage.has('quickapp_activation_cache'), false);
});

test('key-only activation sends the WebID and saves an offline cache', async () => {
    const { window, elements, listeners, options, storage } = createHarness();
    listeners.DOMContentLoaded();
    elements.activationKey.value = ' xpro-e300613ffa1046bc ';

    await elements.activationForm.submitHandler({ preventDefault() {} });

    assert.deepEqual(options.activationArguments, ['XPRO-E300613FFA1046BC', WEB_ID]);
    const savedCache = JSON.parse(storage.get('quickapp_activation_cache'));
    assert.equal(savedCache.webId, WEB_ID);
    assert.equal(savedCache.expiry, '2099-12-31T16:59:59.000Z');
    assert.equal(Object.prototype.hasOwnProperty.call(savedCache, 'username'), false);
    assert.equal(options.reloaded, undefined);
    assert.equal(options.startedAfterActivation, true);
    assert.equal(elements.activationLayer.style.display, 'none');
    assert.equal(window.quickappDeviceWebId, WEB_ID);
});

test('key activation shows a spinner and ignores repeated submissions while pending', async () => {
    const { elements, listeners, options } = createHarness({ deferActivation: true });
    listeners.DOMContentLoaded();
    elements.activationKey.value = 'XPRO-SETTINGS-KEY';

    const pending = elements.activationForm.submitHandler({ preventDefault() {} });
    assert.equal(elements.activationSubmit.disabled, true);
    assert.match(elements.activationSubmit.innerHTML, /fa-spinner fa-spin/);

    await elements.activationForm.submitHandler({ preventDefault() {} });
    assert.equal(options.activationCallCount, 1);

    options.activationHandlers.success({
        success: true,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    });
    await pending;

    assert.equal(elements.activationSubmit.disabled, false);
    assert.equal(elements.activationSubmit.innerHTML, '<i>Activate</i>');
});

test('settings activation displays current WebID status and accepts only a key', async () => {
    const { window, elements, listeners, options } = createHarness({
        serverResult: {
            success: true,
            activated: true,
            expiry: '2099-12-31T16:59:59.000Z',
            keyCount: 2,
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        }
    });
    listeners.DOMContentLoaded();
    assert.equal(await window.refreshQuickappActivationSettings(), true);
    assert.equal(elements.quickappActivationStatus.textContent, 'Đang hoạt động');
    assert.equal(elements.quickappActivationExpiry.textContent, '31/12/2099');
    assert.match(elements.quickappActivationDaysRemaining.textContent, /ngày/);
    assert.equal(elements.quickappActivationDeviceId.textContent, WEB_ID);

    elements.quickappActivationKey.value = 'XPRO-SETTINGS-KEY';
    await elements.quickappActivationSettingsForm.submitHandler({ preventDefault() {} });

    assert.deepEqual(options.activationArguments, ['XPRO-SETTINGS-KEY', WEB_ID]);
    assert.equal(elements.quickappActivationStatus.textContent, 'Đang hoạt động');
    assert.equal(elements.quickappActivationDeviceId.textContent, WEB_ID);
    assert.equal(options.reloaded, undefined);
    assert.equal(window.quickappDeviceWebId, WEB_ID);

    await elements.activationCopyDeviceId.clickHandler();
    assert.equal(options.copiedValue, WEB_ID);
});

test('clicking WebID Browser Auth prevents _top navigation and scrolls/focuses #activationWebIdSection', () => {
    const webIdLinkListeners = [];
    const sectionEvents = [];
    let prevented = false;
    const sectionMock = {
        scrollIntoView(opts) { sectionEvents.push(['scrollIntoView', opts]); },
        focus() { sectionEvents.push(['focus']); }
    };
    const anchorMock = {
        addEventListener(name, handler) {
            if (name === 'click') webIdLinkListeners.push(handler);
        }
    };
    const windowMock = {
        addEventListener() {},
        location: { reload() {} }
    };
    vm.runInNewContext(script, {
        window: windowMock,
        localStorage: { getItem: () => WEB_ID, setItem() {}, removeItem() {} },
        document: {
            getElementById: id => id === 'activationWebIdSection' ? sectionMock : null,
            querySelectorAll: selector => selector === 'a[href="#activationWebIdSection"]' ? [anchorMock] : []
        },
        navigator: { clipboard: { async writeText() {} } },
        google: { script: { run: { withSuccessHandler() { return this; }, withFailureHandler() { return this; } } } },
        console,
        Date,
        Number,
        setTimeout,
        clearTimeout
    });

    assert.equal(typeof windowMock.focusQuickappWebIdSection, 'function');
    windowMock.bindQuickappActivationSettingsControls();
    assert.equal(webIdLinkListeners.length, 1);

    const returnVal = webIdLinkListeners[0]({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(returnVal, false);
    assert.deepEqual(JSON.parse(JSON.stringify(sectionEvents)), [
        ['scrollIntoView', { behavior: 'smooth', block: 'nearest' }],
        ['focus']
    ]);
});

test('desktop mode binds WebID to hardware fingerprint, uses DPAPI cache, and blocks CLOCK_TAMPERED', async () => {
    const hwFingerprint = 'd'.repeat(64);
    const expectedWebId = `WEB-${hwFingerprint}`;
    let dpapiCache = null;
    let clearedDpapi = false;

    const { window, elements, options, storage } = createHarness({
        initialWebId: `WEB-${'f'.repeat(16)}`,
        serverResult: {
            success: false,
            activated: false,
            code: 'CLOCK_TAMPERED',
            message: 'Phát hiện đồng hồ máy tính bị chỉnh lùi ngày.'
        }
    });
    window.quickappDesktop = {
        async getDeviceFingerprint() { return hwFingerprint; },
        async readActivationCache() { return dpapiCache; },
        async writeActivationCache(c) { dpapiCache = c; },
        async clearActivationCache() { dpapiCache = null; clearedDpapi = true; }
    };
    dpapiCache = {
        version: 1,
        deviceId: hwFingerprint,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };

    const ok = await window.initializeQuickappActivation();
    assert.equal(ok, false);
    assert.equal(window.quickappDeviceWebId, expectedWebId);
    assert.deepEqual(options.statusArguments, [expectedWebId]);
    assert.equal(clearedDpapi, true);
    assert.equal(dpapiCache, null);
    assert.equal(storage.get('quickapp_web_id'), expectedWebId);
    assert.match(elements.activationStatus.textContent, /đồng hồ máy tính bị chỉnh lùi ngày/);
});

test('software license admin modal shows WebID store settings tab only for admins, previews/saves, handles preview errors, and resets on close', async () => {
    function makeClassList(initial = []) {
        const set = new Set(initial);
        return {
            add: (...cls) => cls.forEach(c => set.add(c)),
            remove: (...cls) => cls.forEach(c => set.delete(c)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (set.has(c)) { set.delete(c); return false; }
                    set.add(c); return true;
                }
                if (force) set.add(c); else set.delete(c);
                return Boolean(force);
            },
            contains: c => set.has(c)
        };
    }
    function makeSelect() {
        const opts = [];
        let val = '';
        return {
            options: opts,
            disabled: false,
            get selectedIndex() {
                return opts.findIndex(o => o.value === val);
            },
            get value() { return val; },
            set value(next) {
                const match = opts.find(o => o.value === String(next));
                val = match ? match.value : '';
            },
            add(opt) {
                opts.push(opt);
                if (opts.length === 1) val = opt.value;
            },
            replaceChildren() {
                opts.length = 0;
                val = '';
            }
        };
    }
    function makeEl(initialClasses = []) {
        return {
            classList: makeClassList(initialClasses),
            style: {
                display: '',
                setProperty(k, v) { this[k] = v; }
            },
            textContent: '',
            disabled: false
        };
    }

    const store = {
        currentRole: 'staff',
        quickapp_web_id: WEB_ID
    };
    const sess = {
        purchaseSession: 'a'.repeat(64)
    };
    const elements = {
        softwareLicenseAdminModal: makeEl(['hidden']),
        licenseTabBtn_overview: makeEl(),
        licenseTabBtn_industries: makeEl(),
        licenseTabBtn_countries: makeEl(),
        licenseTabBtn_nodes: makeEl(),
        licenseTabBtn_store: makeEl(),
        licenseTabContent_overview: makeEl(),
        licenseTabContent_industries: makeEl(['hidden']),
        licenseTabContent_countries: makeEl(['hidden']),
        licenseTabContent_nodes: makeEl(['hidden']),
        licenseTabContent_store: makeEl(['hidden']),
        webStoreDevice: makeSelect(),
        webStoreChoice: makeSelect(),
        webStorePreview: makeEl(),
        webStoreFeedback: makeEl(),
        webStoreCountTotal: makeEl(),
        webStoreCountVisible: makeEl(),
        webStoreCountHidden: makeEl(),
        webStoreAccountSearch: { value: '' },
        webStoreEnableAll: { disabled: true },
        webStoreDisableAll: { disabled: true },
        webStoreAccountsList: { innerHTML: '' },
        webStoreSave: { disabled: true },
        licenseAdminTableBody: { innerHTML: '' }
    };
    elements.licenseTabBtn_store.style.display = 'none';
    const byId = id => elements[id.replace(/-/g, '_')] || null;

    let failPreviewOnce = false;
    let savedCall = null;
    let storeSettingsCalls = 0;
    let storeAccountsListCalls = 0;
    let bundledAccounts = null;
    const windowMock = { addEventListener() {}, location: { reload() {} } };
    const runner = {
        withSuccessHandler(h) { this._ok = h; return this; },
        withFailureHandler(h) { this._err = h; return this; },
        getQuickappActivationStatus() { this._ok({ success: true, activated: true, expiry: '2099-12-31T00:00:00.000Z' }); },
        listQuickappActivations() { this._ok({ success: true, records: [], summary: { total: 0, active: 0, expired: 0, revoked: 0 } }); },
        getWebIdStoreSettings() {
            storeSettingsCalls++;
            const payload = {
                devices: [{ id: WEB_ID, store: 'HNC', hiddenAccounts: [] }],
                stores: [{ code: 'HNC', name: 'Hanoi' }, { code: 'SGN', name: 'Saigon' }],
                unrestricted: true
            };
            if (bundledAccounts) payload.accounts = bundledAccounts;
            this._ok(payload);
        },
        getWebIdStoreAccountsList(_token, _deviceId, code) {
            storeAccountsListCalls++;
            if (failPreviewOnce) {
                failPreviewOnce = false;
                this._err(new Error('Không thể tải danh sách tài khoản'));
                return;
            }
            const accounts = code === 'SGN'
                ? [
                    { username: 'cashier_sgn', fullName: 'Thu ngân Sài Gòn', role: 'staff', store: 'SGN', visible: true },
                    { username: 'mgr_sgn', fullName: 'Quản lý Sài Gòn', role: 'manager', store: 'SGN', visible: true }
                ]
                : [
                    { username: 'cashier_hnc', fullName: 'Thu ngân Hà Nội', role: 'staff', store: 'HNC', visible: true },
                    { username: 'mgr_hnc', fullName: 'Quản lý Hà Nội', role: 'manager', store: 'HNC', visible: true }
                ];
            this._ok({ deviceId: WEB_ID, store: code, hiddenAccounts: [], accounts });
        },
        saveWebIdStoreSettings(_token, id, code, hiddenAccounts) {
            savedCall = { id, code, hiddenAccounts: Array.from(hiddenAccounts || []) };
            this._ok({ id, store: code, hiddenAccounts: savedCall.hiddenAccounts });
        }
    };

    class MockOption {
        constructor(text, value) {
            this.text = text;
            this.value = value;
        }
    }

    vm.runInNewContext(script, {
        window: windowMock,
        localStorage: {
            getItem: k => (k in store ? store[k] : null),
            setItem: (k, v) => { store[k] = String(v); },
            removeItem: k => { delete store[k]; }
        },
        sessionStorage: {
            getItem: k => (k in sess ? sess[k] : null),
            setItem: (k, v) => { sess[k] = String(v); },
            removeItem: k => { delete sess[k]; }
        },
        Option: MockOption,
        document: {
            body: { classList: makeClassList() },
            getElementById: byId,
            querySelectorAll: () => []
        },
        navigator: { clipboard: { async writeText() {} } },
        google: { script: { run: runner } },
        console,
        Date,
        Number,
        setTimeout,
        clearTimeout
    });

    // 1. Staff role: tab stays hidden and cannot be opened
    windowMock.openSoftwareLicenseAdminModal();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(elements.licenseTabBtn_store.style.display, 'none');
    windowMock.switchLicenseAdminTab('store');
    assert.equal(elements.licenseTabContent_store.classList.contains('hidden'), true);
    windowMock.closeSoftwareLicenseAdminModal();

    // 2. Admin role: opening modal shows tab immediately without firing getWebIdStoreSettings prematurely
    store.currentRole = 'admin';
    windowMock.openSoftwareLicenseAdminModal();
    assert.equal(elements.licenseTabBtn_store.style.display, '');
    await new Promise(r => setTimeout(r, 10));
    assert.equal(storeSettingsCalls, 0);

    // Switching to store tab loads settings and renders ERP list
    windowMock.switchLicenseAdminTab('store');
    await new Promise(r => setTimeout(r, 10));
    assert.equal(storeSettingsCalls, 1);
    assert.equal(elements.webStoreDevice.value, WEB_ID);
    assert.equal(elements.licenseTabContent_store.classList.contains('hidden'), false);
    assert.equal(elements.webStoreChoice.value, 'HNC');
    assert.equal(elements.webStorePreview.textContent, 'Đang mở 2/2 tài khoản trên trang đăng nhập');
    assert.equal(elements.webStoreCountTotal.textContent, '2');
    assert.equal(elements.webStoreCountVisible.textContent, '2');
    assert.equal(elements.webStoreCountHidden.textContent, '0');
    assert.match(elements.webStoreAccountsList.innerHTML, /Thu ngân Hà Nội/);
    assert.match(elements.webStoreAccountsList.innerHTML, /hub-toggle-switch/);
    assert.equal(elements.webStoreSave.disabled, false);

    failPreviewOnce = true;
    elements.webStoreChoice.value = 'SGN';
    await windowMock.previewWebStoreChoice();
    assert.equal(elements.webStorePreview.textContent, 'Không thể tải danh sách tài khoản');
    assert.equal(elements.webStoreSave.disabled, true);

    await windowMock.previewWebStoreChoice();
    assert.equal(elements.webStorePreview.textContent, 'Đang mở 2/2 tài khoản trên trang đăng nhập');
    assert.equal(elements.webStoreSave.disabled, false);

    // Search filter + toggle off one account + bulk toggle
    elements.webStoreAccountSearch.value = 'Quản lý';
    windowMock.filterWebStoreAccountsList();
    assert.doesNotMatch(elements.webStoreAccountsList.innerHTML, /cashier_sgn/);
    assert.match(elements.webStoreAccountsList.innerHTML, /mgr_sgn/);

    windowMock.toggleWebStoreAccountVisibility({
        checked: false,
        getAttribute: () => 'mgr_sgn'
    });
    assert.equal(elements.webStoreCountVisible.textContent, '1');
    assert.equal(elements.webStoreCountHidden.textContent, '1');
    assert.match(elements.webStoreFeedback.textContent, /Chưa lưu|chưa lưu/i);

    elements.webStoreAccountSearch.value = '';
    windowMock.filterWebStoreAccountsList();
    assert.match(elements.webStoreAccountsList.innerHTML, /Đang đóng/);

    windowMock.setAllWebStoreAccountsVisible(false);
    assert.equal(elements.webStoreCountVisible.textContent, '0');
    assert.equal(elements.webStoreCountHidden.textContent, '2');

    windowMock.setAllWebStoreAccountsVisible(true);
    windowMock.toggleWebStoreAccountVisibility({
        checked: false,
        getAttribute: () => 'cashier_sgn'
    });

    await windowMock.saveWebStoreChoice();
    assert.deepEqual(savedCall, { id: WEB_ID, code: 'SGN', hiddenAccounts: ['cashier_sgn'] });
    assert.equal(elements.webStoreFeedback.textContent, `Đã lưu cấu hình vào Google Sheets cho ${WEB_ID}`);

    windowMock.closeSoftwareLicenseAdminModal();
    assert.equal(elements.licenseTabBtn_store.style.display, 'none');
    assert.equal(elements.licenseTabContent_store.classList.contains('hidden'), true);
    assert.equal(elements.webStorePreview.textContent, '');
    assert.equal(elements.webStoreFeedback.textContent, '');
    assert.equal(elements.webStoreAccountsList.innerHTML, '');

    // 3. Bundled accounts in getWebIdStoreSettings filters locally with zero extra RPC calls
    const listCallsBefore = storeAccountsListCalls;
    bundledAccounts = [
        { username: 'cashier_hnc', fullName: 'Thu ngân Hà Nội', role: 'staff', store: 'HNC' },
        { username: 'cashier_sgn', fullName: 'Thu ngân Sài Gòn', role: 'staff', store: 'SGN' }
    ];
    windowMock.openSoftwareLicenseAdminModal();
    windowMock.switchLicenseAdminTab('store');
    await new Promise(r => setTimeout(r, 10));
    assert.equal(elements.webStoreCountTotal.textContent, '1');
    assert.match(elements.webStoreAccountsList.innerHTML, /cashier_hnc/);
    elements.webStoreChoice.value = 'SGN';
    await windowMock.previewWebStoreChoice();
    assert.equal(elements.webStoreCountTotal.textContent, '1');
    assert.match(elements.webStoreAccountsList.innerHTML, /cashier_sgn/);
    assert.equal(storeAccountsListCalls, listCallsBefore);
    windowMock.closeSoftwareLicenseAdminModal();
});

function syncHarness(always = true) {
    const h = createHarness({ serverResult: { success: true, activated: true, expiry: '2099-01-01T00:00:00Z' } });
    const state = { always, scope: 'shop', request: '', completed: '' };
    const calls = [];
    h.runner.getExportSyncState = (id, token, receipt) => {
        calls.push(receipt ? 'ack' : 'check');
        if (receipt && receipt.request === state.request) state.completed = receipt.request;
        h.runner.successHandler({ ...state });
    };
    h.runner.downloadRequiredExport = id => {
        calls.push('download');
        assert.equal(id, WEB_ID);
        h.runner.successHandler([{ i: 'test' }]);
    };
    h.window.commitRequiredExport = async () => calls.push('commit');
    return { ...h, state, calls };
}

test('key validation gates startup on durable Export and skips duplicate login download', async () => {
    const { window, calls, options, storage } = syncHarness();
    assert.equal(await window.initializeQuickappActivation(), true);
    assert.deepEqual(calls, ['check', 'download', 'commit', 'ack']);
    assert.equal(storage.get('quickapp_web_id'), WEB_ID);
    options.token = 'session';
    assert.equal(await window.syncExportAfterLogin(), true);
    assert.equal(calls.filter(c => c === 'download').length, 1);
    assert.equal(options.interval, 60000);
});

test('manual command during download forces latest revision and failed write gets no ack', async () => {
    const { window, calls, options, state, storage } = syncHarness(false);
    assert.equal(await window.initializeQuickappActivation(), true);
    assert.deepEqual(calls, ['check']);
    options.token = 'session';
    state.request = '1';
    let tries = 0;
    window.commitRequiredExport = async () => {
        if (++tries === 1) throw Error('disk full');
        if (tries === 2) state.request = '2';
    };
    const login = window.syncExportAfterLogin();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.includes('ack'), false);
    assert.equal(storage.get('quickapp_export_pending:' + WEB_ID), 'shop');
    options.retryButton.onclick();
    assert.equal(await login, true);
    assert.equal(tries, 3);
    assert.equal(state.completed, '2');
    assert.equal(storage.has('quickapp_export_pending:' + WEB_ID), false);
    assert.equal(await window.syncExportAfterLogin(), false);
    assert.equal(tries, 3);
});

test('AI launcher follows admin settings and device polls without reloading Export', async () => {
    const {window:w,elements:e,runner,options,state,calls,storage}=syncHarness(false);
    e.agAiVisibility={style:{}};
    e.aiLauncherAdmin={hidden:true};
    e.cfgAiLauncherVisible={disabled:true};
    e.aiLauncherStatus={};
    state.aiVisible=false;
    await w.initializeQuickappActivation();
    assert.equal(e.agAiVisibility.style.display,'none');
    options.token='session';
    runner.configureExportSync=(token,action,value)=>{
        if (action==='aiSet') state.aiVisible=value;
        runner.successHandler({success:true,aiVisible:state.aiVisible});
    };
    await w.manageAiLauncher();
    assert.equal(e.aiLauncherAdmin.hidden,false);
    e.cfgAiLauncherVisible.checked=true;
    await w.manageAiLauncher(true);
    assert.equal(e.agAiVisibility.style.display,'contents');
    state.aiVisible=false;
    options.poll();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(e.agAiVisibility.style.display,'none');
    assert.equal(storage.get('quickapp_web_id'),WEB_ID);
    assert.equal(calls.includes('download'),false);
    runner.configureExportSync=()=>runner.failureHandler(new Error('forbidden'));
    await w.manageAiLauncher();
    assert.equal(e.aiLauncherAdmin.hidden,false);
    assert.equal(e.cfgAiLauncherVisible.disabled,true);
    assert.match(e.aiLauncherStatus.textContent,/Admin/);
});
