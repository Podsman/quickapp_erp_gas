const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function createSaveHarness() {
    const source = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const markup = fs.readFileSync(path.join(root, 'modal_settings.html'), 'utf8');
    assert.match(markup, /id="btnSaveAllSettings" onclick="saveAllSettingsMinhQuang\(\)"/);
    const start = source.indexOf('let isSavingAllSettingsMinhQuang = false;');
    const endMarker = 'window.saveAllSettingsMinhQuang = saveAllSettingsMinhQuang;';
    const end = source.indexOf(endMarker, start);
    assert.notEqual(start, -1, 'settings save state should exist');
    assert.notEqual(end, -1, 'settings save function should be exposed');

    const attributes = new Map();
    const button = {
        disabled: false,
        innerHTML: '<i class="fa-solid fa-floppy-disk"></i> Save settings',
        setAttribute(name, value) {
            attributes.set(name, value);
        },
        removeAttribute(name) {
            attributes.delete(name);
        }
    };
    const serverCalls = [];
    const closedModals = [];
    const sandbox = {
        document: {
            getElementById(id) {
                return id === 'btnSaveAllSettings' ? button : null;
            }
        },
        window: {},
        localStorage: { setItem() {} },
        sessionStorage: { getItem() { return 'test-session'; } },
        google: {
            script: {
                run: {
                    withSuccessHandler(handler) {
                        this.successHandler = handler;
                        return this;
                    },
                    withFailureHandler(handler) {
                        this.failureHandler = handler;
                        return this;
                    },
                    saveSystemConfig(config, token) {
                        serverCalls.push({ config, token });
                    }
                }
            }
        },
        i18n: { t: key => key },
        logAuditEvent() {},
        showToast() {},
        closeCurrentSettingsModalAndReturnHub() {
            closedModals.push(true);
        },
        console: { error() {} }
    };
    vm.runInNewContext(source.slice(start, end + endMarker.length), sandbox);
    return {
        save: sandbox.window.saveAllSettingsMinhQuang,
        button,
        attributes,
        serverCalls,
        closedModals,
        server: sandbox.google.script.run
    };
}

test('system settings save disables repeat submissions and restores the button after failure', () => {
    const { save, button, attributes, serverCalls, server } = createSaveHarness();
    const originalButtonHtml = button.innerHTML;

    save();
    save();

    assert.equal(serverCalls.length, 1);
    assert.equal(button.disabled, true);
    assert.equal(attributes.get('aria-busy'), 'true');
    assert.match(button.innerHTML, /fa-spinner fa-spin/);

    server.successHandler({ success: false, message: 'Save rejected' });

    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, originalButtonHtml);
    assert.equal(attributes.has('aria-busy'), false);

    save();
    assert.equal(serverCalls.length, 2, 'saving can be retried after a failed request');

    server.failureHandler(new Error('Network error'));
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, originalButtonHtml);
    assert.equal(attributes.has('aria-busy'), false);
});

test('system settings save restores the button after success before returning to the hub', () => {
    const { save, button, attributes, server, closedModals } = createSaveHarness();
    const originalButtonHtml = button.innerHTML;

    save();
    server.successHandler({ success: true });

    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, originalButtonHtml);
    assert.equal(attributes.has('aria-busy'), false);
    assert.equal(closedModals.length, 1);
});

test('system settings save restores the button when the server API is unavailable', () => {
    const { save, button, attributes, server } = createSaveHarness();
    const originalButtonHtml = button.innerHTML;
    server.saveSystemConfig = undefined;

    save();

    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, originalButtonHtml);
    assert.equal(attributes.has('aria-busy'), false);
});

