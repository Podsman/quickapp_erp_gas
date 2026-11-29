/**
 * United States (US) Statutory Tax, SaaS Taxability, IRS Backup Withholding,
 * ASC 606 Deferred Revenue, DBNA UBL 2.3 E-Invoicing, Form 941 Payroll & Anti-Zapper/FACTA POS Engine.
 */

const crypto = require('node:crypto');

const INVALID_EIN_PREFIXES = new Set([
  '00', '07', '08', '09', '17', '18', '19', '28', '29',
  '49', '69', '70', '78', '79', '89'
]);

const US_STATE_TAX_MATRIX = {
  NY: { stateName: 'New York', stateRate: 0.04, localRateDefault: 0.04875, combinedRate: 0.08875, sourcingRule: 'DESTINATION', saasTaxable: true, saasTaxableFraction: 1.0, nexusSalesUsd: 500000, nexusTxCount: 100 },
  TX: { stateName: 'Texas', stateRate: 0.0625, localRateDefault: 0.02, combinedRate: 0.0825, sourcingRule: 'ORIGIN', saasTaxable: true, saasTaxableFraction: 0.80, nexusSalesUsd: 500000, nexusTxCount: 0 },
  CA: { stateName: 'California', stateRate: 0.0725, localRateDefault: 0.015, combinedRate: 0.0875, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 500000, nexusTxCount: 0 },
  WA: { stateName: 'Washington', stateRate: 0.065, localRateDefault: 0.0375, combinedRate: 0.1025, sourcingRule: 'DESTINATION', saasTaxable: true, saasTaxableFraction: 1.0, nexusSalesUsd: 100000, nexusTxCount: 0 },
  MA: { stateName: 'Massachusetts', stateRate: 0.0625, localRateDefault: 0, combinedRate: 0.0625, sourcingRule: 'DESTINATION', saasTaxable: true, saasTaxableFraction: 1.0, nexusSalesUsd: 100000, nexusTxCount: 0 },
  PA: { stateName: 'Pennsylvania', stateRate: 0.06, localRateDefault: 0.02, combinedRate: 0.08, sourcingRule: 'DESTINATION', saasTaxable: true, saasTaxableFraction: 1.0, nexusSalesUsd: 100000, nexusTxCount: 0 },
  IL: { stateName: 'Illinois', stateRate: 0.0625, localRateDefault: 0.04, combinedRate: 0.1025, sourcingRule: 'ORIGIN', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 100000, nexusTxCount: 200 },
  FL: { stateName: 'Florida', stateRate: 0.06, localRateDefault: 0.01, combinedRate: 0.07, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 100000, nexusTxCount: 0 },
  DE: { stateName: 'Delaware', stateRate: 0, localRateDefault: 0, combinedRate: 0, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 0, nexusTxCount: 0 },
  OR: { stateName: 'Oregon', stateRate: 0, localRateDefault: 0, combinedRate: 0, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 0, nexusTxCount: 0 },
  MT: { stateName: 'Montana', stateRate: 0, localRateDefault: 0, combinedRate: 0, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 0, nexusTxCount: 0 },
  NH: { stateName: 'New Hampshire', stateRate: 0, localRateDefault: 0, combinedRate: 0, sourcingRule: 'DESTINATION', saasTaxable: false, saasTaxableFraction: 0.0, nexusSalesUsd: 0, nexusTxCount: 0 }
};

