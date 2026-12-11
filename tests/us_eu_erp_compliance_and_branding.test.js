const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { startCloudServer } = require('../server/index.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');
const {
  evaluateUsTaxRules,
  isValidUsEin,
  evaluateUsPayRun
} = require('../server/country-flows/usTaxCompliance.cjs');
const {
  evaluateEuVatRules,
  isValidEuVatId
} = require('../server/country-flows/euVatCompliance.cjs');

const ROOT_DIR = path.resolve(__dirname, '..');

test('US Tax Engine unit checks: IRS EIN, NY/TX/CA SaaS rules, Exemption Certs, AP Use Tax & § 3406 24%', () => {
  assert.equal(isValidUsEin('12-3456789'), true);
  assert.equal(isValidUsEin('00-3456789'), false);
  assert.equal(isValidUsEin('89-1234567'), false);

  // TX SaaS is 80% taxable under TX Tax Code § 151.351
  const txSaas = evaluateUsTaxRules({
    direction: 'AR',
    seller: { address: { countryCode: 'US', stateCode: 'TX' } },
    buyer: { legalName: 'Austin Buyer LLC', address: { countryCode: 'US', stateCode: 'TX' } },
    lines: [{ description: 'Cloud ERP Subscription', itemType: 'SAAS', taxCode: 'US_SAAS', quantity: 1, unitPriceExclTax: 1000, serviceMonths: 12 }]
  });
  assert.equal(txSaas.valid, true);
  // $1000 * 80% taxable base * (6.25% + 2.00%) = $66.00
  assert.equal(txSaas.jurisdictionSummary.saasTaxableBaseTotal, 800);
  assert.equal(txSaas.totalTaxAmount, 66);
  assert.equal(txSaas.totalInclTax, 1066);
  assert.equal(txSaas.saasSchedule.serviceMonths, 12);
  assert.equal(txSaas.saasSchedule.periods.length, 12);

  // CA Cloud SaaS is exempt (0%)
  const caSaas = evaluateUsTaxRules({
    direction: 'AR',
    seller: { address: { countryCode: 'US', stateCode: 'NY' } },
    buyer: { legalName: 'SF Tech Corp', address: { countryCode: 'US', stateCode: 'CA' } },
    lines: [{ description: 'Cloud ERP SaaS', itemType: 'SAAS', taxCode: 'US_SAAS', quantity: 1, unitPriceExclTax: 1000 }]
  });
  assert.equal(caSaas.totalTaxAmount, 0);

  // Missing Resale Certificate throws validation error
  const badResale = evaluateUsTaxRules({
    direction: 'AR',
    seller: { address: { countryCode: 'US', stateCode: 'NY' } },
    buyer: { legalName: 'Wholesale Partner Inc', address: { countryCode: 'US', stateCode: 'NY' } },
    lines: [{ description: 'Wholesale Goods', taxCode: 'US_RESALE', quantity: 1, unitPriceExclTax: 500 }]
  });
  assert.equal(badResale.valid, false);
  assert.equal(badResale.errors[0].code, 'MISSING_EXEMPTION_CERTIFICATE');

  // IRS § 3406 Backup Withholding 24% when AP vendor >= $600 misses valid EIN
  const apWht = evaluateUsTaxRules({
    direction: 'AP',
    seller: { legalName: 'Independent Consultant', taxId: '', address: { countryCode: 'US', stateCode: 'NY' } },
    buyer: { address: { countryCode: 'US', stateCode: 'NY' } },
    lines: [{ description: 'Consulting Services', taxCode: 'US_NT', quantity: 1, unitPriceExclTax: 1000 }]
  });
  assert.equal(apWht.valid, true);
  assert.equal(apWht.withholdingTaxRate, 0.24);
  assert.equal(apWht.withholdingTaxAmount, 240);
  assert.equal(apWht.netPayableAmount, 760);

  // US Pay Run (IRS Form 941 FICA + FUTA)
  const pay = evaluateUsPayRun({
    paymentDate: '2026-04-30',
    lines: [{ grossSalaryWages: 5000, federalWithholding: 750, ytdGrossWagesBefore: 0 }]
  });
  // Employee SS = 310, Employee Med = 72.50, FIT = 750 -> total withheld = 1132.50
  assert.equal(pay.totalPaygWithholding, 1132.5);
  // Employer FICA = 382.50 + FUTA (5000 * 0.006 = 30) = 412.50
  assert.equal(pay.totalSuperannuation, 412.5);
});

