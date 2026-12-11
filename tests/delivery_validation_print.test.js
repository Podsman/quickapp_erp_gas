const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createDeliveryTestContext() {
    const elements = new Map();
    const calls = {
        toasts: [],
        saves: [],
        festiveSaves: [],
        updates: [],
        festiveUpdates: [],
        deletes: [],
        festiveDeletes: [],
        listRequests: [],
        festiveListRequests: [],
        detailRequests: [],
        festiveDetailRequests: [],
        previews: [],
        iframePrints: 0,
        workspaceRestores: 0,
        managerCloses: []
    };
    const mockState = {
        deliveryRows: [
            {
                id: 'GHN-DN00001',
                date: '2026-12-10 09:30',
                store: 'GHN',
                customer: 'Khách A Hà Nội',
                contact: '0911111111',
                createdBy: 'Shipper 1',
                total: '300.000 đ',
                deposit: '50.000 đ',
                address: '10 Tràng Tiền',
                itemCount: 1,
                items: [{ code: 'SKU-1', name: 'Quà Tết', unit: 'Hộp', qty: 1, price: 300000, total: 300000 }]
            },
            {
                id: 'SITE-1_FESTIVE-DN00002',
                date: '2026-12-11 14:00',
                store: 'SITE-1_FESTIVE',
                customer: 'Công Ty Festive B',
                contact: '0922222222',
                createdBy: 'Shipper 2',
                total: '500.000 đ',
                deposit: '0 đ',
                address: '20 Hai Bà Trưng',
                itemCount: 1,
                items: [{ code: 'HAMPER-1', name: 'Hamper Gold', unit: 'Set', qty: 1, price: 500000, total: 500000 }]
            }
        ],
        confirmResult: true
    };

    function element(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                id: id,
                value: '',
                innerText: '',
                innerHTML: '',
                textContent: '',
                checked: false,
                disabled: false,
                style: { display: '' },
                classList: {
                    classes: new Set(),
                    add(...c) { c.forEach(item => this.classes.add(item)); },
                    remove(...c) { c.forEach(item => this.classes.delete(item)); },
                    contains(c) { return this.classes.has(c); }
                },
                focus() { calls.focusedId = id; },
                select() { calls.selectedId = id; },
                appendChild() {},
                closest() { return { cells: [{ innerText: '' }, {}, {}, {}, {}, {}, { innerText: '' }] }; }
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
        setTimeout(fn, ms) { return setTimeout(fn, ms); },
        clearTimeout(id) { clearTimeout(id); },
        parseCurrency(val) {
            if (typeof val === 'number') return isNaN(val) ? 0 : val;
            if (!val) return 0;
            return parseFloat(String(val).replace(/[^0-9.-]+/g, '')) || 0;
        },
        formatCurrency(num) {
            return (Number(num) || 0).toLocaleString('vi-VN') + ' đ';
        },
        formatInputMoney(el) {},
        showToast(msg, type) {
            calls.toasts.push({ msg, type });
        },
        sessionStorage: {
            getItem(key) { return 'mock-session-token'; }
        },
        localStorage: {
            getItem(key) { return 'Staff'; },
            setItem(key, val) {}
        },
        document: {
            getElementById: element,
            querySelector(sel) {
                if (sel.includes('dnSource')) return { value: 'cart', checked: true };
                if (sel.includes('dnPayMethod')) return { value: 'cash', checked: true };
                return null;
            },
            querySelectorAll() { return []; },
            createElement(tag) {
                if (tag === 'iframe') {
                    const iframeObj = {
                        id: '',
                        style: {},
                        setAttribute() {},
                        contentWindow: {
                            document: {
                                open() {},
                                write(html) { calls.writtenHtml = html; },
                                close() {}
                            },
                            focus() {},
                            print() { calls.iframePrints++; }
                        }
                    };
                    return iframeObj;
                }
                return { id: '', style: {}, setAttribute() {}, appendChild() {} };
            },
            body: {
                appendChild(node) {
                    elements.set(node.id, node);
                }
            }
        },
        window: {
            open(url, target, features) {
                calls.windowOpens = (calls.windowOpens || 0) + 1;
                return {
                    document: {
                        open() {},
                        write(h) { calls.popupWrittenHtml = h; },
                        close() {}
                    },
                    focus() {},
                    print() { calls.popupPrints = (calls.popupPrints || 0) + 1; }
                };
            },
            systemConfig: {
                companyName: 'ANNAM GOURMET HANOI CENTRE',
                legalRep: 'Director'
            },
            returnToFestiveWarehouseWorkspace() {
                calls.workspaceRestores++;
            },
            closeDashboardHub() {
                calls.dashboardHubCloses = (calls.dashboardHubCloses || 0) + 1;
            },
            SequentialModalManager: {
                notifyClosed(id) {
                    calls.managerCloses.push(id);
                }
            },
            confirm(msg) {
                calls.confirms = calls.confirms || [];
                calls.confirms.push(msg);
                return mockState.confirmResult;
            }
        },
        google: {
            script: {
                get run() {
                    return {
                        withSuccessHandler(h) { this._success = h; return this; },
                        withFailureHandler(h) { this._failure = h; return this; },
                        getDeliveryWarehouseOptions(token) {
                            calls.warehouseOptionsToken = token;
                            if (this._success) this._success({
                                warehouses: [
                                    { code: 'GHN', name: 'Kho Hà Nội' },
                                    { code: 'SITE-1_FESTIVE', name: 'Kho Festive', isFestive: true }
                                ]
                            });
                        },
                        saveDeliveryNote(token, data) {
                            calls.saves.push({ token, data });
                            if (this._success) this._success({ success: true, newId: 'DN-TEST-999' });
                        },
                        saveFestiveDeliveryNote(token, data) {
                            calls.festiveSaves.push({ token, data });
                            if (this._success) this._success({ success: true, newId: 'DN-FESTIVE-888' });
                        },
                        updateDeliveryNote(token, data) {
                            calls.updates.push({ token, data });
                            if (this._success) this._success({ success: true, newId: data.id, updated: true });
                        },
                        updateFestiveDeliveryNote(token, data) {
                            calls.festiveUpdates.push({ token, data });
                            if (this._success) this._success({ success: true, newId: data.id, updated: true });
                        },
                        deleteDeliveryNote(token, dnId) {
                            calls.deletes.push({ token, dnId });
                            mockState.deliveryRows = mockState.deliveryRows.filter(r => r.id !== dnId);
                            if (this._success) this._success({ success: true, deletedId: dnId });
                        },
                        deleteFestiveDeliveryNote(token, dnId) {
                            calls.festiveDeletes.push({ token, dnId });
                            mockState.deliveryRows = mockState.deliveryRows.filter(r => r.id !== dnId);
                            if (this._success) this._success({ success: true, deletedId: dnId });
                        },
                        getDeliveryList(token, warehouseCode) {
                            calls.listRequests.push({ token, warehouseCode });
                            const filtered = warehouseCode
                                ? mockState.deliveryRows.filter(r => r.store === warehouseCode)
                                : mockState.deliveryRows.slice();
                            if (this._success) this._success(filtered);
                        },
                        getFestiveDeliveryList(token, festiveWarehouse) {
                            calls.festiveListRequests.push({ token, festiveWarehouse });
                            const filtered = (festiveWarehouse && festiveWarehouse !== 'ALL')
                                ? mockState.deliveryRows.filter(r => r.store === festiveWarehouse)
                                : mockState.deliveryRows.filter(r => String(r.store).endsWith('_FESTIVE'));
                            if (this._success) this._success(filtered);
                        },
                        getDeliveryNoteDetail(dnId, token) {
                            calls.detailRequests.push({ dnId, token });
                            const row = mockState.deliveryRows.find(r => r.id === dnId);
                            if (!row) {
                                if (this._success) this._success({ success: false, message: 'Not found' });
                                return;
                            }
                            if (this._success) this._success({
                                success: true,
                                data: {
                                    id: row.id,
                                    date: row.date,
                                    customerName: row.customer,
                                    contact: row.contact,
                                    deliverer: row.createdBy,
                                    address: row.address,
                                    grandTotal: row.total,
                                    deposit: row.deposit,
                                    shipping: '0 đ',
                                    discPercent: 0,
                                    store: row.store,
                                    payMethod: 'cash',
                                    items: row.items
                                }
                            });
                        },
                        getFestiveDeliveryNoteDetail(token, dnId) {
                            calls.festiveDetailRequests.push({ token, dnId });
                            const row = mockState.deliveryRows.find(r => r.id === dnId);
                            if (!row) {
                                if (this._success) this._success({ success: false, message: 'Not found' });
                                return;
                            }
                            if (this._success) this._success({
                                success: true,
                                data: {
                                    id: row.id,
                                    date: row.date,
                                    customerName: row.customer,
                                    contact: row.contact,
                                    deliverer: row.createdBy,
                                    address: row.address,
                                    grandTotal: row.total,
                                    deposit: row.deposit,
                                    shipping: '0 đ',
                                    discPercent: 0,
                                    store: row.store,
                                    payMethod: 'cash',
                                    items: row.items
                                }
                            });
                        },
                        getNextDeliveryId(token, warehouseCode) {
                            calls.previews.push({ token, warehouseCode });
                            if (this._success) this._success(`${warehouseCode}-DN00001`);
                        },
                        getNextFestiveDeliveryId(token, wh) {
                            calls.previews.push({ token, warehouseCode: wh, festive: true });
                            if (this._success) this._success(`${wh}-DN00001`);
                        }
                    };
                }
            }
        }
    };
    context.closeExportModal = function() {};
    context.tableData = [];

    vm.createContext(context);
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');
    const script = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
    assert.ok(script, 'settings script should exist');
    vm.runInContext(script[1], context);

    return { context, element, calls, mockState };
}

