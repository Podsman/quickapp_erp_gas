const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function extractBetween(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    assert.notEqual(start, -1, `Missing start marker: ${startMarker}`);
    const end = source.indexOf(endMarker, start);
    assert.notEqual(end, -1, `Missing end marker: ${endMarker}`);
    return source.slice(start, end + endMarker.length);
}

function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...names) { names.forEach(n => set.add(n)); },
        remove(...names) { names.forEach(n => set.delete(n)); },
        contains(name) { return set.has(name); },
        toggle(name, force) {
            if (force === undefined) {
                if (set.has(name)) { set.delete(name); return false; }
                set.add(name); return true;
            }
            if (force) set.add(name);
            else set.delete(name);
            return Boolean(force);
        }
    };
}

function makeFakeElement(id = '', initialHtml = '') {
    return {
        id,
        value: '',
        innerText: '',
        _innerHTML: initialHtml,
        get innerHTML() { return this._innerHTML; },
        set innerHTML(val) {
            this._innerHTML = String(val);
            if (!val) this.children = [];
        },
        disabled: false,
        style: {
            setProperty(k, v) { this[k] = v; }
        },
        classList: makeClassList(),
        attributes: {},
        children: [],
        removed: false,
        focused: false,
        selected: false,
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return this.attributes[k]; },
        appendChild(child) { this.children.push(child); },
        insertAdjacentHTML(_pos, html) { this._innerHTML += html; },
        remove() { this.removed = true; },
        focus() { this.focused = true; },
        select() { this.selected = true; },
        closest() { return null; }
    };
}

