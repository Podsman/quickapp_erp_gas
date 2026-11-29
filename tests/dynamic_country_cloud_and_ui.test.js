const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const { startCloudServer } = require('../server/index.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');

const ROOT_DIR = path.join(__dirname, '..');

function makeDomElement(id = '') {
  const listeners = {};
  return {
    id,
    value: '',
    checked: false,
    disabled: false,
    innerText: '',
    innerHTML: '',
    textContent: '',
    placeholder: '',
    step: '',
    className: '',
    dataset: {},
    style: { display: 'none', width: '' },
    options: [],
    listeners,
    classList: {
      classes: new Set(),
      add(c) { this.classes.add(c); },
      remove(c) { this.classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (this.classes.has(c)) this.classes.delete(c);
          else this.classes.add(c);
        } else if (force) this.classes.add(c);
        else this.classes.delete(c);
      },
      contains(c) { return this.classes.has(c); }
    },
    addEventListener(ev, fn) { listeners[ev] = fn; },
    querySelectorAll() { return []; },
    appendChild(opt) { this.options.push(opt); },
    replaceChildren() {},
    setAttribute() {},
    removeAttribute() {}
  };
}

test('Cloud API & DB support runtime country schema registration (SG), VN/Global provisioning, dynamic tax returns & audit chain', async () => {
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;

  try {
    // 1. Register a brand-new Singapore (SG) statutory schema at runtime via API (no code edits)
    const sgSchemaRes = await fetch(`${baseUrl}/api/country-erp/schemas/SG`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Singapore (SG) — IRAS GST 9% & SFRS',
        shortName: 'Singapore (SG)',
        status: 'READY',
        taxEngine: 'SG_IRAS_GST_9',
        einvoiceStandard: 'SG_INVOICENOW_PINT',
        defaults: {
          functionalCurrency: 'SGD',
          reportingCurrency: 'SGD',
          fxSource: 'FRANKFURTER',
          dateFormat: 'YYYY-MM-DD',
          fiscalYearStartMonth: 1,
          accountingStandard: 'IFRS',
          defaultTaxRate: '9',
          einvoiceStandard: 'SG_INVOICENOW_PINT',
          einvoiceProvider: 'storecove',
          returnType: 'SG_GST_F5',
          returnMethod: 'STANDARD'
        },
        onboardingSchema: {
          selectLabel: 'Singapore (SG) — IRAS GST 9% & InvoiceNow',
          taxIdField: {
            label: 'GST Registration No. / UEN',
            placeholder: '202612345A',
            lookupLabel: 'Validate UEN',
            lookupSupported: true,
            pattern: '^[0-9A-Z]{8,12}$'
          },
          statutoryFields: [
            { key: 'uen', label: 'ACRA UEN', type: 'text', defaultValue: '', mono: true },
            { key: 'irasSubmissionMode', label: 'IRAS Filing Mode', type: 'select', defaultValue: 'GST_F5', options: [{ value: 'GST_F5', label: 'GST F5 Quarterly Return' }] }
          ]
        },
        statutoryDefaults: {
          taxCodes: [
            { code: 'SR', name: 'Standard-Rated Supplies (9% GST)', taxType: 'OUTPUT_TAX', taxGroup: 'GST_OUTPUT', rate: 0.09, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '2110', subItemCode: 'BOX_1', saleGrossBox: 'BOX_1', saleTaxBox: 'BOX_6' },
            { code: 'ZR', name: 'Zero-Rated Supplies (0% GST)', taxType: 'EXEMPT', taxGroup: 'GST_ZERO', rate: 0, isRecoverable: true, peppolTaxCategory: 'Z', glAccountCode: '4100', subItemCode: 'BOX_2', saleGrossBox: 'BOX_2' },
            { code: 'TX', name: 'Taxable Purchases (9% GST Input)', taxType: 'INPUT_TAX', taxGroup: 'GST_INPUT', rate: 0.09, isRecoverable: true, peppolTaxCategory: 'S', glAccountCode: '2120', subItemCode: 'BOX_5', purchaseGrossBox: 'BOX_5', purchaseTaxBox: 'BOX_7' }
          ]
        }
      })
    });
    assert.equal(sgSchemaRes.status, 200);
    const sgSchemaBody = await sgSchemaRes.json();
    assert.equal(sgSchemaBody.schema.countryCode, 'SG');
    assert.equal(sgSchemaBody.schema.status, 'READY');
    assert.equal(sgSchemaBody.schema.defaults.functionalCurrency, 'SGD');

    // Verify GET /api/onboarding/country-flows?country=SG returns hydrated runtime schema
    const flowRes = await fetch(`${baseUrl}/api/onboarding/country-flows?country=SG`);
    const flowData = await flowRes.json();
    assert.equal(flowRes.status, 200);
    assert.equal(flowData.flow.status, 'READY');
    assert.equal(flowData.flow.functionalCurrency, 'SGD');

    // 2. Onboard an SG tenant without overriding functionalCurrency -> hydrated dynamically from SG schema!
    const createSgRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-dyn' },
      body: JSON.stringify({
        webId: 'WEB-1122334455667788',
        openingMode: 'later',
        company: {
          country: 'SG',
          companyName: 'Merlion Foods Pte Ltd',
          email: 'finance@merlionfoods.sg',
          taxCode: '202612345A',
          fiscalYear: 2026,
          statutoryProfile: { uen: '202612345A', irasSubmissionMode: 'GST_F5' }
        },
        branch: { storeName: 'Marina Bay Flagship', deptCode: 'SG01', warehouseCode: 'WH-SG01' },
        admin: { username: 'sgadmin', password: 'Password123' },
        integrations: { vatProvider: 'storecove' }
      })
    });
    const createdSg = await createSgRes.json();
    assert.equal(createSgRes.status, 201, createdSg.message);
    assert.equal(createdSg.countryFlow.country, 'SG');
    assert.equal(createdSg.countryFlow.status, 'READY');
    assert.equal(createdSg.countryFlow.bundle.legalEntity.baseCurrency, 'SGD');
    assert.equal(createdSg.countryFlow.bundle.taxCodes.length, 3);

    // Authenticate SG admin
    const loginSgRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-sg-dyn' },
      body: JSON.stringify({ args: ['sgadmin', 'Password123', 'WEB-1122334455667788', createdSg.tenantCode] })
    });
    const sgToken = (await loginSgRes.json()).data.purchaseSession;
    assert.ok(sgToken);
    const sgHeaders = {
      'Content-Type': 'application/json',
      'X-Client-Id': 'CLT-sg-dyn',
      'X-Session-Token': sgToken
    };

    // Create SG Customer & Supplier, issue AR & AP invoices, generate E-Invoice XML, lodge GST F5 Return
    const sgCust = (await (await fetch(`${baseUrl}/api/country-erp/contacts`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({ contactType: 'CUSTOMER', legalName: 'Raffles Bistro Pte Ltd', countryCode: 'SG', taxId: '201099887B', isGstRegistered: true })
    })).json()).data;

    const sgInv1 = (await (await fetch(`${baseUrl}/api/country-erp/invoices`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({
        direction: 'AR',
        contactId: sgCust.id,
        invoiceNumber: 'SG-INV-001',
        issueDate: '2026-04-15',
        lines: [
          { description: 'Local Catering Supply', quantity: 10, unitPriceExclTax: 100, taxCode: 'SR' },
          { description: 'Export Goods', quantity: 1, unitPriceExclTax: 500, taxCode: 'ZR' }
        ]
      })
    })).json()).data;
    assert.equal(sgInv1.subtotalExclTax, 1500);
    assert.equal(sgInv1.totalTaxAmount, 90); // 9% on 1000 only

    const sgSup = (await (await fetch(`${baseUrl}/api/country-erp/contacts`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({ contactType: 'SUPPLIER', legalName: 'Jurong Cold Chain Pte Ltd', countryCode: 'SG', taxId: '200511223K', isGstRegistered: true })
    })).json()).data;

    await fetch(`${baseUrl}/api/country-erp/invoices`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({
        direction: 'AP',
        contactId: sgSup.id,
        invoiceNumber: 'SG-BILL-001',
        issueDate: '2026-04-20',
        lines: [{ description: 'Cold Storage Fees', quantity: 1, unitPriceExclTax: 400, taxCode: 'TX' }]
      })
    });

    const einvRes = await fetch(`${baseUrl}/api/country-erp/invoices/${sgInv1.id}/einvoice`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({})
    });
    const einvData = await einvRes.json();
    assert.equal(einvRes.status, 200);
    assert.match(einvData.xml, /SG_INVOICENOW_PINT/);
    assert.match(einvData.xml, /SG-INV-001/);

    const retRes = await fetch(`${baseUrl}/api/country-erp/tax-returns/lodge`, {
      method: 'POST',
      headers: sgHeaders,
      body: JSON.stringify({ periodStart: '2026-04-01', periodEnd: '2026-06-30' })
    });
    const retData = (await retRes.json()).data;
    assert.equal(retRes.status, 201);
    assert.equal(retData.returnType, 'SG_GST_F5');
    assert.equal(retData.boxes.BOX_1, 1000);
    assert.equal(retData.boxes.BOX_2, 500);
    assert.equal(retData.boxes.BOX_5, 400);
    assert.equal(retData.boxes.BOX_6, 90);
    assert.equal(retData.boxes.BOX_7, 36);
    assert.equal(retData.netTaxPayable, 54); // 90 output - 36 input

    const auditSg = await (await fetch(`${baseUrl}/api/country-erp/audit-logs`, { headers: sgHeaders })).json();
    assert.equal(auditSg.chainValid, true);
    assert.equal(auditSg.countryCode, 'SG');

    // 3. Provision a Vietnam (VN) tenant -> also receives Cloud legal_entities + VN_VAT_01 mapping rules!
    const createVnRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-vn-dyn' },
      body: JSON.stringify({
        webId: 'WEB-9988776655443322',
        openingMode: 'zero',
        company: {
          country: 'VN',
          companyName: 'Cong ty TNHH Thuong Mai Viet',
          email: 'acct@viettrade.vn',
          taxCode: '0312345678',
          fiscalYear: 2026,
          statutoryProfile: { taxFilingMethod: 'DEDUCTION', einvoiceCircular: 'ND123_TT78' }
        },
        branch: { storeName: 'Chi nhanh Q1', deptCode: 'HCM01', warehouseCode: 'WH-HCM01' },
        admin: { username: 'vnadmin', password: 'Password123' },
        integrations: { vatProvider: 'gdt_tvan' }
      })
    });
    const createdVn = await createVnRes.json();
    assert.equal(createVnRes.status, 201);
    assert.equal(createdVn.countryFlow.country, 'VN');
    assert.equal(createdVn.countryFlow.bundle.legalEntity.baseCurrency, 'VND');
    assert.equal(createdVn.countryFlow.bundle.taxCodes.length, 5);
  } finally {
    await srv.stop();
  }
});

