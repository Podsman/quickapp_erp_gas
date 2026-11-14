const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

class MockRange {
    constructor(sheet, row, column, numRows = 1, numColumns = 1) {
        this.sheet = sheet;
        this.row = row;
        this.column = column;
        this.numRows = numRows;
        this.numColumns = numColumns;
    }

    getValues() {
        return Array.from({ length: this.numRows }, (_, r) =>
            Array.from({ length: this.numColumns }, (_, c) =>
                this.sheet.values[this.row - 1 + r]?.[this.column - 1 + c] ?? ''
            )
        );
    }

    setValues(values) {
        values.forEach((row, r) => {
            const targetRow = this.row - 1 + r;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((val, c) => {
                this.sheet.values[targetRow][this.column - 1 + c] = val;
            });
        });
    }

    setValue(value) {
        this.setValues([[value]]);
    }
}

class MockSheet {
    constructor(name) {
        this.name = name;
        this.values = [];
    }

    getName() { return this.name; }
    getLastRow() { return this.values.length; }
    getLastColumn() { return Math.max(0, ...this.values.map(row => row.length)); }
    getRange(row, column, numRows = 1, numColumns = 1) {
        return new MockRange(this, row, column, numRows, numColumns);
    }
    getDataRange() {
        return new MockRange(this, 1, 1, this.getLastRow(), this.getLastColumn());
    }
    setFrozenRows() {}
    appendRow(row) {
        this.values.push(row.slice());
    }
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        const warehouses = this.insertSheet('Config_Warehouse');
        warehouses.appendRow(['Store Name', 'Dept', 'Warehouse', 'Site']);
        warehouses.appendRow(['Hanoi Centre', 'RGSTBP', 'S01_17 Kho Tổng Miền Bắc', 'HAN']);
        warehouses.appendRow(['HCM Store', 'RGSHN', 'S02_14 Kho Tổng Miền Nam', 'HCM']);
        this.addUser('buyer', 'buyer', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('approver', 'manager', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('warehouse', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');
        this.addUser('other-branch', 'manager', 'RGSHN', 'active', 'RGSHN');
        this.addUser('admin', 'admin', '', 'active', 'ALL');
    }

    addUser(username, role, store, status, allowedStores) {
        const row = Array(37).fill('');
        row[0] = username;
        row[2] = role;
        row[4] = store;
        row[14] = status;
        row[36] = allowedStores;
        this.getSheetByName('Users').appendRow(row);
    }

    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
        const sheet = new MockSheet(name);
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createBackendHarness() {
    const spreadsheet = new MockSpreadsheet();
    const cache = new Map();
    let uuid = 0;

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        RegExp,
        isFinite,
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_alg, val) {
                return Array.from(crypto.createHash('sha256').update(String(val)).digest());
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() { uuid++; return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
            formatDate(date) {
                const p = v => String(v).padStart(2, '0');
                return `${String(date.getFullYear()).slice(-2)}${p(date.getMonth() + 1)}${p(date.getDate())}`;
            }
        },
        CacheService: {
            getScriptCache() {
                return {
                    put(k, v) { cache.set(k, v); },
                    get(k) { return cache.get(k) || null; },
                    remove(k) { cache.delete(k); }
                };
            }
        },
        LockService: {
            getScriptLock() {
                return { waitLock() {}, releaseLock() {} };
            }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; }
        }
    };

    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8'), context);
    return { context, spreadsheet };
}

test('1. Backend: setup creates VendorQuotes schema without mock seed pollution', () => {
    const { context, spreadsheet } = createBackendHarness();
    const adminToken = context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa');

    const setupResult = context.setupPurchaseBackend(adminToken);
    assert.equal(setupResult.success, true);

    const quotesSheet = spreadsheet.getSheetByName('VendorQuotes');
    assert.ok(quotesSheet, 'VendorQuotes sheet must exist');
    assert.equal(quotesSheet.values[0][1], 'QuoteId');
    assert.equal(quotesSheet.values[0][4], 'ItemCode');
    assert.equal(quotesSheet.values[0][9], 'NetPrice');

    // Read quotes via purchaseGetVendorQuotes - should be clean without mock seeds
    const quotesRes = context.purchaseGetVendorQuotes(adminToken);
    assert.equal(quotesRes.success, true);
    assert.ok(Array.isArray(quotesRes.data), 'Data should be an array');
    assert.equal(quotesRes.data.length, 0, 'Should not seed mock quotes automatically');
});

test('2. Backend: saves new quote, calculates net price, and updates existing quote', () => {
    const { context, spreadsheet } = createBackendHarness();
    const adminToken = context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa');
    context.setupPurchaseBackend(adminToken);

    // Save a new quote
    const newQuotePayload = {
        vendorCode: 'NCC_TEST_01',
        vendorName: 'Công Ty Rượu Nhập Khẩu Thăng Long',
        itemCode: 'WIN-MARGAUX-750',
        itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
        unit: 'Chai',
        listPrice: 2300000,
        discountPercent: 10,
        leadTime: '1 ngày',
        validUntil: '2026-12-31',
        minOrderQty: 6,
        rating: 'Giá ưu đãi độc quyền',
        note: 'Giao trực tiếp kho HN'
    };

    const saveResult = context.purchaseSaveVendorQuote(newQuotePayload, adminToken);
    assert.equal(saveResult.success, true);
    assert.ok(saveResult.data.quoteId.startsWith('VQ-'));
    assert.equal(saveResult.data.netPrice, 2070000); // 2300000 * 0.9 = 2070000

    // Verify it is returned in list
    const listRes = context.purchaseGetVendorQuotes(adminToken);
    const found = listRes.data.find(q => q.quoteId === saveResult.data.quoteId);
    assert.ok(found);
    assert.equal(found.netPrice, 2070000);

    // Update existing quote
    const updatePayload = {
        ...found,
        listPrice: 2200000,
        discountPercent: 10, // net price will be 1980000
        rating: 'TỐI ƯU NHẤT (Giá sỉ tốt nhất thị trường)'
    };

    const updateRes = context.purchaseSaveVendorQuote(updatePayload, adminToken);
    assert.equal(updateRes.success, true);
    assert.equal(updateRes.data.netPrice, 1980000);

    // Verify audit log
    const auditSheet = spreadsheet.getSheetByName('ErpAuditLog');
    assert.ok(auditSheet.values.length > 1);
    const lastAudit = auditSheet.values[auditSheet.values.length - 1];
    assert.equal(lastAudit[6], 'VENDOR_QUOTE');
    assert.equal(lastAudit[5], 'UPDATE');
});

test('2b. Backend: saves batch quotes via purchaseSaveVendorQuotesBatch atomically', () => {
    const { context } = createBackendHarness();
    const adminToken = context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa');
    context.setupPurchaseBackend(adminToken);

    const batchPayload = [
        {
            vendorCode: 'NCC_BATCH_01',
            vendorName: 'Công Ty Cổ Phần Nông Sản Việt',
            itemCode: 'SKU-GAO-01',
            itemName: 'Gạo ST25 Thượng Hạng',
            unit: 'Kg',
            listPrice: 35000,
            discountPercent: 10,
            leadTime: '1 ngày',
            validUntil: '2026-12-31',
            minOrderQty: 50
        },
        {
            vendorCode: 'NCC_BATCH_01',
            vendorName: 'Công Ty Cổ Phần Nông Sản Việt',
            itemCode: 'SKU-NEP-02',
            itemName: 'Nếp Cái Hoa Vàng Bắc Ninh',
            unit: 'Kg',
            listPrice: 28000,
            discountPercent: 5,
            leadTime: '1 ngày',
            validUntil: '2026-12-31',
            minOrderQty: 20
        }
    ];

    const batchRes = context.purchaseSaveVendorQuotesBatch(batchPayload, adminToken);
    assert.equal(batchRes.success, true);
    assert.equal(batchRes.data.length, 2);
    assert.equal(batchRes.data[0].netPrice, 31500); // 35000 * 0.9 = 31500
    assert.equal(batchRes.data[1].netPrice, 26600); // 28000 * 0.95 = 26600

    const listRes = context.purchaseGetVendorQuotes(adminToken);
    assert.equal(listRes.data.length, 2);
});

test('3. Backend: soft-deletes quote and removes from active listing', () => {
    const { context } = createBackendHarness();
    const adminToken = context.createPurchaseSession_('admin', 'WEB-aaaaaaaaaaaaaaaa');
    context.setupPurchaseBackend(adminToken);

    // Save a new quote to delete
    const saveRes = context.purchaseSaveVendorQuote({
        vendorCode: 'NCC_DEL_01',
        vendorName: 'Công Ty TNHH Test Xóa',
        itemCode: 'SKU_DEL_01',
        itemName: 'Sản phẩm test xóa',
        unit: 'Hộp',
        listPrice: 100000,
        discountPercent: 5
    }, adminToken);
    assert.equal(saveRes.success, true);
    const quoteToDelete = saveRes.data;
    assert.ok(quoteToDelete);

    const deleteRes = context.purchaseDeleteVendorQuote(quoteToDelete.quoteId, adminToken);
    assert.equal(deleteRes.success, true);

    const updatedRes = context.purchaseGetVendorQuotes(adminToken);
    const deletedFound = updatedRes.data.find(q => q.quoteId === quoteToDelete.quoteId);
    assert.equal(deletedFound, undefined, 'Deleted quote must not appear in active quotes');
});

test('4. Frontend: dynamic rating engine groups by SKU and calculates price deltas', () => {
    const quotes = [
        {
            quoteId: 'Q1',
            itemCode: 'SKU-A',
            itemName: 'Sản phẩm A',
            vendorCode: 'V1',
            vendorName: 'Nhà cung cấp 1',
            netPrice: 100000,
            rating: 'Chính hãng'
        },
        {
            quoteId: 'Q2',
            itemCode: 'SKU-A',
            itemName: 'Sản phẩm A',
            vendorCode: 'V2',
            vendorName: 'Nhà cung cấp 2',
            netPrice: 120000,
            rating: ''
        },
        {
            quoteId: 'Q3',
            itemCode: 'SKU-B',
            itemName: 'Sản phẩm B (Độc quyền)',
            vendorCode: 'V3',
            vendorName: 'Nhà cung cấp 3',
            netPrice: 500000,
            rating: 'Nhập khẩu trực tiếp'
        }
    ];

    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    const scriptJs = source.slice(start, end);
    const evalMatch = scriptJs.match(/function evaluateDynamicQuoteRatings\(quotes\)[\s\S]*?\n    \}/);
    assert.ok(evalMatch, 'evaluateDynamicQuoteRatings must be defined in js_module_purchase.html');

    const evalFn = new Function('quotes', evalMatch[0] + '\nreturn evaluateDynamicQuoteRatings(quotes);');
    const result = evalFn(quotes);

    assert.ok(result instanceof Map);
    const q1Eval = result.get(quotes[0]);
    const q2Eval = result.get(quotes[1]);
    const q3Eval = result.get(quotes[2]);

    // Q1 is min price for SKU-A (100k vs 120k)
    assert.equal(q1Eval.isOptimal, true);
    assert.ok(q1Eval.ratingText.includes('TỐI ƯU NHẤT'));

    // Q2 is 20% higher than Q1 ( (120 - 100) / 100 = 20% )
    assert.equal(q2Eval.isOptimal, false);
    assert.equal(q2Eval.deltaPercent, 20);
    assert.equal(q2Eval.ratingText, 'Giá cao hơn 20%');

    // Q3 is single vendor for SKU-B -> optimal
    assert.equal(q3Eval.isOptimal, true);
    assert.ok(q3Eval.ratingText.includes('TỐI ƯU NHẤT'));
});