function roundMoney(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function normalizeUsEin(raw) {
  return String(raw == null ? '' : raw).replace(/\D/g, '');
}

function formatUsEin(raw) {
  const d = normalizeUsEin(raw);
  if (d.length !== 9) return String(raw == null ? '' : raw).trim();
  return `${d.slice(0, 2)}-${d.slice(2)}`;
}

function isValidUsEin(raw) {
  const d = normalizeUsEin(raw);
  if (!/^\d{9}$/.test(d)) return false;
  if (/^0+$/.test(d)) return false;
  const prefix = d.slice(0, 2);
  if (INVALID_EIN_PREFIXES.has(prefix)) return false;
  return true;
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildAsc606Schedule({ totalAmount, startDate, serviceMonths }) {
  const months = Math.max(1, Math.min(120, Number(serviceMonths || 1)));
  const total = roundMoney(totalAmount);
  if (months <= 1 || total <= 0) {
    return {
      standard: 'ASC_606',
      serviceMonths: 1,
      totalContractAmount: total,
      deferredAccountCode: '2400',
      recognizedAccountCode: '4100',
      periods: [{ monthIndex: 1, periodDate: String(startDate || new Date().toISOString().slice(0, 10)), recognizedAmount: total, remainingDeferred: 0 }]
    };
  }
  const baseDate = new Date(`${String(startDate || new Date().toISOString().slice(0, 10)).slice(0, 10)}T00:00:00Z`);
  const monthly = Math.floor((total / months) * 100) / 100;
  let remaining = total;
  const periods = [];
  for (let i = 0; i < months; i++) {
    const dt = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() + i, 1));
    const amt = i === months - 1 ? roundMoney(remaining) : roundMoney(monthly);
    remaining = roundMoney(remaining - amt);
    periods.push({
      monthIndex: i + 1,
      periodDate: dt.toISOString().slice(0, 10),
      recognizedAmount: amt,
      remainingDeferred: Math.max(0, remaining)
    });
  }
  return {
    standard: 'ASC_606',
    serviceMonths: months,
    totalContractAmount: total,
    deferredAccountCode: '2400',
    recognizedAccountCode: '4100',
    periods
  };
}

