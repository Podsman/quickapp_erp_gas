const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function readScript(fileName) {
    const html = fs.readFileSync(path.join(root, fileName), 'utf8');
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi));
    assert.equal(scripts.length, 1, `${fileName} should contain exactly one script`);
    return scripts[0][1];
}

function createDashboardContext(response, festiveOrders, inventoryResponse = { stock: [] }, fefoResponse = { success: true, warehouse: 'ALL', orders: [] }) {
    const elements = new Map();
    const listeners = {};
    let dashboardHubOpenCalls = 0;
    const hubModuleCalls = [];
    function element(id) {
        if (!elements.has(id)) {
            const classes = new Set(['hidden']);
            const attributes = {};
            elements.set(id, {
                id,
                value: id === 'festiveWarehouseBranchFilter' || id === 'festiveVoucherTypeFilter' ? 'ALL' : '',
                textContent: '',
                innerHTML: '',
                className: '',
                setAttribute(name, value) { attributes[name] = value; },
                getAttribute(name) { return attributes[name] || null; },
                style: { display: '', setProperty(prop, val) { this[prop] = val; } },
                focus() {},
                remove() { elements.delete(id); },
                querySelector() { return null; },
                querySelectorAll() { return []; },
                appendChild() {},
                classList: {
                    add(value) { classes.add(value); },
                    remove(value) { classes.delete(value); },
                    contains(value) { return classes.has(value); },
                    toggle(value) {
                        if (classes.has(value)) classes.delete(value);
                        else classes.add(value);
                    }
                },
                set hidden(value) { if (value) classes.add('hidden'); else classes.delete('hidden'); },
                get hidden() { return classes.has('hidden'); }
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        addEventListener(type, handler) { listeners[type] = handler; },
        setTimeout(fn) { if (typeof fn === 'function') fn(); return 1; },
        clearTimeout() {},
        document: {
            getElementById: element,
            querySelector: element,
            querySelectorAll() { return []; },
            createElement(tag) {
                const el = element('dyn_' + Math.random().toString(36).substring(7));
                el.tagName = tag.toUpperCase();
                return el;
            },
            addEventListener(type, handler) { listeners[type] = handler; }
        },
        sessionStorage: { getItem() { return 'valid-session'; } },
        localStorage: (function() {
            const store = {};
            return {
                getItem(k) { return store[k] || null; },
                setItem(k, v) { store[k] = String(v); },
                removeItem(k) { delete store[k]; }
            };
        })(),
        showToast() {},
        closeDashboardHub() {},
        openDashboardHub() { dashboardHubOpenCalls += 1; },
        openHubModule(moduleId) { hubModuleCalls.push(moduleId); },
        google: {
            script: {
                get run() {
                    const runner = {
                        withSuccessHandler(handler) { this.success = handler; return this; },
                        withFailureHandler(handler) { this.failure = handler; return this; },
                        getFestiveWarehouseStores(token) {
                            assert.equal(token, 'valid-session');
                            if (response instanceof Error) return this.failure(response);
                            this.success({ success: true, stores: [{ code: 'S01', name: 'One', festiveWarehouse: 'S01_FESTIVE' }] });
                        },
                        getFestiveWarehouseDashboard(token) {
                            assert.equal(token, 'valid-session');
                            if (response instanceof Error) this.failure(response);
                            else this.success(response);
                        },
                        getFestiveOrders(token, wh) {
                            if (this.success) {
                                this.success({
                                    success: true,
                                    orders: Array.isArray(festiveOrders) ? festiveOrders : []
                                });
                            }
                        },
                        getFestiveFefoData(token, wh) {
                            assert.equal(token, 'valid-session');
                            if (this.success) this.success(fefoResponse);
                        },
                        getFestiveInventoryData(token, wh) {
                            assert.equal(token, 'valid-session');
                            if (inventoryResponse instanceof Error) this.failure(inventoryResponse);
                            else this.success(inventoryResponse);
                        },
                        getWarehouseVouchersList(token, mode, branch) {
                            if (this.success) this.success([]);
                        },
                        getFestiveMovementConfig(token) {
                            if (this.success) this.success({ success: true, warehouses: [] });
                        }
                    };
                    return runner;
                }
            }
        }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(readScript('js_module_festive_warehouse.html'), context);
    return {
        context,
        element,
        listeners,
        getDashboardHubOpenCalls() { return dashboardHubOpenCalls; },
        getHubModuleCalls() { return hubModuleCalls; }
    };
}

test('Festive dashboard loads authorized voucher details and safely renders item text', () => {
    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [{
            id: 'voucher-1',
            voucherNumber: 'PNK-001',
            action: 'IMPORT',
            date: '2026-10-28',
            festiveBranchCode: 'S01',
            festiveStoreName: 'Store One',
            festiveWarehouse: 'SITE-1_FESTIVE',
            totalQuantity: 3,
            status: 'POSTED',
            items: [{ code: 'ITEM-1', name: '<script>unsafe()</script>', quantity: 3, unit: 'PCS', price: 500 }]
        }],
        summary: { totalVouchers: 1, imports: 1, exports: 0, transfers: 0, pending: 0 }
    });

    context.openFestiveWarehouseWorkspace();
    assert.equal(element('festiveWarehouseWorkspace').hidden, false);
    assert.equal(element('festiveKpiTotal').textContent, '1');
    assert.match(element('festiveWarehouseBranchFilter').innerHTML, /SITE-1_FESTIVE/);
    assert.match(element('festiveVoucherTableBody').innerHTML, /&lt;script&gt;unsafe\(\)&lt;\/script&gt;/);
    assert.doesNotMatch(element('festiveVoucherTableBody').innerHTML, /<script>unsafe/);

    let launched;
    context.openWarehouseVoucherListView = (mode, branch, festive) => { launched = { mode, branch, festive }; };
    element('festiveWarehouseBranchFilter').value = 'SITE-1_FESTIVE';
    context.launchFestiveWarehouseAction('TRANSFER');
    assert.deepEqual(launched, { mode: 'TRANSFER', branch: 'SITE-1_FESTIVE', festive: true });
    assert.equal(element('festiveWarehouseWorkspace').hidden, true);

    let stocktakeBranch;
    context.openStockTakeModal = (_id, selectedWarehouse, festive) => {
        stocktakeBranch = { selectedWarehouse, festive, current: context.currentSelectedBranch };
    };
    element('festiveWarehouseBranchFilter').value = 'SITE-1_FESTIVE';
    context.launchFestiveWarehouseAction('STOCKTAKE');
    assert.deepEqual(stocktakeBranch, { selectedWarehouse: 'SITE-1_FESTIVE', festive: true, current: 'SITE-1_FESTIVE' });
});

test('null Apps Script result recovers the warehouse filter without stale vouchers', () => {
    const { context, element } = createDashboardContext(null);
    context.openFestiveWarehouseWorkspace();
    assert.match(element('festiveWarehouseBranchFilter').innerHTML, /S01_FESTIVE/);
    assert.match(element('festiveWarehouseStatus').textContent, /Chưa tải được chứng từ/);
    assert.equal(context.dashboardData.vouchers.length, 0);
});

test('explicit authorization failures never trigger the fallback list', () => {
    const { context, element } = createDashboardContext({ success: false, message: 'Access denied' });
    context.openFestiveWarehouseWorkspace();
    assert.doesNotMatch(element('festiveWarehouseBranchFilter').innerHTML, /S01_FESTIVE/);
    assert.match(element('festiveWarehouseStatus').textContent, /Access denied/);
});

test('Festive dashboard displays API failures explicitly', () => {
    const { context, element } = createDashboardContext(new Error('permission denied'));
    context.openFestiveWarehouseWorkspace();
    assert.match(element('festiveWarehouseStatus').textContent, /permission denied/);
    assert.match(element('festiveVoucherTableBody').innerHTML, /Không tải được dữ liệu kho Festive/);
});

test('Festive dashboard keeps authorized warehouse options visible when vouchers fail to load', () => {
    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: {},
        voucherWarning: 'Danh sách kho đã tải, nhưng không thể tải chứng từ.'
    });

    context.openFestiveWarehouseWorkspace();
    assert.match(element('festiveWarehouseBranchFilter').innerHTML, /SITE-1_FESTIVE/);
    assert.match(element('festiveWarehouseStatus').textContent, /không thể tải chứng từ/);
    assert.match(element('festiveWarehouseStatus').className, /amber/);
});

test('reservation dashboard KPIs total active order details by status while stock checks use ledger balances', () => {
    const order = {
        id: 'DH-SO-STOCK-001',
        orderNumber: 'SO-STOCK-001',
        festiveWarehouse: 'SITE-1_FESTIVE',
        status: 'UNALLOCATED',
        netAmount: 999999,
        items: [{ code: 'LEDGER-SKU', name: 'Ledger item', qty: 1, unitPrice: 100000, totalAmount: 100000 }]
    };
    const orders = [
        order,
        { id: 'DH-SO-STOCK-RES', status: 'RESERVED', netAmount: 200000, items: [] },
        { id: 'DH-SO-STOCK-SHIP', status: 'DEDUCTED', netAmount: 300000, items: [] },
        { id: 'DH-SO-STOCK-CANCEL', status: 'CANCELLED', netAmount: 900000, items: [] }
    ];
    const dashboard = {
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: {}
    };

    const zeroStock = createDashboardContext(dashboard, orders, {
        warehouse: 'SITE-1_FESTIVE',
        stock: [{ code: 'LEDGER-SKU', qty: 0 }]
    });
    zeroStock.context.productCache = [{ i: 'LEDGER-SKU', v: 'Ledger item', stock: 999 }];
    zeroStock.context.openOrderReservationModal('SITE-1_FESTIVE');
    assert.match(zeroStock.element('resKpiOnHand').textContent, /600[.,]?000 đ/);
    assert.match(zeroStock.element('resKpiAllocated').textContent, /200[.,]?000 đ/);
    assert.match(zeroStock.element('resKpiAvailable').textContent, /100[.,]?000 đ/);
    assert.match(zeroStock.element('resKpiShipped').textContent, /300[.,]?000 đ/);
    assert.doesNotMatch(zeroStock.element('resKpiOnHand').textContent, /900/);
    assert.doesNotMatch(zeroStock.element('reservationTableBody').innerHTML, /999/);
    zeroStock.context.reserveOrderStock(order.id);
    assert.equal(order.status, 'UNALLOCATED');

    const failedOrder = {
        ...order,
        id: 'DH-SO-STOCK-002',
        orderNumber: 'SO-STOCK-002',
        status: 'UNALLOCATED'
    };
    const failedStock = createDashboardContext(dashboard, [failedOrder], new Error('ledger unavailable'));
    failedStock.context.productCache = [{ i: 'LEDGER-SKU', v: 'Ledger item', stock: 999 }];
    failedStock.context.openOrderReservationModal('SITE-1_FESTIVE');
    assert.match(failedStock.element('resStockLoadStatus').textContent, /Không thể xác nhận tồn kho/);
    assert.match(failedStock.element('reservationTableBody').innerHTML, /disabled/);
    failedStock.context.reserveOrderStock(failedOrder.id);
    assert.equal(failedOrder.status, 'UNALLOCATED');
});

test('closing a Festive feature returns to its dashboard before leaving the workspace', () => {
    const festive = createDashboardContext({
        success: true,
        stores: [],
        vouchers: [],
        summary: {}
    });

    festive.context.openFestiveWarehouseWorkspace();
    festive.context.launchFestiveWarehouseAction('FEFO');
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, true);

    festive.context.closeFefoOrderModal();
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, false);
    assert.equal(festive.getDashboardHubOpenCalls(), 0);

    festive.context.closeFestiveWarehouseWorkspace();
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, true);
    assert.equal(festive.getDashboardHubOpenCalls(), 1);
    assert.deepEqual(festive.getHubModuleCalls(), ['overview']);
});

test('closing warehouse voucher list view (PCK) returns cleanly to Festive workspace without blank screen', () => {
    const festive = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: {}
    });

    vm.runInContext(readScript('js_module_warehouse.html'), festive.context);

    // 1. Open Festive warehouse workspace
    festive.context.openFestiveWarehouseWorkspace();
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, false);

    // 2. Launch TRANSFER (PCK) action
    festive.context.launchFestiveWarehouseAction('TRANSFER');
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, true);
    assert.equal(festive.element('warehouseVoucherListView').style.display, 'block');
    assert.equal(festive.element('warehouseVoucherListView').dataset.origin, 'festive');

    // 3. Open voucher detail/modal from within the list, then close the voucher modal
    festive.element('voucherItemsTableBody').rows = [];
    festive.element('voucherItemsTableBody').children = [];
    festive.element('voucherItemsTableBody').appendChild = function() {};
    festive.context.openCreateVoucherFromList();
    assert.equal(festive.element('warehouseVoucherModal').style.display, 'flex');
    festive.context.closeWarehouseVoucherModal();
    assert.equal(festive.element('warehouseVoucherModal').style.display, 'none');
    assert.equal(festive.element('warehouseVoucherListView').style.display, 'block');

    // 4. Close the list view to return to Festive warehouse
    festive.context.closeWarehouseVoucherListView();
    assert.equal(festive.element('warehouseVoucherListView').style.display, 'none');
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, false);
});

test('Festive import leaves its workspace visible when the lazy warehouse UI fails to load', async () => {
    const festive = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: {}
    });
    festive.context.openFestiveWarehouseWorkspace();
    festive.context.document.getElementById = function(id) {
        return id === 'warehouseVoucherModal' ? null : festive.element(id);
    };

    let requestedModal;
    festive.context.ensureModalLoaded = function(modalKey) {
        requestedModal = modalKey;
        return Promise.resolve(false);
    };

    await festive.context.launchFestiveWarehouseAction('IMPORT');

    assert.equal(requestedModal, 'modal_warehouse');
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, false);
});

test('Festive import opens the voucher list only after lazy warehouse markup is ready', async () => {
    const festive = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: {}
    });
    festive.context.openFestiveWarehouseWorkspace();
    let warehouseUiLoaded = false;
    festive.context.document.getElementById = function(id) {
        if (id === 'warehouseVoucherModal' && !warehouseUiLoaded) return null;
        return festive.element(id);
    };

    let resolveLoad;
    festive.context.ensureModalLoaded = function(modalKey) {
        assert.equal(modalKey, 'modal_warehouse');
        return new Promise(function(resolve) { resolveLoad = resolve; });
    };
    let launched;
    festive.context.openWarehouseVoucherListView = function(mode, branch, festiveMode) {
        launched = { mode, branch, festiveMode };
    };

    const pending = festive.context.launchFestiveWarehouseAction('IMPORT');
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, false);
    warehouseUiLoaded = true;
    resolveLoad(true);
    await pending;

    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, true);
    assert.deepEqual(launched, { mode: 'IMPORT', branch: 'SITE-1_FESTIVE', festiveMode: true });
});

test('Festive analytics opens from the workspace and renders report values as escaped text', () => {
    const componentsCss = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    assert.match(componentsCss, /#festiveAnalyticsModal\s*\{\s*z-index:\s*100140\s*!important;/);
    let report = {
        success: true,
        summary: { soldOrderCount: 2, totalRevenue: 1200, ordersWithoutAmount: 1, shortageOrderCount: 1 },
        stock: [{ warehouse: 'SITE-1_FESTIVE', code: 'SKU-1', name: '<img src=x>', unit: 'box', onHand: 4 }],
        revenueByWarehouse: [{ warehouse: 'SITE-1_FESTIVE', orders: 2, revenue: 1200, ordersWithoutAmount: 1 }],
        shortageOrders: [{
            orderNumber: 'SO-1', warehouse: 'SITE-1_FESTIVE', customer: 'Customer',
            shortages: [{ code: 'SKU-1', name: '<script>unsafe()</script>', quantity: 3 }]
        }],
        replenishment: [{ warehouse: 'SITE-1_FESTIVE', code: 'SKU-1', name: 'Product', quantity: 3, unit: 'box' }],
        minMax: [{ warehouse: 'SITE-1_FESTIVE', code: 'SKU-1', name: 'Product', soldQuantity: 6, available: 2, minimum: 7, maximum: 14, suggestedOrderQuantity: 12 }],
        topProducts: [{ warehouse: 'SITE-1_FESTIVE', code: 'SKU-1', name: 'Product', soldQuantity: 6 }]
    };
    const { context, element, listeners } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    });
    const analyticsCalls = [];
    const runner = {
        withSuccessHandler(handler) { this.success = handler; return this; },
        withFailureHandler(handler) { this.failure = handler; return this; },
        getFestiveWarehouseDashboard() {
            this.success({
                success: true,
                stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
                vouchers: [],
                summary: {}
            });
        },
        getFestiveWarehouseAnalytics(token, warehouse, startDate, endDate, leadTime, reportType) {
            assert.equal(token, 'valid-session');
            assert.equal(warehouse, 'SITE-1_FESTIVE');
            assert.match(startDate, /^\d{4}-\d{2}-\d{2}$/);
            assert.match(endDate, /^\d{4}-\d{2}-\d{2}$/);
            assert.equal(leadTime, '7');
            analyticsCalls.push(reportType);
            this.success(report);
        }
    };
    Object.defineProperty(context.google.script, 'run', { configurable: true, value: runner });

    context.openFestiveWarehouseWorkspace();
    context.launchFestiveWarehouseAction('ANALYTICS');
    assert.equal(element('festiveAnalyticsModal').hidden, false);
    assert.equal(element('festiveAnalyticsModal').style.display, 'flex');
    assert.equal(typeof listeners.keydown, 'function');
    assert.equal(element('festiveAnalyticsOverview').hidden, false);
    assert.equal(element('festiveAnalyticsDetail').hidden, true);
    assert.deepEqual(analyticsCalls, []);
    context.openFestiveAnalyticsReport('INVENTORY');
    assert.equal(element('festiveAnalyticsOverview').hidden, true);
    assert.equal(element('festiveAnalyticsDetail').hidden, false);
    assert.deepEqual(analyticsCalls, ['INVENTORY']);
    assert.match(element('festiveAnalyticsReportBody').innerHTML, /&lt;img src=x&gt;/);
    assert.doesNotMatch(element('festiveAnalyticsReportBody').innerHTML, /<img src=x>/);

    report = {
        success: true,
        reportType: 'HAMPER_REVENUE_STATUS',
        hamperRevenueByStatus: {
            summary: { totalRevenue: 1200000, totalDeposit: 300000, totalRemaining: 900000, totalOrders: 1, totalHampers: 2 },
            statusGroups: [{
                statusCode: 'RESERVED', statusLabel: 'Đã giữ tồn', orderCount: 1, totalHampers: 2,
                totalRevenue: 1200000, depositAmount: 300000, remainingAmount: 900000, percentage: 100
            }],
            detailedOrders: [{
                id: 'real-order-id', orderNumber: 'SO-REAL-001', customer: 'Khách hàng thật', phone: '0900000000',
                warehouse: 'SITE-1_FESTIVE', itemsSummary: 'Hamper thật', qty: 2, status: 'RESERVED',
                revenue: 1200000, deposit: 300000, remaining: 900000,
                items: [{ code: 'SKU-REAL', name: 'Sản phẩm thật', unit: 'hộp', qty: 2, unitPrice: 600000, totalAmount: 1200000 }]
            }]
        },
        authorizedWarehouses: [{ code: 'SITE-1_FESTIVE', branch: 'S01', name: 'Store One' }]
    };
    context.openFestiveAnalyticsReport('HAMPER_REVENUE_STATUS');
    assert.match(element('hamperRevStatusSummaryTbody').innerHTML, /SO-REAL-001/);
    assert.match(element('hamperRevStatusSummaryTbody').innerHTML, /Đã giữ tồn/);
    assert.match(element('hamperRevKpisContainer').innerHTML, /1[\D]200[\D]000/);
    assert.match(element('festiveAnalyticsWarehouse').innerHTML, /SITE-1_FESTIVE/);
    assert.doesNotMatch(element('hamperRevStatusSummaryTbody').innerHTML, /DH-2026-F0/);
    context.selectHamperRevenueOrder('real-order-id');
    assert.equal(element('hamperRevListScreen').hidden, true);
    assert.equal(element('hamperRevOrderDetailScreen').hidden, false);
    assert.match(element('hamperRevSelectedOrderTitle').textContent, /SO-REAL-001/);
    assert.match(element('hamperRevSelectedOrderCustomer').textContent, /Khách hàng thật/);
    assert.match(element('hamperRevSelectedOrderRevenue').textContent, /1[\D]200[\D]000/);
    assert.match(element('hamperRevDetailTbody').innerHTML, /SKU-REAL/);
    assert.match(element('hamperRevDetailTbody').innerHTML, /Sản phẩm thật/);
    context.backToHamperRevenueOrderList();
    assert.equal(element('hamperRevListScreen').hidden, false);
    assert.equal(element('hamperRevOrderDetailScreen').hidden, true);

    report.hamperRevenueByStatus.summary.totalOrders = 12;
    report.hamperRevenueByStatus.detailedOrders = Array.from({ length: 12 }, (_, index) => ({
        id: `real-order-${index + 1}`,
        orderNumber: `SO-REAL-${String(index + 1).padStart(3, '0')}`,
        customer: `Khách hàng ${index + 1}`,
        phone: '',
        warehouse: 'SITE-1_FESTIVE',
        itemsSummary: `Hamper ${index + 1}`,
        qty: 1,
        status: 'RESERVED',
        revenue: 100,
        deposit: 0,
        remaining: 100,
        items: [{ code: `SKU-${index + 1}`, name: `Sản phẩm ${index + 1}`, qty: 1, unitPrice: 100, totalAmount: 100 }]
    }));
    context.openFestiveAnalyticsReport('HAMPER_REVENUE_STATUS');
    assert.equal((element('hamperRevStatusSummaryTbody').innerHTML.match(/<tr/g) || []).length, 10);
    assert.match(element('hamperRevPaginationInfo').textContent, /1–10 \/ 12/);
    context.changeHamperRevPage(1);
    assert.equal((element('hamperRevStatusSummaryTbody').innerHTML.match(/<tr/g) || []).length, 2);
    assert.match(element('hamperRevStatusSummaryTbody').innerHTML, /SO-REAL-011/);
    context.selectHamperRevenueOrder('real-order-11');
    assert.match(element('hamperRevSelectedOrderTitle').textContent, /SO-REAL-011/);
    context.backToHamperRevenueOrderList();
    assert.match(element('hamperRevStatusSummaryTbody').innerHTML, /SO-REAL-011/);
    assert.match(element('hamperRevPaginationInfo').textContent, /11–12 \/ 12/);

    report = {
        success: true,
        reportType: 'HAMPER_REVENUE_STATUS',
        hamperRevenueByStatus: {
            summary: { totalRevenue: 0, totalDeposit: 0, totalRemaining: 0, totalOrders: 0, totalHampers: 0 },
            statusGroups: [],
            detailedOrders: []
        },
        authorizedWarehouses: [{ code: 'SITE-1_FESTIVE', branch: 'S01', name: 'Store One' }]
    };
    context.openFestiveAnalyticsReport('HAMPER_REVENUE_STATUS');
    assert.match(element('hamperRevKpisContainer').innerHTML, /0 đ/);
    assert.match(element('hamperRevStatusSummaryTbody').innerHTML, /Chưa có đơn hàng Hamper trong dữ liệu thực/);
    assert.doesNotMatch(element('hamperRevStatusSummaryTbody').innerHTML, /DH-2026-F0/);

    report = { success: true, reportType: 'HAMPER_REVENUE_STATUS', hamperRevenueByStatus: {}, authorizedWarehouses: [] };
    context.openFestiveAnalyticsReport('HAMPER_REVENUE_STATUS');
    assert.match(element('festiveAnalyticsStatus').textContent, /Máy chủ trả dữ liệu báo cáo không hợp lệ/);
    assert.equal(element('hamperRevStatusSummaryTbody').innerHTML, '');

    report = { success: false, message: 'Không tải được dữ liệu đơn Hamper.' };
    context.openFestiveAnalyticsReport('HAMPER_REVENUE_STATUS');
    assert.match(element('festiveAnalyticsStatus').textContent, /Không tải được dữ liệu đơn Hamper/);
    assert.equal(element('hamperRevStatusSummaryTbody').innerHTML, '');

    context.backToFestiveAnalyticsOverview();
    assert.equal(element('festiveAnalyticsOverview').hidden, false);
    assert.equal(element('festiveAnalyticsDetail').hidden, true);

    element('festiveAnalyticsStartDate').value = '2026-11-07';
    element('festiveAnalyticsEndDate').value = '2026-11-06';
    context.openFestiveAnalyticsReport('INVENTORY');
    context.loadFestiveWarehouseAnalytics();
    assert.match(element('festiveAnalyticsStatus').textContent, /Ngày bắt đầu/);
    listeners.keydown({ key: 'Escape', preventDefault() {} });
    assert.equal(element('festiveAnalyticsModal').hidden, true);
    assert.equal(element('festiveAnalyticsModal').style.display, 'none');
});

