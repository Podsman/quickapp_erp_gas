const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function makeMockSheet(name, initialRows = []) {
    const rows = initialRows.map(r => r.slice());
    return {
        getName: () => name,
        getLastRow: () => rows.length,
        getLastColumn: () => (rows[0] ? rows[0].length : 0),
        setFrozenRows() {},
        appendRow(row) {
            rows.push(row.slice());
        },
        deleteRow(rowNum1Based) {
            const idx = rowNum1Based - 1;
            if (idx >= 0 && idx < rows.length) rows.splice(idx, 1);
        },
        getDataRange() {
            return {
                getValues: () => rows.map(r => r.slice())
            };
        },
        getRange(r, c, numRows = 1, numCols = 1) {
            return {
                getValue: () => (rows[r - 1] && rows[r - 1][c - 1] !== undefined ? rows[r - 1][c - 1] : ''),
                getValues: () => {
                    const out = [];
                    for (let ri = 0; ri < numRows; ri++) {
                        const row = rows[r - 1 + ri] || [];
                        const sliced = [];
                        for (let ci = 0; ci < numCols; ci++) {
                            sliced.push(row[c - 1 + ci] !== undefined ? row[c - 1 + ci] : '');
                        }
                        out.push(sliced);
                    }
                    return out;
                },
                setValues(newValues) {
                    for (let ri = 0; ri < numRows; ri++) {
                        const targetRowIdx = r - 1 + ri;
                        while (rows.length <= targetRowIdx) rows.push([]);
                        for (let ci = 0; ci < numCols; ci++) {
                            rows[targetRowIdx][c - 1 + ci] = newValues[ri][ci];
                        }
                    }
                }
            };
        },
        _rows: rows
    };
}

function createAccountingBackendHarness(seedSheets = {}, opts = {}) {
    const sheetMap = new Map();
    Object.entries(seedSheets).forEach(([name, data]) => {
        sheetMap.set(name, makeMockSheet(name, data));
    });
    const spreadsheet = {
        getSheetByName: (name) => sheetMap.get(name) || null,
        insertSheet: (name) => {
            const sh = makeMockSheet(name, []);
            sheetMap.set(name, sh);
            return sh;
        }
    };
    const actors = opts.actors || {
        'admin-tok': { username: 'admin', role: 'admin', store: 'ALL', branch: 'ALL', allowedStores: ['ALL'], isGlobal: true },
        'hcm-tok': { username: 'staff_hcm', role: 'staff', store: 'RGSTB', branch: 'RGSTB', allowedStores: ['RGSTB'], isGlobal: false }
    };
    const context = vm.createContext({
        console,
        SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
        getDataSpreadsheet_: () => spreadsheet,
        purchaseRequireActor_: (token) => {
            if (!token || !actors[token]) throw { success: false, code: 'UNAUTHORIZED', message: 'Unauthorized' };
            return actors[token];
        },
        getStoreListFromConfig_: () => opts.stores || [
            { code: 'RGSTBP', name: 'Hanoi Store' },
            { code: 'RGSTB', name: 'HCM Store' }
        ],
        warehouseActorCanAccessWarehouse_: (actor, wh) => {
            if (!actor || actor.isGlobal || actor.role === 'admin') return true;
            return (actor.allowedStores || []).includes(wh);
        }
    });
    const backendSrc = fs.readFileSync(path.join(root, 'accounting_backend.gs'), 'utf8');
    vm.runInContext(backendSrc, context, { filename: 'accounting_backend.gs' });
    return { context, spreadsheet, sheetMap };
}

