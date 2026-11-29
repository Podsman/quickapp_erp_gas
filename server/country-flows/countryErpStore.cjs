/**
 * Multi-Country Metadata-Driven ERP Store (PostgreSQL / Supabase SQL + In-Memory Driver Parity)
 * Supports dynamic country schemas (`country_erp_schemas`), multi-tenant legal_entities,
 * entity_tax_profiles, tax_codes, tax_return_mapping_rules, contacts, immutable invoices,
 * Peppol / e-invoice transmissions, statutory tax returns (BAS, VAT 01/GTGT, custom country boxes),
 * payroll runs, and SHA-256 hash-chained audit_logs.
 */

const crypto = require('node:crypto');
const {
  evaluateAustralianTaxRules,
  formatAustralianABN,
  isValidAustralianABN,
  isValidAustralianACN,
  normalizeAustralianABN,
  roundMoney
} = require('./auTaxRuleEngine.cjs');
const { generatePeppolPintAnzXml } = require('./pintAnzXmlGenerator.cjs');
const {
  addAustralianBusinessDays,
  calculateAuBasStatement,
  evaluateAuPayRun
} = require('./auBasAndPayrollEngine.cjs');
const {
  US_STATE_TAX_MATRIX,
  buildAsc606Schedule,
  evaluateUsPayRun,
  evaluateUsTaxRules,
  formatUsEin,
  generateDbnaUblXml,
  isValidUsEin,
  normalizeUsEin,
  validateAndSignUsPosReceipt
} = require('./usTaxCompliance.cjs');
const {
  EU_MEMBER_VAT_MATRIX,
  evaluateEuVatRules,
  generateEn16931UblXml,
  isEuCountryCode,
  isValidEuVatId,
  normalizeEuVatId,
  validateAndSignEuPosReceipt
} = require('./euVatCompliance.cjs');
const {
  buildGlobalPendingCountrySchema,
  deepCloneJson,
  deepMergeSchema,
  getBuiltinCountrySchema,
  listBuiltinCountryCodes,
  normalizeCountryCode
} = require('./countrySchemaRegistry.cjs');

const GENESIS_HASH = '0'.repeat(64);
const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000001';

function computeAuditHash(prevHash, payload) {
  return crypto
    .createHash('sha256')
    .update(`${prevHash || GENESIS_HASH}|${JSON.stringify(payload)}`, 'utf8')
    .digest('hex');
}

function createCountryHttpError(statusCode, code, message, details) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details !== undefined) err.details = details;
  return err;
}

