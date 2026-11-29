/**
 * Country-Isolated ERP Flows Registry
 * Maps initial Onboarding & Settings country configuration to dynamic metadata-driven pipelines.
 */

const auTaxRuleEngine = require('./auTaxRuleEngine.cjs');
const pintAnzXmlGenerator = require('./pintAnzXmlGenerator.cjs');
const auBasAndPayrollEngine = require('./auBasAndPayrollEngine.cjs');
const usTaxCompliance = require('./usTaxCompliance.cjs');
const euVatCompliance = require('./euVatCompliance.cjs');
const countrySchemaRegistry = require('./countrySchemaRegistry.cjs');
const { createCountryErpStore, createCountryHttpError } = require('./countryErpStore.cjs');

const COUNTRY_FLOW_DEFINITIONS = countrySchemaRegistry.BUILTIN_COUNTRY_SCHEMAS;

function getCountryFlowMetadata(countryCode) {
  const schema = countrySchemaRegistry.getBuiltinCountrySchema(countryCode);
  return {
    countryCode: schema.countryCode,
    name: schema.name,
    status: schema.status,
    functionalCurrency: (schema.defaults && schema.defaults.functionalCurrency) || '',
    accountingStandard: (schema.defaults && schema.defaults.accountingStandard) || '',
    fiscalYearStartMonth: Number((schema.defaults && schema.defaults.fiscalYearStartMonth) || 1),
    taxEngine: schema.taxEngine,
    einvoiceStandard: schema.einvoiceStandard,
    schema
  };
}

function listSupportedCountryFlows() {
  return countrySchemaRegistry.listBuiltinCountrySchemas().map(schema => ({
    countryCode: schema.countryCode,
    name: schema.name,
    status: schema.status,
    functionalCurrency: (schema.defaults && schema.defaults.functionalCurrency) || '',
    accountingStandard: (schema.defaults && schema.defaults.accountingStandard) || '',
    fiscalYearStartMonth: Number((schema.defaults && schema.defaults.fiscalYearStartMonth) || 1),
    taxEngine: schema.taxEngine,
    einvoiceStandard: schema.einvoiceStandard,
    schema
  }));
}

module.exports = {
  COUNTRY_FLOW_DEFINITIONS,
  auBasAndPayrollEngine,
  auTaxRuleEngine,
  countrySchemaRegistry,
  createCountryErpStore,
  createCountryHttpError,
  euVatCompliance,
  getCountryFlowMetadata,
  listSupportedCountryFlows,
  pintAnzXmlGenerator,
  usTaxCompliance
};