test('Onboarding UI renders dynamic statutory fields from metadata without hardcoded #auOnboardingConfigBox', () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'onboarding.html'), 'utf8');
  assert.equal(/id="auOnboardingConfigBox"/.test(html), false, 'Hardcoded #auOnboardingConfigBox must be removed');
  assert.match(html, /id="countryStatutoryConfigBox"/);
  assert.match(html, /id="countryStatutoryFieldsGrid"/);

  const scriptStart = html.indexOf('const ONBOARDING_COUNTRY_SCHEMAS = {');
  const scriptEnd = html.indexOf('window.syncOnboardingLocationUi = syncOnboardingLocationUi;', scriptStart);
  assert.notEqual(scriptStart, -1);
  assert.notEqual(scriptEnd, -1);

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeDomElement(id));
    return elements.get(id);
  };
  const sandbox = {
    $: getEl,
    document: {
      getElementById: getEl,
      createElement: () => makeDomElement()
    },
    window: {},
    state: { country: 'VN', statutoryProfile: {} },
    escapeOnboardingAttr: v => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(
    html.slice(scriptStart, scriptEnd + 'window.syncOnboardingLocationUi = syncOnboardingLocationUi;'.length),
    sandbox
  );

  // Switch to VN -> renders VN taxFilingMethod & einvoiceCircular dynamically
  sandbox.syncOnboardingLocationUi('VN');
  assert.match(getEl('countryStatutoryFieldsGrid').innerHTML, /cStat_taxFilingMethod/);
  assert.match(getEl('countryStatutoryFieldsGrid').innerHTML, /cStat_einvoiceCircular/);
  assert.equal(getEl('cTaxCodeLabel').textContent, 'Mã số thuế');

  // Switch to AU -> renders AU ABN / BAS / Peppol fields dynamically
  sandbox.syncOnboardingLocationUi('AU');
  assert.match(getEl('countryStatutoryFieldsGrid').innerHTML, /cStat_isGstRegistered/);
  assert.match(getEl('countryStatutoryFieldsGrid').innerHTML, /cStat_basMethod/);
  assert.match(getEl('cTaxCodeLabel').textContent, /ABN/);
  assert.equal(getEl('btnLookupMst').textContent, 'Kiểm tra ABN');

  // Register custom runtime schema for JP -> dynamically adds select option & renders custom fields
  sandbox.registerOnboardingCountrySchema({
    countryCode: 'JP',
    status: 'READY',
    defaults: { fiscalYearStartMonth: 4, accountingStandard: 'JGAAP', defaultTaxRate: '10', einvoiceProvider: 'peppol_jp' },
    onboardingSchema: {
      selectLabel: 'Japan (JP) — Qualified Invoice & Consumption Tax 10%',
      taxIdField: { label: 'T-Number (Qualified Invoice Issuer)', placeholder: 'T1234567890123', lookupLabel: 'Verify T-Number', lookupSupported: true },
      accountingStandardOptions: [{ value: 'JGAAP', label: 'Japanese GAAP' }],
      taxRateOptions: [{ value: '10', label: '10% Standard Consumption Tax' }],
      einvoiceProviderOptions: [{ value: 'peppol_jp', label: 'JP PINT Access Point' }],
      statutoryPanelTitle: 'Japan Qualified Invoice System (NTA)',
      statutoryPanelBadge: 'JGAAP • 10% Tax',
      statutoryFields: [
        { key: 'qualifiedInvoiceNo', label: 'NTA Qualified Issuer No.', type: 'text', defaultValue: 'T', mono: true }
      ]
    }
  });
  sandbox.syncOnboardingLocationUi('JP');
  assert.match(getEl('countryStatutoryFieldsGrid').innerHTML, /cStat_qualifiedInvoiceNo/);
  assert.equal(getEl('countryStatutoryTitle').textContent, 'Japan Qualified Invoice System (NTA)');
  assert.equal(getEl('cAccStandard').value, 'JGAAP');
});