test('Delivery Note uses viewport flex sizing without legacy grid overrides', () => {
    const modal = fs.readFileSync(path.join(__dirname, '..', 'modal_delivery.html'), 'utf8');
    const styles = fs.readFileSync(path.join(__dirname, '..', 'css_components.html'), 'utf8');
    assert.match(modal, /delivery-modal-body flex-1 min-h-0/);
    assert.doesNotMatch(modal, /height:\s*calc\(100vh\s*-\s*65px\)/);
    assert.match(styles, /#deliveryModal \.delivery-modal-grid/);
    assert.doesNotMatch(styles, /#deliveryModal \.grid:not\(\.h-full\)/);
});

test('delivery note: validate mandatory customer info (name, phone, address)', () => {
    const { context, element, calls } = createDeliveryTestContext();

    // 1. Missing all mandatory fields
    element('dnCustName').value = '';
    element('dnContact').value = '';
    element('dnAddress').value = '';

    assert.equal(context.validateDnCustomerInfo(), false);
    assert.ok(calls.toasts.some(t => t.type === 'error' && t.msg.includes('bắt buộc')));
    assert.equal(element('dnCustName').classList.contains('border-red-500'), true);
    assert.equal(element('dnContact').classList.contains('border-red-500'), true);
    assert.equal(element('dnAddress').classList.contains('border-red-500'), true);

    // 2. Fill name and phone, missing address
    element('dnCustName').value = 'Nguyen Van A';
    element('dnContact').value = '0912345678';
    element('dnAddress').value = '';
    assert.equal(context.validateDnCustomerInfo(), false);
    assert.equal(element('dnAddress').classList.contains('border-red-500'), true);

    // 3. Fill all 3
    element('dnAddress').value = '123 Tran Hung Dao, HN';
    assert.equal(context.validateDnCustomerInfo(), true);
});

test('processSaveDeliveryOnly: reveals Lưu & In Phiếu Giao only after valid save', () => {
    const { context, element, calls } = createDeliveryTestContext();

    const printBtn = element('btnSavePrintDelivery');
    printBtn.style.display = 'none';
    element('dnWarehouseSelect').value = 'GHN';

    // 1. Click save without mandatory fields -> rejected, print button stays hidden
    element('dnCustName').value = '';
    context.processSaveDeliveryOnly();
    assert.equal(printBtn.style.display, 'none');
    assert.equal(calls.saves.length, 0);

    // 2. Fill mandatory fields -> save succeeds and reveals print button
    element('dnCustName').value = 'Cong ty ABC';
    element('dnContact').value = '0988776655';
    element('dnAddress').value = '456 Hai Ba Trung, HCM';

    context.processSaveDeliveryOnly();
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].token, 'mock-session-token');
    assert.equal(calls.saves[0].data.customerName, 'Cong ty ABC');
    assert.equal(calls.saves[0].data.contact, '0988776655');
    assert.equal(calls.saves[0].data.address, '456 Hai Ba Trung, HCM');
    assert.equal(calls.saves[0].data.store, 'GHN');
    assert.ok(calls.saves[0].data.idempotencyKey);
    assert.equal(element('btnSaveDelivery').disabled, true);
    assert.equal(element('btnSaveDelivery').style.display, 'none');
    assert.equal(printBtn.style.display, 'inline-flex');
    assert.ok(calls.toasts.some(t => t.type === 'success'));
});

