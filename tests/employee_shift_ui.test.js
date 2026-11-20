const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createShiftUiHarness() {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_employee.html'), 'utf8');
    assert.match(source, /window\.setEmployeeShift = setEmployeeShift;/);
    assert.doesNotMatch(source, /window\.cycleEmployeeShift\s*=/);
    const start = source.indexOf('// 18.3 TAB 2: LẤY LỊCH PHÂN CA TỪ GOOGLE SHEETS');
    const end = source.indexOf('// 18.4 TAB 3:', start);
    assert.notEqual(start, -1, 'shift schedule implementation should exist');
    assert.notEqual(end, -1, 'shift schedule implementation should have a bounded section');

    const elements = new Map();
    const getElementById = id => {
        if (!elements.has(id)) elements.set(id, { innerHTML: '', innerText: '', value: '', disabled: false });
        return elements.get(id);
    };
    const toasts = [];
    let response;
    let nextLoadResult = null;
    let savedChanges = null;
    const runner = {
        withSuccessHandler(handler) { this.success = handler; return this; },
        withFailureHandler(handler) { this.failure = handler; return this; },
        getEmployeeShiftSchedule(_token, weekStart) {
            this.requestedWeek = weekStart;
            this.success(nextLoadResult || { success: true, message: 'Loaded', data: response(weekStart) });
            nextLoadResult = null;
        },
        saveEmployeeShiftSchedule(_token, changes) {
            savedChanges = changes;
            this.success({ success: true, message: 'Saved' });
        }
    };
    const context = {
        Date,
        Math,
        Object,
        String,
        Set,
        sessionStorage: { getItem: (k) => k === 'purchaseSession' ? 'valid-session' : null },
        window: {},
        document: { getElementById },
        google: { script: { run: runner } },
        showToast(message, kind) { toasts.push({ message, kind }); }
    };
    vm.createContext(context);
    vm.runInContext(`
        let currentShiftWeekOffset = 0;
        let employeeShiftCatalog = [];
        let employeeShiftEmployees = [];
        let employeeShiftValues = Object.create(null);
        let employeeShiftOriginalValues = Object.create(null);
        let employeeShiftDirty = Object.create(null);
        let employeeShiftLoadedWeek = '';
        let employeeShiftAvailableDates = [];
        let employeeShiftRequestId = 0;
        let employeeShiftLoading = false;
        let employeeShiftSaving = false;
    ` + source.slice(start, end), context);

    const dates = Array.from(context.getShiftWeekDates(0));
    response = weekStart => {
        const dateKeys = Array.from({ length: 7 }, (_, index) => {
            const date = new Date(`${weekStart}T12:00:00Z`);
            date.setUTCDate(date.getUTCDate() + index);
            return date.toISOString().slice(0, 10);
        });
        return {
            weekStart,
            dates: dateKeys,
            dateColumns: dateKeys.map((key, index) => ({ key, column: index + 2 })),
            catalog: [
                { value: '6.00-14.00', shiftCode: 'S1', hours: 8, isOff: false },
                { value: '22.00-6.30', shiftCode: 'NS1', hours: 8.5, isOff: false },
                { value: 'OFF', shiftCode: 'O', hours: 0, isOff: true }
            ],
            stores: [
                { code: 'RGSTBP', name: 'Hanoi Centre' },
                { code: 'RGSHN', name: 'Syrena' }
            ],
            defaultStore: 'RGSTBP',
            employees: [{
                employeeId: 'AN005747',
                fullName: 'Nguyen Thi Xuan',
                title: 'Supervisor',
                store: 'RGSTBP',
                allowedStores: 'RGSTBP',
                shifts: { [dateKeys[0]]: '6.00-14.00' }
            }, {
                employeeId: 'AN005749',
                fullName: 'Nguyen Thi Y',
                title: 'Staff',
                store: 'RGSHN',
                allowedStores: 'RGSHN',
                shifts: {}
            }]
        };
    };
    return {
        context,
        elements,
        runner,
        dates,
        toasts,
        getSavedChanges: () => savedChanges,
        failNextLoad(result) { nextLoadResult = result; }
    };
}

