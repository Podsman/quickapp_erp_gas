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

function createDashboardContext(response) {
    const elements = new Map();
    const listeners = {};
    function element(id) {
        if (!elements.has(id)) {
            const classes = new Set(['hidden']);
            elements.set(id, {
                id,
                value: id === 'festiveWarehouseBranchFilter' || id === 'festiveVoucherTypeFilter' ? 'ALL' : '',
                textContent: '',
                innerHTML: '',
                className: '',
                style: { display: '' },
                classList: {
                    add(value) { classes.add(value); },
                    remove(value) { classes.delete(value); },
                    contains(value) { return classes.has(value); },
                    toggle(value) {
                        if (classes.has(value)) classes.delete(value);
                        else classes.add(value);
                    }
                },
                get hidden() { return classes.has('hidden'); }
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        document: {
            getElementById: element,
            addEventListener(type, handler) { listeners[type] = handler; }
        },
        sessionStorage: { getItem() { return 'valid-session'; } },
        showToast() {},
        closeDashboardHub() {},
        openDashboardHub() {},
        google: {
            script: {
                get run() {
                    const runner = {
                        withSuccessHandler(handler) { this.success = handler; return this; },
                        withFailureHandler(handler) { this.failure = handler; return this; },
                        getFestiveWarehouseDashboard(token) {
                            assert.equal(token, 'valid-session');
                            if (response instanceof Error) this.failure(response);
                            else this.success(response);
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
    return { context, element, listeners };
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

test('Festive dashboard displays API failures explicitly', () => {
    const { context, element } = createDashboardContext(new Error('permission denied'));
    context.openFestiveWarehouseWorkspace();
    assert.match(element('festiveWarehouseStatus').textContent, /permission denied/);
    assert.match(element('festiveVoucherTableBody').innerHTML, /Không tải được dữ liệu kho Festive/);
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
    for (const action of ['IMPORT', 'EXPORT', 'TRANSFER', 'DELIVERY', 'SCHEDULE', 'STOCKTAKE', 'BOM', 'HAMPER', 'HISTORY', 'FEFO', 'RESERVATION']) {
        assert.match(workspace, new RegExp(`launchFestiveWarehouseAction\\('${action}'\\)`));
    }
    assert.match(workspace, /class="hub-submodules-grid"/);
    assert.match(workspace, /id="fefoOrderModal"/);
    assert.match(workspace, /id="orderReservationModal"/);
    assert.doesNotThrow(() => new Function(script));
});

test('FEFO and Order Reservation modals operate correctly in Festive warehouse controller', () => {
    const { context, element } = createDashboardContext({
        success: true,
        stores: [{ code: 'S01', name: 'Store One', festiveWarehouse: 'SITE-1_FESTIVE' }],
        vouchers: [],
        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
    });

    // Test FEFO Action
    context.launchFestiveWarehouseAction('FEFO');
    assert.equal(element('fefoOrderModal').style.display, 'flex');
    assert.match(element('fefoOrderSelect').innerHTML, /DH-2026-F01/);
    assert.match(element('fefoTableBody').innerHTML, /R-CHIVAS18/);
    context.closeFefoOrderModal();
    assert.equal(element('fefoOrderModal').style.display, 'none');

    // Test Reservation Action
    context.launchFestiveWarehouseAction('RESERVATION');
    assert.equal(element('orderReservationModal').style.display, 'flex');
    assert.match(element('reservationTableBody').innerHTML, /SO-FESTIVE-001/);
    
    // Test reserving an order
    context.reserveOrderStock('DH-2026-RES01');
    assert.match(element('reservationTableBody').innerHTML, /Đã giữ chỗ \(Allocated\)/);

    // Test deducting an order
    context.deductOrderStock('DH-2026-RES01');
    assert.match(element('reservationTableBody').innerHTML, /Đã trừ tồn \(Shipped\)/);

    context.closeOrderReservationModal();
    assert.equal(element('orderReservationModal').style.display, 'none');
});
