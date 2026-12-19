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
        return Array.from({ length: this.numRows }, (_, rowOffset) =>
            Array.from({ length: this.numColumns }, (_, columnOffset) =>
                this.sheet.values[this.row - 1 + rowOffset]?.[this.column - 1 + columnOffset] ?? ''
            )
        );
    }

    getValue() {
        return this.sheet.values[this.row - 1]?.[this.column - 1] ?? '';
    }

    setValues(values) {
        values.forEach((row, rowOffset) => {
            const targetRow = this.row - 1 + rowOffset;
            if (!this.sheet.values[targetRow]) this.sheet.values[targetRow] = [];
            row.forEach((value, columnOffset) => {
                this.sheet.values[targetRow][this.column - 1 + columnOffset] = value;
            });
        });
    }

    setValue(value) {
        this.setValues([[value]]);
    }

    setFontWeight() { return this; }
    setBackground() { return this; }
    setFontColor() { return this; }
}

class MockSheet {
    constructor(name, spreadsheet = null) {
        this.name = name;
        this.spreadsheet = spreadsheet;
        this.values = [];
    }

    getName() { return this.name; }
    setName(newName) {
        if (this.spreadsheet && this.spreadsheet.sheets) {
            this.spreadsheet.sheets.delete(this.name);
            this.spreadsheet.sheets.set(newName, this);
        }
        this.name = newName;
        return this;
    }
    getLastRow() { return this.values.length; }
    getLastColumn() { return Math.max(0, ...this.values.map(row => row.length)); }
    getRange(row, column, numRows = 1, numColumns = 1) {
        return new MockRange(this, row, column, numRows, numColumns);
    }
    getDataRange() {
        return new MockRange(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
    }
    appendRow(row) {
        this.values.push(row.slice());
    }
    insertColumnBefore(columnPosition) {
        const idx = columnPosition - 1;
        this.values.forEach(row => {
            while (row.length < idx) row.push('');
            row.splice(idx, 0, '');
        });
        return this;
    }
    deleteRow(rowIndex) {
        if (rowIndex > 0 && rowIndex <= this.values.length) {
            this.values.splice(rowIndex - 1, 1);
        }
    }
    setFrozenRows() {}
}

class MockSpreadsheet {
    constructor() {
        this.sheets = new Map();
        const users = this.insertSheet('Users');
        users.appendRow(Array.from({ length: 37 }, (_, index) => `Column${index}`));
        this.addUser('admin', 'admin', 'Hanoi Centre', 'active', 'ALL');
        this.addUser('sales_user', 'sales', 'Hanoi Centre', 'active', 'Hanoi Centre');
        this.addUser('acct_user', 'accounting', 'Hanoi Centre', 'active', 'Hanoi Centre');

        // Config_Warehouse
        const wh = this.insertSheet('Config_Warehouse');
        wh.appendRow(['Store Name', 'Dept', 'Warehouse', 'Site']);
        wh.appendRow(['Hanoi Centre', 'RGSTBP', 'S01_17 Kho Tổng Miền Bắc', 'HAN']);

        // Retail POS branch configuration for report scope mapping
        const posBranches = this.insertSheet('RetailPOSBranches');
        posBranches.appendRow(['Branch', 'Warehouse', 'PriceRegion', 'Enabled', 'AllowedRegisters']);
        posBranches.appendRow(['RGSTBP', 'Hanoi Centre', 'HN', true, 'REG-HN-01']);
        posBranches.appendRow(['RGSTB', 'Thao Dien', 'HCM', true, 'REG-HCM-01']);

        // Partners sheet
        const partners = this.insertSheet('Partners');
        partners.appendRow(['PartnerCode', 'PartnerName', 'PartnerType', 'TaxId', 'Address', 'Phone', 'Email', 'Status']);
        partners.appendRow(['KH001', 'Khách Sạn Metropole Hanoi', 'KHACH_HANG', '0100100100', '15 Ngô Quyền, Hà Nội', '02438266919', 'hotel@metropole.vn', 'ACTIVE']);
        partners.appendRow(['NCC001', 'Dalat GAPs', 'NHA_CUNG_CAP', '0312456789', 'Đà Lạt', '02633829911', 'info@dalatgaps.com', 'ACTIVE']);

        // Query result (Product Master)
        const products = this.insertSheet('Query result');
        products.appendRow(['ItemCode', 'Barcode', 'ItemName', 'Unit', 'Tax', 'CostPrice', 'PriceHN', 'PriceHCM', 'Category', 'Brand']);
        products.appendRow(['F132080', 'F132080', 'Bơ Lạt Tươi Nhập Khẩu', 'Hộp', 'VATIT8', 95000, 145000, 145000, 'Fresh Food', 'Lactalis']);
        products.appendRow(['CB130313', 'CB130313', 'Trà Bá Tước Hữu Cơ', 'PCS', 'VATIT8', 90000, 150000, 150000, 'Dry Food', 'English Tea Shop']);

        // InvoiceLog
        const invoices = this.insertSheet('InvoiceLog');
        invoices.appendRow(['Date', 'Time', 'BillNo', 'Store', 'TotalAmount', 'PaymentMethod', 'Cashier', 'Customer', 'ItemsJson']);
        const todayStr = new Date().toISOString().split('T')[0];
        invoices.appendRow([todayStr, '10:30:00', 'INV-001', 'Hanoi Centre', 295000, 'CASH', 'admin', 'Khách lẻ', JSON.stringify([
            { code: 'F132080', name: 'Bơ Lạt Tươi Nhập Khẩu', qty: 1, price: 145000 },
            { code: 'CB130313', name: 'Trà Bá Tước Hữu Cơ', qty: 1, price: 150000 }
        ])]);

        // WarehouseLog sheet
        const whLog = this.insertSheet('WarehouseLog');
        whLog.appendRow(['Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity', 'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Nhà Cung Cấp']);
        whLog.appendRow(['2026-10-20 08:00:00', 'IMPORT', 'F132080', 'Bơ Lạt Tươi Nhập Khẩu', 'Hộp', 100, 'admin', 'Hanoi Centre', 'Dalat GAPs', 'Nhập kho ban đầu', '2026-10-20', 'COMPLETED', 'Dalat GAPs']);
        whLog.appendRow(['2026-10-20 08:00:00', 'IMPORT', 'CB130313', 'Trà Bá Tước Hữu Cơ', 'PCS', 50, 'admin', 'Hanoi Centre', 'Dalat GAPs', 'Nhập kho ban đầu', '2026-10-20', 'COMPLETED', 'Dalat GAPs']);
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
    getSheets() { return Array.from(this.sheets.values()); }
    getId() { return 'mock-erp-id'; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/mock-erp-id/edit'; }
    insertSheet(name) {
        const sheet = new MockSheet(name, this);
        this.sheets.set(name, sheet);
        return sheet;
    }
}

function createHarness() {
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
        parseInt,
        parseFloat,
        isNaN,
        Utilities: {
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF-8' },
            computeDigest(_algorithm, value) {
                return Array.from(crypto.createHash('sha256').update(String(value)).digest());
            },
            base64EncodeWebSafe(bytes) {
                return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            },
            getUuid() { uuid++; return `00000000-0000-4000-8000-${String(uuid).padStart(12, '0')}`; },
            formatDate(date, _timezone, format) {
                const part = value => String(value).padStart(2, '0');
                if (format === 'yyyyMMddHHmm') {
                    return `${date.getFullYear()}${part(date.getMonth() + 1)}${part(date.getDate())}${part(date.getHours())}${part(date.getMinutes())}`;
                }
                return `${String(date.getFullYear()).slice(-2)}${part(date.getMonth() + 1)}${part(date.getDate())}-${part(date.getHours())}${part(date.getMinutes())}${part(date.getSeconds())}`;
            }
        },
        CacheService: {
            getScriptCache() {
                return {
                    put(key, value) { cache.set(key, value); },
                    get(key) { return cache.get(key) || null; },
                    remove(key) { cache.delete(key); }
                };
            }
        },
        LockService: {
            getScriptLock() {
                return {
                    waitLock() { return true; },
                    tryLock() { return true; },
                    releaseLock() {}
                };
            }
        },
        DriveApp: {
            getFileById(_id) {
                return {
                    makeCopy(name) {
                        return {
                            getId() { return `COPY-${name}`; },
                            getUrl() { return `https://drive.google.test/copy/${encodeURIComponent(name)}`; }
                        };
                    }
                };
            }
        },
        SpreadsheetApp: {
            flush() {},
            getActiveSpreadsheet() { return spreadsheet; },
            openById() { return spreadsheet; }
        },
        Session: {
            getActiveUser() {
                return { getEmail() { return 'admin@annam-gourmet.com'; } };
            },
            getScriptTimeZone() { return 'Asia/Ho_Chi_Minh'; }
        },
        LanguageApp: {
            translate(text, _source, target) {
                if (String(text).indexOf('FAIL_TRANSLATE') >= 0) throw new Error('Translation service unavailable');
                return `${target}:${text}`;
            }
        },
        Logger: { log() {} }
    };

    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'activation_backend.gs'), 'utf8'), context);
    context.quickappActivationHasActiveBinding_ = () => true;
    // Load code.gs, user_backend.gs if needed
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(codeGs, context);

    // Load backends
    const purchaseGs = fs.readFileSync(path.join(__dirname, '..', 'purchase_backend.gs'), 'utf8');
    vm.runInContext(purchaseGs, context);

    const whGs = fs.readFileSync(path.join(__dirname, '..', 'warehouse_voucher_backend.gs'), 'utf8');
    vm.runInContext(whGs, context);

    const salesGs = fs.readFileSync(path.join(__dirname, '..', 'sales_backend.gs'), 'utf8');
    vm.runInContext(salesGs, context);

    const acctGs = fs.readFileSync(path.join(__dirname, '..', 'accounting_backend.gs'), 'utf8');
    vm.runInContext(acctGs, context);

    const rptGs = fs.readFileSync(path.join(__dirname, '..', 'reports_backend.gs'), 'utf8');
    vm.runInContext(rptGs, context);

    const posGs = fs.readFileSync(path.join(__dirname, '..', 'retail_pos_backend.gs'), 'utf8');
    vm.runInContext(posGs, context);

    const schemasGs = fs.readFileSync(path.join(__dirname, '..', 'schemas_backend.gs'), 'utf8');
    vm.runInContext(schemasGs, context);

    const prodGs = fs.readFileSync(path.join(__dirname, '..', 'production_backend.gs'), 'utf8');
    vm.runInContext(prodGs, context);

    const taxGs = fs.readFileSync(path.join(__dirname, '..', 'tax_backend.gs'), 'utf8');
    vm.runInContext(taxGs, context);

    const sysGs = fs.readFileSync(path.join(__dirname, '..', 'system_backend.gs'), 'utf8');
    vm.runInContext(sysGs, context);

    return { context, spreadsheet };
}

function session(context, username) {
    if (typeof context.createPurchaseSession_ === 'function') {
        return context.createPurchaseSession_(username, 'WEB-aaaaaaaaaaaaaaaa');
    }
    const token = crypto.createHash('sha256').update(username + '-' + Date.now()).digest('hex');
    const userRow = context.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Users').values
        .find(r => r[0] === username);
    const payload = {
        username: userRow[0],
        role: userRow[2],
        store: userRow[4],
        allowedStores: userRow[36],
        exp: Date.now() + 3600000
    };
    const serialized = JSON.stringify(payload);
    context.CacheService.getScriptCache().put(`purchase_session_${token}`, serialized);
    context.CacheService.getScriptCache().put(`session_${token}`, serialized);
    return token;
}