function createPasswordHarness() {
    const source = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const start = source.indexOf('function savePasswordJS() {');
    const endMarker = 'window.savePasswordJS = savePasswordJS;';
    const end = source.indexOf(endMarker, start);
    assert.notEqual(start, -1, 'password save handler should exist');
    assert.notEqual(end, -1, 'password save handler should be exposed');

    const fields = {
        cfgCurrentPassword: { value: 'old-password' },
        cfgNewPassword: { value: 'new-password' },
        cfgConfirmPassword: { value: 'new-password' }
    };
    const button = {
        disabled: false,
        innerHTML: '<i class="fa-solid fa-key"></i> Save password',
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; },
        getAttribute(name) { return this.attributes[name] || null; },
        removeAttribute(name) { delete this.attributes[name]; }
    };
    const calls = [];
    const runner = {
        withSuccessHandler(handler) {
            this.successHandler = handler;
            return this;
        },
        withFailureHandler(handler) {
            this.failureHandler = handler;
            return this;
        },
        changePassword(...args) {
            calls.push(args);
        }
    };
    const toasts = [];
    const actionFeedback = {
        begin(target, options) {
            if (target.disabled) return null;
            const originalHtml = target.innerHTML;
            target.disabled = true;
            target.setAttribute('aria-busy', 'true');
            target.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${options.label}`;
            return () => {
                target.disabled = false;
                target.removeAttribute('aria-busy');
                target.innerHTML = originalHtml;
            };
        }
    };
    const sandbox = {
        document: {
            getElementById(id) {
                return fields[id] || (id === 'btnSavePassword' ? button : null);
            }
        },
        window: { currentUser: 'admin', ActionFeedback: actionFeedback },
        sessionStorage: { getItem: () => 'session-token' },
        localStorage: { getItem: () => null },
        google: { script: { run: runner } },
        showToast(message, type) { toasts.push({ message, type }); },
        console: { error() {} }
    };
    vm.runInNewContext(source.slice(start, end + endMarker.length), sandbox);
    return {
        save: sandbox.window.savePasswordJS,
        fields,
        button,
        calls,
        runner,
        toasts
    };
}

test('password settings validate inputs and show a busy state until the server responds', () => {
    const { save, fields, button, calls, runner, toasts } = createPasswordHarness();
    const originalButtonHtml = button.innerHTML;

    fields.cfgConfirmPassword.value = 'does-not-match';
    save();
    assert.equal(calls.length, 0);
    assert.equal(toasts.at(-1).type, 'error');

    fields.cfgConfirmPassword.value = fields.cfgNewPassword.value;
    save();
    save();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], ['admin', 'old-password', 'new-password', 'session-token']);
    assert.equal(button.disabled, true);
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.match(button.innerHTML, /fa-spinner fa-spin/);

    runner.successHandler({ success: true, message: 'Password changed' });
    assert.equal(button.disabled, false);
    assert.equal(button.innerHTML, originalButtonHtml);
    assert.equal(button.getAttribute('aria-busy'), null);
    assert.equal(fields.cfgCurrentPassword.value, '');
    assert.equal(fields.cfgNewPassword.value, '');
    assert.equal(fields.cfgConfirmPassword.value, '');
});

test('Google Sheets sync locks both sync actions and restores them when the operation completes', () => {
    const source = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const start = source.indexOf('function runGSheetsSyncNow(type) {');
    const endMarker = 'function addGSheetSyncLog(entry) {';
    const end = source.indexOf(endMarker, start);
    assert.notEqual(start, -1, 'Google Sheets sync handler should exist');
    assert.notEqual(end, -1, 'Google Sheets sync handler boundary should exist');

    const mainButton = { disabled: false, innerHTML: 'Sync all' };
    const productsButton = { disabled: false, innerHTML: 'Sync products' };
    const buttons = {
        btnGSheetsSyncMain: mainButton,
        btnGSheetsSyncProducts: productsButton,
        gsheetsSyncProgressBox: { style: {} },
        gsheetsSyncProgressBar: { style: {} },
        gsheetsSyncProgressPercent: { innerText: '' },
        gsheetsSyncProgressLabel: { innerHTML: '' },
        gsheetLastSyncTimeDisplay: { innerText: '' }
    };
    const active = new Set();
    const pendingSyncs = [];
    const pendingTimers = [];
    const actionFeedback = {
        begin(target, options) {
            const controls = options.buttons;
            if (controls.some(button => button.disabled) || active.has(options.key)) return null;
            const snapshots = controls.map(button => ({
                button,
                disabled: button.disabled,
                html: button.innerHTML
            }));
            active.add(options.key);
            snapshots.forEach(({ button }) => {
                button.disabled = true;
                if (button === target) button.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${options.label}`;
            });
            return () => {
                snapshots.forEach(snapshot => {
                    snapshot.button.disabled = snapshot.disabled;
                    snapshot.button.innerHTML = snapshot.html;
                });
                active.delete(options.key);
            };
        }
    };
    const sandbox = {
        window: { ActionFeedback: actionFeedback },
        document: { getElementById: id => buttons[id] || null },
        clearAndReloadMasterData(callback) { pendingSyncs.push(callback); },
        addGSheetSyncLog() {},
        renderGSheetsSyncLogs() {},
        logAuditEvent() {},
        updateHubProductCounts() {},
        showToast() {},
        setTimeout(callback) {
            pendingTimers.push(callback);
        },
        Date,
        Number
    };
    const handlerEnd = source.lastIndexOf('}', end);
    vm.runInNewContext(
        source.slice(start, handlerEnd + 1) + '\nwindow.runGSheetsSyncNow = runGSheetsSyncNow;',
        sandbox
    );

    sandbox.window.runGSheetsSyncNow('all');
    sandbox.window.runGSheetsSyncNow('PRODUCTS_ONLY');
    assert.equal(pendingSyncs.length, 1);
    assert.equal(mainButton.disabled, true);
    assert.equal(productsButton.disabled, true);
    assert.match(mainButton.innerHTML, /fa-spinner fa-spin/);
    assert.equal(productsButton.innerHTML, 'Sync products');

    pendingSyncs[0](true, 4);
    assert.equal(mainButton.disabled, true);
    assert.equal(pendingTimers.length, 1);
    pendingTimers[0]();
    assert.equal(mainButton.disabled, false);
    assert.equal(productsButton.disabled, false);
    assert.equal(mainButton.innerHTML, 'Sync all');
});

