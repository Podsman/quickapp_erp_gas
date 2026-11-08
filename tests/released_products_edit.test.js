const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const modulePath = path.join(__dirname, '..', 'js_module_released_products.html');

function createHarness() {
    const pending = {};
    const savedPayloads = [];
    const elements = new Map();
    const selectIds = new Set([
        'rpVendorFilter', 'rpCategoryFilter', 'rpStatusFilter', 'rpFormVendorSelect',
        'rpFormPurchaseUnit', ...Array.from({ length: 8 }, (_, index) => `rpFormCategory${index + 1}`)
    ]);

    function createElement(id) {
        const element = {
            id,
            value: '',
            innerText: '',
            className: '',
            style: { display: '', setProperty() {} },
            classList: {
                add() {},
                remove() {},
                contains() { return false; }
            },
            getAttribute() { return null; },
            setAttribute() {},
            querySelector() { return null; },
            querySelectorAll() { return []; },
            focus() {}
        };
        if (selectIds.has(id)) {
            let options = [];
            let selectedValue = '';
            Object.defineProperty(element, 'innerHTML', {
                get() { return options.map(option => `<option value="${option.value}">${option.label}</option>`).join(''); },
                set(html) {
                    options = Array.from(String(html).matchAll(/<option(?:\s+value="([^"]*)")?[^>]*>([\s\S]*?)<\/option>/g))
                        .map(match => ({ value: match[1] || '', label: match[2] }));
                    selectedValue = options.length ? options[0].value : '';
                }
            });
            Object.defineProperty(element, 'value', {
                get() { return selectedValue; },
                set(value) {
                    const requested = String(value || '');
                    selectedValue = options.some(option => option.value === requested) ? requested : '';
                }
            });
        } else {
            element.innerHTML = '';
        }
        return element;
    }

    const document = {
        readyState: 'complete',
        addEventListener() {},
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, createElement(id));
            return elements.get(id);
        },
        querySelectorAll() { return []; },
        createElement() { return createElement('created'); },
        body: { appendChild() {}, removeChild() {} }
    };

    const runner = {
        withSuccessHandler(handler) { this.successHandler = handler; return this; },
        withFailureHandler(handler) { this.failureHandler = handler; return this; },
        getReleasedProductsVendorsList() { pending.vendors = this.successHandler; },
        getReleasedProductCategories() { pending.categories = this.successHandler; },
        getReleasedProductPurchaseUnits() { pending.units = this.successHandler; },
        getReleasedProductsMaster() { pending.products = this.successHandler; },
        saveReleasedProductMaster(token, payload) {
            savedPayloads.push(payload);
            if (this.successHandler) this.successHandler({ success: true });
        }
    };

    const productCache = [
        {
            i: 'RP-001',
            b: '8934567890123',
            v: 'Green tea',
            e: 'Green tea',
            u: 'PCS',
            vid: 'VENDOR-OLD',
            vname: 'Saved supplier name',
            vgrp: 'Saved supplier group',
            cat1: 'L1 - FOOD',
            cat2: 'L2 - TEA',
            cat3: 'L3 - GREEN TEA',
            cat4: 'L4 - BULK',
            cat5: 'L5 - PACKAGED',
            cat6: 'L6 - LOCAL',
            cat7: 'L7 - PREMIUM',
            cat8: 'L8 - LEGACY'
        },
        { i: 'RP-002', b: '8934567890124', v: 'Another product', e: 'Another product', u: 'PCS' }
    ];
    const backendProducts = productCache.map(product => ({
        productId: product.i,
        barcode: product.b,
        nameVn: product.v,
        nameEn: product.e,
        unit: product.u,
        vendorId: product.vid || '',
        vendorName: product.vname || '',
        vendorGroup: product.vgrp || '',
        categoryLevels: Array.from({ length: 8 }, (_, index) => product[`cat${index + 1}`] || '')
    }));
    const window = {
        addEventListener() {},
        open() { return { document: { write() {}, close() {} } }; },
        productCache
    };
    const context = {
        window,
        document,
        console,
        productCache,
        sessionStorage: { getItem() { return 'token'; } },
        google: { script: { run: runner } },
        setTimeout(callback) { callback(); },
        clearTimeout() {},
        Blob: class {},
        URL: { createObjectURL() { return 'blob:url'; }, revokeObjectURL() {} }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(modulePath, 'utf8').replace(/<\/?script>/g, ''), context);

    const categories = Array.from({ length: 7 }, (_, index) => ({
        categoryId: `CAT-${index + 1}`,
        categoryLevel: index + 1,
        parentCategoryId: index ? `CAT-${index}` : '',
        sourceValue: productCache[0][`cat${index + 1}`],
        isActive: true
    }));

    return { window, document, pending, savedPayloads, categories, backendProducts };
}

