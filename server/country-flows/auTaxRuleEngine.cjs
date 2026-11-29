/**
 * Australia (AU) Tax Rule Engine — ATO GST, Tax Invoice ($1,000 GSTR 2013/1),
 * RCTI, Adjustment Note, and 47% No-ABN Withholding.
 */

const AU_TAX_CODE_DEFAULTS = [
  {
    code: 'GST',
    name: 'GST Standard (10%)',
    taxType: 'OUTPUT_TAX',
    rate: 0.1,
    isRecoverable: true,
    peppolTaxCategory: 'S',
    saleGrossBox: 'G1',
    saleTaxBox: '1A',
    purchaseGrossBox: 'G11',
    purchaseTaxBox: '1B'
  },
  {
    code: 'CAP',
    name: 'Capital Purchases (10% GST)',
    taxType: 'INPUT_TAX',
    rate: 0.1,
    isRecoverable: true,
    peppolTaxCategory: 'S',
    saleGrossBox: null,
    saleTaxBox: null,
    purchaseGrossBox: 'G10',
    purchaseTaxBox: '1B'
  },
  {
    code: 'FRE',
    name: 'GST-Free Supplies (0%)',
    taxType: 'EXEMPT',
    rate: 0,
    isRecoverable: true,
    peppolTaxCategory: 'Z',
    saleGrossBox: 'G3',
    saleTaxBox: null,
    purchaseGrossBox: 'G11',
    purchaseTaxBox: null
  },
  {
    code: 'EXP',
    name: 'GST-Free Exports (0%)',
    taxType: 'EXEMPT',
    rate: 0,
    isRecoverable: true,
    peppolTaxCategory: 'Z',
    saleGrossBox: 'G2',
    saleTaxBox: null,
    purchaseGrossBox: null,
    purchaseTaxBox: null
  },
  {
    code: 'INP',
    name: 'Input Taxed Supplies (Non-recoverable)',
    taxType: 'INPUT_TAX',
    rate: 0,
    isRecoverable: false,
    peppolTaxCategory: 'E',
    saleGrossBox: 'G1',
    saleTaxBox: null,
    purchaseGrossBox: 'G11',
    purchaseTaxBox: null
  },
  {
    code: 'N-T',
    name: 'Not Reportable / Out of Scope',
    taxType: 'OUT_OF_SCOPE',
    rate: 0,
    isRecoverable: false,
    peppolTaxCategory: 'O',
    saleGrossBox: null,
    saleTaxBox: null,
    purchaseGrossBox: null,
    purchaseTaxBox: null
  }
];