test('Festive revenue overview omits its trailing access-note footer and lets the detail table fill available height', () => {
    const view = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');
    const styles = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    assert.doesNotMatch(view, /data-i18n="festive_warehouse_access_note"/);
    assert.match(view, /id="festiveHamperRevenueStatusView" class="hidden flex-col gap-3 flex-1 min-h-0"/);
    assert.match(view, /id="hamperRevDetailTbody"/);
    assert.match(view, /id="hamperRevOrderDetailScreen" class="hidden flex-1 min-h-0 flex-col gap-3"/);
    assert.match(view, /onclick="backToHamperRevenueOrderList\(\)"/);
    assert.match(view, /id="hamperRevPaginationInfo"/);
    assert.match(view, /onclick="changeHamperRevPage\(1\)"/);
    assert.match(styles, /#festiveAnalyticsModal #festiveAnalyticsOverview\.hidden\s*\{\s*display:\s*none\s*!important;/);
    const script = readScript('js_module_festive_warehouse.html');
    assert.match(script, /window\.selectHamperRevenueOrder = function/);
    assert.match(view, /min-w-\[1000px\] text-sm text-left border-collapse/);
    assert.doesNotMatch(view, /max-h-\[34%\]/);
});

test('Festive feature close handlers restore the workspace across module-owned screens', () => {
    const warehouse = readScript('js_module_warehouse.html');
    const bom = readScript('js_module_bom.html');
    const settings = readScript('js_module_settings.html');
    const deliveryModal = fs.readFileSync(path.join(root, 'modal_delivery.html'), 'utf8');

    assert.match(warehouse, /function\s+closeWarehouseVoucherListView\s*\(\s*\)\s*\{[\s\S]*?wasFestiveMode[\s\S]*?returnToFestiveWarehouseWorkspace/);
    assert.match(warehouse, /function\s+closeStockTakeModal\s*\(\s*\)\s*\{[\s\S]*?returnToFestiveWarehouseWorkspace/);
    assert.match(bom, /function\s+closeBOMModal\s*\(\s*\)\s*\{[\s\S]*?returnToFestiveWarehouseWorkspace/);
    assert.match(bom, /function\s+closeHamperScheduleModal\s*\(\s*\)\s*\{[\s\S]*?returnToFestiveWarehouseWorkspace/);
    assert.match(settings, /window\.closeDeliveryModal\s*=\s*function\s*\(\s*\)\s*\{[\s\S]*?returnToFestiveWarehouseWorkspace/);
    assert.match(deliveryModal, /onclick="closeDeliveryModal\(\)"/);
});

test('closing Festive and expiry workspaces returns to the hub without revealing quick quotation', () => {
    const festive = createDashboardContext({
        success: true,
        stores: [],
        vouchers: [],
        summary: {}
    });
    const festivePos = festive.element('posMainWorkspace');
    festivePos.style.display = 'flex';
    festive.context.openFestiveWarehouseWorkspace();
    assert.equal(festivePos.style.display, 'none');
    festivePos.style.display = 'flex';
    festive.context.closeFestiveWarehouseWorkspace();
    assert.equal(festive.element('festiveWarehouseWorkspace').hidden, true);
    assert.equal(festivePos.style.display, 'none');
    assert.equal(festive.getDashboardHubOpenCalls(), 1);

    const expiryScript = readScript('js_module_expiry.html');
    const closeExpiryFunction = expiryScript.match(
        /window\.closeExpiryWorkspace = function\(\) \{[\s\S]*?\n    \};/
    );
    assert.ok(closeExpiryFunction, 'expiry workspace close handler should exist');

    const expiryClasses = new Set();
    const expiryElements = {
        expiryMainWorkspace: {
            classList: {
                add(value) { expiryClasses.add(value); },
                remove(value) { expiryClasses.delete(value); },
                contains(value) { return expiryClasses.has(value); }
            },
            style: { display: 'flex' }
        },
        posMainWorkspace: { style: { display: 'flex' } }
    };
    let expiryDashboardHubOpenCalls = 0;
    const expiryContext = vm.createContext({
        document: { getElementById(id) { return expiryElements[id] || null; } },
        closeDashboardHub() {},
        openDashboardHub() { expiryDashboardHubOpenCalls += 1; },
        initExpiryWarehouseConfig() {},
        loadExpiryBatches() {},
        populateExpirySupplierDropdown() {},
        renderExpiryTable() {},
        setTimeout() { return 1; }
    });
    expiryContext.window = expiryContext;
    const openExpiryFunction = expiryScript.match(
        /window\.openExpiryWorkspace = function\(\) \{[\s\S]*?\n    \};/
    );
    assert.ok(openExpiryFunction, 'expiry workspace open handler should exist');
    vm.runInContext(`${openExpiryFunction[0]}\n${closeExpiryFunction[0]}`, expiryContext);
    expiryContext.openExpiryWorkspace();
    assert.equal(expiryElements.posMainWorkspace.style.display, 'none');
    expiryElements.posMainWorkspace.style.display = 'flex';
    expiryContext.closeExpiryWorkspace();

    assert.equal(expiryClasses.has('hidden'), true);
    assert.equal(expiryElements.expiryMainWorkspace.style.display, 'none');
    assert.equal(expiryElements.posMainWorkspace.style.display, 'none');
    assert.equal(expiryDashboardHubOpenCalls, 1);

    const auth = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    assert.match(auth, /case 'pos':[\s\S]{0,800}posMainWorkspace[\s\S]{0,160}removeProperty\('display'\)/);
    const hubOpen = auth.match(/function openDashboardHub\(preloadedUserData\) \{([\s\S]*?)\n    \}/);
    assert.ok(hubOpen, 'dashboard hub open handler should exist');
    assert.ok(
        hubOpen[1].indexOf("hub.style.display = 'flex';") < hubOpen[1].indexOf('updateHubBusinessGreeting(false, true)'),
        'dashboard hub should be visible before optional greeting updates'
    );
});

test('dashboard launcher and application include Festive workspace resources', () => {
    const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const dashboard = fs.readFileSync(path.join(root, 'view_dashboard_hub.html'), 'utf8');
    const workspace = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');
    const script = readScript('js_module_festive_warehouse.html');
    const warehouseController = readScript('js_module_warehouse.html');
    const authController = readScript('js_module_auth.html');

    assert.match(index, /include\('view_festive_warehouse'\)/);
    assert.match(index, /include\('js_module_festive_warehouse'\)/);
    assert.match(dashboard, /data-widget-id="festive_warehouse"/);
    assert.match(dashboard, /openFestiveWarehouseWorkspace\(\)/);
    assert.match(dashboard, /data-widget-id="lounge_hero"/);
    assert.doesNotMatch(dashboard, /hub-widget-add-slot/);
    assert.doesNotMatch(authController, /hub-widget-add-slot/);
    assert.match(authController, /id: 'lounge_hero'/);
    assert.match(authController, /id: 'festive_warehouse'/);
    assert.match(warehouseController, /function openWarehouseVoucherListView\(mode, branchFilter, festiveMode\)/);
    assert.match(warehouseController, /\.getWarehouseVouchersList\(token, currentVouchersListMode, currentVouchersListBranchFilter\)/);
    for (const action of ['IMPORT', 'EXPORT', 'TRANSFER', 'DELIVERY', 'SCHEDULE', 'STOCKTAKE', 'BOM', 'HAMPER', 'HISTORY', 'FEFO', 'RESERVATION', 'CONTRACTS']) {
        assert.match(workspace, new RegExp(`launchFestiveWarehouseAction\\('${action}'\\)`));
    }
    assert.match(workspace, /class="hub-submodules-grid"/);
    assert.match(workspace, /id="fefoOrderModal"/);
    assert.match(workspace, /id="orderReservationModal"/);
    assert.match(workspace, /id="newFestiveOrderModal"/);
    assert.match(workspace, /id="newOrderTaxCode"/);
    assert.match(workspace, /id="newOrderEmail"/);
    assert.match(workspace, /id="newOrderAddress"/);
    assert.match(workspace, /lookupFestiveOrderTaxCode/);
    assert.match(workspace, /id="festiveOrderDetailModal"/);
    assert.match(workspace, /id="transferStockModal"/);
    assert.match(workspace, /id="festiveContractsModal"/);
    assert.match(workspace, /id="festiveContractEditorModal"/);
    assert.match(workspace, /id="festiveContractAppendixModal"/);
    assert.match(workspace, /id="festiveMovementJournalModal"/);
    assert.match(workspace, /launchFestiveWarehouseAction\('MOVEMENT_JOURNAL'\)/);
    assert.match(workspace, /id="newOrderGrossAmount"/);
    assert.match(workspace, /id="festiveOrderHeaderSection"/);
    assert.match(workspace, /id="festiveOrderHeaderCompactBar"/);
    assert.match(workspace, /id="btnToggleFestiveHeader"/);
    assert.match(workspace, /toggleFestiveOrderHeaderCollapse/);
    assert.doesNotThrow(() => new Function(script));
});

test('FEFO and Order Reservation modals operate correctly in Festive warehouse controller', () => {
    const activeOrders = [
        {
            id: 'SO-FESTIVE-001',
            orderNumber: 'SO-FESTIVE-001',
            customer: 'Tập Đoàn Bất Động Sản Novaland',
            phone: '0903.112.334',
            hamperName: 'Đơn hàng tự chọn (1 sản phẩm)',
            qty: 1,
            status: 'UNALLOCATED',
            stockStatus: 'FULL',
            items: [{ code: 'R-CHIVAS18', name: 'Rượu Chivas 18', qty: 40, onHand: 100, available: 60 }]
        }
    ];

    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    }, activeOrders, {
        warehouse: 'SITE-1_FESTIVE',
        stock: [{ code: 'R-CHIVAS18', name: 'Rượu Chivas 18', unit: 'Chai', qty: 100 }]
    }, {
        success: true,
        warehouse: 'SITE-1_FESTIVE',
        orders: [{
            id: 'SO-FESTIVE-001',
            orderNumber: 'SO-FESTIVE-001',
            customer: 'Tập Đoàn Bất Động Sản Novaland',
            deliveryDate: '2026-11-20',
            comboName: 'Đơn hàng thật',
            warehouse: 'SITE-1_FESTIVE',
            items: [{
                code: 'R-CHIVAS18',
                name: 'Rượu Chivas 18 Master',
                unit: 'Chai',
                reqQty: 40,
                vendorId: 'NCC01',
                vendorName: 'Nhà cung cấp chuẩn',
                lots: [{ id: 'BATCH-1', lot: 'LOT-1', exp: '2027-01-01', daysLeft: 418, stock: 60, status: 'SAFE', branch: 'SITE-1_FESTIVE' }]
            }]
        }]
    });

    // Test FEFO Action
    context.launchFestiveWarehouseAction('FEFO');
    assert.equal(element('fefoOrderModal').style.display, 'flex');
    assert.match(element('fefoOrderSelect').innerHTML, /SO-FESTIVE-001/);
    assert.match(element('fefoTableBody').innerHTML, /R-CHIVAS18/);
    assert.match(element('fefoTableBody').innerHTML, /Nhà cung cấp chuẩn/);
    assert.match(element('fefoTableBody').innerHTML, /LOT-1/);
    const workspaceMarkup = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');
    const fefoMarkup = workspaceMarkup.slice(workspaceMarkup.indexOf('id="fefoOrderModal"'), workspaceMarkup.indexOf('id="festiveMovementJournalModal"'));
    assert.match(fefoMarkup, /100vw/);
    assert.match(fefoMarkup, /100dvh/);
    assert.doesNotMatch(fefoMarkup, /Toàn Màn Hình/);

    let exportVoucher = null;
    const voucherItems = [];
    context.openWarehouseVoucherModal = (action, warehouse, _destination, festive) => {
        exportVoucher = { action, warehouse, festive };
        element('voucherReason').value = '';
        element('warehouseVoucherModal').style.display = 'flex';
    };
    context.addVoucherItemRow = item => voucherItems.push(item);
    context.applyFefoToExportVoucher();
    assert.deepEqual(exportVoucher, { action: 'EXPORT', warehouse: 'SITE-1_FESTIVE', festive: true });
    assert.equal(voucherItems[0].code, 'R-CHIVAS18');
    assert.match(voucherItems[0].note, /FEFO:/);
    assert.equal(element('warehouseVoucherModal').style.display, 'flex');
    assert.equal(element('fefoOrderModal').style.display, 'none');

    // Test Reservation Action
    context.launchFestiveWarehouseAction('RESERVATION');
    assert.equal(element('orderReservationModal').style.display, 'flex');
    assert.match(element('reservationTableBody').innerHTML, /SO-FESTIVE-001/);

    // Test reserving an order
    context.reserveOrderStock('SO-FESTIVE-001');
    assert.match(element('reservationTableBody').innerHTML, /Đã giữ chỗ \(Allocated\)/);

    // Export status must follow a posted database voucher, not a local status change.
    context.openWarehouseVoucherModal = (action, warehouse, _destination, festive) => {
        exportVoucher = { action, warehouse, festive };
        element('voucherNumber').value = 'PXK-TEST-001';
    };
    context.recalculateVoucherTotals = () => {};
    activeOrders[0].festiveWarehouse = 'SITE-1_FESTIVE';
    context.deductOrderStock('SO-FESTIVE-001');
    assert.deepEqual(exportVoucher, { action: 'EXPORT', warehouse: 'SITE-1_FESTIVE', festive: true });
    assert.equal(element('voucherReason').value, 'Xuất kho bán hàng / Giao khách - SO-FESTIVE-001');
    assert.equal(voucherItems[0].code, 'R-CHIVAS18');
    assert.equal(activeOrders[0].status, 'RESERVED');
    assert.doesNotMatch(element('reservationTableBody').innerHTML, /Đã trừ tồn \(Shipped\)/);

    context.closeOrderReservationModal();
    assert.equal(element('orderReservationModal').style.display, 'none');
});

test('FEFO displays database loading failures and empty results without sample orders', () => {
    const { context, element } = createDashboardContext({
        success: true,
        stores: [],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    }, [], { stock: [] }, {
        success: false,
        message: 'Không thể đọc dữ liệu FEFO',
        orders: []
    });

    context.openFefoOrderModal('SITE-1_FESTIVE');
    assert.match(element('fefoTableBody').innerHTML, /Không thể đọc dữ liệu FEFO/);
    assert.doesNotMatch(element('fefoTableBody').innerHTML, /Chivas|Danisa|Doji/i);

    const emptyResult = createDashboardContext({
        success: true,
        stores: [],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    }, [], { stock: [] }, { success: true, warehouse: 'SITE-1_FESTIVE', orders: [] });
    emptyResult.context.openFefoOrderModal('SITE-1_FESTIVE');
    assert.match(emptyResult.element('fefoTableBody').innerHTML, /Không có đơn hàng Festive/);
    assert.doesNotMatch(emptyResult.element('fefoTableBody').innerHTML, /Chivas|Danisa|Doji/i);
});

test('Hamper contracts support manual creation and orders show contract value sources', () => {
    const sourceOrder = {
        id: 'DH-SO100',
        orderNumber: 'SO100',
        customer: 'Customer One',
        phone: '0900000000',
        taxCode: '0100100100',
        email: 'buyer@example.com',
        address: 'Hanoi',
        festiveWarehouse: 'SITE-1_FESTIVE',
        grossAmount: 125000000,
        discountAmount: 5000000,
        netAmount: 120000000,
        qty: 1,
        status: 'UNALLOCATED',
        stockAvailable: true,
        items: [{ code: 'SKU1', name: 'Gift set', qty: 1 }]
    };
    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    }, [sourceOrder]);

    const runner = {
        withSuccessHandler(handler) { this.success = handler; return this; },
        withFailureHandler(handler) { this.failure = handler; return this; },
        getFestiveContractWarehouses() {
            this.success({ success: true, warehouses: [{ code: 'SITE-1_FESTIVE', name: 'Store One' }] });
        },
        getFestiveContracts() {
            this.success({ success: true, contracts: [], warehouses: [{ code: 'SITE-1_FESTIVE', name: 'Store One' }] });
        },
        getFestiveOrders() { this.success({ success: true, orders: [sourceOrder] }); }
    };
    Object.defineProperty(context.google.script, 'run', { configurable: true, value: runner });

    context.openFestiveContractsModal('SITE-1_FESTIVE');
    assert.equal(element('festiveContractsModal').style.display, 'flex');
    context.openNewFestiveContractModal();
    element('contractAmount').value = '174712600';
    element('contractAdvancePercent').value = '50';
    context.refreshFestiveContractCalculations();
    assert.equal(element('contractAdvanceAmount').value, '87.356.300 VNĐ');
    assert.equal(element('contractBalanceAmount').value, '87.356.300 VNĐ');
    assert.equal(element('contractWarehouse').value, 'SITE-1_FESTIVE');
    assert.match(element('festiveContractTermsContainer').innerHTML, /ĐIỀU 6: BẢO MẬT THÔNG TIN VÀ DỮ LIỆU CÁ NHÂN/);
    assert.match(element('festiveContractTermsContainer').innerHTML, /ARTICLE 9: GENERAL TERMS/);
    assert.equal(element('partyABankAccountNumber').value, '');
    context.systemConfig = { taxCode: '0311187079', legalRep: 'Configured signer', englishName: 'Seller Ltd',
        bankName: 'Configured bank', bankAccount: '001234', authorizationText: 'POA 123' };
    context.openNewFestiveContractModal({ customer: 'Buyer', taxCode: '0100112148', address: 'Order address' });
    assert.equal(element('contractTaxCode').value, '');
    assert.equal(element('contractAddress').value, '');
    assert.equal(element('partyBPosition').value, '');
    assert.equal(element('partyARepresentative').value, 'Configured signer');
    assert.equal(element('partyAAuthorization').value, 'POA 123');
    assert.equal(element('partyABankAccountNumber').value, '001234');
    assert.equal(element('partyANameEn').value, 'Seller Ltd');
    element('contractPenaltyPercent').value = '6';
    const draft = context.festiveContractFormPayload();
    assert.equal(draft.partyB.address, '');
    const penalty = draft.terms.filter(term => term.titleEn.startsWith('ARTICLE 7:'));
    assert.equal(penalty.length, 1);
    assert.match(penalty[0].textVi, /sẽ bị phạt 6%/);
    context.systemConfig = { companyName: 'Sydney Pty Ltd', bankName: 'CBA', bankAccount: 'AU-889900' };
    context.openNewFestiveContractModal();
    assert.equal(element('partyABankAccountNumber').value, 'AU-889900');
    assert.equal(element('partyAName').value, 'Sydney Pty Ltd');
    context.systemConfig = {};

    context.closeFestiveContractEditor();
    context.openOrderReservationModal('SITE-1_FESTIVE');
    context.openFestiveContractFromOrder('DH-SO100');
    assert.equal(element('festiveContractEditorModal').style.display, 'flex');
    assert.equal(element('contractOrderGrossAmount').value, 125000000);
    assert.equal(element('contractOrderDiscountAmount').value, 5000000);
    assert.equal(element('contractOrderNetAmount').value, '120.000.000 VNĐ');
    assert.equal(element('contractCustomer').value, 'Customer One');
});

test('Enhanced Festive Hamper reservation: quick add order, scan barcode/batch SKU, edit/delete products, shortage/surplus breakdown, deduct, transfer and return stock', async () => {
    let savedOrderPayload = null;
    let updatedStatusPayload = null;
    let orderSaveResponse = { success: true, message: 'Đã lưu đơn vào sheet FESTIVE_ORDERS' };

    const initialOrders = [
        {
            id: 'SO-FESTIVE-002',
            orderNumber: 'SO-FESTIVE-002',
            customer: 'Công ty Cổ Phần Sữa Việt Nam (Vinamilk)',
            phone: '0918.889.990',
            hamperName: 'Đơn hàng tự chọn (2 sản phẩm)',
            qty: 1,
            status: 'RESERVED',
            stockStatus: 'FULL',
            items: [{ code: 'R-CHIVAS18', name: 'Rượu Chivas 18', qty: 25, onHand: 100, available: 75 }]
        },
        {
            id: 'SO-FESTIVE-003',
            orderNumber: 'SO-FESTIVE-003',
            customer: 'Công ty TNHH Phần Mềm FPT',
            phone: '0987.654.321',
            hamperName: 'Đơn hàng tự chọn (1 sản phẩm)',
            qty: 1,
            status: 'UNALLOCATED',
            stockStatus: 'SHORTAGE',
            items: [{ code: 'BANH-DANISA-681', name: 'Bánh Quy Danisa 681g', qty: 50, onHand: 30, available: -20 }]
        }
    ];

    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    }, initialOrders);

    // Provide product cache for barcode scanning and SKU resolution
    context.productCache = [
        { i: 'R-CHIVAS18', v: 'Rượu Chivas 18 Năm', u: 'Chai', stock: 100 },
        { i: 'BANH-DANISA-681', v: 'Bánh Danisa Hộp Thiếc 681g', u: 'Hộp', stock: 30 },
        { i: 'KEO-FERRERO-24', v: 'Kẹo Socola Ferrero Rocher 24V', u: 'Hộp', stock: 80 }
    ];

    // Attach mock google.script.run
    context.google = {
        script: {
            run: {
                withSuccessHandler(fn) {
                    this._success = fn;
                    return this;
                },
                withFailureHandler(fn) {
                    this._fail = fn;
                    return this;
                },
                saveFestiveHamperOrder(token, payload) {
                    savedOrderPayload = payload;
                    if (this._success) this._success(orderSaveResponse);
                },
                updateFestiveOrderStatus(token, payload) {
                    updatedStatusPayload = payload;
                    if (this._success) this._success({ success: true, message: 'Đã cập nhật trạng thái đơn' });
                },
                getFestiveOrders(token, wh) {
                    if (this._success) this._success({ success: true, orders: initialOrders });
                },
                getFestiveInventoryData(token, wh) {
                    if (this._success) this._success({
                        warehouse: wh || 'ALL',
                        stock: [
                            { code: 'R-CHIVAS18', name: 'Rượu Chivas 18', unit: 'Chai', qty: 50 },
                            { code: 'BANH-DANISA-681', name: 'Bánh Danisa', unit: 'Hộp', qty: 30 },
                            { code: 'KEO-FERRERO-24', name: 'Kẹo Ferrero', unit: 'Hộp', qty: 80 }
                        ],
                        bom: []
                    });
                        }
            }
        }
    };

    // 1. Open Fullscreen Reservation Modal without warehouse (defaults to ALL/filter safely)
    context.openOrderReservationModal();
    assert.equal(element('orderReservationModal').style.display, 'flex');

    // Test refresh without error
    context.refreshReservationOrders();

    // Re-open with explicit warehouse
    context.openOrderReservationModal('SITE-1_FESTIVE');
    assert.equal(element('orderReservationModal').style.display, 'flex');

    // Test Fullscreen toggle
    context.toggleReservationFullscreen();

    // 2. Test Quick Add New Hamper Order Modal with Scanning and Batch SKU List
    context.openNewFestiveOrderModal();
    assert.equal(element('newFestiveOrderModal').style.display, 'flex');
    assert.match(element('newOrderNumber').value, /SO-(SITE-1_FESTIVE|FESTIVE)/);

    // Test Tax Code Lookup (cổng thuế)
    element('newOrderTaxCode').value = '0100112437';
    // Provide mock fetch for VietQR business API
    context.fetch = async (url) => {
        assert.match(url, /0100112437/);
        return {
            ok: true,
            json: async () => ({
                code: '00',
                data: {
                    id: '0100112437',
                    name: 'NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM',
                    address: '198 Trần Quang Khải, Phường Lý Thái Tổ, Quận Hoàn Kiếm, Hà Nội',
                    status: 'NNT đang hoạt động'
                }
            })
        };
    };
    context.lookupFestiveOrderTaxCode();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(element('newOrderCustomer').value, 'NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM');
    assert.equal(element('newOrderAddress').value, '198 Trần Quang Khải, Phường Lý Thái Tổ, Quận Hoàn Kiếm, Hà Nội');

    // Set other customer form fields
    element('newOrderPhone').value = '0912.345.678';
    element('newOrderEmail').value = 'ketoan@vietcombank.com.vn';
    element('newOrderDeposit').value = 15000000;
    element('newOrderGrossAmount').value = 125000000;
    element('newOrderDiscountAmount').value = 5000000;

    // Test ERP Dynamic Header calculations & collapse
    context.updateFestiveFinancialCalculations();
    assert.match(element('newOrderNetDisplay').textContent, /120.000.000/);
    assert.match(element('newOrderBalanceDisplay').textContent, /105.000.000/);

    // Test collapsing header
    context.toggleFestiveOrderHeaderCollapse();
    assert.equal(element('festiveOrderHeaderSection').style.display, 'none');
    assert.equal(element('festiveOrderHeaderCompactBar').style.display, 'flex');
    assert.match(element('compactFinancials').textContent, /120.000.000/);

    // Test expanding header again
    context.toggleFestiveOrderHeaderCollapse();
    assert.equal(element('festiveOrderHeaderSection').style.display, 'block');
    assert.equal(element('festiveOrderHeaderCompactBar').style.display, 'none');

    // Test Barcode scanner input (press Enter on SKU input)
    element('newOrderBarcodeInput').value = 'R-CHIVAS18';
    context.handleFestiveBarcodeScan({ key: 'Enter', preventDefault() {} });
    assert.match(element('newOrderProductsTableBody').innerHTML, /R-CHIVAS18/);

    // Test Batch SKU import modal
    context.openFestiveBatchSkuModal();
    assert.equal(element('festiveBatchSkuModal').style.display, 'flex');
    element('festiveBatchSkuTextarea').value = 'BANH-DANISA-681, 5\nKEO-FERRERO-24, 10';
    context.applyFestiveBatchSkuInput();
    assert.equal(element('festiveBatchSkuModal').style.display, 'none');

    // Verify items in table
    assert.match(element('newOrderProductsTableBody').innerHTML, /BANH-DANISA-681/);
    assert.match(element('newOrderProductsTableBody').innerHTML, /KEO-FERRERO-24/);

    // Test direct editing quantity and deleting an item
    context.updateFestiveOrderItemQty(0, 15);
    context.removeFestiveOrderItem(2); // Remove KEO-FERRERO-24

    // Test batch adjust all lines quantity (Điều chỉnh nhanh số lượng toàn bộ đơn)
    element('batchAllItemsQty').value = '25';
    context.applyBatchQtyToAllLines('25');
    assert.equal(element('newOrderTotalQtyCount').textContent, '50'); // 2 items * 25 = 50

    // Test SO auto generation format SO-<mã kho>-000001
    const nextSoWh = context.generateNextFestiveOrderNumber('KHO01');
    assert.equal(nextSoWh, 'SO-KHO01-000001');

    // Test SO sequence isolation and suppression of anomalous 3936/3937 jumps
    const nextSoHana = context.generateNextFestiveOrderNumber('HANATBP_FESTIVE');
    assert.equal(nextSoHana, 'SO-HANATBP_FESTIVE-000001');

    // Failed saves must keep the form open and avoid optimistic local insertion.
    orderSaveResponse = { success: false, message: 'FORBIDDEN: Warehouse access denied' };
    context.saveNewFestiveHamperOrder();
    assert.equal(element('newFestiveOrderModal').style.display, 'flex');
    assert.doesNotMatch(element('reservationTableBody').innerHTML, /NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM/);

    // Save Order
    orderSaveResponse = { success: true, message: 'Đã lưu đơn vào sheet FESTIVE_ORDERS' };
    context.saveNewFestiveHamperOrder();
    assert.equal(element('newFestiveOrderModal').style.display, 'none');
    assert.ok(savedOrderPayload);
    assert.equal(savedOrderPayload.customer, 'NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM');
    assert.equal(savedOrderPayload.taxCode, '0100112437');
    assert.equal(savedOrderPayload.email, 'ketoan@vietcombank.com.vn');
    assert.equal(savedOrderPayload.address, '198 Trần Quang Khải, Phường Lý Thái Tổ, Quận Hoàn Kiếm, Hà Nội');
    assert.equal(savedOrderPayload.grossAmount, 125000000);
    assert.equal(savedOrderPayload.discountAmount, 5000000);
    assert.equal(savedOrderPayload.items.length, 2);
    assert.equal(savedOrderPayload.status, 'RESERVED', JSON.stringify(savedOrderPayload.items)); // Auto-reserved because stock is sufficient

    // Verify order shows in main table
    assert.match(element('reservationTableBody').innerHTML, /NGÂN HÀNG TMCP NGOẠI THƯƠNG VIỆT NAM/);

    // 3. Test Detail Modal with Component Shortage/Surplus Breakdown
    context.openFestiveOrderDetail('SO-FESTIVE-003'); // FPT order has shortage
    assert.equal(element('festiveOrderDetailModal').style.display, 'flex');
    assert.match(element('detailOrderTitle').textContent, /SO-FESTIVE-003/);
    assert.match(element('orderDetailBomTableBody').innerHTML, /Thiếu tồn/);
    context.closeFestiveOrderDetailModal();
    assert.equal(element('festiveOrderDetailModal').style.display, 'none');

    // 4. Test Customer Deposit & Deduct Stock Action (Chốt cọc & Trừ tồn xuất kho)
    context.openFestiveOrderDetail('SO-FESTIVE-002'); // Vinamilk order (RESERVED)
    let exportVoucher = null;
    const voucherItems = [];
    context.openWarehouseVoucherModal = (action, warehouse, _destination, festive) => {
        exportVoucher = { action, warehouse, festive };
        element('voucherNumber').value = 'PXK-FESTIVE-002';
    };
    context.addVoucherItemRow = item => voucherItems.push(item);
    context.recalculateVoucherTotals = () => {};
    context.markOrderDepositedAndDeduct('SO-FESTIVE-002');
    assert.deepEqual(exportVoucher, { action: 'EXPORT', warehouse: 'SITE-1_FESTIVE', festive: true });
    assert.equal(voucherItems[0].code, 'R-CHIVAS18');
    assert.equal(updatedStatusPayload, null);
    assert.equal(element('festiveOrderDetailModal').style.display, 'flex');
    assert.equal(initialOrders[0].status, 'RESERVED');
    initialOrders[0].status = 'DEDUCTED';
    context.completeFestiveOrderExport('SO-FESTIVE-002');
    assert.equal(element('festiveOrderDetailModal').style.display, 'none');
    assert.match(element('reservationTableBody').innerHTML, /Đã trừ tồn \(Shipped\)/);

    // 5. Test Transfer Stock to Another Order (Chuyển tồn cho đơn khác)
    context.openTransferStockModal('SO-FESTIVE-002');
    assert.equal(element('transferStockModal').style.display, 'flex');
    assert.match(element('transferSourceOrderText').textContent, /SO-FESTIVE-002/);
    
    // Choose target order SO-FESTIVE-003 to receive transferred stock
    element('transferTargetOrderSelect').value = 'SO-FESTIVE-003';
    context.executeTransferStock();
    assert.equal(element('transferStockModal').style.display, 'none');
    assert.equal(updatedStatusPayload.action, 'TRANSFER');
    assert.equal(updatedStatusPayload.targetOrderNumber, 'SO-FESTIVE-003');

    // 6. Test Return Stock due to Order Cancellation (Trả tồn do khách bỏ đơn)
    context.returnOrderStockDueToCancel('SO-FESTIVE-003');
    assert.equal(updatedStatusPayload.action, 'RELEASE');

    context.closeOrderReservationModal();
    assert.equal(element('orderReservationModal').style.display, 'none');
});

