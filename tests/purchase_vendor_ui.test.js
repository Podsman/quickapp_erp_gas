const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function createElement() {
    return {
        value: '',
        innerHTML: '',
        textContent: '',
        disabled: false,
        style: { display: 'none' },
        dataset: {},
        classList: {
            add() {},
            remove() {},
            contains() { return false; }
        },
        setAttribute() {},
        focus() {},
        reset() {},
        reportValidity() { return true; }
    };
}

function loadPurchaseModule(masterDataResult) {
    const elements = new Map();
    const storage = new Map();
    const document = {
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, createElement());
            return elements.get(id);
        }
    };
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
            this.successHandler(masterDataResult);
        }
    };
    const context = {
        console,
        document,
        window: {},
        localStorage: {
            getItem(key) { return storage.has(key) ? storage.get(key) : null; },
            setItem(key, value) { storage.set(key, value); }
        },
        google: { script: { run: runner } },
        showToast() {}
    };
    vm.createContext(context);
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    vm.runInContext(source.slice(start, end), context);
    const getElement = id => {
        if (!elements.has(id)) elements.set(id, createElement());
        return elements.get(id);
    };
    return { context, elements, storage, getElement };
}

test('loads unique master vendors and provides form-based add, edit, and delete', () => {
    const { context, elements, storage, getElement } = loadPurchaseModule({
        success: true,
        data: [
            { code: 'AFF 01', name: 'Supplier A' },
            { code: 'AFF 01', name: 'Supplier A' },
            { code: 'UNDEFINED', name: 'Undefined' }
        ]
    });

    context.window.openVendorDirectoryModal();
    assert.match(getElement('vendorDirectoryTableBody').innerHTML, /AFF 01/);
    assert.doesNotMatch(getElement('vendorDirectoryTableBody').innerHTML, /UNDEFINED|Undefined/);
    assert.match(getElement('poVendorSelect').innerHTML, /Supplier A/);

    context.window.openAddVendorModal();
    getElement('vendorFormCode').value = 'AFF 01';
    getElement('vendorFormName').value = 'Duplicate supplier';
    context.window.saveVendorForm({ preventDefault() {} });
    assert.match(getElement('vendorFormError').textContent, /đã tồn tại/);
    assert.equal(getElement('vendorFormModal').style.display, 'flex');

    context.window.openAddVendorModal();
    getElement('vendorFormCode').value = 'CUSTOM-01';
    getElement('vendorFormName').value = 'Custom supplier';
    getElement('vendorFormTerm').selectedOptions = [{ textContent: 'Công nợ 30 ngày' }];
    context.window.saveVendorForm({ preventDefault() {} });
    assert.match(getElement('poVendorSelect').innerHTML, /CUSTOM-01/);

    context.window.editVendor('AFF 01');
    assert.equal(getElement('vendorFormCode').disabled, true);
    getElement('vendorFormName').value = 'Updated supplier';
    context.window.saveVendorForm({ preventDefault() {} });
    let records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.find(vendor => vendor.code === 'AFF 01').name, 'Updated supplier');

    context.window.openVendorDeleteConfirm('CUSTOM-01');
    context.window.confirmDeleteVendor();
    records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.some(vendor => vendor.code === 'CUSTOM-01'), false);
    assert.doesNotMatch(getElement('poVendorSelect').innerHTML, /CUSTOM-01/);

    context.window.openVendorDeleteConfirm('AFF 01');
    context.window.confirmDeleteVendor();
    records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.find(vendor => vendor.code === 'AFF 01').status, 'INACTIVE');
    assert.doesNotMatch(getElement('poVendorSelect').innerHTML, /AFF 01/);
});

test('does not fall back to sample vendors when Master Data loading fails', () => {
    const { context, elements, getElement } = loadPurchaseModule({
        success: false,
        message: 'Query result schema is invalid.'
    });

    context.window.openVendorDirectoryModal();
    assert.match(getElement('vendorDirectoryTableBody').innerHTML, /schema is invalid/);
    assert.equal(getElement('poVendorSelect').disabled, true);
    assert.doesNotMatch(getElement('poVendorSelect').innerHTML, /NCC00/);
});
