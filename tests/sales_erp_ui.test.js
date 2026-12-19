const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('Sales ERP UI & Backend Compliance Suite', async (t) => {
    const modalSalesPath = path.join(__dirname, '..', 'modal_sales.html');
    const jsSalesPath = path.join(__dirname, '..', 'js_module_sales.html');
    const backendSalesPath = path.join(__dirname, '..', 'sales_backend.gs');
    const i18nViPath = path.join(__dirname, '..', 'i18n_vi.html');

    const modalSalesHtml = fs.readFileSync(modalSalesPath, 'utf8');
    const jsSalesHtml = fs.readFileSync(jsSalesPath, 'utf8');
    const backendSalesGs = fs.readFileSync(backendSalesPath, 'utf8');
    const i18nVi = fs.readFileSync(i18nViPath, 'utf8');

    await t.test('1. Copyright & Brandings: Zero occurrences of MISA or Microsoft trademarks', () => {
        const regexMisa = /\bMISA\b/i;
        const regexMicrosoft = /\bMicrosoft\b/i;

        assert.ok(!regexMisa.test(modalSalesHtml), 'modal_sales.html must not contain MISA');
        assert.ok(!regexMicrosoft.test(modalSalesHtml), 'modal_sales.html must not contain Microsoft');

        assert.ok(!regexMisa.test(jsSalesHtml), 'js_module_sales.html must not contain MISA');
        assert.ok(!regexMicrosoft.test(jsSalesHtml), 'js_module_sales.html must not contain Microsoft');

        assert.ok(!regexMisa.test(backendSalesGs), 'sales_backend.gs must not contain MISA');
        assert.ok(!regexMicrosoft.test(backendSalesGs), 'sales_backend.gs must not contain Microsoft');

        assert.ok(!regexMisa.test(i18nVi), 'i18n_vi.html must not contain MISA values');
        assert.ok(!regexMicrosoft.test(i18nVi), 'i18n_vi.html must not contain Microsoft values');
    });

    await t.test('2. No literal i18n.t(...) raw calls in modal_sales.html markup', () => {
        const literalI18nMatches = modalSalesHtml.match(/i18n\.t\([\'\"][^\'\"]+[\'\"]\)/g) || [];
        assert.equal(literalI18nMatches.length, 0, 'modal_sales.html should have 0 un-evaluated i18n.t calls');
        assert.ok(modalSalesHtml.includes('data-i18n="'), 'modal_sales.html must use data-i18n attributes');
    });

    await t.test('3. Elimination of fake mock setTimeout loaders in js_module_sales.html', () => {
        // Ensure no fake setTimeout in data loaders
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesCustomersTable"), 'No setTimeout in loadSalesCustomers');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesContractsTable"), 'No setTimeout in loadSalesContracts');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesOrdersTable"), 'No setTimeout in loadSalesOrders');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesReturnsTable"), 'No setTimeout in loadSalesReturns');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesBlanketOrdersTable"), 'No setTimeout in loadSalesBlanketOrders');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesArAgingTable"), 'No setTimeout in loadSalesArAging');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesRebateTable"), 'No setTimeout in loadSalesRebates');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesConsignmentTable"), 'No setTimeout in loadSalesConsignments');
        assert.ok(!jsSalesHtml.includes("setTimeout(() => {\n                renderSalesRmaTable"), 'No setTimeout in loadSalesRma');
    });

    await t.test('4. Backend API Integration: All operations wire to Google Apps Script endpoints', () => {
        // Data Loaders
        assert.ok(jsSalesHtml.includes('.salesGetCustomers(token)'), 'Wired to salesGetCustomers');
        assert.ok(jsSalesHtml.includes('.salesGetContracts(token)'), 'Wired to salesGetContracts');
        assert.ok(jsSalesHtml.includes('.salesGetOrders(token)'), 'Wired to salesGetOrders');
        assert.ok(jsSalesHtml.includes('.salesGetReturns(token)'), 'Wired to salesGetReturns');
        assert.ok(jsSalesHtml.includes('.salesGetBlanketOrders(token)'), 'Wired to salesGetBlanketOrders');
        assert.ok(jsSalesHtml.includes('.salesGetArAging(token)'), 'Wired to salesGetArAging');
        assert.ok(jsSalesHtml.includes('.salesGetRebates(token)'), 'Wired to salesGetRebates');
        assert.ok(jsSalesHtml.includes('.salesGetConsignments(token)'), 'Wired to salesGetConsignments');
        assert.ok(jsSalesHtml.includes('.salesGetRma(token)'), 'Wired to salesGetRma');

        // Data Mutations
        assert.ok(jsSalesHtml.includes('.salesSaveCustomer(customer, token)'), 'Wired to salesSaveCustomer');
        assert.ok(jsSalesHtml.includes('.salesSaveContract(contract, token)'), 'Wired to salesSaveContract');
        assert.ok(jsSalesHtml.includes('.salesDeleteContract(contractNo, token)'), 'Wired to salesDeleteContract');
        assert.ok(jsSalesHtml.includes('.salesSaveOrder(order, token)'), 'Wired to salesSaveOrder');
        assert.ok(jsSalesHtml.includes('.salesDeleteOrder(orderId, token)'), 'Wired to salesDeleteOrder');
        assert.ok(jsSalesHtml.includes('.salesUpdateOrderStatus('), 'Wired to salesUpdateOrderStatus');
        assert.ok(jsSalesHtml.includes('.salesSaveReturn(ret, token)'), 'Wired to salesSaveReturn');
        assert.ok(jsSalesHtml.includes('.salesSaveBlanketOrder(payload, token)'), 'Wired to salesSaveBlanketOrder');
        assert.ok(jsSalesHtml.includes('.salesSaveRebate(payload, token)'), 'Wired to salesSaveRebate');
        assert.ok(jsSalesHtml.includes('.salesSaveConsignment(payload, token)'), 'Wired to salesSaveConsignment');
        assert.ok(jsSalesHtml.includes('.salesSaveRma(payload, token)'), 'Wired to salesSaveRma');
    });

    await t.test('5. Dynamic ERP features: Charts, DOM Routing, Credit Approval, Barcode Lookup', () => {
        // Modal Containers
        assert.ok(modalSalesHtml.includes('id="salesChartRevenueByCategory"'), 'Dynamic chart container 1 present');
        assert.ok(modalSalesHtml.includes('id="salesChartSalesChannels"'), 'Dynamic chart container 2 present');
        assert.ok(modalSalesHtml.includes('id="salesChartTimeSlots"'), 'Dynamic chart container 3 present');
        assert.ok(modalSalesHtml.includes('id="salesDomRoutingContainer"'), 'Dynamic DOM routing container present');
        assert.ok(modalSalesHtml.includes('id="salesCreditApprovalTableBody"'), 'Credit approval table present');

        // Dynamic Functions
        assert.ok(jsSalesHtml.includes('function renderSalesCharts()'), 'renderSalesCharts implemented');
        assert.ok(jsSalesHtml.includes('function renderSalesDomRouting()'), 'renderSalesDomRouting implemented');
        assert.ok(jsSalesHtml.includes('function renderSalesCreditApprovalTable()'), 'renderSalesCreditApprovalTable implemented');
        assert.ok(jsSalesHtml.includes('function approveCreditException('), 'approveCreditException implemented');

        // Dynamic Barcode & Real CSV Export
        assert.ok(jsSalesHtml.includes('window.localProductCache'), 'Barcode queries local cache');
        assert.ok(jsSalesHtml.includes('new Blob(["\\uFEFF" + csvContent]'), 'Real CSV export with UTF-8 BOM');
    });

    await t.test('6. Vietnamese Accounting Standards (VAS TT200/TT133 & NĐ 123/TT78)', () => {
        // VAS Accounting entries
        assert.ok(modalSalesHtml.includes('TK 131'), 'Acc 131 receivables present');
        assert.ok(modalSalesHtml.includes('TK 5111'), 'Acc 5111 revenue present');
        assert.ok(modalSalesHtml.includes('TK 33311'), 'Acc 33311 VAT output present');
        assert.ok(modalSalesHtml.includes('TK 632'), 'Acc 632 COGS present');
        assert.ok(modalSalesHtml.includes('TK 1561'), 'Acc 1561 inventory present');

        // Decree 123 & Circular 78 E-invoices
        assert.ok(modalSalesHtml.includes('Nghị định 123/2020/NĐ-CP') || modalSalesHtml.includes('NĐ 123'), 'Decree 123 present');
        assert.ok(modalSalesHtml.includes('Thông tư 78/2021/TT-BTC') || modalSalesHtml.includes('TT 78') || modalSalesHtml.includes('TT78'), 'Circular 78 present');
    });

    await t.test('7. Sales return C41 persistence and database lookup', () => {
        assert.ok(modalSalesHtml.includes('id="retFormCustomerCode"'), 'Customer code input present');
        assert.ok(modalSalesHtml.includes('lookupSalesReturnCustomerByCode'), 'Customer code lookup wired');
        assert.ok(modalSalesHtml.includes('lookupSalesReturnOrigin'), 'Origin lookup wired');

        assert.ok(jsSalesHtml.includes('getReturnVendorDirectory()'), 'Vendor code and name use the local directory');
        assert.ok(!jsSalesHtml.includes('.salesGetReturnVendors('), 'Vendor search makes no directory RPC');
        assert.ok(modalSalesHtml.includes('id="retVendorNameSearch"'), 'Dedicated vendor name search');
        assert.ok(jsSalesHtml.includes('.salesLookupReturnOrigin'), 'Origin lookup uses SalesOrders backend');
        assert.ok(jsSalesHtml.includes('.salesLookupReturnProduct'), 'Barcode lookup uses database-backed product lookup');
        assert.ok(jsSalesHtml.includes('.salesSaveReturn(ret, token)'), 'Return save uses backend endpoint');
        assert.ok(jsSalesHtml.includes('.salesGetReturnDetail'), 'Print loads persisted return detail');

        assert.ok(backendSalesGs.includes("name: 'SalesReturnLines'"), 'Dedicated return-lines sheet registered');
        assert.ok(backendSalesGs.includes('function salesGetCustomerByCode'), 'Customer lookup endpoint present');
        assert.ok(backendSalesGs.includes('function salesLookupReturnOrigin'), 'Origin lookup endpoint present');
        assert.ok(backendSalesGs.includes('function salesLookupReturnProduct'), 'Product lookup endpoint present');
        assert.ok(backendSalesGs.includes('function salesSaveReturn'), 'Persistent return save endpoint present');
        assert.ok(backendSalesGs.includes('function salesGetReturnDetail'), 'Persisted detail endpoint present');
        assert.ok(backendSalesGs.includes("throw new Error('VALIDATION_ERROR: Số lượng trả vượt quá"), 'Over-return validation present');
        assert.ok(backendSalesGs.includes("'RECONCILIATION_REQUIRED'"), 'Warehouse reconciliation state present');
        assert.ok(backendSalesGs.includes('function salesGetVendorByCode'), 'Vendor ID/Name lookup endpoint present');
        assert.ok(backendSalesGs.includes("['vendor id', 'vendor code', 'supplier id', 'supplier code']"), 'Vendor master column matching present');
        assert.ok(backendSalesGs.includes('function salesGetWarehouses'), 'Permission-scoped warehouse endpoint present');
        assert.ok(jsSalesHtml.includes('.salesGetWarehouses(getSalesSessionToken())'), 'Warehouse select loads via backend');
        assert.ok(modalSalesHtml.includes('handleRetBarcodeEnter(document.getElementById'), 'Add product button performs database barcode lookup');

        assert.ok(jsSalesHtml.includes('RETURN NOTE'), 'C41/RETURN NOTE print title present');
        assert.ok(jsSalesHtml.includes('Warehouse Manager'), 'C41 warehouse signature present');
        assert.ok(jsSalesHtml.includes('Logistics Manager'), 'C41 logistics signature present');
    });
});