test('Accounting backend enforces fail-closed auth and branch scopes without seed data', () => {
    const { context } = createAccountingBackendHarness();
    const unauth = context.accountingGetCashBook('invalid-token');
    assert.equal(unauth.success, false);
    assert.equal(unauth.code, 'UNAUTHORIZED');

    const unauthOv = context.accountingGetOverviewSummary({}, '');
    assert.equal(unauthOv.success, false);
    assert.equal(unauthOv.code, 'UNAUTHORIZED');

    // Empty CSDL yields strict zero values with zero hardcoded fallback numbers
    const bs = context.accountingGetBalanceSheet(2026, 'YEAR', 'ALL', 'admin-tok');
    assert.equal(bs.success, false);
    assert.equal(bs.code, 'REPORT_INCOMPLETE');
    assert.match(bs.message, /sổ cái đầy đủ, số dư đầu kỳ/);

    const pnl = context.accountingGetFinancialPnl(2026, 'YEAR', 'ALL', 'admin-tok');
    assert.equal(pnl.success, false);
    assert.equal(pnl.code, 'REPORT_INCOMPLETE');
    assert.match(pnl.message, /giá vốn cùng sổ cái đã đối soát/);

    const cashFlow = context.accountingGetCashFlowStatement(2026, 'YEAR', 'admin-tok');
    assert.equal(cashFlow.success, false);
    assert.equal(cashFlow.code, 'REPORT_INCOMPLETE');

    const trialBalance = context.accountingGetTrialBalance(2026, 'YEAR', 'admin-tok');
    assert.equal(trialBalance.success, false);
    assert.equal(trialBalance.code, 'REPORT_INCOMPLETE', trialBalance.message);

    // Foundation tables are created without seed rows; test-only reconciliation proves the live flow
    const setupFoundation = context.setupAccountingBackend('admin-tok');
    assert.equal(setupFoundation.success, true, setupFoundation.message);
    const mapping111 = context.accountingSaveAccountMapping({ accountCode: '111', accountName: 'Tiền mặt', normalSide: 'DEBIT', openingBalanceRequired: true, active: true }, 'admin-tok');
    assert.equal(mapping111.success, true, mapping111.message);
    const mapping411 = context.accountingSaveAccountMapping({ accountCode: '411', accountName: 'Vốn chủ sở hữu', normalSide: 'CREDIT', openingBalanceRequired: true, active: true }, 'admin-tok');
    assert.equal(mapping411.success, true, mapping411.message);
    const opening111 = context.accountingSaveOpeningBalance({ fiscalYear: 2026, branch: 'ALL', accountCode: '111', openingDebit: 100000, openingCredit: 0, reconciled: true, sourceReference: 'Test opening only' }, 'admin-tok');
    assert.equal(opening111.success, true, opening111.message);
    assert.equal(context.accountingSaveOpeningBalance({ fiscalYear: 2026, branch: 'ALL', accountCode: '411', openingDebit: 0, openingCredit: 100000, reconciled: true, sourceReference: 'Test opening only' }, 'admin-tok').success, true);
    assert.equal(context.accountingSaveJournal({
        journalId: 'JRN-TEST-001',
        postingDate: '2026-11-22',
        fiscalYear: 2026,
        period: 'YEAR',
        branch: 'ALL',
        sourceType: 'TEST',
        sourceId: 'TEST-ONLY',
        description: 'Test balanced journal',
        status: 'POSTED',
        lines: [
            { accountCode: '111', debit: 25000, credit: 0, description: 'Test debit' },
            { accountCode: '411', debit: 0, credit: 25000, description: 'Test credit' }
        ]
    }, 'admin-tok').success, true);
    const foundation = context.accountingGetFoundationStatus(2026, 'YEAR', 'ALL', 'admin-tok');
    assert.equal(foundation.success, true);
    assert.equal(foundation.data.completeness, 'READY');
    const reconciledTrial = context.accountingGetTrialBalance(2026, 'YEAR', 'admin-tok');
    assert.equal(reconciledTrial.success, true);
    assert.equal(reconciledTrial.code, 'OK');

    const dailyLegacy = context.accountingGetDailyPnl('admin-tok');
    assert.equal(dailyLegacy.success, false);
    assert.equal(dailyLegacy.code, 'UNAVAILABLE');
    assert.match(dailyLegacy.message, /giá vốn thực tế/);

    // Scoped actor cannot save receipt or query another branch
    const forbidden = context.accountingSaveReceipt({ payer: 'Khach B2B', amount: 100000, branch: 'RGSTBP' }, 'hcm-tok');
    assert.equal(forbidden.success, false);
    assert.equal(forbidden.code, 'FORBIDDEN');
});

