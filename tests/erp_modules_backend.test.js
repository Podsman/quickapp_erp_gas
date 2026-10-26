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
        return new MockRange(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
    }
    appendRow(row) {
        this.values.push(row.slice());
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
            formatDate(date, _timezone, _format) {
                const part = value => String(value).padStart(2, '0');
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
                    tryLock() { return true; },
                    releaseLock() {}
                };
            }
        },
        SpreadsheetApp: {
            getActiveSpreadsheet() { return spreadsheet; },
            openById() { return spreadsheet; }
        },
        Session: {
            getActiveUser() {
                return { getEmail() { return 'admin@annam-gourmet.com'; } };
            }
        },
        Logger: { log() {} }
    };

    vm.createContext(context);
    // Load code.gs, user_backend.gs if needed
    const codeGs = fs.readFileSync(path.join(__dirname, '..', 'code.gs'), 'utf8');
    vm.runInContext(codeGs, context);

    // Load backends
    const salesGs = fs.readFileSync(path.join(__dirname, '..', 'sales_backend.gs'), 'utf8');
    vm.runInContext(salesGs, context);

    const acctGs = fs.readFileSync(path.join(__dirname, '..', 'accounting_backend.gs'), 'utf8');
    vm.runInContext(acctGs, context);

    const rptGs = fs.readFileSync(path.join(__dirname, '..', 'reports_backend.gs'), 'utf8');
    vm.runInContext(rptGs, context);

    return { context, spreadsheet };
}

function session(context, username) {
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
    const token = Buffer.from(serialized).toString('base64');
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
    const custRes = context.salesGetCustomers(adminToken);
    assert.equal(custRes.success, true);
    assert.equal(custRes.data.length, 1);
    assert.equal(custRes.data[0].code, 'KH001');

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

    // 5. Update Status
    const updateRes = context.salesUpdateOrderStatus({
        orderId: saveOrderRes.data.id,
        status: 'DELIVERED',
        note: 'Đã giao hàng đầy đủ'
    }, adminToken);
    assert.equal(updateRes.success, true);
    assert.equal(updateRes.data.status, 'DELIVERED');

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
    assert.equal(pnlRes.success, true);
    assert.ok(Array.isArray(pnlRes.data));
    const grossProfitRow = pnlRes.data.find(r => r.code === '20');
    assert.ok(grossProfitRow && grossProfitRow.today !== undefined);
    const netProfitRow = pnlRes.data.find(r => r.code === '30');
    assert.ok(netProfitRow && netProfitRow.today !== undefined);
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
    assert.equal(marginRes.success, true);
    assert.ok(Array.isArray(marginRes.data.items));

    // 3. Top Best Selling Products
    const topRes = context.reportsGetTopProducts(adminToken);
    assert.equal(topRes.success, true);
    assert.ok(Array.isArray(topRes.data));

    // 4. Branch comparison
    const branchRes = context.reportsGetBranchComparison(adminToken);
    assert.equal(branchRes.success, true);
    assert.ok(Array.isArray(branchRes.data));
});

test('Client module scripts (Sales, Accounting, Reports) parse and contain zero hardcoded mock arrays', () => {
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
});