test('Settings UI dynamically updates table columns, filters & currency brackets per country schema', () => {
  const settingsJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_settings.html'), 'utf8');
  const locStart = settingsJs.indexOf('const taxLocalizationState = {');
  const locEnd = settingsJs.indexOf('window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;', locStart);
  const helperStart = settingsJs.indexOf('function defaultFunctionalCurrencyForCountry(rawCountry)');
  const helperEnd = settingsJs.indexOf('function populateSettingsFormFromConfig(cfg)', helperStart);

  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, makeDomElement(id));
    return elements.get(id);
  };
  const sandbox = {
    document: { getElementById: getEl },
    window: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null },
    updateBusinessIndustrySettingsPreview() {},
    showToast() {},
    console
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(settingsJs.slice(locStart, locEnd + 'window.syncLocationLocalizationBanner = syncLocationLocalizationBanner;'.length), sandbox);
  vm.runInContext(settingsJs.slice(helperStart, helperEnd), sandbox);

  sandbox.onGlobalCountryChange('VN');
  assert.match(getEl('taxScheduleTableHead').innerHTML, /Tiểu mục NSNN/);
  assert.match(getEl('taxScheduleGroupFilter').innerHTML, /VAT_OUTPUT/);
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  assert.match(getEl('incomeTaxBracketsTableHead').innerHTML, /Biểu tính thuế theo tháng \(VND\)/);
  assert.equal(getEl('lblVatInvoiceForm').textContent, 'Mẫu số hóa đơn');

  sandbox.onGlobalCountryChange('AU');
  assert.match(getEl('taxScheduleTableHead').innerHTML, /Chỉ tiêu BAS \/ Peppol/);
  assert.match(getEl('taxScheduleTableHead').innerHTML, /TK AASB/);
  assert.match(getEl('taxScheduleGroupFilter').innerHTML, /GST_OUTPUT/);
  sandbox.switchTaxCatalogSubtab('income_tax_brackets');
  assert.match(getEl('incomeTaxBracketsTableHead').innerHTML, /Ngưỡng thu nhập tháng \(AUD\)/);
  assert.equal(getEl('itbMonthlyFrom').step, '100');
  assert.equal(getEl('lblVatInvoiceForm').textContent, 'Peppol Spec / Profile');

  // Dynamically register SG schema & verify table head switches immediately
  sandbox.registerClientCountrySchema('SG', {
    status: 'READY',
    badgeLabel: 'SG • IRAS GST',
    defaults: { functionalCurrency: 'SGD', accStandard: 'IFRS', vatRate: '9' },
    taxSchedule: {
      columns: [
        { key: 'stt', label: 'STT', align: 'center', mono: true },
        { key: 'taxCode', label: 'IRAS Code', align: 'left', mono: true, tone: 'emerald' },
        { key: 'taxName', label: 'IRAS Tax Supply', align: 'left' },
        { key: 'treasuryItemCode', label: 'GST F5 Box', align: 'center', mono: true, tone: 'sky' }
      ],
      groupFilterOptions: [{ value: 'ALL', label: 'All IRAS GST Groups' }]
    },
    previews: {
      taxSchedule: [{ taxCode: 'SR', taxName: 'Standard-Rated 9%', treasuryItemCode: 'BOX_6', taxGroup: 'GST_OUTPUT' }]
    }
  });
  sandbox.onGlobalCountryChange('SG');
  assert.match(getEl('taxScheduleTableHead').innerHTML, /IRAS Code/);
  assert.match(getEl('taxScheduleTableHead').innerHTML, /GST F5 Box/);
  assert.match(getEl('taxScheduleTableBody').innerHTML, /BOX_6/);
});