test('POS PIN settings save reads the PIN field shown in the settings form', () => {
    const source = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const start = source.indexOf('function savePosSecurityPin() {');
    const endMarker = 'window.savePosSecurityPin = savePosSecurityPin;';
    const end = source.indexOf(endMarker, start);
    const saved = new Map();
    const input = { value: '1234' };
    const sandbox = {
        window: {},
        document: { getElementById: id => id === 'cfgPosPin' ? input : null },
        localStorage: { setItem(key, value) { saved.set(key, value); } },
        showToast() {}
    };
    vm.runInNewContext(source.slice(start, end + endMarker.length), sandbox);

    sandbox.window.savePosSecurityPin();

    assert.equal(saved.get('rpos_manager_pin'), '1234');
    assert.equal(sandbox.window.POS_SECURITY_PIN, '1234');
});

test('all js_*.html partial scripts compile cleanly without syntax or spaced-tag formatter corruption', () => {
    const jsHtmlFiles = fs.readdirSync(root).filter(file => /^js_.*\.html$/i.test(file));
    assert.ok(jsHtmlFiles.includes('js_module_settings.html'));

    for (const file of jsHtmlFiles) {
        const html = fs.readFileSync(path.join(root, file), 'utf8');
        const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
        assert.ok(scriptMatches.length > 0, `${file} should contain at least one <script> block`);
        scriptMatches.forEach((match, index) => {
            assert.doesNotThrow(
                () => new vm.Script(match[1], { filename: `${file}#script${index + 1}` }),
                `${file} script block #${index + 1} must compile without SyntaxError`
            );
        });
    }

    const settingsSource = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    assert.equal(/<\/div\s+>/i.test(settingsSource), false, 'js_module_settings.html must not contain spaced </div > tags');
    assert.equal(/<\s+div\b/i.test(settingsSource), false, 'js_module_settings.html must not contain spaced < div tags');
});