test('Accounting backend syncs CashBook, cascading deletes, POS shift live sync, Bank auto-reconcile, Context & Overview', () => {
    const today = new Date().toISOString().split('T')[0];
    const { context, sheetMap } = createAccountingBackendHarness({
        StoreConfigs: [
            ['StoreCode', 'StoreName', 'Address', 'Phone', 'TaxCode', 'BankBin', 'BankName', 'BankAccount', 'AccountHolder', 'Active'],
            ['RGSTB', 'Cửa hàng Thảo Điền', '12 Xuân Thủy', '02838990011', '0311223344', '970422', 'MB Bank', '88889999', 'CTY TNHH ABC', 'TRUE']
        ],
        Partners: [
            ['PartnerCode', 'PartnerName', 'PartnerType', 'TaxId', 'Address', 'Phone', 'Email', 'Status'],
            ['CUS01', 'Khách sạn Metropole', 'CUSTOMER', '0100112233', '15 Ngô Quyền', '02438266919', '', 'ACTIVE'],
            ['SUP01', 'NCC Rượu Vang', 'SUPPLIER', '0300998877', 'Quận 1', '02838221100', '', 'ACTIVE']
        ],
        RetailPOSSales: [
            ['SaleId', 'BusinessDate', 'Timestamp', 'Branch', 'GrandTotal', 'PaymentStatus', 'PaymentMethod', 'Status'],
            ['S01', today, `${today}T09:00:00Z`, 'RGSTB', 150000, 'PAID', 'VIETQR', 'COMPLETED'],
            ['S02', today, `${today}T10:00:00Z`, 'RGSTB', 250000, 'PAID', 'CASH', 'COMPLETED'],
            ['S03', today, `${today}T11:00:00Z`, 'RGSTB', 100000, 'PAID', 'CARD', 'COMPLETED']
        ]
    });

    const ctxRes = context.accountingGetContext('admin-tok');
    assert.equal(ctxRes.success, true);
    assert.equal(ctxRes.data.company.companyName, 'Cửa hàng Thảo Điền');
    assert.equal(ctxRes.data.company.taxCode, '0311223344');
    assert.equal(ctxRes.data.bankAccounts.length, 1);
    assert.equal(ctxRes.data.partners.length, 2);

    assert.equal(context.accountingSaveReceipt({ code: 'PT-T1', date: today, payer: 'Khách sạn Metropole', amount: 10000000, branch: 'RGSTB' }, 'admin-tok').success, true);
    assert.equal(context.accountingSavePayment({ code: 'PC-T1', date: today, payee: 'NCC Rượu Vang', amount: 3000000, debitAccount: '331', branch: 'RGSTB' }, 'admin-tok').success, true);
    let cb = context.accountingGetCashBook('admin-tok');
    assert.equal(cb.data.closingBalance, 7000000);

    // Deleting PT-T1 removes matching row in CashBook and recalculates balance cleanly
    const delR = context.accountingDeleteReceipt('PT-T1', 'admin-tok');
    assert.equal(delR.success, true);
    cb = context.accountingGetCashBook('admin-tok');
    assert.equal(cb.data.items.length, 1);
    assert.equal(cb.data.closingBalance, -3000000);

    const posShift = context.accountingGetLivePosShiftSummary({ date: today, branch: 'RGSTB' }, 'admin-tok');
    assert.equal(posShift.success, true);
    assert.equal(posShift.data.orderCount, 3);
    assert.equal(posShift.data.posRevenue, 500000);
    assert.equal(posShift.data.cashRevenue, 250000);
    assert.equal(posShift.data.qrRevenue, 150000);
    assert.equal(posShift.data.cardRevenue, 100000);

    assert.equal(context.accountingSaveShiftReconciliation({ code: 'CA-T1', shift: 'Ca Sáng', date: today, staff: 'thu_ngan', posRev: 500000, cash: 250000, qr: 150000, card: 100000 }, 'admin-tok').success, true);
    assert.equal(context.accountingSaveBankStatement({ ref: 'FT-01', time: `${today} 09:05`, bank: 'MB Bank', credit: 150000, content: 'Chuyen khoan S01', status: 'Chưa đối soát' }, 'admin-tok').success, true);

    const recBank = context.accountingReconcileBankStatements('admin-tok');
    assert.equal(recBank.success, true);
    assert.equal(recBank.data.matchedCount, 1);
    assert.equal(recBank.data.matches[0].invoice, 'S01');

    const dailySum = context.accountingGetDailyCashflowSummary({ date: today, branch: 'ALL' }, 'admin-tok');
    assert.equal(dailySum.success, true);
    assert.equal(dailySum.data.revenueTotal, 500000);
    assert.equal(dailySum.data.cogsVerified, false);

    const ov = context.accountingGetOverviewSummary({ date: today }, 'admin-tok');
    assert.equal(ov.success, true);
    assert.equal(ov.data.counts.shifts, 1);
    assert.equal(ov.data.counts.bankStatements, 1);

    assert.equal(context.accountingDeleteShiftReconciliation('CA-T1', 'admin-tok').success, true);
    assert.equal(context.accountingDeleteBankStatement('FT-01', 'admin-tok').success, true);
    assert.equal(sheetMap.get('ShiftReconciliations')._rows.length, 1);
    assert.equal(sheetMap.get('BankStatements')._rows.length, 1);
});

