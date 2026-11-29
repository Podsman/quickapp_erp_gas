const assert = require('node:assert/strict');
const test = require('node:test');
const { startCloudServer } = require('../server/index.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');
const {
  auTaxRuleEngine,
  pintAnzXmlGenerator,
  auBasAndPayrollEngine
} = require('../server/country-flows/index.cjs');

// Official valid test ABNs (ATO example ABN: 51 824 753 556, Commonwealth Bank: 48 123 123 124)
const VALID_AU_ENTITY_ABN = '51 824 753 556';
const VALID_AU_CUSTOMER_ABN = '48 123 123 124';
const INVALID_AU_ABN = '51 824 753 557';

test('ATO 11-digit ABN and ASIC 9-digit ACN checksum validation', () => {
  assert.equal(auTaxRuleEngine.isValidAustralianABN(VALID_AU_ENTITY_ABN), true);
  assert.equal(auTaxRuleEngine.isValidAustralianABN(VALID_AU_CUSTOMER_ABN), true);
  assert.equal(auTaxRuleEngine.isValidAustralianABN(INVALID_AU_ABN), false);
  assert.equal(auTaxRuleEngine.isValidAustralianABN('12345'), false);
  assert.equal(auTaxRuleEngine.isValidAustralianABN(null), false);

  assert.equal(auTaxRuleEngine.isValidAustralianACN('000000019'), true);
  assert.equal(auTaxRuleEngine.isValidAustralianACN('000000018'), false);
});