function loadProductMaster(harness, products = harness.backendProducts) {
    harness.pending.products({ success: true, data: products });
}

function loadLookups(harness, includeVendor) {
    if (includeVendor) {
        harness.pending.vendors({
            success: true,
            data: [{
                id: 'VENDOR-OLD',
                name: 'Current supplier name',
                contactPerson: 'Current contact',
                phone: '0900000000',
                group: 'Current supplier group',
                paymentTerms: 'NET30'
            }]
        });
    } else {
        harness.pending.vendors({ success: true, data: [] });
    }
    harness.pending.categories({ success: true, data: harness.categories });
    harness.pending.units({
        success: true,
        data: [{ sourceValue: 'PCS', unitCode: 'PCS', isActive: true }]
    });
}

test('edit form restores saved supplier and all categories when reference lists load later', () => {
    const harness = createHarness();
    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness);
    harness.window.openReleasedProductEditModal(false, 'RP-001');

    assert.equal(harness.document.getElementById('rpFormVendorId').value, 'VENDOR-OLD');
    assert.equal(harness.document.getElementById('rpFormVendorName').value, 'Saved supplier name');
    for (let level = 1; level <= 8; level++) {
        assert.match(
            harness.document.getElementById(`rpFormCategory${level}`).innerHTML,
            new RegExp(`L${level} - ${level === 8 ? 'LEGACY' : ['FOOD', 'TEA', 'GREEN TEA', 'BULK', 'PACKAGED', 'LOCAL', 'PREMIUM'][level - 1]}`)
        );
    }

    loadLookups(harness, false);

    assert.equal(harness.document.getElementById('rpFormVendorSelect').value, 'VENDOR-OLD');
    assert.equal(harness.document.getElementById('rpFormVendorId').value, 'VENDOR-OLD');
    assert.equal(harness.document.getElementById('rpFormVendorName').value, 'Saved supplier name');
    assert.equal(harness.document.getElementById('rpFormVendorGroup').value, 'Saved supplier group');
    for (let level = 1; level <= 7; level++) {
        assert.equal(harness.document.getElementById(`rpFormCategory${level}`).value, `CAT-${level}`);
    }
    assert.equal(harness.document.getElementById('rpFormCategory8').value, '__rpStoredCategory8__');
    assert.match(harness.document.getElementById('rpFormCategory8').innerHTML, /L8 - LEGACY/);
});

test('edit form uses loaded supplier details without losing stored values missing from the master', () => {
    const harness = createHarness();
    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness);
    loadLookups(harness, true);
    harness.window.openReleasedProductEditModal(false, 'RP-001');

    assert.equal(harness.document.getElementById('rpFormVendorSelect').value, 'VENDOR-OLD');
    assert.equal(harness.document.getElementById('rpFormVendorName').value, 'Current supplier name');
    assert.equal(harness.document.getElementById('rpFormVendorContact').value, 'Current contact');
    assert.equal(harness.document.getElementById('rpFormVendorPhone').value, '0900000000');
    assert.equal(harness.document.getElementById('rpFormVendorGroup').value, 'Current supplier group');
    for (let level = 1; level <= 7; level++) {
        assert.equal(harness.document.getElementById(`rpFormCategory${level}`).value, `CAT-${level}`);
    }
    assert.equal(harness.document.getElementById('rpFormCategory8').value, '__rpStoredCategory8__');
});

test('supplier data arriving after edit enriches the existing supplier selection', () => {
    const harness = createHarness();
    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness);
    harness.window.openReleasedProductEditModal(false, 'RP-001');

    harness.pending.vendors({
        success: true,
        data: [{
            id: 'VENDOR-OLD',
            name: 'Current supplier name',
            contactPerson: 'Current contact',
            phone: '0900000000',
            group: 'Current supplier group',
            paymentTerms: 'NET30'
        }]
    });

    assert.equal(harness.document.getElementById('rpFormVendorSelect').value, 'VENDOR-OLD');
    assert.equal(harness.document.getElementById('rpFormVendorName').value, 'Current supplier name');
    assert.equal(harness.document.getElementById('rpFormVendorContact').value, 'Current contact');
    assert.equal(harness.document.getElementById('rpFormVendorPhone').value, '0900000000');
    assert.equal(harness.document.getElementById('rpFormVendorGroup').value, 'Current supplier group');
    assert.equal(harness.document.getElementById('rpFormPaymentTerms').value, 'NET30');
});