test('Desktop Accounting ERP Dynamic UI, Core Registry, Auth Hub & CSS Dark/Light mode contracts hold', () => {
    const modalHtml = fs.readFileSync(path.join(root, 'modal_accounting.html'), 'utf8');
    const authHtml = fs.readFileSync(path.join(root, 'js_module_auth.html'), 'utf8');
    const coreHtml = fs.readFileSync(path.join(root, 'js_core.html'), 'utf8');
    const cssComp = fs.readFileSync(path.join(root, 'css_components.html'), 'utf8');

    assert.equal(/i18n\.t\(/.test(modalHtml), false, 'modal_accounting.html must not contain raw i18n.t(...) literals');
    assert.equal(/fa-(?:money-bill-transfer|arrow-down-left|arrow-up-right)/.test(modalHtml), false, 'Must use bundled Font Awesome 6.0.0 icons');
    assert.equal(/Store Hanoi|Store Thao Dien|0388\.999\.888|0011\.0022\.3344|Le Hoang Long/i.test(modalHtml), false, 'Must not contain hardcoded dummy stores or bank accounts');

    [
        'accountingOverviewModal', 'accountingCashBookModal', 'accountingReceiptsModal',
        'accountingPaymentsModal', 'accountingShiftReconcileModal', 'accountingBankStatementModal',
        'accountingDailyFinancialsModal', 'accountingCreateReceiptSubmodal', 'accountingCreatePaymentSubmodal',
        'accountingCreateShiftSubmodal', 'accountingCreateBankTransSubmodal',
        'acct-workspace-nav', 'acct-modal-body', 'acct-table-card', 'acct-table-scroll', 'acct-submodal-header',
        'toggleTheme()', 'tabular-nums', 'acct-no-cap',
        'acctCustomerDatalist', 'acctVendorDatalist', 'acctBankAccountDatalist'
    ].forEach(token => assert.ok(modalHtml.includes(token), `Missing UI contract: ${token}`));

    assert.ok(authHtml.includes("fa-solid fa-money-bill-wave"), 'Hub payments card should use fa-money-bill-wave');
    assert.ok(authHtml.includes("currentActiveHubModule === 'accounting'") && authHtml.includes('openAccountingOverviewModal'), 'Hub Overview action must open accounting overview');

    ['accountingOverviewModal', 'accountingReceiptsModal', 'accountingPaymentsModal', 'accountingCreateReceiptSubmodal', 'accountingCreateBankTransSubmodal', 'openAccountingOverviewModal'].forEach(sym => {
        assert.ok(coreHtml.includes(sym), `js_core.html must register ${sym}`);
    });

    assert.ok(cssComp.includes('.acct-no-cap > div') && cssComp.includes('max-height: none !important;'));
    assert.ok(cssComp.includes('body:not(.light-mode) #accountingCreateReceiptSubmodal .acct-submodal-panel'));
    assert.ok(cssComp.includes('body:not(.light-mode) .accounting-erp-modal .acct-nav-tab'));
    assert.ok(cssComp.includes('.accounting-erp-modal > .modal-box {\n        padding: 0 !important;'));
    assert.ok(cssComp.includes('z-index: 100090 !important;'));
    assert.ok(cssComp.includes('body.light-mode .accounting-erp-modal .acct-header-bar h2'));
    assert.equal(cssComp.includes('.accounting-erp-modal div.overflow-hidden:has(table)'), false);
    assert.equal(cssComp.includes('.accounting-erp-modal div.overflow-y-auto:has(table)'), false);
    assert.ok(cssComp.includes('body.light-mode .accounting-erp-modal .modal-box.acct-erp-shell .acct-header-bar h2.text-white'));
    assert.ok(cssComp.includes('.accounting-erp-modal > .modal-box > .acct-modal-body'));
});

test('Client Accounting JS handles empty CSDL state resets, XSS escaping, Escape close & shift math cleanly in VM', () => {
    const accSrc = fs.readFileSync(path.join(root, 'js_module_accounting.html'), 'utf8');
    const scriptCode = accSrc.match(/<script>([\s\S]*)<\/script>/)[1];

    const docListeners = {};
    const makeEl = (id) => ({
        id,
        value: '',
        innerText: '',
        innerHTML: '',
        checked: false,
        style: { display: 'none' },
        options: [],
        classList: {
            _set: new Set(['hidden']),
            add(c) { this._set.add(c); },
            remove(c) { this._set.delete(c); },
            toggle(c, force) { force ? this._set.add(c) : this._set.delete(c); },
            contains(c) { return this._set.has(c); }
        },
        replaceChildren(node) { this._children = [node]; },
        appendChild() {}
    });
    const domMap = new Map([
        'accountingOverviewModal', 'accountingCashBookModal', 'accountingReceiptsModal', 'accountingPaymentsModal',
        'accountingCreateReceiptSubmodal', 'accountingCreatePaymentSubmodal',
        'cashBookTableBody', 'cashBookClosingBalance', 'cashBookOpeningBalance', 'cashBookTotalReceipts', 'cashBookTotalPayments', 'cashBookFooterStats',
        'receiptsTableBody', 'receiptsTodayTotal', 'shiftDenominationTableBody', 'shiftOpeningFloat', 'shiftPosCash', 'shiftPosQr', 'shiftPosCard', 'shiftExpense',
        'shiftActualCashDisplay', 'shiftTotalPosRevDisplay', 'shiftExpectedCashDisplay', 'shiftVarianceDisplay', 'shiftAccountingHint'
    ].map(id => [id, makeEl(id)]));

    let mockCashBookReply = { success: true, data: { items: [{ date: '2026-11-21', code: 'PT-1', desc: '<img src=x onerror=alert(1)>', account: '131', receipt: 500000, payment: 0, balance: 500000, staff: 'u1' }], openingBalance: 0, totalReceipts: 500000, totalPayments: 0, closingBalance: 500000 } };
    const ctx = vm.createContext({
        document: {
            body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, removeChild() {} },
            getElementById: (id) => domMap.get(id) || null,
            querySelectorAll: () => [],
            createElement: (tag) => makeEl(tag),
            addEventListener: (ev, fn) => { docListeners[ev] = fn; }
        },
        window: {
            MobileApp: { refreshMobileAccountingIfOpen() {} },
            SequentialModalManager: { notifyClosed() {} }
        },
        localStorage: { getItem: () => null },
        sessionStorage: { getItem: () => 'tok' },
        URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
        Blob: class Blob { constructor(p) { this.parts = p; } },
        google: {
            script: {
                run: new Proxy({}, {
                    get(_t, prop) {
                        if (prop === 'withSuccessHandler') return (cb) => { ctx.__ok = cb; return ctx.google.script.run; };
                        if (prop === 'withFailureHandler') return () => ctx.google.script.run;
                        return () => {
                            if (prop === 'accountingGetCashBook' && ctx.__ok) ctx.__ok(mockCashBookReply);
                            else if (prop === 'setupAccountingBackend' && ctx.__ok) ctx.__ok({ success: true });
                        };
                    }
                })
            }
        },
        showToast() {},
        setTimeout: (fn) => { fn(); return 0; },
        console
    });
    ctx.window.document = ctx.document;
    vm.runInContext(scriptCode, ctx);

    // Load populated rows and verify XSS escaping
    ctx.window.openAccountingCashBookModal();
    assert.ok(domMap.get('cashBookTableBody').innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.equal(domMap.get('cashBookClosingBalance').innerText, '500.000 \u20ab');

    // Reload empty CSDL -> clears stale rows and resets KPI to 0
    mockCashBookReply = { success: true, data: { items: [], openingBalance: 0, totalReceipts: 0, totalPayments: 0, closingBalance: 0 } };
    ctx.window.openAccountingCashBookModal();
    assert.equal(ctx.window.getAccountingStateSnapshot().cashBookData.length, 0);
    assert.equal(domMap.get('cashBookClosingBalance').innerText, '0 \u20ab');
    assert.equal(domMap.get('accountingCashBookModal').classList.contains('hidden'), false);

    ctx.window.openCreateReceiptModal();
    assert.equal(domMap.get('accountingCreateReceiptSubmodal').style.display, 'flex');
    assert.equal(domMap.get('accountingCreateReceiptSubmodal').classList.contains('hidden'), false);
    ctx.window.openCreatePaymentModal();
    assert.equal(domMap.get('accountingCreatePaymentSubmodal').style.display, 'flex');
    assert.equal(domMap.get('accountingCreatePaymentSubmodal').classList.contains('hidden'), false);
    ctx.window.closeAccountingSubmodal('accountingCreatePaymentSubmodal');

    // Shift denomination & variance calculation
    domMap.get('shiftPosCash').value = '1200000';
    ctx.window.onDenomStepper(500000, 2);
    ctx.window.onDenomStepper(200000, 1);
    assert.equal(domMap.get('shiftActualCashDisplay').innerText, '1.200.000 \u20ab');
    assert.equal(domMap.get('shiftVarianceDisplay').innerText, 'acct_shift_matched_zero');

    // Escape closes submodal first, then main modal
    const sub = domMap.get('accountingCreateReceiptSubmodal');
    const main = domMap.get('accountingReceiptsModal');
    ctx.window.openAccountingReceiptsModal();
    ctx.window.openCreateReceiptModal();
    docListeners.keydown({ key: 'Escape' });
    assert.equal(sub.style.display, 'none');
    assert.equal(main.style.display, 'flex');
    docListeners.keydown({ key: 'Escape' });
    assert.equal(main.style.display, 'none');
    assert.equal(main.classList.contains('hidden'), true);
});

test('Mobile native Accounting UI, Light/Dark CSS isolation, and 6 submodule detail renderers work cleanly', () => {
    const mobLayout = fs.readFileSync(path.join(root, 'layout_mobile.html'), 'utf8');
    const mobCss = fs.readFileSync(path.join(root, 'css_mobile.html'), 'utf8');
    const mobJs = fs.readFileSync(path.join(root, 'js_module_mobile.html'), 'utf8');

    assert.ok(mobLayout.includes('id="mobTabAccounting"'));
    assert.ok(mobLayout.includes('id="mobTabAccountingDetail"'));
    ['cash_book', 'receipts', 'payments', 'shift_reconcile', 'bank_statement', 'daily_financials'].forEach(card => {
        assert.ok(mobLayout.includes(`data-accounting-card="${card}"`), `Mobile Accounting missing tile ${card}`);
    });
    assert.ok(mobCss.includes('body.mobile-flow-active:not(.light-mode) .accounting-erp-modal > .modal-box'));
    assert.ok(mobCss.includes('body.mobile-flow-active:not(.light-mode) #mobTabAccounting .mob-acct-tile'));
    assert.ok(mobJs.includes("if (moduleId === 'accounting')") && mobJs.includes('openAccountingSubmodule'));

    // Execute renderMobileAccountingDetail in VM across all 6 submodules
    const scriptCode = mobJs.match(/<script>([\s\S]*)<\/script>/)[1];
    const ids = new Map([
        ['mobAcctDetailBody', { innerHTML: '' }],
        ['mobAcctDetailBadge', { textContent: '' }],
        ['mobAcctDetailNavTabs', { innerHTML: '' }],
        ['mobAcctDetailActionBtn', { innerHTML: '', onclick: null }],
        ['mobAcctHeroLiquidity', { textContent: '' }],
        ['mobAcctHeroCash', { textContent: '' }],
        ['mobAcctHeroBank', { textContent: '' }],
        ['mobAcctHeroTodayNet', { textContent: '' }],
        ['mobAcctTileCashVal', { textContent: '' }],
        ['mobAcctTileReceiptsVal', { textContent: '' }],
        ['mobAcctTilePaymentsVal', { textContent: '' }],
        ['mobAcctTileShiftsVal', { textContent: '' }],
        ['mobAcctTileBankVal', { textContent: '' }],
        ['mobAcctTileDailyVal', { textContent: '' }]
    ]);
    const ctx = vm.createContext({
        document: {
            body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
            getElementById: (id) => ids.get(id) || null,
            querySelectorAll: () => [],
            addEventListener() {}
        },
        window: {
            innerWidth: 390,
            addEventListener() {},
            getAccountingStateSnapshot: () => ({
                cashBookData: [{ code: 'PT-01', date: '2026-11-21', desc: 'Thu Ca', account: '5111', receipt: 500000, payment: 0, balance: 500000 }],
                cashBookSummary: { openingBalance: 0, totalReceipts: 500000, totalPayments: 0, closingBalance: 500000 },
                receiptsData: [{ code: 'PT-01', date: '2026-11-21', payer: 'Khach A', reason: 'Thu', amount: 500000, account: 'Nợ 1111 / Có 5111' }],
                paymentsData: [{ code: 'PC-01', date: '2026-11-21', payee: 'NCC B', reason: 'Chi', amount: 100000, account: 'Nợ 331 / Có 1111' }],
                shiftReconcileData: [{ code: 'CA-01', shift: 'Ca Sáng', staff: 'nv1', posRev: 500000, cash: 500000, variance: 0, status: 'Khớp 100%' }],
                bankStatementData: [{ ref: 'FT01', bank: 'MB Bank', time: '2026-11-21', credit: 200000, debit: 0, content: 'VietQR', status: 'Khớp 100%' }],
                dailyPnlData: [{ code: '1.1', category: 'POS Revenue', acc: '5111', dayValue: 500000, mtdValue: 500000, verified: true }],
                dailyPnlSummary: { revenueTotal: 500000, cogsTotal: 0, cogsVerified: false, opexTotal: 100000, netCashflow: 400000, rows: [] },
                overviewSummary: { kpis: { cashBalance: 500000, bankBalance: 200000, totalLiquidity: 700000, todayNet: 400000 } }
            })
        },
        navigator: { userAgent: 'Mozilla/5.0 iPhone' },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        i18n: { t: (k) => k },
        console,
        setTimeout
    });
    ctx.window.document = ctx.document;
    vm.runInContext(scriptCode, ctx);

    ctx.window.MobileApp.renderMobileAccountingOverview();
    assert.equal(ids.get('mobAcctHeroLiquidity').textContent, '700.000 \u20ab');

    for (const sub of ['cash_book', 'receipts', 'payments', 'shift_reconcile', 'bank_statement', 'daily_financials']) {
        ctx.window.MobileApp.renderMobileAccountingDetail(sub);
        const rendered = ids.get('mobAcctDetailBody').innerHTML;
        assert.ok(rendered.includes('mob-acct-kpi-grid'), `Missing KPI grid in mobile ${sub}`);
        assert.ok(rendered.includes('mob-acct-card'), `Missing record card in mobile ${sub}`);
    }
});
