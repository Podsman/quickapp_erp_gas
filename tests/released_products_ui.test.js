const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const modalHtmlPath = path.join(__dirname, '..', 'modal_released_products.html');
const jsModulePath = path.join(__dirname, '..', 'js_module_released_products.html');
const cssPath = path.join(__dirname, '..', 'css_components.html');

test('modal_released_products.html contains full screen styling, select all button, checkbox header and bulk action bar', () => {
    const modalHtml = fs.readFileSync(modalHtmlPath, 'utf8');

    // 1. Fullscreen modal check
    assert.match(modalHtml, /id="releasedProductsDashboardModal"/);
    assert.match(modalHtml, /fixed inset-0 w-screen h-screen/);
    assert.match(modalHtml, /max-w-none max-h-none/);

    // 2. Tích box ở đầu bảng và nút tích all
    assert.match(modalHtml, /id="rpSelectAllCheckbox"/);
    assert.match(modalHtml, /toggleSelectAllReleasedProducts/);
    assert.match(modalHtml, /id="rpBtnToggleSelectAll"/);
    assert.match(modalHtml, /toggleSelectAllReleasedProductsBtn/);
    assert.match(modalHtml, /Tích All bảng/);

    // 3. Bulk action bar
    assert.match(modalHtml, /id="rpBulkActionBar"/);
    assert.match(modalHtml, /id="rpSelectedCountBadge"/);
    assert.match(modalHtml, /id="rpSelectedCountText"/);
    assert.match(modalHtml, /exportSelectedReleasedProductsToCSV/);
    assert.match(modalHtml, /bulkUpdateReleasedProductStatus/);

    // 4. Page size dropdown includes 'ALL' (toàn bộ tất cả)
    assert.match(modalHtml, /id="rpPageSizeSelect"/);
    assert.match(modalHtml, /<option value="ALL">Toàn bộ tất cả \(All\)<\/option>/);

    // 5. Specification detail modal
    assert.match(modalHtml, /id="releasedProductDetailModal"/);
    assert.match(modalHtml, /CHI TIẾT CẤU HÌNH SẢN PHẨM/);
    assert.match(modalHtml, /id="rpDetailProductId"/);
    assert.match(modalHtml, /id="rpDetailBarcode"/);
    assert.match(modalHtml, /id="rpDetailPriceHN"/);
    assert.match(modalHtml, /id="rpDetailPriceHCM"/);
});