test('Australia Tax Rule Engine enforces GST registration, $1,000 GSTR 2013/1, RCTI, Adjustment Note, and 47% No-ABN Withholding', () => {
  const auEntity = {
    legalName: 'xPods Australia Pty Ltd',
    abn: VALID_AU_ENTITY_ABN,
    peppolEndpointId: '0151:51824753556',
    address: { streetName: '100 Barangaroo Ave', cityName: 'Sydney', postalZone: '2000', stateCode: 'NSW', countryCode: 'AU' }
  };

  // 1. Unregistered GST entity cannot issue TAX_INVOICE
  const unreg = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AR',
    requestedCategory: 'TAX_INVOICE',
    invoiceNumber: 'INV-001',
    issueDate: '2026-07-15',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: false },
    seller: auEntity,
    buyer: { legalName: 'Small Buyer', address: { countryCode: 'AU' } },
    lines: [{ description: 'Consulting', quantity: 1, unitPriceExclTax: 500, taxCode: 'GST', taxRate: 0.1, peppolTaxCategory: 'S' }]
  });
  assert.equal(unreg.isValid, false);
  assert.ok(unreg.errors.some(e => e.includes('chưa đăng ký GST')));

  // 2. AR Tax Invoice >= $1,000 AUD (including via FX conversion) requires buyer name or valid ABN
  const missingBuyerOver1000 = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AR',
    requestedCategory: 'TAX_INVOICE',
    invoiceNumber: 'INV-002',
    issueDate: '2026-07-15',
    currency: 'USD',
    fxRate: 1.55,
    entityTaxProfile: { isGstRegistered: true },
    seller: auEntity,
    buyer: { legalName: '', abn: '', address: { countryCode: 'AU' } },
    lines: [{ description: 'Hardware', quantity: 1, unitPriceExclTax: 700, taxCode: 'GST', taxRate: 0.1, peppolTaxCategory: 'S' }]
  });
  assert.equal(missingBuyerOver1000.isValid, false);
  assert.ok(missingBuyerOver1000.errors.some(e => e.includes('GSTR 2013/1')));

  // 3. Adjustment Note requires referenceInvoiceNumber & adjustmentReason
  const badAdj = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AR',
    requestedCategory: 'ADJUSTMENT_NOTE',
    invoiceNumber: 'CR-001',
    issueDate: '2026-07-20',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller: auEntity,
    buyer: { legalName: 'Melbourne Cafe Pty Ltd', abn: VALID_AU_CUSTOMER_ABN, address: { countryCode: 'AU' } },
    lines: [{ description: 'Returned goods', quantity: 1, unitPriceExclTax: 100, taxCode: 'GST', taxRate: 0.1, peppolTaxCategory: 'S' }]
  });
  assert.equal(badAdj.isValid, false);
  assert.equal(badAdj.errors.length, 2);

  // 4. RCTI without active agreement is rejected
  const badRcti = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AP',
    requestedCategory: 'RCTI',
    invoiceNumber: 'RCTI-001',
    issueDate: '2026-07-20',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller: { legalName: 'Farm Grower Pty Ltd', abn: VALID_AU_CUSTOMER_ABN, address: { countryCode: 'AU' } },
    buyer: auEntity,
    supplierMeta: { rctiAgreementActive: false },
    lines: [{ description: 'Produce', quantity: 10, unitPriceExclTax: 50, taxCode: 'FRE', taxRate: 0, peppolTaxCategory: 'Z' }]
  });
  assert.equal(badRcti.isValid, false);
  assert.ok(badRcti.errors.some(e => e.includes('RCTI')));

  // 5. AP invoice > $75 AUD from AU supplier without ABN and without exemption triggers 47% No-ABN withholding
  const noAbnAp = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AP',
    requestedCategory: 'REGULAR_INVOICE',
    invoiceNumber: 'BILL-001',
    issueDate: '2026-07-22',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller: { legalName: 'Unregistered Contractor', abn: '', address: { countryCode: 'AU' } },
    buyer: auEntity,
    supplierMeta: { noAbnExemptionReason: null },
    lines: [{ description: 'Maintenance service', quantity: 1, unitPriceExclTax: 200, taxCode: 'N-T', taxRate: 0, peppolTaxCategory: 'O' }]
  });
  assert.equal(noAbnAp.isValid, true);
  assert.equal(noAbnAp.withholdingTaxRate, 0.47);
  assert.equal(noAbnAp.withholdingTaxAmount, 94);
  assert.equal(noAbnAp.netPayableAmount, 106);

  // 6. AP invoice with STATEMENT_BY_SUPPLIER exemption or <= $75 AUD has 0 withholding
  const exemptAp = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AP',
    requestedCategory: 'REGULAR_INVOICE',
    invoiceNumber: 'BILL-002',
    issueDate: '2026-07-22',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller: { legalName: 'Hobbyist Supplier', abn: '', address: { countryCode: 'AU' } },
    buyer: auEntity,
    supplierMeta: { noAbnExemptionReason: 'STATEMENT_BY_SUPPLIER' },
    lines: [{ description: 'Artwork', quantity: 1, unitPriceExclTax: 200, taxCode: 'N-T', taxRate: 0, peppolTaxCategory: 'O' }]
  });
  assert.equal(exemptAp.isValid, true);
  assert.equal(exemptAp.withholdingTaxAmount, 0);
  assert.equal(exemptAp.netPayableAmount, 200);
});

