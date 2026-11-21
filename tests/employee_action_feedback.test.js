const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const employeeSource = fs.readFileSync(path.join(root, 'js_module_employee.html'), 'utf8');
const employeeMarkup = fs.readFileSync(path.join(root, 'modal_employee.html'), 'utf8');
const feedbackSource = fs.readFileSync(path.join(root, 'js_module_action_feedback.html'), 'utf8');
const feedbackScript = [...feedbackSource.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)][0][1];

function createButton(id, html = '<i class="fa-solid fa-floppy-disk"></i> Save') {
    const attributes = {};
    const children = [];
    const button = {
        id,
        disabled: false,
        children,
        set innerHTML(value) {
            this.html = value;
            children.length = 0;
        },
        get innerHTML() { return this.html; },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
        setAttribute(name, value) { attributes[name] = String(value); },
        removeAttribute(name) { delete attributes[name]; },
        replaceChildren() { children.length = 0; },
        appendChild(child) { children.push(child); }
    };
    button.innerHTML = html;
    return button;
}

function createFeedback(buttons) {
    const byId = new Map(buttons.map(button => [button.id, button]));
    const context = {
        window: {},
        document: {
            getElementById(id) { return byId.get(id) || null; },
            createElement(tagName) {
                return {
                    tagName,
                    setAttribute(name, value) { this[name] = value; }
                };
            },
            createTextNode(value) { return { textContent: value }; }
        }
    };
    vm.runInNewContext(feedbackScript, context);
    return context.window.ActionFeedback;
}

function extractFunction(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.notEqual(start, -1, `Missing function: ${startMarker}`);
    assert.notEqual(end, -1, `Missing function boundary: ${endMarker}`);
    return source.slice(start, end);
}

test('employee security password actions lock every save entry point and restore after the request', () => {
    const headerButton = createButton('secSaveSettingsHeaderBtn');
    const footerButton = createButton('secSaveSettingsFooterBtn');
    const submitButton = createButton('secUpdatePasswordBtn');
    const feedback = createFeedback([headerButton, footerButton, submitButton]);
    const fields = {
        secCurrentPass: { value: 'old-password' },
        secNewPass: { value: 'new-password' },
        secConfirmPass: { value: 'new-password' }
    };
    const calls = [];
    const toasts = [];
    const runner = {
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        changePassword(...args) { calls.push(args); }
    };
    const sandbox = {
        window: { currentUser: 'admin', ActionFeedback: feedback },
        document: {
            getElementById(id) {
                return fields[id] || [headerButton, footerButton, submitButton].find(button => button.id === id) || null;
            }
        },
        sessionStorage: { getItem: () => 'session-token' },
        google: { script: { run: runner } },
        checkSecPassStrength() {},
        showToast(message, type) { toasts.push({ message, type }); }
    };
    vm.runInNewContext(
        extractFunction(employeeSource, 'function handleSecurityPassSubmit(e, sourceButton) {', 'function savePosPinSettings()'),
        sandbox
    );

    const submitEvent = { preventDefault() {}, submitter: submitButton };
    sandbox.handleSecurityPassSubmit(submitEvent);
    sandbox.handleSecurityPassSubmit(submitEvent);

    assert.equal(calls.length, 1);
    assert.equal(submitButton.disabled, true);
    assert.equal(submitButton.children[0].className, 'fa-solid fa-spinner fa-spin');
    assert.equal(headerButton.disabled, true);
    assert.equal(footerButton.disabled, true);

    runner.successHandler({ success: true, message: 'Password changed' });

    for (const button of [headerButton, footerButton, submitButton]) {
        assert.equal(button.disabled, false);
        assert.equal(button.getAttribute('aria-busy'), null);
    }
    assert.equal(fields.secCurrentPass.value, '');
    assert.equal(fields.secNewPass.value, '');
    assert.equal(fields.secConfirmPass.value, '');
    assert.equal(toasts.at(-1).type, 'success');

    fields.secCurrentPass.value = 'old-password';
    fields.secNewPass.value = 'new-password';
    fields.secConfirmPass.value = 'new-password';
    sandbox.handleSecurityPassSubmit(submitEvent);
    runner.failureHandler(new Error('Network error'));
    for (const button of [headerButton, footerButton, submitButton]) {
        assert.equal(button.disabled, false);
        assert.equal(button.getAttribute('aria-busy'), null);
    }
    assert.equal(toasts.at(-1).type, 'error');
});