function escapeXmlValue(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateGenericEInvoiceXml({ countryCode, standardCode, invoice, entity }) {
  const docRoot = invoice.peppolDocTypeCode === '381' ? 'CreditNote' : 'Invoice';
  const lineTag = invoice.peppolDocTypeCode === '381' ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = invoice.peppolDocTypeCode === '381' ? 'CreditedQuantity' : 'InvoicedQuantity';
  const currency = escapeXmlValue(invoice.currency || entity.baseCurrency || 'USD');
  const linesXml = (invoice.lines || []).map(l => `
  <cac:${lineTag}>
    <cbc:ID>${escapeXmlValue(l.lineNumber)}</cbc:ID>
    <cbc:${qtyTag} unitCode="${escapeXmlValue(l.unitCode || 'EA')}">${Number(l.quantity || 0).toFixed(4)}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${currency}">${Number(l.lineSubtotalExclTax || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>${escapeXmlValue(l.description || 'Item')}</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${currency}">${Number(l.unitPriceExclTax || 0).toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:${lineTag}>`).join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<${docRoot} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${docRoot}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${escapeXmlValue(standardCode || `ERP-${countryCode}-EINVOICE`)}</cbc:CustomizationID>
  <cbc:ProfileID>${escapeXmlValue(countryCode)}</cbc:ProfileID>
  <cbc:ID>${escapeXmlValue(invoice.invoiceNumber)}</cbc:ID>
  <cbc:IssueDate>${escapeXmlValue(invoice.issueDate)}</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyName><cbc:Name>${escapeXmlValue((invoice.sellerSnapshot && invoice.sellerSnapshot.legalName) || entity.legalName || '')}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme><cbc:CompanyID>${escapeXmlValue((invoice.sellerSnapshot && (invoice.sellerSnapshot.taxId || invoice.sellerSnapshot.abn)) || entity.taxId || '')}</cbc:CompanyID></cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyName><cbc:Name>${escapeXmlValue((invoice.buyerSnapshot && invoice.buyerSnapshot.legalName) || '')}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme><cbc:CompanyID>${escapeXmlValue((invoice.buyerSnapshot && (invoice.buyerSnapshot.taxId || invoice.buyerSnapshot.abn)) || '')}</cbc:CompanyID></cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${currency}">${Number(invoice.totalTaxAmount || 0).toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="${currency}">${Number(invoice.subtotalExclTax || 0).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${currency}">${Number(invoice.totalInclTax || 0).toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${currency}">${Number(invoice.netPayableAmount || 0).toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${linesXml}
</${docRoot}>`;

  return {
    xml,
    sha256Hash: crypto.createHash('sha256').update(xml, 'utf8').digest('hex'),
    documentCategory: invoice.documentCategory,
    peppolDocTypeCode: invoice.peppolDocTypeCode
  };
}

function evaluateGenericCountryInvoice(evalInput, taxCodes = [], invoiceProfile = null) {
  const errors = [];
  const warnings = [];
  const codeMap = new Map(taxCodes.map(tc => [String(tc.code || '').toUpperCase(), tc]));
  const rawLines = Array.isArray(evalInput.lines) ? evalInput.lines : [];
  if (!rawLines.length) {
    errors.push('Hóa đơn phải có ít nhất 1 dòng hàng hóa/dịch vụ.');
  }

  const sellerRegistered = evalInput.direction === 'AR'
    ? evalInput.entityTaxProfile?.isGstRegistered === true
    : evalInput.seller?.isGstRegistered === true;
  let docCategory = String(evalInput.requestedCategory || (invoiceProfile && !sellerRegistered ? 'REGULAR_INVOICE' : 'TAX_INVOICE')).trim().toUpperCase();
  let docTypeCode = '380';
  if (docCategory === 'ADJUSTMENT_NOTE' || docCategory === 'CREDIT_NOTE' || docCategory === 'DEBIT_NOTE') {
    docTypeCode = String(evalInput.adjustmentDirection || '').toUpperCase() === 'DEBIT' || docCategory === 'DEBIT_NOTE' ? '383' : '381';
    if (!evalInput.referenceInvoiceId && !evalInput.referenceInvoiceNumber) {
      errors.push('Chứng từ điều chỉnh phải tham chiếu đến hóa đơn gốc.');
    }
    if (!String(evalInput.adjustmentReason || '').trim()) {
      errors.push('Chứng từ điều chỉnh cần nêu rõ lý do điều chỉnh.');
    }
  } else if (docCategory === 'SELF_BILLED_INVOICE' || docCategory === 'RCTI') {
    docTypeCode = '389';
  }

  let subtotalExclTax = 0;
  let totalTaxAmount = 0;
  const yenTaxBases = new Map();
  const roundTaxByRate = invoiceProfile?.standard === 'JP_INVOICE_PROFILE' && evalInput.currency === 'JPY';
  const taxPoint = evalInput.taxPointDate || evalInput.issueDate;
  if (invoiceProfile && !/^\d{4}-\d{2}-\d{2}$/.test(taxPoint)) {
    errors.push('Ngày tính thuế phải có định dạng YYYY-MM-DD.');
  }
  if (invoiceProfile && evalInput.direction === 'AR' && docCategory === 'TAX_INVOICE' && !sellerRegistered) {
    errors.push('Cần đăng ký thuế trước khi lập hóa đơn thuế.');
  }
  if (invoiceProfile?.standard === 'OTHER_INVOICE_PROFILE' && !evalInput.configuredJurisdiction) {
    errors.push('Cần khai báo khu vực thuế, chuẩn hóa đơn và căn cứ pháp lý địa phương.');
  }
  const computedLines = rawLines.map((line, idx) => {
    const qty = Number(line.quantity || 0);
    const price = Number(line.unitPriceExclTax || 0);
    const discount = Number(line.discountExclTax || 0);
    if (qty <= 0 || price < 0 || (invoiceProfile && (![qty, price, discount].every(Number.isFinite) || discount < 0 || discount > qty * price))) {
      errors.push(`Dòng ${idx + 1}: Số lượng phải > 0 và đơn giá không âm.`);
    }
    const codeKey = String(line.taxCode || '').trim().toUpperCase();
    const matched = codeMap.get(codeKey);
    const rate = !invoiceProfile && line.taxRate !== undefined && line.taxRate !== null
      ? Number(line.taxRate)
      : (matched ? Number(matched.rate || 0) : 0);
    if (invoiceProfile) {
      if (!matched) {
        errors.push(`Dòng ${idx + 1}: Chọn mã thuế đã cấu hình cho giao dịch.`);
      }
      if (line.taxRate !== undefined && line.taxRate !== rate) {
        errors.push(`Dòng ${idx + 1}: Thuế suất phải khớp với mã thuế đã chọn.`);
      }
      const rule = invoiceProfile.rates.find(([suffix]) => codeKey === `${evalInput.entityCountryCode}_${suffix}`);
      if (rule && ((rule[3] && taxPoint < rule[3]) || (rule[4] && taxPoint > rule[4]))) {
        errors.push(`Dòng ${idx + 1}: Mã thuế chưa có hiệu lực hoặc đã hết hiệu lực tại ngày tính thuế.`);
      }
      if (evalInput.direction === 'AR' && rate > 0 && !sellerRegistered) {
        errors.push(`Dòng ${idx + 1}: Bên bán chưa đăng ký thuế.`);
      }
    }
    const lineSubtotal = roundMoney((qty * price) - discount);
    let lineTax = roundMoney(lineSubtotal * rate);
    if (roundTaxByRate) {
      if (!Number.isInteger(lineSubtotal)) errors.push(`Dòng ${idx + 1}: Thành tiền trước thuế phải là số nguyên JPY.`);
      const previousBase = yenTaxBases.get(rate) || 0;
      const nextBase = previousBase + lineSubtotal;
      const rateBasisPoints = Math.round(rate * 10000);
      lineTax = Math.floor(nextBase * rateBasisPoints / 10000) - Math.floor(previousBase * rateBasisPoints / 10000);
      yenTaxBases.set(rate, nextBase);
    }
    const lineTotal = roundMoney(lineSubtotal + lineTax);
    subtotalExclTax = roundMoney(subtotalExclTax + lineSubtotal);
    totalTaxAmount = roundMoney(totalTaxAmount + lineTax);
    return {
      lineNumber: Number(line.lineNumber || idx + 1),
      itemCode: line.itemCode || '',
      description: line.description || 'Goods / Services',
      quantity: qty,
      unitCode: line.unitCode || 'EA',
      unitPriceExclTax: price,
      discountExclTax: discount,
      lineSubtotalExclTax: lineSubtotal,
      taxCodeId: matched ? matched.id : (line.taxCodeId || ''),
      taxCode: matched ? matched.code : codeKey,
      taxRate: rate,
      peppolTaxCategory: line.peppolTaxCategory || (matched ? matched.peppolTaxCategory : (rate > 0 ? 'S' : 'Z')),
      lineTaxAmount: lineTax,
      lineTotalInclTax: lineTotal,
      glAccountCode: line.glAccountCode || (matched && matched.glAccountCode) || (evalInput.direction === 'AR' ? '4000' : '5000')
    };
  });

  const totalInclTax = roundMoney(subtotalExclTax + totalTaxAmount);
  const withholdingRate = Number(evalInput.withholdingTaxRate || 0);
  const withholdingAmount = withholdingRate > 0 ? roundMoney(totalInclTax * withholdingRate) : 0;
  const netPayableAmount = roundMoney(totalInclTax - withholdingAmount);

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    documentCategory: docCategory,
    peppolDocTypeCode: docTypeCode,
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    withholdingTaxRate: withholdingRate,
    withholdingTaxAmount: withholdingAmount,
    netPayableAmount,
    lines: computedLines
  };
}

function getMemoryStoreBucket(storage) {
  if (!storage._countryErpStore) {
    storage._countryErpStore = storage._auCountryFlowStore || {
      customSchemasByCountry: new Map(),
      tenantsByErpId: new Map(),
      entitiesByTenantUuid: new Map(),
      entitiesById: new Map(),
      taxProfilesByEntityId: new Map(),
      taxCodesByEntityId: new Map(),
      basRulesByEntityId: new Map(),
      returnRulesByEntityId: new Map(),
      contactsByEntityId: new Map(),
      invoicesByEntityId: new Map(),
      transmissionsByInvoiceId: new Map(),
      basLodgmentsByEntityId: new Map(),
      taxReturnsByEntityId: new Map(),
      payRunsByEntityId: new Map(),
      auditLogsByEntityId: new Map(),
      nexusByEntityId: new Map(),
      exemptionCertsByEntityId: new Map(),
      posFiscalReceiptsByEntityId: new Map(),
      saasSchedulesByEntityId: new Map()
    };
    if (!storage._countryErpStore.customSchemasByCountry) {
      storage._countryErpStore.customSchemasByCountry = new Map();
    }
    if (!storage._countryErpStore.returnRulesByEntityId) {
      storage._countryErpStore.returnRulesByEntityId = new Map();
    }
    if (!storage._countryErpStore.taxReturnsByEntityId) {
      storage._countryErpStore.taxReturnsByEntityId = new Map();
    }
    if (!storage._countryErpStore.nexusByEntityId) storage._countryErpStore.nexusByEntityId = new Map();
    if (!storage._countryErpStore.exemptionCertsByEntityId) storage._countryErpStore.exemptionCertsByEntityId = new Map();
    if (!storage._countryErpStore.posFiscalReceiptsByEntityId) storage._countryErpStore.posFiscalReceiptsByEntityId = new Map();
    if (!storage._countryErpStore.saasSchedulesByEntityId) storage._countryErpStore.saasSchedulesByEntityId = new Map();
    storage._auCountryFlowStore = storage._countryErpStore;
  }
  return storage._countryErpStore;
}

function createCountryErpStore(storage) {
  const useSql = Boolean(storage && storage.hasSqlEngine && typeof storage.query === 'function');

  async function appendAuditLogSql(entityId, tableName, recordId, action, actorId, oldData, newData) {
    const prevRes = await storage.query(
      'SELECT record_hash FROM audit_logs WHERE entity_id = $1 ORDER BY id DESC LIMIT 1',
      [entityId]
    );
    const prevHash = prevRes.rows.length ? prevRes.rows[0].record_hash : GENESIS_HASH;
    const recordHash = computeAuditHash(prevHash, {
      entityId,
      tableName,
      recordId,
      action,
      actorId: actorId || SYSTEM_ACTOR_ID,
      oldData: oldData || null,
      newData
    });
    const res = await storage.query(
      `INSERT INTO audit_logs (entity_id, table_name, record_id, action, actor_id, old_data, new_data, record_hash)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)
       RETURNING id, entity_id, table_name, record_id, action, actor_id, old_data, new_data, record_hash, created_at`,
      [
        entityId,
        tableName,
        recordId,
        action,
        actorId || SYSTEM_ACTOR_ID,
        oldData ? JSON.stringify(oldData) : null,
        JSON.stringify(newData),
        recordHash
      ]
    );
    return res.rows[0];
  }

  function appendAuditLogMemory(bucket, entityId, tableName, recordId, action, actorId, oldData, newData) {
    const list = bucket.auditLogsByEntityId.get(entityId) || [];
    const prevHash = list.length ? list[list.length - 1].recordHash : GENESIS_HASH;
    const recordHash = computeAuditHash(prevHash, {
      entityId,
      tableName,
      recordId,
      action,
      actorId: actorId || SYSTEM_ACTOR_ID,
      oldData: oldData || null,
      newData
    });
    const entry = {
      id: list.length + 1,
      entityId,
      tableName,
      recordId,
      action,
      actorId: actorId || SYSTEM_ACTOR_ID,
      oldData: oldData || null,
      newData,
      recordHash,
      createdAt: new Date().toISOString()
    };
    list.push(entry);
    bucket.auditLogsByEntityId.set(entityId, list);
    return entry;
  }

  function hydrateSchemaFromSqlRow(baseSchema, row) {
    if (!row) return baseSchema;
    const patch = {
      countryCode: row.country_code,
      name: row.country_name || baseSchema.name,
      status: row.status || baseSchema.status,
      defaults: {
        ...(baseSchema.defaults || {}),
        functionalCurrency: row.functional_currency !== undefined && row.functional_currency !== null
          ? row.functional_currency
          : (baseSchema.defaults && baseSchema.defaults.functionalCurrency) || '',
        fiscalYearStartMonth: Number(row.fiscal_year_start_month || (baseSchema.defaults && baseSchema.defaults.fiscalYearStartMonth) || 1)
      },
      ...(row.ui_schema || {}),
      tableSchemas: row.table_schemas || {},
      statutoryDefaults: row.statutory_defaults || {}
    };
    return deepMergeSchema(baseSchema, patch);
  }

  async function getCountrySchema(rawCountryCode) {
    const code = normalizeCountryCode(rawCountryCode || 'VN');
    const base = getBuiltinCountrySchema(code);
    if (useSql) {
      const res = await storage.query('SELECT * FROM country_erp_schemas WHERE country_code = $1', [code]);
      if (res.rows.length) {
        return hydrateSchemaFromSqlRow(base, res.rows[0]);
      }
      return base;
    }
    const bucket = getMemoryStoreBucket(storage);
    const custom = bucket.customSchemasByCountry.get(code);
    return custom ? deepMergeSchema(base, custom) : base;
  }

  async function listCountrySchemas() {
    const codes = new Set(listBuiltinCountryCodes());
    if (useSql) {
      const res = await storage.query('SELECT country_code FROM country_erp_schemas ORDER BY country_code');
      res.rows.forEach(r => codes.add(normalizeCountryCode(r.country_code)));
    } else {
      const bucket = getMemoryStoreBucket(storage);
      for (const k of bucket.customSchemasByCountry.keys()) {
        codes.add(k);
      }
    }
    const list = [];
    for (const c of codes) {
      list.push(await getCountrySchema(c));
    }
    return list;
  }

  async function upsertCountrySchema(rawCountryCode, patch = {}) {
    const code = normalizeCountryCode(rawCountryCode || patch.countryCode || 'OTHER');
    const current = await getCountrySchema(code);
    const base = current || buildGlobalPendingCountrySchema(code, patch);
    const merged = deepMergeSchema(base, {
      ...patch,
      countryCode: code,
      updatedAt: new Date().toISOString()
    });
    if (!merged.defaults) merged.defaults = {};
    if (patch.functionalCurrency !== undefined) {
      merged.defaults.functionalCurrency = String(patch.functionalCurrency || '').trim().toUpperCase();
    }
    if (patch.fiscalYearStartMonth !== undefined) {
      merged.defaults.fiscalYearStartMonth = Number(patch.fiscalYearStartMonth || 1);
    }
    if (
      patch.defaults
      && patch.defaults.returnType
      && !(patch.tableSchemas && patch.tableSchemas.tax_returns && patch.tableSchemas.tax_returns.returnType)
    ) {
      if (!merged.tableSchemas) merged.tableSchemas = {};
      if (!merged.tableSchemas.tax_returns) merged.tableSchemas.tax_returns = {};
      merged.tableSchemas.tax_returns.returnType = String(patch.defaults.returnType).trim();
    }

    const uiSchemaPayload = {
      shortName: merged.shortName,
      badgeLabel: merged.badgeLabel,
      policyTitle: merged.policyTitle,
      policyDescription: merged.policyDescription,
      applyPresetLabel: merged.applyPresetLabel,
      taxEngine: merged.taxEngine,
      einvoiceStandard: merged.einvoiceStandard,
      defaults: merged.defaults,
      onboardingSchema: merged.onboardingSchema,
      settingsSchema: merged.settingsSchema
    };

    if (useSql) {
      await storage.query(
        `INSERT INTO country_erp_schemas (
           country_code, country_name, status, functional_currency, fiscal_year_start_month,
           ui_schema, table_schemas, statutory_defaults, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, NOW())
         ON CONFLICT (country_code) DO UPDATE
         SET country_name = EXCLUDED.country_name,
             status = EXCLUDED.status,
             functional_currency = EXCLUDED.functional_currency,
             fiscal_year_start_month = EXCLUDED.fiscal_year_start_month,
             ui_schema = EXCLUDED.ui_schema,
             table_schemas = EXCLUDED.table_schemas,
             statutory_defaults = EXCLUDED.statutory_defaults,
             updated_at = NOW()`,
        [
          code,
          String(merged.name || code),
          String(merged.status || 'READY'),
          String((merged.defaults && merged.defaults.functionalCurrency) || ''),
          Number((merged.defaults && merged.defaults.fiscalYearStartMonth) || 1),
          JSON.stringify(uiSchemaPayload),
          JSON.stringify(merged.tableSchemas || {}),
          JSON.stringify(merged.statutoryDefaults || {})
        ]
      );
      return getCountrySchema(code);
    }

    const bucket = getMemoryStoreBucket(storage);
    bucket.customSchemasByCountry.set(code, merged);
    return deepCloneJson(merged);
  }

  async function validateTaxId(rawCountryCode, rawTaxId) {
    const code = normalizeCountryCode(rawCountryCode || 'VN');
    const schema = await getCountrySchema(code);
    let input = String(rawTaxId || '').trim();
    if (schema.invoiceProfile?.pattern) input = input.toUpperCase();
    if (code === 'AU') {
      const digits = normalizeAustralianABN(input);
      const valid = isValidAustralianABN(digits);
      return {
        countryCode: 'AU',
        valid,
        taxId: digits,
        formatted: formatAustralianABN(digits),
        einvoiceParticipantId: valid ? `0151:${digits}` : '',
        peppolParticipantId: valid ? `0151:${digits}` : '',
        validator: 'ATO ABN Checksum Validator'
      };
    }
    if (code === 'VN') {
      const cleaned = input.replace(/[^0-9-]/g, '');
      const valid = /^\d{10}(-\d{3})?$/.test(cleaned);
      return {
        countryCode: 'VN',
        valid,
        taxId: cleaned,
        formatted: cleaned,
        einvoiceParticipantId: '',
        validator: 'VN Tax ID Validator (10 / 13 digits)'
      };
    }
    if (code === 'US') {
      const digits = normalizeUsEin(input);
      const valid = isValidUsEin(digits);
      return {
        countryCode: 'US',
        valid,
        taxId: digits,
        formatted: formatUsEin(digits),
        einvoiceParticipantId: valid ? `0208:${digits}` : '',
        validator: 'IRS US EIN Validator (9 digits & campus prefix)'
      };
    }
    if (isEuCountryCode(code)) {
      const norm = normalizeEuVatId(input, code);
      const valid = isValidEuVatId(norm, code);
      return {
        countryCode: code,
        valid,
        taxId: norm,
        formatted: norm,
        einvoiceParticipantId: valid ? `9930:${norm}` : '',
        validator: `EU VIES Format Validator (${code})`
      };
    }
    const patternStr = schema && schema.onboardingSchema && schema.onboardingSchema.taxIdField && schema.onboardingSchema.taxIdField.pattern;
    const regex = patternStr ? new RegExp(patternStr) : /^[A-Za-z0-9\-./ ]{3,32}$/;
    const valid = Boolean(input && regex.test(input));
    return {
      countryCode: code,
      valid,
      taxId: input,
      formatted: input,
      einvoiceParticipantId: '',
      validator: `${code} Schema Validator`
    };
  }

  async function provisionCountryFlow({ erpTenantId, countryCode, company = {} }) {
    const code = normalizeCountryCode(countryCode || company.country || 'VN');
    const schema = await getCountrySchema(code);
    const defaults = schema.defaults || {};
    const statutoryProfile = company.statutoryProfile && typeof company.statutoryProfile === 'object'
      ? { ...company.statutoryProfile }
      : {};

    const invoiceProfile = schema.invoiceProfile?.standard === schema.einvoiceStandard ? schema.invoiceProfile : null;
    let cleanTaxId = String(company.taxCode || company.taxId || '').trim();
    if (invoiceProfile?.pattern) cleanTaxId = cleanTaxId.toUpperCase();
    if (code === 'AU') {
      cleanTaxId = normalizeAustralianABN(cleanTaxId);
      if (cleanTaxId && !isValidAustralianABN(cleanTaxId)) {
        throw createCountryHttpError(400, 'INVALID_ABN', 'Mã số ABN (11 chữ số) không vượt qua kiểm tra checksum của ATO.');
      }
    } else if (code === 'US' && cleanTaxId) {
      cleanTaxId = normalizeUsEin(cleanTaxId);
      if (!isValidUsEin(cleanTaxId)) {
        throw createCountryHttpError(400, 'INVALID_EIN', 'EIN Hoa Kỳ (9 chữ số) không hợp lệ theo quy tắc IRS.');
      }
    } else if (isEuCountryCode(code) && cleanTaxId) {
      cleanTaxId = normalizeEuVatId(cleanTaxId, code);
      if (!isValidEuVatId(cleanTaxId, code)) {
        throw createCountryHttpError(400, 'INVALID_EU_VAT_ID', `Mã số thuế VAT ${code} không đúng định dạng EU VIES.`);
      }
    }

    const isTaxRegistered = company.isGstRegistered !== undefined
      ? (company.isGstRegistered === true || String(company.isGstRegistered).toLowerCase() === 'true')
      : (statutoryProfile.isTaxRegistered !== undefined
          ? (statutoryProfile.isTaxRegistered === true || String(statutoryProfile.isTaxRegistered).toLowerCase() === 'true')
          : schema.status === 'READY' && !invoiceProfile);

    if (invoiceProfile?.pattern && (isTaxRegistered || cleanTaxId) &&
        !new RegExp(invoiceProfile.pattern).test(cleanTaxId)) {
      throw createCountryHttpError(400, 'INVALID_TAX_ID', schema.onboardingSchema.taxIdField.errorMessage);
    }

    const rawBasis = String(company.accountingBasis || statutoryProfile.accountingBasis || 'ACCRUAL').trim().toUpperCase();
    const accountingBasis = rawBasis === 'CASH' ? 'CASH' : 'ACCRUAL';
    const rawFreq = String(company.reportingFrequency || statutoryProfile.reportingFrequency || 'QUARTERLY').trim().toUpperCase();
    const reportingFrequency = ['MONTHLY', 'QUARTERLY', 'ANNUALLY'].includes(rawFreq) ? rawFreq : 'QUARTERLY';
    const returnType = String(
      (schema.tableSchemas && schema.tableSchemas.tax_returns && schema.tableSchemas.tax_returns.returnType) ||
      defaults.returnType ||
      `${code}_TAX_RETURN`
    ).trim();
    const returnMethod = String(
      company.basMethod ||
      statutoryProfile.taxFilingMethod ||
      statutoryProfile.basMethod ||
      defaults.returnMethod ||
      'STANDARD'
    ).trim().toUpperCase();
    const basMethod = code === 'AU'
      ? (returnMethod === 'FULL' ? 'FULL' : 'SIMPLER')
      : returnMethod;

    const baseCurrency = String(company.functionalCurrency || defaults.functionalCurrency || '').trim().toUpperCase();
    const fiscalYearStartMonth = Number(company.fiscalYearStartMonth || defaults.fiscalYearStartMonth || 1);
    const accStandard = String(company.accStandard || defaults.accountingStandard || '').trim();
    const einvoiceStandard = String(schema.einvoiceStandard || defaults.einvoiceStandard || '').trim();
    const provider = String(company.peppolApProvider || company.einvoiceProvider || defaults.einvoiceProvider || '').trim();
    const einvoiceProvider = provider && provider !== 'NONE' ? provider : null;
    const peppolParticipantId = String(
      company.peppolParticipantId ||
      statutoryProfile.peppolParticipantId ||
      statutoryProfile.einvoiceEndpointId ||
      (code === 'AU' && cleanTaxId ? `0151:${cleanTaxId}` : '')
    ).trim();

    const countrySpecificConfig = code === 'AU'
      ? {
          gst_rate: 0.1,
          no_abn_withholding_rate: 0.47,
          no_abn_threshold_aud: 75.0,
          buyer_info_threshold_aud: 1000.0,
          sg_rate: 0.12,
          payday_super_business_days: 7,
          ...statutoryProfile
        }
      : (code === 'US'
        ? {
            backup_withholding_rate: 0.24,
            form_1099_threshold_usd: 600,
            wayfair_nexus_sales_usd: 100000,
            wayfair_nexus_tx_count: 200,
            default_state_code: statutoryProfile.defaultStateCode || 'NY',
            sourcing_rule: statutoryProfile.sourcingRule || 'DESTINATION',
            pos_facta_enabled: statutoryProfile.posFactaEnabled !== false,
            ...statutoryProfile,
            tax_engine: schema.taxEngine || 'USA_GAAP_SALES_TAX_DBNA'
          }
        : (isEuCountryCode(code)
          ? {
              oss_threshold_eur: 10000,
              is_oss_registered: statutoryProfile.isOssRegistered !== false,
              simplified_invoice_limit_eur: (EU_MEMBER_VAT_MATRIX[code] && EU_MEMBER_VAT_MATRIX[code].simplifiedThresholdEur) || 400,
              pos_fiscal_regime: statutoryProfile.posFiscalRegime || (EU_MEMBER_VAT_MATRIX[code] && EU_MEMBER_VAT_MATRIX[code].posRegime) || 'EU_FISCAL_CHAIN',
              ...statutoryProfile,
              tax_engine: schema.taxEngine || 'EU_VAT_VIDA_EN16931'
            }
          : {
              ...statutoryProfile,
              default_tax_rate: company.vatRate || defaults.defaultTaxRate || '',
              tax_engine: schema.taxEngine || ''
            }));

    const seedTaxCodes = Array.isArray(company.taxCodes)
      ? company.taxCodes
      : ((schema.statutoryDefaults && Array.isArray(schema.statutoryDefaults.taxCodes)) ? schema.statutoryDefaults.taxCodes : []);

    if (useSql) {
      const tenantRes = await storage.query(
        `INSERT INTO tenants (erp_tenant_id, name, subscription_tier)
         VALUES ($1, $2, 'enterprise')
         ON CONFLICT (erp_tenant_id) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, erp_tenant_id, name`,
        [String(erpTenantId), String(company.companyName || `${code} Enterprise`)]
      );
      const tenantUuid = tenantRes.rows[0].id;

      const existingEntRes = await storage.query(
        'SELECT id FROM legal_entities WHERE tenant_id = $1 LIMIT 1',
        [tenantUuid]
      );
      let entity;
      if (existingEntRes.rows.length) {
        const upd = await storage.query(
          `UPDATE legal_entities
           SET country_code = $2, legal_name = $3, trading_name = $4, tax_id = $5,
               corporate_reg_no = $6, base_currency = $7, fiscal_year_start_month = $8,
               peppol_participant_id = $9, peppol_ap_provider = $10,
               accounting_standard = $11, einvoice_standard = $12, einvoice_provider = $13,
               einvoice_endpoint_id = $14, custom_attributes = $15::jsonb
           WHERE id = $1 RETURNING *`,
          [
            existingEntRes.rows[0].id,
            code,
            String(company.companyName || ''),
            String(company.tradeName || company.brandShortName || ''),
            cleanTaxId,
            String(company.acn || statutoryProfile.corporateRegNo || '').replace(/\s+/g, '') || null,
            baseCurrency,
            fiscalYearStartMonth,
            peppolParticipantId || null,
            einvoiceProvider,
            accStandard || null,
            einvoiceStandard || null,
            einvoiceProvider,
            peppolParticipantId || null,
            JSON.stringify({ address: company.address || '', statutoryProfile })
          ]
        );
        entity = upd.rows[0];
      } else {
        const ins = await storage.query(
          `INSERT INTO legal_entities (
             tenant_id, country_code, legal_name, trading_name, tax_id, corporate_reg_no,
             base_currency, fiscal_year_start_month, peppol_participant_id, peppol_ap_provider,
             accounting_standard, einvoice_standard, einvoice_provider, einvoice_endpoint_id, custom_attributes
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
           RETURNING *`,
          [
            tenantUuid,
            code,
            String(company.companyName || ''),
            String(company.tradeName || company.brandShortName || ''),
            cleanTaxId,
            String(company.acn || statutoryProfile.corporateRegNo || '').replace(/\s+/g, '') || null,
            baseCurrency,
            fiscalYearStartMonth,
            peppolParticipantId || null,
            einvoiceProvider,
            accStandard || null,
            einvoiceStandard || null,
            einvoiceProvider,
            peppolParticipantId || null,
            JSON.stringify({ address: company.address || '', statutoryProfile })
          ]
        );
        entity = ins.rows[0];
      }

      await storage.query(
        `INSERT INTO entity_tax_profiles (
           entity_id, is_tax_registered, tax_reg_effective_from, accounting_basis,
           reporting_frequency, bas_method, return_type, return_method, country_specific_config, custom_fields
         ) VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb)
         ON CONFLICT (entity_id) DO UPDATE
         SET is_tax_registered = EXCLUDED.is_tax_registered,
             accounting_basis = EXCLUDED.accounting_basis,
             reporting_frequency = EXCLUDED.reporting_frequency,
             bas_method = EXCLUDED.bas_method,
             return_type = EXCLUDED.return_type,
             return_method = EXCLUDED.return_method,
             country_specific_config = EXCLUDED.country_specific_config,
             custom_fields = EXCLUDED.custom_fields,
             updated_at = NOW()`,
        [
          entity.id,
          isTaxRegistered,
          accountingBasis,
          reportingFrequency,
          basMethod,
          returnType,
          returnMethod,
          JSON.stringify(countrySpecificConfig),
          JSON.stringify(statutoryProfile)
        ]
      );

      for (const def of seedTaxCodes) {
        const tcRes = await storage.query(
          `INSERT INTO tax_codes (
             entity_id, code, name, tax_type, rate, is_recoverable, peppol_tax_category,
             is_active, tax_group, gl_account_code, account_nature, sub_item_code, authority_code, legal_basis
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $9, $10, $11, $12, $13)
           ON CONFLICT (entity_id, code) DO UPDATE
           SET name = EXCLUDED.name, rate = EXCLUDED.rate, tax_type = EXCLUDED.tax_type,
               gl_account_code = EXCLUDED.gl_account_code, sub_item_code = EXCLUDED.sub_item_code
           RETURNING id`,
          [
            entity.id,
            String(def.code).toUpperCase(),
            String(def.name || def.code),
            String(def.taxType || 'OUTPUT_TAX'),
            Number(def.rate || 0),
            def.isRecoverable !== false,
            String(def.peppolTaxCategory || 'S').slice(0, 16),
            def.taxGroup || def.taxType || 'CUSTOM',
            def.glAccountCode || '',
            def.accountNature || '',
            def.subItemCode || '',
            def.authorityCode || code,
            def.legalBasis || ''
          ]
        );
        const taxCodeId = tcRes.rows[0].id;
        for (const [dir, gKey, tKey] of [['SALE', 'saleGrossBox', 'saleTaxBox'], ['PURCHASE', 'purchaseGrossBox', 'purchaseTaxBox']]) {
          const grossBox = def[gKey] || null;
          const taxBox = def[tKey] || null;
          if (!grossBox && !taxBox) continue;
          await storage.query(
            `INSERT INTO tax_return_mapping_rules (
               entity_id, country_code, return_type, tax_code_id, transaction_direction,
               gross_box_code, tax_box_code, sign_multiplier
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
             ON CONFLICT (entity_id, return_type, tax_code_id, transaction_direction) DO NOTHING`,
            [entity.id, code, returnType, taxCodeId, dir, grossBox, taxBox]
          );
          if (code === 'AU') {
            await storage.query(
              `INSERT INTO bas_mapping_rules (entity_id, tax_code_id, transaction_direction, bas_box_gross, bas_box_tax, sign_multiplier)
               VALUES ($1, $2, $3, $4, $5, 1)
               ON CONFLICT (entity_id, tax_code_id, transaction_direction) DO NOTHING`,
              [entity.id, taxCodeId, dir, grossBox, taxBox]
            );
          }
        }
      }

      await appendAuditLogSql(
        entity.id,
        'legal_entities',
        entity.id,
        'INSERT',
        SYSTEM_ACTOR_ID,
        null,
        {
          countryCode: code,
          legalName: entity.legal_name,
          taxId: cleanTaxId,
          returnType,
          returnMethod,
          isTaxRegistered
        }
      );

      return getEntityBundle(erpTenantId);
    }

    // Memory Driver parity store
    const bucket = getMemoryStoreBucket(storage);
    const tenantUuid = crypto.randomUUID();
    const entityId = crypto.randomUUID();
    bucket.tenantsByErpId.set(String(erpTenantId), {
      id: tenantUuid,
      erpTenantId: String(erpTenantId),
      name: String(company.companyName || `${code} Enterprise`),
      subscriptionTier: 'enterprise',
      createdAt: new Date().toISOString()
    });

    const entityRec = {
      id: entityId,
      tenantId: tenantUuid,
      erpTenantId: String(erpTenantId),
      countryCode: code,
      legalName: String(company.companyName || ''),
      tradingName: String(company.tradeName || company.brandShortName || ''),
      taxId: cleanTaxId,
      corporateRegNo: String(company.acn || statutoryProfile.corporateRegNo || '').replace(/\s+/g, '') || '',
      baseCurrency,
      fiscalYearStartMonth,
      accountingStandard: accStandard,
      einvoiceStandard,
      einvoiceProvider: einvoiceProvider || '',
      einvoiceEndpointId: peppolParticipantId,
      peppolParticipantId,
      peppolApProvider: einvoiceProvider || '',
      address: company.address || '',
      customAttributes: { statutoryProfile },
      createdAt: new Date().toISOString()
    };
    bucket.entitiesByTenantUuid.set(tenantUuid, entityRec);
    bucket.entitiesById.set(entityId, entityRec);

    bucket.taxProfilesByEntityId.set(entityId, {
      id: crypto.randomUUID(),
      entityId,
      isTaxRegistered,
      isGstRegistered: isTaxRegistered,
      taxRegEffectiveFrom: new Date().toISOString().slice(0, 10),
      taxRegEffectiveTo: null,
      accountingBasis,
      reportingFrequency,
      basMethod,
      returnType,
      returnMethod,
      countrySpecificConfig,
      customFields: statutoryProfile,
      updatedAt: new Date().toISOString()
    });

    const taxCodes = [];
    const basRules = [];
    const returnRules = [];
    for (const def of seedTaxCodes) {
      const tc = {
        id: crypto.randomUUID(),
        entityId,
        code: String(def.code).toUpperCase(),
        name: String(def.name || def.code),
        taxType: String(def.taxType || 'OUTPUT_TAX'),
        taxGroup: def.taxGroup || def.taxType || 'CUSTOM',
        rate: Number(def.rate || 0),
        isRecoverable: def.isRecoverable !== false,
        peppolTaxCategory: String(def.peppolTaxCategory || 'S'),
        glAccountCode: def.glAccountCode || '',
        accountNature: def.accountNature || '',
        subItemCode: def.subItemCode || '',
        authorityCode: def.authorityCode || code,
        legalBasis: def.legalBasis || '',
        isActive: true
      };
      taxCodes.push(tc);
      for (const [dir, gKey, tKey] of [['SALE', 'saleGrossBox', 'saleTaxBox'], ['PURCHASE', 'purchaseGrossBox', 'purchaseTaxBox']]) {
        const grossBox = def[gKey] || null;
        const taxBox = def[tKey] || null;
        if (!grossBox && !taxBox) continue;
        returnRules.push({
          id: crypto.randomUUID(),
          entityId,
          countryCode: code,
          returnType,
          taxCodeId: tc.id,
          taxCode: tc.code,
          transactionDirection: dir,
          grossBoxCode: grossBox,
          taxBoxCode: taxBox,
          signMultiplier: Number(def.signMultiplier || 1)
        });
        if (code === 'AU') {
          basRules.push({
            id: crypto.randomUUID(),
            entityId,
            taxCodeId: tc.id,
            taxCode: tc.code,
            transactionDirection: dir,
            basBoxGross: grossBox,
            basBoxTax: taxBox,
            signMultiplier: Number(def.signMultiplier || 1)
          });
        }
      }
    }

    bucket.taxCodesByEntityId.set(entityId, taxCodes);
    bucket.basRulesByEntityId.set(entityId, basRules);
    bucket.returnRulesByEntityId.set(entityId, returnRules);
    bucket.contactsByEntityId.set(entityId, []);
    bucket.invoicesByEntityId.set(entityId, []);
    bucket.basLodgmentsByEntityId.set(entityId, []);
    bucket.taxReturnsByEntityId.set(entityId, []);
    bucket.payRunsByEntityId.set(entityId, []);

    appendAuditLogMemory(
      bucket,
      entityId,
      'legal_entities',
      entityId,
      'INSERT',
      SYSTEM_ACTOR_ID,
      null,
      {
        countryCode: code,
        legalName: entityRec.legalName,
        taxId: cleanTaxId,
        returnType,
        returnMethod,
        isTaxRegistered
      }
    );

    return getEntityBundle(erpTenantId);
  }

  async function provisionAustraliaFlow({ erpTenantId, company = {} }) {
    return provisionCountryFlow({ erpTenantId, countryCode: 'AU', company });
  }

  async function getEntityBundle(erpTenantId, expectedCountryCode = '') {
    const filterCode = expectedCountryCode ? normalizeCountryCode(expectedCountryCode) : '';
    let bundle = null;
    if (useSql) {
      const entRes = await storage.query(
        `SELECT le.*
         FROM legal_entities le
         JOIN tenants t ON t.id = le.tenant_id
         WHERE t.erp_tenant_id = $1
         LIMIT 1`,
        [String(erpTenantId)]
      );
      if (!entRes.rows.length) return null;
      const e = entRes.rows[0];
      if (filterCode && normalizeCountryCode(e.country_code) !== filterCode) return null;

      const [profRes, tcRes, retRulesRes, basRulesRes] = await Promise.all([
        storage.query('SELECT * FROM entity_tax_profiles WHERE entity_id = $1', [e.id]),
        storage.query('SELECT * FROM tax_codes WHERE entity_id = $1 ORDER BY code', [e.id]),
        storage.query('SELECT * FROM tax_return_mapping_rules WHERE entity_id = $1', [e.id]),
        storage.query('SELECT * FROM bas_mapping_rules WHERE entity_id = $1', [e.id])
      ]);
      const p = profRes.rows[0] || {};
      const cCode = normalizeCountryCode(e.country_code);
      bundle = {
        legalEntity: {
          id: e.id,
          tenantId: e.tenant_id,
          countryCode: cCode,
          legalName: e.legal_name,
          tradingName: e.trading_name || '',
          taxId: e.tax_id || '',
          abnFormatted: cCode === 'AU' ? formatAustralianABN(e.tax_id || '') : (e.tax_id || ''),
          corporateRegNo: e.corporate_reg_no || '',
          baseCurrency: e.base_currency || '',
          fiscalYearStartMonth: Number(e.fiscal_year_start_month || 1),
          accountingStandard: e.accounting_standard || '',
          einvoiceStandard: e.einvoice_standard || '',
          einvoiceProvider: e.einvoice_provider || e.peppol_ap_provider || '',
          einvoiceEndpointId: e.einvoice_endpoint_id || e.peppol_participant_id || '',
          peppolParticipantId: e.peppol_participant_id || '',
          peppolApProvider: e.peppol_ap_provider || '',
          customAttributes: e.custom_attributes || {}
        },
        taxProfile: {
          id: p.id,
          entityId: e.id,
          isTaxRegistered: Boolean(p.is_tax_registered),
          isGstRegistered: Boolean(p.is_tax_registered),
          accountingBasis: p.accounting_basis || 'ACCRUAL',
          reportingFrequency: p.reporting_frequency || 'QUARTERLY',
          basMethod: p.bas_method || p.return_method || 'STANDARD',
          returnType: p.return_type || `${cCode}_TAX_RETURN`,
          returnMethod: p.return_method || p.bas_method || 'STANDARD',
          countrySpecificConfig: p.country_specific_config || {},
          customFields: p.custom_fields || {}
        },
        taxCodes: tcRes.rows.map(r => ({
          id: r.id,
          entityId: r.entity_id,
          code: r.code,
          name: r.name,
          taxType: r.tax_type,
          taxGroup: r.tax_group || r.tax_type,
          rate: Number(r.rate),
          isRecoverable: Boolean(r.is_recoverable),
          peppolTaxCategory: r.peppol_tax_category || '',
          glAccountCode: r.gl_account_code || '',
          accountNature: r.account_nature || '',
          subItemCode: r.sub_item_code || '',
          authorityCode: r.authority_code || '',
          legalBasis: r.legal_basis || '',
          isActive: Boolean(r.is_active)
        })),
        returnMappingRules: retRulesRes.rows.map(r => ({
          id: r.id,
          entityId: r.entity_id,
          countryCode: r.country_code,
          returnType: r.return_type,
          taxCodeId: r.tax_code_id,
          transactionDirection: r.transaction_direction,
          grossBoxCode: r.gross_box_code,
          taxBoxCode: r.tax_box_code,
          boxLabel: r.box_label || '',
          signMultiplier: Number(r.sign_multiplier || 1)
        })),
        basMappingRules: basRulesRes.rows.map(r => ({
          id: r.id,
          entityId: r.entity_id,
          taxCodeId: r.tax_code_id,
          transactionDirection: r.transaction_direction,
          basBoxGross: r.bas_box_gross,
          basBoxTax: r.bas_box_tax,
          signMultiplier: Number(r.sign_multiplier || 1)
        }))
      };
    } else {
      const bucket = getMemoryStoreBucket(storage);
      const tenantRec = bucket.tenantsByErpId.get(String(erpTenantId));
      if (!tenantRec) return null;
      const entity = bucket.entitiesByTenantUuid.get(tenantRec.id);
      if (!entity) return null;
      const cCode = normalizeCountryCode(entity.countryCode);
      if (filterCode && cCode !== filterCode) return null;
      const taxProfile = bucket.taxProfilesByEntityId.get(entity.id);
      bundle = {
        legalEntity: {
          ...entity,
          abnFormatted: cCode === 'AU' ? formatAustralianABN(entity.taxId || '') : (entity.taxId || '')
        },
        taxProfile,
        taxCodes: bucket.taxCodesByEntityId.get(entity.id) || [],
        returnMappingRules: bucket.returnRulesByEntityId.get(entity.id) || [],
        basMappingRules: bucket.basRulesByEntityId.get(entity.id) || []
      };
    }

    bundle.countrySchema = await getCountrySchema(bundle.legalEntity.countryCode);
    return bundle;
  }

  async function getAuEntityBundle(erpTenantId) {
    return getEntityBundle(erpTenantId, 'AU');
  }

  function requireBundleOrThrow(bundle, countryLabel = '') {
    if (!bundle || !bundle.legalEntity) {
      throw createCountryHttpError(
        404,
        countryLabel === 'AU' ? 'AU_ENTITY_NOT_FOUND' : 'ENTITY_NOT_FOUND',
        countryLabel === 'AU'
          ? 'Doanh nghiệp chưa được cấu hình theo luồng pháp nhân Úc (AU).'
          : 'Doanh nghiệp chưa được cấu hình luồng pháp nhân quốc gia.'
      );
    }
    return bundle;
  }

  async function updateEntityProfile(erpTenantId, patch = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const cCode = bundle.legalEntity.countryCode;
    const profile = bundle.countrySchema?.invoiceProfile;
    const localProfile = profile?.standard === bundle.legalEntity.einvoiceStandard ? profile : null;

    let nextTaxId = patch.taxId !== undefined ? String(patch.taxId || '').trim() : bundle.legalEntity.taxId;
    if (cCode === 'AU' && nextTaxId) {
      nextTaxId = normalizeAustralianABN(nextTaxId);
      if (!isValidAustralianABN(nextTaxId)) {
        throw createCountryHttpError(400, 'INVALID_ABN', 'ABN phải gồm 11 chữ số hợp lệ theo chuẩn ATO.');
      }
    }

    const requestedRegistration = patch.isGstRegistered ?? patch.isTaxRegistered;
    const nextRegistered = requestedRegistration === undefined
      ? bundle.taxProfile.isTaxRegistered
      : (localProfile ? String(requestedRegistration).toLowerCase() === 'true' : Boolean(requestedRegistration));
    if (localProfile?.pattern) {
      nextTaxId = String(nextTaxId || '').toUpperCase();
      if ((nextRegistered || nextTaxId) && !new RegExp(localProfile.pattern).test(nextTaxId)) {
        throw createCountryHttpError(400, 'INVALID_TAX_ID', bundle.countrySchema.onboardingSchema.taxIdField.errorMessage);
      }
    }
    const nextConfig = { ...bundle.taxProfile.countrySpecificConfig };
    for (const [key] of localProfile?.fields || []) {
      if (Object.hasOwn(patch.statutoryProfile || {}, key)) {
        nextConfig[key] = String(patch.statutoryProfile[key] ?? '').trim().slice(0, 480);
      }
    }
    const nextBasis = patch.accountingBasis
      ? (String(patch.accountingBasis).toUpperCase() === 'CASH' ? 'CASH' : 'ACCRUAL')
      : bundle.taxProfile.accountingBasis;
    const nextFreq = ['MONTHLY', 'QUARTERLY', 'ANNUALLY'].includes(String(patch.reportingFrequency || '').toUpperCase())
      ? String(patch.reportingFrequency).toUpperCase()
      : bundle.taxProfile.reportingFrequency;
    const nextMethod = String(
      patch.returnMethod || patch.basMethod || bundle.taxProfile.returnMethod || bundle.taxProfile.basMethod || 'STANDARD'
    ).trim().toUpperCase();
    const nextEndpoint = patch.einvoiceEndpointId || patch.peppolParticipantId ||
      (cCode === 'AU' && nextTaxId ? `0151:${nextTaxId}` : bundle.legalEntity.einvoiceEndpointId || '');
    const nextProvider = patch.einvoiceProvider !== undefined
      ? patch.einvoiceProvider
      : (patch.peppolApProvider !== undefined ? patch.peppolApProvider : bundle.legalEntity.einvoiceProvider);

    if (useSql) {
      await storage.query(
        `UPDATE legal_entities
         SET tax_id = $2,
             peppol_participant_id = COALESCE($3, peppol_participant_id),
             einvoice_endpoint_id = COALESCE($3, einvoice_endpoint_id),
             peppol_ap_provider = COALESCE($4, peppol_ap_provider),
             einvoice_provider = COALESCE($4, einvoice_provider)
         WHERE id = $1`,
        [entityId, nextTaxId, nextEndpoint || null, nextProvider || null]
      );
      await storage.query(
        `UPDATE entity_tax_profiles
         SET is_tax_registered = $2,
             accounting_basis = $3,
             reporting_frequency = $4,
             bas_method = $5,
             return_method = $5,
             country_specific_config = COALESCE($6::jsonb, country_specific_config),
             updated_at = NOW()
         WHERE entity_id = $1`,
        [entityId, nextRegistered, nextBasis, nextFreq, nextMethod, localProfile ? JSON.stringify(nextConfig) : null]
      );
      await appendAuditLogSql(
        entityId,
        'entity_tax_profiles',
        entityId,
        'STATUS_CHANGE',
        SYSTEM_ACTOR_ID,
        bundle.taxProfile,
        { taxId: nextTaxId, isTaxRegistered: nextRegistered, accountingBasis: nextBasis, reportingFrequency: nextFreq, returnMethod: nextMethod,
          countrySpecificConfig: nextConfig }
      );
      return getEntityBundle(erpTenantId, expectedCountry);
    }

    const bucket = getMemoryStoreBucket(storage);
    const oldProfile = { ...bundle.taxProfile };
    bundle.legalEntity.taxId = nextTaxId;
    if (nextEndpoint) {
      bundle.legalEntity.peppolParticipantId = nextEndpoint;
      bundle.legalEntity.einvoiceEndpointId = nextEndpoint;
    }
    if (nextProvider !== undefined) {
      bundle.legalEntity.peppolApProvider = String(nextProvider || '');
      bundle.legalEntity.einvoiceProvider = String(nextProvider || '');
    }
    bundle.taxProfile.isTaxRegistered = nextRegistered;
    bundle.taxProfile.isGstRegistered = nextRegistered;
    bundle.taxProfile.accountingBasis = nextBasis;
    bundle.taxProfile.reportingFrequency = nextFreq;
    bundle.taxProfile.basMethod = nextMethod;
    bundle.taxProfile.returnMethod = nextMethod;
    if (localProfile) bundle.taxProfile.countrySpecificConfig = nextConfig;
    bundle.taxProfile.updatedAt = new Date().toISOString();
    appendAuditLogMemory(
      bucket,
      entityId,
      'entity_tax_profiles',
      entityId,
      'STATUS_CHANGE',
      SYSTEM_ACTOR_ID,
      oldProfile,
      bundle.taxProfile
    );
    return getEntityBundle(erpTenantId, expectedCountry);
  }

  async function listTaxCodes(erpTenantId) {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId));
    return bundle.taxCodes;
  }

  async function upsertTaxCode(erpTenantId, payload = {}) {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId));
    const entityId = bundle.legalEntity.id;
    const countryCode = bundle.legalEntity.countryCode;
    const returnType = bundle.taxProfile.returnType || `${countryCode}_TAX_RETURN`;
    const code = String(payload.code || '').trim().toUpperCase();
    const name = String(payload.name || '').trim();
    if (!code || !name) {
      throw createCountryHttpError(400, 'TAX_CODE_REQUIRED', 'Mã thuế và tên thuế là bắt buộc.');
    }
    const rate = Number(payload.rate || 0);
    const taxType = String(payload.taxType || 'OUTPUT_TAX').trim();
    const isRecoverable = payload.isRecoverable !== false;
    const peppolTaxCategory = String(payload.peppolTaxCategory || (rate > 0 ? 'S' : 'Z')).trim();

    if (useSql) {
      const res = await storage.query(
        `INSERT INTO tax_codes (
           entity_id, code, name, tax_type, rate, is_recoverable, peppol_tax_category,
           is_active, tax_group, gl_account_code, account_nature, sub_item_code, authority_code, legal_basis
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (entity_id, code) DO UPDATE
         SET name = EXCLUDED.name, tax_type = EXCLUDED.tax_type, rate = EXCLUDED.rate,
             is_recoverable = EXCLUDED.is_recoverable, peppol_tax_category = EXCLUDED.peppol_tax_category,
             gl_account_code = EXCLUDED.gl_account_code, sub_item_code = EXCLUDED.sub_item_code
         RETURNING *`,
        [
          entityId, code, name, taxType, rate, isRecoverable, peppolTaxCategory,
          payload.taxGroup || taxType, payload.glAccountCode || '', payload.accountNature || '',
          payload.subItemCode || '', payload.authorityCode || countryCode, payload.legalBasis || ''
        ]
      );
      const tc = res.rows[0];
      for (const [dir, gKey, tKey] of [['SALE', 'saleGrossBox', 'saleTaxBox'], ['PURCHASE', 'purchaseGrossBox', 'purchaseTaxBox']]) {
        if (!payload[gKey] && !payload[tKey]) continue;
        await storage.query(
          `INSERT INTO tax_return_mapping_rules (
             entity_id, country_code, return_type, tax_code_id, transaction_direction, gross_box_code, tax_box_code, sign_multiplier
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1)
           ON CONFLICT (entity_id, return_type, tax_code_id, transaction_direction) DO UPDATE
           SET gross_box_code = EXCLUDED.gross_box_code, tax_box_code = EXCLUDED.tax_box_code`,
          [entityId, countryCode, returnType, tc.id, dir, payload[gKey] || null, payload[tKey] || null]
        );
      }
      const refreshed = await getEntityBundle(erpTenantId);
      return refreshed.taxCodes.find(t => t.code === code);
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.taxCodesByEntityId.get(entityId) || [];
    let tc = list.find(t => t.code === code);
    if (!tc) {
      tc = {
        id: crypto.randomUUID(),
        entityId,
        code,
        name,
        taxType,
        taxGroup: payload.taxGroup || taxType,
        rate,
        isRecoverable,
        peppolTaxCategory,
        glAccountCode: payload.glAccountCode || '',
        accountNature: payload.accountNature || '',
        subItemCode: payload.subItemCode || '',
        authorityCode: payload.authorityCode || countryCode,
        legalBasis: payload.legalBasis || '',
        isActive: true
      };
      list.push(tc);
    } else {
      Object.assign(tc, {
        name,
        taxType,
        taxGroup: payload.taxGroup || tc.taxGroup,
        rate,
        isRecoverable,
        peppolTaxCategory,
        glAccountCode: payload.glAccountCode !== undefined ? payload.glAccountCode : tc.glAccountCode,
        subItemCode: payload.subItemCode !== undefined ? payload.subItemCode : tc.subItemCode
      });
    }
    bucket.taxCodesByEntityId.set(entityId, list);

    const rules = bucket.returnRulesByEntityId.get(entityId) || [];
    for (const [dir, gKey, tKey] of [['SALE', 'saleGrossBox', 'saleTaxBox'], ['PURCHASE', 'purchaseGrossBox', 'purchaseTaxBox']]) {
      if (!payload[gKey] && !payload[tKey]) continue;
      const existingRule = rules.find(r => r.taxCodeId === tc.id && r.transactionDirection === dir);
      if (existingRule) {
        existingRule.grossBoxCode = payload[gKey] || null;
        existingRule.taxBoxCode = payload[tKey] || null;
      } else {
        rules.push({
          id: crypto.randomUUID(),
          entityId,
          countryCode,
          returnType,
          taxCodeId: tc.id,
          taxCode: tc.code,
          transactionDirection: dir,
          grossBoxCode: payload[gKey] || null,
          taxBoxCode: payload[tKey] || null,
          signMultiplier: 1
        });
      }
    }
    bucket.returnRulesByEntityId.set(entityId, rules);
    return { ...tc };
  }

  function mapSqlContactRow(r) {
    return {
      id: r.id,
      entityId: r.entity_id,
      contactType: r.contact_type,
      legalName: r.legal_name,
      tradingName: r.trading_name || '',
      countryCode: r.country_code,
      taxId: r.tax_id || '',
      isGstRegistered: Boolean(r.is_gst_registered),
      noAbnExemptionReason: r.no_abn_exemption_reason || r.withholding_exemption_reason || null,
      rctiAgreementActive: Boolean(r.rcti_agreement_active || r.self_billing_agreement_active),
      rctiAgreementSignedAt: r.rcti_agreement_signed_at || null,
      peppolEndpointId: r.peppol_endpoint_id || r.einvoice_endpoint_id || '',
      billingAddress: r.billing_address || {},
      createdAt: r.created_at
    };
  }

  async function listContacts(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM contacts WHERE entity_id = $1 ORDER BY created_at DESC', [entityId]);
      return res.rows.map(mapSqlContactRow);
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.contactsByEntityId.get(entityId) || []).map(c => ({ ...c }));
  }

  async function createContact(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const legalName = String(payload.legalName || '').trim();
    if (!legalName) {
      throw createCountryHttpError(400, 'CONTACT_NAME_REQUIRED', 'Tên pháp lý đối tác là bắt buộc.');
    }
    const countryCode = normalizeCountryCode(payload.countryCode || bundle.legalEntity.countryCode || 'OTHER');
    const rawTaxId = countryCode === 'AU'
      ? (payload.taxId ? normalizeAustralianABN(payload.taxId) : '')
      : String(payload.taxId || '').trim();
    if (countryCode === 'AU' && rawTaxId && !isValidAustralianABN(rawTaxId)) {
      throw createCountryHttpError(400, 'INVALID_ABN', 'ABN của đối tác không hợp lệ theo thuật toán ATO.');
    }
    const contactType = ['CUSTOMER', 'SUPPLIER', 'BOTH'].includes(String(payload.contactType || '').toUpperCase())
      ? String(payload.contactType).toUpperCase()
      : 'BOTH';
    const rctiAgreementActive = Boolean(payload.rctiAgreementActive || payload.selfBillingAgreementActive);
    const einvoiceEndpoint = String(
      payload.einvoiceEndpointId || payload.peppolEndpointId || (countryCode === 'AU' && rawTaxId ? `0151:${rawTaxId}` : '')
    ).trim();
    const billingAddress = payload.billingAddress && typeof payload.billingAddress === 'object'
      ? payload.billingAddress
      : { streetName: '', cityName: '', postalZone: '', countryCode };

    if (useSql) {
      const res = await storage.query(
        `INSERT INTO contacts (
           entity_id, contact_type, legal_name, trading_name, country_code, tax_id,
           is_gst_registered, abn_verified_at, tax_id_verified_at, no_abn_exemption_reason,
           withholding_exemption_reason, rcti_agreement_active, self_billing_agreement_active,
           rcti_agreement_signed_at, peppol_endpoint_id, einvoice_endpoint_id, billing_address
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, $9, $10, $10, $11, $12, $12, $13::jsonb)
         RETURNING *`,
        [
          entityId, contactType, legalName, String(payload.tradingName || ''), countryCode,
          rawTaxId || null, Boolean(payload.isGstRegistered ?? payload.isTaxRegistered),
          rawTaxId ? new Date().toISOString() : null,
          payload.noAbnExemptionReason || payload.withholdingExemptionReason || null,
          rctiAgreementActive,
          rctiAgreementActive ? (payload.rctiAgreementSignedAt || new Date().toISOString().slice(0, 10)) : null,
          einvoiceEndpoint || null,
          JSON.stringify(billingAddress)
        ]
      );
      return mapSqlContactRow(res.rows[0]);
    }

    const bucket = getMemoryStoreBucket(storage);
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      contactType,
      legalName,
      tradingName: String(payload.tradingName || ''),
      countryCode,
      taxId: rawTaxId,
      isGstRegistered: Boolean(payload.isGstRegistered ?? payload.isTaxRegistered),
      noAbnExemptionReason: payload.noAbnExemptionReason || payload.withholdingExemptionReason || null,
      rctiAgreementActive,
      rctiAgreementSignedAt: rctiAgreementActive ? (payload.rctiAgreementSignedAt || new Date().toISOString().slice(0, 10)) : null,
      peppolEndpointId: einvoiceEndpoint,
      einvoiceEndpointId: einvoiceEndpoint,
      billingAddress,
      createdAt: new Date().toISOString()
    };
    const list = bucket.contactsByEntityId.get(entityId) || [];
    list.push(rec);
    bucket.contactsByEntityId.set(entityId, list);
    return { ...rec };
  }

  function buildEvaluationPayloadForEntity(bundle, contact, rawPayload = {}) {
    const entity = bundle.legalEntity;
    const taxProfile = bundle.taxProfile;
    const schema = bundle.countrySchema || getBuiltinCountrySchema(entity.countryCode);
    const roles = (schema.defaults && schema.defaults.accountRoles) || {};
    const direction = String(rawPayload.direction || 'AR').trim().toUpperCase() === 'AP' ? 'AP' : 'AR';
    const taxCodeByCode = new Map(bundle.taxCodes.map(tc => [String(tc.code).toUpperCase(), tc]));
    const fallbackTaxCode = bundle.taxCodes[0] || null;
    const isAu = entity.countryCode === 'AU';
    const localProfile = schema.invoiceProfile?.standard === entity.einvoiceStandard ? schema.invoiceProfile : null;

    const entityParty = {
      legalName: entity.legalName,
      tradingName: entity.tradingName,
      taxId: entity.taxId,
      abn: entity.taxId,
      ein: entity.countryCode === 'US' ? entity.taxId : '',
      vatId: isEuCountryCode(entity.countryCode) ? entity.taxId : '',
      isGstRegistered: taxProfile.isTaxRegistered,
      peppolEndpointId: entity.peppolParticipantId || entity.einvoiceEndpointId,
      einvoiceEndpointId: entity.einvoiceEndpointId || entity.peppolParticipantId,
      address: rawPayload.entityAddress || {
        streetName: '',
        cityName: '',
        postalZone: '',
        stateCode: (taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.default_state_code) || '',
        countryCode: entity.countryCode
      }
    };
    const contactParty = contact
      ? {
          legalName: contact.legalName,
          tradingName: contact.tradingName,
          taxId: contact.taxId,
          abn: contact.taxId,
          ein: contact.countryCode === 'US' ? contact.taxId : '',
          vatId: isEuCountryCode(contact.countryCode) ? contact.taxId : '',
          isGstRegistered: contact.isGstRegistered,
          peppolEndpointId: contact.peppolEndpointId || contact.einvoiceEndpointId,
          einvoiceEndpointId: contact.einvoiceEndpointId || contact.peppolEndpointId,
          exemptionCertNumber: contact.exemptionCertNumber || '',
          withholdingExemptionReason: contact.noAbnExemptionReason || '',
          address: {
            streetName: (contact.billingAddress && contact.billingAddress.streetName) || '',
            cityName: (contact.billingAddress && contact.billingAddress.cityName) || '',
            postalZone: (contact.billingAddress && contact.billingAddress.postalZone) || '',
            stateCode: (contact.billingAddress && contact.billingAddress.stateCode) || '',
            countryCode: (contact.billingAddress && contact.billingAddress.countryCode) || contact.countryCode || entity.countryCode
          }
        }
      : (rawPayload.counterparty || { legalName: '', address: { countryCode: entity.countryCode } });

    const seller = rawPayload.seller || (direction === 'AR' ? entityParty : contactParty);
    const buyer = rawPayload.buyer || (direction === 'AR' ? contactParty : entityParty);

    const lines = (Array.isArray(rawPayload.lines) ? rawPayload.lines : []).map((l, idx) => {
      const sellerRegistered = direction === 'AR' ? taxProfile.isTaxRegistered : seller.isGstRegistered;
      const defaultCode = localProfile
        ? (sellerRegistered ? '' : `${entity.countryCode}_OUTSIDE`)
        : (isAu ? 'GST' : fallbackTaxCode?.code);
      const code = String(l.taxCode || defaultCode || '').trim().toUpperCase();
      const tc = taxCodeByCode.get(code) || (localProfile ? null : ((isAu ? taxCodeByCode.get('GST') : null) || fallbackTaxCode));
      return {
        lineNumber: Number(l.lineNumber || idx + 1),
        itemCode: l.itemCode || '',
        itemType: l.itemType || '',
        supplyKind: l.supplyKind || '',
        serviceMonths: l.serviceMonths || 1,
        selfAssessUseTax: Boolean(l.selfAssessUseTax),
        stateTaxRate: l.stateTaxRate,
        localTaxRate: l.localTaxRate,
        description: l.description || 'Goods/Services',
        quantity: Number(localProfile ? (l.quantity ?? 1) : (l.quantity || 1)),
        unitCode: l.unitCode || 'EA',
        unitPriceExclTax: Number(l.unitPriceExclTax || 0),
        discountExclTax: Number(l.discountExclTax || 0),
        taxCodeId: tc ? tc.id : '',
        taxCode: tc ? tc.code : code,
        taxRate: l.taxRate !== undefined
          ? Number(l.taxRate)
          : ((entity.countryCode === 'US' || isEuCountryCode(entity.countryCode)) ? undefined : (tc ? Number(tc.rate) : 0)),
        peppolTaxCategory: l.peppolTaxCategory || (tc ? tc.peppolTaxCategory : 'S'),
        glAccountCode: l.glAccountCode || (tc && tc.glAccountCode) || (direction === 'AR' ? (roles.revenue || '4000') : (roles.cogs || '5000'))
      };
    });

    return {
      evalInput: {
        entityCountryCode: entity.countryCode,
        direction,
        requestedCategory: rawPayload.documentCategory || rawPayload.requestedCategory,
        adjustmentDirection: rawPayload.adjustmentDirection,
        invoiceNumber: String(rawPayload.invoiceNumber || `INV-${Date.now()}`),
        referenceInvoiceId: rawPayload.referenceInvoiceId,
        referenceInvoiceNumber: rawPayload.referenceInvoiceNumber,
        adjustmentReason: rawPayload.adjustmentReason,
        issueDate: rawPayload.issueDate || new Date().toISOString().slice(0, 10),
        taxPointDate: rawPayload.taxPointDate,
        configuredJurisdiction: Boolean(taxProfile.countrySpecificConfig?.taxJurisdiction &&
          taxProfile.countrySpecificConfig?.localInvoiceStandard && taxProfile.countrySpecificConfig?.localLegalBasis),
        dueDate: rawPayload.dueDate || null,
        currency: String(rawPayload.currency || entity.baseCurrency || (isAu ? 'AUD' : 'USD')).toUpperCase(),
        fxRate: rawPayload.fxRate !== undefined ? Number(rawPayload.fxRate) : 1,
        withholdingTaxRate: rawPayload.withholdingTaxRate,
        sourcingRule: rawPayload.sourcingRule || (taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.sourcing_rule),
        exemptionCertNumber: rawPayload.exemptionCertNumber,
        exemptionCertificate: rawPayload.exemptionCertificate,
        entityTaxProfile: {
          isGstRegistered: taxProfile.isTaxRegistered,
          gstRate: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.gst_rate) ?? 0.1),
          noAbnWithholdingRate: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.no_abn_withholding_rate) ?? 0.47),
          noAbnThresholdAud: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.no_abn_threshold_aud) ?? 75),
          buyerInfoThresholdAud: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.buyer_info_threshold_aud) ?? 1000),
          defaultStateCode: (taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.default_state_code) || 'NY',
          backupWithholdingRate: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.backup_withholding_rate) ?? 0.24),
          form1099ThresholdUsd: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.form_1099_threshold_usd) ?? 600),
          isOssRegistered: Boolean(taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.is_oss_registered),
          ytdCrossBorderB2cEur: Number(rawPayload.ytdCrossBorderB2cEur ?? (taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.ytd_cross_border_b2c_eur) ?? 0),
          ossThresholdEur: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.oss_threshold_eur) ?? 10000),
          simplifiedInvoiceLimitEur: Number((taxProfile.countrySpecificConfig && taxProfile.countrySpecificConfig.simplified_invoice_limit_eur) || 400)
        },
        seller,
        buyer,
        supplierMeta: rawPayload.supplierMeta || (contact
          ? {
              noAbnExemptionReason: contact.noAbnExemptionReason || null,
              withholdingExemptionReason: contact.noAbnExemptionReason || null,
              rctiAgreementActive: Boolean(contact.rctiAgreementActive),
              is1099Vendor: contact.is1099Vendor !== false
            }
          : {}),
        lines
      },
      seller,
      buyer
    };
  }

  async function getContactById(bundle, contactId) {
    if (!contactId) return null;
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM contacts WHERE id = $1 AND entity_id = $2', [contactId, entityId]);
      return res.rows.length ? mapSqlContactRow(res.rows[0]) : null;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.contactsByEntityId.get(entityId) || []).find(c => c.id === contactId) || null;
  }

  function runCountryRuleEvaluation(bundle, evalInput) {
    const cCode = bundle.legalEntity.countryCode;
    if (cCode === 'AU') {
      return evaluateAustralianTaxRules(evalInput);
    }
    if (cCode === 'US') {
      const res = evaluateUsTaxRules(evalInput);
      const tcMap = new Map((bundle.taxCodes || []).map(t => [String(t.code).toUpperCase(), t]));
      const fallbackTc = (bundle.taxCodes || [])[0] || null;
      res.lines = (res.lines || []).map(l => {
        const matched = tcMap.get(String(l.taxCode || '').toUpperCase()) || fallbackTc;
        return { ...l, taxCodeId: l.taxCodeId || (matched ? matched.id : '') };
      });
      res.isValid = res.valid;
      return res;
    }
    if (isEuCountryCode(cCode)) {
      const res = evaluateEuVatRules({ ...evalInput, entityCountryCode: cCode });
      const tcMap = new Map((bundle.taxCodes || []).map(t => [String(t.code).toUpperCase(), t]));
      const fallbackTc = (bundle.taxCodes || [])[0] || null;
      res.lines = (res.lines || []).map(l => {
        const matched = tcMap.get(String(l.taxCode || '').toUpperCase()) || fallbackTc;
        return { ...l, taxCodeId: l.taxCodeId || (matched ? matched.id : '') };
      });
      res.isValid = res.valid;
      return res;
    }
    const profile = bundle.countrySchema?.invoiceProfile;
    return evaluateGenericCountryInvoice(evalInput, bundle.taxCodes,
      profile?.standard === bundle.legalEntity.einvoiceStandard ? profile : null);
  }

  async function evaluateInvoice(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const contact = await getContactById(bundle, payload.contactId);
    const { evalInput, seller, buyer } = buildEvaluationPayloadForEntity(bundle, contact, payload);
    const evaluation = runCountryRuleEvaluation(bundle, evalInput);
    return { evaluation, seller, buyer, evalInput };
  }

  async function createInvoice(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const isAu = bundle.legalEntity.countryCode === 'AU';
    let contact = await getContactById(bundle, payload.contactId);
    if (!contact && payload.contact && payload.contact.legalName) {
      contact = await createContact(erpTenantId, payload.contact, expectedCountry);
    }
    if (!contact) {
      throw createCountryHttpError(400, 'CONTACT_REQUIRED', 'Vui lòng chọn hoặc tạo đối tác (Khách hàng/Nhà cung cấp).');
    }

    const { evalInput, seller, buyer } = buildEvaluationPayloadForEntity(bundle, contact, payload);
    let referenceInvoiceNumber = evalInput.referenceInvoiceNumber;
    if (evalInput.referenceInvoiceId && !referenceInvoiceNumber) {
      const refInv = await getInvoiceById(erpTenantId, evalInput.referenceInvoiceId, expectedCountry);
      if (refInv) referenceInvoiceNumber = refInv.invoiceNumber;
      evalInput.referenceInvoiceNumber = referenceInvoiceNumber;
    }

    const evaluation = runCountryRuleEvaluation(bundle, evalInput);
    if (!evaluation.isValid) {
      const errMsg = (evaluation.errors || []).map(e => (e && e.message) ? e.message : String(e)).join(' ');
      throw createCountryHttpError(
        422,
        isAu ? 'ATO_VALIDATION_FAILED' : 'COUNTRY_TAX_VALIDATION_FAILED',
        errMsg || 'Lỗi kiểm tra quy tắc thuế quốc gia.',
        { errors: evaluation.errors, warnings: evaluation.warnings }
      );
    }

    const status = String(payload.status || 'ISSUED').toUpperCase();
    const validStatuses = ['DRAFT', 'ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'VOIDED'];
    if (!validStatuses.includes(status)) {
      throw createCountryHttpError(400, 'INVALID_STATUS', 'Trạng thái hóa đơn không hợp lệ.');
    }
    const paidAmount = status === 'PAID' ? evaluation.netPayableAmount : Number(payload.paidAmount || 0);
    const paidDate = paidAmount > 0 ? (payload.paidDate || evalInput.issueDate) : null;
    const taxPointDate = payload.taxPointDate || evalInput.issueDate;

    if (useSql) {
      const invRes = await storage.query(
        `INSERT INTO invoices (
           entity_id, contact_id, direction, document_category, peppol_doc_type_code,
           invoice_number, reference_invoice_id, adjustment_reason,
           issue_date, due_date, tax_point_date, currency, fx_rate,
           subtotal_excl_tax, total_tax_amount, total_incl_tax,
           withholding_tax_rate, withholding_tax_amount, net_payable_amount,
           paid_amount, paid_date, seller_snapshot, buyer_snapshot,
           status, issued_at, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13,
           $14, $15, $16, $17, $18, $19,
           $20, $21, $22::jsonb, $23::jsonb, $24, $25, $26
         ) RETURNING *`,
        [
          entityId, contact.id, evalInput.direction, evaluation.documentCategory, evaluation.peppolDocTypeCode,
          evalInput.invoiceNumber, evalInput.referenceInvoiceId || null, evalInput.adjustmentReason || null,
          evalInput.issueDate, evalInput.dueDate, taxPointDate, evalInput.currency, evalInput.fxRate,
          evaluation.subtotalExclTax, evaluation.totalTaxAmount, evaluation.totalInclTax,
          evaluation.withholdingTaxRate, evaluation.withholdingTaxAmount, evaluation.netPayableAmount,
          paidAmount, paidDate, JSON.stringify(seller), JSON.stringify(buyer),
          status, status === 'DRAFT' ? null : new Date().toISOString(), SYSTEM_ACTOR_ID
        ]
      );
      const inv = invRes.rows[0];
      for (const line of evaluation.lines) {
        await storage.query(
          `INSERT INTO invoice_lines (
             invoice_id, line_number, item_code, description, quantity, unit_code,
             unit_price_excl_tax, discount_amount, line_subtotal_excl_tax,
             tax_code_id, tax_rate, line_tax_amount, line_total_incl_tax, gl_account_code
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            inv.id, line.lineNumber, line.itemCode || null, line.description, line.quantity, line.unitCode,
            line.unitPriceExclTax, line.discountExclTax || 0, line.lineSubtotalExclTax,
            line.taxCodeId, line.taxRate, line.lineTaxAmount, line.lineTotalInclTax, line.glAccountCode || '4000'
          ]
        );
      }
      await appendAuditLogSql(
        entityId, 'invoices', inv.id,
        evaluation.documentCategory === 'ADJUSTMENT_NOTE' ? 'ADJUSTMENT_ISSUED' : 'INSERT',
        SYSTEM_ACTOR_ID, null,
        { invoiceNumber: inv.invoice_number, documentCategory: inv.document_category, totalInclTax: evaluation.totalInclTax, status: inv.status }
      );
      return getInvoiceById(erpTenantId, inv.id, expectedCountry);
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.invoicesByEntityId.get(entityId) || [];
    if (list.some(i => i.direction === evalInput.direction && i.invoiceNumber === evalInput.invoiceNumber)) {
      throw createCountryHttpError(409, 'DUPLICATE_INVOICE_NUMBER', `Số hóa đơn ${evalInput.invoiceNumber} đã tồn tại.`);
    }
    const invoiceId = crypto.randomUUID();
    const statutoryMetadata = {
      useTaxAccruedAmount: Number(evaluation.useTaxAccruedAmount || 0),
      stateTaxTotal: Number(evaluation.stateTaxTotal || 0),
      localTaxTotal: Number(evaluation.localTaxTotal || 0),
      euSupplyType: evaluation.euSupplyType || '',
      invoiceLegend: evaluation.invoiceLegend || '',
      ossAppliedCountry: evaluation.ossAppliedCountry || '',
      saasSchedule: evaluation.saasSchedule || null
    };
    const record = {
      id: invoiceId,
      entityId,
      contactId: contact.id,
      direction: evalInput.direction,
      documentCategory: evaluation.documentCategory,
      peppolDocTypeCode: evaluation.peppolDocTypeCode,
      invoiceNumber: evalInput.invoiceNumber,
      referenceInvoiceId: evalInput.referenceInvoiceId || null,
      referenceInvoiceNumber: referenceInvoiceNumber || null,
      adjustmentReason: evalInput.adjustmentReason || null,
      issueDate: evalInput.issueDate,
      dueDate: evalInput.dueDate,
      taxPointDate,
      currency: evalInput.currency,
      fxRate: evalInput.fxRate,
      subtotalExclTax: evaluation.subtotalExclTax,
      totalTaxAmount: evaluation.totalTaxAmount,
      totalInclTax: evaluation.totalInclTax,
      withholdingTaxRate: evaluation.withholdingTaxRate,
      withholdingTaxAmount: evaluation.withholdingTaxAmount,
      netPayableAmount: evaluation.netPayableAmount,
      paidAmount,
      paidDate,
      sellerSnapshot: seller,
      buyerSnapshot: buyer,
      status,
      issuedAt: status === 'DRAFT' ? null : new Date().toISOString(),
      createdBy: SYSTEM_ACTOR_ID,
      createdAt: new Date().toISOString(),
      warnings: evaluation.warnings,
      statutoryMetadata,
      lines: evaluation.lines.map(l => ({ ...l, invoiceId }))
    };
    list.push(record);
    bucket.invoicesByEntityId.set(entityId, list);
    if (evaluation.saasSchedule) {
      const schedList = bucket.saasSchedulesByEntityId.get(entityId) || [];
      schedList.push({
        id: crypto.randomUUID(),
        entityId,
        invoiceId,
        ...evaluation.saasSchedule,
        createdAt: new Date().toISOString()
      });
      bucket.saasSchedulesByEntityId.set(entityId, schedList);
    }
    appendAuditLogMemory(
      bucket, entityId, 'invoices', invoiceId,
      evaluation.documentCategory === 'ADJUSTMENT_NOTE' ? 'ADJUSTMENT_ISSUED' : 'INSERT',
      SYSTEM_ACTOR_ID, null,
      { invoiceNumber: record.invoiceNumber, documentCategory: record.documentCategory, totalInclTax: record.totalInclTax, status: record.status }
    );
    return { ...record };
  }

  async function listInvoices(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const invRes = await storage.query(
        'SELECT * FROM invoices WHERE entity_id = $1 ORDER BY issue_date DESC, created_at DESC',
        [entityId]
      );
      const out = [];
      for (const r of invRes.rows) {
        out.push(await getInvoiceById(erpTenantId, r.id, expectedCountry));
      }
      return out;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.invoicesByEntityId.get(entityId) || []).map(i => ({ ...i }));
  }

  async function getInvoiceById(erpTenantId, invoiceId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const invRes = await storage.query('SELECT * FROM invoices WHERE id = $1 AND entity_id = $2', [invoiceId, entityId]);
      if (!invRes.rows.length) return null;
      const r = invRes.rows[0];
      const lineRes = await storage.query(
        `SELECT il.*, tc.code AS tax_code, tc.peppol_tax_category
         FROM invoice_lines il
         JOIN tax_codes tc ON tc.id = il.tax_code_id
         WHERE il.invoice_id = $1 ORDER BY il.line_number`,
        [invoiceId]
      );
      const txRes = await storage.query('SELECT * FROM peppol_transmissions WHERE invoice_id = $1', [invoiceId]);
      const einvRes = await storage.query('SELECT * FROM einvoice_transmissions WHERE invoice_id = $1', [invoiceId]);
      return {
        id: r.id,
        entityId: r.entity_id,
        contactId: r.contact_id,
        direction: r.direction,
        documentCategory: r.document_category,
        peppolDocTypeCode: r.peppol_doc_type_code,
        invoiceNumber: r.invoice_number,
        referenceInvoiceId: r.reference_invoice_id,
        adjustmentReason: r.adjustment_reason,
        issueDate: String(r.issue_date).slice(0, 10),
        dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
        taxPointDate: String(r.tax_point_date).slice(0, 10),
        currency: r.currency,
        fxRate: Number(r.fx_rate),
        subtotalExclTax: Number(r.subtotal_excl_tax),
        totalTaxAmount: Number(r.total_tax_amount),
        totalInclTax: Number(r.total_incl_tax),
        withholdingTaxRate: Number(r.withholding_tax_rate),
        withholdingTaxAmount: Number(r.withholding_tax_amount),
        netPayableAmount: Number(r.net_payable_amount),
        paidAmount: Number(r.paid_amount),
        paidDate: r.paid_date ? String(r.paid_date).slice(0, 10) : null,
        sellerSnapshot: r.seller_snapshot,
        buyerSnapshot: r.buyer_snapshot,
        status: r.status,
        issuedAt: r.issued_at,
        createdAt: r.created_at,
        lines: lineRes.rows.map(l => ({
          id: l.id,
          lineNumber: Number(l.line_number),
          itemCode: l.item_code,
          description: l.description,
          quantity: Number(l.quantity),
          unitCode: l.unit_code,
          unitPriceExclTax: Number(l.unit_price_excl_tax),
          discountExclTax: Number(l.discount_amount),
          lineSubtotalExclTax: Number(l.line_subtotal_excl_tax),
          taxCodeId: l.tax_code_id,
          taxCode: l.tax_code,
          peppolTaxCategory: l.peppol_tax_category,
          taxRate: Number(l.tax_rate),
          lineTaxAmount: Number(l.line_tax_amount),
          lineTotalInclTax: Number(l.line_total_incl_tax),
          glAccountCode: l.gl_account_code
        })),
        peppolTransmission: txRes.rows[0] || einvRes.rows[0] || null
      };
    }

    const bucket = getMemoryStoreBucket(storage);
    const inv = (bucket.invoicesByEntityId.get(entityId) || []).find(i => i.id === invoiceId);
    if (!inv) return null;
    return {
      ...inv,
      peppolTransmission: bucket.transmissionsByInvoiceId.get(invoiceId) || null
    };
  }

  async function updateInvoice(erpTenantId, invoiceId, patch = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const existing = await getInvoiceById(erpTenantId, invoiceId, expectedCountry);
    if (!existing) {
      throw createCountryHttpError(404, 'INVOICE_NOT_FOUND', 'Không tìm thấy hóa đơn.');
    }

    const immutableFields = [
      'subtotalExclTax', 'totalTaxAmount', 'totalInclTax',
      'withholdingTaxAmount', 'netPayableAmount', 'issueDate',
      'taxPointDate', 'invoiceNumber', 'sellerSnapshot', 'buyerSnapshot'
    ];
    if (existing.status !== 'DRAFT') {
      for (const field of immutableFields) {
        if (patch[field] !== undefined && JSON.stringify(patch[field]) !== JSON.stringify(existing[field])) {
          throw createCountryHttpError(
            409,
            bundle.legalEntity.countryCode === 'AU' ? 'ATO_IMMUTABLE_VIOLATION' : 'IMMUTABLE_INVOICE_VIOLATION',
            `Không được chỉnh sửa trường tài chính (${field}) của hóa đơn đã phát hành (${existing.invoiceNumber}). Hãy lập chứng từ điều chỉnh.`
          );
        }
      }
    }

    const nextStatus = patch.status ? String(patch.status).toUpperCase() : existing.status;
    const nextPaidAmount = patch.paidAmount !== undefined ? Number(patch.paidAmount) : existing.paidAmount;
    const nextPaidDate = patch.paidDate !== undefined
      ? patch.paidDate
      : (nextPaidAmount > 0 && !existing.paidDate ? new Date().toISOString().slice(0, 10) : existing.paidDate);

    if (useSql) {
      try {
        await storage.query(
          `UPDATE invoices
           SET status = $2, paid_amount = $3, paid_date = $4,
               issued_at = COALESCE(issued_at, CASE WHEN $2 <> 'DRAFT' THEN NOW() ELSE NULL END)
           WHERE id = $1`,
          [invoiceId, nextStatus, nextPaidAmount, nextPaidDate]
        );
      } catch (err) {
        if (String(err.message || '').includes('Compliance Violation')) {
          throw createCountryHttpError(409, 'ATO_IMMUTABLE_VIOLATION', err.message);
        }
        throw err;
      }
      await appendAuditLogSql(
        bundle.legalEntity.id, 'invoices', invoiceId, 'STATUS_CHANGE', SYSTEM_ACTOR_ID,
        { status: existing.status, paidAmount: existing.paidAmount },
        { status: nextStatus, paidAmount: nextPaidAmount, paidDate: nextPaidDate }
      );
      return getInvoiceById(erpTenantId, invoiceId, expectedCountry);
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.invoicesByEntityId.get(bundle.legalEntity.id) || [];
    const target = list.find(i => i.id === invoiceId);
    const oldState = { status: target.status, paidAmount: target.paidAmount, paidDate: target.paidDate };
    target.status = nextStatus;
    target.paidAmount = nextPaidAmount;
    target.paidDate = nextPaidDate;
    if (nextStatus !== 'DRAFT' && !target.issuedAt) target.issuedAt = new Date().toISOString();
    appendAuditLogMemory(
      bucket, bundle.legalEntity.id, 'invoices', invoiceId, 'STATUS_CHANGE', SYSTEM_ACTOR_ID,
      oldState, { status: nextStatus, paidAmount: nextPaidAmount, paidDate: nextPaidDate }
    );
    return getInvoiceById(erpTenantId, invoiceId, expectedCountry);
  }

  async function deleteInvoice(erpTenantId, invoiceId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const existing = await getInvoiceById(erpTenantId, invoiceId, expectedCountry);
    if (!existing) {
      throw createCountryHttpError(404, 'INVOICE_NOT_FOUND', 'Không tìm thấy hóa đơn.');
    }
    if (existing.status !== 'DRAFT') {
      throw createCountryHttpError(
        409,
        bundle.legalEntity.countryCode === 'AU' ? 'ATO_IMMUTABLE_VIOLATION' : 'IMMUTABLE_INVOICE_VIOLATION',
        `Không được xóa hóa đơn đã phát hành (${existing.invoiceNumber}). Hãy lập chứng từ điều chỉnh.`
      );
    }
    if (useSql) {
      await storage.query('DELETE FROM invoice_lines WHERE invoice_id = $1', [invoiceId]);
      await storage.query('DELETE FROM invoices WHERE id = $1', [invoiceId]);
      return { deleted: true, invoiceId };
    }
    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.invoicesByEntityId.get(bundle.legalEntity.id) || [];
    bucket.invoicesByEntityId.set(bundle.legalEntity.id, list.filter(i => i.id !== invoiceId));
    return { deleted: true, invoiceId };
  }

  async function generateEInvoicePayload(erpTenantId, invoiceId, options = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const invoice = await getInvoiceById(erpTenantId, invoiceId, expectedCountry);
    if (!invoice) {
      throw createCountryHttpError(404, 'INVOICE_NOT_FOUND', 'Không tìm thấy hóa đơn.');
    }
    if (invoice.status === 'DRAFT') {
      throw createCountryHttpError(422, 'INVOICE_NOT_ISSUED', 'Chỉ xuất hóa đơn điện tử cho chứng từ đã phát hành.');
    }

    const cCode = bundle.legalEntity.countryCode;
    const profile = bundle.countrySchema?.invoiceProfile;
    if (profile && profile.standard === bundle.legalEntity.einvoiceStandard) {
      throw createCountryHttpError(422, 'LOCAL_EINVOICE_ADAPTER_REQUIRED',
        'Hồ sơ này cần bộ xuất hóa đơn điện tử theo chuẩn địa phương.');
    }
    let referenceInvoiceNumber = invoice.referenceInvoiceNumber || '';
    if (invoice.referenceInvoiceId && !referenceInvoiceNumber) {
      const ref = await getInvoiceById(erpTenantId, invoice.referenceInvoiceId, expectedCountry);
      if (ref) referenceInvoiceNumber = ref.invoiceNumber;
    }

    const artifact = cCode === 'AU'
      ? generatePeppolPintAnzXml({
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          referenceInvoiceId: invoice.referenceInvoiceId || '',
          referenceInvoiceNumber,
          issueDate: invoice.issueDate,
          dueDate: invoice.dueDate,
          currency: invoice.currency,
          buyerReference: options.buyerReference || invoice.invoiceNumber,
          orderReference: options.orderReference || '',
          note: options.note || invoice.adjustmentReason || '',
          seller: invoice.sellerSnapshot,
          buyer: invoice.buyerSnapshot,
          payment: options.payment,
          evaluated: {
            isValid: true,
            errors: [],
            warnings: [],
            documentCategory: invoice.documentCategory,
            peppolDocTypeCode: invoice.peppolDocTypeCode,
            subtotalExclTax: invoice.subtotalExclTax,
            totalTaxAmount: invoice.totalTaxAmount,
            totalInclTax: invoice.totalInclTax,
            withholdingTaxRate: invoice.withholdingTaxRate,
            withholdingTaxAmount: invoice.withholdingTaxAmount,
            netPayableAmount: invoice.netPayableAmount,
            lines: invoice.lines
          }
        })
      : (cCode === 'US'
        ? generateDbnaUblXml({
            invoice,
            entity: bundle.legalEntity
          })
        : (isEuCountryCode(cCode)
          ? generateEn16931UblXml({
              countryCode: cCode,
              standardCode: bundle.legalEntity.einvoiceStandard || (bundle.countrySchema && bundle.countrySchema.einvoiceStandard) || '',
              invoice,
              entity: bundle.legalEntity
            })
          : generateGenericEInvoiceXml({
              countryCode: cCode,
              standardCode: bundle.legalEntity.einvoiceStandard || (bundle.countrySchema && bundle.countrySchema.einvoiceStandard) || `${cCode}_UBL`,
              invoice,
              entity: bundle.legalEntity
            })));

    const storageFile = await storage.saveFile({
      tenantId: String(erpTenantId),
      fileName: cCode === 'AU'
        ? `peppol-pint-anz-${invoice.invoiceNumber}.xml`
        : (cCode === 'US'
          ? `dbna-ubl23-${invoice.invoiceNumber}.xml`
          : (isEuCountryCode(cCode)
            ? `en16931-${cCode.toLowerCase()}-${invoice.invoiceNumber}.xml`
            : `einvoice-${cCode.toLowerCase()}-${invoice.invoiceNumber}.xml`)),
      mimeType: 'application/xml; charset=utf-8',
      content: artifact.xml
    });

    const senderId = (invoice.sellerSnapshot && (invoice.sellerSnapshot.peppolEndpointId || invoice.sellerSnapshot.einvoiceEndpointId || invoice.sellerSnapshot.taxId)) ||
      bundle.legalEntity.einvoiceEndpointId || bundle.legalEntity.taxId || '';
    const receiverId = (invoice.buyerSnapshot && (invoice.buyerSnapshot.peppolEndpointId || invoice.buyerSnapshot.einvoiceEndpointId || invoice.buyerSnapshot.taxId || invoice.buyerSnapshot.abn)) || '';
    const standardCode = artifact.standard || (cCode === 'AU' ? 'PINT-A-NZ-1.1' : (bundle.legalEntity.einvoiceStandard || `${cCode}_UBL`));

    if (useSql) {
      const txRes = await storage.query(
        `INSERT INTO einvoice_transmissions (
           invoice_id, country_code, standard_code, provider_code, sender_id, receiver_id,
           payload_format, payload_storage_path, payload_sha256_hash, transmission_status, transmitted_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'XML', $7, $8, 'QUEUED', NOW())
         ON CONFLICT (invoice_id) DO UPDATE
         SET payload_storage_path = EXCLUDED.payload_storage_path,
             payload_sha256_hash = EXCLUDED.payload_sha256_hash,
             transmitted_at = NOW()
         RETURNING *`,
        [invoice.id, cCode, standardCode, bundle.legalEntity.einvoiceProvider || null, senderId, receiverId, `/api/files/${storageFile.fileId}`, artifact.sha256Hash]
      );
      if (cCode === 'AU') {
        await storage.query(
          `INSERT INTO peppol_transmissions (
             invoice_id, sender_participant_id, receiver_participant_id,
             pint_spec_version, ubl_xml_storage_path, xml_sha256_hash, transmission_status, transmitted_at
           ) VALUES ($1, $2, $3, 'PINT-A-NZ-1.1', $4, $5, 'QUEUED', NOW())
           ON CONFLICT (invoice_id) DO UPDATE
           SET ubl_xml_storage_path = EXCLUDED.ubl_xml_storage_path,
               xml_sha256_hash = EXCLUDED.xml_sha256_hash,
               transmitted_at = NOW()`,
          [invoice.id, senderId || '0151:00000000000', receiverId || '0151:00000000000', `/api/files/${storageFile.fileId}`, artifact.sha256Hash]
        );
      }
      return { transmission: txRes.rows[0], fileId: storageFile.fileId, ...artifact };
    }

    const bucket = getMemoryStoreBucket(storage);
    const transmission = {
      id: crypto.randomUUID(),
      invoiceId: invoice.id,
      countryCode: cCode,
      standardCode,
      peppolMessageUuid: crypto.randomUUID(),
      senderParticipantId: senderId,
      receiverParticipantId: receiverId,
      pintSpecVersion: standardCode,
      ublXmlStoragePath: `/api/files/${storageFile.fileId}`,
      xmlSha256Hash: artifact.sha256Hash,
      transmissionStatus: 'QUEUED',
      transmittedAt: new Date().toISOString()
    };
    bucket.transmissionsByInvoiceId.set(invoice.id, transmission);
    return { transmission, fileId: storageFile.fileId, ...artifact };
  }

  async function createPayRun(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const cCode = bundle.legalEntity.countryCode;
    const isAu = cCode === 'AU';

    const isUs = cCode === 'US';

    const evaluated = isAu
      ? evaluateAuPayRun(payload)
      : (isUs
        ? evaluateUsPayRun(payload)
        : (() => {
            const paymentDate = String(payload.paymentDate || new Date().toISOString().slice(0, 10));
            const lines = (Array.isArray(payload.lines) ? payload.lines : []).map(l => ({
              employeeId: String(l.employeeId || crypto.randomUUID()),
              grossSalaryWages: roundMoney(Number(l.grossSalaryWages || 0)),
              overtimeAmount: roundMoney(Number(l.overtimeAmount || 0)),
              allowancesBreakdown: l.allowancesBreakdown || {},
              salarySacrificeSuper: 0,
              paygWithholding: roundMoney(Number(l.paygWithholding || l.incomeTaxWithheld || 0)),
              qualifyingEarnings: roundMoney(Number(l.grossSalaryWages || 0)),
              sgRate: Number(l.employerContributionRate || 0),
              superannuationLiability: roundMoney(Number(l.employerContributionAmount || 0)),
              superFundUsi: l.superFundUsi || '',
              superMemberNumber: l.superMemberNumber || ''
            }));
            return {
              payPeriodStart: String(payload.payPeriodStart || paymentDate),
              payPeriodEnd: String(payload.payPeriodEnd || paymentDate),
              paymentDate,
              superDueDate: addAustralianBusinessDays(paymentDate, Number(payload.dueBusinessDays || 7)),
              totalGrossWages: roundMoney(lines.reduce((s, l) => s + l.grossSalaryWages + l.overtimeAmount, 0)),
              totalPaygWithholding: roundMoney(lines.reduce((s, l) => s + l.paygWithholding, 0)),
              totalSuperannuation: roundMoney(lines.reduce((s, l) => s + l.superannuationLiability, 0)),
              lines
            };
          })());

    if (useSql) {
      const prRes = await storage.query(
        `INSERT INTO pay_runs (
           entity_id, country_code, pay_period_start, pay_period_end, payment_date,
           super_due_date, contribution_due_date, filing_standard, stp_status, superstream_status
         ) VALUES ($1, $2, $3, $4, $5, $6, $6, $7, 'PENDING', 'PENDING')
         RETURNING *`,
        [entityId, cCode, evaluated.payPeriodStart, evaluated.payPeriodEnd, evaluated.paymentDate, evaluated.superDueDate, isAu ? 'STP2' : (isUs ? 'IRS_FORM_941' : `${cCode}_PAYROLL`)]
      );
      const pr = prRes.rows[0];
      for (const l of evaluated.lines) {
        const empUuid = /^[0-9a-f-]{36}$/i.test(l.employeeId) ? l.employeeId : crypto.randomUUID();
        await storage.query(
          `INSERT INTO pay_run_lines (
             pay_run_id, employee_id, gross_salary_wages, overtime_amount, allowances_breakdown,
             salary_sacrifice_super, payg_withholding, income_tax_withheld, qualifying_earnings, sg_rate,
             superannuation_liability, super_fund_usi, super_member_number
           ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7, $8, $9, $10, $11, $12)`,
          [
            pr.id, empUuid, l.grossSalaryWages, l.overtimeAmount, JSON.stringify(l.allowancesBreakdown),
            l.salarySacrificeSuper, l.paygWithholding, l.qualifyingEarnings, l.sgRate,
            l.superannuationLiability, l.superFundUsi || '', l.superMemberNumber || ''
          ]
        );
      }
      await appendAuditLogSql(
        entityId, 'pay_runs', pr.id, 'INSERT', SYSTEM_ACTOR_ID, null,
        { paymentDate: evaluated.paymentDate, totalGrossWages: evaluated.totalGrossWages }
      );
      return { id: pr.id, entityId, countryCode: cCode, ...evaluated };
    }

    const bucket = getMemoryStoreBucket(storage);
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      countryCode: cCode,
      ...evaluated,
      stpStatus: 'PENDING',
      superstreamStatus: 'PENDING',
      createdAt: new Date().toISOString()
    };
    const list = bucket.payRunsByEntityId.get(entityId) || [];
    list.push(rec);
    bucket.payRunsByEntityId.set(entityId, list);
    appendAuditLogMemory(
      bucket, entityId, 'pay_runs', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null,
      { paymentDate: rec.paymentDate, totalGrossWages: rec.totalGrossWages }
    );
    return { ...rec };
  }

  async function listPayRuns(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM pay_runs WHERE entity_id = $1 ORDER BY payment_date DESC', [entityId]);
      const out = [];
      for (const r of res.rows) {
        const linesRes = await storage.query('SELECT * FROM pay_run_lines WHERE pay_run_id = $1', [r.id]);
        out.push({
          id: r.id,
          entityId: r.entity_id,
          countryCode: r.country_code || bundle.legalEntity.countryCode,
          payPeriodStart: String(r.pay_period_start).slice(0, 10),
          payPeriodEnd: String(r.pay_period_end).slice(0, 10),
          paymentDate: String(r.payment_date).slice(0, 10),
          superDueDate: r.super_due_date ? String(r.super_due_date).slice(0, 10) : null,
          lines: linesRes.rows.map(l => ({
            employeeId: l.employee_id,
            grossSalaryWages: Number(l.gross_salary_wages),
            overtimeAmount: Number(l.overtime_amount),
            paygWithholding: Number(l.payg_withholding),
            qualifyingEarnings: Number(l.qualifying_earnings),
            sgRate: Number(l.sg_rate),
            superannuationLiability: Number(l.superannuation_liability)
          }))
        });
      }
      return out;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.payRunsByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function previewTaxReturn(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const periodStart = payload.periodStart;
    const periodEnd = payload.periodEnd;
    if (!periodStart || !periodEnd) {
      throw createCountryHttpError(400, 'PERIOD_REQUIRED', 'periodStart và periodEnd (YYYY-MM-DD) là bắt buộc.');
    }

    const cCode = bundle.legalEntity.countryCode;
    if (cCode === 'AU') {
      const accountingBasis = payload.accountingBasis;
      const basMethod = payload.basMethod || payload.returnMethod;
      if (useSql && !accountingBasis && !basMethod) {
        const res = await storage.query(
          'SELECT * FROM calculate_au_bas_summary($1, $2::date, $3::date)',
          [bundle.legalEntity.id, periodStart, periodEnd]
        );
        const r = res.rows[0] || {};
        return {
          countryCode: 'AU',
          returnType: 'AU_BAS',
          periodStart,
          periodEnd,
          accountingBasis: r.accounting_basis || bundle.taxProfile.accountingBasis,
          basMethod: r.bas_method || bundle.taxProfile.basMethod,
          boxG1TotalSales: Number(r.box_g1_total_sales || 0),
          boxG2ExportSales: Number(r.box_g2_export_sales || 0),
          boxG3OtherGstFree: Number(r.box_g3_other_gst_free || 0),
          boxG10CapitalPurchases: Number(r.box_g10_capital_purchases || 0),
          boxG11NonCapitalPurchases: Number(r.box_g11_non_capital_purchases || 0),
          box1aGstOnSales: Number(r.box_1a_gst_on_sales || 0),
          box1bGstOnPurchases: Number(r.box_1b_gst_on_purchases || 0),
          boxW1GrossWages: Number(r.box_w1_gross_wages || 0),
          boxW2PaygWithheld: Number(r.box_w2_payg_withheld || 0),
          boxW3NoAbnWithheld: Number(r.box_w3_no_abn_withheld || 0),
          netGstPayableOrRefund: Number(r.net_gst_payable_or_refund || 0)
        };
      }
      const invoices = await listInvoices(erpTenantId, expectedCountry);
      const payRuns = await listPayRuns(erpTenantId, expectedCountry);
      const bas = calculateAuBasStatement({
        entityTaxProfile: {
          ...bundle.taxProfile,
          accountingBasis: accountingBasis || bundle.taxProfile.accountingBasis,
          basMethod: basMethod || bundle.taxProfile.basMethod
        },
        taxCodes: bundle.taxCodes,
        basMappingRules: bundle.basMappingRules,
        invoices,
        payRuns,
        periodStart,
        periodEnd
      });
      return {
        countryCode: 'AU',
        returnType: 'AU_BAS',
        ...bas,
        boxes: {
          G1: bas.boxG1TotalSales,
          G2: bas.boxG2ExportSales,
          G3: bas.boxG3OtherGstFree,
          G10: bas.boxG10CapitalPurchases,
          G11: bas.boxG11NonCapitalPurchases,
          '1A': bas.box1aGstOnSales,
          '1B': bas.box1bGstOnPurchases,
          W1: bas.boxW1GrossWages,
          W2: bas.boxW2PaygWithheld,
          W3: bas.boxW3NoAbnWithheld
        },
        netTaxPayable: bas.netGstPayableOrRefund
      };
    }

    // Dynamic Box Aggregation for VN, SG, or any metadata-configured country
    const accountingBasis = String(payload.accountingBasis || bundle.taxProfile.accountingBasis || 'ACCRUAL').toUpperCase();
    const returnMethod = String(payload.returnMethod || bundle.taxProfile.returnMethod || 'STANDARD').toUpperCase();
    const returnType = String(payload.returnType || bundle.taxProfile.returnType || `${cCode}_TAX_RETURN`);
    const invoices = await listInvoices(erpTenantId, expectedCountry);
    const payRuns = await listPayRuns(erpTenantId, expectedCountry);
    const ruleByKey = new Map();
    for (const rule of (bundle.returnMappingRules || [])) {
      ruleByKey.set(`${rule.taxCodeId}|${rule.transactionDirection}`, rule);
    }
    const taxCodeMap = new Map(bundle.taxCodes.map(tc => [tc.id, tc]));
    const boxes = {};
    let outputTaxTotal = 0;
    let inputTaxCreditTotal = 0;

    for (const inv of invoices) {
      if (!['ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID'].includes(inv.status)) continue;
      const effectiveDate = accountingBasis === 'CASH' ? (inv.paidDate || inv.taxPointDate) : inv.taxPointDate;
      if (!effectiveDate || effectiveDate < periodStart || effectiveDate > periodEnd) continue;
      const ratio = accountingBasis === 'CASH'
        ? (inv.totalInclTax > 0 ? Math.min(1, Math.max(0, Number(inv.paidAmount || 0) / Number(inv.totalInclTax))) : 0)
        : 1;
      if (ratio <= 0) continue;
      const docSign = inv.peppolDocTypeCode === '381' ? -1 : 1;
      const dir = inv.direction === 'AR' ? 'SALE' : 'PURCHASE';
      const fx = Number(inv.fxRate || 1);
      const statMeta = inv.statutoryMetadata || {};

      if (cCode === 'US') {
        const wht = roundMoney(Number(inv.withholdingTaxAmount || 0) * docSign * fx * ratio);
        if (wht > 0) boxes.W3_BACKUP_WITHHOLDING_24 = roundMoney((boxes.W3_BACKUP_WITHHOLDING_24 || 0) + wht);
        if (dir === 'SALE') {
          const stTax = roundMoney(Number(statMeta.stateTaxTotal || 0) * docSign * fx * ratio);
          const locTax = roundMoney(Number(statMeta.localTaxTotal || 0) * docSign * fx * ratio);
          boxes.S1_STATE_TAX_COLLECTED = roundMoney((boxes.S1_STATE_TAX_COLLECTED || 0) + stTax);
          boxes.L1_LOCAL_TAX_COLLECTED = roundMoney((boxes.L1_LOCAL_TAX_COLLECTED || 0) + locTax);
        } else {
          const useTax = roundMoney(Number(statMeta.useTaxAccruedAmount || 0) * docSign * fx * ratio);
          if (useTax > 0) boxes.U1_USE_TAX_SELF_ASSESSED = roundMoney((boxes.U1_USE_TAX_SELF_ASSESSED || 0) + useTax);
        }
      }

      for (const line of (inv.lines || [])) {
        const rule = ruleByKey.get(`${line.taxCodeId}|${dir}`);
        const tc = taxCodeMap.get(line.taxCodeId);
        const mult = docSign * (rule ? Number(rule.signMultiplier || 1) : 1) * fx * ratio;
        const grossAmt = roundMoney(Number(line.lineSubtotalExclTax || 0) * mult);
        const taxAmt = roundMoney(Number(line.lineTaxAmount || 0) * mult);

        if (cCode === 'US') {
          if (dir === 'SALE') {
            boxes.G1_GROSS_SALES = roundMoney((boxes.G1_GROSS_SALES || 0) + grossAmt);
            if (taxAmt > 0) boxes.T1_TAXABLE_SALES = roundMoney((boxes.T1_TAXABLE_SALES || 0) + grossAmt);
            else boxes.E1_EXEMPT_RESALE = roundMoney((boxes.E1_EXEMPT_RESALE || 0) + grossAmt);
            outputTaxTotal = roundMoney(outputTaxTotal + taxAmt);
          } else {
            const lineUse = roundMoney(Number(line.lineUseTaxAccrued || 0) * docSign * fx * ratio);
            outputTaxTotal = roundMoney(outputTaxTotal + lineUse);
          }
          continue;
        }

        if (isEuCountryCode(cCode) && line.targetReturnBox) {
          if (line.targetReturnBox === 'B2B_IC_ESL') {
            boxes.B2B_IC_ESL = roundMoney((boxes.B2B_IC_ESL || 0) + grossAmt);
          } else if (line.targetReturnBox === 'OSS_B2C_VAT') {
            boxes.OSS_B2C_VAT = roundMoney((boxes.OSS_B2C_VAT || 0) + taxAmt);
            outputTaxTotal = roundMoney(outputTaxTotal + taxAmt);
          } else if (line.targetReturnBox === 'EXP_NON_EU') {
            boxes.EXP_NON_EU = roundMoney((boxes.EXP_NON_EU || 0) + grossAmt);
          } else if (dir === 'SALE') {
            boxes.S1_DOMESTIC_NET = roundMoney((boxes.S1_DOMESTIC_NET || 0) + grossAmt);
            boxes.S2_DOMESTIC_VAT = roundMoney((boxes.S2_DOMESTIC_VAT || 0) + taxAmt);
            outputTaxTotal = roundMoney(outputTaxTotal + taxAmt);
          } else {
            boxes.P1_INPUT_VAT_DEDUCTIBLE = roundMoney((boxes.P1_INPUT_VAT_DEDUCTIBLE || 0) + taxAmt);
            inputTaxCreditTotal = roundMoney(inputTaxCreditTotal + taxAmt);
          }
          continue;
        }

        if (rule && rule.grossBoxCode) {
          boxes[rule.grossBoxCode] = roundMoney((boxes[rule.grossBoxCode] || 0) + grossAmt);
        }
        if (rule && rule.taxBoxCode) {
          boxes[rule.taxBoxCode] = roundMoney((boxes[rule.taxBoxCode] || 0) + taxAmt);
        }
        if (dir === 'SALE') outputTaxTotal = roundMoney(outputTaxTotal + taxAmt);
        else if (!tc || tc.isRecoverable !== false) inputTaxCreditTotal = roundMoney(inputTaxCreditTotal + taxAmt);
      }
    }

    const totalWages = roundMoney(
      payRuns
        .filter(pr => pr.paymentDate >= periodStart && pr.paymentDate <= periodEnd)
        .reduce((s, pr) => s + Number(pr.totalGrossWages || 0), 0)
    );
    const totalPayg = roundMoney(
      payRuns
        .filter(pr => pr.paymentDate >= periodStart && pr.paymentDate <= periodEnd)
        .reduce((s, pr) => s + Number(pr.totalPaygWithholding || 0), 0)
    );
    if (cCode === 'US') {
      boxes.W1_PAYROLL_GROSS = totalWages;
      boxes.W2_FICA_MED_FIT = totalPayg;
    }
    const netTaxPayable = roundMoney(outputTaxTotal - inputTaxCreditTotal);

    return {
      countryCode: cCode,
      returnType,
      returnMethod,
      accountingBasis,
      periodStart,
      periodEnd,
      currency: bundle.legalEntity.baseCurrency,
      boxes,
      summaryMetrics: {
        outputTaxTotal,
        inputTaxCreditTotal,
        totalGrossWages: totalWages,
        totalWithholdingTax: totalPayg
      },
      netTaxPayable
    };
  }

  async function lodgeTaxReturn(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const cCode = bundle.legalEntity.countryCode;
    const summary = await previewTaxReturn(erpTenantId, payload, expectedCountry);
    const dueDate = payload.dueDate || summary.periodEnd;
    const receiptId = payload.authorityReceiptId || payload.atoReceiptId || `${cCode}-RET-${Date.now()}`;
    const status = String(payload.status || 'LODGED').toUpperCase();

    if (useSql) {
      if (cCode === 'AU') {
        const res = await storage.query(
          `INSERT INTO bas_lodgments (
             entity_id, period_start, period_end, due_date, accounting_basis, bas_method,
             box_g1_total_sales, box_g2_export_sales, box_g3_other_gst_free,
             box_g10_capital_purchases, box_g11_non_capital_purchases,
             box_1a_gst_on_sales, box_1b_gst_on_purchases,
             box_w1_gross_wages, box_w2_payg_withheld, box_w3_no_abn_withheld,
             net_gst_payable_or_refund, status, ato_receipt_id, lodged_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW())
           ON CONFLICT (entity_id, period_start, period_end) DO UPDATE
           SET net_gst_payable_or_refund = EXCLUDED.net_gst_payable_or_refund,
               status = EXCLUDED.status, ato_receipt_id = EXCLUDED.ato_receipt_id, lodged_at = NOW()
           RETURNING id`,
          [
            entityId, summary.periodStart, summary.periodEnd, dueDate, summary.accountingBasis, summary.basMethod,
            summary.boxG1TotalSales, summary.boxG2ExportSales, summary.boxG3OtherGstFree,
            summary.boxG10CapitalPurchases, summary.boxG11NonCapitalPurchases,
            summary.box1aGstOnSales, summary.box1bGstOnPurchases,
            summary.boxW1GrossWages, summary.boxW2PaygWithheld, summary.boxW3NoAbnWithheld,
            summary.netGstPayableOrRefund, status, receiptId
          ]
        );
        await appendAuditLogSql(entityId, 'bas_lodgments', res.rows[0].id, 'INSERT', SYSTEM_ACTOR_ID, null, summary);
      }

      const retRes = await storage.query(
        `INSERT INTO statutory_tax_returns (
           entity_id, country_code, return_type, return_method, accounting_basis,
           period_start, period_end, due_date, currency, boxes, summary_metrics,
           net_tax_payable, status, authority_receipt_id, lodged_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13, $14, NOW())
         ON CONFLICT (entity_id, return_type, period_start, period_end) DO UPDATE
         SET boxes = EXCLUDED.boxes, summary_metrics = EXCLUDED.summary_metrics,
             net_tax_payable = EXCLUDED.net_tax_payable, status = EXCLUDED.status,
             authority_receipt_id = EXCLUDED.authority_receipt_id, lodged_at = NOW()
         RETURNING *`,
        [
          entityId, cCode, summary.returnType || `${cCode}_TAX_RETURN`, summary.returnMethod || summary.basMethod || 'STANDARD',
          summary.accountingBasis, summary.periodStart, summary.periodEnd, dueDate,
          bundle.legalEntity.baseCurrency || '', JSON.stringify(summary.boxes || {}),
          JSON.stringify(summary.summaryMetrics || {}), Number(summary.netTaxPayable ?? summary.netGstPayableOrRefund ?? 0),
          status, receiptId
        ]
      );
      await appendAuditLogSql(entityId, 'statutory_tax_returns', retRes.rows[0].id, 'INSERT', SYSTEM_ACTOR_ID, null, summary);
      return { id: retRes.rows[0].id, status, atoReceiptId: receiptId, authorityReceiptId: receiptId, ...summary };
    }

    const bucket = getMemoryStoreBucket(storage);
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      dueDate,
      status,
      atoReceiptId: receiptId,
      authorityReceiptId: receiptId,
      lodgedAt: new Date().toISOString(),
      ...summary
    };
    const retList = bucket.taxReturnsByEntityId.get(entityId) || [];
    const idx = retList.findIndex(r => r.returnType === rec.returnType && r.periodStart === rec.periodStart && r.periodEnd === rec.periodEnd);
    if (idx >= 0) retList[idx] = rec;
    else retList.push(rec);
    bucket.taxReturnsByEntityId.set(entityId, retList);

    if (cCode === 'AU') {
      const basList = bucket.basLodgmentsByEntityId.get(entityId) || [];
      const bIdx = basList.findIndex(b => b.periodStart === rec.periodStart && b.periodEnd === rec.periodEnd);
      if (bIdx >= 0) basList[bIdx] = rec;
      else basList.push(rec);
      bucket.basLodgmentsByEntityId.set(entityId, basList);
    }

    appendAuditLogMemory(bucket, entityId, cCode === 'AU' ? 'bas_lodgments' : 'statutory_tax_returns', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null, summary);
    return { ...rec };
  }

  async function listTaxReturns(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM statutory_tax_returns WHERE entity_id = $1 ORDER BY period_start DESC', [entityId]);
      return res.rows;
    }
    const bucket = getMemoryStoreBucket(storage);
    if (expectedCountry === 'AU') {
      return (bucket.basLodgmentsByEntityId.get(entityId) || []).map(b => ({ ...b }));
    }
    return (bucket.taxReturnsByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function listAuditLogs(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    let logs;
    if (useSql) {
      const res = await storage.query('SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY id ASC', [entityId]);
      logs = res.rows.map(r => ({
        id: Number(r.id),
        entityId: r.entity_id,
        tableName: r.table_name,
        recordId: r.record_id,
        action: r.action,
        actorId: r.actor_id,
        oldData: r.old_data,
        newData: r.new_data,
        recordHash: r.record_hash,
        createdAt: r.created_at
      }));
    } else {
      const bucket = getMemoryStoreBucket(storage);
      logs = (bucket.auditLogsByEntityId.get(entityId) || []).map(l => ({ ...l }));
    }

    let chainValid = true;
    let prevHash = GENESIS_HASH;
    for (const log of logs) {
      const expected = computeAuditHash(prevHash, {
        entityId: log.entityId,
        tableName: log.tableName,
        recordId: log.recordId,
        action: log.action,
        actorId: log.actorId,
        oldData: log.oldData || null,
        newData: log.newData
      });
      if (expected !== log.recordHash) {
        chainValid = false;
        break;
      }
      prevHash = log.recordHash;
    }

    return { entityId, countryCode: bundle.legalEntity.countryCode, chainValid, count: logs.length, logs };
  }

  async function upsertNexusRegistration(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const cCode = bundle.legalEntity.countryCode;
    const jurCode = String(payload.jurisdictionCode || '').trim().toUpperCase();
    if (!jurCode) {
      throw createCountryHttpError(400, 'JURISDICTION_REQUIRED', 'jurisdictionCode là bắt buộc (VD: NY, TX, CA hoặc DE, FR, EU_OSS).');
    }
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      countryCode: cCode,
      jurisdictionCode: jurCode,
      jurisdictionName: String(payload.jurisdictionName || (US_STATE_TAX_MATRIX[jurCode] && US_STATE_TAX_MATRIX[jurCode].stateName) || (EU_MEMBER_VAT_MATRIX[jurCode] && EU_MEMBER_VAT_MATRIX[jurCode].name) || jurCode),
      registrationType: String(payload.registrationType || (cCode === 'US' ? 'SALES_TAX_PERMIT' : 'EU_OSS')).toUpperCase(),
      permitNumber: String(payload.permitNumber || ''),
      sourcingRule: String(payload.sourcingRule || 'DESTINATION').toUpperCase() === 'ORIGIN' ? 'ORIGIN' : 'DESTINATION',
      economicNexusThreshold: Number(payload.economicNexusThreshold ?? (cCode === 'US' ? 100000 : 10000)),
      ytdGrossSales: Number(payload.ytdGrossSales || 0),
      ytdTxCount: Number(payload.ytdTxCount || 0),
      isActive: payload.isActive !== false,
      effectiveFrom: payload.effectiveFrom || new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString()
    };

    if (useSql) {
      const res = await storage.query(
        `INSERT INTO tax_nexus_registrations (
           entity_id, country_code, jurisdiction_code, jurisdiction_name, registration_type,
           permit_number, sourcing_rule, economic_nexus_threshold, ytd_gross_sales, ytd_tx_count, is_active, effective_from
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (entity_id, country_code, jurisdiction_code) DO UPDATE
         SET jurisdiction_name = EXCLUDED.jurisdiction_name,
             registration_type = EXCLUDED.registration_type,
             permit_number = EXCLUDED.permit_number,
             sourcing_rule = EXCLUDED.sourcing_rule,
             economic_nexus_threshold = EXCLUDED.economic_nexus_threshold,
             ytd_gross_sales = EXCLUDED.ytd_gross_sales,
             ytd_tx_count = EXCLUDED.ytd_tx_count,
             is_active = EXCLUDED.is_active
         RETURNING *`,
        [
          entityId, rec.countryCode, rec.jurisdictionCode, rec.jurisdictionName, rec.registrationType,
          rec.permitNumber || null, rec.sourcingRule, rec.economicNexusThreshold, rec.ytdGrossSales, rec.ytdTxCount, rec.isActive, rec.effectiveFrom
        ]
      );
      await appendAuditLogSql(entityId, 'tax_nexus_registrations', res.rows[0].id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
      return res.rows[0];
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.nexusByEntityId.get(entityId) || [];
    const idx = list.findIndex(r => r.jurisdictionCode === rec.jurisdictionCode);
    if (idx >= 0) list[idx] = { ...list[idx], ...rec, id: list[idx].id };
    else list.push(rec);
    bucket.nexusByEntityId.set(entityId, list);
    appendAuditLogMemory(bucket, entityId, 'tax_nexus_registrations', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
    return { ...rec };
  }

  async function listNexusRegistrations(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM tax_nexus_registrations WHERE entity_id = $1 ORDER BY jurisdiction_code', [entityId]);
      return res.rows;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.nexusByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function createExemptionCertificate(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const certNum = String(payload.certificateNumber || '').trim();
    if (!certNum) {
      throw createCountryHttpError(400, 'CERT_NUMBER_REQUIRED', 'certificateNumber là bắt buộc.');
    }
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      contactId: payload.contactId || null,
      countryCode: bundle.legalEntity.countryCode,
      certificateType: String(payload.certificateType || 'RESALE').toUpperCase(),
      certificateNumber: certNum,
      issuingJurisdiction: String(payload.issuingJurisdiction || '').toUpperCase(),
      exemptReason: String(payload.exemptReason || ''),
      issueDate: payload.issueDate || new Date().toISOString().slice(0, 10),
      expiryDate: payload.expiryDate || null,
      status: String(payload.status || 'ACTIVE').toUpperCase(),
      documentUrl: payload.documentUrl || '',
      createdAt: new Date().toISOString()
    };

    if (useSql) {
      const res = await storage.query(
        `INSERT INTO tax_exemption_certificates (
           entity_id, contact_id, country_code, certificate_type, certificate_number,
           issuing_jurisdiction, exempt_reason, issue_date, expiry_date, status, document_url
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          entityId, rec.contactId, rec.countryCode, rec.certificateType, rec.certificateNumber,
          rec.issuingJurisdiction, rec.exemptReason, rec.issueDate, rec.expiryDate, rec.status, rec.documentUrl || null
        ]
      );
      await appendAuditLogSql(entityId, 'tax_exemption_certificates', res.rows[0].id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
      return res.rows[0];
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.exemptionCertsByEntityId.get(entityId) || [];
    list.push(rec);
    bucket.exemptionCertsByEntityId.set(entityId, list);
    appendAuditLogMemory(bucket, entityId, 'tax_exemption_certificates', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
    return { ...rec };
  }

  async function listExemptionCertificates(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM tax_exemption_certificates WHERE entity_id = $1 ORDER BY created_at DESC', [entityId]);
      return res.rows;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.exemptionCertsByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function fiscalizePosReceipt(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const cCode = bundle.legalEntity.countryCode;
    const terminalId = String(payload.terminalId || 'POS-01').trim();

    let prevHash = GENESIS_HASH;
    let nextSeq = 1;
    if (useSql) {
      const prevRes = await storage.query(
        'SELECT sequence_number, receipt_hash FROM pos_fiscal_receipts WHERE entity_id = $1 AND terminal_id = $2 ORDER BY sequence_number DESC LIMIT 1',
        [entityId, terminalId]
      );
      if (prevRes.rows.length) {
        nextSeq = Number(prevRes.rows[0].sequence_number) + 1;
        prevHash = prevRes.rows[0].receipt_hash || GENESIS_HASH;
      }
    } else {
      const bucket = getMemoryStoreBucket(storage);
      const list = (bucket.posFiscalReceiptsByEntityId.get(entityId) || []).filter(r => r.terminalId === terminalId);
      if (list.length) {
        const last = list[list.length - 1];
        nextSeq = Number(last.sequenceNumber) + 1;
        prevHash = last.receiptHash || GENESIS_HASH;
      }
    }

    const signed = cCode === 'US'
      ? validateAndSignUsPosReceipt({ receipt: { ...payload, terminalId }, prevHash, entityId, sequenceNumber: nextSeq })
      : (isEuCountryCode(cCode)
        ? validateAndSignEuPosReceipt({
            countryCode: cCode,
            receipt: { ...payload, terminalId, sellerTaxId: bundle.legalEntity.taxId },
            prevHash,
            entityId,
            sequenceNumber: nextSeq
          })
        : (() => {
            const sub = roundMoney(payload.subtotalExclTax || 0);
            const tax = roundMoney(payload.totalTaxAmount || 0);
            const tot = roundMoney(payload.totalInclTax ?? (sub + tax));
            const rNum = String(payload.receiptNumber || `${cCode}-${terminalId}-${String(nextSeq).padStart(6, '0')}`);
            const issuedAt = String(payload.issuedAt || new Date().toISOString());
            const hash = computeAuditHash(prevHash, { entityId, cCode, terminalId, nextSeq, rNum, issuedAt, tot });
            return {
              entityId,
              countryCode: cCode,
              fiscalRegime: `${cCode}_FISCAL_POS`,
              storeCode: String(payload.storeCode || 'MAIN'),
              terminalId,
              sequenceNumber: nextSeq,
              receiptNumber: rNum,
              issuedAt,
              currency: bundle.legalEntity.baseCurrency || 'USD',
              subtotalExclTax: sub,
              totalTaxAmount: tax,
              totalInclTax: tot,
              taxBreakdown: Array.isArray(payload.taxBreakdown) ? payload.taxBreakdown : [],
              paymentMethod: String(payload.paymentMethod || 'CARD').toUpperCase(),
              maskedCardPan: String(payload.maskedCardPan || ''),
              tseSerialNumber: '',
              signatureCounter: nextSeq,
              prevReceiptHash: prevHash,
              receiptHash: hash,
              fiscalSignature: `SHA256:${hash.slice(0, 24)}`,
              qrVerificationPayload: ''
            };
          })());

    const rec = { id: crypto.randomUUID(), ...signed, createdAt: new Date().toISOString() };
    if (useSql) {
      const res = await storage.query(
        `INSERT INTO pos_fiscal_receipts (
           entity_id, country_code, fiscal_regime, store_code, terminal_id, sequence_number,
           receipt_number, issued_at, currency, subtotal_excl_tax, total_tax_amount, total_incl_tax,
           tax_breakdown_json, payment_method, masked_card_pan, tse_serial_number, signature_counter,
           prev_receipt_hash, receipt_hash, fiscal_signature, qr_verification_payload
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
        [
          entityId, rec.countryCode, rec.fiscalRegime, rec.storeCode, rec.terminalId, rec.sequenceNumber,
          rec.receiptNumber, rec.issuedAt, rec.currency || bundle.legalEntity.baseCurrency || 'USD',
          rec.subtotalExclTax, rec.totalTaxAmount, rec.totalInclTax, JSON.stringify(rec.taxBreakdown || []),
          rec.paymentMethod, rec.maskedCardPan || null, rec.tseSerialNumber || null, rec.signatureCounter || rec.sequenceNumber,
          rec.prevReceiptHash, rec.receiptHash, rec.fiscalSignature, rec.qrVerificationPayload || null
        ]
      );
      await appendAuditLogSql(entityId, 'pos_fiscal_receipts', res.rows[0].id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
      return res.rows[0];
    }

    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.posFiscalReceiptsByEntityId.get(entityId) || [];
    list.push(rec);
    bucket.posFiscalReceiptsByEntityId.set(entityId, list);
    appendAuditLogMemory(bucket, entityId, 'pos_fiscal_receipts', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
    return { ...rec };
  }

  async function listPosFiscalReceipts(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM pos_fiscal_receipts WHERE entity_id = $1 ORDER BY sequence_number ASC', [entityId]);
      return res.rows;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.posFiscalReceiptsByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function createSaaSRevenueSchedule(erpTenantId, payload = {}, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    const sched = buildAsc606Schedule({
      totalAmount: Number(payload.totalContractAmount || payload.totalAmount || 0),
      startDate: payload.contractStartDate || payload.startDate || new Date().toISOString().slice(0, 10),
      serviceMonths: Number(payload.serviceMonths || 12)
    });
    const rec = {
      id: crypto.randomUUID(),
      entityId,
      invoiceId: payload.invoiceId || null,
      ...sched,
      accountingStandard: String(payload.accountingStandard || (bundle.legalEntity.countryCode === 'US' ? 'ASC_606' : 'IFRS_15')),
      createdAt: new Date().toISOString()
    };
    const bucket = getMemoryStoreBucket(storage);
    const list = bucket.saasSchedulesByEntityId.get(entityId) || [];
    list.push(rec);
    bucket.saasSchedulesByEntityId.set(entityId, list);
    appendAuditLogMemory(bucket, entityId, 'saas_revenue_schedules', rec.id, 'INSERT', SYSTEM_ACTOR_ID, null, rec);
    return { ...rec };
  }

  async function listSaaSRevenueSchedules(erpTenantId, expectedCountry = '') {
    const bundle = requireBundleOrThrow(await getEntityBundle(erpTenantId, expectedCountry), expectedCountry);
    const entityId = bundle.legalEntity.id;
    if (useSql) {
      const res = await storage.query('SELECT * FROM saas_revenue_schedules WHERE entity_id = $1 ORDER BY contract_start_date DESC', [entityId]);
      return res.rows;
    }
    const bucket = getMemoryStoreBucket(storage);
    return (bucket.saasSchedulesByEntityId.get(entityId) || []).map(r => ({ ...r }));
  }

  async function provisionTenantCountryFlow({ erpTenantId, country, company = {} }) {
    const code = normalizeCountryCode(country || company.country || 'VN');
    const bundle = await provisionCountryFlow({ erpTenantId, countryCode: code, company });
    const schema = bundle.countrySchema || await getCountrySchema(code);
    const flowType = code === 'AU'
      ? 'AUSTRALIA_ATO_PEPPOL'
      : (code === 'VN'
        ? 'VIETNAM_TT99_VAS'
        : (code === 'US'
          ? 'USA_GAAP_SALES_TAX_DBNA'
          : (isEuCountryCode(code)
            ? 'EU_VAT_VIDA_EN16931'
            : (schema.status === 'READY' ? (schema.taxEngine || `${code}_DYNAMIC_ERP`) : 'GLOBAL_PENDING'))));
    return {
      country: code,
      flowType,
      taxEngine: schema.taxEngine,
      status: schema.status || 'PENDING_CONFIGURATION',
      schema,
      bundle
    };
  }

  return {
    // Dynamic Multi-Country Schema Registry & Provisioning
    listCountrySchemas,
    getCountrySchema,
    upsertCountrySchema,
    validateTaxId,
    provisionCountryFlow,
    provisionTenantCountryFlow,

    // Country-Agnostic Entity, Tax Codes, Contacts, Invoices, E-Invoice, Tax Returns, Payroll, Audit, US/EU POS & SaaS
    getEntityBundle,
    updateEntityProfile,
    listTaxCodes,
    upsertTaxCode,
    listContacts,
    createContact,
    evaluateInvoice,
    createInvoice,
    listInvoices,
    getInvoiceById,
    updateInvoice,
    deleteInvoice,
    generateEInvoicePayload,
    previewTaxReturn,
    lodgeTaxReturn,
    listTaxReturns,
    createPayRun,
    listPayRuns,
    listAuditLogs,
    upsertNexusRegistration,
    listNexusRegistrations,
    createExemptionCertificate,
    listExemptionCertificates,
    fiscalizePosReceipt,
    listPosFiscalReceipts,
    createSaaSRevenueSchedule,
    listSaaSRevenueSchedules,

    // Backward-compatible AU endpoints/aliases
    getAuEntityBundle,
    updateAuEntityProfile: (t, p) => updateEntityProfile(t, p, 'AU'),
    listAuContacts: (t) => listContacts(t, 'AU'),
    createAuContact: (t, p) => createContact(t, p, 'AU'),
    evaluateAuInvoice: (t, p) => evaluateInvoice(t, p, 'AU'),
    createAuInvoice: (t, p) => createInvoice(t, p, 'AU'),
    listAuInvoices: (t) => listInvoices(t, 'AU'),
    getAuInvoiceById: (t, id) => getInvoiceById(t, id, 'AU'),
    updateAuInvoice: (t, id, p) => updateInvoice(t, id, p, 'AU'),
    deleteAuInvoice: (t, id) => deleteInvoice(t, id, 'AU'),
    generateAndStorePeppolXml: (t, id, opts) => generateEInvoicePayload(t, id, opts, 'AU'),
    createAuPayRun: (t, p) => createPayRun(t, p, 'AU'),
    listAuPayRuns: (t) => listPayRuns(t, 'AU'),
    previewAuBas: (t, p) => previewTaxReturn(t, p, 'AU'),
    lodgeAuBas: (t, p) => lodgeTaxReturn(t, p, 'AU'),
    listAuBasLodgments: (t) => listTaxReturns(t, 'AU'),
    listAuAuditLogs: (t) => listAuditLogs(t, 'AU')
  };
}

module.exports = {
  createCountryErpStore,
  createCountryHttpError
};