test('saving an unchanged edit preserves saved categories that are absent from the lookup list', () => {
    const harness = createHarness();
    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness);
    harness.window.openReleasedProductEditModal(false, 'RP-001');
    loadLookups(harness, false);

    harness.window.saveReleasedProductData(false);

    assert.equal(harness.savedPayloads.length, 1);
    assert.deepEqual(Array.from(harness.savedPayloads[0].categoryLevels), [
        'L1 - FOOD', 'L2 - TEA', 'L3 - GREEN TEA', 'L4 - BULK',
        'L5 - PACKAGED', 'L6 - LOCAL', 'L7 - PREMIUM', 'L8 - LEGACY'
    ]);
    assert.deepEqual(Array.from(harness.savedPayloads[0].categoryIds), Array(8).fill(''));
    assert.equal(harness.savedPayloads[0].vendorId, 'VENDOR-OLD');
    assert.equal(harness.savedPayloads[0].vendorName, 'Saved supplier name');
});

test('saving an unchanged edit remains possible when category lookup has not loaded', () => {
    const harness = createHarness();
    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness);
    harness.window.openReleasedProductEditModal(false, 'RP-001');
    harness.pending.units({
        success: true,
        data: [{ sourceValue: 'PCS', unitCode: 'PCS', isActive: true }]
    });

    harness.window.saveReleasedProductData(false);

    assert.equal(harness.savedPayloads.length, 1);
    assert.deepEqual(Array.from(harness.savedPayloads[0].categoryLevels), [
        'L1 - FOOD', 'L2 - TEA', 'L3 - GREEN TEA', 'L4 - BULK',
        'L5 - PACKAGED', 'L6 - LOCAL', 'L7 - PREMIUM', 'L8 - LEGACY'
    ]);
    assert.equal(harness.savedPayloads[0].vendorId, 'VENDOR-OLD');
    assert.equal(harness.savedPayloads[0].vendorName, 'Saved supplier name');
});

test('dashboard prefers complete backend product records over sparse local cache values', () => {
    const harness = createHarness();
    const sparseProduct = {
        ...harness.backendProducts[0],
        vendorId: 'VENDOR-CANONICAL',
        vendorName: 'Canonical supplier',
        categoryLevels: [
            '',
            '101 - DRY FOOD',
            '10101 - SWEET GROCERY',
            '',
            '101010303 - DRIED FRUITS',
            '',
            '',
            ''
        ]
    };

    harness.window.openReleasedProductsDashboard();
    loadProductMaster(harness, [sparseProduct]);
    harness.window.openReleasedProductEditModal(false, 'RP-001');

    assert.equal(harness.document.getElementById('rpFormVendorId').value, 'VENDOR-CANONICAL');
    assert.equal(harness.document.getElementById('rpFormVendorName').value, 'Canonical supplier');

    const pathValues = [
        '1 - FOOD',
        '101 - DRY FOOD',
        '10101 - SWEET GROCERY',
        '1010103 - DRIED FRUITS',
        '101010303 - DRIED FRUITS'
    ];
    const categories = pathValues.map((sourceValue, index) => ({
        categoryId: `TREE-${index + 1}`,
        categoryLevel: index + 1,
        parentCategoryId: index ? `TREE-${index}` : '',
        sourceValue,
        isActive: true
    }));
    harness.pending.categories({ success: true, data: categories });

    for (let level = 1; level <= pathValues.length; level++) {
        const select = harness.document.getElementById(`rpFormCategory${level}`);
        assert.equal(select.value, `TREE-${level}`);
        assert.match(select.innerHTML, new RegExp(pathValues[level - 1]));
    }

    harness.pending.units({
        success: true,
        data: [{ sourceValue: 'PCS', unitCode: 'PCS', isActive: true }]
    });
    harness.window.saveReleasedProductData(false);

    assert.equal(harness.savedPayloads.length, 1);
    assert.deepEqual(Array.from(harness.savedPayloads[0].categoryLevels), pathValues.concat(['', '', '']));
    assert.deepEqual(Array.from(harness.savedPayloads[0].categoryIds), [
        'TREE-1', 'TREE-2', 'TREE-3', 'TREE-4', 'TREE-5', '', '', ''
    ]);
    assert.equal(harness.savedPayloads[0].vendorId, 'VENDOR-CANONICAL');
    assert.equal(harness.savedPayloads[0].vendorName, 'Canonical supplier');
});
