const test = require('node:test');
const assert = require('node:assert/strict');
const { createCountryErpStore } = require('../server/country-flows/index.cjs');
const { MemoryStorageDriver } = require('../server/storage/memory-driver.cjs');

test('invoice profiles seed local currencies and tax codes without assuming registration', async () => {
  const store = createCountryErpStore(new MemoryStorageDriver());
  for (const [country, currency, taxCode, rate] of [
    ['GB', 'GBP', 'GB_STD', 0.2],
    ['SG', 'SGD', 'SG_STD', 0.09],
    ['JP', 'JPY', 'JP_STD', 0.1],
    ['RU', 'RUB', 'RU_STD_2026', 0.22],
    ['CA', 'CAD', 'CA_HST_ON', 0.13]
  ]) {
    const bundle = await store.provisionCountryFlow({ erpTenantId: country, countryCode: country });
    assert.equal(bundle.legalEntity.baseCurrency, currency);
    assert.equal(bundle.taxProfile.isTaxRegistered, false);
    assert.equal(bundle.legalEntity.einvoiceProvider, '');
    assert.equal(bundle.taxCodes.find(candidate => candidate.code === taxCode).rate, rate);
    assert.ok(bundle.countrySchema.invoiceProfile.sources.length);
  }
  const other = await store.getCountrySchema('OTHER');
  assert.equal(other.status, 'PENDING_CONFIGURATION');
  assert.deepEqual(other.statutoryDefaults.taxCodes, []);
  await assert.rejects(store.provisionCountryFlow({
    erpTenantId: 'bad-sg', countryCode: 'SG', company: { statutoryProfile: { isTaxRegistered: true } }
  }), { code: 'INVALID_TAX_ID' });
});

test('Russia checks the supply date and Japan rounds invoice tax once per rate', async () => {
  const store = createCountryErpStore(new MemoryStorageDriver());
  await store.provisionCountryFlow({
    erpTenantId: 'ru', countryCode: 'RU', company: { taxCode: '1234567890', isGstRegistered: true }
  });
  const russianInvoice = {
    issueDate: '2026-01-02',
    taxPointDate: '2025-12-31',
    lines: [{ quantity: 1, unitPriceExclTax: 100, taxCode: 'RU_STD_HISTORICAL' }]
  };
  const historical = await store.evaluateInvoice('ru', russianInvoice);
  assert.equal(historical.evaluation.isValid, true);
  assert.equal(historical.evaluation.totalTaxAmount, 20);
  const current = await store.evaluateInvoice('ru', { ...russianInvoice, taxPointDate: '2026-01-01' });
  assert.equal(current.evaluation.isValid, false);

  await store.provisionCountryFlow({
    erpTenantId: 'jp', countryCode: 'JP', company: { taxCode: 't1234567890123', isGstRegistered: true, companyName: 'JP Retail' }
  });
  const customer = await store.createContact('jp', { legalName: 'Buyer', contactType: 'CUSTOMER' });
  const invoice = await store.createInvoice('jp', {
    contactId: customer.id,
    lines: [
      { quantity: 1, unitPriceExclTax: 19, taxCode: 'JP_STD' },
      { quantity: 1, unitPriceExclTax: 19, taxCode: 'JP_STD' },
      { quantity: 1, unitPriceExclTax: 19, taxCode: 'JP_RED' }
    ]
  });
  assert.equal(invoice.totalTaxAmount, 4);
  await assert.rejects(store.generateEInvoicePayload('jp', invoice.id), { code: 'LOCAL_EINVOICE_ADAPTER_REQUIRED' });
});