test('processPrintDelivery: validates VAT red invoice if checked and prevents submit if incomplete', () => {
    const { context, element, calls } = createDeliveryTestContext();

    element('dnWarehouseSelect').value = 'GHN';
    element('dnCustName').value = 'Nguyen Van B';
    element('dnContact').value = '0901234567';
    element('dnAddress').value = '789 Lang Ha, Ha Noi';

    // Check "Có xuất hóa đơn"
    element('chkCompany').checked = true;
    element('dnCompName').value = '';
    element('dnTax').value = '';
    element('dnCompAddr').value = '';

    // 1. Call print with empty invoice info -> blocked with error toast
    context.processPrintDelivery();
    assert.ok(calls.toasts.some(t => t.type === 'error' && t.msg.includes('hóa đơn VAT')));
    assert.equal(element('dnCompName').classList.contains('border-red-500'), true);
    assert.equal(calls.saves.length, 0);

    // 2. Partially fill invoice info -> still blocked
    element('dnCompName').value = 'CÔNG TY TNHH MINH PHÁT';
    element('dnTax').value = '';
    context.processPrintDelivery();
    assert.equal(calls.saves.length, 0);

    // 3. Fill all invoice fields -> proceeds, prints safely, and closes the modal
    element('dnTax').value = '0109988776';
    element('dnCompAddr').value = '175 Nguyen Thai Hoc, Ba Dinh, Ha Noi';

    context.processPrintDelivery();
    assert.equal(calls.saves.length, 1);
    assert.equal(element('deliveryModal').style.display, 'none');
    assert.equal(calls.workspaceRestores, 0);
    assert.deepEqual(calls.managerCloses, ['deliveryModal']);
    assert.ok(calls.toasts.some(t => t.type === 'success'));
});