test('Sales backend: schema setup, customer sync with Partners sheet, and order CRUD', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    // 1. Setup sales backend
    const setup = context.setupSalesBackend(adminToken);
    assert.equal(setup.success, true);
    assert.ok(spreadsheet.getSheetByName('SalesOrders'));
    assert.ok(spreadsheet.getSheetByName('SalesOrderLines'));
    assert.ok(spreadsheet.getSheetByName('SalesContracts'));
    assert.ok(spreadsheet.getSheetByName('SalesReturns'));

    // 2. Fetch customers from Partners sheet
    const unauthenticatedCustomers = context.salesGetCustomers('');
    assert.equal(unauthenticatedCustomers.success, false);
    assert.equal(unauthenticatedCustomers.code, 'UNAUTHENTICATED');
    const custRes = context.salesGetCustomers(adminToken);
    assert.equal(custRes.success, true);
    assert.equal(custRes.data.length, 1);
    assert.equal(custRes.data[0].code, 'KH001');
    assert.equal(custRes.data[0].tier, undefined);

    // 3. Save a Sales Order
    const newOrder = {
        orderNumber: 'SO260001',
        orderDate: '2026-10-27',
        deliveryDate: '2026-10-28',
        customerCode: 'KH001',
        customerName: 'Khách Sạn Metropole Hanoi',
        warehouse: 'S01_17 Kho Tổng Miền Bắc',
        paymentTerm: 'CREDIT_30',
        salesRep: 'admin',
        subtotal: 10000000,
        vatAmount: 800000,
        grandTotal: 10800000,
        items: [
            { code: 'F132080', name: 'Bơ Lạt Tươi Nhập Khẩu', unit: 'Hộp', quantity: 50, unitPrice: 145000, vatPercent: 8, totalAmount: 7830000 },
            { code: 'CB130313', name: 'Trà Bá Tước Hữu Cơ', unit: 'PCS', quantity: 20, unitPrice: 150000, vatPercent: 8, totalAmount: 3240000 }
        ]
    };
    const saveOrderRes = context.salesSaveOrder({ order: newOrder }, adminToken);
    assert.equal(saveOrderRes.success, true);
    assert.ok(saveOrderRes.data.id);

    // 4. Retrieve Sales Orders
    const getOrdersRes = context.salesGetOrders(adminToken);
    assert.equal(getOrdersRes.success, true);
    assert.equal(getOrdersRes.data.length, 1);
    assert.equal(getOrdersRes.data[0].orderNumber, 'SO260001');
    assert.equal(getOrdersRes.data[0].items.length, 2);

    // Verify SalesOrderLines sheet persistence
    const lSheet = spreadsheet.getSheetByName('SalesOrderLines');
    assert.ok(lSheet, 'SalesOrderLines sheet should exist');
    assert.equal(lSheet.getLastRow(), 3, 'Should have header + 2 order line rows saved in sheet');
    const lineValues = lSheet.getRange(2, 1, 2, lSheet.getLastColumn()).getValues();
    assert.equal(lineValues[0][1], saveOrderRes.data.id, 'Line 1 OrderId should match saved order');
    assert.equal(lineValues[0][4], 'F132080', 'Line 1 item code should be persisted');
    assert.equal(lineValues[1][4], 'CB130313', 'Line 2 item code should be persisted');

    // 5. Update Status
    assert.equal(context.setupAccountingBackend(adminToken).success, true);
    ['156', '632', '131', '511'].forEach(code => {
        const names = { '156': 'Hàng hóa', '632': 'Giá vốn', '131': 'Phải thu', '511': 'Doanh thu' };
        assert.equal(context.accountingSaveAccountMapping({
            accountCode: code,
            accountName: names[code],
            normalSide: ['511', '131', '156'].includes(code) ? (code === '511' ? 'CREDIT' : 'DEBIT') : 'DEBIT',
            active: true
        }, adminToken).success, true);
    });
    const updateRes = context.salesUpdateOrderStatus({
        orderId: saveOrderRes.data.id,
        status: 'DELIVERED',
        note: 'Đã giao hàng đầy đủ'
    }, adminToken);
    assert.equal(updateRes.success, true);
    assert.equal(updateRes.data.status, 'DELIVERED');
    const completedRes = context.salesUpdateOrderStatus(saveOrderRes.data.id, 'COMPLETED', adminToken);
    assert.equal(completedRes.success, true);
    assert.equal(completedRes.data.status, 'COMPLETED');

    // 6. Contracts CRUD
    const contract = {
        contractNo: 'HD-METROPOLE-01',
        customer: 'Khách Sạn Metropole Hanoi',
        value: 500000000,
        paid: 200000000,
        signDate: '2026-01-15',
        validUntil: '2026-12-31',
        status: 'ACTIVE'
    };
    const saveContractRes = context.salesSaveContract(contract, adminToken);
    assert.equal(saveContractRes.success, true);

    const getContractsRes = context.salesGetContracts(adminToken);
    assert.equal(getContractsRes.success, true);
    assert.equal(getContractsRes.data.length, 1);
    assert.equal(getContractsRes.data[0].contractNo, 'HD-METROPOLE-01');

    // 7. AR Aging
    const arRes = context.salesGetArAging(adminToken);
    assert.equal(arRes.success, true);
    assert.ok(Array.isArray(arRes.data));

    // 8. Save Customer to Partners sheet
    const newCustomer = {
        code: 'CUS-B2B-002',
        name: 'Park Hyatt Saigon Hotel',
        taxId: '0301234567',
        phone: '02838241234',
        email: 'procurement@parkhyatt.com',
        address: '2 Lam Son Square, District 1, HCMC',
        branch: 'Kho RGSTBP - HCM'
    };
    const saveCustRes = context.salesSaveCustomer(newCustomer, adminToken);
    assert.equal(saveCustRes.success, true);
    const updatedCusts = context.salesGetCustomers(adminToken);
    assert.equal(updatedCusts.success, true);
    assert.equal(updatedCusts.data.length, 2);
    assert.ok(updatedCusts.data.some(c => c.code === 'CUS-B2B-002'));

    // 9. Blanket Orders CRUD
    const boPayload = {
        boNo: 'BO-2026-001',
        customer: 'Khách Sạn Metropole Hanoi',
        customerCode: 'KH001',
        item: 'Bơ Lạt Tươi Nhập Khẩu',
        itemCode: 'F132080',
        unitPrice: 140000,
        targetQty: 500,
        releasedQty: 50
    };
    const saveBoRes = context.salesSaveBlanketOrder(boPayload, adminToken);
    assert.equal(saveBoRes.success, true);
    const getBoRes = context.salesGetBlanketOrders(adminToken);
    assert.equal(getBoRes.success, true);
    assert.equal(getBoRes.data.length, 1);
    assert.equal(getBoRes.data[0].boNo, 'BO-2026-001');
    assert.equal(getBoRes.data[0].targetQty, 500);

    // 10. Rebates CRUD
    const rebatePayload = {
        code: 'RBT-2026-Q1',
        customer: 'Khách Sạn Metropole Hanoi',
        period: 'Quý 1/2026',
        targetRevenue: 500000000,
        revenue: 550000000,
        tier: 'Bậc 2 (>500M)',
        rate: 5,
        rebate: 27500000
    };
    const saveRebateRes = context.salesSaveRebate(rebatePayload, adminToken);
    assert.equal(saveRebateRes.success, true);
    const getRebatesRes = context.salesGetRebates(adminToken);
    assert.equal(getRebatesRes.success, true);
    assert.equal(getRebatesRes.data.length, 1);
    assert.equal(getRebatesRes.data[0].code, 'RBT-2026-Q1');
    assert.equal(getRebatesRes.data[0].rebate, 27500000);

    // 11. Consignments CRUD
    const csgPayload = {
        consignmentId: 'CSG-2026-01',
        store: 'Annam Gourmet Saigon Centre',
        item: 'Trà Bá Tước Hữu Cơ',
        itemCode: 'CB130313',
        qty: 100,
        sold: 25,
        price: 150000,
        amount: 3750000
    };
    const saveCsgRes = context.salesSaveConsignment(csgPayload, adminToken);
    assert.equal(saveCsgRes.success, true);
    const getCsgRes = context.salesGetConsignments(adminToken);
    assert.equal(getCsgRes.success, true);
    assert.equal(getCsgRes.data.length, 1);
    assert.equal(getCsgRes.data[0].store, 'Annam Gourmet Saigon Centre');
    assert.equal(getCsgRes.data[0].sold, 25);

    // 12. Sales Returns & RMA CRUD
    context.getMasterSpreadsheet = () => spreadsheet;
    const products = spreadsheet.getSheetByName('Query result');
    products.getRange(1, 11, 3, 2).setValues([
        ['Vendor ID', 'Vendor Name'], ['V01', 'Dalat Farm'], ['V02', 'Dalat Foods']
    ]);
    assert.equal(context.salesGetVendorByCode({code: 'v01'}, adminToken).data.name, 'Dalat Farm');
    assert.equal(context.salesGetVendorByCode({code: 'Farm'}, adminToken).data.code, 'V01');
    assert.equal(context.salesGetVendorByCode({code: 'Dalat'}, adminToken).data.length, 2);
    assert.equal(context.salesGetVendorByCode({query: 'Farm', mode: 'code'}, adminToken).success, false);
    assert.equal(context.salesGetVendorByCode({query: 'Farm', mode: 'name'}, adminToken).data.code, 'V01');
    assert.equal(context.salesLookupReturnProduct({itemCode: 'F132080', customerCode: 'KH001'}, adminToken).success, false);
    products.appendRow([...products.values[1].slice(0,10), 'KH001', 'Vendor also recorded as a customer']);
    const retPayload = {
        returnNo: context.salesGenerateReturnNo(adminToken).data.returnNo,
        idempotencyKey: 'draft-1',
        warehouseCode: newOrder.warehouse,
        date: '2026-10-29',
        customerCode: newOrder.customerCode,
        originOrderId: saveOrderRes.data.id,
        lines: [{code: 'F132080', quantity: 1}],
        customer: 'Khách Sạn Metropole Hanoi',
        invoiceRef: 'SO260001',
        amount: 1450000,
        method: 'Cấn trừ nợ TK 131',
        reason: 'Hàng cận date theo thỏa thuận'
    };
    const saveRetRes = context.salesSaveReturn(retPayload, adminToken);
    assert.equal(saveRetRes.success, true, saveRetRes.message);
    assert.equal(saveRetRes.data.lines[0].quantity, 1);
    assert.equal(saveRetRes.data.header.amount, 156600);
    assert.equal(context.salesSaveReturn(retPayload, adminToken).data.header.returnNo, retPayload.returnNo);
    assert.equal(context.salesSaveReturn({...retPayload, warehouseCode: 'DENIED'}, adminToken).success, false);
    assert.equal(context.salesLookupReturnProduct({barcode: 'F132080', customerCode: 'V01'}, adminToken).data.name, 'Bơ Lạt Tươi Nhập Khẩu');
    const vendorDraft = {...retPayload, originOrderId: '', customerCode: 'V02', customer: 'Dalat Foods', idempotencyKey: 'vendor-return'};
    assert.match(context.salesLookupReturnProduct({itemCode: 'F132080', customerCode: 'V02'}, adminToken).message, /chưa được gán cho vendor V02/);
    assert.equal(context.salesSaveReturn(vendorDraft, adminToken).success, false);
    products.appendRow([...products.values[1].slice(0,10), 'V02', 'Dalat Foods']);
    assert.equal(context.salesLookupReturnProduct({itemCode: 'F132080', customerCode: 'V02'}, adminToken).success, true);
    const getRetRes = context.salesGetReturns(adminToken);
    assert.equal(getRetRes.success, true);
    assert.equal(getRetRes.data.length, 1);
    assert.equal(getRetRes.data[0].returnNo, retPayload.returnNo);
    const concurrent = context.salesSaveReturn({...retPayload, idempotencyKey: 'draft-2'}, adminToken);
    assert.equal(concurrent.success, true, concurrent.message);
    assert.notEqual(concurrent.data.header.returnNo, retPayload.returnNo);

    const warehouse = context.salesGetWarehouses(adminToken).data[0];
    const storeReturn = context.salesSaveReturn({...vendorDraft, printSource: 'store', deptCode: warehouse.deptCode}, adminToken);
    assert.equal(storeReturn.success, true, storeReturn.message);
    assert.ok(storeReturn.data.header.storeProfile.companyName);
    assert.equal(context.salesGetReturnStoreProfile({...warehouse, deptCode: 'OTHER'}, adminToken).success, false);

    const getRmaRes = context.salesGetRma(adminToken);
    assert.equal(getRmaRes.success, true);
    assert.ok(getRmaRes.data.length >= 1);

    // 13. Delete Order & Contract
    const delOrderRes = context.salesDeleteOrder(saveOrderRes.data.id, adminToken);
    assert.equal(delOrderRes.success, false);
    assert.equal(delOrderRes.code, 'INVALID_STATE');

    const delContractRes = context.salesDeleteContract('HD-METROPOLE-01', adminToken);
    assert.equal(delContractRes.success, true);
    assert.equal(context.salesGetContracts(adminToken).data.length, 0);
});

test('Lounge Recipe backend saves translations and BOM rows without changing festive BOM rows', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');
    const bom = spreadsheet.insertSheet('BOM_Config');
    bom.appendRow(['ParentCode', 'ChildCode', 'Quantity', 'Festive Warehouse']);
    bom.appendRow(['DRINK-01', 'OLD-ING', 1, '']);
    bom.appendRow(['DRINK-01', 'FESTIVE-ING', 2, 'HAN_FESTIVE']);

    const recipe = {
        parentCode: 'DRINK-01',
        productName: 'Trà đào',
        category: 'DRINK',
        prepTime: '5 phút',
        yield: '1 ly',
        imageUrl: 'https://example.com/tea.jpg',
        ingredients: [
            { materialSku: 'PEACH', materialName: 'Đào', materialQty: 2, unit: 'PCS' },
            { materialSku: 'TEA', materialName: 'Trà', materialQty: 10, unit: 'ML' }
        ],
        steps: ['Ủ trà', 'Thêm đào và đá'],
        sourceLanguage: 'vi'
    };

    const saved = context.saveLoungeRecipe(adminToken, recipe);
    assert.equal(saved.success, true);
    assert.equal(saved.data.category, 'DRINK');
    assert.equal(saved.data.translations.en.title, 'en:Trà đào');

    const library = context.getLoungeRecipeLibrary(adminToken);
    assert.equal(library.success, true);
    assert.equal(library.data.length, 1);
    assert.equal(library.data[0].category, 'DRINK');
    assert.equal(library.data[0].imageUrl, 'https://example.com/tea.jpg');
    assert.equal(library.data[0].translations.fr.title, 'fr:Trà đào');
    assert.equal(library.data[0].translations.en.ingredients[0].name, 'en:Đào');
    assert.deepEqual(
        Array.from(library.data[0].ingredients, ingredient => ingredient.materialSku),
        ['PEACH', 'TEA']
    );
    assert.ok(
        bom.values.some(row => row[0] === 'DRINK-01' && row[1] === 'FESTIVE-ING' && row[3] === 'HAN_FESTIVE'),
        'Recipe save must preserve festive warehouse BOM rows.'
    );
    assert.equal(bom.values.some(row => row[1] === 'OLD-ING'), false);

    const updated = context.saveLoungeRecipe(adminToken, Object.assign({}, recipe, {
        productName: 'Trà đào cập nhật',
        ingredients: [{ materialSku: 'PEACH', materialName: 'Đào', materialQty: 3, unit: 'PCS' }]
    }));
    assert.equal(updated.success, true);
    assert.equal(context.getLoungeRecipeLibrary(adminToken).data[0].ingredients[0].materialQty, 3);
    assert.equal(spreadsheet.getSheetByName('Recipe_Catalog').getLastRow(), 2, 'Updating a recipe should not duplicate its catalog row.');

    const rowsBeforeFailedTranslation = JSON.stringify(bom.values);
    assert.throws(() => context.saveLoungeRecipe(adminToken, Object.assign({}, recipe, {
        productName: 'FAIL_TRANSLATE'
    })), /Translation service unavailable/);
    assert.equal(JSON.stringify(bom.values), rowsBeforeFailedTranslation, 'Translation failure must not partially replace BOM rows.');
    assert.throws(() => context.saveLoungeRecipe(adminToken, Object.assign({}, recipe, {
        productName: '=IMPORTXML("https://example.com", "//item")'
    })), /không được bắt đầu bằng dấu công thức/);
    assert.equal(JSON.stringify(bom.values), rowsBeforeFailedTranslation, 'Invalid formula-like text must not change BOM rows.');
});

test('Accounting & Cash backend: CashBook, Receipts, Payments, and Daily P&L', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    // 1. Setup accounting backend
    const setup = context.setupAccountingBackend(adminToken);
    assert.equal(setup.success, true);
    assert.ok(spreadsheet.getSheetByName('CashBook'));
    assert.ok(spreadsheet.getSheetByName('AccountingReceipts'));
    assert.ok(spreadsheet.getSheetByName('AccountingPayments'));
    assert.ok(spreadsheet.getSheetByName('ShiftReconciliations'));
    assert.ok(spreadsheet.getSheetByName('BankStatements'));

    // 2. Save Receipt (Thu tiền)
    const receipt = {
        voucherNo: 'PT-260001',
        date: '2026-10-27',
        customer: 'Khách Sạn Metropole Hanoi',
        reason: 'Thu tiền bán hàng đợt 1',
        amount: 50000000,
        debitAccount: '1111',
        creditAccount: '131',
        cashier: 'admin',
        branch: 'Hanoi Centre'
    };
    const saveRcptRes = context.accountingSaveReceipt(receipt, adminToken);
    assert.equal(saveRcptRes.success, true);

    // 3. Save Payment (Chi tiền)
    const payment = {
        voucherNo: 'PC-260001',
        date: '2026-10-27',
        receiver: 'Nhà xe vận chuyển',
        reason: 'Chi phí vận chuyển hàng hóa',
        amount: 2500000,
        debitAccount: '641',
        creditAccount: '1111',
        cashier: 'admin',
        branch: 'Hanoi Centre'
    };
    const savePayRes = context.accountingSavePayment(payment, adminToken);
    assert.equal(savePayRes.success, true);

    // 4. Check CashBook balance
    const cashBookRes = context.accountingGetCashBook(adminToken);
    assert.equal(cashBookRes.success, true);
    const entries = cashBookRes.data.items || cashBookRes.data;
    assert.equal(entries.length, 2);
    // Opening 0 + 50M - 2.5M = 47.5M
    const lastEntry = entries[entries.length - 1];
    assert.equal(lastEntry.balance, 47500000);

    // 5. Daily P&L report
    const pnlRes = context.accountingGetDailyPnl(adminToken);
    assert.equal(pnlRes.success, false);
    assert.equal(pnlRes.code, 'UNAVAILABLE');
    assert.match(pnlRes.message, /giá vốn thực tế/);
});