function evaluateUsTaxRules(input = {}) {
  const errors = [];
  const warnings = [];
  const direction = String(input.direction || 'AR').trim().toUpperCase() === 'AP' ? 'AP' : 'AR';
  const seller = input.seller || {};
  const buyer = input.buyer || {};
  const sellerAddr = seller.address || {};
  const buyerAddr = buyer.address || {};
  const entityProfile = input.entityTaxProfile || {};
  const supplierMeta = input.supplierMeta || {};

  const requestedCategory = String(input.requestedCategory || input.documentCategory || 'COMMERCIAL_INVOICE').trim().toUpperCase();
  const isAdjustment = requestedCategory === 'ADJUSTMENT_NOTE' || requestedCategory === 'CREDIT_NOTE' || requestedCategory === 'DEBIT_NOTE';
  const docTypeCode = isAdjustment
    ? (String(input.adjustmentDirection || 'CREDIT').toUpperCase() === 'DEBIT' ? '383' : '381')
    : '380';

  if (isAdjustment && !String(input.adjustmentReason || '').trim()) {
    errors.push({ code: 'MISSING_ADJUSTMENT_REASON', message: 'US credit/debit adjustment note requires an adjustmentReason.' });
  }

  const originState = String(sellerAddr.stateCode || seller.stateCode || entityProfile.defaultStateCode || 'NY').trim().toUpperCase();
  const destState = String(buyerAddr.stateCode || buyer.stateCode || originState || 'NY').trim().toUpperCase();
  const statePolicy = US_STATE_TAX_MATRIX[destState] || US_STATE_TAX_MATRIX[originState] || null;
  const sourcingRule = String(input.sourcingRule || (statePolicy && statePolicy.sourcingRule) || 'DESTINATION').toUpperCase();
  const taxState = sourcingRule === 'ORIGIN' ? originState : destState;
  const effectivePolicy = US_STATE_TAX_MATRIX[taxState] || {
    stateName: taxState || 'US',
    stateRate: 0,
    localRateDefault: 0,
    combinedRate: 0,
    sourcingRule,
    saasTaxable: false,
    saasTaxableFraction: 0
  };

  const certNumber = String(
    input.exemptionCertNumber ||
    (input.exemptionCertificate && input.exemptionCertificate.certificateNumber) ||
    buyer.exemptionCertNumber ||
    ''
  ).trim();

  let subtotalExclTax = 0;
  let totalTaxAmount = 0;
  let stateTaxTotal = 0;
  let localTaxTotal = 0;
  let useTaxAccruedAmount = 0;
  let exemptResaleTotal = 0;
  let saasTaxableBaseTotal = 0;
  let saasDeferredTotal = 0;
  let saasMaxMonths = 1;

  const evaluatedLines = (Array.isArray(input.lines) ? input.lines : []).map((line, idx) => {
    const qty = Number(line.quantity || 1);
    const unitPrice = Number(line.unitPriceExclTax || 0);
    const discount = Number(line.discountExclTax || 0);
    const lineSub = roundMoney(qty * unitPrice - discount);
    const tc = String(line.taxCode || 'US_STAX').trim().toUpperCase();
    const itemType = String(line.itemType || (tc === 'US_SAAS' ? 'SAAS' : 'GOODS')).trim().toUpperCase();
    const serviceMonths = Math.max(1, Number(line.serviceMonths || 1));
    if (serviceMonths > 1) {
      saasDeferredTotal = roundMoney(saasDeferredTotal + lineSub);
      saasMaxMonths = Math.max(saasMaxMonths, serviceMonths);
    }

    let lineRate = 0;
    let stateRate = 0;
    let localRate = 0;
    let taxableFraction = 1.0;
    let lineTax = 0;
    let lineUseTax = 0;
    let peppolCat = 'S';

    if (tc === 'US_RESALE' || tc === 'US_EXEMPT') {
      peppolCat = 'E';
      exemptResaleTotal = roundMoney(exemptResaleTotal + lineSub);
      if (direction === 'AR' && !certNumber) {
        errors.push({
          code: 'MISSING_EXEMPTION_CERTIFICATE',
          lineNumber: idx + 1,
          message: `Line ${idx + 1} (${tc}) requires a valid State Resale/Exemption Certificate number.`
        });
      }
    } else if (tc === 'US_SAAS' || itemType === 'SAAS') {
      if (!effectivePolicy.saasTaxable) {
        peppolCat = 'Z';
        lineRate = 0;
        taxableFraction = 0;
        exemptResaleTotal = roundMoney(exemptResaleTotal + lineSub);
      } else {
        taxableFraction = Number(effectivePolicy.saasTaxableFraction ?? 1.0);
        stateRate = line.stateTaxRate !== undefined ? Number(line.stateTaxRate) : Number(effectivePolicy.stateRate || 0);
        localRate = line.localTaxRate !== undefined ? Number(line.localTaxRate) : Number(effectivePolicy.localRateDefault || 0);
        lineRate = line.taxRate !== undefined && line.taxRate !== null && line.taxRate !== ''
          ? Number(line.taxRate)
          : (stateRate + localRate);
        const taxableBase = roundMoney(lineSub * taxableFraction);
        saasTaxableBaseTotal = roundMoney(saasTaxableBaseTotal + taxableBase);
        const stTax = roundMoney(taxableBase * stateRate);
        const locTax = roundMoney(taxableBase * localRate);
        lineTax = line.taxRate !== undefined && line.stateTaxRate === undefined && line.localTaxRate === undefined
          ? roundMoney(taxableBase * lineRate)
          : roundMoney(stTax + locTax);
        stateTaxTotal = roundMoney(stateTaxTotal + (line.stateTaxRate === undefined && line.taxRate !== undefined ? lineTax : stTax));
        localTaxTotal = roundMoney(localTaxTotal + (line.localTaxRate === undefined && line.taxRate !== undefined ? 0 : locTax));
        peppolCat = lineTax > 0 ? 'S' : 'Z';
      }
    } else if (tc === 'US_USE_TAX' || (direction === 'AP' && line.selfAssessUseTax === true)) {
      // Vendor billed $0 tax; company self-assesses Consumer Use Tax without paying it to vendor
      stateRate = line.stateTaxRate !== undefined ? Number(line.stateTaxRate) : Number(effectivePolicy.stateRate || 0);
      localRate = line.localTaxRate !== undefined ? Number(line.localTaxRate) : Number(effectivePolicy.localRateDefault || 0);
      lineRate = (line.taxRate !== undefined && Number(line.taxRate) > 0) ? Number(line.taxRate) : (stateRate + localRate);
      lineUseTax = roundMoney(lineSub * lineRate);
      useTaxAccruedAmount = roundMoney(useTaxAccruedAmount + lineUseTax);
      lineTax = 0;
      peppolCat = 'O';
    } else if (tc === 'US_NT' || tc === 'N-T') {
      peppolCat = 'O';
    } else {
      // Standard taxable tangible/digital line
      const explicitRate = (line.taxRate !== undefined && line.taxRate !== null && Number(line.taxRate) > 0)
        ? Number(line.taxRate)
        : null;
      stateRate = line.stateTaxRate !== undefined ? Number(line.stateTaxRate) : Number(effectivePolicy.stateRate || 0);
      localRate = line.localTaxRate !== undefined ? Number(line.localTaxRate) : Number(effectivePolicy.localRateDefault || 0);
      lineRate = explicitRate !== null ? explicitRate : (stateRate + localRate);
      const stTax = roundMoney(lineSub * stateRate);
      const locTax = roundMoney(lineSub * localRate);
      lineTax = explicitRate !== null && line.stateTaxRate === undefined && line.localTaxRate === undefined
        ? roundMoney(lineSub * lineRate)
        : roundMoney(stTax + locTax);
      stateTaxTotal = roundMoney(stateTaxTotal + (line.stateTaxRate === undefined && explicitRate !== null ? lineTax : stTax));
      localTaxTotal = roundMoney(localTaxTotal + (line.localTaxRate === undefined && explicitRate !== null ? 0 : locTax));
      peppolCat = lineTax > 0 ? 'S' : 'Z';
    }

    const lineIncl = roundMoney(lineSub + lineTax);
    subtotalExclTax = roundMoney(subtotalExclTax + lineSub);
    totalTaxAmount = roundMoney(totalTaxAmount + lineTax);

    return {
      ...line,
      lineNumber: Number(line.lineNumber || idx + 1),
      taxCode: tc,
      itemType,
      serviceMonths,
      taxableFraction,
      jurisdictionState: taxState,
      taxRate: Number(lineRate || 0),
      stateTaxRate: stateRate,
      localTaxRate: localRate,
      lineSubtotalExclTax: lineSub,
      lineTaxAmount: lineTax,
      lineUseTaxAccrued: lineUseTax,
      lineTotalInclTax: lineIncl,
      peppolTaxCategory: peppolCat
    };
  });

  const totalInclTax = roundMoney(subtotalExclTax + totalTaxAmount);

  // IRS Section 3406 Backup Withholding (24%) on AP vendor payments missing verified TIN >= $600
  let withholdingTaxRate = 0;
  let withholdingTaxAmount = 0;
  if (direction === 'AP') {
    const thresholdUsd = Number(entityProfile.form1099ThresholdUsd ?? 600);
    const hasValidSupplierEin = isValidUsEin(seller.taxId || seller.ein);
    const exemptCode = String(
      supplierMeta.w9ExemptPayeeCode ||
      supplierMeta.withholdingExemptionReason ||
      seller.withholdingExemptionReason ||
      ''
    ).trim().toUpperCase();
    const is1099Applicable = Boolean(
      supplierMeta.is1099Vendor !== false &&
      (!exemptCode || exemptCode === 'NONE') &&
      totalInclTax >= thresholdUsd
    );
    if (is1099Applicable && !hasValidSupplierEin) {
      withholdingTaxRate = Number(entityProfile.backupWithholdingRate ?? 0.24);
      withholdingTaxAmount = roundMoney(subtotalExclTax * withholdingTaxRate);
      warnings.push({
        code: 'IRS_3406_BACKUP_WITHHOLDING_24',
        message: `Supplier missing valid IRS EIN/TIN (W-9) on invoice >= $${thresholdUsd}; applied ${(withholdingTaxRate * 100).toFixed(0)}% Federal Backup Withholding.`
      });
    }
  }

  const netPayableAmount = roundMoney(totalInclTax - withholdingTaxAmount);
  const saasSchedule = saasDeferredTotal > 0
    ? buildAsc606Schedule({
        totalAmount: saasDeferredTotal,
        startDate: input.issueDate || new Date().toISOString().slice(0, 10),
        serviceMonths: saasMaxMonths
      })
    : null;

  return {
    valid: errors.length === 0,
    countryCode: 'US',
    errors,
    warnings,
    documentCategory: requestedCategory,
    peppolDocTypeCode: docTypeCode,
    jurisdictionSummary: {
      sourcingRule,
      originState,
      destinationState: destState,
      taxingState: taxState,
      exemptionCertNumber: certNumber,
      stateTaxTotal,
      localTaxTotal,
      exemptResaleTotal,
      saasTaxableBaseTotal,
      useTaxAccruedAmount
    },
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    stateTaxTotal,
    localTaxTotal,
    useTaxAccruedAmount,
    withholdingTaxRate,
    withholdingTaxAmount,
    netPayableAmount,
    saasSchedule,
    lines: evaluatedLines
  };
}