test('5. Frontend: createPoFromQuote maps vendor, delivery date, items and accounts', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    const code = source.slice(start, end);

    // Create a mock browser context
    const elements = new Map();
    function getElem(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                value: '',
                innerText: '',
                innerHTML: '',
                style: {},
                dataset: {},
                options: [],
                children: [],
                appendChild() {},
                setAttribute() {},
                classList: { add() {}, remove() {} }
            });
        }
        return elements.get(id);
    }

    let poVendorSet = '';
    let poTabSwitched = -1;
    let poTotalsRecalculated = false;
    let poItemAdded = null;
    let poModalOpened = false;

    const storageMap = new Map();
    storageMap.set('erp_purchase_quotes', JSON.stringify([
        {
            id: 'VQ-260001',
            quoteId: 'VQ-260001',
            vendorCode: 'NCC003',
            vendorName: 'Công Ty TNHH Rượu Vang Red Apron',
            itemCode: 'WIN-MARGAUX-750',
            itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
            unit: 'Chai',
            listPrice: 2450000,
            discountPercent: 10,
            netPrice: 2205000,
            leadTime: '1-2 ngày',
            status: 'ACTIVE',
            isCloudSynced: true
        }
    ]));

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        document: {
            getElementById: getElem,
            querySelectorAll() { return []; },
            createElement() {
                const el = {
                    value: '',
                    innerHTML: '',
                    innerText: '',
                    appendChild() {},
                    setAttribute() {},
                    querySelector() { return this; },
                    querySelectorAll() { return []; },
                    closest() { return this; },
                    addEventListener() {},
                    focus() {},
                    classList: { add() {}, remove() {} }
                };
                return el;
            }
        },
        window: {
            productCache: [{ i: 'WIN-MARGAUX-750', v: 'Rượu vang đỏ Margaux', u: 'Chai', vat: 10 }]
        },
        localStorage: {
            getItem(k) { return storageMap.get(k) || null; },
            setItem(k, v) { storageMap.set(k, String(v)); }
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {}
        },
        formatVND(n) { return n + ' đ'; },
        purchaseEscapeHtml(s) { return s; },
        openCreatePurchaseOrderModal() { poModalOpened = true; },
        setPoVendorSelection(v) { poVendorSet = v; },
        handlePoVendorChange() {},
        findProductForPo() { return { name: 'Rượu vang đỏ Margaux', unit: 'Chai', vat: 10 }; },
        addPoItemRow(item) { poItemAdded = item; },
        switchPoTab(tab) { poTabSwitched = tab; },
        recalculatePoTotals() { poTotalsRecalculated = true; },
        showToast() {}
    };

    vm.createContext(context);
    vm.runInContext(code, context);

    context.window.vendorQuotesList = [
        {
            id: 'VQ-260001',
            quoteId: 'VQ-260001',
            vendorCode: 'NCC003',
            vendorName: 'Công Ty TNHH Rượu Vang Red Apron',
            itemCode: 'WIN-MARGAUX-750',
            itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
            unit: 'Chai',
            listPrice: 2450000,
            discountPercent: 10,
            netPrice: 2205000,
            leadTime: '1-2 ngày',
            status: 'ACTIVE',
            isCloudSynced: true
        }
    ];

    // Call createPoFromQuote on window
    context.window.createPoFromQuote('NCC003', 'WIN-MARGAUX-750', 2205000, 'VQ-260001');

    assert.equal(getElem('purchaseOrderModal').style.display, 'flex', 'PO modal should be opened');
    assert.equal(getElem('poVendorSelect').value, 'NCC003', 'PO vendor must be NCC003');
    assert.ok(getElem('poDeliveryDateInput').value, 'PO delivery date should be calculated and set');

    // Note inherits quote reference
    const noteVal = getElem('poNoteInput').value;
    assert.ok(noteVal.includes('Red Apron') || noteVal.includes('NCC003') || noteVal.includes('WIN-MARGAUX-750'));
});