test('Reports & BI backend: aggregations from live Sheet data without mocks', () => {
    const { context } = createHarness();
    const adminToken = session(context, 'admin');

    const setup = context.setupReportsBackend(adminToken);
    assert.equal(setup.success, true);

    // 1. Revenue by Time
    const revRes = context.reportsGetRevenueByTime(adminToken, 'day');
    assert.equal(revRes.success, true);
    assert.ok(Array.isArray(revRes.data.items));
    assert.ok(revRes.data.summary.totalRevenue >= 295000);

    // 2. Gross Margin Report
    const marginRes = context.reportsGetGrossMargin(adminToken);
    assert.equal(marginRes.success, true, marginRes.message);
    assert.ok(Array.isArray(marginRes.data.items));
    assert.equal(marginRes.data.kpis.totalCogs, 185000);
    assert.equal(marginRes.data.kpis.grossProfit, 110000);

    // Growth is intentionally omitted until a valid comparison period is selected.
    const revenueByTime = context.reportsGetRevenueByTime('DAY', adminToken);
    assert.equal(revenueByTime.success, true);
    assert.equal(revenueByTime.data.kpis.growth, null);
    assert.ok(revenueByTime.data.items.every(item => item.growth === null));

    // 3. Top Best Selling Products
    const topRes = context.reportsGetTopProducts(adminToken);
    assert.equal(topRes.success, true);
    assert.ok(Array.isArray(topRes.data));

    // 4. Branch comparison
    const branchRes = context.reportsGetBranchComparison(adminToken);
    assert.equal(branchRes.success, true);
    assert.ok(Array.isArray(branchRes.data));

    // 5. Omnichannel branch/period filtering uses configured ERP branch mapping
    const omniRes = context.reportsGetOmnichannelRevenue('MONTH', 'HN', adminToken);
    assert.equal(omniRes.success, true, omniRes.message);
    assert.equal(omniRes.data.completeness, 'READY');
    assert.equal(omniRes.data.grandTotal, 295000);
    assert.equal(omniRes.data.branch, 'HN');
    assert.ok(omniRes.data.periodStart);

    const hcmRes = context.reportsGetOmnichannelRevenue('YEAR', 'HCM', adminToken);
    assert.equal(hcmRes.success, true);
    assert.equal(hcmRes.data.completeness, 'READY');
    assert.equal(hcmRes.data.grandTotal, 0);
    assert.equal(hcmRes.data.branch, 'HCM');
});

test('Gross margin report refuses estimated costs when a sold item has no master cost', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');
    assert.equal(context.setupReportsBackend(adminToken).success, true);
    spreadsheet.getSheetByName('Query result').getRange(2, 6).setValue('');

    const result = context.reportsGetGrossMargin(adminToken);
    assert.equal(result.success, false);
    assert.equal(result.code, 'UNAVAILABLE');
    assert.match(result.message, /Thiếu giá vốn thực tế/);
});