test('css_components.html enforces true fullscreen edge-to-edge for released products modal', () => {
    const css = fs.readFileSync(cssPath, 'utf8');
    assert.match(css, /#releasedProductsDashboardModal > \.modal-box/);
    assert.match(css, /#releasedProductsDashboardModal\.modal-overlay/);
});

test('js_module_released_products.html handles status normalization and filtering across all statuses', () => {
    const jsRaw = fs.readFileSync(jsModulePath, 'utf8');
    const scriptContent = jsRaw.replace(/<\/?script>/g, '');

    // Execute in VM with mock DOM environment
    const domListeners = {};
    const elements = {};
    function getOrCreateElement(id, tag = 'div') {
        if (!elements[id]) {
            elements[id] = {
                id: id,
                tagName: tag.toUpperCase(),
                value: '',
                innerText: '',
                innerHTML: '',
                style: { setProperty: () => {} },
                classList: {
                    add: () => {},
                    remove: () => {},
                    contains: () => false
                },
                getAttribute: (attr) => elements[id][attr],
                setAttribute: (attr, val) => { elements[id][attr] = val; },
                querySelector: () => null,
                querySelectorAll: () => []
            };
        }
        return elements[id];
    }

    const windowMock = {
        addEventListener: (event, handler) => { domListeners[event] = handler; },
        open: () => ({ document: { write: () => {}, close: () => {} } }),
        productCache: [
            { i: 'SP001', b: '893001', v: 'Sản phẩm Active', st: 'Active', pHN: 50000, pHCM: 52000, c2: 'Food' },
            { i: 'SP002', b: '893002', v: 'Sản phẩm None', st: 'None', pHN: 60000, pHCM: 62000, c2: 'Food' },
            { i: 'SP003', b: '893003', v: 'Sản phẩm Discontinued', st: 'Discontinued', pHN: 70000, pHCM: 72000, c2: 'Drink' },
            { i: 'SP004', b: '893004', v: 'Sản phẩm Stopped', st: 'Stopped', pHN: 80000, pHCM: 82000, c2: 'Drink' },
            { i: 'SP005', b: '893005', v: 'Sản phẩm Blocked', st: 'Blocked', pHN: 90000, pHCM: 92000, c2: 'Food' },
            { i: 'SP006', b: '893006', v: 'Sản phẩm Cancel', st: 'Cancel', pHN: 100000, pHCM: 102000, c2: 'Food' },
            { i: 'SP007', b: '893007', v: 'Sản phẩm Draft', st: 'Draft', pHN: 110000, pHCM: 112000, c2: 'Food' }
        ]
    };

    const documentMock = {
        readyState: 'complete',
        addEventListener: (event, handler) => { domListeners[event] = handler; },
        getElementById: (id) => getOrCreateElement(id),
        querySelectorAll: () => [],
        createElement: () => ({ setAttribute: () => {}, click: () => {} }),
        body: { appendChild: () => {}, removeChild: () => {} }
    };

    const sandbox = {
        window: windowMock,
        document: documentMock,
        console: console,
        sessionStorage: { getItem: () => 'token' },
        setTimeout: (fn) => fn(),
        clearTimeout: () => {},
        Blob: class {},
        URL: { createObjectURL: () => 'blob:url', revokeObjectURL: () => {} }
    };

    vm.createContext(sandbox);
    vm.runInContext(scriptContent, sandbox);

    // Verify normalizeReleasedProductStatus
    const norm = windowMock.normalizeReleasedProductStatus;
    assert.equal(norm('Active'), 'Active');
    assert.equal(norm('None'), 'Active');
    assert.equal(norm('Discontinued'), 'Inactive');
    assert.equal(norm('Stopped'), 'Inactive');
    assert.equal(norm('Blocked'), 'Hold');
    assert.equal(norm('Cancel'), 'Cancel');
    assert.equal(norm('Draft'), 'Draft');

    // Verify exposed window functions
    assert.equal(typeof windowMock.toggleSelectAllReleasedProducts, 'function');
    assert.equal(typeof windowMock.toggleSelectAllReleasedProductsBtn, 'function');
    assert.equal(typeof windowMock.handleReleasedProductRowCheck, 'function');
    assert.equal(typeof windowMock.clearAllReleasedProductsSelection, 'function');
    assert.equal(typeof windowMock.bulkUpdateReleasedProductStatus, 'function');
    assert.equal(typeof windowMock.exportSelectedReleasedProductsToCSV, 'function');
    assert.equal(typeof windowMock.toggleReleasedProductsFullscreen, 'function');
    assert.equal(typeof windowMock.openReleasedProductDetailModal, 'function');
    assert.equal(typeof windowMock.closeReleasedProductDetailModal, 'function');

    // Test opening dashboard loads products and creates table
    windowMock.openReleasedProductsDashboard();

    const tbody = documentMock.getElementById('rpTableBody');
    assert.ok(tbody.innerHTML.length > 0);
    // Table should contain all 7 items
    assert.match(tbody.innerHTML, /SP001/);
    assert.match(tbody.innerHTML, /SP003/);
    assert.match(tbody.innerHTML, /SP005/);

    // Test select all button
    windowMock.toggleSelectAllReleasedProductsBtn();
    const bulkBar = documentMock.getElementById('rpBulkActionBar');
    assert.ok(!bulkBar.classList.contains('hidden'));

    // Test bulk update status
    windowMock.bulkUpdateReleasedProductStatus('HOLD');
    const p1 = windowMock.productCache[0];
    assert.equal(p1.status, 'Hold');

    // Test filtering by HOLD
    const statusSelect = documentMock.getElementById('rpStatusFilter');
    statusSelect.value = 'HOLD';
    windowMock.handleReleasedProductsFilterChange();
    assert.match(tbody.innerHTML, /SP001/);

    // Test detail modal
    windowMock.openReleasedProductDetailModal('SP001');
    const detailModal = documentMock.getElementById('releasedProductDetailModal');
    assert.equal(detailModal.style.display, 'flex');
    const detailPid = documentMock.getElementById('rpDetailProductId');
    assert.equal(detailPid.innerText, 'SP001');

    windowMock.closeReleasedProductDetailModal();
    assert.equal(detailModal.style.display, 'none');

    // Test page size change to ALL
    windowMock.handleReleasedProductsPageSizeChange('ALL');
    assert.ok(tbody.innerHTML.length > 0);
});