test('Accounting backend and client JS resolve country-specific account roles & cash denominations without hardcoding', () => {
  const sheets = {
    Config_System: [
      ['Category', 'Key', 'Value'],
      ['SYSTEM', 'country', 'AU'],
      ['SYSTEM', 'accStandard', 'AASB'],
      ['SYSTEM', 'functionalCurrency', 'AUD']
    ],
    StoreConfigs: [
      ['StoreCode', 'StoreName', 'Address', 'Phone', 'TaxCode', 'BankBin', 'BankName', 'BankAccount', 'AccountHolder', 'Active'],
      ['SYD01', 'Sydney Flagship', '1 Martin Pl', '+61280001234', '51824753556', '', 'CBA', '062000123456', 'Southern Cross', 'TRUE']
    ],
    AccountMappings: [
      ['AccountCode', 'AccountName', 'NormalSide', 'OpeningBalanceRequired', 'Active'],
      ['1110', 'Cash on Hand', 'DEBIT', true, true],
      ['1120', 'Cash at Bank (AUD)', 'DEBIT', true, true],
      ['1200', 'Accounts Receivable', 'DEBIT', true, true],
      ['2000', 'Accounts Payable', 'CREDIT', true, true],
      ['4100', 'Sales Revenue', 'CREDIT', true, true]
    ]
  };
  const makeSheet = (name, rows) => ({
    getName: () => name,
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) })
  });
  const sheetMap = new Map(Object.entries(sheets).map(([k, v]) => [k, makeSheet(k, v)]));
  const ss = { getSheetByName: name => sheetMap.get(name) || null };
  const gsCtx = vm.createContext({
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    getDataSpreadsheet_: () => ss,
    purchaseRequireActor_: () => ({ username: 'auadmin', role: 'admin', store: 'ALL', branch: 'ALL', isGlobal: true })
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT_DIR, 'accounting_backend.gs'), 'utf8'), gsCtx);

  const ctxRes = gsCtx.accountingGetContext('tok');
  assert.equal(ctxRes.success, true);
  assert.equal(ctxRes.data.accountRoles.cash, '1110');
  assert.equal(ctxRes.data.accountRoles.bank, '1120');
  assert.equal(ctxRes.data.accountRoles.revenue, '4100');
  assert.equal(ctxRes.data.accountRoles.payable, '2000');
  assert.ok(ctxRes.data.cashDenominations.includes(0.05));

  // Verify client accounting JS applies dynamic roles & AUD denominations cleanly
  const modalHtml = fs.readFileSync(path.join(ROOT_DIR, 'modal_accounting.html'), 'utf8');
  assert.equal(/i18n\.t\(/.test(modalHtml), false, 'modal_accounting.html must stay clean of i18n.t(...) literals');

  const accJs = fs.readFileSync(path.join(ROOT_DIR, 'js_module_accounting.html'), 'utf8');
  const scriptCode = accJs.match(/<script>([\s\S]*)<\/script>/)[1];
  const domMap = new Map();
  const getEl = id => {
    if (!domMap.has(id)) domMap.set(id, makeDomElement(id));
    return domMap.get(id);
  };
  const clientCtx = vm.createContext({
    document: {
      body: { classList: { add() {}, remove() {} } },
      getElementById: getEl,
      querySelectorAll: () => [],
      addEventListener() {}
    },
    window: {
      systemConfig: { country: 'AU', functionalCurrency: 'AUD', accStandard: 'AASB' },
      SequentialModalManager: { notifyClosed() {} }
    },
    localStorage: { getItem: () => null },
    sessionStorage: { getItem: () => 'tok' },
    google: {
      script: {
        run: new Proxy({}, {
          get(_t, prop) {
            if (prop === 'withSuccessHandler') return cb => { clientCtx.__ok = cb; return clientCtx.google.script.run; };
            if (prop === 'withFailureHandler') return () => clientCtx.google.script.run;
            return () => {
              if (prop === 'accountingGetContext' && clientCtx.__ok) clientCtx.__ok(ctxRes);
              else if (prop === 'setupAccountingBackend' && clientCtx.__ok) clientCtx.__ok({ success: true });
            };
          }
        })
      }
    },
    showToast() {},
    setTimeout: fn => { fn(); return 0; },
    console
  });
  clientCtx.window.document = clientCtx.document;
  vm.runInContext(scriptCode, clientCtx);

  clientCtx.window.openAccountingOverviewModal();
  assert.match(getEl('acctKpiCashTitle').innerText, /1110/);
  assert.match(getEl('acctKpiBankTitle').innerText, /1120/);
  assert.match(getEl('acctLiveStandardBadge').innerText, /AASB/);

  clientCtx.window.openCreateReceiptModal();
  assert.equal(getEl('receiptFormDebit').value, '1110');
  assert.equal(getEl('receiptFormCredit').value, '4100');

  clientCtx.window.openCreateShiftReconcileModal();
  assert.match(getEl('shiftDenominationTableBody').innerHTML, /denomSubtotal_0_05/);
});