test('Client module scripts and Festive contract services validate expected behavior', async (t) => {
    const salesHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_sales.html'), 'utf8');
    const acctHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_accounting.html'), 'utf8');
    const rptHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_reports.html'), 'utf8');

    function extractScript(html) {
        const match = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
        return match ? match[1] : '';
    }

    const salesScript = extractScript(salesHtml);
    const acctScript = extractScript(acctHtml);
    const rptScript = extractScript(rptHtml);

    assert.doesNotThrow(() => new Function(salesScript), 'Sales script should parse cleanly');
    assert.doesNotThrow(() => new Function(acctScript), 'Accounting script should parse cleanly');
    assert.doesNotThrow(() => new Function(rptScript), 'Reports script should parse cleanly');

    // Confirm mock demo objects are eliminated (arrays are initialized empty and populated via backend)
    assert.ok(!salesScript.includes("code: 'KH-METROPOLE'"), 'Mock sales customer demo objects must be eliminated');
    assert.ok(!salesScript.includes("soNo: 'SO-2026-001'"), 'Mock sales orders demo objects must be eliminated');
    assert.ok(!acctScript.includes("const CASH_BOOK_DATA = ["), 'Mock cash book array must be eliminated');
    assert.ok(!acctScript.includes("const RECEIPTS_DATA = ["), 'Mock receipts array must be eliminated');
    assert.ok(!rptScript.includes("const revenueTimeData = ["), 'Mock revenue time array must be eliminated');
    assert.ok(!rptScript.includes("const topProductsData = ["), 'Mock top products array must be eliminated');
    assert.ok(!rptScript.includes('0102345678'), 'Reports must not embed a demo tax code');
    assert.ok(rptScript.includes("currentVatDeclarationData.meta.completeness !== 'READY'"), 'VAT XML export must require a complete backend report');
    assert.ok(rptScript.includes("reportExportReady[reportKey]"), 'Financial report exports must be gated by backend completeness');

    // Verify modal_sales.html has all 8 new enterprise modals
    const modalSalesHtml = fs.readFileSync(path.join(__dirname, '..', 'modal_sales.html'), 'utf8');
    const expectedModals = [
        'salesAddCustomerModal',
        'salesCreateContractModal',
        'salesCreateSalesOrderModal',
        'salesCreateSalesReturnModal',
        'salesCreateBlanketOrderModal',
        'salesCreateRebateModal',
        'salesCreateConsignmentModal',
        'salesCreateRmaModal'
    ];
    expectedModals.forEach(modalId => {
        assert.ok(modalSalesHtml.includes(`id="${modalId}"`), `Modal ${modalId} should be defined in modal_sales.html`);
    });

    await t.test('Festive contracts persist order totals and enforce warehouse access on all contract APIs', () => {
        const { context, spreadsheet } = createHarness();
        const config = spreadsheet.getSheetByName('Config_Warehouse');
        config.getRange(1, 1, 1, 5).setValues([['Store Name', 'Dept', 'Warehouse', 'Site', 'Festive Warehouse']]);
        config.getRange(2, 5).setValue('HAN_FESTIVE');
        config.appendRow(['HCMC Store', 'RGSHN', 'HCMC Warehouse', 'HCM', 'HCM_FESTIVE']);
        spreadsheet.addUser('hamper_hanoi', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');
        spreadsheet.addUser('hamper_hcm', 'warehouse', 'RGSHN', 'active', 'RGSHN');

        const token = session(context, 'hamper_hanoi');
        const warehouses = context.getFestiveContractWarehouses(token);
        assert.equal(warehouses.success, true);
        assert.deepEqual(Array.from(warehouses.warehouses, item => item.code), ['HAN_FESTIVE']);

        const order = context.saveFestiveHamperOrder(token, {
            orderNumber: 'SO-HAMPER-100',
            customer: 'Customer One',
            phone: '0900000000',
            festiveWarehouse: 'HAN_FESTIVE',
            grossAmount: 125000000,
            discountAmount: 5000000,
            deliveryDate: '2026-12-24',
            deliveryShift: 'MORNING',
            items: [{ code: 'SKU1', name: 'Gift set', qty: 1 }],
            stockAvailable: true
        });
        assert.equal(order.success, true, order.message);
        assert.equal(order.order.netAmount, 120000000);
        const orders = context.getFestiveOrders(token, 'HAN_FESTIVE');
        assert.equal(orders.success, true);
        assert.equal(orders.orders[0].grossAmount, 125000000);
        assert.equal(orders.orders[0].discountAmount, 5000000);
        assert.equal(orders.orders[0].deliveryDate, '2026-12-24');
        assert.equal(orders.orders[0].deliveryShift, 'MORNING');
        const schedule = context.getHamperSchedule(token, 'HAN_FESTIVE');
        assert.equal(schedule.length, 1);
        assert.equal(schedule[0].orderNumber, 'SO-HAMPER-100');
        assert.equal(schedule[0].date, '2026-12-24');
        assert.equal(schedule[0].shift, 'MORNING');
        assert.equal(schedule[0].items[0].code, 'SKU1');

        const unauthorizedDeliveryUpdate = context.updateFestiveOrderDelivery(session(context, 'hamper_hcm'), {
            orderNumber: 'SO-HAMPER-100',
            action: 'RESCHEDULE',
            deliveryDate: '2026-12-25'
        });
        assert.equal(unauthorizedDeliveryUpdate.success, false);
        assert.match(unauthorizedDeliveryUpdate.message, /FORBIDDEN/);

        const rescheduled = context.updateFestiveOrderDelivery(token, {
            orderNumber: 'SO-HAMPER-100',
            action: 'RESCHEDULE',
            deliveryDate: '2026-12-25'
        });
        assert.equal(rescheduled.success, true, rescheduled.message);
        assert.equal(context.getFestiveOrders(token, 'HAN_FESTIVE').orders[0].deliveryDate, '2026-12-25');

        const completedDelivery = context.updateFestiveOrderDelivery(token, {
            orderNumber: 'SO-HAMPER-100',
            action: 'COMPLETE'
        });
        assert.equal(completedDelivery.success, true, completedDelivery.message);
        assert.equal(context.getHamperSchedule(token, 'HAN_FESTIVE')[0].status, 'COMPLETED');

        const parties = {
            partyA: {
                name: 'Seller', representative: 'Rep A', position: 'Manager', address: 'Address A',
                taxCode: 'A-TAX', authorization: 'Authorization A', bankAccountHolder: 'Seller Ltd',
                bankName: 'Sample Bank', bankAccountNumber: '123456', nameEn: 'Seller Ltd'
            },
            partyB: { name: 'Customer One', representative: 'Rep B', buyerName: 'Buyer B', nameEn: 'Buyer Ltd', position: 'Director', address: 'Address B', taxCode: 'B-TAX' }
        };
        const saved = context.saveFestiveContract(token, Object.assign({
            contractNumber: 'HD-HN-100',
            contractDate: '2026-11-05',
            festiveWarehouse: 'HAN_FESTIVE',
            sourceOrderNumber: 'SO-HAMPER-100',
            advancePercent: 50,
            penaltyPercent: 8,
            terms: [{ titleVi: 'Giao hàng', titleEn: 'Delivery', textVi: 'Giao đủ hàng', textEn: 'Deliver all goods' }]
        }, parties));
        assert.equal(saved.success, true, saved.message);
        assert.equal(saved.contract.contractAmount, 120000000);
        assert.equal(saved.contract.advanceAmount, 60000000);
        assert.equal(saved.contract.balanceAmount, 60000000);
        assert.equal(saved.contract.sourceOrderNumber, 'SO-HAMPER-100');
        assert.equal(saved.contract.partyA.bankAccountNumber, '123456');
        assert.equal(saved.contract.partyB.taxCode, 'B-TAX');
        assert.equal(saved.contract.partyA.nameEn, 'Seller Ltd');
        assert.equal(saved.contract.partyB.nameEn, 'Buyer Ltd');
        assert.equal(saved.contract.partyB.buyerName, 'Buyer B');

        const hcmToken = session(context, 'hamper_hcm');
        const crossWarehouseContract = context.getFestiveContract(hcmToken, saved.contract.contractId);
        assert.equal(crossWarehouseContract.success, false);
        assert.match(crossWarehouseContract.message, /FORBIDDEN/);
        const crossWarehouseAppendices = context.getFestiveContractAppendices(hcmToken, saved.contract.contractId);
        assert.equal(crossWarehouseAppendices.success, false);
        const crossWarehouseList = context.getFestiveContracts(token, 'HCM_FESTIVE');
        assert.equal(crossWarehouseList.success, false);
        assert.match(crossWarehouseList.message, /FORBIDDEN/);

        const forbiddenOrder = context.saveFestiveHamperOrder(token, {
            customer: 'Customer Two',
            festiveWarehouse: 'HCM_FESTIVE',
            grossAmount: 1000,
            discountAmount: 0,
            items: [{ code: 'SKU2', qty: 1 }]
        });
        assert.equal(forbiddenOrder.success, false);
        assert.match(forbiddenOrder.message, /FORBIDDEN/);

        const manual = context.saveFestiveContract(token, {
            contractNumber: 'HD-HN-MANUAL',
            contractDate: '2026-11-05',
            festiveWarehouse: 'HAN_FESTIVE',
            customer: 'Manual Customer',
            contractAmount: 1234567,
            advancePercent: 33.33,
            penaltyPercent: 8,
            partyA: parties.partyA,
            partyB: parties.partyB,
            terms: [{ textVi: 'Điều khoản', textEn: 'Terms' }]
        });
        assert.equal(manual.success, true);
        assert.equal(manual.contract.contractAmount, 1234567);
        assert.equal(manual.contract.advanceAmount, 411481);
        assert.equal(manual.contract.balanceAmount, 823086);
        const duplicate = context.saveFestiveContract(token, {
            contractNumber: 'HD-HN-MANUAL',
            contractDate: '2026-11-05',
            festiveWarehouse: 'HAN_FESTIVE',
            customer: 'Manual Customer',
            contractAmount: 100,
            advancePercent: 50,
            penaltyPercent: 8,
            partyA: parties.partyA,
            partyB: parties.partyB,
            terms: [{ textVi: 'Điều khoản', textEn: 'Terms' }]
        });
        assert.equal(duplicate.success, false);
        assert.match(duplicate.message, /DUPLICATE/);

        const appendix = context.saveFestiveContractAppendix(token, {
            contractId: saved.contract.contractId,
            appendixNumber: 'HD-HN-100-PL1',
            appendixDate: '2026-11-06',
            revisedAmount: 130000000,
            terms: [{ titleVi: 'Điều chỉnh', titleEn: 'Adjustment', textVi: 'Tăng giá trị', textEn: 'Increase value' }]
        });
        assert.equal(appendix.success, true);
        const appendices = context.getFestiveContractAppendices(token, saved.contract.contractId);
        assert.equal(appendices.success, true);
        assert.equal(appendices.appendices[0].revisedAmount, 130000000);

        assert.equal(context.festiveContractAmountToWords_(0, 'vi'), 'Không đồng');
        assert.equal(context.festiveContractAmountToWords_(125, 'en'), 'One Hundred Twenty Five dong');
        assert.match(context.festiveContractAmountToWords_(125000, 'vi'), /Một trăm hai mươi lăm nghìn đồng/);
        assert.match(context.festiveContractAmountToWords_(125000, 'en'), /One Hundred Twenty Five Thousand dong/);

        const generatedDocs = [];
        const generatedFiles = new Map();
        const sourceFiles = [];
        let nextFileId = 0;
        let failConversion = false;
        context.DocumentApp = {
            ParagraphHeading: { HEADING1: 'HEADING1', HEADING2: 'HEADING2', TITLE: 'TITLE' },
            create(name) {
                const doc = {
                    id: `DOC-${generatedDocs.length + 1}`,
                    name,
                    paragraphs: [],
                    tables: [],
                    getBody() {
                        return {
                            clear() { doc.paragraphs = []; doc.tables = []; return this; },
                            setMarginTop() { return this; },
                            setMarginBottom() { return this; },
                            setMarginLeft() { return this; },
                            setMarginRight() { return this; },
                            appendParagraph(text) {
                                doc.paragraphs.push(String(text));
                                return { setHeading() { return this; } };
                            },
                            appendTable(rows) { doc.tables.push(rows); }
                        };
                    },
                    getId() { return this.id; },
                    saveAndClose() {}
                };
                generatedDocs.push(doc);
                return doc;
            }
        };
        context.DriveApp = {
            createFile(blob) {
                const id = `FILE-${++nextFileId}`;
                const file = {
                    id,
                    blob,
                    trashed: false,
                    getId() { return id; },
                    getUrl() { return `https://drive.google.test/${id}`; },
                    isTrashed() { return this.trashed; },
                    setTrashed(value) { this.trashed = value; }
                };
                generatedFiles.set(id, file);
                return file;
            }
        };
        context.DriveApp.getFileById = function(id) {
            const output = generatedFiles.get(id);
            if (output) return output;
            const source = {
                getAs(contentType) {
                    if (failConversion) throw new Error('conversion failed');
                    return {
                        contentType,
                        setName(name) { this.name = name; return this; }
                    };
                },
                setTrashed(value) { this.trashed = value; }
            };
            sourceFiles.push(source);
            return source;
        };

        const forbiddenExport = context.exportFestiveContract(hcmToken, saved.contract.contractId, 'DOCX');
        assert.equal(forbiddenExport.success, false);
        assert.equal(generatedDocs.length, 0);
        const wordExport = context.exportFestiveContract(token, saved.contract.contractId, 'DOCX');
        assert.equal(wordExport.success, true, wordExport.message);
        assert.match(generatedDocs[0].paragraphs.join(' '), /One Hundred Twenty Million dong/);
        assert.match(generatedDocs[0].paragraphs.join(' '), /Một trăm hai mươi triệu đồng/);
        assert.match(generatedDocs[0].paragraphs.join(' '), /ARTICLE 1: SCOPE OF THE AGREEMENT/);
        assert.match(generatedDocs[0].paragraphs.join(' '), /ARTICLE 7: PENALTIES AND INDEMNIFICATION/);
        assert.ok(generatedDocs[0].tables.some(rows => rows.some(row => row.includes('123456'))));
        assert.ok(generatedDocs[0].tables.some(rows => rows.some(row => row.includes('Buyer B'))));
        assert.ok(generatedFiles.get(wordExport.fileId).blob.contentType.includes('wordprocessingml'));
        assert.equal(sourceFiles[0].trashed, true);
        const pdfExport = context.exportFestiveContract(token, saved.contract.contractId, 'PDF');
        assert.equal(pdfExport.success, true);
        assert.equal(generatedFiles.get(pdfExport.fileId).blob.contentType, 'application/pdf');
        assert.equal(sourceFiles[1].trashed, true);
        const appendixExport = context.exportFestiveContractAppendix(token, appendix.appendix.appendixId, 'DOCX');
        assert.equal(appendixExport.success, true, appendixExport.message);
        assert.match(generatedDocs[2].paragraphs.join(' '), /This Annex is based on Agreement No\. HD-HN-100/);
        assert.match(generatedDocs[2].paragraphs.join(' '), /ARTICLE 2: VALIDITY OF THE CONTRACT ANNEX/);
        assert.equal(sourceFiles[2].trashed, true);
        failConversion = true;
        const failedExport = context.exportFestiveContract(token, manual.contract.contractId, 'DOCX');
        assert.equal(failedExport.success, false);
        assert.match(failedExport.message, /conversion failed/);
        assert.equal(sourceFiles[3].trashed, true);
        failConversion = false;
        const payment = context.exportFestivePaymentRequest(token, saved.contract.contractId, 'PDF', 1000000, 'HD-HN-100');
        assert.equal(payment.success, true, payment.message);
        const requestDoc = generatedDocs.at(-1);
        assert.ok(requestDoc.paragraphs.includes('GIẤY ĐỀ NGHỊ THANH TOÁN'));
        assert.ok(requestDoc.tables.flat(2).includes('Một triệu đồng'));
        assert.ok(requestDoc.tables.flat(2).includes('123456'));
        const history = context.getFestiveContracts(token, 'HAN_FESTIVE').documents;
        const receipt = history.find(doc => doc.fileId === payment.fileId);
        assert.equal(receipt.kind, 'PAYMENT');
        assert.equal(receipt.contractId, saved.contract.contractId);
        assert.equal(receipt.amount, 1000000);
        assert.equal(context.getFestiveDocumentFile(token, payment.fileId).url, payment.url);
        assert.equal(context.getFestiveDocumentFile(hcmToken, payment.fileId).success, false);
        assert.equal(context.exportFestivePaymentRequest(hcmToken, saved.contract.contractId, 'PDF', 1, '').success, false);

        // Payment request with custom goodsDesc & paymentDate options
        const customPayment = context.exportFestivePaymentRequest(token, saved.contract.contractId, 'DOCX', 2500000, 'Thanh toán đợt 2', undefined, {
            goodsDesc: 'mặt hàng rượu vang cao cấp',
            paymentDate: '2026-12-10'
        });
        assert.equal(customPayment.success, true, customPayment.message);
        const customPayDoc = generatedDocs.at(-1);
        assert.ok(customPayDoc.paragraphs.some(p => p.includes('mặt hàng rượu vang cao cấp')));
        assert.ok(customPayDoc.tables.flat(2).includes('Hai triệu năm trăm nghìn đồng'));

        // Liquidation export (PDF + DOCX) + authorization
        assert.equal(context.exportFestiveLiquidation(hcmToken, saved.contract.contractId, 'PDF', {}).success, false);
        const liquidationPdf = context.exportFestiveLiquidation(token, saved.contract.contractId, 'PDF', {
            date: '2026-12-11',
            deliveredAmount: 120000000,
            liquidationAmount: 120000000,
            paidAmount: 60000000
        });
        assert.equal(liquidationPdf.success, true, liquidationPdf.message);
        const liqDoc = generatedDocs.at(-1);
        assert.ok(liqDoc.paragraphs.includes('BIÊN BẢN NGHIỆM THU VÀ THANH LÝ'));
        assert.ok(liqDoc.paragraphs.includes('MINUTES OF ACCEPTANCE AND SALE CONTRACT LIQUIDATION'));
        assert.ok(liqDoc.tables.flat(2).includes('60,000,000 VND'));
        const liqHistory = context.getFestiveContracts(token, 'HAN_FESTIVE').documents;
        assert.ok(liqHistory.some(doc => doc.fileId === liquidationPdf.fileId && doc.kind === 'LIQUIDATION'));

        // Edit / Update existing contract (both via saveFestiveContract with contractId and updateFestiveContract)
        const updated = context.saveFestiveContract(token, {
            contractId: saved.contract.contractId,
            contractNumber: 'HD-HN-100',
            contractDate: '2026-11-10',
            festiveWarehouse: 'HAN_FESTIVE',
            sourceOrderNumber: 'SO-HAMPER-100',
            contractStatus: 'DELIVERING',
            advancePercent: 60,
            penaltyPercent: 10,
            partyA: parties.partyA,
            partyB: Object.assign({}, parties.partyB, { name: 'Buyer B Updated' }),
            terms: [{ titleVi: 'ĐIỀU 3: GIAO HÀNG', titleEn: 'ARTICLE 3: DELIVERY', textVi: 'Giao trong 3 ngày', textEn: 'Deliver in 3 days' }]
        });
        assert.equal(updated.success, true, updated.message);
        assert.equal(updated.contract.contractId, saved.contract.contractId);
        assert.equal(updated.contract.status, 'DELIVERING');
        assert.equal(updated.contract.partyB.name, 'Buyer B Updated');
        assert.equal(updated.contract.advancePercent, 60);
        assert.equal(updated.contract.wordFileId, '');
        assert.equal(updated.contract.pdfFileId, '');

        const updatedViaWrapper = context.updateFestiveContract(token, saved.contract.contractId, {
            contractNumber: 'HD-HN-100',
            contractDate: '2026-11-11',
            festiveWarehouse: 'HAN_FESTIVE',
            sourceOrderNumber: 'SO-HAMPER-100',
            contractStatus: 'COMPLETED',
            advancePercent: 100,
            penaltyPercent: 8,
            partyA: parties.partyA,
            partyB: parties.partyB,
            terms: [{ titleVi: 'ĐIỀU 3: GIAO HÀNG', titleEn: 'ARTICLE 3: DELIVERY', textVi: 'Hoàn tất giao hàng', textEn: 'Delivery completed' }]
        });
        assert.equal(updatedViaWrapper.success, true, updatedViaWrapper.message);
        assert.equal(updatedViaWrapper.contract.status, 'COMPLETED');

        // Cross-warehouse edit & delete forbidden
        assert.equal(context.updateFestiveContract(hcmToken, saved.contract.contractId, {
            contractNumber: 'HD-HN-100',
            festiveWarehouse: 'HAN_FESTIVE',
            contractAmount: 100,
            partyA: parties.partyA,
            partyB: parties.partyB,
            terms: [{ textVi: 'x', textEn: 'y' }]
        }).success, false);
        assert.equal(context.deleteFestiveContract(hcmToken, saved.contract.contractId).success, false);

        // Date & legacy 'SAVED' status normalization in festiveContractRead_
        const rawRow = spreadsheet.getSheetByName('FESTIVE_CONTRACTS').getRange(2, 1, 1, 32).getValues()[0];
        rawRow[2] = new Date('2026-12-01T00:00:00Z');
        rawRow[26] = 'SAVED';
        const parsedLegacy = context.festiveContractRead_(rawRow);
        assert.match(parsedLegacy.contractDate, /^\d{4}-\d{2}-\d{2}$/);
        assert.notEqual(parsedLegacy.status, 'SAVED');

        // Delete contract cascades appendices & documents
        const deletedRes = context.deleteFestiveContract(token, saved.contract.contractId);
        assert.equal(deletedRes.success, true, deletedRes.message);
        assert.equal(deletedRes.contractId, saved.contract.contractId);
        assert.equal(deletedRes.deletedAppendices, 1);
        assert.equal(context.getFestiveContract(token, saved.contract.contractId).success, false);
        assert.equal(context.deleteFestiveContract(token, saved.contract.contractId).success, false);
        const afterDeleteList = context.getFestiveContracts(token, 'HAN_FESTIVE');
        assert.ok(!afterDeleteList.contracts.some(c => c.contractId === saved.contract.contractId));
        assert.ok(!afterDeleteList.documents.some(d => d.contractId === saved.contract.contractId));

    });

    await t.test('Legacy Hamper order can be completed with totals before contract creation', () => {
        const { context, spreadsheet } = createHarness();
        const config = spreadsheet.getSheetByName('Config_Warehouse');
        config.getRange(1, 1, 1, 5).setValues([['Store Name', 'Dept', 'Warehouse', 'Site', 'Festive Warehouse']]);
        config.getRange(2, 5).setValue('HAN_FESTIVE');
        spreadsheet.addUser('hamper_hanoi', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');
        const token = session(context, 'hamper_hanoi');
        const orderSheet = context.getFestiveOrdersSheet_();
        orderSheet.appendRow([
            'SO-LEGACY', '2026-10-01', 'Legacy Customer', '0900000000', 'HAN_FESTIVE',
            1, 0, 'AVAILABLE', 'RESERVED', '[{"code":"SKU","qty":1}]', '', '2026-10-01',
            '', '', '', '', ''
        ]);
        const payload = {
            contractNumber: 'HD-LEGACY-1',
            contractDate: '2026-11-05',
            festiveWarehouse: 'HAN_FESTIVE',
            sourceOrderNumber: 'SO-LEGACY',
            orderGrossAmount: 5000000,
            orderDiscountAmount: 500000,
            advancePercent: 50,
            penaltyPercent: 8,
            partyA: { name: 'Seller', representative: 'A', position: 'Manager', address: 'A address' },
            partyB: { name: 'Buyer', representative: 'B', position: 'Director', address: 'B address' },
            terms: [{ textVi: 'Điều khoản', textEn: 'Terms' }]
        };
        const saved = context.saveFestiveContract(token, payload);
        assert.equal(saved.success, true);
        assert.equal(saved.contract.contractAmount, 4500000);
        const storedOrder = orderSheet.getRange(2, 16, 1, 2).getValues()[0];
        assert.deepEqual(storedOrder, [5000000, 500000]);
    });

    // Verify zero prompt() and confirm() dialogs in sales client script
    assert.ok(!salesScript.match(/\bprompt\s*\(/), 'Browser prompt() dialogs must be completely eliminated');
    assert.ok(!salesScript.match(/\bconfirm\s*\(/), 'Browser confirm() dialogs must be completely eliminated');

    // Verify window exports for all 8 sub-module openers and savers + new layout tab switchers
    const expectedExports = [
        'openAddCustomerModal', 'saveSalesCustomerForm',
        'openCreateContractModal', 'saveSalesContractForm',
        'openCreateSalesOrderModal', 'saveSalesOrderForm',
        'openCreateSalesReturnModal', 'saveSalesReturnForm',
        'openCreateBlanketOrderModal', 'saveSalesBlanketOrderForm',
        'openCreateRebateModal', 'saveSalesRebateForm',
        'openCreateConsignmentModal', 'saveSalesConsignmentForm',
        'openCreateRmaModal', 'saveSalesRmaForm',
        'switchCustTab', 'switchContractTab', 'switchSoTab',
        'recalcCustSummary', 'recalcContractTotals', 'recalcSalesOrderTotals',
        'handleSoBarcodeKey', 'populateSoProductDatalist',
        'printSalesOrderA4', 'createDeliveryFromCurrentSo'
    ];
    expectedExports.forEach(fnName => {
        assert.ok(salesScript.includes(`window.${fnName} = ${fnName}`), `Function ${fnName} should be exported to window`);
    });

    // Verify enterprise 2-column sidebar tabs and financial summaries in modal_sales.html
    const expectedLayoutElements = [
        'custTabBtn1', 'custTabContent1', 'custSummaryCreditLimit', 'custSummaryTerm',
        'contractTabBtn1', 'contractTabContent1', 'contractSummaryTotal', 'contractSummaryRemaining',
        'soTabBtn1', 'soTabContent1', 'soSummarySubtotal', 'soSummaryGrandTotal', 'soSummaryInWords', 'soVasAccountsSummary'
    ];
    expectedLayoutElements.forEach(elId => {
        assert.ok(modalSalesHtml.includes(`id="${elId}"`), `Layout element ${elId} should exist in modal_sales.html`);
    });
});

test('Schemas backend: standardized schema registry and table creation across all 5 enterprise modules', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    const setup = context.setupSchemasBackend(adminToken);
    assert.equal(setup.success, true);
    assert.ok(spreadsheet.getSheetByName('BOM_Header'));
    assert.ok(spreadsheet.getSheetByName('BOM_Lines'));
    assert.ok(spreadsheet.getSheetByName('ProductionOrders'));
    assert.ok(spreadsheet.getSheetByName('ProductionOrderLines'));
    assert.ok(spreadsheet.getSheetByName('TaxDeclarations'));
    assert.ok(spreadsheet.getSheetByName('TaxPayments'));
    assert.ok(spreadsheet.getSheetByName('Config_System'));
    assert.ok(spreadsheet.getSheetByName('AuditLog'));
    assert.ok(spreadsheet.getSheetByName('DataBackups'));
    assert.ok(spreadsheet.getSheetByName('StoreConfigs'));

    const registryRes = context.getErpSchemaRegistry(adminToken);
    assert.equal(registryRes.success, true);
    assert.ok(registryRes.schemas.BOM_Header);
    assert.ok(registryRes.schemas.TaxDeclarations);
    assert.ok(registryRes.schemas.Config_System);
    assert.ok(registryRes.schemas.RetailPOSSales);
});

test('Production backend: BOM studio, production order lifecycle, automated WarehouseLog deduction, and MRP planning', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    // 1. Setup production backend
    context.setupProductionBackend(adminToken);

    // 2. Save BOM definition
    const saveBomRes = context.productionSaveBom(adminToken, {
        productSku: 'HAMPER-ROYAL',
        productName: 'Giỏ Quà Hoàng Gia Tết 2026',
        version: 'v1.0',
        lines: [
            { materialSku: 'F132080', materialName: 'Bơ Lạt Tươi Nhập Khẩu', materialQty: 2, unit: 'Hộp', scrapPercentage: 0 },
            { materialSku: 'CB130313', materialName: 'Trà Bá Tước Hữu Cơ', materialQty: 1, unit: 'PCS', scrapPercentage: 5 }
        ]
    });
    assert.equal(saveBomRes.success, true);
    assert.ok(saveBomRes.bomCode);

    // 3. Get BOMs
    const bomsRes = context.productionGetBoms(adminToken);
    assert.equal(bomsRes.success, true);
    const bom = bomsRes.data.find(b => b.productSku === 'HAMPER-ROYAL');
    assert.ok(bom);
    assert.equal(bom.lines.length, 2);

    // 4. Create Production Order
    const saveOrderRes = context.productionSaveOrder(adminToken, {
        productSku: 'HAMPER-ROYAL',
        plannedQty: 10,
        branch: 'Hanoi Centre',
        notes: 'Sản xuất đóng gói đợt 1'
    });
    assert.equal(saveOrderRes.success, true);
    assert.ok(saveOrderRes.orderNo);

    // 5. Query Production Orders
    const ordersRes = context.productionGetOrders(adminToken);
    assert.equal(ordersRes.success, true);
    const order = ordersRes.data.find(o => o.orderNo === saveOrderRes.orderNo);
    assert.ok(order);
    assert.equal(order.plannedQty, 10);
    assert.equal(order.lines.length, 2);

    // 6. Complete Production Order -> deduct components and add finished product to WarehouseLog
    const compRes = context.productionCompleteOrder(adminToken, order.orderNo, 10);
    assert.equal(compRes.success, true);
    assert.equal(compRes.finishedQty, 10);

    const whLogSheet = spreadsheet.getSheetByName('WarehouseLog');
    const whRows = whLogSheet.getDataRange().getValues();
    const exportLines = whRows.filter(r => r[1] === 'EXPORT' && String(r[9]).includes(order.orderNo));
    assert.equal(exportLines.length, 2, 'Must create 2 export lines for the 2 BOM components');

    const importLine = whRows.find(r => r[1] === 'IMPORT' && r[2] === 'HAMPER-ROYAL' && String(r[9]).includes(order.orderNo));
    assert.ok(importLine, 'Must create import line for finished hamper product');
    assert.equal(importLine[5], 10, 'Imported quantity must match finishedQty');

    // 7. MRP calculation (Make-to-stock MTS)
    const mrpRes = context.productionCalculateMrp(adminToken, {
        planningMode: 'MTS',
        productSku: 'HAMPER-ROYAL',
        forecastQty: 20
    });
    assert.equal(mrpRes.success, true);
    assert.equal(mrpRes.productSku, 'HAMPER-ROYAL');
    assert.equal(mrpRes.materials.length, 2);
    assert.ok(mrpRes.materials[0].grossRequired > 0);

    // 8. Delete BOM
    const delRes = context.productionDeleteBom(adminToken, bom.bomCode);
    assert.equal(delRes.success, true);
});

test('Tax backend: Treasury items catalog, Declarations, Payments, VAT Output calculation, and live MST lookup', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    context.setupTaxBackend(adminToken);
    const taxDeclarationsSheet = spreadsheet.getSheetByName('TaxDeclarations');
    const taxPaymentsSheet = spreadsheet.getSheetByName('TaxPayments');
    taxDeclarationsSheet.values[0] = taxDeclarationsSheet.values[0].slice().reverse();
    taxPaymentsSheet.values[0] = taxPaymentsSheet.values[0].slice().reverse();
    const vatInvoices = spreadsheet.insertSheet('VatInvoices');
    vatInvoices.appendRow([
        'InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'OrderType', 'BuyerType',
        'CustomerName', 'CompanyName', 'TaxCode', 'Address', 'Email', 'Phone',
        'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount', 'Status'
    ]);
    vatInvoices.appendRow([
        'INV-VAT-001', 'AA/26E', '2026-02-10', 'SO-001', 'B2B', 'COMPANY',
        'Khách hàng ERP', 'Khách hàng ERP', '0100100100', 'Hà Nội', '', '',
        10000000, '8%', 800000, 10800000, 'COMPLETED'
    ]);
    const purchaseOrders = spreadsheet.insertSheet('PurchaseOrders');
    purchaseOrders.appendRow([
        'InvoiceNumber', 'InvoiceSeries', 'InvoiceDate', 'VendorName', 'VendorTaxId',
        'Subtotal', 'TotalVat', 'GrandTotal', 'Status', 'InvoiceProviderStatus'
    ]);
    purchaseOrders.appendRow([
        'PO-VAT-001', 'BB/26E', '2026-02-12', 'Nhà cung cấp ERP', '0300123456',
        5000000, 400000, 5400000, 'COMPLETED', 'ISSUED'
    ]);

    // Foundation-only test data: reconcile VAT input classification and carry-forward explicitly
    const classifyInput = context.taxSaveVatInputClassification({
        purchaseOrderId: 'PO-VAT-001',
        invoiceNumber: 'PO-VAT-001',
        invoiceSeries: 'BB/26E',
        invoiceDate: '2026-02-12',
        vendorTaxId: '0300123456',
        supplierName: 'Nhà cung cấp ERP',
        subtotal: 5000000,
        taxRate: '8%',
        taxAmount: 400000,
        deductibleTaxAmount: 400000,
        deductibleStatus: 'DEDUCTIBLE',
        debitAccount: '156',
        creditAccount: '331',
        reconciled: true
    }, adminToken);
    assert.equal(classifyInput.success, true);
    const carryForward = context.taxSaveVatCarryForward({
        fiscalYear: 2026,
        period: 'Q1',
        branch: 'ALL',
        closingCredit: 100000,
        closingDebit: 0,
        reconciled: true,
        sourceReference: 'Test reconciliation only'
    }, adminToken);
    assert.equal(carryForward.success, true);

    // 1. Treasury items catalog (Circular 324 & Circular 80)
    const itemsRes = context.taxGetTreasuryItems();
    assert.equal(itemsRes.success, true);
    assert.ok(itemsRes.data.some(t => t.code === '1701'));
    assert.ok(itemsRes.data.some(t => t.code === '1052'));
    assert.ok(itemsRes.data.some(t => t.code === '1001'));
    assert.ok(itemsRes.data.some(t => t.code === '2862'));

    // 2. Save Tax Declaration
    const saveDecl = context.taxSaveDeclaration(adminToken, {
        taxType: 'GTGT',
        period: 'Q1-2026',
        year: 2026,
        revenue8: 100000000,
        tax8: 8000000,
        totalTaxPayable: 8000000,
        notes: 'Tờ khai thuế GTGT Q1/2026 theo TT80'
    });
    assert.equal(saveDecl.success, true);
    assert.equal(saveDecl.code, 'DRAFT_INCOMPLETE');
    assert.ok(saveDecl.declarationCode);
    const declarationHeaders = taxDeclarationsSheet.getDataRange().getValues()[0];
    const savedDeclaration = taxDeclarationsSheet.getDataRange().getValues()[1];
    const declarationValue = name => savedDeclaration[declarationHeaders.indexOf(name)];
    assert.equal(declarationValue('Status'), 'DRAFT');
    assert.equal(declarationValue('Revenue8'), 10000000, 'declaration values must be recalculated from ERP invoices');
    assert.equal(declarationValue('Tax8'), 800000, 'declaration values must not trust totals sent by the client');

    const vatDeclaration = context.taxGetVatDeclarationData('Q1', 2026, adminToken);
    assert.equal(vatDeclaration.success, true);
    assert.equal(vatDeclaration.data.meta.completeness, 'INCOMPLETE');
    assert.equal(vatDeclaration.data.summary.taxCreditBroughtForward, 100000);
    assert.equal(vatDeclaration.data.summary.deductibleTaxInput, 400000);

    // 3. Get Declarations
    const declsRes = context.taxGetDeclarations(adminToken);
    assert.equal(declsRes.success, true);
    assert.ok(declsRes.data.some(d => d.period === 'Q1-2026'));

    // 4. Save Tax Payment
    const savePay = context.taxSavePayment(adminToken, {
        paymentCode: 'GNT-TEST-001',
        treasuryItemCode: '1701',
        period: 'Q1-2026',
        amount: 8000000,
        referenceNo: 'GNT-20260120-01',
        notes: 'Nộp thuế GTGT vào KBNN Hoàn Kiếm'
    });
    assert.equal(savePay.success, true);
    const paymentHeaders = taxPaymentsSheet.getDataRange().getValues()[0];
    const originalPayment = taxPaymentsSheet.getDataRange().getValues()[1];
    const originalCreatedBy = originalPayment[paymentHeaders.indexOf('CreatedBy')];
    const originalCreatedAt = originalPayment[paymentHeaders.indexOf('CreatedAt')];
    const updatedPay = context.taxSavePayment(adminToken, {
        paymentCode: 'GNT-TEST-001',
        treasuryItemCode: '1701',
        period: 'Q1-2026',
        amount: 8000000,
        referenceNo: 'GNT-20260120-01',
        notes: 'Cập nhật ghi chú'
    });
    assert.equal(updatedPay.success, true);
    const updatedPayment = taxPaymentsSheet.getDataRange().getValues()[1];
    assert.equal(updatedPayment[paymentHeaders.indexOf('CreatedBy')], originalCreatedBy, 'upsert must preserve original creator');
    assert.equal(updatedPayment[paymentHeaders.indexOf('CreatedAt')], originalCreatedAt, 'upsert must preserve original creation time');

    // 5. Get Payments
    const paysRes = context.taxGetPayments(adminToken);
    assert.equal(paysRes.success, true);
    assert.ok(paysRes.data.some(p => p.treasuryItemCode === '1701' && p.amount === 8000000));

    const outputLedger = context.taxGetVatInvoicesLedger('ALL', 2026, 'OUTPUT', adminToken);
    assert.equal(outputLedger.success, true);
    assert.equal(outputLedger.data.meta.completeness, 'READY');
    assert.equal(outputLedger.data.invoices[0].rate, '8%');
    const inputLedger = context.taxGetVatInvoicesLedger('ALL', 2026, 'INPUT', adminToken);
    assert.equal(inputLedger.success, true);
    assert.equal(inputLedger.data.meta.completeness, 'READY');

    // 6. Live Partner MST lookup from Partners sheet
    const taxLookupFound = context.taxLookupCompanyByMst(adminToken, '0100100100');
    assert.equal(taxLookupFound.success, true);
    assert.equal(taxLookupFound.found, true);
    assert.equal(taxLookupFound.name, 'Khách Sạn Metropole Hanoi');

    const taxLookupNotFound = context.taxLookupCompanyByMst(adminToken, '9999999999');
    assert.equal(taxLookupNotFound.success, true);
    assert.equal(taxLookupNotFound.found, false, 'Unknown tax code must not return fake company name');

    // 7. Compute Output VAT breakdown
    const vatCalc = context.taxComputeOutputVat(adminToken, 'ALL');
    assert.equal(vatCalc.success, true);
    assert.ok(vatCalc.tongDoanhThu >= 0);
});

test('System backend: Dynamic configuration, central audit trail, and snapshot backup', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    context.setupSystemBackend(adminToken);
    context.setupErpMasterSheets(adminToken);

    // 1. Dynamic configuration
    const saveCfg = context.systemSaveConfig(adminToken, 'VAT_DEFAULT_RATE', '8%', 'Thuế', 'Thuế GTGT áp dụng mặc định');
    assert.equal(saveCfg.success, true);

    const getCfgs = context.systemGetConfigs(adminToken);
    assert.equal(getCfgs.success, true);
    assert.equal(getCfgs.configs['VAT_DEFAULT_RATE'], '8%');

    // 2. Audit Trail
    const saveLog = context.systemRecordAuditLog(adminToken, {
        module: 'PRODUCTION',
        action: 'COMPLETE_ORDER',
        details: 'Hoàn thành lệnh sản xuất LSX-001',
        level: 'INFO'
    });
    assert.equal(saveLog.success, true);

    const getLogs = context.systemGetAuditLogs(adminToken);
    assert.equal(getLogs.success, true);
    assert.ok(getLogs.data.some(l => l.module === 'PRODUCTION'));

    // 3. Backup Snapshot
    const backupRes = context.systemCreateBackup(adminToken, 'Bản sao lưu kiểm thử');
    assert.equal(backupRes.success, true);
    assert.ok(backupRes.backupId);
    assert.ok(backupRes.copyId);
    assert.ok(backupRes.fileUrl);
    assert.notEqual(backupRes.fileUrl, spreadsheet.getUrl());

    const backupsList = context.systemGetBackups(adminToken);
    assert.equal(backupsList.success, true);
    assert.ok(backupsList.data.some(b => b.backupId === backupRes.backupId));

    const preflight = context.systemRunGoLivePreflight(2026, adminToken);
    assert.equal(preflight.success, true);
    assert.equal(preflight.code, 'GO_LIVE_BLOCKED');
    assert.equal(preflight.data.ready, false);
    assert.ok(preflight.data.checks.some(check => check.id === 'SCHEMA_HEADERS'));
    assert.ok(preflight.data.checks.some(check => check.id === 'OPENING_BALANCES'));

    if (typeof context.partnersEnsureSheet_ === 'function') {
        assert.ok(context.partnersEnsureSheet_(true));
    }
    const partnersSheet = spreadsheet.getSheetByName('Partners');
    assert.ok(partnersSheet, 'Partners sheet must exist');
    partnersSheet.getRange(1, 1, 1, 22).setValues([[
        'SchemaVersion', 'PartnerCode', 'PartnerName', 'PartnerType', 'PartnerGroup',
        'TaxId', 'ContactPerson', 'Phone', 'Email', 'Address', 'City',
        'BankAccount', 'BankName', 'PaymentTerms', 'CreditLimit', 'DebtTermDays',
        'AccountCode', 'Status', 'Note', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ]]);
    const prodSheet = spreadsheet.getSheetByName('Query result');
    prodSheet.getRange(1, 1, 1, 15).setValues([[
        'Product ID', 'Product Name', 'Inventory Unit Id', 'Product Barcode',
        'Sales Tax Group Id', 'Hanoi Sales Price', 'Hanoi Sales Price Exclude Vat',
        'Hcm Sales Price', 'Hcm Sales Price Exclude Vat', 'Purchasing Status',
        'Purchase Unit Id', 'Category Name', 'Brand Name', 'Vendor ID', 'Vendor Name'
    ]]);
    const whCfgSheet = spreadsheet.getSheetByName('Config_Warehouse');
    whCfgSheet.getRange(1, 1, 1, 4).setValues([['Details Store', 'Dept', 'Warehouse', 'Site']]);
    assert.equal(context.setupAccountingBackend(adminToken).success, true);
    assert.equal(context.setupTaxBackend(adminToken).success, true);
    assert.equal(context.taxSaveVatCarryForward({
        fiscalYear: 2026,
        period: 'Q1',
        branch: 'ALL',
        closingCredit: 0,
        closingDebit: 0,
        reconciled: true,
        sourceReference: 'Test go-live reconciliation only'
    }, adminToken).success, true);

    const requiredAccounts = ['111', '112', '131', '133', '156', '211', '331', '3331', '411', '421', '511', '632', '641', '642'];
    requiredAccounts.forEach(code => {
        const mapping = context.accountingSaveAccountMapping({
            accountCode: code,
            accountName: 'Tài khoản go-live ' + code,
            normalSide: ['112', '131', '156', '211', '3331', '641', '642', '632'].includes(code) ? 'DEBIT' : 'CREDIT',
            openingBalanceRequired: true,
            active: true
        }, adminToken);
        assert.equal(mapping.success, true, mapping.message);

        const opening = context.accountingSaveOpeningBalance({
            fiscalYear: 2026,
            branch: 'ALL',
            accountCode: code,
            openingDebit: 0,
            openingCredit: 0,
            reconciled: true,
            sourceReference: 'Test go-live reconciliation only'
        }, adminToken);
        assert.equal(opening.success, true, opening.message);
    });

    const headerPartnersSheet = spreadsheet.getSheetByName('Partners');
    if (headerPartnersSheet && headerPartnersSheet.getLastColumn() > 0) {
        headerPartnersSheet.getRange(1, 1).setValue('WRONG_PARTNER_HEADER');
        const headerInspection = context.systemInspectSchemaHeaders(adminToken);
        assert.equal(headerInspection.success, true);
        assert.ok(headerInspection.data.mismatches.some(item => item.sheet === 'Partners'));
        context.systemRepairEmptySchemaHeaders(adminToken);
        assert.equal(headerPartnersSheet.getRange(1, 1).getValue(), 'WRONG_PARTNER_HEADER');
        const partnersHeaders = [
            'SchemaVersion', 'PartnerCode', 'PartnerName', 'PartnerType', 'PartnerGroup',
            'TaxId', 'ContactPerson', 'Phone', 'Email', 'Address', 'City',
            'BankAccount', 'BankName', 'PaymentTerms', 'CreditLimit', 'DebtTermDays',
            'AccountCode', 'Status', 'Note', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
        ];
        headerPartnersSheet.getRange(1, 1, 1, partnersHeaders.length)
            .setValues([partnersHeaders]);
    }

    assert.equal(context.systemCreateBackup(adminToken, 'Backup sau nhập số dư').success, true);
    const readyPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    assert.equal(readyPreflight.success, true);
    assert.equal(readyPreflight.code, 'GO_LIVE_READY', JSON.stringify(readyPreflight.data));
    assert.equal(readyPreflight.data.ready, true);

    const unbalanced = context.accountingSaveOpeningBalance({
        fiscalYear: 2026,
        branch: 'ALL',
        accountCode: '111',
        openingDebit: 100,
        openingCredit: 0,
        reconciled: true,
        sourceReference: 'Unbalanced test'
    }, adminToken);
    assert.equal(unbalanced.success, true);
    const blockedPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    const openingCheck = blockedPreflight.data.checks.find(check => check.id === 'OPENING_BALANCES');
    assert.equal(openingCheck.status, 'BLOCKED');
    assert.equal(openingCheck.details.openingDebitTotal, 100);
    assert.equal(openingCheck.details.openingCreditTotal, 0);
    assert.equal(openingCheck.details.balanced, false);

    assert.equal(context.accountingSaveOpeningBalance({
        fiscalYear: 2026,
        branch: 'ALL',
        accountCode: '111',
        openingDebit: 0,
        openingCredit: 0,
        reconciled: true,
        sourceReference: 'Restored test'
    }, adminToken).success, true);

    const purchaseSheet = spreadsheet.getSheetByName('PurchaseOrders');
    if (purchaseSheet) {
        purchaseSheet.appendRow([
            1, 'old-id', 'PO-OLD', 'ALL', '', '', '', '', '', '', '', '', '',
            new Date(2025, 0, 15), '', '', '', '', '', '', '', '', 'INV-OLD',
            new Date(2025, 0, 16), '', '', '', '', '', '', '', '', '', '', '',
            '', '', '', '', '', '', '', '', '', ''
        ]);
        const oldYearPreflight = context.systemRunGoLivePreflight(2026, adminToken);
        assert.equal(oldYearPreflight.data.checks.find(check => check.id === 'PURCHASE_INVOICE_PROVIDER').status, 'READY');
        assert.equal(context.systemSavePurchaseInvoiceProviderStatus('INV-OLD', 'ISSUED', '2025-01-16', adminToken).success, true);
    }

    // 4. Store Configs
    const storeCfgs = context.systemGetStoreConfigs(adminToken);
    assert.equal(storeCfgs.success, true);
    assert.ok(Array.isArray(storeCfgs.data));
});

