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
        if (!elements.has(id)) elements.set(id, { innerHTML: '', innerText: '', value: '' });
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
        token: 'valid-session',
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
            employees: [{
                employeeId: 'AN005747',
                fullName: 'Nguyen Thi Xuan',
                title: 'Supervisor',
                store: 'RGSTBP',
                allowedStores: 'RGSTBP',
                shifts: { [dateKeys[0]]: '6.00-14.00' }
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

    const matrix = elements.get('shiftWorkspaceMatrixBody').innerHTML;
    assert.match(matrix, /Nguyen Thi Xuan/);
    assert.match(matrix, /6\.00-14\.00 · S1/);
    assert.match(matrix, /22\.00-6\.30 · NS1/);
    assert.match(elements.get('shiftCurrentWeekLabel').innerHTML, /Tuần:/);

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