test('EU VAT Engine unit checks: VIES IDs, Simplified Cap (€250 DE / €150 FR), Reverse Charge & Union OSS', () => {
  assert.equal(isValidEuVatId('DE123456789', 'DE'), true);
  assert.equal(isValidEuVatId('FRAB123456789', 'FR'), true);
  assert.equal(isValidEuVatId('NL123456789B01', 'NL'), true);
  assert.equal(isValidEuVatId('DE123', 'DE'), false);

  // Intra-EU B2B SaaS Reverse Charge (DE Seller -> FR Buyer with valid FR VAT ID)
  const b2bIc = evaluateEuVatRules({
    entityCountryCode: 'DE',
    direction: 'AR',
    seller: { taxId: 'DE123456789', address: { countryCode: 'DE', streetName: 'Friedrichstr 10', cityName: 'Berlin' } },
    buyer: { legalName: 'Paris SAS', taxId: 'FRAB123456789', address: { countryCode: 'FR', streetName: 'Rue Rivoli 1', cityName: 'Paris' } },
    lines: [{ description: 'SaaS Subscription', taxCode: 'EU_STD', supplyKind: 'SAAS', quantity: 1, unitPriceExclTax: 1000 }]
  });
  assert.equal(b2bIc.valid, true);
  assert.equal(b2bIc.euSupplyType, 'INTRA_EU_B2B_REVERSE_CHARGE');
  assert.equal(b2bIc.totalTaxAmount, 0);
  assert.equal(b2bIc.lines[0].peppolTaxCategory, 'AE');
  assert.equal(b2bIc.lines[0].targetReturnBox, 'B2B_IC_ESL');
  assert.match(b2bIc.invoiceLegend, /Reverse Charge/i);

  // Cross-Border B2C SaaS Union OSS (DE Seller -> IT Consumer, OSS active -> 22% Italian VAT!)
  const ossB2c = evaluateEuVatRules({
    entityCountryCode: 'DE',
    direction: 'AR',
    entityTaxProfile: { isOssRegistered: true },
    seller: { taxId: 'DE123456789', address: { countryCode: 'DE', streetName: 'Friedrichstr 10', cityName: 'Berlin' } },
    buyer: { legalName: 'Mario Rossi', address: { countryCode: 'IT', streetName: 'Via Roma 5', cityName: 'Milan' } },
    lines: [{ description: 'SaaS Monthly', taxCode: 'EU_OSS', quantity: 1, unitPriceExclTax: 500 }]
  });
  assert.equal(ossB2c.valid, true);
  assert.equal(ossB2c.euSupplyType, 'EU_OSS_B2C');
  assert.equal(ossB2c.ossAppliedCountry, 'IT');
  assert.equal(ossB2c.totalTaxAmount, 110); // 22% Italian IVA
  assert.equal(ossB2c.lines[0].targetReturnBox, 'OSS_B2C_VAT');

  // Germany Simplified Invoice Cap €250 check without buyer address
  const badSimplifiedDe = evaluateEuVatRules({
    entityCountryCode: 'DE',
    direction: 'AR',
    seller: { taxId: 'DE123456789', address: { countryCode: 'DE' } },
    buyer: { legalName: '', address: { countryCode: 'DE' } },
    lines: [{ description: 'POS Retail Sale', taxCode: 'EU_STD', quantity: 1, unitPriceExclTax: 300 }]
  });
  assert.equal(badSimplifiedDe.valid, false);
  assert.equal(badSimplifiedDe.errors[0].code, 'SIMPLIFIED_INVOICE_THRESHOLD_EXCEEDED');
});