test('Go-live preflight on production-like legacy workbook', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    // Production D365 Query result headers (64 columns)
    const prodSheet = spreadsheet.getSheetByName('Query result');
    prodSheet.values = [[
        'Data System Name', 'Product ID', 'Product Name', 'Product Name Price Tag',
        'Product Name Vi E Invoice', 'Product Name Vi Price Tag', 'Product Group ID', 'Brand ID',
        'Brand Name', 'Inventory Unit Id', 'Purchase Currency Id', 'Purchase Unit Id',
        'Purchase Tax Group Id', 'Sales Tax Group Id', 'Hanoi Sales Price',
        'Hanoi Sales Price Exclude Vat', 'Hanoi Sales Currency Id', 'Hanoi Sales Price Quantity',
        'Hanoi Sales Unit Id', 'Hcm Sales Price', 'Hcm Sales Price Exclude Vat',
        'Hcm Sales Currency Id', 'Hcm Sales Price Quantity', 'Hcm Sales Unit ID',
        'Category ID', 'Product Tracking Dimension Group ID', 'Category Name',
        'Category Name Level 1', 'Category Name Level 2', 'Category Name Level 3',
        'Category Name Level 4', 'Category Name Level 5', 'Category Name Level 6',
        'Category Name Level 7', 'Category Name Level 8', 'Category Name Level 9',
        'Net Weight', 'Vendor ID', 'Vendor Name', 'Vendor Group ID', 'Vendor Group Name',
        'Approved Vendor Check Method', 'Shelf Life', 'Guarantee Shelf Life',
        'Origin Country Region ID', 'Product Barcode', 'Purchasing Status',
        'Upc Supplier', 'Upc Cat Lai', 'Charges Import Tax', 'Local Or Foreign',
        'Is Consignment Product', 'Is Wholesales', 'Regional', 'National',
        'Is On Hold For Purchase Transaction', 'Is On Hold For Sales Transaction',
        'Is On Hold For Inventory', 'Is Scale Product', 'Is Blocked On Pos',
        'AGM Product Type', 'Created Date', 'Harmonized Tariff Schedule Code', 'Is On Ecommerce'
    ]];

    // Legacy 8-column Config_Warehouse
    const whCfg = spreadsheet.getSheetByName('Config_Warehouse');
    whCfg.getRange(1, 1, 1, 8).setValues([[
        'Details Store', 'Dept', 'Warehouse', 'Site', 'Details', 'Reason Code', 'Warehouse_Retail', 'Festive Warehouse'
    ]]);

    // BOM_Config + Festive Warehouse
    const bomCfg = spreadsheet.insertSheet('BOM_Config');
    bomCfg.appendRow(['ParentCode', 'ChildCode', 'Quantity', 'Festive Warehouse']);

    // Legacy 7-column StoreConfigs
    const storeCfg = spreadsheet.insertSheet('StoreConfigs');
    storeCfg.appendRow(['Username', 'CompanyName', 'Address', 'BranchName', 'MST', 'Hotline', 'FooterText']);
    storeCfg.appendRow(['RGSTBP', 'Annam Gourmet', '51 Xuan Dieu', 'Hanoi Centre', '0101234567', '02437180000', 'Thank you']);

    const storeRes = context.systemGetStoreConfigs(adminToken);
    assert.equal(storeRes.success, true);
    assert.equal(storeRes.data[0].storeCode, 'RGSTBP');
    assert.equal(storeRes.data[0].storeName, 'Hanoi Centre');
    assert.equal(storeRes.data[0].taxCode, '0101234567');

    // Legacy VatInvoices with 10% row and odd rate row
    const legacyVat = spreadsheet.insertSheet('VatInvoices');
    legacyVat.appendRow([
        'SchemaVersion', 'InvoiceId', 'InvoiceNumber', 'InvoiceSeries', 'IssueDate',
        'CustomerTaxId', 'CustomerName', 'Subtotal', 'VatAmount', 'GrandTotal', 'Status', 'CreatedAt'
    ]);
    legacyVat.appendRow([1, 'EINV-1', '0000101', '1C26TAA', '2026-03-10', '0109998887', 'Công ty ABC', 1000000, 100000, 1100000, 'ISSUED', '2026-03-10T10:00:00Z']);
    legacyVat.appendRow([1, 'EINV-2', '0000102', '1C26TAA', '2026-03-11', '', 'Khách lẻ', 1000000, 70000, 1070000, 'ISSUED', '2026-03-11T10:00:00Z']);

    // Legacy PurchaseOrders missing InvoiceProviderStatus
    const expectedPoHeaders = vm.runInContext('PURCHASE_SHEETS_.orders.headers', context).slice();
    const providerIdx = expectedPoHeaders.indexOf('InvoiceProviderStatus');
    const legacyPoHeaders = expectedPoHeaders.filter(h => h !== 'InvoiceProviderStatus');
    const poSheet = spreadsheet.insertSheet('PurchaseOrders');
    poSheet.appendRow(legacyPoHeaders);
    const makePoRow = (poId, poNum, vendorTax, invNo) => {
        const row = Array(legacyPoHeaders.length).fill('');
        row[legacyPoHeaders.indexOf('SchemaVersion')] = 1;
        row[legacyPoHeaders.indexOf('Id')] = poId;
        row[legacyPoHeaders.indexOf('OrderNumber')] = poNum;
        row[legacyPoHeaders.indexOf('VendorTaxId')] = vendorTax;
        row[legacyPoHeaders.indexOf('InvoiceNumber')] = invNo;
        row[legacyPoHeaders.indexOf('InvoiceDate')] = new Date(2026, 2, 10);
        row[legacyPoHeaders.indexOf('GrandTotal')] = 550000;
        return row;
    };
    poSheet.appendRow(makePoRow('po-1', 'PO-1', '0100000001', 'INV-DUP-1'));
    poSheet.appendRow(makePoRow('po-2', 'PO-2', '0100000002', 'INV-DUP-1'));

    // 1. Preflight checks: production-aligned legacy sheets are not flagged as SCHEMA_HEADERS mismatches
    const initialPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    assert.equal(initialPreflight.success, true);
    const schemaCheck = initialPreflight.data.checks.find(c => c.id === 'SCHEMA_HEADERS');
    const mismatchSheets = (schemaCheck.details.mismatches || []).map(m => m.sheet);
    assert.equal(mismatchSheets.includes('Query result'), false);
    assert.equal(mismatchSheets.includes('Config_Warehouse'), false);
    assert.equal(mismatchSheets.includes('BOM_Config'), false);
    assert.equal(mismatchSheets.includes('StoreConfigs'), false);
    assert.equal(mismatchSheets.includes('VatInvoices'), true);

    const poCheck = initialPreflight.data.checks.find(c => c.id === 'PURCHASE_INVOICE_PROVIDER');
    assert.equal(poCheck.status, 'BLOCKED');
    assert.deepEqual(Array.from(poCheck.details.missingColumns), ['InvoiceProviderStatus']);
    const initialBackupCheck = initialPreflight.data.checks.find(c => c.id === 'BACKUP_ROLLBACK');
    assert.equal(initialBackupCheck.details.hasRecentBackup24h, false);

    // 2. Migrations require a recent backup first
    assert.equal(context.systemMigrateLegacyVatInvoices(adminToken).code, 'BACKUP_REQUIRED');
    assert.equal(context.systemRepairPurchaseOrderColumns(adminToken).code, 'BACKUP_REQUIRED');

    // 3. Create backup, then run migrations
    assert.equal(context.systemCreateBackup(adminToken, 'Pre-migration backup').success, true);
    const postBackupPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    assert.equal(postBackupPreflight.data.checks.find(c => c.id === 'BACKUP_ROLLBACK').details.hasRecentBackup24h, true);

    const vatMig = context.systemMigrateLegacyVatInvoices(adminToken);
    assert.equal(vatMig.success, true, vatMig.message);
    assert.equal(vatMig.data.migratedRows, 2);
    assert.ok(spreadsheet.getSheetByName(vatMig.data.legacySheetName));
    assert.deepEqual(Array.from(vatMig.data.reviewRows), ['0000102']);
    assert.ok(Array.from(vatMig.data.unmappedLegacyHeaders).includes('SchemaVersion'));

    const migratedVatSheet = spreadsheet.getSheetByName('VatInvoices');
    const vatValues = migratedVatSheet.getDataRange().getValues();
    assert.equal(vatValues[0][0], 'InvoiceNo');
    assert.equal(vatValues[1][0], '0000101');
    assert.equal(vatValues[1][vatValues[0].indexOf('TaxRate')], 10);
    assert.equal(vatValues[1][vatValues[0].indexOf('BuyerType')], 'COMPANY');
    assert.equal(vatValues[2][vatValues[0].indexOf('TaxRate')], '');
    assert.equal(vatValues[2][vatValues[0].indexOf('BuyerType')], 'INDIVIDUAL');

    const vatNoop = context.systemMigrateLegacyVatInvoices(adminToken);
    assert.equal(vatNoop.success, true);
    assert.equal(vatNoop.noop, true);

    const poRepair = context.systemRepairPurchaseOrderColumns(adminToken);
    assert.equal(poRepair.success, true, poRepair.message);
    assert.deepEqual(Array.from(poRepair.data.insertedHeaders), ['InvoiceProviderStatus']);
    const poValues = poSheet.getDataRange().getValues();
    assert.equal(poValues[0][providerIdx], 'InvoiceProviderStatus');
    assert.equal(poValues[1][providerIdx], '');
    assert.equal(poValues[1][expectedPoHeaders.indexOf('GrandTotal')], 550000);
    // Ensure purchaseEnsureSheets_ no longer throws after column insertion
    context.setupPurchaseBackend(adminToken);
    assert.doesNotThrow(() => context.purchaseEnsureSheets_(false));

    const preInvoiceFixPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    const unresolvedPoCheck = preInvoiceFixPreflight.data.checks.find(c => c.id === 'PURCHASE_INVOICE_PROVIDER');
    assert.equal(unresolvedPoCheck.status, 'BLOCKED');
    assert.ok(Array.isArray(unresolvedPoCheck.details.unresolvedItems));
    assert.equal(unresolvedPoCheck.details.unresolvedItems.length, 2);
    assert.equal(unresolvedPoCheck.details.unresolvedItems[0].invoiceNumber, 'INV-DUP-1');
    assert.equal(unresolvedPoCheck.details.unresolvedItems[0].vendorTaxId, '0100000001');
    assert.equal(unresolvedPoCheck.details.unresolvedItems[0].invoiceDate, '2026-03-10');

    // 4. Disambiguate purchase invoice status by VendorTaxId
    const ambiguousRes = context.systemSavePurchaseInvoiceProviderStatus('INV-DUP-1', 'ISSUED', '2026-03-10', adminToken);
    assert.equal(ambiguousRes.success, false);
    assert.equal(ambiguousRes.code, 'AMBIGUOUS_INVOICE');
    assert.deepEqual(Array.from(ambiguousRes.data.vendorTaxIds).sort(), ['0100000001', '0100000002']);

    const specificRes = context.systemSavePurchaseInvoiceProviderStatus('INV-DUP-1', 'ISSUED', '2026-03-10', adminToken, '0100000001');
    assert.equal(specificRes.success, true);
    assert.equal(specificRes.data.updated, 1);

    // 5. Batch endpoints + stale backup detection
    assert.equal(context.systemRepairEmptySchemaHeaders(adminToken).success, true);
    const requiredAccounts = ['111', '112', '131', '133', '156', '211', '331', '3331', '411', '421', '511', '632', '641', '642'];
    const mappingBatchRes = context.accountingSaveAccountMappingsBatch(requiredAccounts.map(code => ({
        accountCode: code,
        accountName: 'Tài khoản ' + code,
        normalSide: ['331', '3331', '411', '421', '511'].includes(code) ? 'CREDIT' : 'DEBIT',
        active: true
    })), adminToken);
    assert.equal(mappingBatchRes.success, true);

    const unbalancedBatch = context.accountingSaveOpeningBalancesBatch({
        fiscalYear: 2026,
        branch: 'ALL',
        sourceReference: 'QS-2026',
        reconciled: true,
        rows: requiredAccounts.map(code => ({
            accountCode: code,
            openingDebit: code === '111' ? 500000 : 0,
            openingCredit: 0
        }))
    }, adminToken);
    assert.equal(unbalancedBatch.success, false);
    assert.equal(unbalancedBatch.code, 'OPENING_UNBALANCED');
    assert.equal(spreadsheet.getSheetByName('AccountOpeningBalances').getLastRow(), 1);

    // Backdate existing backup slightly so saving balanced opening balances makes it stale
    const bkpSheet = spreadsheet.getSheetByName('DataBackups');
    bkpSheet.getRange(bkpSheet.getLastRow(), 2).setValue(new Date(Date.now() - 5000).toISOString());

    const balancedBatch = context.accountingSaveOpeningBalancesBatch({
        fiscalYear: 2026,
        branch: 'ALL',
        sourceReference: 'QS-2026',
        reconciled: true,
        rows: requiredAccounts.map(code => ({
            accountCode: code,
            openingDebit: code === '111' ? 500000 : 0,
            openingCredit: code === '411' ? 500000 : 0
        }))
    }, adminToken);
    assert.equal(balancedBatch.success, true, balancedBatch.message);

    const foundation = context.accountingGetGoLiveFoundation(2026, adminToken);
    assert.equal(foundation.success, true);
    assert.equal(foundation.data.openingBalances['111'].debit, 500000);
    assert.equal(foundation.data.mappings['411'].normalSide, 'CREDIT');

    const stalePreflight = context.systemRunGoLivePreflight(2026, adminToken);
    const staleBackupCheck = stalePreflight.data.checks.find(c => c.id === 'BACKUP_ROLLBACK');
    assert.equal(staleBackupCheck.status, 'BLOCKED');
    assert.match(staleBackupCheck.message, /Backup cũ hơn/);

    assert.equal(context.systemCreateBackup(adminToken, 'Post-foundation backup').success, true);
    const freshPreflight = context.systemRunGoLivePreflight(2026, adminToken);
    assert.equal(freshPreflight.data.checks.find(c => c.id === 'BACKUP_ROLLBACK').status, 'READY');
});

