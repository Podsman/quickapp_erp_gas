const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createDashboardClient() {
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const start = html.indexOf('    let dashboardKpiRequestId = 0;');
    const end = html.indexOf('    function openDashboardHub(', start);
    assert.ok(start >= 0 && end > start, 'Dashboard KPI client block should be present');
    const source = html.slice(start, end);

    const attributes = new Map([
        ['data-dashboard-kpi', 'revenueTrend'],
        ['data-kpi-path', 'today'],
        ['data-kpi-format', 'currency']
    ]);
    const element = {
        innerText: '',
        title: '',
        getAttribute(name) { return attributes.get(name) || null; },
        setAttribute(name, value) { attributes.set(name, value); }
    };
    const requests = [];
    const store = { value: 'RGSTBP' };
    const context = {
        console,
        Intl,
        String,
        Array,
        Number,
        Object,
        localStorage: { getItem(key) { return key === 'currentStore' ? store.value : null; } },
        sessionStorage: { getItem(key) { return key === 'purchaseSession' ? 'test-token' : null; } },
        document: {
            querySelectorAll(selector) {
                if (selector === '[data-dashboard-kpi]' ||
                    selector === '[data-dashboard-kpi], [data-dashboard-kpi-list], [data-dashboard-kpi-chart]') {
                    return [element];
                }
                return [];
            }
        },
        window: { currentUserStore: store.value }
    };
    context.window.window = context.window;
    context.google = {
        script: {
            run: {
                withSuccessHandler(handler) { this.successHandler = handler; return this; },
                withFailureHandler(handler) { this.failureHandler = handler; return this; },
                getDashboardKpis(token, requestedStore) {
                    requests.push({
                        token,
                        requestedStore,
                        success: this.successHandler,
                        failure: this.failureHandler
                    });
                    return this;
                }
            }
        }
    };
    context.window.google = context.google;
    context.window.localStorage = context.localStorage;
    context.window.sessionStorage = context.sessionStorage;
    vm.createContext(context);
    vm.runInContext(source, context);

    return {
        context,
        element,
        requests,
        selectStore(code) {
            store.value = code;
            context.window.currentUserStore = code;
        },
        respond(request, metric) {
            request.success({
                success: true,
                kpis: { revenueTrend: metric }
            });
        }
    };
}

function createAssignmentStore(initialAssignments) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const start = html.indexOf('    // 6. REAL ASSIGNMENTS CONTROLLER');
    const end = html.indexOf('    // 7. REAL CALENDAR & TIMELINE', start);
    assert.ok(start >= 0 && end > start, 'Dashboard assignments controller should be present');
    const source = html.slice(start, end);

    const values = new Map();
    if (initialAssignments !== undefined) {
        values.set('quickapp_hub_assignments', JSON.stringify(initialAssignments));
    }
    const localStorage = {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, value); }
    };
    const context = {
        console,
        localStorage,
        document: { getElementById() { return null; } },
        hubAssignEditMode: false
    };
    vm.createContext(context);
    vm.runInContext(source + '\nthis.readAssignments = getStoredAssignments;', context);

    return {
        readAssignments: context.readAssignments,
        readStoredAssignments() {
            const raw = values.get('quickapp_hub_assignments');
            return raw ? JSON.parse(raw) : null;
        }
    };
}

test('dashboard KPI client renders loading, ready, empty, unavailable, and error states', () => {
    const dashboard = createDashboardClient();
    dashboard.context.loadDashboardKpis(true);
    assert.equal(dashboard.element.innerText, 'Đang tải…');
    assert.equal(dashboard.element.getAttribute('data-kpi-status'), 'loading');

    dashboard.respond(dashboard.requests[0], { status: 'ready', value: { today: 0 } });
    assert.equal(dashboard.element.innerText, '0 ₫');
    assert.equal(dashboard.element.getAttribute('data-kpi-status'), 'ready');

    dashboard.context.loadDashboardKpis(true);
    dashboard.respond(dashboard.requests[1], { status: 'empty', value: { today: 0 } });
    assert.equal(dashboard.element.innerText, 'Chưa có dữ liệu');

    dashboard.context.loadDashboardKpis(true);
    dashboard.respond(dashboard.requests[2], {
        status: 'unavailable',
        value: null,
        reason: 'Missing source'
    });
    assert.equal(dashboard.element.innerText, 'Chưa khả dụng');
    assert.equal(dashboard.element.title, 'Missing source');

    dashboard.context.loadDashboardKpis(true);
    dashboard.requests[3].success({ success: false, error: 'Request failed' });
    assert.equal(dashboard.element.innerText, 'Lỗi tải dữ liệu');
    assert.equal(dashboard.element.getAttribute('data-kpi-status'), 'error');
});

test('dashboard assignments start empty and remove only legacy sample rows', () => {
    const emptyStore = createAssignmentStore();
    assert.deepEqual(JSON.parse(JSON.stringify(emptyStore.readAssignments())), []);
    assert.equal(emptyStore.readStoredAssignments(), null);

    const userAssignment = {
        id: 1763650000000,
        title: 'Task do người dùng tạo',
        tags: ['Vận hành'],
        priority: 'Normal',
        user: 'Nhân viên',
        role: 'Vận hành',
        done: false
    };
    const store = createAssignmentStore([
        { id: 1, title: 'Task mẫu 1' },
        { id: 2, title: 'Task mẫu 2' },
        { id: 3, title: 'Task mẫu 3' },
        userAssignment
    ]);

    assert.deepEqual(JSON.parse(JSON.stringify(store.readAssignments())), [userAssignment]);
    assert.deepEqual(store.readStoredAssignments(), [userAssignment]);
});

test('dashboard KPI client ignores a late response from a previously selected store', () => {
    const dashboard = createDashboardClient();
    dashboard.context.loadDashboardKpis(true);
    const firstRequest = dashboard.requests[0];

    dashboard.selectStore('RGSHN');
    dashboard.context.loadDashboardKpis(true);
    const secondRequest = dashboard.requests[1];

    dashboard.respond(firstRequest, { status: 'ready', value: { today: 100 } });
    assert.equal(dashboard.element.getAttribute('data-kpi-status'), 'loading');

    dashboard.respond(secondRequest, { status: 'ready', value: { today: 200 } });
    assert.equal(dashboard.element.innerText, '200 ₫');
    assert.equal(dashboard.element.getAttribute('data-kpi-status'), 'ready');
    assert.equal(secondRequest.requestedStore, 'RGSHN');
});