test('recallModal renders ERP dynamic table, filters safely, and cleans up Escape listener', () => {
    const source = fs.readFileSync(path.join(root, 'js_module_pos.html'), 'utf8');
    const slice = extractBetween(
        source,
        '// --- PHẦN 3: GỌI LẠI ĐƠN & TẠM HOÃN (RECALL & SUSPEND BILL) ---',
        'window.executeRecall = executeRecall;'
    );

    const listeners = new Map();
    const elements = new Map();
    let insertedBodyHtml = '';
    const recallCalls = [];
    const sampleList = [
        {
            id: 'SUS-1',
            date: '2026-11-21T10:15:00.000Z',
            customer: 'Khách <script>alert(1)</script>',
            total: '2.561.000 đ',
            store: 'RGSTBP',
            createdBy: 'ANNAM GOURMET'
        },
        {
            id: 'SUS-2',
            date: '2026-11-21T11:30:00.000Z',
            customer: 'P2561',
            total: '1.728.000',
            store: 'RGSHN',
            createdBy: 'syrena'
        }
    ];

    function syncIdsFromHtml(html) {
        const idMatches = [...html.matchAll(/id="([^"]+)"/g)];
        for (const m of idMatches) {
            if (!elements.has(m[1])) elements.set(m[1], makeFakeElement(m[1]));
        }
    }

    const body = {
        insertAdjacentHTML(_pos, html) {
            insertedBodyHtml += html;
            syncIdsFromHtml(html);
        }
    };

    const ctx = {
        window: {},
        localStorage: { getItem: () => null },
        document: {
            body,
            getElementById(id) {
                const el = elements.get(id);
                return el && !el.removed ? el : null;
            },
            createElement(tag) {
                return makeFakeElement(tag);
            },
            addEventListener(type, fn) { listeners.set(type, fn); },
            removeEventListener(type, fn) {
                if (listeners.get(type) === fn) listeners.delete(type);
            }
        },
        google: {
            script: {
                run: {
                    withSuccessHandler(fn) { this._ok = fn; return this; },
                    withFailureHandler(fn) { this._err = fn; return this; },
                    getSuspendedList(store, role) {
                        recallCalls.push({ store, role });
                        this._ok(sampleList);
                    }
                }
            }
        },
        console: { error() {} },
        setTimeout,
        clearTimeout
    };
    ctx.window = ctx;
    ctx.window.currentUserStore = 'ALL';
    ctx.window.currentUserRole = 'admin';

    vm.runInNewContext(slice, ctx);
    ctx.openRecallModal();

    assert.equal(recallCalls.length, 1);
    assert.ok(insertedBodyHtml.includes('erp-dynamic-modal'));
    assert.ok(insertedBodyHtml.includes('erp-modal-panel'));
    assert.equal(/purple-600|purple-500|bg-purple/.test(insertedBodyHtml), false);

    const tbody = elements.get('recallTableBody');
    assert.equal(tbody.children.length, 2);
    assert.ok(tbody.children[0].innerHTML.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(tbody.children[0].innerHTML.includes('aria-label="Gọi đơn SUS-1"'));
    assert.ok(tbody.children[0].innerHTML.includes('whitespace-nowrap'));
    assert.ok(tbody.children[1].innerHTML.includes('1.728.000 đ'));
    assert.equal(elements.get('recallOrderCountBadge').textContent, '2 đơn');

    elements.get('recallSearchInput').value = 'P2561';
    ctx.filterRecallTable();
    assert.equal(tbody.children.length, 1);
    assert.equal(elements.get('recallOrderCountBadge').textContent, '1 / 2 đơn');

    ctx.renderRecallTable([], false);
    assert.ok(tbody.innerHTML.includes('recall-empty-row'));
    assert.ok(tbody.innerHTML.includes('recall-empty-state'));

    assert.ok(listeners.has('keydown'));
    listeners.get('keydown')({ key: 'Escape' });
    assert.equal(listeners.has('keydown'), false);
    assert.equal(elements.get('recallModal').removed, true);
});

test('suspendNameModal renders ERP dynamic summary, assigns customer safely, and submits payload', () => {
    const source = fs.readFileSync(path.join(root, 'js_module_warehouse.html'), 'utf8');
    const slice = extractBetween(
        source,
        '// 🛠️ LOGIC SUSPEND BILL - Annam Gourmet Distribution System STANDARD',
        'ensureSuspendModal();'
    );

    const listeners = new Map();
    const elements = new Map();
    const customerInput = makeFakeElement('customerNameInput');
    customerInput.value = 'Khách "VIP" <A&B>';
    elements.set('customerNameInput', customerInput);
    const grandTotal = makeFakeElement('grandTotal');
    grandTotal.innerText = '2.561.000 đ';
    elements.set('grandTotal', grandTotal);
    const discountInput = makeFakeElement('discountInput');
    discountInput.value = '10';
    elements.set('discountInput', discountInput);

    const savedPayloads = [];
    const toasts = [];
    let cleared = false;

    function registerIdsFromHtml(html) {
        const idMatches = [...html.matchAll(/id="([^"]+)"/g)];
        for (const m of idMatches) {
            if (!elements.has(m[1])) elements.set(m[1], makeFakeElement(m[1]));
        }
    }

    const ctx = {
        window: {},
        tableData: [
            { code: 'SKU1', quantity: 2, priceWithVat: 1000000 },
            { code: 'SKU2', quantity: 1.5, priceWithVat: 561000 }
        ],
        localStorage: { getItem: () => 'RGSTBP' },
        showToast: (msg, type) => toasts.push({ msg, type }),
        clearTable: () => { cleared = true; },
        document: {
            body: {
                appendChild(el) {
                    elements.set(el.id, el);
                    registerIdsFromHtml(el.innerHTML);
                }
            },
            getElementById(id) {
                const el = elements.get(id);
                return el && !el.removed ? el : null;
            },
            createElement(tag) {
                return makeFakeElement(tag);
            },
            addEventListener(type, fn) { listeners.set(type, fn); },
            removeEventListener(type, fn) {
                if (listeners.get(type) === fn) listeners.delete(type);
            }
        },
        google: {
            script: {
                run: {
                    withSuccessHandler(fn) { this._ok = fn; return this; },
                    withFailureHandler(fn) { this._err = fn; return this; },
                    saveSuspendedBill(payload) {
                        savedPayloads.push(payload);
                        this._ok({ success: true });
                    }
                }
            }
        },
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        alert() {}
    };
    ctx.window = ctx;
    ctx.window.currentUserStore = 'RGSTBP';
    ctx.window.currentUser = 'cashier01';

    vm.runInNewContext(slice, ctx);
    ctx.window.actionSuspendBill();

    const modalEl = elements.get('suspendNameModal');
    assert.ok(modalEl, 'suspendNameModal must be created');
    assert.ok(modalEl.className.includes('erp-dynamic-modal'));
    assert.ok(modalEl.innerHTML.includes('erp-modal-panel'));
    assert.equal(/background:\s*white|#ea580c/.test(modalEl.innerHTML), false);
    assert.ok(modalEl.innerHTML.includes('2 dòng · 3.5 SL'));
    assert.ok(modalEl.innerHTML.includes('2.561.000 đ'));

    const noteInput = elements.get('suspendNoteInput');
    assert.equal(noteInput.value, 'Khách "VIP" <A&B>');

    elements.get('btnConfirmSuspend').onclick();
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].customerName, 'Khách "VIP" <A&B>');
    assert.equal(savedPayloads[0].discount, 10);
    assert.equal(savedPayloads[0].store, 'RGSTBP');
    assert.equal(cleared, true);
    assert.equal(toasts[0].type, 'success');
    assert.equal(listeners.has('keydown'), false);
});