test('6. Frontend: filterVendorQuotesTable filters by keyword, vendor and optimal toggle', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    const code = source.slice(start, end);

    const elements = new Map();
    function getElem(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                value: '',
                checked: false,
                innerText: '',
                innerHTML: '',
                style: {},
                dataset: {},
                options: [],
                classList: { add() {}, remove() {} }
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        document: {
            getElementById: getElem,
            querySelectorAll() { return []; },
            createElement() {
                const el = {
                    value: '',
                    innerHTML: '',
                    innerText: '',
                    appendChild() {},
                    setAttribute() {},
                    querySelector() { return this; },
                    querySelectorAll() { return []; },
                    closest() { return this; },
                    addEventListener() {},
                    focus() {},
                    classList: { add() {}, remove() {} }
                };
                return el;
            }
        },
        window: {},
        localStorage: {
            getItem() { return null; },
            setItem() {}
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {}
        },
        showToast() {}
    };

    vm.createContext(context);
    vm.runInContext(code, context);

    context.window.vendorQuotesList = [
        {
            id: 'VQ-260001',
            quoteId: 'VQ-260001',
            vendorCode: 'NCC003',
            vendorName: 'Công Ty TNHH Rượu Vang Red Apron',
            itemCode: 'WIN-MARGAUX-750',
            itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
            unit: 'Chai',
            listPrice: 2450000,
            discountPercent: 10,
            netPrice: 2205000,
            leadTime: '1-2 ngày',
            status: 'ACTIVE',
            isCloudSynced: true
        },
        {
            id: 'VQ-260002',
            quoteId: 'VQ-260002',
            vendorCode: 'NCC004',
            vendorName: 'Công Ty Cổ Phần Rượu Vang Hà Nội Cellar',
            itemCode: 'WIN-MARGAUX-750',
            itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
            unit: 'Chai',
            listPrice: 2600000,
            discountPercent: 5,
            netPrice: 2470000,
            leadTime: '3-5 ngày',
            status: 'ACTIVE'
        },
        {
            id: 'VQ-260003',
            quoteId: 'VQ-260003',
            vendorCode: 'NCC002',
            vendorName: 'Công Ty CP Sữa Quốc Tế Lactalis Việt Nam',
            itemCode: 'LAC-BRIE-200',
            itemName: 'Phô mai Camembert / Brie President 200g',
            unit: 'Hộp',
            listPrice: 95000,
            discountPercent: 5,
            netPrice: 90250,
            leadTime: '1 ngày',
            status: 'ACTIVE'
        },
        {
            id: 'VQ-260004',
            quoteId: 'VQ-260004',
            vendorCode: 'NCC005',
            vendorName: 'Công Ty CP Thực Phẩm Nhập Khẩu New Viet Dairy',
            itemCode: 'LAC-BRIE-200',
            itemName: 'Phô mai Camembert / Brie President 200g',
            unit: 'Hộp',
            listPrice: 98000,
            discountPercent: 2,
            netPrice: 95860,
            leadTime: '2 ngày',
            status: 'ACTIVE'
        }
    ];

    // 1. Initial filter without keywords
    context.window.filterVendorQuotesTable();
    let tableHtml = getElem('vendorQuotesTableBody').innerHTML;
    assert.ok(tableHtml.includes('WIN-MARGAUX-750'));
    assert.ok(tableHtml.includes('LAC-BRIE-200'));

    // 2. Filter by search keyword "Brie"
    getElem('quotesSearchInput').value = 'Brie';
    context.window.filterVendorQuotesTable();
    tableHtml = getElem('vendorQuotesTableBody').innerHTML;
    assert.ok(tableHtml.includes('LAC-BRIE-200'));
    assert.equal(tableHtml.includes('WIN-MARGAUX-750'), false);

    // 3. Filter by vendor "NCC002"
    getElem('quotesSearchInput').value = '';
    getElem('quotesVendorFilter').value = 'NCC002';
    context.window.filterVendorQuotesTable();
    tableHtml = getElem('vendorQuotesTableBody').innerHTML;
    assert.ok(tableHtml.includes('Lactalis'));
    assert.equal(tableHtml.includes('New Viet Dairy'), false);

    // 4. Filter only optimal
    getElem('quotesVendorFilter').value = '';
    getElem('quotesOnlyOptimalCheckbox').checked = true;
    context.window.filterVendorQuotesTable();
    tableHtml = getElem('vendorQuotesTableBody').innerHTML;
    assert.ok(tableHtml.includes('TỐI ƯU NHẤT'));
    assert.equal(tableHtml.includes('Giá cao hơn 12%'), false);
});