test('B2B Commercial contract layout: 3-tab navigation, live summary sync, company and buyer fields, and print capability', () => {
    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    });

    let savedPayload = null;
    const runner = {
        withSuccessHandler(handler) { this.success = handler; return this; },
        withFailureHandler(handler) { this.failure = handler; return this; },
        getFestiveContractWarehouses() {
            this.success({ success: true, warehouses: [{ code: 'SITE-1_FESTIVE', name: 'Store One' }] });
        },
        saveFestiveContract(token, payload) {
            savedPayload = payload;
            this.success({
                success: true,
                contract: { contractId: 'CTR-100', contractNumber: payload.contractNumber }
            });
        },
        getFestiveContracts() {
            this.success({ success: true, contracts: [], warehouses: [{ code: 'SITE-1_FESTIVE', name: 'Store One' }] });
        },
        getFestiveContract() {
            this.success({ success: true, contract: { contractId: 'CTR-100' } });
        }
    };
    Object.defineProperty(context.google.script, 'run', { configurable: true, value: runner });

    // Open contract editor
    context.openNewFestiveContractModal();
    assert.equal(element('festiveContractEditorModal').style.display, 'flex');
    assert.equal(element('contractBuyerNameField').hidden, true);
    context.toggleFestiveContractBuyerName();
    assert.equal(element('contractBuyerNameField').hidden, false);
    assert.equal(element('contractBuyerNameToggle').getAttribute('aria-expanded'), 'true');

    // Test 3-tab navigation
    context.switchFestiveContractTab(2);
    assert.equal(element('festiveContractTabContent1').style.display, 'none');
    assert.equal(element('festiveContractTabContent2').style.display, 'block');
    assert.equal(element('festiveContractTabContent3').style.display, 'none');

    context.switchFestiveContractTab(3);
    assert.equal(element('festiveContractTabContent2').style.display, 'none');
    assert.equal(element('festiveContractTabContent3').style.display, 'block');

    context.switchFestiveContractTab(1);
    assert.equal(element('festiveContractTabContent1').style.display, 'block');
    assert.equal(element('festiveContractTabContent3').style.display, 'none');

    // Test Live summary calculations
    element('contractAmount').value = '500000000';
    element('contractAdvancePercent').value = '50';
    context.refreshFestiveContractCalculations();

    assert.equal(element('festiveContractSummaryTotal').innerText, '500.000.000 ₫');
    assert.equal(element('festiveContractSummaryPaid').innerText, '250.000.000 ₫');
    assert.equal(element('festiveContractSummaryRemaining').innerText, '250.000.000 ₫');
    assert.match(element('festiveContractSummaryInWords').innerText, /Năm trăm triệu đồng/);

    // Test Customer sync & save
    element('contractCustomer').value = 'Công Ty Cổ Phần Đối Tác VIP';
    context.onFestiveContractCustomerInputChange();
    assert.equal(element('partyBName').value, 'Công Ty Cổ Phần Đối Tác VIP');
    element('contractBuyerName').value = 'Nguyễn Thị An';

    context.saveFestiveContractFromForm();
    assert.ok(savedPayload);
    assert.equal(savedPayload.customer, 'Công Ty Cổ Phần Đối Tác VIP');
    assert.equal(savedPayload.partyB.name, 'Công Ty Cổ Phần Đối Tác VIP');
    assert.equal(savedPayload.partyB.buyerName, 'Nguyễn Thị An');
    assert.equal(savedPayload.contractAmount, 500000000);
});

test('Festive contract: Party A legal info tab, tax code lookup, and dedicated clause bilingual editor with accounting terms', async () => {
    const { context, element } = createDashboardContext({ success: true, vouchers: [] });
    vm.runInContext(readScript('js_module_festive_warehouse.html'), context);

    // 1. Check Party A & Party B tax lookup
    context.salesCustomersData = [
        {
            name: 'CÔNG TY TNHH ABC VIỆT NAM',
            taxId: '0312345678',
            address: '123 Đường Lê Lợi, Q1, TP.HCM',
            legalRepresentative: 'Trần Văn Nam',
            phone: '0901234567',
            email: 'nam.tran@abc.vn'
        }
    ];

    element('contractTaxCode').value = '0312345678';
    context.lookupTaxForParty('B', true);

    assert.equal(element('contractCustomer').value, 'CÔNG TY TNHH ABC VIỆT NAM');
    assert.equal(element('contractAddress').value, '123 Đường Lê Lợi, Q1, TP.HCM');
    assert.equal(element('partyBRepresentative').value, 'Trần Văn Nam');

    // Test Party A lookup (Party A legal entity uses Config_System / systemConfig, isolated from StoreConfigs)
    context.storeConfig = {
        companyName: 'CỬA HÀNG CHI NHÁNH THẢO ĐIỀN',
        mst: '0311187079009',
        address: '41 Thảo Điền, TP.HCM',
        legalRepresentative: 'OTHER BRANCH MANAGER'
    };
    context.systemConfig = {
        companyName: 'CÔNG TY PHÂN PHỐI SÀNH ĐIỆU - CHI NHÁNH',
        mst: '0311187079004',
        address: 'Syrena Tower, 51 Xuân Diệu, Tây Hồ, Hà Nội',
        legalRepresentative: 'NGUYỄN SƠN BÌNH'
    };
    element('partyATaxCode').value = '0311187079004';
    context.lookupTaxForParty('A', true);

    assert.equal(element('partyAName').value, 'CÔNG TY PHÂN PHỐI SÀNH ĐIỆU - CHI NHÁNH');
    assert.equal(element('partyAAddress').value, 'Syrena Tower, 51 Xuân Diệu, Tây Hồ, Hà Nội');
    assert.equal(element('partyARepresentative').value, 'NGUYỄN SƠN BÌNH');

    // 2. Test Commercial Accounting Translation Engine
    const titleTrans = await context.translateToCommercialAccountingEn('ĐIỀU 3: PHƯƠNG THỨC GIAO HÀNG', true);
    assert.equal(titleTrans, 'ARTICLE 3: TERMS OF DELIVERY');

    const titleTrans2 = await context.translateToCommercialAccountingEn('ĐIỀU 5: ĐIỀU KIỆN BẤT KHẢ KHÁNG', true);
    assert.equal(titleTrans2, 'ARTICLE 5: FORCE MAJEURE');

    // 3. Test dedicated clause editor modal
    context.openNewFestiveContractModal();
    assert.ok(element('festiveContractTermsContainer').innerHTML.includes('Điều khoản 1'));

    // Open clause 0 in modal
    context.openFestiveClauseEditModal(0);
    assert.equal(element('festiveClauseEditModal').style.display, 'flex');
    assert.equal(String(element('editClauseIndex').value), '0');
    assert.match(element('editClauseTitleVi').value, /PHƯƠNG THỨC GIAO HÀNG/);

    // Edit clause in modal and save
    element('editClauseTitleVi').value = 'ĐIỀU 10: QUYỀN VÀ NGHĨA VỤ CỦA BÊN A';
    element('editClauseTitleEn').value = 'ARTICLE 10: RIGHTS AND OBLIGATIONS OF PARTY A';
    element('editClauseTextVi').value = 'Bên A cam kết cung cấp hàng hóa đúng chất lượng và xuất hóa đơn GTGT đầy đủ.';
    element('editClauseTextEn').value = 'Party A commits to providing the Goods in full quality and issuing complete VAT invoices.';
    context.saveFestiveClauseFromModal();

    assert.equal(element('festiveClauseEditModal').style.display, 'none');
    assert.ok(element('festiveContractTermsContainer').innerHTML.includes('RIGHTS AND OBLIGATIONS OF PARTY A'));
});

