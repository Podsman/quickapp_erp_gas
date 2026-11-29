/**
 * European Union (EU) Statutory VAT Directive 2006/112/EC, ViDA,
 * Intra-EU B2B Reverse Charge, Union OSS (Art. 58 / 369b), EN 16931 UBL XML,
 * and Fiscal POS Signing (KassenSichV TSE, NF525 ISCA, Veri*factu, RT SDI).
 */

const crypto = require('node:crypto');

const EU_MEMBER_VAT_MATRIX = {
  DE: { name: 'Germany', currency: 'EUR', standardRate: 0.19, reducedRate: 0.07, simplifiedThresholdEur: 250, accStandard: 'HGB', einvoiceStandard: 'XRECHNUNG-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0', posRegime: 'KASSENSICHV_TSE', returnType: 'DE_USTVA_OSS_RETURN' },
  FR: { name: 'France', currency: 'EUR', standardRate: 0.20, reducedRate: 0.10, simplifiedThresholdEur: 150, accStandard: 'PCG', einvoiceStandard: 'FACTUR-X-1.0', customizationId: 'urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended', posRegime: 'NF525_ISCA', returnType: 'FR_CA3_OSS_RETURN' },
  IT: { name: 'Italy', currency: 'EUR', standardRate: 0.22, reducedRate: 0.10, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'FATTURAPA-EN16931', customizationId: 'urn:cen.eu:en16931:2017', posRegime: 'RT_SDI', returnType: 'IT_LIPE_OSS_RETURN' },
  ES: { name: 'Spain', currency: 'EUR', standardRate: 0.21, reducedRate: 0.10, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'FACTURAE-EN16931', customizationId: 'urn:cen.eu:en16931:2017', posRegime: 'VERIFACTU', returnType: 'ES_MOD303_OSS_RETURN' },
  NL: { name: 'Netherlands', currency: 'EUR', standardRate: 0.21, reducedRate: 0.09, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'EU_FISCAL_CHAIN', returnType: 'NL_BTW_OSS_RETURN' },
  BE: { name: 'Belgium', currency: 'EUR', standardRate: 0.21, reducedRate: 0.06, simplifiedThresholdEur: 100, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'FDM_BLACKBOX', returnType: 'BE_VAT_OSS_RETURN' },
  AT: { name: 'Austria', currency: 'EUR', standardRate: 0.20, reducedRate: 0.10, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'RKSV_TSE', returnType: 'AT_UVA_OSS_RETURN' },
  IE: { name: 'Ireland', currency: 'EUR', standardRate: 0.23, reducedRate: 0.135, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'EU_FISCAL_CHAIN', returnType: 'IE_VAT3_OSS_RETURN' },
  PL: { name: 'Poland', currency: 'PLN', standardRate: 0.23, reducedRate: 0.08, simplifiedThresholdEur: 100, accStandard: 'IFRS', einvoiceStandard: 'KSEF-FA2-EN16931', customizationId: 'urn:cen.eu:en16931:2017', posRegime: 'KASA_ONLINE', returnType: 'PL_JPK_V7_RETURN' },
  PT: { name: 'Portugal', currency: 'EUR', standardRate: 0.23, reducedRate: 0.06, simplifiedThresholdEur: 100, accStandard: 'IFRS', einvoiceStandard: 'CIUS-PT-EN16931', customizationId: 'urn:cen.eu:en16931:2017', posRegime: 'AT_ATCUD_SAFT', returnType: 'PT_IVA_OSS_RETURN' },
  SE: { name: 'Sweden', currency: 'SEK', standardRate: 0.25, reducedRate: 0.12, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'SKV_CERTIFIED_CASH_REG', returnType: 'SE_MOMS_OSS_RETURN' },
  LU: { name: 'Luxembourg', currency: 'EUR', standardRate: 0.17, reducedRate: 0.08, simplifiedThresholdEur: 100, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'EU_FISCAL_CHAIN', returnType: 'LU_TVA_OSS_RETURN' },
  EU: { name: 'European Union (ViDA / OSS)', currency: 'EUR', standardRate: 0.20, reducedRate: 0.10, simplifiedThresholdEur: 400, accStandard: 'IFRS', einvoiceStandard: 'PEPPOL-BIS-3.0', customizationId: 'urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0', posRegime: 'EU_FISCAL_CHAIN', returnType: 'EU_VAT_OSS_RETURN' }
};

const EU_COUNTRY_CODES = Object.keys(EU_MEMBER_VAT_MATRIX);