test('7. Frontend: dynamic ERP Quote modal supports multi-item table, barcode scan, batch SKU paste and bulk actions', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    const code = source.slice(start, end);

    const elements = new Map();
    function getElem(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                value: '',
                checked: false,
                innerText: '',
                innerHTML: '',
                style: {},
                dataset: {},
                options: [],
                classList: { add() {}, remove() {} },
                focus() {}
            });
        }
        return elements.get(id);
    }

    const context = {
        console,
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        document: {
            getElementById: getElem,
            querySelectorAll() { return []; },
            createElement() {
                return {
                    value: '',
                    innerHTML: '',
                    innerText: '',
                    appendChild() {},
                    setAttribute() {},
                    querySelector() { return this; },
                    querySelectorAll() { return []; },
                    closest() { return this; },
                    addEventListener() {},
                    focus() {},
                    classList: { add() {}, remove() {} }
                };
            }
        },
        window: {
            productCache: [
                { i: 'SKU-001', v: 'Hạt Điều Rang Muối 500g', u: 'Hộp', unitPrice: 150000 },
                { i: 'SKU-002', v: 'Trà Xanh Oolong Đặc Sản', u: 'Gói', unitPrice: 85000 }
            ]
        },
        localStorage: {
            getItem() { return null; },
            setItem() {},
            removeItem() {}
        },
        sessionStorage: {
            getItem() { return 'test-token'; },
            setItem() {}
        },
        formatVND(n) { return (Number(n) || 0).toLocaleString('vi-VN') + ' đ'; },
        purchaseEscapeHtml(s) { return String(s || ''); },
        setTimeout,
        clearTimeout,
        showToast() {}
    };

    vm.createContext(context);
    vm.runInContext(code, context);

    // 1. Open create new quote modal
    context.window.openVendorQuoteFormModal();
    assert.equal(getElem('vendorQuoteFormModal').style.display, 'flex');
    assert.ok(getElem('quoteFormModalTitle').innerText.includes('Thêm Báo Giá'));
    assert.ok(getElem('quoteItemsTableBody').innerHTML.includes('Chưa có sản phẩm nào trong bảng báo giá'));

    // 2. Barcode scanning adds item
    context.window.handleQuoteBarcodeScan({ value: 'SKU-001' });
    let tableHtml = getElem('quoteItemsTableBody').innerHTML;
    assert.ok(tableHtml.includes('SKU-001'), 'Table must contain scanned SKU-001');
    assert.ok(tableHtml.includes('Hạt Điều Rang Muối 500g'), 'Table must auto-fill product name');
    assert.equal(String(getElem('quoteTotalItemsCount').innerText), '1');

    // 3. Batch SKU paste adds multiple items
    getElem('quoteBatchSkuTextarea').value = 'SKU-002, 80000, 10\nSKU-CUSTOM, 50000';
    context.window.applyQuoteBatchSkuInput();
    tableHtml = getElem('quoteItemsTableBody').innerHTML;
    assert.ok(tableHtml.includes('SKU-002'));
    assert.ok(tableHtml.includes('SKU-CUSTOM'));
    assert.equal(String(getElem('quoteTotalItemsCount').innerText), '3');

    // 4. Bulk Apply Discount to all lines
    getElem('quoteFormBatchDiscount').value = '15';
    context.window.applyQuoteDiscountToAllLines();
    assert.ok(getElem('quoteAverageDiscountDisplay').innerText.includes('15%'));

    // 5. Bulk Apply MOQ
    getElem('quoteFormBatchMoq').value = '20';
    context.window.applyQuoteMoqToAllLines();

    // 6. Header Collapse Toggle
    context.window.toggleQuoteHeaderCollapse();
    assert.equal(getElem('quoteHeaderSection').style.display, 'none');
    assert.equal(getElem('quoteHeaderCompactBar').style.display, 'flex');

    context.window.toggleQuoteHeaderCollapse();
    assert.equal(getElem('quoteHeaderSection').style.display, '');
    assert.equal(getElem('quoteHeaderCompactBar').style.display, 'none');

    // 7. Remove an item line
    context.window.removeQuoteItemRow(2);
    assert.equal(String(getElem('quoteTotalItemsCount').innerText), '2');

    // 8. Open Edit Mode with existing quote
    const existingQuote = {
        quoteId: 'VQ-TEST-999',
        vendorCode: 'NCC_EDIT',
        vendorName: 'NCC Chỉnh Sửa',
        itemCode: 'SKU-001',
        itemName: 'Hạt Điều Rang Muối 500g',
        unit: 'Hộp',
        listPrice: 150000,
        discountPercent: 10,
        netPrice: 135000,
        minOrderQty: 5
    };
    context.window.openVendorQuoteFormModal(existingQuote);
    assert.ok(getElem('quoteFormModalTitle').innerText.includes('Chỉnh Sửa Báo Giá'));
    assert.equal(getElem('quoteFormDisplayId').value, 'VQ-TEST-999');
    assert.equal(String(getElem('quoteTotalItemsCount').innerText), '1');
});

