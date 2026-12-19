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
                    calls.insertCount = (calls.insertCount || 0) + 1;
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
                        updateFestiveOrderDelivery(token, payload) {
                            calls.save = { token, payload, runner: this };
                        },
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

test('reschedule opens above dispatch, retains order identity and sorts only after save', () => {
    const {context:c,element:el,calls}=createScheduleContext();
    c.openHamperScheduleModal('HAN_FESTIVE');
    calls.runner.success(['24','25'].map(day=>({orderNumber:'SO-'+day,date:'2026-12-'+day,
        festiveWarehouse:'HAN_FESTIVE',status:'PENDING',items:[]})));
    c.openHamperRescheduleModal(1);
    assert.match(calls.modalHtml,/id="hamperRescheduleModal"[^>]*z-index:100290;display:flex/);
    assert.equal(el('hamperRescheduleDate').value,'2026-12-25');
    el('hamperRescheduleDate').value='2026-12-20';
    c.saveHamperDeliveryDate();
    assert.equal(calls.save.payload.orderNumber,'SO-25');
    assert.equal(calls.save.payload.festiveWarehouse,'HAN_FESTIVE');
    assert.equal(calls.save.payload.deliveryDate,'2026-12-20');
    assert.equal(calls.save.payload.action,'RESCHEDULE');
    calls.save.runner.failure(new Error('Offline'));
    assert.equal(el('hamperRescheduleError').textContent,'Offline');
    assert.equal(c.hamper_GlobalData[1].date,'2026-12-25');
    c.saveHamperDeliveryDate();
    calls.save.runner.success({success:true});
    assert.equal(c.hamper_GlobalData[0].orderNumber,'SO-25');
    assert.equal(c.hamper_GlobalData[0].dateDisplay,'20/12/2026');
    assert.equal(c.hamper_GlobalData[1].date,'2026-12-24');
});