test('Festive Order & Contract ERP: Readonly SO number, percentage and line discount, toast loading, and deposit-based contract remaining balance', async () => {
    const { context, element } = createDashboardContext({
        success: true,
        summary: {},
        warehouses: [{ code: 'HANATBP_FESTIVE', name: 'Kho Festive Hà Nội' }]
    });

    // 1. Verify SO Number is readonly and auto-increments
    context.openOrderReservationModal('HANATBP_FESTIVE');
    context.openNewFestiveOrderModal();
    const orderNumEl = element('newOrderNumber');
    assert.ok(orderNumEl.readOnly, 'Mã đơn hàng phải ở chế độ readonly (chỉ xem, không thể sửa)');
    assert.match(orderNumEl.value, /^SO-HANATBP_FESTIVE-\d{6}$/);

    // 2. Add 2 products to order
    element('newOrderBarcodeInput').value = 'SKU-HAMPER-01';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));
    element('newOrderBarcodeInput').value = 'SKU-HAMPER-02';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));

    // Check products table rendered with CK (%) column
    const tableBody = element('newOrderProductsTableBody');
    assert.ok(tableBody.innerHTML.includes('CK (%)') || tableBody.innerHTML.includes('updateFestiveOrderItemDiscount'));

    // 3. Set financial fields: gross = 50.000.000 đ, deposit = 25.000.000 đ
    element('newOrderGrossAmount').value = 50000000;
    element('newOrderDeposit').value = 25000000;

    // Test Percentage Discount in header: 7% on 50tr = 3.500.000 đ -> Net = 46.500.000 đ, Remaining = 21.500.000 đ
    element('newOrderDiscountPercent').value = 7;
    context.updateFestiveFinancialCalculations('header');
    assert.equal(Number(element('newOrderDiscountAmount').value), 3500000);
    assert.match(element('newOrderNetDisplay').textContent, /46.500.000/);
    assert.match(element('newOrderBalanceDisplay').textContent, /21.500.000/);

    // Test Individual Line Item Discount:
    // Line 1 (qty 1): 10%, Line 2 (qty 1): 4% -> weighted discount = 7%
    context.updateFestiveOrderItemDiscount('SKU-HAMPER-01', 10);
    context.updateFestiveOrderItemDiscount('SKU-HAMPER-02', 4);
    assert.equal(Number(element('newOrderDiscountAmount').value), 3500000);
    assert.match(element('newOrderNetDisplay').textContent, /46.500.000/);
    assert.match(element('newOrderBalanceDisplay').textContent, /21.500.000/);

    // 4. Test Contract creation from order with deposit
    const sourceOrder = {
        id: 'DH-HANATBP001',
        orderNumber: 'SO-HANATBP_FESTIVE-000001',
        customer: 'CÔNG TY TNHH PHÚ NH',
        phone: '0904.888.345',
        taxCode: '2902295302',
        festiveWarehouse: 'HANATBP_FESTIVE',
        grossAmount: 50000000,
        discountAmount: 3500000,
        netAmount: 46500000,
        deposit: 25000000
    };

    context.openNewFestiveContractModal(sourceOrder);

    // Verify contract amounts match: 46.5tr total, 25tr advance, 21.5tr remaining
    assert.equal(element('contractAmount').value, 46500000);
    assert.match(element('contractAdvanceAmount').value, /25.000.000/);
    assert.match(element('contractBalanceAmount').value, /21.500.000/);
    assert.match(element('festiveContractSummaryTotal').innerText, /46.500.000/);
    assert.match(element('festiveContractSummaryPaid').innerText, /25.000.000/);
    assert.match(element('festiveContractSummaryRemaining').innerText, /21.500.000/);
});

test('Festive Order: Auto-resolve HN/HCM prices, auto-calculate gross total, render 13 columns, and switch warehouse pricing', () => {
    const { context, element } = createDashboardContext({
        success: true,
        summary: {},
        warehouses: [
            { code: 'HAN_FESTIVE', name: 'Kho Festive Hà Nội' },
            { code: 'HCM_FESTIVE', name: 'Kho Festive Hồ Chí Minh' }
        ]
    });

    // Provide mock products with pHN and pHCM
    context.cachedProducts = [
        { code: 'H200219', name: 'Hộp Rượu Sắc Màu Kiêu Hãnh', unit: 'PCS', pHN: 1500000, pHCM: 1650000, wHN: 100, wHCM: 85 },
        { code: 'F200189', name: 'PM lollipop vị sữa chua trái cây Milkana (5x20g)', unit: 'PCS', pHN: 200000, pHCM: 220000, wHN: 100, wHCM: 100 }
    ];

    // Open modal in Hanoi warehouse
    context.openOrderReservationModal('HAN_FESTIVE');
    context.openNewFestiveOrderModal();

    // Verify warehouse selector and pricing badge
    assert.equal(element('newOrderWarehouse').value, 'HAN_FESTIVE');
    assert.match(element('newOrderPricingRegionBadge').textContent, /Hà Nội/i);

    // Add first item (H200219)
    element('newOrderBarcodeInput').value = 'H200219';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));

    // Check item unit price is Hanoi price: 1.500.000
    const item1 = context.findFestiveOrderItem('H200219');
    assert.ok(item1, 'Item 1 should exist');
    assert.equal(item1.unitPrice, 1500000);
    assert.equal(item1.qty, 1);
    assert.equal(item1.grossAmount, 1500000);

    // Add second item (F200189) with qty 2
    element('newOrderBarcodeInput').value = 'F200189';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));
    context.updateFestiveOrderItemQty('F200189', 2);

    const item2 = context.findFestiveOrderItem('F200189');
    assert.ok(item2, 'Item 2 should exist');
    assert.equal(item2.unitPrice, 200000);
    assert.equal(item2.qty, 2);
    assert.equal(item2.grossAmount, 400000);

    // Verify automatic calculation of total gross amount: 1.500.000 + 400.000 = 1.900.000
    assert.equal(Number(element('newOrderGrossAmount').value), 1900000);

    // Check table rendered with 13 columns (Đơn giá, CK %, Số tiền giảm giá, Thành tiền)
    const tableHtml = element('newOrderProductsTableBody').innerHTML;
    assert.ok(tableHtml.includes('updateFestiveOrderItemPrice'), 'Table should include price input');
    assert.ok(tableHtml.includes('updateFestiveOrderItemDiscount'), 'Table should include discount input');
    assert.ok(tableHtml.includes('1.500.000') || tableHtml.includes('1500000'), 'Table should show unit price');

    // Test line discount: 10% on item 1 (1.500.000 * 10% = 150.000)
    context.updateFestiveOrderItemDiscount('H200219', 10);
    assert.equal(item1.discountAmount, 150000);
    assert.equal(item1.totalAmount, 1350000);
    assert.equal(Number(element('newOrderDiscountAmount').value), 150000);
    assert.match(element('newOrderNetDisplay').textContent, /1.750.000/);

    // Test warehouse switch to HCM: prices should update to pHCM
    context.onFestiveOrderWarehouseChange('HCM_FESTIVE');
    assert.match(element('newOrderPricingRegionBadge').textContent, /TP\.HCM|Hồ Chí Minh/i);
    assert.equal(item1.unitPrice, 1650000);
    assert.equal(item2.unitPrice, 220000);

    // Item 1 gross: 1650000, discount 10% = 165000, total = 1485000
    // Item 2 gross: 2 * 220000 = 440000, discount 0% = 0, total = 440000
    // Gross: 1650000 + 440000 = 2090000
    assert.equal(Number(element('newOrderGrossAmount').value), 2090000);
    assert.equal(Number(element('newOrderDiscountAmount').value), 165000);
    assert.match(element('newOrderNetDisplay').textContent, /1.925.000/);
});

test('Festive Order: Products with no HCM price must evaluate to 0 in HCM region and not fallback to HN price', () => {
    const { context, element } = createDashboardContext({
        success: true,
        summary: {},
        warehouses: [
            { code: 'HAN_FESTIVE', name: 'Kho Festive Hà Nội' },
            { code: 'SGNATDI_FESTIVE', name: 'Store Q2 Thảo Điền' }
        ]
    });

    // F13201 has Hanoi price 13,000, but no HCM price (pHCM: 0, wHCM: 0)
    context.cachedProducts = [
        { code: 'F13201', name: 'Bánh Mì Baguette Mini (135g)', unit: 'PCS', pHN: 13000, pHCM: 0, wHN: 10000, wHCM: 0 }
    ];

    // Open in Hanoi first
    context.openOrderReservationModal('HAN_FESTIVE');
    context.openNewFestiveOrderModal();

    element('newOrderBarcodeInput').value = 'F13201';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));

    const item = context.findFestiveOrderItem('F13201');
    assert.ok(item, 'Item F13201 should exist');
    assert.equal(item.unitPrice, 13000, 'HN price should be 13,000');
    assert.equal(Number(element('newOrderGrossAmount').value), 13000);

    // Switch warehouse to HCM (SGNATDI_FESTIVE)
    context.onFestiveOrderWarehouseChange('SGNATDI_FESTIVE');
    assert.match(element('newOrderPricingRegionBadge').textContent, /TP\.HCM|Hồ Chí Minh/i);

    // Price must NOT stay at 13,000; it must reset to 0 since HCM has no price
    assert.equal(item.unitPrice, 0, 'Price in HCM warehouse should be 0 when no HCM price exists');
    assert.equal(item.grossAmount, 0);
    assert.equal(item.totalAmount, 0);
    assert.equal(Number(element('newOrderGrossAmount').value), 0);

    // Warning indicator should be rendered in table
    const tableHtml = element('newOrderProductsTableBody').innerHTML;
    assert.match(tableHtml, /Chưa có giá HCM/);
});

test('Festive Order: No discount stacking - Each product receives exactly 1 discount type at a time (Line vs Order)', () => {
    const { context, element } = createDashboardContext({
        success: true,
        summary: {},
        warehouses: [
            { code: 'HAN_FESTIVE', name: 'Store Hanoi Centre - HANATBP' }
        ]
    });

    // Mock products matching user screenshot:
    // F132065: Bánh Mì Baguette Mini (135g) - 13,000 đ
    // F133556: Tuiles Hạnh Nhân (60g) - 48,000 đ
    // F139999: Hộp Trà Thảo Mộc - 100,000 đ
    context.cachedProducts = [
        { code: 'F132065', name: 'Bánh Mì Baguette Mini (135g)', unit: 'PCS', pHN: 13000, pHCM: 13000 },
        { code: 'F133556', name: 'Tuiles Hạnh Nhân (60g)', unit: 'PCS', pHN: 48000, pHCM: 48000 },
        { code: 'F139999', name: 'Hộp Trà Thảo Mộc (200g)', unit: 'PCS', pHN: 100000, pHCM: 100000 }
    ];

    context.openOrderReservationModal('HAN_FESTIVE');
    context.openNewFestiveOrderModal();

    // 1. Scan item 1 and item 2
    element('newOrderBarcodeInput').value = 'F132065';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));
    element('newOrderBarcodeInput').value = 'F133556';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));

    const item1 = context.findFestiveOrderItem('F132065');
    const item2 = context.findFestiveOrderItem('F133556');

    assert.equal(item1.unitPrice, 13000);
    assert.equal(item2.unitPrice, 48000);
    assert.equal(Number(element('newOrderGrossAmount').value), 61000);

    // 2. Apply Line-level discounts matching user screenshot:
    // Line 1: 8% on 13,000 đ = 1,040 đ -> Net = 11,960 đ
    // Line 2: 5% on 48,000 đ = 2,400 đ -> Net = 45,600 đ
    context.updateFestiveOrderItemDiscount('F132065', 8);
    context.updateFestiveOrderItemDiscount('F133556', 5);

    assert.equal(item1.discountPercent, 8);
    assert.equal(item1.discountAmount, 1040);
    assert.equal(item1.totalAmount, 11960);
    assert.equal(item1.discountType, 'LINE');

    assert.equal(item2.discountPercent, 5);
    assert.equal(item2.discountAmount, 2400);
    assert.equal(item2.totalAmount, 45600);
    assert.equal(item2.discountType, 'LINE');

    // Crucial check: newOrderDiscountPercent MUST NOT be overwritten with weighted average 5.64%!
    // It remains 0 because order-level discount was not set.
    assert.equal(Number(element('newOrderDiscountPercent').value), 0);
    assert.equal(Number(element('newOrderDiscountAmount').value), 3440);
    assert.match(element('newOrderNetDisplay').textContent, /57\.560/);
    assert.match(element('newOrderBalanceDisplay').textContent, /57\.560/);
    assert.match(element('newOrderDiscountVNDBadge').textContent, /3\.440.*Theo dòng/);

    // Verify rendered table displays 'CK dòng' badge for both items
    const tableHtml1 = element('newOrderProductsTableBody').innerHTML;
    assert.ok(tableHtml1.includes('CK dòng'), 'Table should show CK dòng badge');

    // 3. Test Non-Stacking: User inputs 10% in Header Order Discount
    element('newOrderDiscountPercent').value = 10;
    context.updateFestiveFinancialCalculations('header');

    // Products with existing line discount MUST NOT be stacked with order discount!
    // Item 1 must stay at 8% (not 10%, not 18%)
    // Item 2 must stay at 5% (not 10%, not 15%)
    assert.equal(item1.discountPercent, 8);
    assert.equal(item1.discountAmount, 1040);
    assert.equal(item2.discountPercent, 5);
    assert.equal(item2.discountAmount, 2400);
    assert.equal(Number(element('newOrderDiscountAmount').value), 3440);

    // 4. Now add Item 3 (which has no custom line discount)
    element('newOrderBarcodeInput').value = 'F139999';
    context.handleFestiveBarcodeScan(element('newOrderBarcodeInput'));

    const item3 = context.findFestiveOrderItem('F139999');
    assert.ok(item3);
    assert.equal(item3.unitPrice, 100000);
    // Item 3 has no line discount, so it inherits the 10% Order discount
    assert.equal(item3.discountPercent, 10);
    assert.equal(item3.discountAmount, 10000);
    assert.equal(item3.totalAmount, 90000);
    assert.equal(item3.discountType, 'ORDER');

    // Gross: 13k + 48k + 100k = 161k
    // Total discount: 1040 (Line 1) + 2400 (Line 2) + 10000 (Line 3 Order) = 13,440 đ
    // Net: 161,000 - 13,440 = 147,560 đ
    assert.equal(Number(element('newOrderGrossAmount').value), 161000);
    assert.equal(Number(element('newOrderDiscountAmount').value), 13440);
    assert.match(element('newOrderNetDisplay').textContent, /147\.560/);

    // 5. User changes Item 3 to custom Line discount 15%
    context.updateFestiveOrderItemDiscount('F139999', 15);
    assert.equal(item3.discountPercent, 15);
    assert.equal(item3.discountAmount, 15000);
    assert.equal(item3.discountType, 'LINE');
    // Total discount: 1040 + 2400 + 15000 = 18,440 đ
    assert.equal(Number(element('newOrderDiscountAmount').value), 18440);

    // 6. Test 'Apply to all lines' button
    context.applyFestiveOrderDiscountToAllLines();
    assert.equal(item1.discountPercent, 10);
    assert.equal(item1.discountAmount, 1300);
    assert.equal(item2.discountPercent, 10);
    assert.equal(item2.discountAmount, 4800);
    assert.equal(item3.discountPercent, 10);
    assert.equal(item3.discountAmount, 10000);
    // Total discount: 1300 + 4800 + 10000 = 16,100 đ
    assert.equal(Number(element('newOrderDiscountAmount').value), 16100);
    assert.match(element('newOrderNetDisplay').textContent, /144\.900/);
});

