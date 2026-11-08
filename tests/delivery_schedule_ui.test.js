const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createScheduleContext() {
    const elements = new Map();
    const appendedRows = [];
    const calls = {};
    function element(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id,
                value: id === 'hamperShiftFilter' ? 'ALL' : '',
                innerHTML: '',
                textContent: '',
                disabled: false,
                className: '',
                appendChild(child) { appendedRows.push(child); },
                remove() { elements.delete(id); }
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        Date,
        Math,
        Number,
        String,
        Array,
        JSON,
        document: {
            getElementById: element,
            createElement(tag) { return { tagName: String(tag).toUpperCase(), innerHTML: '', className: '' }; },
            body: {
                insertAdjacentHTML(_position, html) {
                    calls.modalHtml = html;
                    element('hamperScheduleModal');
                }
            }
        },
        sessionStorage: { getItem() { return 'session-token'; } },
        showToast() {},
        google: {
            script: {
                get run() {
                    return {
                        withSuccessHandler(handler) { this.success = handler; return this; },
                        withFailureHandler(handler) { this.failure = handler; return this; },
                        getHamperSchedule(token, warehouse) {
                            calls.token = token;
                            calls.warehouse = warehouse;
                            calls.runner = this;
                        }
                    };
                }
            }
        }
    };
    context.window = context;
    vm.createContext(context);
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_bom.html'), 'utf8');
    const script = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
    assert.ok(script, 'delivery schedule script should exist');
    vm.runInContext(script[1], context);
    return { context, element, calls, appendedRows };
}

test('delivery schedule shows a loading screen before the server responds', () => {
    const { context, element, calls } = createScheduleContext();

    context.openHamperScheduleModal('HAN_FESTIVE');

    assert.match(calls.modalHtml, /Lịch Điều Phối Vận Chuyển/);
    assert.match(element('hamperTableBody').innerHTML, /Đang tải danh sách đơn giao giỏ quà/);
    assert.equal(calls.token, 'session-token');
    assert.equal(calls.warehouse, 'HAN_FESTIVE');
});

test('delivery schedule sorts nearest first and filters orders by customer information', () => {
    const { context, element, calls } = createScheduleContext();
    context.openHamperScheduleModal('HAN_FESTIVE');
    calls.runner.success([
        { orderNumber: 'SO-LATER', partner: 'Customer Later', phone: '0902', date: '2026-12-30', shift: 'AFTERNOON', status: 'PENDING', items: [] },
        { orderNumber: 'SO-SOONER', partner: 'Customer Sooner', phone: '0901', date: '2026-12-01', shift: 'MORNING', status: 'PENDING', items: [] }
    ]);

    assert.deepEqual(Array.from(context.hamper_GlobalData, order => order.orderNumber), ['SO-SOONER', 'SO-LATER']);
    element('hamperSearchInput').value = '0902';
    context.filterHamperSchedule();
    assert.deepEqual(Array.from(context.hamper_FilteredData, order => order.orderNumber), ['SO-LATER']);
    element('hamperSearchInput').value = '';
    element('hamperShiftFilter').value = 'MORNING';
    context.filterHamperSchedule();
    assert.deepEqual(Array.from(context.hamper_FilteredData, order => order.orderNumber), ['SO-SOONER']);

    const monday = new Date();
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const nextMonday = new Date(monday);
    nextMonday.setDate(monday.getDate() + 7);
    element('hamperShiftFilter').value = 'ALL';
    context.hamper_GlobalData = [
        { orderNumber: 'SO-THIS-WEEK', date: context.formatHamperDateInput(monday), status: 'PENDING', items: [] },
        { orderNumber: 'SO-NEXT-WEEK', date: context.formatHamperDateInput(nextMonday), status: 'PENDING', items: [] }
    ];
    context.setHamperDatePreset('WEEK');
    assert.deepEqual(Array.from(context.hamper_FilteredData, order => order.orderNumber), ['SO-THIS-WEEK']);
});

test('delivery note inherits the selected order basket without substituting sample items', () => {
    const { context, element } = createScheduleContext();
    const rendered = { table: 0, totals: 0, warehouse: '' };
    context.hamper_GlobalData = [{
        orderNumber: 'SO-GIFT-1',
        partner: 'Customer One',
        phone: '0900000000',
        address: 'Delivery address',
        festiveWarehouse: 'HAN_FESTIVE',
        items: [
            { code: 'GIFT-1', name: 'Gift basket', unit: 'Giỏ', qty: 2, unitPrice: 125000, totalAmount: 250000 },
            { code: 'WINE-1', name: 'Wine', unit: 'Chai', qty: 1, unitPrice: 300000, totalAmount: 300000 }
        ]
    }];
    context.tableData = [];
    context.dnItems = [];
    context.openDeliveryModal = warehouse => { rendered.warehouse = warehouse; };
    context.renderDnTable = () => { rendered.table++; };
    context.updateDnTotals = () => { rendered.totals++; };

    context.createDeliveryFromSchedule(0);

    assert.equal(rendered.warehouse, 'HAN_FESTIVE');
    assert.equal(element('dnCustName').value, 'Customer One');
    assert.equal(element('dnContact').value, '0900000000');
    assert.equal(element('dnAddress').value, 'Delivery address');
    assert.deepEqual(Array.from(context.dnItems, item => [item.code, item.qty, item.price, item.total]), [
        ['GIFT-1', 2, 125000, 250000],
        ['WINE-1', 1, 300000, 300000]
    ]);
    assert.equal(rendered.table, 1);
    assert.equal(rendered.totals, 1);
});