test('delivery schedule shows a loading screen and updates KPIs in-place without modal flicker', () => {
    const { context, element, calls } = createScheduleContext();

    context.openHamperScheduleModal('HAN_FESTIVE');

    assert.equal(calls.insertCount, 1);
    assert.doesNotMatch(calls.modalHtml, /animate-\[fadeIn/);
    assert.match(calls.modalHtml, /Lịch Điều Phối Vận Chuyển/);
    assert.match(element('hamperTableBody').innerHTML, /Đang tải danh sách đơn giao giỏ quà/);
    assert.equal(calls.token, 'session-token');
    assert.equal(calls.warehouse, 'HAN_FESTIVE');

    calls.runner.success([
        { orderNumber: 'SO-1', partner: 'Khách 1', phone: '0901', date: '2026-12-20', shift: 'MORNING', status: 'PENDING', qty: 3, items: [] }
    ]);
    assert.equal(calls.insertCount, 1, 'Resolving schedule data must update existing modal in-place without re-mounting');
    assert.equal(element('hamperKpiTotal').textContent, '1');
    assert.equal(element('hamperTotalCountBadge').textContent, '1 Đơn Giao Vận');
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

test('delivery timeline UI renders winding road diagram, date range filter, order detail modal, and ready-to-print delivery note pre-fill', () => {
    const cssWh = fs.readFileSync(path.join(__dirname, '..', 'css_warehouse.html'), 'utf8');
    const jsWh = fs.readFileSync(path.join(__dirname, '..', 'js_module_warehouse.html'), 'utf8');
    const jsDelivery = fs.readFileSync(path.join(__dirname, '..', 'js_module_delivery.html'), 'utf8');
    const modalDelivery = fs.readFileSync(path.join(__dirname, '..', 'modal_delivery.html'), 'utf8');

    assert.match(cssWh, /#timeline-overlay\s*\{[\s\S]*z-index:\s*100260/);
    assert.match(cssWh, /#detail-modal-new\s*\{[\s\S]*z-index:\s*100280/);
    assert.match(modalDelivery, /id="deliveryModal"[^>]*z-index:\s*100300/);

    assert.ok(jsWh.includes('id="timelineDateFrom"'));
    assert.ok(jsWh.includes('id="timelineDateTo"'));
    assert.ok(jsWh.includes('id="timelineSearchInput"'));
    assert.ok(jsWh.includes('tl-road-svg'));
    assert.ok(jsWh.includes('tl-medallion-btn'));
    assert.ok(jsWh.includes('getFestiveOrders'));

    // Verify createAutoDeliveryNote fills customer, contact, address, order ref, items, and reveals btnSavePrintDelivery
    const elements = new Map();
    const el = id => {
        if (!elements.has(id)) {
            elements.set(id, { id, value: '', innerText: '', checked: false, style: {} });
        }
        return elements.get(id);
    };
    const deliveryCtx = {
        console,
        Date,
        Math,
        Number,
        String,
        Array,
        JSON,
        tableData: [],
        dnItems: [],
        newTimelineData: [{
            id: 'DH-TL-1',
            orderNumber: 'DH-TL-1',
            customer: 'Cong ty ABC',
            phone: '0912345678',
            address: '100 Nguyen Hue, Q1',
            deliverer: 'Nguyen Van Xe',
            deliveryDate: '2026-12-20',
            deposit: 500000,
            taxCode: '0312345678',
            festiveWarehouse: 'HAN_FESTIVE',
            items: [
                { code: 'SKU-A', name: 'Hop qua Tet 1', unit: 'Hop', qty: 3, unitPrice: 200000, totalAmount: 600000 }
            ]
        }],
        processedTimelineData: [],
        document: { getElementById: el },
        toggleDnCompany() {},
        renderDnTable() { el('_rendered').value = '1'; },
        updateDnTotals() { el('_totals').value = '1'; },
        openDeliveryModal(wh) { el('_openedWh').value = wh; },
        closeNewDetailModal() {},
        removeElementById() {},
        showToast() {}
    };
    deliveryCtx.window = deliveryCtx;
    vm.createContext(deliveryCtx);
    const script = jsDelivery.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
    assert.ok(script);
    vm.runInContext(script[1], deliveryCtx);

    deliveryCtx.createAutoDeliveryNote(0);
    assert.equal(el('_openedWh').value, 'HAN_FESTIVE');
    assert.equal(el('dnCustName').value, 'Cong ty ABC');
    assert.equal(el('dnContact').value, '0912345678');
    assert.equal(el('dnAddress').value, '100 Nguyen Hue, Q1');
    assert.equal(el('dnDeliverer').value, 'Nguyen Van Xe');
    assert.equal(el('dnPoRef').value, 'DH-TL-1');
    assert.equal(el('dnPayDate').value, '2026-12-20');
    assert.equal(el('chkCompany').checked, true);
    assert.equal(el('dnTax').value, '0312345678');
    assert.equal(el('btnSavePrintDelivery').style.display, 'inline-flex');
    assert.equal(deliveryCtx.dnItems.length, 1);
    assert.equal(deliveryCtx.dnItems[0].qty, 3);
    assert.equal(deliveryCtx.dnItems[0].total, 600000);
});

test('quotation workspace stays hidden when opening or closing Timeline and Delivery Note', () => {
    const viewPosHtml = fs.readFileSync(path.join(__dirname, '..', 'view_pos.html'), 'utf8');
    assert.match(viewPosHtml, /<div id="posMainWorkspace"[^>]*style="display:\s*none;"/);

    const jsWh = fs.readFileSync(path.join(__dirname, '..', 'js_module_warehouse.html'), 'utf8');
    const jsSettings = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');

    // Verify Timeline open/close preserves Dashboard Hub & never reveals posMainWorkspace
    const whOpenMatch = jsWh.match(/function openTimelineDashboard\([^)]*\) \{[\s\S]*?\n                \}/);
    const whCloseMatch = jsWh.match(/function closeNewTimeline\(\) \{[\s\S]*?\n                \}/);
    assert.ok(whOpenMatch && whCloseMatch, 'Timeline open and close functions should exist');
    assert.doesNotMatch(whOpenMatch[0], /closeDashboardHub/);

    const tlBodyClasses = new Set();
    const tlEls = {
        dashboardHubLayer: { style: { display: 'flex' } },
        posMainWorkspace: { style: { display: 'none' } },
        assistiveMenu: { classList: { add() {} } }
    };
    let hubCloseCalls = 0;
    let hubOpenCalls = 0;
    const tlCtx = {
        console,
        document: {
            body: {
                classList: {
                    add: c => tlBodyClasses.add(c),
                    remove: c => tlBodyClasses.delete(c)
                },
                insertAdjacentHTML(_pos, html) {
                    if (html.includes('id="timeline-overlay"')) {
                        tlEls['timeline-overlay'] = { style: { display: 'block' }, remove() { delete tlEls['timeline-overlay']; } };
                    }
                    if (html.includes('id="detail-modal-new"')) {
                        tlEls['detail-modal-new'] = { classList: { add() {}, remove() {} }, remove() { delete tlEls['detail-modal-new']; } };
                    }
                }
            },
            getElementById: id => tlEls[id] || null,
            addEventListener() {},
            removeEventListener() {}
        },
        window: null,
        whTr_: key => key,
        closeDashboardHub() {
            hubCloseCalls += 1;
            tlEls.dashboardHubLayer.style.display = 'none';
        },
        whEsc_: value => String(value),
        openDashboardHub() {
            hubOpenCalls += 1;
            tlEls.dashboardHubLayer.style.display = 'flex';
        },
        removeElementById(id) { delete tlEls[id]; },
        loadTimelineDataNew() {}
    };
    tlCtx.window = tlCtx;
    vm.createContext(tlCtx);
    vm.runInContext(`
        let currentTimelineStatusFilter = 'ALL';
        let currentTimelineDatePreset = 'ALL';
        let timelineEscListener = null;
        let timelineOpenedFromDashboardHub = false;
        let timelineOpenedFromFestive = false;
        let timelineFestiveWarehouseScope = '';
        ${whOpenMatch[0]}
        ${whCloseMatch[0]}
    `, tlCtx);

    tlCtx.openTimelineDashboard();
    assert.equal(hubCloseCalls, 0);
    assert.equal(tlEls.posMainWorkspace.style.display, 'none');
    assert.ok(tlEls['timeline-overlay']);
    assert.equal(tlBodyClasses.has('in-fullscreen-erp-modal'), true);

    // Simulate Hub accidentally hidden before Timeline closes -> closeNewTimeline restores Hub and keeps posMainWorkspace hidden
    tlEls.dashboardHubLayer.style.display = 'none';
    tlCtx.closeNewTimeline();
    assert.equal(hubOpenCalls, 1);
    assert.equal(tlEls.dashboardHubLayer.style.display, 'flex');
    assert.equal(tlEls.posMainWorkspace.style.display, 'none');
    assert.equal(tlBodyClasses.has('in-fullscreen-erp-modal'), false);

    // Verify Delivery Note open/close behavior from Dashboard Hub vs from Timeline
    const dnMatch = jsSettings.match(/let dnItems = \[\];[\s\S]*?(?=function toggleDnCompany\()/);
    assert.ok(dnMatch, 'Delivery modal open/close section should exist');
    const dnEls = {
        dashboardHubLayer: { style: { display: 'flex' } },
        posMainWorkspace: { style: { display: 'none' } },
        deliveryModal: { style: { display: 'none', zIndex: '' } },
        dnCustName: { value: '' },
        dnContact: { value: '' },
        dnPayDate: { valueAsDate: null },
        dnShipping: { value: '' },
        dnDeposit: { value: '' },
        dnDiscountPercent: { value: '' },
        dnManAmount: { value: '' },
        chkCompany: { checked: false },
        btnSavePrintDelivery: { style: {}, disabled: false, innerHTML: '', classList: { remove() {} } },
        btnSaveDelivery: { style: {}, disabled: false, innerHTML: '', classList: { remove() {} } }
    };
    let dnHubCloseCalls = 0;
    let dnHubOpenCalls = 0;
    const dnCtx = {
        console,
        Date,
        String,
        Boolean,
        document: { getElementById: id => dnEls[id] || null, querySelector: () => null },
        window: null,
        closeDashboardHub() {
            dnHubCloseCalls += 1;
            dnEls.dashboardHubLayer.style.display = 'none';
        },
        openDashboardHub() {
            dnHubOpenCalls += 1;
            dnEls.dashboardHubLayer.style.display = 'flex';
        },
        closeExportModal() {},
        toggleDnCompany() {},
        SequentialModalManager: { notifyClosed() {} }
    };
    Object.assign(dnCtx, {tableData:[], toggleDnMode(){}, addDnRow(){}, renderDnTable(){}, updateDnTotals(){}});
    for (const field of [dnEls.dnCustName,dnEls.dnContact]) field.classList = { remove() {} };
    dnCtx.window = dnCtx;
    vm.createContext(dnCtx);
    vm.runInContext(`${dnMatch[0]}`, dnCtx);

    dnCtx.loadDeliveryWarehouseOptions_ = () => {};
    dnCtx.createDeliveryIdempotencyKey_ = () => "test-delivery";
    // Case 1: Opened directly from Dashboard Hub -> closes Hub, keeps posMainWorkspace hidden, restores Hub on close
    dnCtx.openDeliveryModal();
    assert.equal(dnHubCloseCalls, 1);
    assert.equal(dnEls.posMainWorkspace.style.display, 'none');
    dnCtx.closeDeliveryModal();
    assert.equal(dnHubOpenCalls, 1);
    assert.equal(dnEls.posMainWorkspace.style.display, 'none');

    // Case 2: Opened while Timeline overlay is open -> does NOT call closeDashboardHub()
    dnEls['timeline-overlay'] = { style: { display: 'block' } };
    dnCtx.openDeliveryModal();
    assert.equal(dnHubCloseCalls, 1);
    dnCtx.closeDeliveryModal();
    assert.equal(dnHubOpenCalls, 1);
});

test('4 Festive cards live exclusively in Festive Warehouse and Timeline CSS avoids legacy low z-index overrides', () => {
    const cssWh = fs.readFileSync(path.join(__dirname, '..', 'css_warehouse.html'), 'utf8');
    const jsAuth = fs.readFileSync(path.join(__dirname, '..', 'js_module_auth.html'), 'utf8');
    const viewFestive = fs.readFileSync(path.join(__dirname, '..', 'view_festive_warehouse.html'), 'utf8');
    const jsFestive = fs.readFileSync(path.join(__dirname, '..', 'js_module_festive_warehouse.html'), 'utf8');

    assert.doesNotMatch(cssWh, /#timeline-overlay\s*\{\s*z-index:\s*20000/);
    assert.doesNotMatch(cssWh, /#detail-modal-new\s*\{\s*z-index:\s*21050/);

    const invBlockMatch = jsAuth.match(/inventory:\s*\{[\s\S]*?cards:\s*\[([\s\S]*?)\]\s*\n\s*\}/);
    assert.ok(invBlockMatch, 'inventory module config should exist');
    for (const removedId of ['stock_timeline', 'stock_schedule', 'stock_bom', 'hamper']) {
        assert.doesNotMatch(invBlockMatch[1], new RegExp(`id:\\s*'${removedId}'`), `${removedId} should be removed from general inventory cards`);
    }

    assert.match(viewFestive, /16\s*\/\s*16\s*chức năng/);
    for (const cardId of ['hubCard-festive-timeline', 'hubCard-festive-schedule', 'hubCard-festive-bom', 'hubCard-festive-hamper']) {
        assert.ok(viewFestive.includes(`id="${cardId}"`), `${cardId} must be present in view_festive_warehouse.html`);
    }

    assert.match(jsFestive, /\['ANALYTICS',\s*'MOVEMENT_JOURNAL',\s*(?:'MJ_NEW',\s*)?'HAMPER_REVENUE_STATUS',\s*'TIMELINE',\s*'SCHEDULE'\]\.includes\(action\)/);
    assert.match(jsFestive, /case 'TIMELINE':[\s\S]*?openTimelineDashboard/);
});