test('Festive Movement Journal: shows reason list, opens dedicated MJ form, supports positive/negative quantities to add/subtract stock, and posts to ledger', () => {
    const workspace = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');

    // 1. Verify HTML modal contains the required reasons
    assert.match(workspace, /id="festiveMovementJournalModal"/);
    assert.match(workspace, /openFestiveMovementJournalForm\('ADD_STOCK',\s*'Thêm số lượng'/);
    assert.match(workspace, /openFestiveMovementJournalForm\('SCRAP',\s*'Hủy hàng'/);
    assert.match(workspace, /openFestiveMovementJournalForm\('EXPIRED',\s*'Hàng hết date'/);
    assert.match(workspace, /openFestiveMovementJournalForm\('STOCK_ADJUST',\s*'Điều chỉnh kiểm kê'/);
    assert.match(workspace, /openFestiveMovementJournalForm\('SAMPLING',\s*'Khuyến mại khách dùng thử'/);

    // 2. Verify dedicated Movement Journal form modal and fields
    assert.match(workspace, /id="festiveMJFormModal"/);
    assert.match(workspace, /id="festiveMJReasonBadge"/);
    assert.match(workspace, /id="festiveMJVoucherNumber"/);
    assert.match(workspace, /id="festiveMJWarehouseSelect"/);
    assert.match(workspace, /id="festiveMJDate"/);
    assert.match(workspace, /id="festiveMJReason"/);
    assert.match(workspace, /id="festiveMJNote"/);
    assert.match(workspace, /id="festiveMJItemsTableBody"/);
    assert.match(workspace, /id="festiveMJTotalLines"/);
    assert.match(workspace, /id="festiveMJTotalPositive"/);
    assert.match(workspace, /id="festiveMJTotalNegative"/);
    assert.match(workspace, /id="festiveMJNetChange"/);
    assert.match(workspace, /saveFestiveMovementJournal\(true\)/);
    assert.match(workspace, /saveFestiveMovementJournal\(false\)/);

    // 3. Controller execution test
    const { context, element } = createDashboardContext({
        success: true,
        stores: [
            { festiveWarehouse: 'SITE-1_FESTIVE', name: 'Kho Festive Hà Nội', code: 'HN' },
            { festiveWarehouse: 'SITE-2_FESTIVE', name: 'Kho Festive HCM', code: 'HCM' }
        ],
        vouchers: []
    });

    context.refreshFestiveWarehouseDashboard();

    // Open Movement Journal Form with 'Hàng hết date' (-1 default sign)
    context.openFestiveMovementJournalForm('EXPIRED', 'Hàng hết date', -1);
    assert.equal(element('festiveMJReasonBadge').textContent, 'Hàng hết date');
    assert.equal(element('festiveMJReason').value, 'Hàng hết date');
    assert.match(element('festiveMJVoucherNumber').value, /^MJEXP-SITE-1_FESTIVE-\d{6}$/);
    assert.equal(element('festiveMJFormModal').style.display, 'flex');

    // Add item with positive quantity (+10: Cộng tồn kho)
    context.addFestiveMJItemRow({
        code: 'SP-PLUS',
        name: 'Sản phẩm bổ sung',
        unit: 'Hộp',
        onHand: 20,
        quantity: 10
    });

    // Add item with negative quantity (-4: Trừ tồn kho hết date)
    context.addFestiveMJItemRow({
        code: 'SP-MINUS',
        name: 'Sản phẩm hết hạn',
        unit: 'Chai',
        onHand: 15,
        quantity: -4
    });

    // Verify realtime summary:
    // Total lines = 2 (initial blank row has empty code, so 2 valid lines)
    assert.equal(Number(element('festiveMJTotalLines').textContent), 2);
    assert.equal(element('festiveMJTotalPositive').textContent, '+10');
    assert.equal(element('festiveMJTotalNegative').textContent, '-4');
    assert.equal(element('festiveMJNetChange').textContent, '+6');

    // Test toggle sign: change SP-PLUS (index 1) to negative
    context.toggleFestiveMJItemSign(1, -1);
    assert.equal(element('festiveMJTotalPositive').textContent, '+0');
    assert.equal(element('festiveMJTotalNegative').textContent, '-14');
    assert.equal(element('festiveMJNetChange').textContent, '-14');

    // Toggle back to positive
    context.toggleFestiveMJItemSign(1, 1);
    assert.equal(element('festiveMJTotalPositive').textContent, '+10');
    assert.equal(element('festiveMJTotalNegative').textContent, '-4');
    assert.equal(element('festiveMJNetChange').textContent, '+6');

    // Save & Post voucher (mock mode)
    context.saveFestiveMovementJournal(false);
    assert.equal(element('festiveMJFormModal').style.display, 'none');

    // Verify voucher was saved as Movement Journal
    const vouchers = context.dashboardData.vouchers;
    assert.equal(vouchers.length, 1);
    assert.equal(vouchers[0].action, 'MOVEMENT_JOURNAL');
    assert.equal(vouchers[0].type, 'MJ');
    assert.equal(vouchers[0].reason, 'Hàng hết date');
    assert.equal(vouchers[0].items.length, 2);
    assert.equal(vouchers[0].items[0].quantity, 10);
    assert.equal(vouchers[0].items[1].quantity, -4);
});

test('Enhanced Festive Movement Journal: Full-screen modal, direct Excel paste (SKU + Qty), draggable columns with account-specific persistence, and collapsible header', () => {
    const workspace = fs.readFileSync(path.join(root, 'view_festive_warehouse.html'), 'utf8');

    // 1. Verify Full-screen layout attributes and elements
    assert.match(workspace, /id="festiveMJFormModal"[^>]*style="[^"]*width:\s*100vw;[^"]*height:\s*100vh;/);
    assert.match(workspace, /Toàn Màn Hình/);
    assert.match(workspace, /id="festiveMJBarcodeInput"/);
    assert.match(workspace, /id="btnToggleFestiveMJHeader"/);
    assert.match(workspace, /id="festiveMJHeaderCompactBar"/);
    assert.match(workspace, /id="festiveMJHeaderSection"/);
    assert.match(workspace, /id="festiveMJTableHead"/);
    assert.match(workspace, /id="festiveMJPasteExcelModal"/);
    assert.match(workspace, /id="festiveMJPasteExcelInput"/);

    // 2. Controller execution test
    const { context, element } = createDashboardContext({
        success: true,
        stores: [
            { festiveWarehouse: 'HANATBP_FESTIVE', name: 'Store Hanoi Centre', code: 'HN' }
        ],
        vouchers: []
    }, [], {
        stock: [
            { code: 'SKU-A', name: 'Vang Đỏ Chile', unit: 'Chai', qty: 50 },
            { code: 'SKU-B', name: 'Bánh Quy Bơ', unit: 'Hộp', qty: 120 }
        ]
    });

    context.refreshFestiveWarehouseDashboard();

    // Set currentUser and test account-specific column persistence
    context.currentUser = 'user_festive_lead';
    context.openFestiveMovementJournalForm('ADD_STOCK', 'Thêm số lượng', 1);

    // Verify user indicator
    assert.match(element('festiveMJUserContextIndicator').textContent, /user_festive_lead/);

    // Verify drag & drop column reordering and saving
    const initialOrder = context.getFestiveMJColumnOrder();
    assert.equal(initialOrder[0], 'stt');
    assert.equal(initialOrder[1], 'code');

    // Reorder: move 'code' to position 0
    const reordered = ['code', 'stt', 'name', 'unit', 'onHand', 'qty', 'afterStock', 'reserved', 'availableAfter', 'note', 'action'];
    context.saveFestiveMJColumnOrder(reordered);
    assert.equal(JSON.stringify(context.getFestiveMJColumnOrder()), JSON.stringify(reordered));

    // Verify Excel paste parser with multi-column tabular data (Mã SKU [Tab] Số lượng)
    const excelData = "SKU-A\t15\nSKU-B\t30\nSKU-NEW\t8";
    const importedCount = context.parseAndApplyFestiveMJPastedData(excelData, { replace: true, autoSign: true });
    assert.equal(importedCount, 3);

    // Verify items in table
    const items = context.festiveMJItems;
    assert.equal(items.length, 3);
    assert.equal(items[0].code, 'SKU-A');
    assert.equal(items[0].name, 'Vang Đỏ Chile');
    assert.equal(items[0].unit, 'Chai');
    assert.equal(items[0].onHand, 50);
    assert.equal(items[0].quantity, 15);

    // Verify name and unit are read-only view elements, not inputs, and onHand has no 'đ' symbol
    const tableHtml = element('festiveMJItemsTableBody').innerHTML;
    assert.doesNotMatch(tableHtml, /<input[^>]+value="Vang Đỏ Chile"/);
    assert.doesNotMatch(tableHtml, /<input[^>]+value="Chai"/);
    assert.match(tableHtml, /Vang Đỏ Chile/);
    assert.match(tableHtml, /Chai/);
    assert.doesNotMatch(tableHtml, /50\s*[đ₫]/);

    assert.equal(items[1].code, 'SKU-B');
    assert.equal(items[1].name, 'Bánh Quy Bơ');
    assert.equal(items[1].unit, 'Hộp');
    assert.equal(items[1].onHand, 120);
    assert.equal(items[1].quantity, 30);

    assert.equal(items[2].code, 'SKU-NEW');
    assert.equal(items[2].quantity, 8);

    // Verify totals summary
    assert.equal(element('festiveMJTotalLines').textContent, '3');
    assert.equal(element('festiveMJTotalPositive').textContent, '+53');
    assert.equal(element('festiveMJNetChange').textContent, '+53');

    // Test header collapse and expansion
    context.toggleFestiveMJHeaderCollapse();
    assert.equal(element('festiveMJHeaderSection').style.display, 'none');
    assert.equal(element('festiveMJHeaderCompactBar').style.display, 'flex');

    context.toggleFestiveMJHeaderCollapse();
    assert.equal(element('festiveMJHeaderSection').style.display, 'block');
    assert.equal(element('festiveMJHeaderCompactBar').style.display, 'none');
});

test('Festive Order Detail: Add, edit, remove products, modify order info, save changes, and delete order', () => {
    const testOrder = {
        id: 'DH-SO-FESTIVE-999',
        orderNumber: 'SO-FESTIVE-999',
        customer: 'Công Ty CP Sao Mai',
        phone: '0912345678',
        festiveWarehouse: 'HANATBP_FESTIVE',
        taxCode: '0101234567',
        email: 'contact@saomai.vn',
        address: '123 Đường Láng, Hà Nội',
        qty: 10,
        deposit: 500000,
        grossAmount: 1500000,
        discountAmount: 150000,
        netAmount: 1350000,
        deliveryDate: '2026-12-15',
        stockAvailable: true,
        status: 'RESERVED',
        notes: 'Giao giờ hành chính',
        items: [
            {
                code: 'SKU-A', name: 'Vang Đỏ Chile', unit: 'Chai', qty: 10, unitPrice: 150000,
                discountPercent: 10, discountAmount: 150000, totalAmount: 1350000, grossAmount: 1500000
            }
        ]
    };

    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'HANATBP_FESTIVE' }],
        vouchers: []
    }, [testOrder]);

    context.festiveStockLoaded = true;
    context.currentReservationWarehouseCode = 'HANATBP_FESTIVE';
    context.openOrderReservationModal('HANATBP_FESTIVE');
    assert.match(element('reservationTableBody').innerHTML, /1[.,]?350[.,]?000 đ/);
    assert.match(element('resOrderCountDisplay').textContent, /Tổng tiền: 1[.,]?350[.,]?000 đ/);
    context.productCache = [
        { code: 'SKU-A', name: 'Vang Đỏ Chile', unit: 'Chai', onHand: 50, priceHN: 150000, priceHCM: 155000 },
        { code: 'SKU-B', name: 'Bánh Quy Bơ', unit: 'Hộp', onHand: 100, priceHN: 60000, priceHCM: 62000 },
        { code: 'SKU-C', name: 'Trà Oolong', unit: 'Gói', onHand: 80, priceHN: 45000, priceHCM: 45000 }
    ];

    // 1. Mở modal chi tiết đơn hàng
    context.openFestiveOrderDetail('DH-SO-FESTIVE-999');
    assert.equal(element('festiveOrderDetailModal').style.display, 'flex');
    assert.match(element('detailOrderTitle').textContent, /SO-FESTIVE-999/);
    assert.equal(element('detailCardCustomer').textContent, 'Công Ty CP Sao Mai');

    // 2. Thêm sản phẩm SKU-B vào đơn
    element('detailOrderBarcodeInput').value = 'SKU-B';
    context.addFestiveDetailOrderItem();
    assert.equal(context.currentEditingOrderDetail.items.length, 2);
    assert.equal(context.currentEditingOrderDetail.items[1].code, 'SKU-B');
    assert.equal(context.currentEditingOrderDetail.items[1].qty, 1);

    // 3. Tăng/giảm và cập nhật số lượng
    context.adjustFestiveDetailItemQty('SKU-B', 4); // 1 + 4 = 5
    assert.equal(context.currentEditingOrderDetail.items[1].qty, 5);

    context.updateFestiveDetailItemQty('SKU-A', 15);
    assert.equal(context.currentEditingOrderDetail.items[0].qty, 15);

    // 4. Áp dụng số lượng hàng loạt
    element('detailBatchAllItemsQty').value = '20';
    context.applyBatchQtyToDetailItems();
    assert.equal(context.currentEditingOrderDetail.items[0].qty, 20);
    assert.equal(context.currentEditingOrderDetail.items[1].qty, 20);

    // 5. Thêm tiếp SKU-C rồi xóa SKU-B
    element('detailOrderBarcodeInput').value = 'SKU-C';
    context.addFestiveDetailOrderItem();
    assert.equal(context.currentEditingOrderDetail.items.length, 3);

    // Xác nhận xóa mặt hàng qua ERP dialog (không dùng native confirm)
    context.removeFestiveDetailOrderItem('SKU-B');
    assert.equal(element('festiveErpConfirmModal').style.display, 'flex');
    context.closeFestiveErpConfirmDialog(true);
    assert.equal(context.currentEditingOrderDetail.items.length, 2);
    assert.equal(context.currentEditingOrderDetail.items.some(it => it.code === 'SKU-B'), false);

    // 6. Chỉnh sửa thông tin đơn hàng qua sub-modal
    context.openFestiveOrderEditInfoModal();
    assert.equal(element('festiveOrderEditInfoModal').style.display, 'flex');
    assert.equal(element('editOrderCustomer').value, 'Công Ty CP Sao Mai');

    element('editOrderCustomer').value = 'Tập Đoàn Sao Mai Group';
    element('editOrderPhone').value = '0988889999';
    element('editOrderDeposit').value = '1000000';
    element('editOrderNotes').value = 'Giao trước 10h sáng';
    context.saveFestiveOrderEditInfo();

    assert.equal(element('festiveOrderEditInfoModal').style.display, 'none');
    assert.equal(context.currentEditingOrderDetail.customer, 'Tập Đoàn Sao Mai Group');
    assert.equal(context.currentEditingOrderDetail.phone, '0988889999');
    assert.equal(context.currentEditingOrderDetail.deposit, 1000000);
    assert.equal(element('detailCardCustomer').textContent, 'Tập Đoàn Sao Mai Group');

    // 7. Lưu thay đổi đơn hàng
    context.saveFestiveOrderDetailChanges();
    assert.match(element('reservationTableBody').innerHTML, /Tập Đoàn Sao Mai Group/);
    assert.equal(context.currentEditingOrderDetail.discountAmount, 300000);
    assert.equal(context.currentEditingOrderDetail.netAmount, 2745000);
    assert.match(element('reservationTableBody').innerHTML, /2[.,]?745[.,]?000 đ/);
    assert.match(element('resOrderCountDisplay').textContent, /Tổng tiền: 2[.,]?745[.,]?000 đ/);

    // 8. Xóa đơn hàng qua ERP dialog
    context.deleteFestiveOrderFromDetail('DH-SO-FESTIVE-999');
    assert.equal(element('festiveErpConfirmModal').style.display, 'flex');
    context.closeFestiveErpConfirmDialog(true);
    assert.doesNotMatch(element('reservationTableBody').innerHTML, /Tập Đoàn Sao Mai Group/);
    assert.match(element('resOrderCountDisplay').textContent, /Tổng tiền: 0 đ/);
    assert.equal(element('festiveOrderDetailModal').style.display, 'none');
});

test('Festive Order: Rounds floating-point prices/totals, supports multi-quantity & paste SKU entry, and deduplicates SO numbers', () => {
    const serverOrders = [
        {
            id: 'DH-SOHANATBPFESTIVE000001',
            orderNumber: 'SO-HANATBP_FESTIVE-000001',
            customer: 'CÔNG TY CŨ (BẢN CŨ)',
            phone: '0900000001',
            festiveWarehouse: 'HANATBP_FESTIVE',
            qty: 1,
            grossAmount: 99000,
            discountAmount: 0,
            netAmount: 99000,
            status: 'UNALLOCATED',
            updatedAt: '2026-12-09T01:00:00Z',
            items: [{ code: 'F119087', name: 'Hạt Mắc-Ca', qty: 1, unitPrice: 99000, totalAmount: 99000 }]
        },
        {
            id: 'DH-SOHANATBPFESTIVE000001',
            orderNumber: 'SO-HANATBP_FESTIVE-000001',
            customer: 'CÔNG TY MỚI NHẤT',
            phone: '0900000002',
            festiveWarehouse: 'HANATBP_FESTIVE',
            qty: 2,
            grossAmount: 198000,
            discountAmount: 0,
            netAmount: 198000,
            status: 'UNALLOCATED',
            updatedAt: '2026-12-09T02:00:00Z',
            items: [{ code: 'F119087', name: 'Hạt Mắc-Ca', qty: 2, unitPrice: 99000, totalAmount: 198000 }]
        }
    ];

    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ name: 'Kho Tổng Miền Bắc', code: 'HANATBP_FESTIVE', festiveWarehouse: 'HANATBP_FESTIVE' }],
        vouchers: []
    }, serverOrders, {
        warehouse: 'HANATBP_FESTIVE',
        stock: [
            { code: 'F119087', name: 'Hạt Mắc-Ca Sấy Nguyên Vỏ', unit: 'Gói', qty: 500 },
            { code: 'F132065', name: 'Hộp Rượu Dahlia', unit: 'Hộp', qty: 200 },
            { code: 'BOX20X30', name: 'Hộp Quà 20x30', unit: 'Cái', qty: 200 }
        ],
        bom: []
    });

    context.productCache = [
        { i: 'F119087', n: 'Hạt Mắc-Ca Sấy Nguyên Vỏ', u: 'Gói', pHN: 90000 * 1.1, pHCM: 99000.00000000001 },
        { i: 'F132065', n: 'Hộp Rượu Dahlia', u: 'Hộp', pHN: 350000.49, pHCM: 350000.49 },
        { i: 'BOX20X30', n: 'Hộp Quà 20x30', u: 'Cái', pHN: 25000, pHCM: 25000 }
    ];

    let savedPayloads = [];
    context.google = {
        script: {
            run: {
                withSuccessHandler(fn) { this._success = fn; return this; },
                withFailureHandler(fn) { this._fail = fn; return this; },
                getFestiveInventoryData(token, wh) {
                    if (this._success) this._success({
                        warehouse: wh || 'ALL',
                        stock: [
                            { code: 'F119087', name: 'Hạt Mắc-Ca Sấy Nguyên Vỏ', unit: 'Gói', qty: 500 },
                            { code: 'F132065', name: 'Hộp Rượu Dahlia', unit: 'Hộp', qty: 200 },
                            { code: 'BOX20X30', name: 'Hộp Quà 20x30', unit: 'Cái', qty: 200 }
                        ],
                        bom: []
                    });
                },
                getFestiveOrders(token, wh) {
                    if (this._success) this._success({ success: true, orders: serverOrders });
                },
                saveFestiveHamperOrder(token, payload) {
                    savedPayloads.push(payload);
                    const assignedNum = 'SO-HANATBP_FESTIVE-000002';
                    if (this._success) {
                        this._success({
                            success: true,
                            order: Object.assign({}, payload, {
                                id: 'DH-' + assignedNum.replace(/[^a-zA-Z0-9]/g, ''),
                                orderNumber: assignedNum
                            })
                        });
                    }
                }
            }
        }
    };

    // 1. Duplicate SO-000001 from server is deduplicated, keeping latest updatedAt
    context.openOrderReservationModal('HANATBP_FESTIVE');
    const tbodyHtml = element('reservationTableBody').innerHTML;
    assert.equal(tbodyHtml.match(/SO-HANATBP_FESTIVE-000001/g).length, 1);
    assert.match(tbodyHtml, /CÔNG TY MỚI NHẤT/);
    assert.doesNotMatch(tbodyHtml, /CÔNG TY CŨ \(BẢN CŨ\)/);

    // 2. Open new order modal -> auto SO number increments to 000002
    context.openNewFestiveOrderModal();
    assert.equal(element('newOrderNumber').value, 'SO-HANATBP_FESTIVE-000002');

    // 3. Floating-point unit price (90000 * 1.1 = 99000.00000000001) must round cleanly to 99000
    element('festiveBarcodeInput').value = 'F119087*10';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    assert.equal(element('newOrderTotalQtyCount').textContent, '10');
    assert.equal(element('newOrderGrossAmount').value, '990000');
    assert.doesNotMatch(element('newOrderProductsTableBody').innerHTML, /99000\.0000/);
    assert.match(element('newOrderProductsTableBody').innerHTML, /value="99000"/);

    // 4. Space-separated qty & SKU containing X without space (BOX20X30)
    element('festiveBarcodeInput').value = 'F132065 5';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    element('festiveBarcodeInput').value = 'BOX20X30';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    assert.equal(element('newOrderTotalQtyCount').textContent, '16'); // 10 + 5 + 1
    assert.equal(element('newOrderGrossAmount').value, String(990000 + 5 * 350000 + 25000));

    // 5. Excel multi-line tab-separated paste into #festiveBarcodeInput
    let pastePrevented = false;
    context.handleFestiveBarcodePaste({
        clipboardData: { getData: () => 'F119087\t15\nF132065, 5' },
        preventDefault: () => { pastePrevented = true; }
    }, element('festiveBarcodeInput'));
    assert.equal(pastePrevented, true);
    assert.equal(element('newOrderTotalQtyCount').textContent, '36'); // 16 + 15 + 5

    // 6. Save sends isNew: true and does not duplicate SO-000002
    element('newOrderCustomer').value = 'Công Ty Kiểm Thử';
    element('newOrderPhone').value = '0912345678';
    context.saveNewFestiveHamperOrder();
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].isNew, true);
    assert.equal(savedPayloads[0].grossAmount, 25 * 99000 + 10 * 350000 + 25000);
    assert.equal(element('reservationTableBody').innerHTML.match(/SO-HANATBP_FESTIVE-000002/g).length, 1);
});