test('Peppol PINT A-NZ XML generator creates valid UBL 2.1 Invoice & CreditNote with SHA-256 hash', () => {
  const seller = {
    legalName: 'xPods Australia Pty Ltd',
    abn: VALID_AU_ENTITY_ABN,
    peppolEndpointId: '0151:51824753556',
    address: { streetName: '100 Barangaroo Ave', cityName: 'Sydney', postalZone: '2000', stateCode: 'NSW', countryCode: 'AU' }
  };
  const buyer = {
    legalName: 'Melbourne Retail Pty Ltd',
    abn: VALID_AU_CUSTOMER_ABN,
    peppolEndpointId: '0151:48123123124',
    address: { streetName: '200 Collins St', cityName: 'Melbourne', postalZone: '3000', stateCode: 'VIC', countryCode: 'AU' }
  };

  const evaluated = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AR',
    requestedCategory: 'TAX_INVOICE',
    invoiceNumber: 'INV-AU-1001',
    issueDate: '2026-08-01',
    dueDate: '2026-08-31',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller,
    buyer,
    lines: [
      { lineNumber: 1, itemCode: 'SKU-1', description: 'Cloud ERP License', quantity: 2, unitCode: 'EA', unitPriceExclTax: 600, taxCode: 'GST', taxRate: 0.1, peppolTaxCategory: 'S' },
      { lineNumber: 2, itemCode: 'SKU-2', description: 'Basic Food Item', quantity: 1, unitCode: 'EA', unitPriceExclTax: 100, taxCode: 'FRE', taxRate: 0, peppolTaxCategory: 'Z' }
    ]
  });
  assert.equal(evaluated.isValid, true);
  assert.equal(evaluated.subtotalExclTax, 1300);
  assert.equal(evaluated.totalTaxAmount, 120);
  assert.equal(evaluated.totalInclTax, 1420);

  const xmlRes = pintAnzXmlGenerator.generatePeppolPintAnzXml({
    invoiceId: 'inv-uuid-1',
    invoiceNumber: 'INV-AU-1001',
    issueDate: '2026-08-01',
    dueDate: '2026-08-31',
    currency: 'AUD',
    buyerReference: 'PO-9988',
    seller,
    buyer,
    payment: { bsb: '062-000', accountNumber: '12345678', accountName: 'xPods AU' },
    evaluated
  });

  assert.equal(xmlRes.rootElement, 'Invoice');
  assert.match(xmlRes.xml, /urn:peppol:pint:billing-1@aunz-1/);
  assert.match(xmlRes.xml, /<cbc:EndpointID schemeID="0151">51824753556<\/cbc:EndpointID>/);
  assert.match(xmlRes.xml, /<cbc:InvoiceTypeCode>380<\/cbc:InvoiceTypeCode>/);
  assert.match(xmlRes.xml, /<cbc:ID>062-000 12345678<\/cbc:ID>/);
  assert.match(xmlRes.xml, /<cbc:TaxInclusiveAmount currencyID="AUD">1420\.00<\/cbc:TaxInclusiveAmount>/);
  assert.equal(xmlRes.sha256Hash.length, 64);

  const adjEvaluated = auTaxRuleEngine.evaluateAustralianTaxRules({
    direction: 'AR',
    requestedCategory: 'ADJUSTMENT_NOTE',
    invoiceNumber: 'CR-AU-1001',
    referenceInvoiceNumber: 'INV-AU-1001',
    adjustmentReason: 'Damaged items returned',
    issueDate: '2026-08-05',
    currency: 'AUD',
    entityTaxProfile: { isGstRegistered: true },
    seller,
    buyer,
    lines: [{ lineNumber: 1, description: 'Credit', quantity: 1, unitCode: 'EA', unitPriceExclTax: 200, taxCode: 'GST', taxRate: 0.1, peppolTaxCategory: 'S' }]
  });
  const crXml = pintAnzXmlGenerator.generatePeppolPintAnzXml({
    invoiceId: 'cr-uuid-1',
    invoiceNumber: 'CR-AU-1001',
    referenceInvoiceNumber: 'INV-AU-1001',
    issueDate: '2026-08-05',
    currency: 'AUD',
    seller,
    buyer,
    evaluated: adjEvaluated
  });
  assert.equal(crXml.rootElement, 'CreditNote');
  assert.match(crXml.xml, /<cbc:CreditNoteTypeCode>381<\/cbc:CreditNoteTypeCode>/);
  assert.match(crXml.xml, /<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-AU-1001<\/cbc:ID>/);
});

