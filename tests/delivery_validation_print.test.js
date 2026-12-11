const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createDeliveryTestContext() {
    const elements = new Map();
    const calls = { toasts: [], saves: [], festiveSaves: [], previews: [], iframePrints: 0, workspaceRestores: 0, managerCloses: [] };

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

    return { context, element, calls };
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