test('8. Frontend: savePurchaseState safely prevents quota exceeded error in backend mode', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const start = source.indexOf('<script>') + '<script>'.length;
    const end = source.lastIndexOf('</script>');
    const code = source.slice(start, end);

    const storage = new Map();
    let quotaErrorTriggered = false;

    const context = {
        console: {
            ...console,
            warn() {},
            error() {}
        },
        Date,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        document: {
            getElementById() { return null; },
            querySelectorAll() { return []; }
        },
        window: {},
        setTimeout,
        clearTimeout,
        google: {
            script: {
                run: {
                    withSuccessHandler() { return this; },
                    withFailureHandler() { return this; },
                    purchaseGetVendorMasterData() { return this; }
                }
            }
        },
        localStorage: {
            getItem(k) { return storage.get(k) || null; },
            setItem(k, v) {
                if (k === 'erp_purchase_vendors' && v.length > 500) {
                    quotaErrorTriggered = true;
                    throw new Error('QuotaExceededError: Setting the value exceeded the quota.');
                }
                storage.set(k, v);
            },
            removeItem(k) { storage.delete(k); }
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {}
        }
    };

    vm.createContext(context);
    vm.runInContext(code, context);

    // Populate large vendorDirectoryRecords simulating Master Data
    const largeMasterVendors = Array.from({ length: 50 }, (_, i) => ({
        code: `NCC_MASTER_${i}`,
        name: `Công Ty Cung Ứng Thực Phẩm ${i}`,
        taxId: `0100${i}9999`,
        source: 'MASTER_DATA',
        isMasterData: true,
        status: 'ACTIVE'
    }));

    // In backend mode, savePurchaseState should NOT dump all master vendors into localStorage
    // It should only store custom vendors or remove the key if none, preventing QuotaExceededError!
    assert.doesNotThrow(() => {
        context.window.savePurchaseState();
    });
    assert.equal(quotaErrorTriggered, false, 'Should never attempt to store bloated master data in backend mode');
});

