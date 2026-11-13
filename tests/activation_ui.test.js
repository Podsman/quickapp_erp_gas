const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_activation.html'), 'utf8');
const script = source.match(/<script>([\s\S]*?)<\/script>/)[1];
const DEVICE_ID = 'a'.repeat(64);

function createHarness(options = {}) {
    const listeners = {};
    const elements = {
        activationLayer: {
            style: {},
            addEventListener(name, handler) { this.keydownHandler = handler; },
            querySelectorAll() { return [elements.activationKey]; }
        },
        activationForm: { style: {}, addEventListener(name, handler) { this.submitHandler = handler; } },
        activationStatus: { dataset: {}, textContent: '' },
        activationDevice: { hidden: true },
        activationDeviceId: { textContent: '' },
        activationKey: { value: '', focus() { this.focused = true; }, getClientRects() { return [{}]; } },
        activationSubmit: { disabled: false },
        quickappActivationSettingsForm: { addEventListener(name, handler) { this.submitHandler = handler; } },
        quickappActivationKey: { value: '' },
        quickappActivationSubmit: { disabled: false },
        quickappActivationSettingsMessage: { dataset: {}, textContent: '' },
        quickappActivationStatus: { dataset: {}, textContent: '' },
        quickappActivationExpiry: { textContent: '' },
        quickappActivationDeviceId: { textContent: '' }
    };
    const window = {
        addEventListener(name, handler) { listeners[name] = handler; },
        location: { reload() { options.reloaded = true; } },
        quickappDesktop: options.desktop === false ? null : {
            async getDeviceFingerprint() { return DEVICE_ID; },
            async readActivationCache() { return options.cache || null; },
            async writeActivationCache(value) { options.savedCache = value; },
            async clearActivationCache() { options.clearedCache = true; }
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
    runner[options.serverMethod || 'getQuickappActivationStatus'] = () => {
        if (options.serverError) runner.failureHandler(options.serverError);
        else runner.successHandler(options.serverResult || { success: true, activated: false });
    };
    runner.activateQuickapp = (...args) => {
        options.activationArguments = args;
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
        document: { getElementById: id => elements[id] || null },
        navigator: { clipboard: { async writeText(value) { options.copiedValue = value; } } },
        google,
        console,
        Date,
        Number,
        setTimeout,
        clearTimeout
    });
    return { window, elements, listeners, options };
}

test('browser-only activation fails closed and directs users to QuickApp Desktop', async () => {
    const { window, elements } = createHarness({ desktop: false });
    assert.equal(await window.initializeQuickappActivation(), false);
    assert.equal(elements.activationLayer.style.display, 'flex');
    assert.equal(elements.activationForm.style.display, 'grid');
    assert.match(elements.activationStatus.textContent, /QuickApp Desktop/);
    assert.equal(elements.activationKey.focused, true);
});

test('initial and settings activation screens ask for a key and expose the device status panel', () => {
    const root = path.join(__dirname, '..');
    const activationMarkup = fs.readFileSync(path.join(root, 'view_activation.html'), 'utf8');
    const settingsMarkup = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');
    assert.match(activationMarkup, /id="activationKey"/);
    assert.doesNotMatch(activationMarkup, /activationUsername|Tài khoản QuickApp/);
    assert.match(activationMarkup, /id="activationDeviceId"/);
    assert.match(settingsMarkup, /id="tabBtn-activation"/);
    assert.match(settingsMarkup, /id="quickappActivationSettingsForm"/);
    assert.match(settingsMarkup, /id="quickappActivationDeviceId"/);
});

test('online server activation is cached and allows startup', async () => {
    const result = {
        success: true,
        activated: true,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements } = createHarness({ serverResult: result });
    assert.equal(await window.initializeQuickappActivation(), true, elements.activationStatus.textContent);
    assert.equal(window.quickappDeviceFingerprint, DEVICE_ID);
    assert.equal(window.quickappDeviceWebId, `WEB-${'a'.repeat(16)}`);
    assert.equal(elements.activationDeviceId.textContent, window.quickappDeviceWebId);
    assert.equal(elements.quickappActivationDeviceId.textContent, window.quickappDeviceWebId);
    assert.equal(elements.activationLayer.style.display, 'none');
});

test('temporary server failure uses only an unexpired cache matching this device', async () => {
    const cache = {
        version: 1,
        deviceId: DEVICE_ID,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements } = createHarness({ serverError: new Error('offline'), cache });
    assert.equal(await window.initializeQuickappActivation(), true);
    assert.equal(elements.activationLayer.style.display, 'none');
});

test('expired or different-device cache cannot bypass an unavailable server', async () => {
    for (const cache of [
        {
            version: 1,
            deviceId: DEVICE_ID,
            expiry: '2000-01-01T00:00:00.000Z',
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        },
        {
            version: 1,
            deviceId: 'b'.repeat(64),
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
        deviceId: DEVICE_ID,
        expiry: '2099-12-31T16:59:59.000Z',
        serverCheckedAt: '2026-11-12T00:00:00.000Z'
    };
    const { window, elements } = createHarness({
        serverResult: { success: true, activated: false, requiresActivation: true, message: 'Key revoked' },
        cache
    });
    assert.equal(await window.initializeQuickappActivation(), false);
    assert.equal(elements.activationStatus.textContent, 'Key revoked');
    assert.equal(elements.activationLayer.style.display, 'flex');
});

test('key-only activation sends the automatic hardware ID and saves an offline cache', async () => {
    const { window, elements, listeners, options } = createHarness();
    listeners.DOMContentLoaded();
    elements.activationKey.value = ' xpro-e300613ffa1046bc ';

    await elements.activationForm.submitHandler({ preventDefault() {} });

    assert.deepEqual(options.activationArguments, ['XPRO-E300613FFA1046BC', DEVICE_ID]);
    assert.equal(options.savedCache.deviceId, DEVICE_ID);
    assert.equal(options.savedCache.expiry, '2099-12-31T16:59:59.000Z');
    assert.equal(Object.prototype.hasOwnProperty.call(options.savedCache, 'username'), false);
    assert.equal(options.reloaded, true);
    assert.equal(window.quickappDeviceWebId, `WEB-${'a'.repeat(16)}`);
});

test('settings activation displays current device status and accepts only a key', async () => {
    const { window, elements, listeners, options } = createHarness({
        serverResult: {
            success: true,
            activated: true,
            expiry: '2099-12-31T16:59:59.000Z',
            serverCheckedAt: '2026-11-12T00:00:00.000Z'
        }
    });
    listeners.DOMContentLoaded();
    assert.equal(await window.refreshQuickappActivationSettings(), true);
    assert.equal(elements.quickappActivationStatus.textContent, 'Đang hoạt động');
    assert.equal(elements.quickappActivationExpiry.textContent, '31/12/2099');
    assert.equal(elements.quickappActivationDeviceId.textContent, `WEB-${'a'.repeat(16)}`);

    elements.quickappActivationKey.value = 'XPRO-SETTINGS-KEY';
    await elements.quickappActivationSettingsForm.submitHandler({ preventDefault() {} });

    assert.deepEqual(options.activationArguments, ['XPRO-SETTINGS-KEY', DEVICE_ID]);
    assert.equal(elements.quickappActivationStatus.textContent, 'Đang hoạt động');
    assert.equal(elements.quickappActivationDeviceId.textContent, `WEB-${'a'.repeat(16)}`);
    assert.equal(options.reloaded, undefined);
    assert.equal(window.quickappDeviceFingerprint, DEVICE_ID);
});