test('employee account lock action disables its button until the server responds', () => {
    const deleteButton = createButton('deleteEmployee');
    const feedback = createFeedback([deleteButton]);
    const calls = [];
    const toasts = [];
    const reloads = [];
    const runner = {
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        deleteEmployeeData(...args) { calls.push(args); }
    };
    const sandbox = {
        window: { currentUser: 'admin', ActionFeedback: feedback },
        isStrictAdmin: () => true,
        confirm: () => true,
        sessionStorage: { getItem: () => 'session-token' },
        google: { script: { run: runner } },
        showToast(message, type) { toasts.push({ message, type }); },
        loadEmployeesState(forceServer) { reloads.push(forceServer); }
    };
    vm.runInNewContext(
        extractFunction(employeeSource, 'function deleteEmployeePrompt(empId, fullName, sourceButton) {', '// 10.5 CÔNG TẮC'),
        sandbox
    );

    sandbox.deleteEmployeePrompt('NV000001', 'Nguyễn An', deleteButton);

    assert.equal(calls.length, 1);
    assert.equal(deleteButton.disabled, true);
    assert.equal(deleteButton.children[0].className, 'fa-solid fa-spinner fa-spin');

    runner.successHandler({ success: true, message: 'Locked' });

    assert.equal(deleteButton.disabled, false);
    assert.equal(deleteButton.getAttribute('aria-busy'), null);
    assert.deepEqual(reloads, [true]);
    assert.equal(toasts.at(-1).type, 'success');
});

test('employee database sync restores its button on failure and success', () => {
    const syncButton = createButton('syncEmployeeDatabase');
    const feedback = createFeedback([syncButton]);
    const calls = [];
    const toasts = [];
    const reloads = [];
    const runner = {
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        syncStandardEmployeeConfigToSheet(token) { calls.push(token); }
    };
    const sandbox = {
        window: { ActionFeedback: feedback },
        sessionStorage: { getItem: () => 'session-token' },
        google: { script: { run: runner } },
        showToast(message, type) { toasts.push({ message, type }); },
        loadEmployeesState(forceServer) { reloads.push(forceServer); },
        console: { error() {} }
    };
    vm.runInNewContext(
        extractFunction(employeeSource, 'function syncStandardConfigToSheetDirect(sourceButton) {', '// 14. ĐỒNG BỘ DOANH SỐ'),
        sandbox
    );

    sandbox.syncStandardConfigToSheetDirect(syncButton);
    assert.equal(syncButton.disabled, true);
    assert.equal(syncButton.children[0].className, 'fa-solid fa-spinner fa-spin');
    runner.successHandler({ success: false, message: 'Rejected' });
    assert.equal(syncButton.disabled, false);

    sandbox.syncStandardConfigToSheetDirect(syncButton);
    runner.successHandler({ success: true, message: 'Saved' });

    assert.deepEqual(calls, ['session-token', 'session-token']);
    assert.deepEqual(reloads, [true]);
    assert.equal(syncButton.disabled, false);
    assert.equal(toasts.at(-1).type, 'success');
});

test('employee payroll sync locks both sync buttons and restores them on response', () => {
    const mainButton = createButton('payrollSyncMain');
    const salesButton = createButton('payrollSyncSales');
    const feedback = createFeedback([mainButton, salesButton]);
    const calls = [];
    const rendered = [];
    const runner = {
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        getPayrollSummaryData(...args) { calls.push(args); }
    };
    const sandbox = {
        window: { ActionFeedback: feedback },
        document: {
            getElementById(id) { return id === 'payrollMonthDisplay' ? { innerHTML: '' } : null; },
            querySelectorAll(selector) {
                return selector === '.employee-payroll-sync-button' ? [mainButton, salesButton] : [];
            }
        },
        google: { script: { run: runner } },
        getEmployeeShiftAuthToken: () => 'session-token',
        showToast() {},
        renderPayrollUI(data) { rendered.push(data); }
    };
    vm.runInNewContext(
        extractFunction(employeeSource, 'function fetchPayrollData(sourceButton) {', 'function calculateMappedPayrollData()'),
        sandbox
    );
    vm.runInNewContext(
        extractFunction(employeeSource, 'function syncPayrollFromERP(sourceButton) {', '// 15. XUẤT BẢNG LƯƠNG'),
        sandbox
    );
    sandbox.currentPayrollMonth = '2026-11';

    sandbox.syncPayrollFromERP(mainButton);

    assert.deepEqual(calls, [['session-token', '2026-11']]);
    assert.equal(mainButton.disabled, true);
    assert.equal(salesButton.disabled, true);
    assert.equal(mainButton.children[0].className, 'fa-solid fa-spinner fa-spin');

    const response = { success: true, items: [] };
    runner.successHandler(response);

    assert.equal(mainButton.disabled, false);
    assert.equal(salesButton.disabled, false);
    assert.deepEqual(rendered, [response]);
});

test('employee form save buttons share a duplicate-submit lock', () => {
    const saveButtons = employeeMarkup.match(/class="employee-form-save-button\b/g) || [];
    assert.equal(saveButtons.length, 7);
    assert.match(employeeSource, /key: 'employee-save',\s*buttons: formSaveButtons,\s*busyButtons: \[sourceButton\]/);
});