test('Festive Order: Keeps duplicate SKU rows separate with newest on top and supports multi-option ERP stock, detail grouping, and export', () => {
    const serverOrders = [];
    const addedVoucherRows = [];

    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ name: 'Kho Tổng Miền Bắc', code: 'HANATBP_FESTIVE', festiveWarehouse: 'HANATBP_FESTIVE' }],
        vouchers: []
    }, serverOrders, {
        warehouse: 'HANATBP_FESTIVE',
        stock: [
            { code: 'SKU-WINE', name: 'Rượu Vang Đỏ', unit: 'Chai', qty: 10 },
            { code: 'SKU-CAKE', name: 'Bánh Quy Bơ', unit: 'Hộp', qty: 50 }
        ],
        bom: []
    });

    context.productCache = [
        { i: 'SKU-WINE', n: 'Rượu Vang Đỏ', u: 'Chai', pHN: 200000, pHCM: 200000 },
        { i: 'SKU-CAKE', n: 'Bánh Quy Bơ', u: 'Hộp', pHN: 100000, pHCM: 100000 }
    ];

    context.openWarehouseVoucherModal = () => {};
    context.addVoucherItemRow = (row) => { addedVoucherRows.push(row); };
    context.recalculateVoucherTotals = () => {};

    let savedPayloads = [];
    context.google = {
        script: {
            run: {
                withSuccessHandler(fn) { this._success = fn; return this; },
                withFailureHandler(fn) { this._fail = fn; return this; },
                getFestiveInventoryData(token, wh) {
                    if (this._success) this._success({
                        warehouse: wh || 'ALL',
                        stock: [
                            { code: 'SKU-WINE', name: 'Rượu Vang Đỏ', unit: 'Chai', qty: 10 },
                            { code: 'SKU-CAKE', name: 'Bánh Quy Bơ', unit: 'Hộp', qty: 50 }
                        ],
                        bom: []
                    });
                },
                getFestiveOrders(token, wh) {
                    if (this._success) this._success({ success: true, orders: serverOrders });
                },
                saveFestiveHamperOrder(token, payload) {
                    savedPayloads.push(payload);
                    if (this._success) {
                        this._success({
                            success: true,
                            order: Object.assign({}, payload, {
                                id: 'DH-' + payload.orderNumber.replace(/[^a-zA-Z0-9]/g, '')
                            })
                        });
                    }
                }
            }
        }
    };

    context.openOrderReservationModal('HANATBP_FESTIVE');
    context.openNewFestiveOrderModal();
    assert.equal(element('newOrderNumber').value, 'SO-HANATBP_FESTIVE-000001');

    // 1. Scan SKU-WINE twice (qty 3, then qty 4) and SKU-CAKE once -> no merging, newest at index 0
    element('festiveBarcodeInput').value = 'SKU-WINE*3';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    element('festiveBarcodeInput').value = 'SKU-CAKE*2';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    element('festiveBarcodeInput').value = 'SKU-WINE*4';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));

    // Most recently entered item (SKU-WINE*4) must be Row #1 (top of rendered table)
    const tableBodyHtml1 = element('newOrderProductsTableBody').innerHTML;
    const firstWineIdx = tableBodyHtml1.indexOf('SKU-WINE');
    const cakeIdx = tableBodyHtml1.indexOf('SKU-CAKE');
    assert.ok(firstWineIdx > -1 && cakeIdx > -1 && firstWineIdx < cakeIdx, 'Newest SKU-WINE*4 row must appear above SKU-CAKE');
    assert.equal(tableBodyHtml1.match(/<div>SKU-WINE<\/div>/g).length, 2, 'Duplicate SKU must remain 2 separate rows');
    assert.equal(tableBodyHtml1.match(/<tr\b/g).length, 3, 'Table must have 3 separate rows total');
    assert.equal(element('newOrderTotalItemsCount').textContent, '3');
    assert.equal(element('newOrderTotalQtyCount').textContent, '9'); // 3 + 2 + 4

    // Edit only the newest row's qty (index 0) without affecting the older SKU-WINE row (index 2)
    const topWineLine = context.findFestiveOrderItem(0);
    const oldWineLine = context.findFestiveOrderItem(2);
    assert.equal(topWineLine.qty, 4);
    assert.equal(oldWineLine.qty, 3);
    context.updateFestiveOrderItemQty(topWineLine.lineId, 2);
    assert.equal(topWineLine.qty, 2);
    assert.equal(oldWineLine.qty, 3);

    // 2. Add Option B (SO-HANATBP_FESTIVE-000001B) and scan SKU-WINE*6 (3 + 2 + 6 = 11 > onHand 10 => SHORTAGE!)
    context.addNewFestiveOrderOption();
    assert.match(element('newOrderOptionsBar').innerHTML, /SO-HANATBP_FESTIVE-000001B/);

    element('festiveBarcodeInput').value = 'SKU-WINE*6';
    context.handleFestiveBarcodeScan(element('festiveBarcodeInput'));
    assert.match(element('newOrderStockStatusBadge').innerHTML, /Thiếu linh kiện/, 'Cumulative demand 11 > 10 across options must trigger shortage');

    // Adjust Option B's SKU-WINE down to 4 (3 + 2 + 4 = 9 <= 10 => ENOUGH!)
    const optBWineLine = context.findFestiveOrderItem(0);
    assert.equal(optBWineLine.optionKey, 'B');
    assert.equal(optBWineLine.optionCode, 'SO-HANATBP_FESTIVE-000001B');
    context.updateFestiveOrderItemQty(optBWineLine.lineId, 4);
    assert.match(element('newOrderStockStatusBadge').innerHTML, /Đủ tồn kho/);

    // 3. Save multi-option order -> outer table shows ONLY parent SO-HANATBP_FESTIVE-000001 with Option badge
    element('newOrderCustomer').value = 'Công Ty Đa Option';
    element('newOrderPhone').value = '0988776655';
    context.saveNewFestiveHamperOrder();
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].items.length, 4);
    assert.equal(savedPayloads[0].status, 'RESERVED');

    const outerHtml = element('reservationTableBody').innerHTML;
    assert.equal(outerHtml.match(/SO-HANATBP_FESTIVE-000001/g).length, 1, 'Outer table shows only parent order number');
    assert.doesNotMatch(outerHtml, /SO-HANATBP_FESTIVE-000001A/);
    assert.doesNotMatch(outerHtml, /SO-HANATBP_FESTIVE-000001B/);
    assert.match(outerHtml, /2 Option: A, B/);

    // 4. Open Order Detail -> shows grouped sections for Option A & Option B separately
    context.openFestiveOrderDetail('DH-SOHANATBPFESTIVE000001');
    const detailHtml = element('orderDetailBomTableBody').innerHTML;
    assert.match(detailHtml, /SO-HANATBP_FESTIVE-000001A/);
    assert.match(detailHtml, /SO-HANATBP_FESTIVE-000001B/);
    assert.match(element('detailOrderOptionsBar').innerHTML, /Option A/);
    assert.match(element('detailOrderOptionsBar').innerHTML, /Option B/);

    // 5. ERP Export Deduction -> emits voucher lines for all 4 rows across both options with optionCode notes
    context.markOrderDepositedAndDeduct('DH-SOHANATBPFESTIVE000001');
    assert.equal(addedVoucherRows.length, 4);
    assert.ok(addedVoucherRows.some(r => r.note === 'SO-HANATBP_FESTIVE-000001A' && r.code === 'SKU-WINE'));
    assert.ok(addedVoucherRows.some(r => r.note === 'SO-HANATBP_FESTIVE-000001B' && r.code === 'SKU-WINE' && r.qty === 4));
});

test('Festive Contract CRUD & ERP Dynamic Export Studio: edit, delete, presets, loading state, and direct download', async () => {
    const sampleContracts = [
        {
            contractId: 'CID-EDIT-1',
            contractNumber: 'HD-HAMPER-20261211-001',
            contractDate: '2026-12-11',
            festiveWarehouse: 'HANATBP_FESTIVE',
            customer: 'NGÂN HÀNG MIZUHO BANK, LTD.',
            taxCode: '100112140',
            address: 'Số 10 Phan Chu Trinh, Hà Nội',
            phone: '02439360000',
            email: 'ops@mizuho.example',
            contractAmount: 104671000,
            advancePercent: 50,
            advanceAmount: 52335500,
            balanceAmount: 52335500,
            penaltyPercent: 8,
            termDays: 7,
            status: 'SAVED',
            partyA: {
                name: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
                nameEn: 'GOURMET DISTRIBUTION CO., LTD',
                taxCode: '0311187079',
                email: 'hidden-partya@example.com',
                address: '41 Thảo Điền, TP.HCM',
                representative: 'SEBASTIEN LESTANG',
                position: 'Tổng Điều Hành',
                bankAccountHolder: 'CONG TY TNHH PHAN PHOI SANH DIEU',
                bankName: 'VIETCOMBANK',
                bankAccountNumber: '0071000912731'
            },
            partyB: {
                name: 'NGÂN HÀNG MIZUHO BANK, LTD.',
                taxCode: '100112140',
                representative: 'NGUYỄN THỊ PHƯƠNG THẢO',
                position: 'Trưởng phòng',
                address: 'Số 10 Phan Chu Trinh, Hà Nội'
            },
            terms: [{ titleVi: 'ĐIỀU 3: GIAO HÀNG', titleEn: 'ARTICLE 3: DELIVERY', textVi: 'Giao hàng nội thành.', textEn: 'Inner city delivery.' }]
        }
    ];

    const { context, element } = createDashboardContext({
        success: true,
        warehouses: [{ code: 'HANATBP_FESTIVE', name: 'Store Hanoi Centre' }]
    });

    const appendedAnchors = [];
    const revokedUrls = [];
    const origCreateElement = context.document.createElement;
    context.document.createElement = function (tag) {
        const el = origCreateElement.call(this, tag);
        el.click = function () {};
        return el;
    };
    context.document.body = {
        appendChild(node) { appendedAnchors.push(node); },
        removeChild() {}
    };
    context.URL = {
        createObjectURL() { return 'blob:erp-doc-123'; },
        revokeObjectURL(u) { revokedUrls.push(u); }
    };
    context.Blob = Blob;

    const dialog = element('festiveDocumentDialog');
    dialog.dataset = {};
    dialog.open = false;
    dialog.showModal = function () { this.open = true; };
    dialog.close = function () { this.open = false; };

    const linkDialog = element('festiveDocumentLink');
    linkDialog.showModal = function () { this.open = true; };
    linkDialog.close = function () { this.open = false; };
    linkDialog.querySelector = () => ({ replaceChildren() {} });

    const btnPdf = element('btnFestiveExportPdf');
    btnPdf.disabled = false;
    btnPdf.innerHTML = '<span>Tải về PDF (.pdf)</span>';
    const btnDocx = element('btnFestiveExportDocx');
    btnDocx.disabled = false;
    btnDocx.innerHTML = '<span>Tải về Word (.docx)</span>';
    const btnSave = element('btnSaveFestiveContract');
    btnSave.disabled = false;
    btnSave.innerHTML = '<span id="btnSaveFestiveContractLabel">Save Contract</span>';
    const btnDelConfirm = element('btnConfirmDeleteFestiveContract');
    btnDelConfirm.disabled = false;
    btnDelConfirm.innerHTML = '<span>Xóa vĩnh viễn</span>';
    const btnAppSave = element('btnSaveFestiveAppendix');
    btnAppSave.disabled = false;
    btnAppSave.innerHTML = 'Lưu phụ lục';
    const btnAppDelConfirm = element('btnConfirmDeleteFestiveAppendix');
    btnAppDelConfirm.disabled = false;
    btnAppDelConfirm.innerHTML = '<span>Xóa phụ lục</span>';

    const toasts = [];
    context.showToast = (msg, type) => toasts.push({ msg, type });

    const savedPayloads = [];
    const savedAppendices = [];
    const exportedAppendices = [];
    const deletedAppendixIds = [];
    const deletedIds = [];
    const fetchedUrls = [];
    let pendingExportSuccess = null;

    context.fetch = async function (url, opts) {
        fetchedUrls.push({ url, auth: opts?.headers?.Authorization });
        return {
            ok: true,
            status: 200,
            headers: { get: (h) => h.toLowerCase() === 'x-original-file-name' ? encodeURIComponent('De_nghi_thanh_toan.pdf') : null },
            async blob() { return new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }); }
        };
    };

    context.google = {
        script: {
            run: {
                withSuccessHandler(fn) { this._success = fn; return this; },
                withFailureHandler(fn) { this._fail = fn; return this; },
                getFestiveContractWarehouses(token) {
                    if (this._success) this._success({ success: true, warehouses: [{ code: 'HANATBP_FESTIVE', name: 'Store Hanoi Centre' }] });
                },
                getFestiveContracts(token, wh) {
                    if (this._success) this._success({ success: true, contracts: sampleContracts.slice(), documents: [] });
                },
                saveFestiveContract(token, payload) {
                    savedPayloads.push(payload);
                    const updated = Object.assign({}, sampleContracts[0], payload, {
                        contractId: payload.contractId || 'CID-NEW',
                        status: payload.contractStatus || 'ACTIVE'
                    });
                    sampleContracts[0] = updated;
                    if (this._success) this._success({ success: true, contract: updated });
                },
                getFestiveContract(token, id) {
                    const found = sampleContracts.find(c => c.contractId === id);
                    if (this._success) this._success(found ? { success: true, contract: found } : { success: false, message: 'NOT_FOUND' });
                },
                deleteFestiveContract(token, id) {
                    deletedIds.push(id);
                    const idx = sampleContracts.findIndex(c => c.contractId === id);
                    if (idx >= 0) sampleContracts.splice(idx, 1);
                    if (this._success) this._success({ success: true, contractId: id, message: 'Đã xóa hợp đồng thành công.' });
                },
                exportFestivePaymentRequest(token, id, format, amount, note, logo, opts) {
                    pendingExportSuccess = () => this._success({
                        success: true,
                        fileId: 'FILE-PAY-1',
                        url: '/api/files/FILE-PAY-1'
                    });
                },
                getFestiveContractAppendices(token, contractId) {
                    if (this._success) {
                        this._success({
                            success: true,
                            appendices: savedAppendices.filter(a => a.contractId === contractId)
                        });
                    }
                },
                saveFestiveContractAppendix(token, payload) {
                    const editId = String(payload && payload.appendixId || '').trim();
                    if (editId) {
                        const idx = savedAppendices.findIndex(a => a.appendixId === editId);
                        if (idx >= 0) {
                            savedAppendices[idx] = Object.assign({}, savedAppendices[idx], payload);
                            if (this._success) this._success({ success: true, updated: true, appendix: savedAppendices[idx] });
                            return;
                        }
                    }
                    const created = Object.assign({ appendixId: 'APP-' + (savedAppendices.length + 1) }, payload);
                    savedAppendices.push(created);
                    if (this._success) this._success({ success: true, updated: false, appendix: created });
                },
                deleteFestiveContractAppendix(token, appendixId) {
                    deletedAppendixIds.push(appendixId);
                    const idx = savedAppendices.findIndex(a => a.appendixId === appendixId);
                    const removed = idx >= 0 ? savedAppendices.splice(idx, 1)[0] : null;
                    if (this._success) {
                        this._success({
                            success: true,
                            appendixId,
                            appendixNumber: removed ? removed.appendixNumber : appendixId,
                            message: 'Đã xóa phụ lục thành công.'
                        });
                    }
                },
                exportFestiveContractAppendix(token, appendixId, format, logo) {
                    exportedAppendices.push({ appendixId, format });
                    if (this._success) {
                        this._success({
                            success: true,
                            fileId: 'FILE-APP-1',
                            url: '/api/files/FILE-APP-1'
                        });
                    }
                }
            }
        }
    };

    vm.runInContext(readScript('js_module_festive_warehouse.html'), context);

    // 1. Load contracts: verify date formatted DD/MM/YYYY, legacy 'SAVED' rendered as 'Hiệu lực', and Sửa/Xóa buttons rendered
    context.openFestiveContractsModal('HANATBP_FESTIVE');
    const tbodyHtml = element('festiveContractTableBody').innerHTML;
    assert.ok(tbodyHtml.includes('11/12/2026'), 'Contract date should format cleanly as DD/MM/YYYY');
    assert.ok(tbodyHtml.includes('Hiệu lực'), 'Legacy SAVED status must map to Hiệu lực instead of Đã thanh lý');
    assert.doesNotMatch(tbodyHtml, /Đã thanh lý/);
    assert.ok(tbodyHtml.includes('openEditFestiveContract(\'CID-EDIT-1\')'));
    assert.ok(tbodyHtml.includes('openDeleteFestiveContractConfirm(\'CID-EDIT-1\')'));

    // 2. Edit Contract flow
    context.openEditFestiveContract('CID-EDIT-1');
    assert.equal(element('festiveContractEditorModal').style.display, 'flex');
    assert.equal(element('contractNumber').value, 'HD-HAMPER-20261211-001');
    assert.equal(element('contractCustomer').value, 'NGÂN HÀNG MIZUHO BANK, LTD.');
    assert.equal(element('partyATaxCode').value, '0311187079');
    assert.match(element('btnSaveFestiveContractLabel').textContent, /Cập nhật/);

    element('contractStatus').value = 'DELIVERING';
    element('contractAdvancePercent').value = '60';
    context.refreshFestiveContractCalculations();
    context.saveFestiveContractFromForm(btnSave);
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].contractId, 'CID-EDIT-1');
    assert.equal(savedPayloads[0].contractStatus, 'DELIVERING');
    assert.equal(btnSave.disabled, false, 'Save button must re-enable after save completes');

    // 3. Redesigned ERP Export Studio: Payment presets, words preview, mode switching, loading state & authenticated download
    context.chooseFestiveDocument('payment', 'CID-EDIT-1');
    assert.equal(dialog.open, true);
    assert.equal(element('festiveDocumentHeading').textContent, 'Tạo giấy đề nghị thanh toán');
    assert.equal(element('festivePaymentFields').hidden, false);
    assert.equal(element('festiveLiquidationFields').hidden, true);
    assert.match(element('festiveDocTotalDisplay').textContent, /104\.671\.000/);

    context.applyFestivePaymentPreset('full');
    assert.equal(Number(element('festiveRequestAmount').value), 104671000);
    assert.match(element('festiveRequestAmountWords').textContent, /Một trăm linh bốn triệu/);

    // Switch to Liquidation and back to Payment
    context.switchFestiveDocumentKind('liquidation');
    assert.equal(element('festiveLiquidationFields').hidden, false);
    assert.equal(element('festivePaymentFields').hidden, true);
    context.switchFestiveDocumentKind('payment');

    // Trigger export -> button enters loading state and dialog stays open until RPC finishes
    context.confirmFestiveDocument('PDF', btnPdf);
    await new Promise(r => setTimeout(r, 10));
    assert.equal(btnPdf.disabled, true, 'PDF button must show loading and be disabled while generating');
    assert.equal(btnDocx.disabled, true, 'Sibling Word button must be disabled while generating');
    assert.match(btnPdf.innerHTML, /fa-spinner/);
    assert.equal(dialog.open, true, 'Dialog must remain open while generating');

    // Complete async server response -> triggers authenticated fetch download, restores buttons, closes dialog
    assert.ok(pendingExportSuccess);
    pendingExportSuccess();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(fetchedUrls.length, 1);
    assert.equal(fetchedUrls[0].url, '/api/files/FILE-PAY-1');
    assert.equal(fetchedUrls[0].auth, 'Bearer valid-session');
    assert.equal(appendedAnchors.length, 1);
    assert.equal(appendedAnchors[0].download, 'De_nghi_thanh_toan.pdf');
    assert.equal(btnPdf.disabled, false, 'PDF button must restore after download completes');
    assert.equal(btnDocx.disabled, false, 'Word button must restore after download completes');
    assert.equal(dialog.open, false, 'Dialog closes cleanly after export finishes');

    // 3b. PLHD tab directly inside Print Studio: create + export PLHD cleanly
    context.chooseFestiveDocument('appendix', 'CID-EDIT-1');
    assert.equal(dialog.open, true);
    assert.equal(element('festiveAppendixFields').hidden, false);
    assert.equal(element('festivePaymentFields').hidden, true);
    element('festiveDocAppendixNumber').value = 'PLHD-TEST-01';
    element('festiveDocAppendixRevisedAmount').value = '120000000';
    element('festiveDocAppendixNoteVi').value = 'Điều chỉnh giao 2 đợt.';
    context.confirmFestiveDocument('DOCX', btnDocx);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(savedAppendices.length, 1);
    assert.equal(savedAppendices[0].appendixNumber, 'PLHD-TEST-01');
    assert.equal(exportedAppendices.length, 1);
    assert.equal(exportedAppendices[0].format, 'DOCX');
    assert.equal(dialog.open, false);

    // 3c. Quick-View Contract Detail modal: instant summary, collapsible clauses, A4 preview & appendices tab
    context.openFestiveContractDetail('CID-EDIT-1');
    assert.equal(element('festiveContractDetailModal').style.display, 'flex');
    assert.equal(element('festiveContractDetailTitle').textContent, 'HD-HAMPER-20261211-001');
    assert.equal(element('festiveContractDetailStatusBadge').textContent, 'Đang giao');
    assert.match(element('festiveContractDetailSubtitle').textContent, /11\/12\/2026/);
    const detailHtml = element('festiveContractDetailBody').innerHTML;
    assert.ok(detailHtml.includes('0311187079'));
    assert.ok(detailHtml.includes('100112140'));
    assert.ok(detailHtml.includes('0071000912731'));
    assert.match(detailHtml, /Một trăm linh bốn triệu/);
    assert.ok(detailHtml.includes('ĐIỀU 1: NỘI DUNG HỢP ĐỒNG'));
    assert.ok(detailHtml.includes('ĐIỀU 2: GIÁ CẢ VÀ PHƯƠNG THỨC THANH TOÁN'));
    assert.ok(detailHtml.includes('ĐIỀU 3: GIAO HÀNG'));
    assert.ok(detailHtml.includes('PLHD-TEST-01'), 'Overview tab must immediately show contract appendices');

    context.switchFestiveContractDetailTab('preview');
    assert.equal(element('festiveDetailPanelPreview').hidden, false);
    assert.equal(element('festiveDetailPanelOverview').hidden, true);
    const previewHtml = element('festiveContractA4Preview').innerHTML;
    assert.ok(previewHtml.includes('HỢP ĐỒNG MUA BÁN'));
    assert.ok(previewHtml.includes('SALE AND PURCHASE AGREEMENT'));
    assert.ok(previewHtml.includes('1.1'));
    assert.ok(previewHtml.includes('2.1'));
    assert.ok(!previewHtml.includes('hidden-partya@example.com'), 'A4 preview must omit Party A email');
    assert.ok(previewHtml.includes('CONG TY TNHH PHAN PHOI SANH DIEU'), 'A4 preview must show Vietnamese bank account holder');
    assert.ok(previewHtml.includes('<div class="italic font-normal">GOURMET DISTRIBUTION CO., LTD</div>'), 'A4 preview must show italic non-bold English bank account holder');
    assert.ok(previewHtml.includes('<div class="italic font-normal">Joint Stock Commercial Bank for Foreign Trade of Vietnam (VIETCOMBANK)</div>'), 'A4 preview must show italic non-bold English bank name');

    context.switchFestiveContractDetailTab('appendices');
    assert.equal(element('festiveDetailPanelAppendices').hidden, false);
    assert.equal(element('festiveDetailAppendixCountBadge').textContent, '1');
    assert.ok(element('festiveContractAppendixList').innerHTML.includes('PLHD-TEST-01'));

    // Preview PLHD directly in A4 Preview tab
    context.previewFestiveAppendixA4(savedAppendices[0].appendixId);
    assert.equal(element('festiveDetailPanelPreview').hidden, false);
    assert.ok(element('festiveContractA4Preview').innerHTML.includes('PHỤ LỤC HỢP ĐỒNG'));
    assert.ok(element('festiveContractA4Preview').innerHTML.includes('CONTRACT ANNEX'));
    assert.ok(element('festiveContractA4Preview').innerHTML.includes('PLHD-TEST-01'));

    // Opening PLHD creation modal displays existing appendices with Sửa / Xóa actions
    context.openNewFestiveContractAppendix();
    assert.equal(element('festiveExistingAppendicesBox').hidden, false);
    assert.ok(element('festiveExistingAppendicesInModal').innerHTML.includes('PLHD-TEST-01'));
    assert.ok(element('festiveContractAppendixList').innerHTML.includes('openEditFestiveContractAppendix'));
    assert.ok(element('festiveContractAppendixList').innerHTML.includes('openDeleteFestiveAppendixConfirm'));
    context.closeFestiveContractAppendix();

    // Edit PLHD flow
    const createdAppId = savedAppendices[0].appendixId;
    context.openEditFestiveContractAppendix(createdAppId);
    assert.equal(element('festiveContractAppendixModal').style.display, 'flex');
    assert.equal(element('festiveAppendixModalTitle').textContent, 'Chỉnh sửa phụ lục hợp đồng');
    assert.equal(element('appendixNumber').value, 'PLHD-TEST-01');
    element('appendixNumber').value = 'PLHD-TEST-01-EDITED';
    element('appendixRevisedAmount').value = '135000000';
    context.saveFestiveContractAppendixFromForm(btnAppSave);
    assert.equal(element('festiveContractAppendixModal').style.display, 'none');
    assert.equal(savedAppendices[0].appendixNumber, 'PLHD-TEST-01-EDITED');
    assert.equal(savedAppendices[0].revisedAmount, 135000000);
    assert.ok(element('festiveContractAppendixList').innerHTML.includes('PLHD-TEST-01-EDITED'));

    // Delete PLHD flow
    context.openDeleteFestiveAppendixConfirm(createdAppId);
    assert.equal(element('festiveAppendixDeleteModal').style.display, 'flex');
    assert.equal(element('deleteAppendixNumberText').textContent, 'PLHD-TEST-01-EDITED');
    context.confirmDeleteFestiveAppendix(btnAppDelConfirm);
    assert.deepEqual(deletedAppendixIds, [createdAppId]);
    assert.equal(element('festiveAppendixDeleteModal').style.display, 'none');
    assert.equal(element('festiveDetailAppendixCountBadge').textContent, '0');
    assert.equal(savedAppendices.length, 0);

    context.closeFestiveContractDetail();
    assert.equal(element('festiveContractDetailModal').style.display, 'none');

    // 3d. Hanoi warehouse accounts automatically share Hanoi Party A profile (even when systemConfig is empty)
    context.systemConfig = {};
    context.openNewFestiveContractModal();
    assert.equal(element('contractWarehouse').value, 'HANATBP_FESTIVE');
    assert.equal(element('partyATaxCode').value, '0311187079');
    assert.equal(element('partyAName').value, 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU');
    assert.equal(element('partyANameEn').value, 'GOURMET DISTRIBUTION COMPANY LIMITED');
    assert.equal(element('partyARepresentative').value, 'NGUYỄN SƠN BÌNH');
    assert.equal(element('partyAPosition').value, 'QUẢN LÝ VẬN HÀNH');
    assert.equal(element('partyAAuthorization').value, '1811/AGM-UQ ngày 18/11/2026');
    assert.equal(element('partyAAddress').value, '41 Thảo Điền, Phường An Khánh, Thành phố Hồ Chí Minh, Việt Nam');
    assert.equal(element('partyABankAccountHolder').value, 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU');
    assert.equal(element('partyABankName').value, 'Ngân hàng TMCP Ngoại Thương Việt Nam');
    assert.equal(element('partyABankAccountNumber').value, '0071000912731');
    context.closeFestiveContractEditor();

    // 4. Delete Contract flow
    sampleContracts.push({...sampleContracts[0], contractId:'CID-KEEP-2'});
    context.loadFestiveContracts();
    assert.match(element('festiveContractTableBody').innerHTML, /Trùng số/);
    assert.match(element('festiveContractTableBody').innerHTML, /openRowFestiveAppendix[^]*?openFestiveContractDelivery/);
    context.openDeleteFestiveContractConfirm('CID-EDIT-1');
    assert.match(element('deleteContractIdentity').textContent, /CID-EDIT-1/);
    assert.equal(element('festiveContractDeleteModal').style.display, 'flex');
    assert.equal(element('deleteContractNumberText').textContent, 'HD-HAMPER-20261211-001');
    context.confirmDeleteFestiveContract(btnDelConfirm);
    assert.deepEqual(deletedIds, ['CID-EDIT-1']);
    assert.equal(sampleContracts.length, 1);
    assert.equal(sampleContracts[0].contractId, 'CID-KEEP-2');
    assert.equal(element('festiveContractDeleteModal').style.display, 'none');
    assert.equal(btnDelConfirm.disabled, false);
});

