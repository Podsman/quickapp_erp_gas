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
        style: {
            display: 'none',
            setProperty(name, value) { this[name] = value; }
        },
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

function loadPurchaseModule(masterDataResult, options = {}) {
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
        showToast() {}
    };
    if (options.backend !== false) context.google = { script: { run: runner } };
    if (options.savedVendors) storage.set('erp_purchase_vendors', JSON.stringify(options.savedVendors));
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
    assert.equal(getElement('vendorFormCode').value, 'NCC001');
    assert.equal(getElement('vendorFormCode').readOnly, true);
    getElement('vendorFormCode').value = 'AFF 01';
    getElement('vendorFormName').value = 'Duplicate supplier';
    context.window.saveVendorForm({ preventDefault() {} });
    assert.match(getElement('vendorFormError').textContent, /đã tồn tại/);
    assert.equal(getElement('vendorFormModal').style.display, 'flex');

    context.window.openAddVendorModal();
    getElement('vendorFormName').value = 'Custom supplier';
    getElement('vendorFormTerm').selectedOptions = [{ textContent: 'Công nợ 30 ngày' }];
    context.window.saveVendorForm({ preventDefault() {} });
    assert.match(getElement('poVendorSelect').innerHTML, /NCC001/);

    context.window.editVendor('AFF 01');
    assert.equal(getElement('vendorFormCode').readOnly, true);
    getElement('vendorFormName').value = 'Updated supplier';
    context.window.saveVendorForm({ preventDefault() {} });
    let records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.find(vendor => vendor.code === 'AFF 01').name, 'Updated supplier');

    context.window.openVendorDeleteConfirm('NCC001');
    context.window.confirmDeleteVendor();
    records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.some(vendor => vendor.code === 'NCC001'), false);
    assert.doesNotMatch(getElement('poVendorSelect').innerHTML, /NCC001/);

    context.window.openVendorDeleteConfirm('AFF 01');
    context.window.confirmDeleteVendor();
    records = JSON.parse(storage.get('erp_purchase_vendors'));
    assert.equal(records.find(vendor => vendor.code === 'AFF 01').status, 'INACTIVE');
    assert.doesNotMatch(getElement('poVendorSelect').innerHTML, /AFF 01/);
});

test('paginates all vendors and resets pagination when searching', () => {
    const vendors = Array.from({ length: 45 }, (_, index) => ({
        code: `V-${String(index + 1).padStart(3, '0')}`,
        name: `Supplier ${index + 1}`
    }));
    const { context, getElement } = loadPurchaseModule({ success: true, data: vendors });

    context.window.openVendorDirectoryModal();
    assert.equal((getElement('vendorDirectoryTableBody').innerHTML.match(/<tr/g) || []).length, 20);
    assert.equal(getElement('vendorPaginationSummary').textContent, 'Hiển thị 1-20 / 45 nhà cung cấp');
    context.window.changeVendorPage(1);
    assert.match(getElement('vendorPageLabel').textContent, /Trang 2 \/ 3/);
    assert.match(getElement('vendorDirectoryTableBody').innerHTML, /Supplier 21/);

    getElement('vendorSearchInput').value = 'Supplier 44';
    context.window.filterVendorDirectoryTable();
    assert.match(getElement('vendorPageLabel').textContent, /Trang 1 \/ 1/);
    assert.match(getElement('vendorDirectoryTableBody').innerHTML, /Supplier 44/);
    assert.doesNotMatch(getElement('vendorDirectoryTableBody').innerHTML, /Supplier 21/);

    getElement('vendorSearchInput').value = '';
    context.window.changeVendorPageSize(10);
    assert.equal((getElement('vendorDirectoryTableBody').innerHTML.match(/<tr/g) || []).length, 10);
});

test('generates the next unused NCC code including inactive vendors', () => {
    const { context, getElement } = loadPurchaseModule({ success: true, data: [] }, {
        savedVendors: [
            { code: 'NCC010', name: 'Inactive supplier', isCustom: true, status: 'INACTIVE' }
        ]
    });

    context.window.openVendorDirectoryModal();
    context.window.openAddVendorModal();
    assert.equal(getElement('vendorFormCode').value, 'NCC011');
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

test('does not display legacy sample vendors in preview mode', () => {
    const { context, getElement } = loadPurchaseModule(null, {
        backend: false,
        savedVendors: [
            { code: 'NCC001', name: 'Công Ty TNHH Thực Phẩm Tươi Sống Dalat GAPs' },
            { code: 'CUSTOM-01', name: 'User supplier', isCustom: true, status: 'ACTIVE' }
        ]
    });

    context.window.openVendorDirectoryModal();
    assert.match(getElement('vendorDirectoryTableBody').innerHTML, /User supplier/);
    assert.doesNotMatch(getElement('vendorDirectoryTableBody').innerHTML, /Dalat GAPs/);
});