test('Delivery Note restores the Festive workspace only when launched from Festive', () => {
    const dashboard = createDeliveryTestContext();
    dashboard.context.openDeliveryModal();
    dashboard.context.closeDeliveryModal();
    assert.equal(dashboard.calls.workspaceRestores, 0);
    assert.equal(dashboard.calls.dashboardHubCloses, 1);

    const festive = createDeliveryTestContext();
    festive.context.openDeliveryModal('SITE-1_FESTIVE');
    assert.deepEqual(festive.calls.previews[0], {
        token: 'mock-session-token',
        warehouseCode: 'SITE-1_FESTIVE',
        festive: true
    });
    festive.context.closeDeliveryModal();
    assert.equal(festive.calls.workspaceRestores, 1);
    assert.equal(festive.calls.managerCloses.length, 1);
});

test('Delivery Note requires a warehouse selection and requests a warehouse-specific preview', () => {
    const { context, element, calls } = createDeliveryTestContext();

    context.openDeliveryModal();
    assert.equal(calls.warehouseOptionsToken, 'mock-session-token');
    assert.equal(element('dnWarehouseSelect').value, '');
    assert.equal(element('dnNextId').innerText, 'Chọn kho...');

    element('dnWarehouseSelect').value = 'GHN';
    context.onDeliveryWarehouseChange();
    assert.deepEqual(calls.previews[calls.previews.length - 1], {
        token: 'mock-session-token',
        warehouseCode: 'GHN'
    });
    assert.equal(element('dnNextId').innerText, 'GHN-DN00001');
});