test('Contract modal z-index cascade ensures detail, PLHD, editor, and delete modals layer above contracts list', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'css_components.html'), 'utf8');
    const ruleRe = /([^{}]+)\{([^}]*)\}/g;
    const zById = {};
    let m;
    while ((m = ruleRe.exec(css)) !== null) {
        const zMatch = /z-index:\s*(\d+)\s*!important/i.exec(m[2]);
        if (!zMatch) continue;
        const z = Number(zMatch[1]);
        const ids = m[1].match(/#[A-Za-z0-9_-]+/g) || [];
        ids.forEach(id => {
            zById[id] = z;
        });
    }
    assert.ok(zById['#festiveContractsModal'] > 0);
    assert.ok(zById['#festiveContractEditorModal'] > zById['#festiveContractsModal'],
        'Contract editor must stack above contracts list');
    assert.ok(zById['#festiveContractDetailModal'] > zById['#festiveContractsModal'],
        'Contract detail quick-view must stack above contracts list');
    assert.ok(zById['#festiveContractAppendixModal'] > zById['#festiveContractDetailModal'],
        'PLHD appendix modal must stack above contract detail and contracts list');
    assert.ok(zById['#festiveClauseEditModal'] > zById['#festiveContractEditorModal'],
        'Clause editor modal must stack above contract editor');
    assert.ok(zById['#festiveContractDeleteModal'] > zById['#festiveContractDetailModal'],
        'Contract delete confirmation must stack above contract detail and contracts list');
    assert.ok(zById['#festiveAppendixDeleteModal'] > zById['#festiveContractAppendixModal'],
        'PLHD delete confirmation must stack above PLHD modal');
});
test('pasting 25,000 Festive journal rows keeps all lines editable across pages', () => {
    const { context, element } = createDashboardContext({ success: true, vouchers: [], stores: [] });
    const text = Array.from({ length: 25000 }, (_, i) => (i + 1) + '\tSKU-' + i + '\t-2').join('\n');
    assert.equal(context.parseAndApplyFestiveMJPastedData(text, { replace: true, autoSign: false }), 25000);
    assert.equal(context.festiveMJItems.length, 25000);
    assert.equal((element('festiveMJItemsTableBody').innerHTML.match(/mj-stt/g) || []).length, 100);
    context.changeFestiveMJPage(249);
    assert.match(element('festiveMJItemsTableBody').innerHTML, /SKU-24999/);
    context.onFestiveMJItemQtyChange(24999, 7);
    assert.equal(context.festiveMJItems[24999].quantity, 7);
    assert.equal(context.festiveMJItems[0].quantity, -2);
});
test('reconciled orders only propose unshipped SKU quantities across repeated lines', () => {
    const { context, element } = createDashboardContext({ success: true });
    const order = {
        id: 'DH-1', orderNumber: 'SO-1', festiveWarehouse: 'F1', status: 'RESERVED',
        fulfillment: { SKU: { ordered: 10, posted: 4, pending: 2, remaining: 6, holdAdjustment: 4 } },
        items: [{ code: 'SKU', name: 'Product', qty: 3 }, { code: 'SKU', name: 'Product', qty: 7 }]
    };
    context.google.script = { run: {
        withSuccessHandler(fn) { this.success = fn; return this; },
        withFailureHandler() { return this; },
        getFestiveReservationSnapshot() {
            this.success({ success: true, orders: [order], stocks: { F1: [{ code: 'SKU', qty: 4, pendingExportQty: 2 }] } });
        }
    } };
    context.openOrderReservationModal('F1');
    assert.equal(order.stockAvailable, true);
    assert.match(element('reservationTableBody').innerHTML, /Đã xuất một phần/);
    const draftLines = [];
    context.openWarehouseVoucherModal = () => { element('voucherNumber').value = 'PX1'; };
    context.addVoucherItemRow = line => draftLines.push(line);
    context.markOrderDepositedAndDeduct(order.id);
    assert.deepEqual(draftLines.map(line => line.qty), [4]);
});

test('Movement history filters MJ, restores signed draft lines, selects every filtered page and confirms deletion', async () => {
    const vouchers=Array.from({length:32},(_,i)=>({id:'id'+i,version:3,voucherNumber:'MJ-'+String(i).padStart(3,'0'),
        action:i===31?'IMPORT':'MOVEMENT_JOURNAL',sourceWarehouse:'S1_FESTIVE',festiveWarehouse:'S1_FESTIVE',
        status:'DRAFT',canEdit:true,canDelete:true,date:'2026-12-17',reason:'[SCRAP] Hủy hàng\nGhi chú 1',
        items:[{code:'ABC',quantity:2,ledgerAction:'EXPORT',name:'Bánh'},{code:'XYZ',quantity:4,ledgerAction:'IMPORT',name:'Trà'}]}));
    const {context:c, element:el}=createDashboardContext({success:true,stores:[{name:'S1',festiveWarehouse:'S1_FESTIVE'}],vouchers});
    c.refreshFestiveWarehouseDashboard();
    c.launchFestiveWarehouseAction('MOVEMENT_JOURNAL');
    const root=el('mjHistory');
    const click=(mj,index=0)=>root.onclick({target:{closest:()=>({dataset:{mj,index}})}});
    assert.equal(root.hidden,false);
    assert.match(el('mjCount').textContent,/31 phiếu/);
    assert.match(el('mjRows').innerHTML,/−2/);
    assert.match(el('mjRows').innerHTML,/\+4/);
    await click('detail');
    assert.match(el('mjDetail').innerHTML,/Ghi chú 1/);
    await click('back');
    el('mjCheckAll').checked=true;
    root.onchange({target:el('mjCheckAll')});
    assert.match(el('mjBulk').textContent,/31/);
    c.confirm=()=>false;
    await click('delete');
    assert.equal(c.dashboardData.vouchers.length,32);
    await click('all');
    assert.match(el('mjCount').textContent,/32 phiếu/);
    assert.equal(el('mjBulk').disabled,true);
    await click('journal');
    await click('edit');
    assert.equal(el('festiveMJVoucherNumber').value,'MJ-030');
    assert.equal(el('festiveMJNote').value,'Ghi chú 1');
    assert.equal(el('festiveMJWarehouseSelect').disabled,true);
    assert.match(el('festiveMJItemsTableBody').innerHTML,/-2/);
    c.closeFestiveMJFormModal();
    await click('new');
    assert.equal(el('festiveMovementJournalModal').style.display,'flex');
});

test('Movement preview pages 1001 lines and restores last page after full print', async () => {
    const items=Array.from({length:1001},(_,i)=>({code:'SKU-'+(10000+i),quantity:1,ledgerAction:'IMPORT'}));
    const vouchers=[{id:'mj1',voucherNumber:'MJ-1',action:'MOVEMENT_JOURNAL',sourceWarehouse:'S1_FESTIVE',festiveWarehouse:'S1_FESTIVE',status:'POSTED',date:'2026-12-17',items}];
    const {context:c,element:el,listeners}=createDashboardContext({success:true,stores:[{name:'S1',festiveWarehouse:'S1_FESTIVE'}],vouchers});
    c.refreshFestiveWarehouseDashboard();
    c.launchFestiveWarehouseAction('MOVEMENT_JOURNAL');
    const root=el('mjHistory'), html=()=>el('mjDetail').innerHTML;
    const click=mj=>root.onclick({target:{closest:()=>({dataset:{mj,index:0}})}});
    await click('detail');
    assert.equal(html().match(/SKU-\d+/g).length,100);
    await click('detailNext');
    assert.match(html(),/SKU-10100/);
    await click('detailPrev');
    assert.match(html(),/SKU-10000/);
    root.onchange({target:{id:'mjPageNumber',value:'999'}});
    assert.match(html(),/SKU-11000/);
    assert.equal(html().match(/SKU-\d+/g).length,1);
    listeners.beforeprint();
    assert.equal(html().match(/SKU-\d+/g).length,1001);
    listeners.afterprint();
    assert.equal(html().match(/SKU-\d+/g).length,1);
    await click('back');
    await click('detail');
    assert.match(html(),/SKU-10000/);
});

test('Contract Delivery uses the newest dated appendix, falls back to contract lines and keeps the cart', () => {
    const {context:c, element:el} = createDashboardContext({success:true, stores:[]}, []);
    vm.runInContext(readScript('js_module_delivery.html'), c);
    const cart = [{code:'old'}];
    c.tableData = cart;
    c.dnItems = [];
    c.openDeliveryModal = wh => assert.equal(wh, 'WH');
    const contract = {contractId:'id', contractNumber:'HD1', festiveWarehouse:'WH', partyB:{name:'B', address:'HN'},
        deliveryItems:[{code:'X', name:'Trà', qty:2, price:200}]};
    const newest = {appendixNumber:'PL2', appendixDate:'2026-12-15', revisedAmount:300,
        deliveryItems:[{code:'Y', name:'Bánh', qty:3, price:100}]};
    const appendices = [newest, {appendixNumber:'PL1', appendixDate:'2026-12-01'}];
    const runner = {
        withSuccessHandler(fn) { this.success = fn; return this; },
        withFailureHandler() { return this; },
        getFestiveContractAppendices() { this.success({success:true, contract, appendices}); }
    };
    Object.defineProperty(c.google.script,'run',{configurable:true,value:runner});
    c.openFestiveContractDelivery('id');
    assert.equal(c.tableData, cart);
    assert.equal(el('dnPoRef').value,'HD1 / PL2');
    assert.equal(el('dnAddress').value,'HN');
    assert.equal(c.dnItems[0].total,300);
    newest.deliveryItems = [];
    c.openFestiveContractDelivery('id');
    assert.equal(c.dnItems[0].code,'X');
    appendices.length = 0;
    contract.deliveryItems = [];
    c.openFestiveContractDelivery('id');
    assert.equal(el('dnPoRef').value,'HD1');
    assert.equal(c.dnItems.length,0);
    assert.match(el('dnContractSummary').textContent,/Chưa có hàng/);
});

test('Reservation pagination opens Delivery for the visible order without replacing the cart', () => {
    const orders=Array.from({length:11},(_,i)=>({id:'id'+i,orderNumber:'SO-'+(100+i),customer:'Khách '+i,
        address:'Địa chỉ '+i,phone:'0900000000',festiveWarehouse:'SITE-1_FESTIVE',status:'UNALLOCATED',
        items:[{code:'SP'+i,name:'Trà',qty:i+1,unitPrice:100}]}));
    const {context:c,element:el}=createDashboardContext({success:true,stores:[]},orders,{warehouse:'SITE-1_FESTIVE',stock:[]});
    c.openOrderReservationModal('SITE-1_FESTIVE');
    const rows=()=>el('reservationTableBody').innerHTML;
    assert.equal(rows().match(/openReservationDelivery/g).length,10);
    assert.match(rows(),/openFestiveContractFromOrder[^]*?openReservationDelivery/);
    c.changeReservationPage(1);
    assert.equal(rows().match(/openReservationDelivery/g).length,1);
    assert.equal(el('resNext').disabled,true);
    const selected=orders.find(o=>rows().includes(o.orderNumber));
    vm.runInContext(readScript('js_module_delivery.html'),c);
    const cart=[{code:'old'}]; c.tableData=cart; c.dnItems=[];
    c.openDeliveryModal=wh=>assert.equal(wh,'SITE-1_FESTIVE');
    c.openReservationDelivery(0);
    assert.equal(c.tableData,cart);
    assert.equal(el('dnPoRef').value,selected.orderNumber);
    assert.equal(el('dnAddress').value,selected.address);
    assert.equal(c.dnItems[0].qty,selected.items[0].qty);
    assert.equal(el('btnSavePrintDelivery').style.display,'inline-flex');
    el('resOrderSearch').value='SO-105';
    c.filterReservationOrders();
    assert.match(rows(),/SO-105/);
    assert.equal(el('resPrev').disabled,true);
    el('resOrderSearch').value='';
    c.changeReservationPage(1,25);
    assert.equal(rows().match(/openReservationDelivery/g).length,11);
});