test('System configuration: ERP and admin backends share and migrate the Config_System schema', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');
    const configSheet = spreadsheet.insertSheet('Config_System');
    configSheet.appendRow(['ConfigKey', 'ConfigValue', 'Group', 'Description', 'UpdatedAt', 'UpdatedBy']);
    configSheet.appendRow(['companyName', 'Legacy Company', 'Company', 'Existing setting', '2026-01-01', 'legacy-admin']);

    context.setupSystemBackend(adminToken);
    assert.equal(context.getSystemConfig().companyName, 'Legacy Company');
    assert.equal(context.systemGetConfigs(adminToken).configs.companyName, 'Legacy Company');

    const savedByErp = context.saveSystemConfig({ companyName: 'Updated Company' }, adminToken);
    assert.equal(savedByErp.success, true);
    assert.equal(context.systemGetConfigs(adminToken).configs.companyName, 'Updated Company');

    const savedByAdmin = context.systemSaveConfig(adminToken, 'vatRate', '5%', 'Operations', 'Default VAT rate');
    assert.equal(savedByAdmin.success, true);
    assert.equal(context.getSystemConfig().vatRate, '5%');

    // Date and numeric cells (as returned by Google Sheets) must be serialized to strings so google.script.run never returns null
    const sysSheet = spreadsheet.getSheetByName('Config_System');
    sysSheet.appendRow(['THONG_TIN_DOANH_NGHIEP', 'estDate', new Date(2011, 8, 26), 'Ngày thành lập', new Date(), '']);
    sysSheet.appendRow(['DAI_DIEN_NGAN_HANG', 'repId', 1095012345, 'Số CCCD', new Date(), '']);
    sysSheet.appendRow(['DAI_DIEN_NGAN_HANG', 'bankAccount', 909123456, 'Số tài khoản', new Date(), '']);

    const sysCfg = context.getSystemConfig();
    assert.equal(sysCfg.estDate, '2011-09-26');
    assert.equal(typeof sysCfg.estDate, 'string');
    assert.equal(sysCfg.repId, '1095012345');
    assert.equal(sysCfg.bankAccount, '909123456');

    const adminConfigs = context.systemGetConfigs(adminToken);
    assert.equal(adminConfigs.configs.estDate, '2011-09-26');
    assert.equal(adminConfigs.configs.repId, '1095012345');
});