function generateDbnaUblXml({ invoice = {}, entity = {} }) {
  const seller = invoice.sellerSnapshot || entity || {};
  const buyer = invoice.buyerSnapshot || {};
  const linesXml = (Array.isArray(invoice.lines) ? invoice.lines : []).map((l, idx) => `
  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${escapeXml(l.unitCode || 'EA')}">${Number(l.quantity || 1)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(l.lineSubtotalExclTax || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Description>${escapeXml(l.description || 'Item')}</cbc:Description>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${escapeXml(l.peppolTaxCategory || 'S')}</cbc:ID>
        <cbc:Percent>${(Number(l.taxRate || 0) * 100).toFixed(3)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>US-SALES-TAX</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(l.unitPriceExclTax || 0).toFixed(2)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`).join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.3</cbc:UBLVersionID>
  <cbc:CustomizationID>urn:dbna.us:ubl-2.3:invoice</cbc:CustomizationID>
  <cbc:ProfileID>urn:dbna.us:billing:01</cbc:ProfileID>
  <cbc:ID>${escapeXml(invoice.invoiceNumber || '')}</cbc:ID>
  <cbc:IssueDate>${escapeXml(invoice.issueDate || '')}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${escapeXml(invoice.peppolDocTypeCode || '380')}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${escapeXml(invoice.currency || 'USD')}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cbc:EndpointID schemeID="0208">${escapeXml(seller.einvoiceEndpointId || seller.taxId || entity.taxId || '')}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${escapeXml(seller.legalName || entity.legalName || '')}</cbc:Name></cac:PartyName>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(formatUsEin(seller.taxId || entity.taxId || ''))}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>US-EIN</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cbc:EndpointID schemeID="0208">${escapeXml(buyer.einvoiceEndpointId || buyer.taxId || '')}</cbc:EndpointID>
      <cac:PartyName><cbc:Name>${escapeXml(buyer.legalName || '')}</cbc:Name></cac:PartyName>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(invoice.totalTaxAmount || 0).toFixed(2)}</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(invoice.subtotalExclTax || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(invoice.subtotalExclTax || 0).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(invoice.totalInclTax || 0).toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${escapeXml(invoice.currency || 'USD')}">${Number(invoice.netPayableAmount ?? invoice.totalInclTax ?? 0).toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${linesXml}
</Invoice>`;

  const sha256Hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');
  return { xml, sha256Hash, standard: 'DBNA-UBL-2.3' };
}

function evaluateUsPayRun(payload = {}) {
  const SS_WAGE_CAP = 176100;
  const FUTA_WAGE_CAP = 7000;
  const ADD_MEDICARE_THRESHOLD = 200000;
  const paymentDate = String(payload.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const lines = (Array.isArray(payload.lines) ? payload.lines : []).map(l => {
    const gross = roundMoney(l.grossSalaryWages || 0);
    const overtime = roundMoney(l.overtimeAmount || 0);
    const totalGross = roundMoney(gross + overtime);
    const ytdBefore = roundMoney(l.ytdGrossWagesBefore || 0);

    const ssEligible = Math.max(0, Math.min(totalGross, SS_WAGE_CAP - ytdBefore));
    const futaEligible = Math.max(0, Math.min(totalGross, FUTA_WAGE_CAP - ytdBefore));
    const addMedicareEligible = Math.max(0, (ytdBefore + totalGross) - Math.max(ytdBefore, ADD_MEDICARE_THRESHOLD));

    const employeeSs = roundMoney(ssEligible * 0.062);
    const employeeMed = roundMoney(totalGross * 0.0145 + addMedicareEligible * 0.009);
    const fitWithholding = roundMoney(
      l.federalWithholding !== undefined
        ? Number(l.federalWithholding)
        : (l.incomeTaxWithheld !== undefined ? Number(l.incomeTaxWithheld) : totalGross * Number(l.fitRate ?? 0.15))
    );
    const employerFica = roundMoney(ssEligible * 0.062 + totalGross * 0.0145);
    const employerFuta = roundMoney(futaEligible * Number(l.futaRate ?? 0.006));
    const totalEmployeeWithheld = roundMoney(fitWithholding + employeeSs + employeeMed);
    const totalEmployerTaxes = roundMoney(employerFica + employerFuta);

    return {
      employeeId: String(l.employeeId || crypto.randomUUID()),
      grossSalaryWages: gross,
      overtimeAmount: overtime,
      allowancesBreakdown: l.allowancesBreakdown || {},
      salarySacrificeSuper: Number(l.retirement401k || 0),
      paygWithholding: totalEmployeeWithheld,
      fitWithholding,
      employeeSocialSecurity: employeeSs,
      employeeMedicare: employeeMed,
      qualifyingEarnings: totalGross,
      sgRate: 0.0765,
      superannuationLiability: totalEmployerTaxes, // Employer FICA + FUTA liability
      employerFica,
      employerFuta,
      superFundUsi: 'IRS-941',
      superMemberNumber: l.ssnLast4 || 'XXXX'
    };
  });

  return {
    payPeriodStart: String(payload.payPeriodStart || paymentDate),
    payPeriodEnd: String(payload.payPeriodEnd || paymentDate),
    paymentDate,
    superDueDate: paymentDate,
    totalGrossWages: roundMoney(lines.reduce((s, l) => s + l.grossSalaryWages + l.overtimeAmount, 0)),
    totalPaygWithholding: roundMoney(lines.reduce((s, l) => s + l.paygWithholding, 0)),
    totalSuperannuation: roundMoney(lines.reduce((s, l) => s + l.superannuationLiability, 0)),
    lines
  };
}

function validateAndSignUsPosReceipt({ receipt = {}, prevHash = '0'.repeat(64), entityId = '', sequenceNumber = 1 }) {
  const maskedPan = receipt.maskedCardPan == null ? '' : String(receipt.maskedCardPan).trim();
  // FACTA 15 U.S.C. § 1681c(g): never print/store > last 4 digits of payment card or expiration date
  if (receipt.cardExpiryDate || receipt.cardExpiration) {
    const err = new Error('US FACTA Violation (15 U.S.C. § 1681c(g)): POS receipts must never print or store card expiration dates.');
    err.statusCode = 400;
    err.code = 'FACTA_EXPIRY_FORBIDDEN';
    throw err;
  }
  const digitsOnly = maskedPan.replace(/[\s-]/g, '');
  if (/^\d{5,}$/.test(digitsOnly) || /(?:\d[\s-]?){7,}/.test(maskedPan.replace(/\*+/g, ''))) {
    const err = new Error('US FACTA Violation (15 U.S.C. § 1681c(g)): Card PAN must be truncated to at most the last 4 digits (e.g. ****1234).');
    err.statusCode = 400;
    err.code = 'FACTA_UNMASKED_PAN';
    throw err;
  }

  const subtotalExclTax = roundMoney(receipt.subtotalExclTax || 0);
  const totalTaxAmount = roundMoney(receipt.totalTaxAmount || 0);
  const totalInclTax = roundMoney(receipt.totalInclTax ?? (subtotalExclTax + totalTaxAmount));
  if (receipt.totalTaxAmount === undefined && receipt.taxBreakdown === undefined) {
    const err = new Error('US POS Sales Tax Compliance: Separate sales tax line itemization is required.');
    err.statusCode = 400;
    err.code = 'MISSING_SALES_TAX_BREAKDOWN';
    throw err;
  }

  const normalizedLast4 = maskedPan ? `****${maskedPan.replace(/\D/g, '').slice(-4)}` : '';
  const terminalId = String(receipt.terminalId || 'POS-01').trim();
  const receiptNumber = String(receipt.receiptNumber || `US-${terminalId}-${String(sequenceNumber).padStart(6, '0')}`);
  const issuedAt = String(receipt.issuedAt || new Date().toISOString());

  const canonical = {
    entityId,
    countryCode: 'US',
    fiscalRegime: 'US_ANTI_ZAPPER_FACTA',
    terminalId,
    sequenceNumber,
    receiptNumber,
    issuedAt,
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    maskedCardPan: normalizedLast4,
    prevReceiptHash: prevHash
  };
  const receiptHash = crypto
    .createHash('sha256')
    .update(`${prevHash}|${JSON.stringify(canonical)}`, 'utf8')
    .digest('hex');

  return {
    ...canonical,
    storeCode: String(receipt.storeCode || 'MAIN'),
    currency: String(receipt.currency || 'USD').toUpperCase(),
    paymentMethod: String(receipt.paymentMethod || 'CARD').toUpperCase(),
    taxBreakdown: Array.isArray(receipt.taxBreakdown) ? receipt.taxBreakdown : [{ jurisdiction: receipt.stateCode || 'US', amount: totalTaxAmount }],
    receiptHash,
    fiscalSignature: `ANTI-ZAPPER-SHA256:${receiptHash.slice(0, 24)}`,
    qrVerificationPayload: ''
  };
}

module.exports = {
  US_STATE_TAX_MATRIX,
  buildAsc606Schedule,
  evaluateUsPayRun,
  evaluateUsTaxRules,
  formatUsEin,
  generateDbnaUblXml,
  isValidUsEin,
  normalizeUsEin,
  validateAndSignUsPosReceipt
};