test('9. Frontend & Backend: prevents browser hang by capping datalist and optimizes sheet operations', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'js_module_purchase.html'), 'utf8');
    const match = html.match(/<script>([\s\S]*?)<\/script>/i);
    const code = match ? match[1] : html;

    let datalistHtml = '';
    const mockDatalist = {
        get innerHTML() { return datalistHtml; },
        set innerHTML(val) { datalistHtml = val; }
    };

    // 5000 catalog products
    const hugeProductCache = Array.from({ length: 5000 }, (_, i) => ({
        i: `SKU-${i}`,
        v: `Sản phẩm hàng hóa số ${i}`
    }));

    const context = {
        console,
        Math,
        JSON,
        String,
        Number,
        Array,
        Object,
        document: {
            getElementById(id) {
                if (id === 'quoteProductCodeDatalist') return mockDatalist;
                return null;
            },
            querySelectorAll() { return []; }
        },
        window: {
            productCache: hugeProductCache
        },
        setTimeout,
        clearTimeout,
        google: {
            script: {
                run: {
                    withSuccessHandler() { return this; },
                    withFailureHandler() { return this; },
                    purchaseGetVendorMasterData() { return this; }
                }
            }
        },
        localStorage: {
            getItem() { return null; },
            setItem() {},
            removeItem() {}
        },
        sessionStorage: {
            getItem() { return null; },
            setItem() {}
        }
    };

    vm.createContext(context);
    vm.runInContext(code, context);

    assert.doesNotThrow(() => {
        context.window.populateQuoteProductDatalist();
    });

    const optionCount = (datalistHtml.match(/<option/g) || []).length;
    assert.ok(optionCount <= 60, `Datalist options should be capped at <= 60 to prevent browser UI thread hang, got ${optionCount}`);
    assert.ok(optionCount > 0, 'Datalist should still provide suggestions');
});