function roundMoney(value) {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function normalizeAustralianABN(abn) {
  if (abn === undefined || abn === null) return '';
  return String(abn).replace(/\D/g, '');
}

function formatAustralianABN(abn) {
  const digits = normalizeAustralianABN(abn);
  if (digits.length !== 11) return digits;
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8, 11)}`;
}

/**
 * Official ATO 11-digit ABN checksum validation:
 * 1. Subtract 1 from the first (left-most) digit.
 * 2. Multiply each digit by weights [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19].
 * 3. Valid iff weighted sum % 89 === 0.
 */
function isValidAustralianABN(abn) {
  const digits = normalizeAustralianABN(abn);
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  let weightedSum = 0;
  for (let i = 0; i < 11; i++) {
    const n = Number(digits[i]);
    const adjusted = i === 0 ? n - 1 : n;
    weightedSum += adjusted * weights[i];
  }
  return weightedSum % 89 === 0;
}

/**
 * ASIC 9-digit Australian Company Number (ACN) checksum validation.
 */
function isValidAustralianACN(acn) {
  const digits = String(acn || '').replace(/\D/g, '');
  if (!/^\d{9}$/.test(digits)) return false;
  const weights = [8, 7, 6, 5, 4, 3, 2, 1];
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += Number(digits[i]) * weights[i];
  }
  const remainder = sum % 10;
  const checkDigit = (10 - remainder) % 10;
  return checkDigit === Number(digits[8]);
}

function evaluateAustralianTaxRules(input = {}) {
  const errors = [];
  const warnings = [];

  const direction = String(input.direction || 'AR').trim().toUpperCase() === 'AP' ? 'AP' : 'AR';
  const profile = input.entityTaxProfile || {};
  const isGstRegistered = Boolean(profile.isGstRegistered);
  const gstRate = profile.gstRate !== undefined ? Number(profile.gstRate) : 0.1;
  const noAbnRate = profile.noAbnWithholdingRate !== undefined ? Number(profile.noAbnWithholdingRate) : 0.47;
  const noAbnThreshold = profile.noAbnThresholdAud !== undefined ? Number(profile.noAbnThresholdAud) : 75.0;
  const buyerThreshold = profile.buyerInfoThresholdAud !== undefined ? Number(profile.buyerInfoThresholdAud) : 1000.0;
  const fxRate = input.fxRate !== undefined && Number(input.fxRate) > 0 ? Number(input.fxRate) : 1;

  const seller = input.seller || { address: { countryCode: 'AU' } };
  const buyer = input.buyer || { address: { countryCode: 'AU' } };
  const sellerCountry = String((seller.address && seller.address.countryCode) || 'AU').trim().toUpperCase();
  const buyerCountry = String((buyer.address && buyer.address.countryCode) || 'AU').trim().toUpperCase();

  // 1. Determine document category
  let documentCategory = input.requestedCategory || (isGstRegistered ? 'TAX_INVOICE' : 'REGULAR_INVOICE');

  if (documentCategory === 'ADJUSTMENT_NOTE') {
    if (!String(input.referenceInvoiceNumber || '').trim() && !String(input.referenceInvoiceId || '').trim()) {
      errors.push('Adjustment Note bắt buộc tham chiếu tới hóa đơn gốc (referenceInvoiceNumber).');
    }
    if (!String(input.adjustmentReason || '').trim()) {
      errors.push('Adjustment Note bắt buộc ghi rõ lý do điều chỉnh theo GSTR 2013/1.');
    }
  }

  if (documentCategory === 'RCTI') {
    if (!(input.supplierMeta && input.supplierMeta.rctiAgreementActive)) {
      errors.push('Không thể lập RCTI khi chưa có thỏa thuận RCTI hiệu lực với nhà cung cấp.');
    }
    if (!isGstRegistered) {
      errors.push('Chỉ doanh nghiệp đã đăng ký GST mới được phát hành RCTI.');
    }
    if (sellerCountry === 'AU' && !isValidAustralianABN(seller.abn)) {
      errors.push('Nhà cung cấp RCTI tại Úc bắt buộc có ABN hợp lệ.');
    }
  }

  if (!isGstRegistered && documentCategory === 'TAX_INVOICE') {
    errors.push("Đơn vị chưa đăng ký GST không được xuất 'Tax Invoice'. Hãy dùng 'REGULAR_INVOICE'.");
    documentCategory = 'REGULAR_INVOICE';
  }

  // 2. Validate own-entity ABN depending on direction
  // AR: seller is our legal entity. AP: buyer is our legal entity (unless RCTI, where buyer issues for seller).
  if (direction === 'AR' && sellerCountry === 'AU' && !isValidAustralianABN(seller.abn)) {
    errors.push('ABN của đơn vị bán hàng (Australia) không hợp lệ hoặc bị thiếu.');
  }
  if (direction === 'AP' && buyerCountry === 'AU' && !isValidAustralianABN(buyer.abn)) {
    errors.push('ABN của đơn vị mua hàng (Australia) không hợp lệ hoặc bị thiếu.');
  }

  // 3. Compute line totals
  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (!rawLines.length) {
    errors.push('Hóa đơn bắt buộc có ít nhất 1 dòng hàng hóa/dịch vụ.');
  }

  let rawSubtotal = 0;
  let rawTaxTotal = 0;

  const computedLines = rawLines.map((line, idx) => {
    const lineNumber = Number(line.lineNumber || idx + 1);
    const quantity = Number(line.quantity || 0);
    const unitPriceExclTax = Number(line.unitPriceExclTax || 0);
    const discount = Number(line.discountExclTax || 0);
    const lineSubtotal = roundMoney(quantity * unitPriceExclTax - discount);

    const requestedRate = Number(line.taxRate || 0);
    const effectiveTaxRate = isGstRegistered ? requestedRate : 0;

    if (!isGstRegistered && requestedRate > 0) {
      errors.push(`Dòng #${lineNumber}: Đơn vị chưa đăng ký GST không được áp dụng thuế suất > 0 (${requestedRate}).`);
    }

    if (
      isGstRegistered &&
      line.peppolTaxCategory === 'S' &&
      Math.abs(effectiveTaxRate - gstRate) > 0.0001
    ) {
      warnings.push(
        `Dòng #${lineNumber}: Thuế suất (${effectiveTaxRate}) khác mức GST chuẩn (${gstRate}).`
      );
    }

    const lineTax = roundMoney(lineSubtotal * effectiveTaxRate);
    const lineTotalIncl = roundMoney(lineSubtotal + lineTax);

    rawSubtotal = roundMoney(rawSubtotal + lineSubtotal);
    rawTaxTotal = roundMoney(rawTaxTotal + lineTax);

    return {
      ...line,
      lineNumber,
      unitCode: String(line.unitCode || 'EA').trim() || 'EA',
      taxRate: effectiveTaxRate,
      lineSubtotalExclTax: lineSubtotal,
      lineTaxAmount: lineTax,
      lineTotalInclTax: lineTotalIncl
    };
  });

  const subtotalExclTax = roundMoney(rawSubtotal);
  const totalTaxAmount = roundMoney(rawTaxTotal);
  const totalInclTax = roundMoney(subtotalExclTax + totalTaxAmount);

  const totalInclTaxAud = roundMoney(totalInclTax * fxRate);
  const subtotalExclTaxAud = roundMoney(subtotalExclTax * fxRate);

  // 4. GSTR 2013/1 $1,000 AUD buyer identity rule (for AR Tax Invoice)
  if (direction === 'AR' && documentCategory === 'TAX_INVOICE' && totalInclTaxAud >= buyerThreshold) {
    const hasBuyerName = Boolean(
      (buyer.legalName && String(buyer.legalName).trim()) ||
      (buyer.tradingName && String(buyer.tradingName).trim())
    );
    const hasValidBuyerAbn = isValidAustralianABN(buyer.abn);

    if (!hasBuyerName && !hasValidBuyerAbn) {
      errors.push(
        `Hóa đơn từ $${buyerThreshold} AUD trở lên bắt buộc có tên hoặc ABN hợp lệ của người mua (GSTR 2013/1).`
      );
    }
  }

  if (direction === 'AR' && documentCategory === 'TAX_INVOICE' && totalInclTaxAud < 82.5 && totalInclTaxAud > 0) {
    warnings.push(
      'Giá trị hóa đơn dưới $82.50 AUD (gồm GST): người mua không bắt buộc phải có Tax Invoice để khấu trừ GST (trừ khi yêu cầu).'
    );
  }

  // 5. 47% No-ABN Withholding on AP invoices when Australian supplier lacks a valid ABN and exemption
  let withholdingTaxRate = 0;
  let withholdingTaxAmount = 0;

  if (direction === 'AP' && buyerCountry === 'AU') {
    const supplierIsAu = sellerCountry === 'AU';
    const supplierAbnValid = isValidAustralianABN(seller.abn);
    const hasExemption = Boolean(input.supplierMeta && input.supplierMeta.noAbnExemptionReason);

    if (
      supplierIsAu &&
      !supplierAbnValid &&
      !hasExemption &&
      subtotalExclTaxAud > noAbnThreshold
    ) {
      withholdingTaxRate = noAbnRate;
      withholdingTaxAmount = roundMoney(totalInclTax * withholdingTaxRate);
      warnings.push(
        `Nhà cung cấp thiếu ABN hợp lệ cho giao dịch trên $${noAbnThreshold} AUD: tự động áp dụng khấu trừ ${
          Math.round(noAbnRate * 100)
        }% (${withholdingTaxAmount} ${input.currency || 'AUD'}) để báo cáo chỉ tiêu W3 trên BAS.`
      );
    }
  }

  const netPayableAmount = roundMoney(totalInclTax - withholdingTaxAmount);

  // 6. Peppol UNCL1001 Document Type Code
  let peppolDocTypeCode = '380';
  if (documentCategory === 'ADJUSTMENT_NOTE') {
    peppolDocTypeCode = input.adjustmentDirection === 'DEBIT' ? '383' : '381';
  } else if (documentCategory === 'RCTI') {
    peppolDocTypeCode = '389';
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    documentCategory,
    peppolDocTypeCode,
    subtotalExclTax,
    totalTaxAmount,
    totalInclTax,
    withholdingTaxRate,
    withholdingTaxAmount,
    netPayableAmount,
    lines: computedLines
  };
}

module.exports = {
  AU_TAX_CODE_DEFAULTS,
  evaluateAustralianTaxRules,
  formatAustralianABN,
  isValidAustralianABN,
  isValidAustralianACN,
  normalizeAustralianABN,
  roundMoney
};