test('lookupDnTaxCode: auto-matches tax code from portal and auto-populates company name and address', async () => {
    const { context, element, calls } = createDeliveryTestContext();

    // Mock direct fetch response (VietQR / Tax Portal)
    context.fetch = async function(url) {
        if (url.includes('0311187079')) {
            return {
                ok: true,
                json: async () => ({
                    code: '00',
                    desc: 'success',
                    data: {
                        name: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
                        address: '175 Nguyễn Thái Học, Ba Đình, Hà Nội',
                        representative: 'Nguyễn Minh Quang'
                    }
                })
            };
        }
        return { ok: false };
    };

    element('dnTax').value = '0311187079';
    element('dnCompName').value = '';
    element('dnCompAddr').value = '';
    element('dnCustName').value = '';
    element('dnAddress').value = '';

    context.lookupDnTaxCode(true);

    // Wait for microtask / promise resolution
    await new Promise(r => setTimeout(r, 100));

    assert.equal(element('dnCompName').value, 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU');
    assert.equal(element('dnCompAddr').value, '175 Nguyễn Thái Học, Ba Đình, Hà Nội');
    // Also auto-suggests empty customer recipient and delivery address
    assert.equal(element('dnCustName').value, 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU');
    assert.equal(element('dnAddress').value, '175 Nguyễn Thái Học, Ba Đình, Hà Nội');
    assert.ok(element('dnTaxStatusBadge').innerText.includes('Đã khớp') || element('dnTaxStatusBadge').innerHTML.includes('Đã khớp'));
    assert.ok(calls.toasts.some(t => t.type === 'success' && t.msg.includes('SÀNH ĐIỆU')));
});

test('onDeliveryWarehouseChange re-enables save button and rotates idempotencyKey after saving', () => {
    const { context, element, calls } = createDeliveryTestContext();

    context.openDeliveryModal();
    element('dnWarehouseSelect').value = 'GHN';
    context.onDeliveryWarehouseChange();

    element('dnCustName').value = 'Cong ty ABC';
    element('dnContact').value = '0988776655';
    element('dnAddress').value = '456 Hai Ba Trung, HCM';

    context.processSaveDeliveryOnly();
    assert.equal(calls.saves.length, 1);
    assert.equal(element('btnSaveDelivery').disabled, true);
    assert.equal(element('btnSavePrintDelivery').style.display, 'inline-flex');
    const firstKey = calls.saves[0].data.idempotencyKey;
    assert.ok(firstKey);

    element('dnWarehouseSelect').value = 'SITE-1_FESTIVE';
    context.onDeliveryWarehouseChange();
    assert.equal(element('btnSaveDelivery').disabled, false);
    assert.equal(element('btnSavePrintDelivery').style.display, 'none');
    assert.deepEqual(calls.previews[calls.previews.length - 1], {
        token: 'mock-session-token',
        warehouseCode: 'SITE-1_FESTIVE'
    });

    context.processSaveDeliveryOnly();
    assert.equal(calls.saves.length, 2);
    assert.equal(calls.saves[1].data.store, 'SITE-1_FESTIVE');
    assert.ok(calls.saves[1].data.idempotencyKey);
    assert.notEqual(calls.saves[1].data.idempotencyKey, firstKey);
});

test('processPrintDelivery reuses already-saved delivery note without duplicate save RPC', () => {
    const { context, element, calls } = createDeliveryTestContext();

    element('dnWarehouseSelect').value = 'GHN';
    element('dnCustName').value = 'Cong ty ABC';
    element('dnContact').value = '0988776655';
    element('dnAddress').value = '456 Hai Ba Trung, HCM';

    context.processSaveDeliveryOnly();
    assert.equal(calls.saves.length, 1);
    assert.equal(element('dnNextId').innerText, 'DN-TEST-999');

    context.processPrintDelivery();
    assert.equal(calls.saves.length, 1, 'should print the already-saved delivery note without a second save RPC');
    const printedHtml = calls.writtenHtml || calls.popupWrittenHtml || '';
    assert.ok(printedHtml.includes('DN-TEST-999'));
    assert.ok(printedHtml.includes('@page { size: A4 portrait; margin: 0; }'));
    assert.ok(printedHtml.includes('print-page-frame'));
    assert.equal(element('deliveryModal').style.display, 'none');
    assert.equal(calls.toasts.filter(t => t.type === 'success').length, 2);
});

test('Delivery Note overview modal supports warehouse filter, live search, create, edit, print, and delete', () => {
    const { context, element, calls } = createDeliveryTestContext();

    // 1. Open overview in standard mode -> fetches warehouses & all authorized delivery notes
    context.openDeliveryNoteListView();
    assert.equal(element('deliveryNoteListModal').style.display, 'flex');
    assert.equal(calls.listRequests.length, 1);
    assert.equal(calls.listRequests[0].warehouseCode, '', 'multi-warehouse query passes empty string so non-global accounts succeed');
    assert.ok(element('dnListTableBody').innerHTML.includes('GHN-DN00001'));
    assert.ok(element('dnListTableBody').innerHTML.includes('SITE-1_FESTIVE-DN00002'));
    assert.equal(element('dnListKpiCount').innerText, '2');

    // 2. Live search filters displayed rows cleanly
    element('dnListSearchInput').value = 'Festive B';
    context.filterDeliveryNoteList();
    assert.equal(element('dnListKpiCount').innerText, '1');
    assert.ok(!element('dnListTableBody').innerHTML.includes('GHN-DN00001'));
    assert.ok(element('dnListTableBody').innerHTML.includes('SITE-1_FESTIVE-DN00002'));

    element('dnListSearchInput').value = '';
    context.filterDeliveryNoteList();
    assert.equal(element('dnListKpiCount').innerText, '2');

    // 3. Create from list view hides save and shows print after save, then returns & refreshes overview on close
    element('dnListWarehouseFilter').value = 'GHN';
    context.openCreateDeliveryNoteFromList();
    assert.equal(element('deliveryModal').style.display, 'flex');
    assert.equal(element('btnSaveDelivery').style.display, 'inline-flex');
    assert.equal(element('btnSavePrintDelivery').style.display, 'none');

    element('dnCustName').value = 'New Customer';
    element('dnContact').value = '0988111222';
    element('dnAddress').value = '100 Hue Street';
    context.processSaveDeliveryOnly();
    assert.equal(calls.saves.length, 1);
    assert.equal(element('btnSaveDelivery').style.display, 'none');
    assert.equal(element('btnSavePrintDelivery').style.display, 'inline-flex');

    context.closeDeliveryModal();
    assert.equal(element('deliveryModal').style.display, 'none');
    assert.equal(element('deliveryNoteListModal').style.display, 'flex');
    assert.equal(calls.workspaceRestores, 0);
    assert.equal(calls.listRequests.length, 2, 'overview reloads after save+close');

    // 4. Edit existing note -> updates via updateDeliveryNote, hides Save, reveals Print
    context.editDeliveryNoteFromList('GHN-DN00001');
    assert.equal(element('deliveryModal').style.display, 'flex');
    assert.equal(element('dnNextId').innerText, 'GHN-DN00001');
    assert.equal(element('dnCustName').value, 'Khách A Hà Nội');
    element('dnCustName').value = 'Khách A Đã Sửa';
    context.processSaveDeliveryOnly();
    assert.equal(calls.updates.length, 1);
    assert.equal(calls.updates[0].data.id, 'GHN-DN00001');
    assert.equal(calls.updates[0].data.customerName, 'Khách A Đã Sửa');
    assert.equal(element('btnSaveDelivery').style.display, 'none');
    assert.equal(element('btnSavePrintDelivery').style.display, 'inline-flex');
    context.closeDeliveryModal();

    // 5. Direct Print & Delete from overview
    context.printDeliveryNoteFromList('GHN-DN00001');
    const printedHtml = calls.writtenHtml || calls.popupWrittenHtml || '';
    assert.ok(printedHtml.includes('GHN-DN00001'));

    context.deleteDeliveryNoteFromList('GHN-DN00001');
    assert.equal(calls.deletes.length, 1);
    assert.equal(calls.deletes[0].dnId, 'GHN-DN00001');
    assert.ok(!element('dnListTableBody').innerHTML.includes('GHN-DN00001'));

    // 6. Close overview
    context.closeDeliveryNoteListView();
    assert.equal(element('deliveryNoteListModal').style.display, 'none');
});