test('ERP reservation button is high-contrast and clickable on partial stock, immediately deducts Available Physical, and exports Hamper Excel matrix', () => {
    const order1 = {
        id: 'DH-ERP-1',
        orderNumber: 'SO-ERP-001',
        customer: 'Công ty A',
        phone: '0901111111',
        festiveWarehouse: 'SITE-1_FESTIVE',
        status: 'UNALLOCATED',
        fulfillment: {
            'SKU-1': { ordered: 6, posted: 0, pending: 0, remaining: 6, holdAdjustment: 0 },
            'SKU-2': { ordered: 5, posted: 0, pending: 0, remaining: 5, holdAdjustment: 0 }
        },
        items: [
            { code: 'SKU-1', name: 'Hộp quà 1', unit: 'PCS', qty: 4, unitPrice: 100000, optionKey: 'A', optionName: 'Option A' },
            { code: 'SKU-1', name: 'Hộp quà 1', unit: 'PCS', qty: 2, unitPrice: 100000, optionKey: 'B', optionName: 'Option B' },
            { code: 'SKU-2', name: 'Trà túi lọc', unit: 'BOX', qty: 5, unitPrice: 50000, optionKey: 'A', optionName: 'Option A' }
        ]
    };
    const order2 = {
        id: 'DH-ERP-2',
        orderNumber: 'SO-ERP-002',
        customer: 'Công ty B',
        phone: '0902222222',
        festiveWarehouse: 'SITE-1_FESTIVE',
        status: 'UNALLOCATED',
        fulfillment: {
            'SKU-1': { ordered: 5, posted: 0, pending: 0, remaining: 5, holdAdjustment: 0 }
        },
        items: [
            { code: 'SKU-1', name: 'Hộp quà 1', unit: 'PCS', qty: 5, unitPrice: 100000, optionKey: 'A', optionName: 'Option A' }
        ]
    };

    const { context: c, element: el } = createDashboardContext(
        { success: true, stores: [{ code: 'S01', name: 'Store 1', festiveWarehouse: 'SITE-1_FESTIVE' }], vouchers: [] },
        [order1, order2],
        {
            warehouse: 'SITE-1_FESTIVE',
            stock: [
                { code: 'SKU-1', name: 'Hộp quà 1', unit: 'PCS', qty: 10, pendingExportQty: 0 },
                { code: 'SKU-2', name: 'Trà túi lọc', unit: 'BOX', qty: 2, pendingExportQty: 0 },
                { code: 'SKU-3', name: 'Rượu vang dự phòng', unit: 'BTL', qty: 15, pendingExportQty: 0 }
            ]
        }
    );

    c.openOrderReservationModal('SITE-1_FESTIVE');

    // 1. Giữ tồn button on order1 (partial stock: SKU-1 enough, SKU-2 short) must NOT be disabled and must use high-contrast styling
    const tableHtml = el('reservationTableBody').innerHTML;
    assert.match(tableHtml, /onclick="reserveOrderStock\('DH-ERP-1'\)"/);
    assert.doesNotMatch(tableHtml, /onclick="reserveOrderStock\('DH-ERP-1'\)"\s+disabled/);
    assert.match(tableHtml, /background:#ea580c;color:#ffffff/);

    // 2. Clicking Giữ tồn on partial-stock order1 opens the commercial ERP confirmation dialog (no native window.confirm),
    //    and confirming it reserves order1 and IMMEDIATELY reduces Available Physical for order2
    assert.equal(order2.stockAvailable, true); // Before order1 reserves: 10 >= 5
    let nativeConfirmCalled = false;
    c.window.confirm = () => { nativeConfirmCalled = true; return true; };
    c.reserveOrderStock('DH-ERP-1');
    assert.equal(nativeConfirmCalled, false);
    assert.equal(el('festiveErpConfirmModal').style.display, 'flex');
    assert.match(el('festiveErpConfirmDocCode').textContent, /SO-ERP-001/);
    assert.match(el('festiveErpConfirmTableBody').innerHTML, /SKU-2/);
    assert.equal(order1.status, 'UNALLOCATED');
    c.closeFestiveErpConfirmDialog(true);
    assert.equal(el('festiveErpConfirmModal').style.display, 'none');
    assert.equal(order1.status, 'RESERVED');
    // After order1 reserves 6 of SKU-1, only 4 remain for order2 (which needs 5) -> order2 must immediately become unavailable!
    assert.equal(order2.stockAvailable, false);
    assert.equal(order2.components[0].available, 4);
    assert.equal(order2.components[0].diff, -1);

    // 3. Releasing order1 immediately restores Available Physical = 10 for order2
    c.returnOrderStockDueToCancel('DH-ERP-1');
    assert.equal(order1.status, 'UNALLOCATED');
    assert.equal(order2.stockAvailable, true);
    assert.equal(order2.components[0].available, 10);

    // 4. Export Excel matrix includes ALL products (including SKU-3 with no orders), Opening Stock, Order+Option columns, and Available Physical
    let capturedSheets = {};
    let capturedFileName = '';
    c.XLSX = {
        utils: {
            encode_col: (n) => {
                let s = '';
                let x = n;
                do { s = String.fromCharCode(65 + (x % 26)) + s; x = Math.floor(x / 26) - 1; } while (x >= 0);
                return s;
            },
            book_new: () => ({ SheetNames: [], Sheets: {} }),
            aoa_to_sheet: (aoa) => ({ _aoa: aoa }),
            book_append_sheet: (wb, ws, name) => { wb.SheetNames.push(name); wb.Sheets[name] = ws; capturedSheets[name] = ws._aoa; }
        },
        writeFile: (_wb, fileName) => { capturedFileName = fileName; }
    };

    c.exportFestiveInventoryAllocationExcel();
    assert.match(capturedFileName, /^Festive_TonKho_AvailablePhysical_SITE-1_FESTIVE_.*\.xlsx$/);
    const matrix = capturedSheets.TonKho_DonHamper;
    assert.ok(Array.isArray(matrix) && matrix.length === 5); // Header + 3 SKUs + Total row
    const headers = matrix[0];
    assert.equal(headers[4], 'Tồn đầu (Physical Inventory)');
    assert.match(headers[5], /SO-ERP-001.*Option A/);
    assert.match(headers[6], /SO-ERP-001.*Option B/);
    assert.match(headers[7], /SO-ERP-002.*Option A/);
    assert.equal(headers[headers.length - 1], 'Tồn đã trừ đơn (Available Physical)');

    // SKU-1: Opening 10, SO-1 Opt A = 4, SO-1 Opt B = 2, SO-2 Opt A = 5 => Available Physical = 10 - 11 = -1
    const rowSku1 = matrix.find(r => r[1] === 'SKU-1');
    assert.equal(rowSku1[4], 10);
    assert.equal(rowSku1[5], 4);
    assert.equal(rowSku1[6], 2);
    assert.equal(rowSku1[7], 5);
    assert.equal(rowSku1[8].v, -1);
    assert.equal(rowSku1[8].f, 'E2-SUM(F2:H2)');

    // SKU-2: Opening 2, SO-1 Opt A = 5 => Available Physical = 2 - 5 = -3
    const rowSku2 = matrix.find(r => r[1] === 'SKU-2');
    assert.equal(rowSku2[4], 2);
    assert.equal(rowSku2[5], 5);
    assert.equal(rowSku2[8].v, -3);

    // SKU-3 (no orders): Opening 15 => Available Physical = 15
    const rowSku3 = matrix.find(r => r[1] === 'SKU-3');
    assert.equal(rowSku3[4], 15);
    assert.equal(rowSku3[8].v, 15);
});

test('Movement Journal SET_ON_HAND (ERP Counting) computes delta from Physical Inventory, subtracts only RESERVED orders (150-80=70), ignores UNALLOCATED, and blocks reducing below reserved', () => {
    const orders = [
        {
            id: 'DH-MJ-RES',
            orderNumber: 'SO-RES-001',
            festiveWarehouse: 'SITE-1_FESTIVE',
            status: 'RESERVED',
            items: [{ code: 'SKU-100', name: 'Rượu Vang Tết', unit: 'Chai', qty: 80 }]
        },
        {
            id: 'DH-MJ-UNALLOC',
            orderNumber: 'SO-UNALLOC-002',
            festiveWarehouse: 'SITE-1_FESTIVE',
            status: 'UNALLOCATED',
            items: [{ code: 'SKU-100', name: 'Rượu Vang Tết', unit: 'Chai', qty: 30 }]
        }
    ];
    const { context: c, element: el } = createDashboardContext(
        { success: true, stores: [{ code: 'S01', name: 'Store 1', festiveWarehouse: 'SITE-1_FESTIVE' }], vouchers: [] },
        orders,
        {
            warehouse: 'SITE-1_FESTIVE',
            stock: [
                { code: 'SKU-100', name: 'Rượu Vang Tết', unit: 'Chai', qty: 100, pendingExportQty: 0 },
                { code: 'SKU-OLD', name: 'Bánh tồn cũ', unit: 'Hộp', qty: 10, pendingExportQty: 0 }
            ]
        }
    );
    const toasts = [];
    c.showToast = (message, type) => toasts.push({ message, type });

    // Load orders into reservation state and open Movement Journal (STOCK_ADJUST)
    c.refreshFestiveWarehouseDashboard();
    c.openOrderReservationModal('SITE-1_FESTIVE');
    c.openFestiveMovementJournalForm('STOCK_ADJUST', 'Điều chỉnh kiểm kê', 0);
    el('festiveMJWarehouseSelect').value = 'SITE-1_FESTIVE';

    // Verify reserved cache ONLY counts RESERVED (80), ignoring UNALLOCATED (30)
    const resInfo = c.getFestiveMJReservedInfo('SKU-100');
    assert.equal(resInfo.reservedQty, 80);
    assert.deepEqual(Array.from(resInfo.orders), ['SO-RES-001']);

    // Paste new counted Physical Inventory = 150 (which already includes the 80 reserved units) with resetMissing=true
    const count = c.parseAndApplyFestiveMJPastedData('SKU-100\t150', { replace: true, mode: 'SET_ON_HAND', resetMissing: true });
    assert.equal(count, 2); // SKU-100 (+50) and SKU-OLD (-10)
    const item100 = c.festiveMJItems.find(it => it.code === 'SKU-100');
    const itemOld = c.festiveMJItems.find(it => it.code === 'SKU-OLD');
    // Delta = 150 - 100 = +50 (NOT +150, NOT 150+80=230)
    assert.equal(item100.onHand, 100);
    assert.equal(item100.quantity, 50);
    // Missing SKU-OLD brought to 0 via delta = -10
    assert.equal(itemOld.onHand, 10);
    assert.equal(itemOld.quantity, -10);

    // Verify rendered table shows Reserved = 80 and Available Physical After = 150 - 80 = 70
    const htmlAfter = el('festiveMJItemsTableBody').innerHTML;
    assert.match(htmlAfter, />\s*80\s*</);
    assert.match(htmlAfter, />\s*70\s*</);
    assert.doesNotMatch(htmlAfter, /Lẹm giữ chỗ/);

    // Now simulate reducing Target On-Hand of SKU-100 to 60 (< 80 reserved)
    const idx100 = c.festiveMJItems.findIndex(it => it.code === 'SKU-100');
    c.onFestiveMJTargetStockChange(idx100, 60);
    assert.equal(c.festiveMJItems[idx100].quantity, -40);
    const htmlViolation = el('festiveMJItemsTableBody').innerHTML;
    assert.match(htmlViolation, /Lẹm giữ chỗ/);
    assert.match(htmlViolation, /-20/);

    // Posting is paused by the ERP Reservation Protection Gate: a confirm dialog lists the violating SKUs
    const prevVouchersCount = (c.dashboardData && c.dashboardData.vouchers ? c.dashboardData.vouchers.length : 0);
    const postCalls = [];
    const baseRunGetter = Object.getOwnPropertyDescriptor(c.google.script, 'run').get;
    Object.defineProperty(c.google.script, 'run', {
        configurable: true,
        get() {
            const runner = baseRunGetter.call(this);
            runner.warehouseSaveVoucher = function (_tok, payload) { postCalls.push(payload); };
            return runner;
        }
    });
    c.saveFestiveMovementJournal(false);
    assert.equal((c.dashboardData && c.dashboardData.vouchers ? c.dashboardData.vouchers.length : 0), prevVouchersCount);
    assert.equal(postCalls.length, 0);
    assert.equal(el('festiveErpConfirmModal').style.display, 'flex');
    assert.match(el('festiveErpConfirmTableBody').innerHTML, /SKU-100/);
    assert.match(el('festiveErpConfirmSubtitle').textContent, /SO-RES-001/);

    // Cancelling keeps the journal unposted
    c.closeFestiveErpConfirmDialog(false);
    assert.equal(el('festiveErpConfirmModal').style.display, 'none');
    assert.equal(postCalls.length, 0);

    // Confirming "Vẫn ghi sổ" overrides the gate and submits the journal
    c.crypto = require('node:crypto');
    c.saveFestiveMovementJournal(false);
    assert.equal(el('festiveErpConfirmModal').style.display, 'flex');
    c.closeFestiveErpConfirmDialog(true);
    assert.equal(postCalls.length, 1);
});

test('Festive reservation: transfer modal layers above workspace, lazy export voucher populates after Promise resolves, and rapid RELEASE -> RESERVE serializes FIFO', async () => {
    const viewHtml = fs.readFileSync(path.join(__dirname, '..', 'view_festive_warehouse.html'), 'utf8');
    const getZ = (id) => {
        const idx = viewHtml.indexOf(`id="${id}"`);
        assert.ok(idx >= 0, `Missing #${id}`);
        const tag = viewHtml.slice(idx, viewHtml.indexOf('>', idx));
        const m = tag.match(/z-\[(\d+)\]|z-index:\s*(\d+)/i);
        return m ? Number(m[1] || m[2]) : 0;
    };
    assert.ok(getZ('transferStockModal') > getZ('festiveWarehouseWorkspace'), 'transferStockModal must layer above festiveWarehouseWorkspace');
    assert.ok(getZ('transferStockModal') > getZ('festiveOrderDetailModal'), 'transferStockModal must layer above festiveOrderDetailModal');
    assert.ok(getZ('festiveOrderDetailModal') > getZ('orderReservationModal'), 'festiveOrderDetailModal must layer above orderReservationModal');

    // Verify css_components.html !important z-index overrides so .modal-overlay (100050 !important) never buries ERP confirm dialog
    const cssComponents = fs.readFileSync(path.join(__dirname, '..', 'css_components.html'), 'utf8');
    const getCssZ = (selector) => {
        const re = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*z-index:\\s*(\\d+)\\s*!important', 'i');
        const m = cssComponents.match(re);
        return m ? Number(m[1]) : 0;
    };
    assert.ok(getCssZ('#festiveErpConfirmModal') > getCssZ('#festiveOrderDetailModal'), 'festiveErpConfirmModal CSS !important z-index must exceed festiveOrderDetailModal');
    assert.ok(getCssZ('#festiveErpConfirmModal') > getCssZ('#festiveContractsModal'), 'festiveErpConfirmModal CSS !important z-index must exceed festiveContractsModal');
    assert.ok(getCssZ('#festiveOrderEditInfoModal') > getCssZ('#festiveOrderDetailModal'), 'festiveOrderEditInfoModal CSS !important z-index must exceed festiveOrderDetailModal');

    const order1 = {
        id: 'DH-FLOW-1',
        orderNumber: 'SO-FLOW-001',
        customer: 'Khách A',
        festiveWarehouse: 'SITE-1_FESTIVE',
        status: 'RESERVED',
        qty: 5,
        items: [{ code: 'SKU-X', name: 'Hộp quà X', unit: 'PCS', qty: 5, unitPrice: 100000 }]
    };
    const order2 = {
        id: 'DH-FLOW-2',
        orderNumber: 'SO-FLOW-002',
        customer: 'Khách B',
        festiveWarehouse: 'SITE-1_FESTIVE',
        status: 'UNALLOCATED',
        qty: 3,
        items: [{ code: 'SKU-X', name: 'Hộp quà X', unit: 'PCS', qty: 3, unitPrice: 100000 }]
    };

    const { context: c, element: el } = createDashboardContext(
        { success: true, stores: [{ code: 'S01', name: 'Store 1', festiveWarehouse: 'SITE-1_FESTIVE' }], vouchers: [] },
        [order1, order2],
        { warehouse: 'SITE-1_FESTIVE', stock: [{ code: 'SKU-X', name: 'Hộp quà X', unit: 'PCS', qty: 4, pendingExportQty: 0 }] }
    );

    // Track serialized GAS updateFestiveOrderStatus calls (override getter on google.script.run)
    const pendingServerCalls = [];
    const executedActions = [];
    const baseRunGetter = Object.getOwnPropertyDescriptor(c.google.script, 'run').get;
    Object.defineProperty(c.google.script, 'run', {
        configurable: true,
        get() {
            const runner = baseRunGetter.call(this);
            runner.updateFestiveOrderStatus = function (_tok, payload) {
                executedActions.push(payload.action);
                const onSuccess = this.success;
                pendingServerCalls.push(() => onSuccess && onSuccess({ success: true }));
            };
            return runner;
        }
    });

    c.openOrderReservationModal('SITE-1_FESTIVE');

    // 1. Rapid RELEASE -> RESERVE on order1 must serialize FIFO (RESERVE waits until RELEASE finishes)
    c.returnOrderStockDueToCancel('DH-FLOW-1');
    assert.equal(order1.status, 'UNALLOCATED');
    assert.deepEqual(executedActions, ['RELEASE']);

    // Immediately click Giữ tồn again (partial stock: needs 5, available 4)
    c.reserveOrderStock('DH-FLOW-1');
    assert.equal(el('festiveErpConfirmModal').style.display, 'flex');
    // Verify Nhu cầu column shows 5 (not 0)
    assert.match(el('festiveErpConfirmTableBody').innerHTML, />\s*5\s*</);
    c.closeFestiveErpConfirmDialog(true);
    assert.equal(order1.status, 'RESERVED');
    // RESERVE must still be queued until RELEASE completes!
    assert.deepEqual(executedActions, ['RELEASE']);
    pendingServerCalls.shift()(); // Finish RELEASE
    assert.deepEqual(executedActions, ['RELEASE', 'RESERVE']);
    pendingServerCalls.shift()(); // Finish RESERVE

    // 2. Transfer stock from order1 to order2
    c.openTransferStockModal('DH-FLOW-1');
    assert.equal(el('transferStockModal').style.display, 'flex');
    el('transferTargetOrderSelect').value = 'DH-FLOW-2';
    c.executeTransferStock();
    assert.equal(order1.status, 'UNALLOCATED');
    assert.equal(order2.status, 'RESERVED');
    assert.equal(el('transferStockModal').style.display, 'none');
    assert.deepEqual(executedActions, ['RELEASE', 'RESERVE', 'TRANSFER']);
    pendingServerCalls.shift()();

    // 3. Deduct / Export voucher when openWarehouseVoucherModal is lazy-loaded (returns Promise)
    const addedRows = [];
    c.window.openWarehouseVoucherModal = () => Promise.resolve();
    c.window.addVoucherItemRow = (row) => addedRows.push(row);
    c.markOrderDepositedAndDeduct('DH-FLOW-2');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(addedRows.length, 1);
    assert.equal(addedRows[0].code, 'SKU-X');
    assert.equal(addedRows[0].qty, 3);
});

test('Festive Movement Journal populates warehouse on demand when dashboard stores are empty, retries DUPLICATE_VOUCHER, and forwards allowReservedOverride', () => {
    const savedVouchers = [];
    const transitioned = [];
    let duplicateReturned = false;
    const { context: c, element: el } = createDashboardContext(
        { success: true, stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }], vouchers: [] },
        [],
        {
            warehouse: 'SITE-1_FESTIVE',
            stock: [{ code: 'SKU-01', name: 'Hamper A', unit: 'Cái', qty: 10, pendingExportQty: 0 }]
        }
    );
    const baseRunGetter = Object.getOwnPropertyDescriptor(c.google.script, 'run').get;
    Object.defineProperty(c.google.script, 'run', {
        configurable: true,
        get() {
            const runner = baseRunGetter.call(this);
            let onSuccess = () => {};
            let onFailure = () => {};
            const origSucc = runner.withSuccessHandler;
            const origFail = runner.withFailureHandler;
            runner.withSuccessHandler = function (fn) { onSuccess = fn; return origSucc.call(this, fn); };
            runner.withFailureHandler = function (fn) { onFailure = fn; return origFail.call(this, fn); };
            runner.getFestiveWarehouseStores = function () {
                onSuccess({
                    success: true,
                    stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }]
                });
            };
            runner.warehouseSaveVoucher = function (_tok, req) {
                savedVouchers.push(req);
                if (!duplicateReturned) {
                    duplicateReturned = true;
                    onSuccess({ success: false, code: 'DUPLICATE_VOUCHER', message: 'Số chứng từ đã tồn tại.' });
                    return;
                }
                onSuccess({
                    success: true,
                    data: { id: 'V-MJ-1', version: 1, voucherNumber: req.voucher.voucherNumber, status: 'DRAFT' }
                });
            };
            runner.warehouseVoucherTransition = function (_tok, req) {
                transitioned.push(req);
                onSuccess({ success: true, data: { id: req.voucherId, version: 2, status: 'POSTED' } });
            };
            return runner;
        }
    });
    const toasts = [];
    c.showToast = (message, type) => toasts.push({ message, type });

    // Open Movement Journal BEFORE refreshFestiveWarehouseDashboard has populated dashboardData.stores
    c.openFestiveMovementJournalForm('STOCK_ADJUST', 'Điều chỉnh kiểm kê', 0);

    // Must have auto-loaded stores via getFestiveWarehouseStores and updated voucher number away from -KHO-
    assert.equal(el('festiveMJWarehouseSelect').value, 'SITE-1_FESTIVE');
    assert.match(el('festiveMJVoucherNumber').value, /^MJTFO-SITE-1_FESTIVE-000001$/);

    // Add a valid adjustment row and save with allowReservedOverride=true
    c.festiveMJItems.length = 0;
    c.festiveMJItems.push({ code: 'SKU-01', name: 'Hamper A', unit: 'Cái', onHand: 10, quantity: -2, price: 0, note: '' });
    c.saveFestiveMovementJournal(false, { allowReservedOverride: true });

    // First save returned DUPLICATE_VOUCHER -> automatically incremented to 000002 and succeeded
    assert.equal(savedVouchers.length, 2);
    assert.equal(savedVouchers[0].voucher.voucherNumber, 'MJTFO-SITE-1_FESTIVE-000001');
    assert.equal(savedVouchers[1].voucher.voucherNumber, 'MJTFO-SITE-1_FESTIVE-000002');
    assert.equal(transitioned.length, 1);
    assert.equal(transitioned[0].action, 'POST');
    assert.equal(transitioned[0].allowReservedOverride, true);
    assert.ok(toasts.some(t => t.type === 'success'));
});