test('STP Phase 2 & Payday Super (12% SG + 7 business days) and End-to-End AU Cloud API Flow (Onboarding, Invoices, Anti-ESST, Peppol, BAS, Audit Chain)', async () => {
  // Payday Super calculation check (Friday 2026-07-03 + 7 business days = Tuesday 2026-07-14)
  assert.equal(auBasAndPayrollEngine.addAustralianBusinessDays('2026-07-03', 7), '2026-07-14');

  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ port: 0, listenHost: '127.0.0.1', storage });
  const baseUrl = srv.url;

  try {
    // 1. Validate ABN endpoint
    const abnBadRes = await fetch(`${baseUrl}/api/onboarding/lookup-tax`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'AU', taxCode: INVALID_AU_ABN })
    });
    assert.equal(abnBadRes.status, 400);

    const abnOkRes = await fetch(`${baseUrl}/api/onboarding/lookup-tax`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'AU', taxCode: VALID_AU_ENTITY_ABN })
    });
    const abnOk = await abnOkRes.json();
    assert.equal(abnOkRes.status, 200);
    assert.equal(abnOk.result.peppolParticipantId, '0151:51824753556');

    // 2. Provision AU tenant via Onboarding
    const createRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-e2e' },
      body: JSON.stringify({
        webId: 'WEB-aabb1122ccdd3344',
        openingMode: 'zero',
        company: {
          country: 'AU',
          companyName: 'Southern Cross Gourmet Pty Ltd',
          email: 'finance@southerncross.com.au',
          taxCode: VALID_AU_ENTITY_ABN,
          acn: '000000019',
          isGstRegistered: true,
          accountingBasis: 'ACCRUAL',
          reportingFrequency: 'QUARTERLY',
          basMethod: 'FULL',
          fiscalYear: 2026
        },
        branch: { storeName: 'Sydney Barangaroo', deptCode: 'SYD', warehouseCode: 'WH-SYD' },
        admin: { username: 'auadmin', password: 'Password123' },
        integrations: { vatProvider: 'storecove' }
      })
    });
    const created = await createRes.json();
    assert.equal(createRes.status, 201, created.message);
    assert.equal(created.countryFlow.country, 'AU');
    assert.equal(created.countryFlow.bundle.legalEntity.fiscalYearStartMonth, 7);
    assert.equal(created.countryFlow.bundle.taxCodes.length, 6);

    // Login
    const loginRes = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-au-e2e' },
      body: JSON.stringify({ args: ['auadmin', 'Password123', 'WEB-aabb1122ccdd3344', created.tenantCode] })
    });
    const loginData = (await loginRes.json()).data;
    assert.equal(loginData.success, true, loginData.message);
    const sessionToken = loginData.purchaseSession;
    assert.ok(sessionToken);
    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Client-Id': 'CLT-au-e2e',
      'X-Session-Token': sessionToken
    };

    // Check Go-Live preflight for AU tenant is READY
    const preflightRes = await fetch(`${baseUrl}/api/rpc/systemRunGoLivePreflight`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ args: [2026, sessionToken] })
    });
    const preflight = (await preflightRes.json()).data;
    assert.equal(preflight.code, 'GO_LIVE_READY', JSON.stringify(preflight.data));

    // 3. Create Contacts (Customer with ABN + Unregistered AU Supplier + RCTI Supplier)
    const custRes = await fetch(`${baseUrl}/api/au/contacts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactType: 'CUSTOMER',
        legalName: 'Melbourne Hospitality Pty Ltd',
        countryCode: 'AU',
        taxId: VALID_AU_CUSTOMER_ABN,
        isGstRegistered: true,
        billingAddress: { streetName: '10 Collins St', cityName: 'Melbourne', postalZone: '3000', stateCode: 'VIC', countryCode: 'AU' }
      })
    });
    const customer = (await custRes.json()).data;
    assert.equal(custRes.status, 201);

    const noAbnSupRes = await fetch(`${baseUrl}/api/au/contacts`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactType: 'SUPPLIER',
        legalName: 'Local Handyman',
        countryCode: 'AU',
        taxId: ''
      })
    });
    const noAbnSup = (await noAbnSupRes.json()).data;

    // 4. Create AR Tax Invoice ($1,000 + $100 GST) + Export Sale ($500 EXP) + Adjustment Note (-$220 incl $20 GST)
    const arInvRes = await fetch(`${baseUrl}/api/au/invoices`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactId: customer.id,
        direction: 'AR',
        documentCategory: 'TAX_INVOICE',
        invoiceNumber: 'INV-2026-0001',
        issueDate: '2026-07-10',
        status: 'ISSUED',
        lines: [
          { description: 'Wholesale Coffee', quantity: 10, unitCode: 'KGM', unitPriceExclTax: 100, taxCode: 'GST' },
          { description: 'Export Tea', quantity: 5, unitCode: 'KGM', unitPriceExclTax: 100, taxCode: 'EXP' }
        ]
      })
    });
    const arInv = (await arInvRes.json()).data;
    assert.equal(arInvRes.status, 201);
    assert.equal(arInv.subtotalExclTax, 1500);
    assert.equal(arInv.totalTaxAmount, 100);
    assert.equal(arInv.totalInclTax, 1600);

    // Anti-ESST immutability check: cannot DELETE or mutate financial fields of ISSUED invoice
    const delIssuedRes = await fetch(`${baseUrl}/api/au/invoices/${arInv.id}`, {
      method: 'DELETE',
      headers: authHeaders
    });
    assert.equal(delIssuedRes.status, 409);

    const tamperRes = await fetch(`${baseUrl}/api/au/invoices/${arInv.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ subtotalExclTax: 100 })
    });
    assert.equal(tamperRes.status, 409);

    // Payment status update IS allowed
    const payUpdRes = await fetch(`${baseUrl}/api/au/invoices/${arInv.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'PAID', paidAmount: 1600, paidDate: '2026-07-15' })
    });
    assert.equal(payUpdRes.status, 200);

    // Generate & store Peppol PINT A-NZ XML
    const peppolRes = await fetch(`${baseUrl}/api/au/invoices/${arInv.id}/peppol-xml`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ buyerReference: 'BUYER-REF-01', payment: { bsb: '062-000', accountNumber: '99887766' } })
    });
    const peppolData = await peppolRes.json();
    assert.equal(peppolRes.status, 200);
    assert.equal(peppolData.transmission.pintSpecVersion, 'PINT-A-NZ-1.1');
    assert.equal(peppolData.sha256Hash.length, 64);

    // Issue Adjustment Note (-$200 excl, -$20 GST)
    const adjRes = await fetch(`${baseUrl}/api/au/invoices`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactId: customer.id,
        direction: 'AR',
        documentCategory: 'ADJUSTMENT_NOTE',
        invoiceNumber: 'CR-2026-0001',
        referenceInvoiceId: arInv.id,
        adjustmentReason: 'Quantity shortage credit',
        issueDate: '2026-07-20',
        status: 'ISSUED',
        paidAmount: 220,
        paidDate: '2026-07-20',
        lines: [{ description: 'Coffee credit', quantity: 2, unitCode: 'KGM', unitPriceExclTax: 100, taxCode: 'GST' }]
      })
    });
    assert.equal(adjRes.status, 201);

    // 5. AP Capital Purchase ($2,000 + $200 GST), AP Input-Taxed INP ($100 non-recoverable), & AP No-ABN ($200 -> 47% = $94 W3)
    const capApRes = await fetch(`${baseUrl}/api/au/invoices`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactId: customer.id,
        direction: 'AP',
        documentCategory: 'TAX_INVOICE',
        invoiceNumber: 'BILL-CAP-01',
        issueDate: '2026-07-25',
        status: 'PAID',
        paidAmount: 2200,
        paidDate: '2026-07-25',
        lines: [{ description: 'Espresso Machine', quantity: 1, unitPriceExclTax: 2000, taxCode: 'CAP' }]
      })
    });
    assert.equal(capApRes.status, 201);

    const inpApRes = await fetch(`${baseUrl}/api/au/invoices`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactId: customer.id,
        direction: 'AP',
        documentCategory: 'REGULAR_INVOICE',
        invoiceNumber: 'BILL-INP-01',
        issueDate: '2026-07-26',
        status: 'ISSUED',
        lines: [{ description: 'Residential rent (Input Taxed)', quantity: 1, unitPriceExclTax: 100, taxCode: 'INP' }]
      })
    });
    assert.equal(inpApRes.status, 201);

    const noAbnBillRes = await fetch(`${baseUrl}/api/au/invoices`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        contactId: noAbnSup.id,
        direction: 'AP',
        documentCategory: 'REGULAR_INVOICE',
        invoiceNumber: 'BILL-NOABN-01',
        issueDate: '2026-07-28',
        status: 'ISSUED',
        lines: [{ description: 'Repair labor', quantity: 1, unitPriceExclTax: 200, taxCode: 'N-T' }]
      })
    });
    const noAbnBill = (await noAbnBillRes.json()).data;
    assert.equal(noAbnBillRes.status, 201);
    assert.equal(noAbnBill.withholdingTaxAmount, 94);
    assert.equal(noAbnBill.netPayableAmount, 106);

    // 6. Create STP Phase 2 & Payday Super (12%) Pay Run
    const payRunRes = await fetch(`${baseUrl}/api/au/pay-runs`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        payPeriodStart: '2026-07-01',
        payPeriodEnd: '2026-07-14',
        paymentDate: '2026-07-15',
        periodsPerYear: 26,
        lines: [
          {
            employeeId: 'emp-01',
            grossSalaryWages: 4000,
            overtimeAmount: 500,
            paygWithholding: 950,
            superFundUsi: 'AUS0100AU',
            superMemberNumber: 'MEM-7788'
          }
        ]
      })
    });
    const payRun = (await payRunRes.json()).data;
    assert.equal(payRunRes.status, 201);
    assert.equal(payRun.superDueDate, '2026-07-24'); // 2026-07-15 + 7 business days
    assert.equal(payRun.lines[0].superannuationLiability, 480); // 12% of $4,000 OTE

    // 7. BAS Preview & Lodgment (FULL mode vs SIMPLER mode)
    const basFullRes = await fetch(`${baseUrl}/api/au/bas/lodge`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ periodStart: '2026-07-01', periodEnd: '2026-09-30', basMethod: 'FULL' })
    });
    const basFull = (await basFullRes.json()).data;
    assert.equal(basFullRes.status, 201);
    // G1: $1,600 (AR INV) - $220 (CR) = $1,380; G2: $500; 1A: $100 - $20 = $80
    // G10: $2,200 (CAP); G11: $100 (INP); 1B: $200 (CAP only; INP non-recoverable)
    // W1: $4,500; W2: $950; W3: $94 (47% No-ABN); Net GST: $80 - $200 = -$120 refund
    assert.equal(basFull.boxG1TotalSales, 1380);
    assert.equal(basFull.boxG2ExportSales, 500);
    assert.equal(basFull.boxG10CapitalPurchases, 2200);
    assert.equal(basFull.boxG11NonCapitalPurchases, 100);
    assert.equal(basFull.box1aGstOnSales, 80);
    assert.equal(basFull.box1bGstOnPurchases, 200);
    assert.equal(basFull.boxW1GrossWages, 4500);
    assert.equal(basFull.boxW2PaygWithheld, 950);
    assert.equal(basFull.boxW3NoAbnWithheld, 94);
    assert.equal(basFull.netGstPayableOrRefund, -120);

    // Simpler BAS zeroes out G2, G3, G10, G11 while preserving G1, 1A, 1B, W1, W2, W3
    const basSimplerRes = await fetch(`${baseUrl}/api/au/bas/preview`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ periodStart: '2026-07-01', periodEnd: '2026-09-30', basMethod: 'SIMPLER' })
    });
    const basSimpler = (await basSimplerRes.json()).data;
    assert.equal(basSimpler.boxG1TotalSales, 1380);
    assert.equal(basSimpler.boxG2ExportSales, 0);
    assert.equal(basSimpler.boxG10CapitalPurchases, 0);
    assert.equal(basSimpler.box1aGstOnSales, 80);
    assert.equal(basSimpler.box1bGstOnPurchases, 200);

    // 8. Verify immutable SHA-256 hash-chain audit logs
    const auditRes = await fetch(`${baseUrl}/api/au/audit-logs`, { headers: authHeaders });
    const audit = await auditRes.json();
    assert.equal(auditRes.status, 200);
    assert.equal(audit.chainValid, true);
    assert.ok(audit.count >= 6);
  } finally {
    await srv.stop();
  }
});