test('Retail POS backend additions: transaction query and daily sales reporting', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    // 1. Setup Retail POS Sheets
    const posSetup = context.setupRetailPosSheets(adminToken);
    assert.equal(posSetup.success, true);

    // 2. Query transactions
    const txRes = context.getRetailPosTransactions(adminToken);
    assert.equal(txRes.success, true);
    assert.ok(Array.isArray(txRes.data));

    // 3. Daily sales report
    const dailyRes = context.getRetailPosDailyReport(adminToken);
    assert.equal(dailyRes.success, true);
    assert.ok(dailyRes.data.paymentBreakdown);

    // Provider-issued VAT is persisted only after a real confirmation, without fabricated invoice data
    const vatSheet = spreadsheet.insertSheet('VatInvoices');
    vatSheet.appendRow([
        'InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'OrderType', 'BuyerType',
        'CustomerName', 'CompanyName', 'TaxCode', 'Address', 'Email', 'Phone',
        'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount', 'Status', 'ProviderStatus',
        'SignedDate', 'ProviderReference', 'TaxBreakdownJson', 'CreatedBy', 'CreatedAt'
    ]);
    const posSales = spreadsheet.getSheetByName('RetailPOSSales');
    posSales.appendRow([
        1, 'POS-HN-TEST', '2026-11-22', new Date(), 'HN', 'Kho HN',
        'REG-HN-01', 'cashier', 'Khách ERP', 'COMPLETED', 100000, 0, 8000, 108000,
        'CASH', 'CASH', 'idem-vat-001', 'hash', '', 'PENDING_PROVIDER', ''
    ]);
    const vatConfirm = context.confirmRetailPosVatInvoice({
        saleId: 'POS-HN-TEST',
        invoiceNo: '0001234',
        invoiceSeries: 'AA/26E',
        invoiceDate: '2026-11-22',
        signedDate: '2026-11-22',
        providerReference: 'PROVIDER-TEST-001',
        taxRate: '8%',
        subtotal: 100000,
        taxAmount: 8000,
        totalAmount: 108000,
        taxBreakdown: [
            { taxRate: '8%', subtotal: 100000, taxAmount: 8000 }
        ],
        buyerType: 'BUSINESS',
        customerName: 'Khách ERP',
        companyName: 'Công ty ERP',
        taxCode: '0100100100',
        address: 'Hà Nội',
        email: 'erp@example.com',
        phone: '0240000000'
    }, adminToken);
    assert.equal(vatConfirm.success, true, vatConfirm.message);
    assert.equal(vatSheet.getLastRow(), 2);
    assert.equal(vatSheet.getRange(2, 1).getValue(), '0001234');

    const wh = spreadsheet.getSheetByName('WarehouseLog');
    wh.appendRow([new Date(), 'EXPORT', 'SKU-1', 'Test SKU', 'PCS', 3, 'cashier', 'Kho HN', 'POS-HN-TEST', 'Test', '2026-11-22', 'POSTED', '']);
    wh.appendRow([new Date(), 'IMPORT', 'SKU-2', 'Pending SKU', 'PCS', 2, 'cashier', 'Kho HN', 'PO-PENDING', 'Test pending', '2026-11-22', 'PREPARING', '']);
    assert.equal(context.retailPosAvailableStock_('Kho HN', 'SKU-1', wh), -3);
    const reconciliation = context.warehouseGetReconciliationStatus(adminToken);
    assert.equal(reconciliation.success, true);
    assert.equal(reconciliation.data.completeness, 'INCOMPLETE');
    assert.ok(reconciliation.data.pendingCount >= 1);
});

test('Master setup orchestration: setupErpMasterSheets initializes all modules cleanly', () => {
    const { context, spreadsheet } = createHarness();
    const adminToken = session(context, 'admin');

    const masterSetup = context.setupErpMasterSheets(adminToken);
    assert.equal(masterSetup.success, true);
    assert.ok(masterSetup.results.sales);
    assert.ok(masterSetup.results.purchase);
    assert.ok(masterSetup.results.warehouse);
    assert.ok(masterSetup.results.accounting);
    assert.ok(masterSetup.results.reports);
    assert.ok(masterSetup.results.pos);
    assert.ok(masterSetup.results.production);
    assert.ok(masterSetup.results.tax);
    assert.ok(masterSetup.results.system);
    assert.ok(masterSetup.results.schemas);
});

test('Client module scripts (Settings, POS, Warehouse) parse cleanly with zero fake mock arrays', () => {
    const settingsHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_settings.html'), 'utf8');
    const posHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_retail_pos.html'), 'utf8');
    const whHtml = fs.readFileSync(path.join(__dirname, '..', 'js_module_warehouse.html'), 'utf8');

    function extractScript(html) {
        const match = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
        return match ? match[1] : '';
    }

    const settingsScript = extractScript(settingsHtml);
    const posScript = extractScript(posHtml);
    const whScript = extractScript(whHtml);
    const settingsModal = fs.readFileSync(path.join(__dirname, '..', 'modal_settings.html'), 'utf8');

    assert.doesNotThrow(() => new Function(settingsScript), 'Settings script should parse cleanly');
    assert.ok(settingsScript.includes('function runGoLivePreflight'), 'Settings JS must expose go-live preflight');
    assert.ok(settingsScript.includes('function openGoLiveOnboardingWizard'), 'Settings JS must expose go-live onboarding wizard');
    assert.ok(settingsScript.includes('Dư Nợ đầu kỳ'), 'Opening balance modal must label debit column clearly');
    assert.ok(settingsScript.includes('Dư Có đầu kỳ'), 'Opening balance modal must label credit column clearly');
    assert.ok(settingsScript.includes('Chỉ tiêu [21]'), 'VAT carry-forward modal must explain indicator [21]');
    assert.ok(settingsScript.includes('applyGoLiveNewBusinessOpening'), 'Opening balance modal must include new-business helper');
    assert.ok(settingsScript.includes('missingColumns'), 'Purchase invoice remediation must handle missing columns');
    assert.ok(settingsModal.includes('id="goLivePreflightStatus"'), 'Settings modal must expose go-live preflight status');
    assert.ok(settingsModal.includes('id="btnOpenGoLiveWizard"'), 'Settings modal must expose onboarding wizard button');
    assert.ok(settingsModal.includes('openGoLiveOnboardingWizard()'), 'Settings modal must invoke onboarding wizard');
    assert.doesNotThrow(() => new Function(posScript), 'POS script should parse cleanly');
    assert.doesNotThrow(() => new Function(whScript), 'Warehouse script should parse cleanly');

    // Confirm mock demo objects are eliminated
    assert.ok(!settingsScript.includes("initSampleAuditLogsIfEmpty"), 'initSampleAuditLogsIfEmpty must be eliminated');
    assert.ok(!posScript.includes("ENT_SAMPLE_DIR"), 'ENT_SAMPLE_DIR must be eliminated');
    assert.ok(!whScript.includes("Đóng gói combo chưa được kết nối"), 'Warehouse hamper stub must be replaced by real production logic');
});