test('discountListModal renders full promotion names in table, filters cleanly, and applies names with quotes', () => {
    const source = fs.readFileSync(path.join(root, 'js_module_settings.html'), 'utf8');
    const slice = extractBetween(
        source,
        '// HỆ THỐNG CHƯƠNG TRÌNH KHUYẾN MÃI - Annam Gourmet Distribution System STANDARD',
        'window.closeDiscountModal = closeDiscountModal;'
    );

    assert.equal(source.includes('class="font-bold text-gray-800 dark:text-white line-clamp-1 text-sm"'), false);

    const elements = new Map();
    const listeners = new Map();
    let insertedBodyHtml = '';
    const discountInput = makeFakeElement('discountInput');
    elements.set('discountInput', discountInput);

    let calcCount = 0;
    const toasts = [];
    const promoList = [
        {
            name: "Giảm giá 15% hàng 'Đặc biệt' dịp lễ hội cuối năm",
            type: 'PERCENT',
            value: 15,
            category: 'FESTIVE',
            fromDate: '2020-01-01',
            toDate: '2030-12-31',
            minOrder: 500000
        },
        {
            name: 'Voucher tiền mặt 100K',
            type: 'FIXED',
            value: 100000,
            category: 'ALL',
            fromDate: '2020-01-01',
            toDate: '2030-12-31',
            minOrder: 0
        },
        {
            name: 'Chương trình đã hết hạn',
            type: 'PERCENT',
            value: 50,
            category: 'ALL',
            fromDate: '2020-01-01',
            toDate: '2021-01-01',
            minOrder: 0
        }
    ];

    function syncIdsFromHtml(html) {
        const idMatches = [...html.matchAll(/id="([^"]+)"/g)];
        for (const m of idMatches) {
            if (!elements.has(m[1])) elements.set(m[1], makeFakeElement(m[1]));
        }
    }

    const ctx = {
        window: {},
        calculateTotal: () => { calcCount += 1; },
        showToast: (msg, type) => toasts.push({ msg, type }),
        setTimeout: () => 0,
        document: {
            body: {
                insertAdjacentHTML(_pos, html) {
                    insertedBodyHtml += html;
                    syncIdsFromHtml(html);
                }
            },
            querySelectorAll: () => [],
            getElementById(id) {
                return elements.get(id) || null;
            },
            addEventListener(type, fn) { listeners.set(type, fn); },
            removeEventListener(type, fn) {
                if (listeners.get(type) === fn) listeners.delete(type);
            }
        },
        google: {
            script: {
                run: {
                    withSuccessHandler(fn) { this._ok = fn; return this; },
                    withFailureHandler(fn) { this._err = fn; return this; },
                    getDiscountConfig() { this._ok(promoList); }
                }
            }
        }
    };
    ctx.window = ctx;

    vm.runInNewContext(slice, ctx);
    ctx.window.openDiscountModal();

    assert.ok(insertedBodyHtml.includes('discount-erp-table'));
    assert.equal(insertedBodyHtml.includes('line-clamp-1'), false);

    const tbody = elements.get('discountListContainer');
    assert.ok(tbody.innerHTML.includes("Giảm giá 15% hàng &#39;Đặc biệt&#39; dịp lễ hội cuối năm"));
    assert.ok(tbody.innerHTML.includes('500.000 đ'));
    assert.ok(tbody.innerHTML.includes('whitespace-nowrap'));
    assert.equal(elements.get('discountCountBadge').textContent, '3 chương trình');

    ctx.window.setDiscountFilter('FIXED');
    assert.equal(elements.get('discountCountBadge').textContent, '1 / 3 chương trình');
    assert.ok(tbody.innerHTML.includes('Voucher tiền mặt 100K'));

    ctx.window.setDiscountFilter('VALID');
    assert.equal(elements.get('discountCountBadge').textContent, '2 / 3 chương trình');

    ctx.window.setDiscountFilter('ALL');
    ctx.window.applyDiscountByIndex(0);
    assert.equal(ctx.currentDiscount.name, promoList[0].name);
    assert.equal(ctx.currentDiscount.value, 15);
    assert.equal(discountInput.value, 15);
    assert.equal(calcCount, 1);
    assert.equal(toasts[0].type, 'success');

    ctx.window.removeDiscount();
    assert.deepEqual(
        { type: ctx.currentDiscount.type, value: ctx.currentDiscount.value, name: ctx.currentDiscount.name },
        { type: 'NONE', value: 0, name: '' }
    );
    assert.equal(discountInput.value, 0);
    assert.equal(calcCount, 2);
    assert.equal(listeners.has('keydown'), false);
});

test('static modal_pos.html and CSS partials align with ERP dynamic modal rules', () => {
    const modalPos = fs.readFileSync(path.join(root, 'modal_pos.html'), 'utf8');
    const cssComponents = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');
    const cssMobile = fs.readFileSync(path.join(root, 'css_mobile.html'), 'utf8');

    for (const id of ['recallModal', 'discountListModal', 'suspendNameModal']) {
        assert.match(modalPos, new RegExp(`id="${id}"[^>]*class="erp-dynamic-modal`));
    }
    assert.match(cssComponents, /body:not\(\.light-mode\) :is\(#recallModal, #suspendNameModal, #discountListModal\)/);
    assert.match(cssComponents, /#discountListModal \.discount-erp-table \.discount-erp-row/);
    assert.match(cssMobile, /body\.mobile-flow-active #recallModal \.recall-order-row/);
    assert.match(cssMobile, /body\.mobile-flow-active #suspendNameModal/);
    assert.match(cssMobile, /body\.mobile-flow-active #discountListModal/);
});