test('shift UI renders the Sheet catalog, marks edits, and waits for save confirmation', () => {
    const harness = createShiftUiHarness();
    const { context, elements, dates, getSavedChanges } = harness;
    context.renderShiftScheduleMatrix(true);

    const modalSource = fs.readFileSync(path.join(__dirname, '..', 'modal_employee.html'), 'utf8');
    const matrix = elements.get('shiftWorkspaceMatrixBody').innerHTML;
    assert.doesNotMatch(modalSource, /id="shiftCatalogLegend"/);
    assert.match(matrix, /Nguyen Thi Xuan/);
    assert.doesNotMatch(matrix, /Nguyen Thi Y/);
    assert.match(matrix, /6\.00-14\.00 · S1/);
    assert.match(matrix, /22\.00-6\.30 · NS1/);
    assert.match(elements.get('shiftCurrentWeekLabel').innerHTML, /Tuần:/);
    assert.equal(elements.get('shiftStoreFilter').value, 'RGSTBP');
    assert.equal(elements.get('shiftStoreFilter').disabled, false);
    assert.match(elements.get('mobEmpShiftRows').innerHTML, /Nguyen Thi Xuan/);
    assert.doesNotMatch(elements.get('mobEmpShiftRows').innerHTML, /Nguyen Thi Y/);
    assert.equal(elements.get('mobEmpShiftStoreFilter').value, 'RGSTBP');
    assert.match(elements.get('mobEmpShiftWeekLabel').textContent, /Tuần:/);

    context.setMobileEmployeeShiftStore('RGSHN');
    assert.match(elements.get('shiftWorkspaceMatrixBody').innerHTML, /Nguyen Thi Y/);
    assert.doesNotMatch(elements.get('shiftWorkspaceMatrixBody').innerHTML, /Nguyen Thi Xuan/);
    assert.match(elements.get('mobEmpShiftRows').innerHTML, /Nguyen Thi Y/);
    assert.doesNotMatch(elements.get('mobEmpShiftRows').innerHTML, /Nguyen Thi Xuan/);
    context.setMobileEmployeeShiftStore('RGSTBP');

    context.setEmployeeShift('AN005747', dates[0].dateKey, '22.00-6.30');
    context.saveShiftScheduleToStorage();
    assert.equal(getSavedChanges().length, 1);
    assert.equal(getSavedChanges()[0].timeShift, '22.00-6.30');
    assert.match(elements.get('shiftWeeklySummaryBar').innerHTML, /Đã đồng bộ Sheet/);

    context.autoScheduleWeeklyShifts();
    assert.match(elements.get('shiftWeeklySummaryBar').innerHTML, /Chưa lưu:/);
    assert.ok(harness.toasts.some(toast => /đề xuất xoay ca/.test(toast.message)));
    assert.equal(getSavedChanges().length, 1, 'auto-schedule must not write implicitly');
});

test('shift UI reloads on week navigation and shows sheet errors explicitly', () => {
    const harness = createShiftUiHarness();
    const { context, elements, runner, failNextLoad } = harness;
    context.renderShiftScheduleMatrix(true);
    const firstWeek = runner.requestedWeek;
    context.navigateShiftWeek(1);
    assert.notEqual(runner.requestedWeek, firstWeek);
    assert.match(elements.get('shiftWorkspaceMatrixBody').innerHTML, /Nguyen Thi Xuan/);

    failNextLoad({ success: false, code: 'SCHEMA_MISMATCH', message: 'Roster header is invalid.' });
    context.renderShiftScheduleMatrix(true);
    assert.match(elements.get('shiftWorkspaceMatrixBody').innerHTML, /Roster header is invalid/);
});

function createEmployeeSaveHarness(role) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_employee.html'), 'utf8');
    const start = source.indexOf('function saveEmployeeFormData(tabScope, sourceButton) {');
    const end = source.indexOf('function deleteEmployeePrompt(', start);
    assert.notEqual(start, -1, 'employee save implementation should exist');
    assert.notEqual(end, -1, 'employee save implementation should have a bounded section');

    const values = {
        formEmpUsername: 'newstaff',
        formEmpFullName: 'New Staff',
        formEmpWorkStatus: 'Đang làm việc',
        formEmpAccountStatus: 'Đang sử dụng'
    };
    const allStoreCheckbox = { checked: true };
    const storeCheckboxes = [{ value: 'S01' }, { value: 'S02' }];
    const toasts = [];
    let savedData;
    const runner = {
        withSuccessHandler(handler) { this.success = handler; return this; },
        withFailureHandler(handler) { this.failure = handler; return this; },
        saveEmployeeFullData(data) {
            savedData = data;
            if (this.success) this.success({ success: true, message: 'Saved' });
        }
    };
    const context = {
        document: {
            getElementById(id) {
                if (id === 'chkStore-ALL') return allStoreCheckbox;
                return { value: values[id] || '' };
            },
            querySelector(selector) {
                if (selector.startsWith('input[name="formEmpRole"]')) return { value: role };
                return { value: '' };
            },
            querySelectorAll(selector) {
                return selector === '.store-item-chk:checked' ? storeCheckboxes : [];
            }
        },
        window: { currentUser: 'admin' },
        google: { script: { run: runner } },
        isStrictAdmin() { return true; },
        getEmployeeShiftAuthToken() { return 'valid-token'; },
        showToast(message, type) { toasts.push({ message, type }); },
        closeEmployeeEditModal() {},
        loadEmployeesState() {}
    };
    vm.createContext(context);
    vm.runInContext(source.slice(start, end), context);
    context.saveEmployeeFormData();
    return { allStoreCheckbox, savedData, toasts };
}

test('employee form converts ALL to explicit branches for non-admin roles', () => {
    const { allStoreCheckbox, savedData, toasts } = createEmployeeSaveHarness('staff');
    assert.equal(allStoreCheckbox.checked, false);
    assert.equal(savedData.store, 'S01');
    assert.equal(savedData.allowedStores, 'S01,S02');
    assert.ok(toasts.some(toast => toast.type === 'success' && toast.message.includes('ALL chỉ dành cho Admin')));
});

test('employee form preserves ALL for admin roles', () => {
    const { allStoreCheckbox, savedData } = createEmployeeSaveHarness('admin');
    assert.equal(allStoreCheckbox.checked, true);
    assert.equal(savedData.store, 'ALL');
    assert.equal(savedData.allowedStores, 'ALL');
});