test('Festive analytics reports authorized stock, sold revenue, Hamper shortages, and sales-based min/max', () => {
    const { context, spreadsheet } = createHarness();
    const token = session(context, 'admin');
    const config = spreadsheet.getSheetByName('Config_Warehouse');
    config.getRange(1, 5).setValue('Festive Warehouse');
    config.getRange(2, 5).setValue('HAN_FESTIVE');
    config.appendRow(['HCMC Store', 'RGSHN', 'HCMC Warehouse', 'HCM', 'HCM_FESTIVE']);
    spreadsheet.addUser('festive_branch_user', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');

    context.getSimpleInventoryFromLog = (_token, warehouse) => {
        assert.ok(['HAN_FESTIVE', 'HCM_FESTIVE'].includes(warehouse));
        if (warehouse === 'HCM_FESTIVE') return [];
        return [
            { code: 'P1', name: 'Popular product', unit: 'box', qty: 5 },
            { code: 'P2', name: 'Legacy product', unit: 'box', qty: 2 },
            { code: 'CHILD', name: 'Hamper component', unit: 'piece', qty: 4 }
        ];
    };
    context.getFestiveBOMList = (_token, warehouse) => {
        assert.ok(['HAN_FESTIVE', 'HCM_FESTIVE'].includes(warehouse));
        if (warehouse === 'HCM_FESTIVE') return [];
        return [{ parent: 'GIFT', child: 'CHILD', qty: 3, festiveWarehouse: warehouse }];
    };

    const orders = context.getFestiveOrdersSheet_();
    const appendOrder = (number, date, status, item, amount, available, notes) => {
        orders.appendRow([
            number, date, `Customer ${number}`, '', 'HAN_FESTIVE', 1, 0,
            available ? 'AVAILABLE' : 'SHORTAGE', status, JSON.stringify([item]), notes || '',
            '', '', '', '', amount === null ? '' : amount, 0, amount === null ? '' : amount,
            amount === null ? '' : amount
        ]);
    };
    appendOrder('SO-SOLD-1', '2026-11-02', 'DEDUCTED', { code: 'P1', name: 'Popular product', qty: 6 }, 500, true);
    appendOrder('SO-SOLD-2', '2026-11-03', 'DEDUCTED', { code: 'P2', name: 'Legacy product', qty: 1 }, null, true);
    appendOrder('SO-SOLD-HAMPER', '2026-11-03', 'DEDUCTED', { code: 'GIFT', name: 'Gift set', qty: 1 }, 400, true);
    appendOrder('SO-RESERVED', '2026-11-01', 'RESERVED', { code: 'P1', name: 'Popular product', qty: 1 }, 100, true);
    appendOrder('SO-SHORT', '2026-11-03', 'UNALLOCATED', { code: 'GIFT', name: 'Gift set', qty: 2 }, 200, false);

    const report = context.getFestiveWarehouseAnalytics(token, 'ALL', '2026-11-01', '2026-11-03', 7);
    assert.equal(report.success, true, report.message);
    assert.equal(report.summary.soldOrderCount, 3);
    assert.equal(report.summary.totalRevenue, 900);
    assert.equal(report.summary.ordersWithoutAmount, 1);
    assert.equal(report.summary.shortageOrderCount, 1);
    assert.equal(report.stock.find(item => item.code === 'P1').onHand, 5);
    assert.equal(report.revenueByWarehouse[0].revenue, 900);
    assert.equal(report.shortageOrders[0].shortages[0].code, 'CHILD');
    assert.equal(report.shortageOrders[0].shortages[0].quantity, 2);
    assert.equal(report.replenishment[0].quantity, 2);
    const popular = report.minMax.find(item => item.code === 'P1');
    assert.equal(popular.minimum, 14);
    assert.equal(popular.maximum, 28);
    assert.equal(popular.available, 4);
    assert.equal(popular.suggestedOrderQuantity, 24);
    assert.equal(report.topProducts[0].code, 'P1');
    assert.equal(report.topProducts[0].soldQuantity, 6);
    assert.ok(report.topProducts.some(item => item.code === 'GIFT' && item.soldQuantity === 1));

    const originalInventoryLoader = context.getSimpleInventoryFromLog;
    context.getSimpleInventoryFromLog = () => {
        throw new Error('Revenue report should not load inventory.');
    };
    const revenueReport = context.getFestiveWarehouseAnalytics(token, 'ALL', '2026-11-01', '2026-11-03', 7, 'REVENUE');
    assert.equal(revenueReport.success, true, revenueReport.message);
    assert.equal(revenueReport.reportType, 'REVENUE');
    assert.ok(Array.isArray(revenueReport.revenueByWarehouse));
    assert.equal(Object.hasOwn(revenueReport, 'stock'), false);
    assert.equal(Object.hasOwn(revenueReport, 'topProducts'), false);
    assert.equal(Object.hasOwn(revenueReport, 'summary'), false);
    context.getSimpleInventoryFromLog = originalInventoryLoader;

    const hamperRevenueReport = context.getFestiveWarehouseAnalytics(
        token, 'ALL', '2026-11-01', '2026-11-03', 7, 'HAMPER_REVENUE_STATUS'
    );
    assert.equal(hamperRevenueReport.success, true, hamperRevenueReport.message);
    assert.equal(hamperRevenueReport.reportType, 'HAMPER_REVENUE_STATUS');
    assert.equal(hamperRevenueReport.hamperRevenueByStatus.summary.totalOrders, 5);
    assert.deepEqual(
        Array.from(hamperRevenueReport.hamperRevenueByStatus.detailedOrders, order => order.orderNumber).sort(),
        ['SO-RESERVED', 'SO-SHORT', 'SO-SOLD-1', 'SO-SOLD-2', 'SO-SOLD-HAMPER'].sort()
    );
    assert.equal(hamperRevenueReport.hamperRevenueByStatus.summary.totalRevenue, 1200);
    assert.ok(Array.isArray(hamperRevenueReport.authorizedWarehouses));
    assert.ok(hamperRevenueReport.authorizedWarehouses.some(warehouse => warehouse.code === 'HAN_FESTIVE'));
    const soldOrderDetails = hamperRevenueReport.hamperRevenueByStatus.detailedOrders.find(order => order.orderNumber === 'SO-SOLD-1');
    assert.equal(soldOrderDetails.items[0].code, 'P1');
    assert.equal(soldOrderDetails.items[0].qty, 6);
    assert.equal(Object.hasOwn(hamperRevenueReport, 'revenueByWarehouse'), false);

    const inventoryReport = context.getFestiveWarehouseAnalytics(token, 'ALL', '2026-11-01', '2026-11-03', 7, 'INVENTORY');
    assert.equal(inventoryReport.success, true, inventoryReport.message);
    assert.equal(inventoryReport.reportType, 'INVENTORY');
    assert.ok(Array.isArray(inventoryReport.stock));
    assert.equal(Object.hasOwn(inventoryReport, 'revenueByWarehouse'), false);

    const invalidDates = context.getFestiveWarehouseAnalytics(token, 'ALL', '2026-02-31', '2026-03-01', 7);
    assert.equal(invalidDates.success, false);
    assert.equal(invalidDates.code, 'VALIDATION');

    const restrictedToken = session(context, 'festive_branch_user');
    const restrictedReport = context.getFestiveWarehouseAnalytics(
        restrictedToken, 'ALL', '2026-11-01', '2026-11-03', 7, 'HAMPER_REVENUE_STATUS'
    );
    assert.equal(restrictedReport.success, true, restrictedReport.message);
    assert.deepEqual(
        Array.from(restrictedReport.authorizedWarehouses, warehouse => warehouse.code),
        ['HAN_FESTIVE']
    );
    assert.ok(
        restrictedReport.hamperRevenueByStatus.detailedOrders.every(order => order.warehouse === 'HAN_FESTIVE')
    );
    const unauthorized = context.getFestiveWarehouseAnalytics(restrictedToken, 'HCM_FESTIVE', '2026-11-01', '2026-11-03', 7);
    assert.equal(unauthorized.success, false);
    assert.match(unauthorized.message, /Không có quyền thao tác/);
});

test('getFestiveOrders deduplicates duplicate SO numbers and saveFestiveHamperOrder with isNew prevents duplicate SO-000001 and rounds amounts', () => {
    const { context: dedupeCtx, spreadsheet: dedupeSs } = createHarness();
    const cfg = dedupeSs.getSheetByName('Config_Warehouse');
    cfg.getRange(1, 1, 1, 5).setValues([['Store Name', 'Dept', 'Warehouse', 'Site', 'Festive Warehouse']]);
    cfg.getRange(2, 5).setValue('HANATBP_FESTIVE');
    dedupeSs.addUser('hana_user', 'warehouse', 'RGSTBP', 'active', 'RGSTBP');
    const hanaToken = session(dedupeCtx, 'hana_user');

    const ordersSheet = dedupeCtx.getFestiveOrdersSheet_();
    ordersSheet.appendRow([
        'SO-HANATBP_FESTIVE-000001', '2026-12-01', 'CÔNG TY A (CŨ)', '0901111111', 'HANATBP_FESTIVE',
        1, 0, 'SHORTAGE', 'UNALLOCATED', JSON.stringify([{ code: 'SKU1', qty: 1, unitPrice: 99000 }]),
        '', '2026-12-01T10:00:00Z', '', '', '', 99000, 0, 99000, 99000, '2026-12-10', ''
    ]);
    ordersSheet.appendRow([
        'SO-HANATBP_FESTIVE-000001', '2026-12-02', 'CÔNG TY A (MỚI)', '0902222222', 'HANATBP_FESTIVE',
        2, 0, 'SHORTAGE', 'UNALLOCATED', JSON.stringify([{ code: 'SKU1', qty: 2, unitPrice: 99000 }]),
        '', '2026-12-02T10:00:00Z', '', '', '', 198000, 0, 198000, 198000, '2026-12-10', ''
    ]);

    const listed = dedupeCtx.getFestiveOrders(hanaToken, 'HANATBP_FESTIVE');
    assert.equal(listed.success, true);
    assert.equal(listed.orders.length, 1);
    assert.equal(listed.orders[0].customer, 'CÔNG TY A (MỚI)');

    const created = dedupeCtx.saveFestiveHamperOrder(hanaToken, {
        orderNumber: 'SO-HANATBP_FESTIVE-000001',
        isNew: true,
        customer: 'CÔNG TY B',
        phone: '0903333333',
        festiveWarehouse: 'HANATBP_FESTIVE',
        grossAmount: 99000.00000000001,
        discountAmount: 0,
        items: [{ code: 'SKU2', name: 'Item 2', qty: 1, unitPrice: 99000.00000000001 }],
        stockAvailable: false
    });
    assert.equal(created.success, true, created.message);
    assert.equal(created.order.orderNumber, 'SO-HANATBP_FESTIVE-000002');
    assert.equal(created.order.grossAmount, 99000);
    assert.equal(created.order.netAmount, 99000);

    const listedAfter = dedupeCtx.getFestiveOrders(hanaToken, 'HANATBP_FESTIVE');
    assert.equal(listedAfter.orders.length, 2);
    assert.deepEqual(
        Array.from(listedAfter.orders, o => o.orderNumber),
        ['SO-HANATBP_FESTIVE-000001', 'SO-HANATBP_FESTIVE-000002']
    );

    // Multi-option persistence: 1 parent row in FESTIVE_ORDERS, option codes in FESTIVE_ORDER_ITEMS col 17
    const multiOptionSave = dedupeCtx.saveFestiveHamperOrder(hanaToken, {
        isNew: true,
        customer: 'CÔNG TY ĐA OPTION',
        phone: '0904444444',
        festiveWarehouse: 'HANATBP_FESTIVE',
        grossAmount: 600000,
        discountAmount: 0,
        items: [
            { lineId: 'L1', optionKey: 'A', optionName: 'Option A', code: 'SKU1', name: 'Item 1', qty: 2, unitPrice: 100000 },
            { lineId: 'L2', optionKey: 'B', optionName: 'Option B', code: 'SKU1', name: 'Item 1', qty: 4, unitPrice: 100000 }
        ],
        stockAvailable: true
    });
    assert.equal(multiOptionSave.success, true, multiOptionSave.message);
    assert.equal(multiOptionSave.order.orderNumber, 'SO-HANATBP_FESTIVE-000003');
    assert.equal(multiOptionSave.order.items[0].optionCode, 'SO-HANATBP_FESTIVE-000003A');
    assert.equal(multiOptionSave.order.items[1].optionCode, 'SO-HANATBP_FESTIVE-000003B');

    const itemLinesRes = dedupeCtx.getFestiveOrderItems(hanaToken, 'SO-HANATBP_FESTIVE-000003');
    assert.equal(itemLinesRes.success, true);
    assert.equal(itemLinesRes.items.length, 2);
    assert.equal(itemLinesRes.items[0].optionCode, 'SO-HANATBP_FESTIVE-000003A');
    assert.equal(itemLinesRes.items[0].optionKey, 'A');
    assert.equal(itemLinesRes.items[1].optionCode, 'SO-HANATBP_FESTIVE-000003B');
    assert.equal(itemLinesRes.items[1].optionKey, 'B');
});

test('Dispatch reschedule persists in FESTIVE_ORDERS and renders after fresh schedule and Timeline loads', async () => {
    const {context:db,spreadsheet}=createHarness();
    const config=spreadsheet.getSheetByName('Config_Warehouse');
    config.getRange(1,1,1,5).setValues([['Store Name','Dept','Warehouse','Site','Festive Warehouse']]);
    config.getRange(2,5).setValue('HAN_FESTIVE');
    spreadsheet.addUser('dispatcher','warehouse','RGSTBP','active','RGSTBP');
    const token=session(db,'dispatcher');
    const orderNumber='SO-TEST-CHANGE';
    const created=db.saveFestiveHamperOrder(token,{orderNumber,customer:'Test',phone:'0900000000',festiveWarehouse:'HAN_FESTIVE',
        deliveryDate:'2026-12-24',deliveryShift:'MORNING',items:[{code:'TEST-1',name:'Test',qty:1,unitPrice:15000}]});
    assert.equal(created.success,true,created.message);
    const sheet=db.getFestiveOrdersSheet_();
    const record=()=>sheet.getDataRange().getValues().find(row=>row[0]===orderNumber);
    const before=record().slice();
    assert.equal(before[19],'2026-12-24');
    function client(file) {
        const elements=new Map();
        function el(id) {
            if(!elements.has(id)) elements.set(id,{id,style:{},value:id==='hamperShiftFilter'?'ALL':'',innerHTML:'',
                appendChild(){},remove(){elements.delete(id)},addEventListener(){},classList:{add(){},remove(){},toggle(){},contains(){return false}}});
            return elements.get(id);
        }
        const c={console,Date,sessionStorage:{getItem:()=>token},localStorage:{getItem:()=>null},addEventListener(){},
            document:{body:{insertAdjacentHTML(){}},createElement:()=>({}),getElementById:el,addEventListener(){},querySelectorAll:()=>[]},
            google:{script:{get run(){return {withSuccessHandler(fn){this.ok=fn;return this},withFailureHandler(fn){this.fail=fn;return this},
                getHamperSchedule(...args){this.ok(db.getHamperSchedule(...args))},
                updateFestiveOrderDelivery(...args){this.ok(db.updateFestiveOrderDelivery(...args))},
                getOrderTimelineData(...args){this.ok(db.getOrderTimelineData(...args))},
                getFestiveOrders(...args){this.ok(db.getFestiveOrders(...args))}}}}}};
        c.window=c;
        vm.createContext(c);
        vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8').match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)[1],c);
        return {c,el};
    }
    const edit=client('js_module_bom.html');
    edit.c.openHamperScheduleModal('HAN_FESTIVE');
    edit.c.openHamperRescheduleModal(0);
    assert.equal(edit.el('hamperRescheduleDate').value,'2026-12-24');
    edit.el('hamperRescheduleDate').value='2026-12-25';
    edit.c.saveHamperDeliveryDate();
    assert.equal(record()[19],'2026-12-25');
    assert.equal(record()[1],before[1]);
    assert.equal(record()[8],before[8]);
    const reload=client('js_module_bom.html');
    reload.c.openHamperScheduleModal('HAN_FESTIVE');
    assert.equal(reload.c.hamper_GlobalData[0].dateDisplay,'25/12/2026');
    const timeline=client('js_module_warehouse.html');
    vm.runInContext("timelineFestiveWarehouseScope='HAN_FESTIVE'; loadTimelineDataNew()",timeline.c);
    await new Promise(resolve=>setImmediate(resolve));
    const html=timeline.el('timeline-container-new').innerHTML;
    assert.match(html,/SO-TEST-CHANGE/);
    assert.match(html,/25\/12\/2026/);
    assert.doesNotMatch(html,/24\/12\/2026/);
});