const VAT_ID_PATTERNS = {
  DE: /^DE\d{9}$/,
  FR: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/,
  IT: /^IT\d{11}$/,
  ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/,
  NL: /^NL\d{9}B\d{2}$/,
  BE: /^BE0?\d{9,10}$/,
  AT: /^ATU\d{8}$/,
  IE: /^IE(?:\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$/,
  PL: /^PL\d{10}$/,
  PT: /^PT\d{9}$/,
  SE: /^SE\d{12}$/,
  LU: /^LU\d{8}$/,
  EU: /^EU\d{9}$/
};

function roundMoney(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function isEuCountryCode(code) {
  return EU_COUNTRY_CODES.includes(String(code || '').trim().toUpperCase());
}

function normalizeEuVatId(raw, fallbackCountry = '') {
  const clean = String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9+*]/g, '');
  if (!clean) return '';
  if (/^[A-Z]{2}/.test(clean)) return clean;
  const c = String(fallbackCountry || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(c)) return `${c}${clean}`;
  return clean;
}

function isValidEuVatId(raw, expectedCountry = '') {
  const norm = normalizeEuVatId(raw, expectedCountry);
  if (!norm || norm.length < 6) return false;
  const prefix = norm.slice(0, 2);
  if (VAT_ID_PATTERNS[prefix]) return VAT_ID_PATTERNS[prefix].test(norm);
  return /^[A-Z]{2}[A-Z0-9]{5,14}$/.test(norm);
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function evaluateEuVatRules(input = {}) {
  const errors = [];
  const warnings = [];
  const direction = String(input.direction || 'AR').trim().toUpperCase() === 'AP' ? 'AP' : 'AR';
  const seller = input.seller || {};
  const buyer = input.buyer || {};
  const entityProfile = input.entityTaxProfile || {};

  const entityCountry = String(
    input.entityCountryCode ||
    (direction === 'AR' ? seller.address && seller.address.countryCode : buyer.address && buyer.address.countryCode) ||
    'DE'
  ).trim().toUpperCase();
  const sellerCountry = String((seller.address && seller.address.countryCode) || entityCountry || 'DE').trim().toUpperCase();
  const buyerCountry = String((buyer.address && buyer.address.countryCode) || entityCountry || 'DE').trim().toUpperCase();

  const homePolicy = EU_MEMBER_VAT_MATRIX[entityCountry] || EU_MEMBER_VAT_MATRIX.EU;
  const buyerVatRaw = buyer.taxId || buyer.vatId || '';
  const sellerVatRaw = seller.taxId || seller.vatId || '';
  const hasValidBuyerVat = isValidEuVatId(buyerVatRaw, buyerCountry);
  const hasValidSellerVat = isValidEuVatId(sellerVatRaw, sellerCountry);

  const requestedCategory = String(input.requestedCategory || input.documentCategory || 'TAX_INVOICE').trim().toUpperCase();
  const isAdjustment = requestedCategory === 'ADJUSTMENT_NOTE' || requestedCategory === 'CREDIT_NOTE' || requestedCategory === 'DEBIT_NOTE';
  const docTypeCode = isAdjustment
    ? (String(input.adjustmentDirection || 'CREDIT').toUpperCase() === 'DEBIT' ? '383' : '381')
    : '380';

  if (isAdjustment && !String(input.adjustmentReason || '').trim()) {
    errors.push({ code: 'MISSING_ADJUSTMENT_REASON', message: 'EU Credit/Debit Note requires an adjustmentReason under VAT Directive Art. 219.' });
  }

  let euSupplyType = 'DOMESTIC';
  let invoiceLegend = '';
  let ossAppliedCountry = '';

  if (direction === 'AR') {
    const crossBorder = buyerCountry && sellerCountry && buyerCountry !== sellerCountry;
    if (crossBorder && !isEuCountryCode(buyerCountry)) {
      euSupplyType = 'EXTRA_EU_EXPORT';
      invoiceLegend = 'Zero-rated Export outside European Union — Art. 146 Council Directive 2006/112/EC';
    } else if (crossBorder && isEuCountryCode(buyerCountry)) {
      if (hasValidBuyerVat) {
        euSupplyType = 'INTRA_EU_B2B_REVERSE_CHARGE';
        invoiceLegend = 'Reverse Charge — Art. 196 / Art. 138 Council Directive 2006/112/EC';
      } else {
        const ytdCrossBorderB2c = Number(entityProfile.ytdCrossBorderB2cEur || 0);
        const ossThreshold = Number(entityProfile.ossThresholdEur ?? 10000);
        const ossActive = Boolean(entityProfile.isOssRegistered || ytdCrossBorderB2c > ossThreshold);
        if (ossActive) {
          euSupplyType = 'EU_OSS_B2C';
          ossAppliedCountry = buyerCountry;
          invoiceLegend = `Union OSS Destination VAT (${buyerCountry}) — Art. 58 & Art. 369b Directive 2006/112/EC`;
        } else {
          euSupplyType = 'DOMESTIC_SMALL_CROSS_BORDER';
          invoiceLegend = `Cross-border B2C below €${ossThreshold} micro-business threshold — Seller VAT (${sellerCountry})`;
        }
      }
    }
  } else {
    // AP Purchase
    if (sellerCountry && buyerCountry && sellerCountry !== buyerCountry && isEuCountryCode(sellerCountry)) {
      euSupplyType = 'INTRA_EU_ACQUISITION_REVERSE_CHARGE';
      invoiceLegend = 'Intra-EU Acquisition Reverse Charge — Art. 196 Directive 2006/112/EC';
    }
  }

  const destPolicy = EU_MEMBER_VAT_MATRIX[buyerCountry] || homePolicy;
  let subtotalExclTax = 0;
  let totalTaxAmount = 0;
  let ossVatAmount = 0;
  let icReverseChargeBase = 0;
  let exportBase = 0;

  const evaluatedLines = (Array.isArray(input.lines) ? input.lines : []).map((line, idx) => {
    const qty = Number(line.quantity || 1);
    const unitPrice = Number(line.unitPriceExclTax || 0);
    const discount = Number(line.discountExclTax || 0);
    const lineSub = roundMoney(qty * unitPrice - discount);
    const tc = String(line.taxCode || 'EU_STD').trim().toUpperCase();
    const supplyKind = String(line.supplyKind || (tc === 'EU_SAAS' ? 'SAAS' : 'GOODS')).toUpperCase();

    let effectiveRate = 0;
    let cat = 'S';
    let targetReturnBox = direction === 'AR' ? 'S1_DOMESTIC_NET' : 'P1_INPUT_VAT_DEDUCTIBLE';

    if (euSupplyType === 'EXTRA_EU_EXPORT' || tc === 'EU_EXP') {
      effectiveRate = 0;
      cat = 'G';
      exportBase = roundMoney(exportBase + lineSub);
      targetReturnBox = 'EXP_NON_EU';
    } else if (euSupplyType === 'INTRA_EU_B2B_REVERSE_CHARGE' || tc === 'EU_IC_RC' || tc === 'EU_RC') {
      effectiveRate = 0;
      cat = supplyKind === 'GOODS' ? 'K' : 'AE';
      icReverseChargeBase = roundMoney(icReverseChargeBase + lineSub);
      targetReturnBox = 'B2B_IC_ESL';
    } else if (euSupplyType === 'EU_OSS_B2C' || tc === 'EU_OSS') {
      const rateFromBuyer = tc.includes('RED') ? destPolicy.reducedRate : destPolicy.standardRate;
      effectiveRate = (line.taxRate !== undefined && Number(line.taxRate) > 0 && tc === 'EU_OSS')
        ? Number(line.taxRate)
        : Number(rateFromBuyer);
      cat = 'S';
      targetReturnBox = 'OSS_B2C_VAT';
    } else if (tc === 'EU_EXEMPT') {
      effectiveRate = 0;
      cat = 'E';
      targetReturnBox = 'EXEMPT_ART_132';
    } else if (tc === 'EU_ZERO') {
      effectiveRate = 0;
      cat = 'Z';
      targetReturnBox = 'EXP_NON_EU';
    } else if (tc === 'EU_RED') {
      effectiveRate = line.taxRate !== undefined && Number(line.taxRate) > 0 ? Number(line.taxRate) : Number(homePolicy.reducedRate || 0.10);
      cat = 'S';
    } else {
      effectiveRate = line.taxRate !== undefined && Number(line.taxRate) > 0 ? Number(line.taxRate) : Number(homePolicy.standardRate || 0.20);
      cat = 'S';
    }

    const lineTax = roundMoney(lineSub * effectiveRate);
    if (targetReturnBox === 'OSS_B2C_VAT') ossVatAmount = roundMoney(ossVatAmount + lineTax);

    subtotalExclTax = roundMoney(subtotalExclTax + lineSub);
    totalTaxAmount = roundMoney(totalTaxAmount + lineTax);

    return {
      ...line,
      lineNumber: Number(line.lineNumber || idx + 1),
      taxCode: tc,
      supplyKind,
      taxRate: effectiveRate,
      lineSubtotalExclTax: lineSub,
      lineTaxAmount: lineTax,
      lineTotalInclTax: roundMoney(lineSub + lineTax),
      peppolTaxCategory: cat,
      targetReturnBox,
      ossCountryCode: ossAppliedCountry || (targetReturnBox === 'OSS_B2C_VAT' ? buyerCountry : '')
    };
  });

  const totalInclTax = roundMoney(subtotalExclTax + totalTaxAmount);

  // EU Simplified Invoice Threshold Check (Art. 226 / Art. 238)
  const simplifiedLimit = Number(entityProfile.simplifiedInvoiceLimitEur ?? homePolicy.simplifiedThresholdEur ?? 400);
  if (direction === 'AR' && totalInclTax > simplifiedLimit) {
    const missingBuyerName = !String(buyer.legalName || '').trim();
    const buyerAddr = buyer.address || {};
    const missingBuyerAddr = !String(buyerAddr.streetName || buyerAddr.cityName || '').trim();
    if (missingBuyerName || missingBuyerAddr) {
      errors.push({
        code: 'SIMPLIFIED_INVOICE_THRESHOLD_EXCEEDED',
        message: `EU VAT Directive Art. 226/238: Full customer legalName & address are mandatory for invoices above €${simplifiedLimit}.`
      });
    }
  }

  if (euSupplyType === 'INTRA_EU_B2B_REVERSE_CHARGE' && !hasValidSellerVat) {
    warnings.push({
      code: 'MISSING_SELLER_EU_VAT_ID',
      message: 'Seller should configure a verified EU VAT ID for Intra-EU Reverse Charge / EC Sales List reporting.'
    });
  }

  return {
    valid: errors.length === 0,
    countryCode: entityCountry,
    euSupplyType,
    invoiceLegend,
    ossAppliedCountry,
    simplifiedInvoiceThresholdEur: simplifiedLimit,
    errors,
    warnings,
    documentCategory: requestedCategory,
    peppolDocTypeCode: docTypeCode,
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    ossVatAmount,
    icReverseChargeBase,
    exportBase,
    withholdingTaxRate: 0,
    withholdingTaxAmount: 0,
    netPayableAmount: totalInclTax,
    lines: evaluatedLines
  };
}

function generateEn16931UblXml({ countryCode = 'DE', standardCode = '', invoice = {}, entity = {} }) {
  const c = String(countryCode || entity.countryCode || 'DE').toUpperCase();
  const policy = EU_MEMBER_VAT_MATRIX[c] || EU_MEMBER_VAT_MATRIX.EU;
  const customizationId = policy.customizationId;
  const currency = String(invoice.currency || policy.currency || 'EUR').toUpperCase();
  const seller = invoice.sellerSnapshot || entity || {};
  const buyer = invoice.buyerSnapshot || {};
  const legend = invoice.adjustmentReason || invoice.invoiceLegend || (invoice.statutoryMetadata && invoice.statutoryMetadata.invoiceLegend) || '';

  const linesXml = (Array.isArray(invoice.lines) ? invoice.lines : []).map((l, idx) => `
  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${escapeXml(l.unitCode || 'EA')}">${Number(l.quantity || 1)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${Number(l.lineSubtotalExclTax || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${escapeXml(l.description || 'Goods/Services')}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${escapeXml(l.peppolTaxCategory || 'S')}</cbc:ID>
        <cbc:Percent>${(Number(l.taxRate || 0) * 100).toFixed(2)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${escapeXml(currency)}">${Number(l.unitPriceExclTax || 0).toFixed(2)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`).join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${escapeXml(customizationId)}</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${escapeXml(invoice.invoiceNumber || '')}</cbc:ID>
  <cbc:IssueDate>${escapeXml(invoice.issueDate || '')}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${escapeXml(invoice.peppolDocTypeCode || '380')}</cbc:InvoiceTypeCode>${legend ? `\n  <cbc:Note>${escapeXml(legend)}</cbc:Note>` : ''}
  <cbc:DocumentCurrencyCode>${escapeXml(currency)}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="9930">${escapeXml(seller.peppolEndpointId || seller.einvoiceEndpointId || seller.taxId || entity.taxId || '')}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${escapeXml(seller.legalName || entity.legalName || '')}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(normalizeEuVatId(seller.taxId || entity.taxId || '', c))}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="9930">${escapeXml(buyer.peppolEndpointId || buyer.einvoiceEndpointId || buyer.taxId || '')}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${escapeXml(buyer.legalName || '')}</cbc:Name></cac:PartyName>${buyer.taxId ? `
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(normalizeEuVatId(buyer.taxId, (buyer.address && buyer.address.countryCode) || ''))}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>` : ''}
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${escapeXml(currency)}">${Number(invoice.totalTaxAmount || 0).toFixed(2)}</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${Number(invoice.subtotalExclTax || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${escapeXml(currency)}">${Number(invoice.subtotalExclTax || 0).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${escapeXml(currency)}">${Number(invoice.totalInclTax || 0).toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${escapeXml(currency)}">${Number(invoice.netPayableAmount ?? invoice.totalInclTax ?? 0).toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${linesXml}
</Invoice>`;

  const sha256Hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  return { xml, sha256Hash, standard: standardCode || policy.einvoiceStandard };
}

function validateAndSignEuPosReceipt({ countryCode = 'DE', receipt = {}, prevHash = '0'.repeat(64), entityId = '', sequenceNumber = 1 }) {
  const c = String(countryCode || 'DE').toUpperCase();
  const policy = EU_MEMBER_VAT_MATRIX[c] || EU_MEMBER_VAT_MATRIX.EU;
  const fiscalRegime = String(receipt.fiscalRegime || policy.posRegime || 'EU_FISCAL_CHAIN').toUpperCase();
  const subtotalExclTax = roundMoney(receipt.subtotalExclTax || 0);
  const totalTaxAmount = roundMoney(receipt.totalTaxAmount || 0);
  const totalInclTax = roundMoney(receipt.totalInclTax ?? (subtotalExclTax + totalTaxAmount));
  const terminalId = String(receipt.terminalId || 'POS-01').trim();
  const receiptNumber = String(receipt.receiptNumber || `${c}-${terminalId}-${String(sequenceNumber).padStart(6, '0')}`);
  const issuedAt = String(receipt.issuedAt || new Date().toISOString());
  const tseSerialNumber = fiscalRegime === 'KASSENSICHV_TSE'
    ? String(receipt.tseSerialNumber || `TSE-BSI-${entityId.slice(0, 8)}-${terminalId}`)
    : String(receipt.tseSerialNumber || '');

  const canonical = {
    entityId,
    countryCode: c,
    fiscalRegime,
    terminalId,
    sequenceNumber,
    receiptNumber,
    issuedAt,
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    tseSerialNumber,
    signatureCounter: sequenceNumber,
    prevReceiptHash: prevHash
  };
  const receiptHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${JSON.stringify(canonical)}`, 'utf8')
    .digest('hex');

  const qrVerificationPayload = fiscalRegime === 'VERIFACTU'
    ? `https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR?nif=${encodeURIComponent(receipt.sellerTaxId || '')}&numserie=${encodeURIComponent(receiptNumber)}&fecha=${encodeURIComponent(issuedAt.slice(0, 10))}&importe=${totalInclTax.toFixed(2)}`
    : (fiscalRegime === 'KASSENSICHV_TSE'
      ? `V0;${terminalId};Kassenbeleg-V1;${sequenceNumber};${issuedAt};${totalInclTax.toFixed(2)};${tseSerialNumber};${receiptHash.slice(0, 32)}`
      : `${fiscalRegime};${receiptNumber};${issuedAt};${totalInclTax.toFixed(2)};${receiptHash.slice(0, 24)}`);

  return {
    ...canonical,
    storeCode: String(receipt.storeCode || 'MAIN'),
    currency: String(receipt.currency || policy.currency || 'EUR').toUpperCase(),
    paymentMethod: String(receipt.paymentMethod || 'CARD').toUpperCase(),
    taxBreakdown: Array.isArray(receipt.taxBreakdown) ? receipt.taxBreakdown : [{ country: c, rate: policy.standardRate, amount: totalTaxAmount }],
    receiptHash,
    fiscalSignature: `${fiscalRegime}:${receiptHash.slice(0, 32)}`,
    qrVerificationPayload
  };
}

module.exports = {
  EU_COUNTRY_CODES,
  EU_MEMBER_VAT_MATRIX,
  evaluateEuVatRules,
  generateEn16931UblXml,
  isEuCountryCode,
  isValidEuVatId,
  normalizeEuVatId,
  validateAndSignEuPosReceipt
};
