const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createElement(tagName = 'div') {
    const el = {
        tagName: tagName.toUpperCase(),
        value: '',
        innerHTML: '',
        innerText: '',
        textContent: '',
        disabled: false,
        readOnly: false,
        style: { display: 'none' },
        dataset: {},
        options: [],
        children: [],
        classList: {
            classes: new Set(),
            add(...cls) { cls.forEach(c => this.classes.add(c)); },
            remove(...cls) { cls.forEach(c => this.classes.delete(c)); },
            toggle(c, force) {
                if (force === undefined) {
                    if (this.classes.has(c)) this.classes.delete(c); else this.classes.add(c);
                } else if (force) this.classes.add(c); else this.classes.delete(c);
            },
            contains(c) { return this.classes.has(c); }
        },
        setAttribute(k, v) { this[k] = v; },
        getAttribute(k) { return this[k]; },
        focus() {},
        reset() {},
        appendChild(child) {
            this.children.push(child);
            if (this.tagName === 'SELECT' && child.tagName === 'OPTION') {
                this.options.push(child);
            }
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        reportValidity() { return true; }
    };
    return el;
}

function loadPurchasePoEnv(options = {}) {
    const elements = new Map();
    const storage = new Map();
    let toastMessages = [];

    const document = {
        getElementById(id) {
            if (!elements.has(id)) {
                const tag = id.includes('Select') || id.includes('Filter') ? 'select' : 'div';
                elements.set(id, createElement(tag));
            }
            return elements.get(id);
        },
        querySelector(selector) {
            return null;
        },
        querySelectorAll(selector) {
            return [];
        },
        createElement(tag) {
            return createElement(tag);
        }
    };

    const mockWarehouses = [
        { label: 'Kho Tổng Miền Bắc', code: 'WH-MB', warehouseCode: 'S01_17', site: 'HANATBP', city: 'Hà Nội' },
        { label: 'Kho Tổng Miền Nam', code: 'WH-MN', warehouseCode: 'S02_14', site: 'SGNAPMH', city: 'TP. Hồ Chí Minh' },
        { label: 'Kho Hàng Lạnh', code: 'WH-COLD', warehouseCode: 'S01_COLD', site: 'HANACLD', city: 'Hà Nội' }
    ];

    const runner = {
        withSuccessHandler(handler) {
            this.successHandler = handler;
            return this;
        },
        withFailureHandler(handler) {
            this.failureHandler = handler;
            return this;
        },
        purchaseGetVendorMasterData() {
            if (this.successHandler) this.successHandler({ success: true, data: [] });
        },
        purchaseGetWarehouseMasterData(token) {
            if (this.successHandler) this.successHandler({ success: true, warehouses: mockWarehouses });
        },
        purchaseGetOrders(token) {
            if (this.successHandler) this.successHandler({ success: true, orders: [] });
        }
    };

    const context = {
        console,
        document,
        window: {
            productCache: options.productCache || [
                {
                    i: 'F132065',
                    b: 'F132065',
                    v: 'Bánh Mì Baguette Mini (135g)',
                    u: 'PCS',
                    t: 'VATIT8',
                    pHN: 13000,
                    wHN: 12037,
                    pHCM: 14000,
                    wHCM: 12963
                }
            ]
        },
        currentUser: options.user || 'staff01',
        localStorage: {
            getItem(key) { return storage.has(key) ? storage.get(key) : null; },
            setItem(key, value) { storage.set(key, value); }
        },
        sessionStorage: {
            getItem(key) { return 'mock_token'; }
        },
        showToast(msg, type) {
            toastMessages.push({ msg, type });
        },
        isSubmoduleUnlockedForUser: options.isSubmoduleUnlockedForUser || ((mod, card) => options.unlocked === true),
        isUserAdmin: options.isUserAdmin || (() => options.isAdmin === true)
    };

    context.google = { script: { run: runner } };

    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    vm.runInContext(source.slice(start, end), context);

    const getElement = id => document.getElementById(id);

    return { context, elements, storage, getElement, toastMessages };
}

test('1. Staff account without permission cannot open PO list or create PO modal', () => {
    const { context, getElement, toastMessages } = loadPurchasePoEnv({
        user: 'nhanvien01',
        isAdmin: false,
        unlocked: false
    });

    // Try to open PO list view
    context.window.openPurchaseOrderListView('ALL');
    assert.equal(getElement('purchaseVoucherListView').style.display, 'none');
    assert.ok(toastMessages.some(t => t.msg.includes('chưa được phân quyền')));

    // Try to open PO create modal
    context.window.openCreatePurchaseOrderModal();
    assert.equal(getElement('purchaseOrderModal').style.display, 'none');
});

test('2. Admin account can open PO list and loads warehouses from DB', () => {
    const { context, getElement } = loadPurchasePoEnv({
        user: 'admin',
        isAdmin: true,
        unlocked: true
    });

    context.window.openPurchaseOrderListView('ALL');
    assert.equal(getElement('purchaseVoucherListView').style.display, 'block');

    // Verify warehouses are loaded from DB into poWarehouseSelect and poListWarehouseFilter
    context.window.loadPurchaseWarehouses();
    const whSelectHtml = getElement('poWarehouseSelect').innerHTML;
    assert.match(whSelectHtml, /Kho Tổng Miền Bắc \(WH-MB\)/);
    assert.match(whSelectHtml, /Kho Tổng Miền Nam \(WH-MN\)/);
    assert.match(whSelectHtml, /Kho Hàng Lạnh \(WH-COLD\)/);
});

test('3. Generates PO code formatted as PO-{MÃ STORE}-{000001}', () => {
    const { context } = loadPurchasePoEnv({
        user: 'admin',
        isAdmin: true,
        unlocked: true
    });

    context.window.loadPurchaseWarehouses();

    // Check code for WH-MB (starts at 000001 when empty)
    const poNum1 = context.window.generateNextPoNumber('Kho Tổng Miền Bắc (WH-MB)');
    assert.equal(poNum1, 'PO-WH-MB-000001');

    // Check code for WH-MN
    const poNum2 = context.window.generateNextPoNumber('Kho Tổng Miền Nam (WH-MN)');
    assert.equal(poNum2, 'PO-WH-MN-000001');

    // Check code for WH-COLD
    const poNumCold = context.window.generateNextPoNumber('Kho Hàng Lạnh (WH-COLD)');
    assert.equal(poNumCold, 'PO-WH-COLD-000001');

    // Check code for Store Hanoi Centre (RGSTBP)
    const poNumTbp = context.window.generateNextPoNumber('Store Hanoi Centre (RGSTBP)');
    assert.equal(poNumTbp, 'PO-RGSTBP-000001');

    // Check code for Store Syrena (RGSHN)
    const poNumHn = context.window.generateNextPoNumber('Store Syrena (RGSHN)');
    assert.equal(poNumHn, 'PO-RGSHN-000001');
});

test('4. Correctly extracts exclude-VAT unit price separated by Hanoi vs HCM region', () => {
    const { context } = loadPurchasePoEnv({
        user: 'admin',
        isAdmin: true,
        unlocked: true
    });

    const product = {
        i: 'F132065',
        v: 'Bánh Mì Baguette Mini (135g)',
        u: 'PCS',
        t: 'VATIT8',
        pHN: 13000,   // Giá HN gồm VAT
        wHN: 12037,   // Giá HN chưa VAT
        pHCM: 14000,  // Giá HCM gồm VAT
        wHCM: 12963   // Giá HCM chưa VAT
    };

    // Region checking
    assert.equal(context.window.getPoWarehouseRegion('S01_17 Kho Tổng Miền Bắc (Hà Nội)'), 'HN');
    assert.equal(context.window.getPoWarehouseRegion('S02_14 Kho Tổng Miền Nam (HCM)'), 'HCM');

    // Direct call to extractPoProductFields
    const fnExtract = context.window.extractPoProductFields;
    
    // 1. Hanoi warehouse -> takes wHN (12037)
    const hnRes = fnExtract(product, 'F132065', 'S01_17 Kho Tổng Miền Bắc (Hà Nội)');
    assert.equal(hnRes.unitPrice, 12037);
    assert.equal(hnRes.vatPercent, 8);

    // 2. HCM warehouse -> takes wHCM (12963)
    const hcmRes = fnExtract(product, 'F132065', 'S02_14 Kho Tổng Miền Nam (HCM)');
    assert.equal(hcmRes.unitPrice, 12963);
    assert.equal(hcmRes.vatPercent, 8);

    // 3. If wHN is 0/missing but pHN (13000) exists, calculates 13000 / 1.08 = 12037
    const productOnlyVatPrice = {
        i: 'F132065',
        v: 'Bánh Mì Baguette Mini (135g)',
        u: 'PCS',
        t: 'VATIT8',
        pHN: 13000,
        pHCM: 14000
    };
    const fallbackHnRes = fnExtract(productOnlyVatPrice, 'F132065', 'S01_17 Kho Tổng Miền Bắc (Hà Nội)');
    assert.equal(fallbackHnRes.unitPrice, 12037);
});