test('Cloud API & DB End-to-End: US (DBNA, ASC 606, FACTA POS) & EU DE (XRechnung, Union OSS, KassenSichV TSE)', async () => {
  const storage = new MemoryStorageDriver();
  const srv = await startCloudServer({ storage, port: 0 });
  const baseUrl = srv.url;

  try {
    // 1. Onboard US tenant
    const lookupEin = await fetch(`${baseUrl}/api/onboarding/lookup-tax`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'US', taxCode: '12-3456789' })
    });
    const einData = await lookupEin.json();
    assert.equal(lookupEin.status, 200);
    assert.equal(einData.result.taxCode, '123456789');

    const createUsRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-01' },
      body: JSON.stringify({
        webId: 'WEB-0011223344556677',
        openingMode: 'zero',
        company: {
          country: 'US',
          companyName: 'Hudson Cloud Solutions Inc.',
          email: 'cfo@hudsoncloud.us',
          taxCode: '12-3456789',
          fiscalYear: 2026,
          statutoryProfile: { defaultStateCode: 'NY', sourcingRule: 'DESTINATION', posFactaEnabled: true }
        },
        branch: { storeName: 'NYC HQ', deptCode: 'NYC01', warehouseCode: 'WH-NYC' },
        admin: { username: 'usadmin', password: 'Password123!' }
      })
    });
    const createdUs = await createUsRes.json();
    assert.equal(createUsRes.status, 201, createdUs.message);
    assert.equal(createdUs.countryFlow.country, 'US');
    assert.equal(createdUs.countryFlow.flowType, 'USA_GAAP_SALES_TAX_DBNA');
    assert.equal(createdUs.countryFlow.bundle.legalEntity.baseCurrency, 'USD');

    const loginUs = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-us-01' },
      body: JSON.stringify({ args: ['usadmin', 'Password123!', 'WEB-0011223344556677', createdUs.tenantCode] })
    });
    const usToken = (await loginUs.json()).data.purchaseSession;
    const usHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': usToken };

    // US Nexus & Resale Certificate + SaaS Invoice + DBNA UBL 2.3 XML
    const nexusRes = await fetch(`${baseUrl}/api/country-erp/nexus-registrations`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({ jurisdictionCode: 'TX', permitNumber: 'TX-320999888', ytdGrossSales: 120000 })
    });
    assert.equal(nexusRes.status, 201);

    const custRes = await fetch(`${baseUrl}/api/country-erp/contacts`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({
        contactType: 'CUSTOMER',
        legalName: 'Lone Star Retail Corp',
        countryCode: 'US',
        billingAddress: { streetName: '500 Congress Ave', cityName: 'Austin', stateCode: 'TX', postalZone: '78701', countryCode: 'US' }
      })
    });
    const usCust = (await custRes.json()).data;

    const invUsRes = await fetch(`${baseUrl}/api/country-erp/invoices`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({
        direction: 'AR',
        invoiceNumber: 'US-INV-001',
        contactId: usCust.id,
        issueDate: '2026-04-10',
        lines: [{ description: 'XPODS Cloud ERP Enterprise Plan', itemType: 'SAAS', taxCode: 'US_SAAS', quantity: 1, unitPriceExclTax: 1200, serviceMonths: 12 }]
      })
    });
    const invUs = (await invUsRes.json()).data;
    assert.equal(invUsRes.status, 201);
    assert.equal(invUs.totalTaxAmount, 79.2); // 1200 * 80% * 8.25% = 79.20

    const dbnaRes = await fetch(`${baseUrl}/api/country-erp/invoices/${invUs.id}/einvoice`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({})
    });
    const dbnaData = await dbnaRes.json();
    assert.equal(dbnaData.standard, 'DBNA-UBL-2.3');
    assert.match(dbnaData.xml, /urn:dbna\.us:ubl-2\.3:invoice/);

    // ASC 606 Schedule auto-created
    const saasSchedRes = await fetch(`${baseUrl}/api/country-erp/saas/schedules`, { headers: { 'X-Session-Token': usToken } });
    const saasScheds = (await saasSchedRes.json()).data;
    assert.equal(saasScheds.length, 1);
    assert.equal(saasScheds[0].serviceMonths, 12);

    // US POS Receipt FACTA Enforcement (reject unmasked PAN, accept ****1234)
    const badPosRes = await fetch(`${baseUrl}/api/country-erp/pos/fiscalize-receipt`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({
        terminalId: 'NYC-POS-01',
        subtotalExclTax: 100,
        totalTaxAmount: 8.88,
        maskedCardPan: '4111111111111234'
      })
    });
    assert.equal(badPosRes.status, 400);

    const goodPosRes = await fetch(`${baseUrl}/api/country-erp/pos/fiscalize-receipt`, {
      method: 'POST',
      headers: usHeaders,
      body: JSON.stringify({
        terminalId: 'NYC-POS-01',
        subtotalExclTax: 100,
        totalTaxAmount: 8.88,
        maskedCardPan: '****1234'
      })
    });
    const goodPos = (await goodPosRes.json()).data;
    assert.equal(goodPosRes.status, 201);
    assert.equal(goodPos.fiscalRegime, 'US_ANTI_ZAPPER_FACTA');
    assert.equal(goodPos.sequenceNumber, 1);
    assert.equal(goodPos.maskedCardPan, '****1234');

    // 2. Onboard EU Germany (DE) tenant
    const createDeRes = await fetch(`${baseUrl}/api/onboarding/create-tenant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-de-01' },
      body: JSON.stringify({
        webId: 'WEB-8877665544332211',
        openingMode: 'zero',
        company: {
          country: 'DE',
          companyName: 'Berlin Tech GmbH',
          email: 'steuer@berlintech.de',
          taxCode: 'DE123456789',
          fiscalYear: 2026,
          statutoryProfile: { isOssRegistered: true, posFiscalRegime: 'KASSENSICHV_TSE' }
        },
        branch: { storeName: 'Berlin Mitte', deptCode: 'BER01', warehouseCode: 'WH-BER' },
        admin: { username: 'deadmin', password: 'Password123!' }
      })
    });
    const createdDe = await createDeRes.json();
    assert.equal(createDeRes.status, 201, createdDe.message);
    assert.equal(createdDe.countryFlow.country, 'DE');
    assert.equal(createdDe.countryFlow.flowType, 'EU_VAT_VIDA_EN16931');
    assert.equal(createdDe.countryFlow.bundle.legalEntity.baseCurrency, 'EUR');

    const loginDe = await fetch(`${baseUrl}/api/rpc/loginUser`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'CLT-de-01' },
      body: JSON.stringify({ args: ['deadmin', 'Password123!', 'WEB-8877665544332211', createdDe.tenantCode] })
    });
    const deToken = (await loginDe.json()).data.purchaseSession;
    const deHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': deToken };

    const frCustRes = await fetch(`${baseUrl}/api/country-erp/contacts`, {
      method: 'POST',
      headers: deHeaders,
      body: JSON.stringify({
        contactType: 'CUSTOMER',
        legalName: 'Lyon Boutique SAS',
        countryCode: 'FR',
        taxId: 'FRAB123456789',
        billingAddress: { streetName: '10 Rue Merciere', cityName: 'Lyon', postalZone: '69002', countryCode: 'FR' }
      })
    });
    const frCust = (await frCustRes.json()).data;

    const invDeRes = await fetch(`${baseUrl}/api/country-erp/invoices`, {
      method: 'POST',
      headers: deHeaders,
      body: JSON.stringify({
        direction: 'AR',
        invoiceNumber: 'DE-INV-2026-01',
        contactId: frCust.id,
        issueDate: '2026-04-15',
        lines: [{ description: 'B2B Cloud SaaS License', taxCode: 'EU_STD', supplyKind: 'SAAS', quantity: 1, unitPriceExclTax: 2000 }]
      })
    });
    const invDe = (await invDeRes.json()).data;
    assert.equal(invDeRes.status, 201);
    assert.equal(invDe.totalTaxAmount, 0);
    assert.equal(invDe.lines[0].peppolTaxCategory, 'AE');

    const xrechRes = await fetch(`${baseUrl}/api/country-erp/invoices/${invDe.id}/einvoice`, {
      method: 'POST',
      headers: deHeaders,
      body: JSON.stringify({})
    });
    const xrechData = await xrechRes.json();
    assert.equal(xrechData.standard, 'XRECHNUNG-3.0');
    assert.match(xrechData.xml, /xrechnung_3\.0/);

    const tsePosRes = await fetch(`${baseUrl}/api/country-erp/pos/fiscalize-receipt`, {
      method: 'POST',
      headers: deHeaders,
      body: JSON.stringify({
        terminalId: 'BER-TSE-01',
        subtotalExclTax: 100,
        totalTaxAmount: 19
      })
    });
    const tsePos = (await tsePosRes.json()).data;
    assert.equal(tsePosRes.status, 201);
    assert.equal(tsePos.fiscalRegime, 'KASSENSICHV_TSE');
    assert.ok(tsePos.tseSerialNumber.startsWith('TSE-BSI-'));
  } finally {
    await srv.stop();
  }
});

test('GAS tax_backend & accounting_backend load full US & EU presets cleanly', () => {
  const taxSrc = fs.readFileSync(path.join(ROOT_DIR, 'tax_backend.gs'), 'utf8');
  const acctSrc = fs.readFileSync(path.join(ROOT_DIR, 'accounting_backend.gs'), 'utf8');
  const ctx = {
    console,
    purchaseRequireActor_: () => ({ username: 'admin', role: 'admin', store: 'ALL', branch: 'ALL', isGlobal: true }),
    getPurchaseSpreadsheet_: () => ({ getSheetByName: () => null }),
    getSystemConfig: () => ({}),
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => null }) }
  };
  vm.createContext(ctx);
  vm.runInContext(taxSrc, ctx);
  vm.runInContext(acctSrc, ctx);

  const usBundle = ctx.taxGetLocationLocalizationBundle('US', 'US_GAAP', 'tok');
  assert.equal(usBundle.pendingConfiguration, false);
  assert.equal(usBundle.defaults.functionalCurrency, 'USD');
  assert.ok(usBundle.taxSchedule.some(t => t.taxCode === 'US_SAAS'));

  const frBundle = ctx.taxGetLocationLocalizationBundle('FR', 'PCG', 'tok');
  assert.equal(frBundle.pendingConfiguration, false);
  assert.equal(frBundle.defaults.functionalCurrency, 'EUR');
  assert.equal(frBundle.defaults.accStandard, 'PCG');

  const usRoles = ctx.accountingResolveAccountRoles_(null, { country: 'US', accStandard: 'US_GAAP' });
  assert.equal(usRoles.cash, '1010');
  assert.deepEqual(Array.from(usRoles.cashDenominations), [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05, 0.01]);

  const deRoles = ctx.accountingResolveAccountRoles_(null, { country: 'DE', accStandard: 'HGB' });
  assert.equal(deRoles.cash, '1000');
  assert.equal(deRoles.cashDenominations[0], 500);
});

test('Annam Gourmet Distribution System Rebrand, Trademark Scrub & SEO Metadata checks', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const onboardingHtml = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'onboarding.html'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  assert.equal(pkg.build.productName, 'Annam Gourmet Distribution System');
  assert.equal(pkg.build.nsis.shortcutName, 'Annam Gourmet Distribution System');
  assert.match(indexHtml, /<title>Annam Gourmet Distribution System/);
  assert.match(indexHtml, /<meta name="application-name" content="Annam Gourmet Distribution System">/);
  assert.match(indexHtml, /<meta name="description" content="Annam Gourmet Distribution System/);
  assert.match(indexHtml, /<meta property="og:site_name" content="Annam Gourmet Distribution System">/);
  assert.match(indexHtml, /"@type": "SoftwareApplication"/);
  assert.match(onboardingHtml, /<title>Annam Gourmet Distribution System/);
  assert.match(onboardingHtml, /<meta name="application-name" content="Annam Gourmet Distribution System"/);

  // Zero trademark strings in core source views/scripts/dictionaries
  const forbiddenRe = /\b(?:Microsoft|Dynamics\s*365|Dynamics|MISA)\b|xPods\s*ERP\s*Dynamic|ERP\s*Dynamic/i;
  for (const rel of [
    'index.html',
    'desktop/onboarding.html',
    'view_auth.html',
    'view_activation.html',
    'view_movement.html',
    'modal_purchase.html',
    'modal_settings.html',
    'modal_accounting.html',
    'js_core.html',
    'js_module_movement.html',
    'js_module_purchase.html',
    'js_module_retail_pos.html',
    'tax_backend.gs',
    'vi.json',
    'en.json',
    'fr.json'
  ]) {
    const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(forbiddenRe.test(content), false, `${rel} contains forbidden trademark or legacy brand`);
  }
});