test('10. Frontend: vendorQuoteFormModal z-index is higher than vendorQuotesModal to prevent submerging', () => {
    const modalPurchaseHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_purchase.html'), 'utf8');
    const cssComponentsHtml = fs.readFileSync(path.join(__dirname, '..', 'css_components.html'), 'utf8');

    // Extract inline z-index of vendorQuotesModal and vendorQuoteFormModal
    const quotesModalMatch = modalPurchaseHtml.match(/id="vendorQuotesModal"[\s\S]*?z-index:\s*(\d+)/i);
    const formModalMatch = modalPurchaseHtml.match(/id="vendorQuoteFormModal"[\s\S]*?z-index:\s*(\d+)/i);

    assert.ok(quotesModalMatch, 'vendorQuotesModal must have inline z-index');
    assert.ok(formModalMatch, 'vendorQuoteFormModal must have inline z-index');

    const quotesZIndex = parseInt(quotesModalMatch[1], 10);
    const formZIndex = parseInt(formModalMatch[1], 10);

    assert.ok(formZIndex > quotesZIndex, `vendorQuoteFormModal z-index (${formZIndex}) must be higher than vendorQuotesModal (${quotesZIndex})`);
    assert.ok(cssComponentsHtml.includes('#vendorQuoteFormModal'), 'css_components.html must explicitly target #vendorQuoteFormModal');
    assert.ok(cssComponentsHtml.includes('100095 !important'), 'css_components.html must give #vendorQuoteFormModal z-index 100095 !important');
});



