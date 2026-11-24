/**
 * =============================================================================
 * ENTERPRISE TAX MANAGEMENT ENGINE (THUẾ GTGT, TNDN, TNCN & HĐĐT TT80)
 * Tham chiếu thiết kế: minh-quang-enterprise/src/tax/taxService.js
 * Quản lý:
 * 1. Danh mục Tiểu mục nộp Ngân sách Nhà nước (Kho bạc TT 324/2016 & TT 80)
 * 2. Tờ khai thuế GTGT Mẫu 01/GTGT, Thuế TNDN tạm nộp, Thuế TNCN Mẫu 05/KK
 * 3. Giấy nộp tiền vào Ngân sách Nhà nước (Tax Payments)
 * 4. Tính toán bóc tách thuế GTGT Bán ra (0%, 5%, 8%, 10%, KCT) & Mua vào
 * 5. Tra cứu MST doanh nghiệp thực tế từ CSDL Partners & VatInvoices
 * =============================================================================
 */

const TAX_ROLES_ = ['admin', 'superadmin', 'manager', 'accounting', 'accountant'];

function taxHeaderMap_(headers) {
  const map = {};
  (headers || []).forEach((header, index) => {
    const key = String(header || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (key) map[key] = index;
  });
  return map;
}

function taxColumnIndex_(headerMap, names) {
  for (let i = 0; i < names.length; i++) {
    const key = String(names[i]).toLowerCase().replace(/[\s_-]+/g, '');
    if (Object.prototype.hasOwnProperty.call(headerMap, key)) return headerMap[key];
  }
  return -1;
}

function taxWriteRecordByHeader_(sheet, record, requiredColumns, existingRow) {
  const data = sheet.getDataRange().getValues();
  const headers = data[0] || [];
  const headerMap = taxHeaderMap_(headers);
  const missing = requiredColumns.filter(function(name) {
    return taxColumnIndex_(headerMap, [name]) < 0;
  });
  if (missing.length) {
    return taxReportError_('SCHEMA_MISMATCH', sheet.getName() + ' thiếu cột bắt buộc: ' + missing.join(', ') + '.');
  }

  const row = existingRow > 0
    ? (data[existingRow - 1] || []).slice(0, headers.length)
    : Array(headers.length).fill('');
  while (row.length < headers.length) row.push('');
  Object.keys(record).forEach(function(name) {
    const column = taxColumnIndex_(headerMap, [name]);
    if (column >= 0) row[column] = record[name];
  });

  if (existingRow > 0) {
    sheet.getRange(existingRow, 1, 1, headers.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }
  return { success: true };
}

function taxDateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return String(value.getFullYear()) + '-' + String(value.getMonth() + 1).padStart(2, '0') + '-' + String(value.getDate()).padStart(2, '0');
  }
  const text = String(value || '').trim();
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (match) return match[1] + '-' + String(match[2]).padStart(2, '0') + '-' + String(match[3]).padStart(2, '0');
  match = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (match) return match[3] + '-' + String(match[2]).padStart(2, '0') + '-' + String(match[1]).padStart(2, '0');
  const parsed = new Date(text);
  if (isNaN(parsed.getTime())) return '';
  return String(parsed.getFullYear()) + '-' + String(parsed.getMonth() + 1).padStart(2, '0') + '-' + String(parsed.getDate()).padStart(2, '0');
}

function taxMatchesPeriod_(dateValue, period, year) {
  const dateKey = taxDateKey_(dateValue);
  if (!dateKey) return false;
  const dateYear = Number(dateKey.slice(0, 4));
  const month = Number(dateKey.slice(5, 7));
  if (dateYear !== Number(year)) return false;
  const normalized = String(period || 'ALL').trim().toUpperCase().replace(/^\d{4}[-/]|[-/]\d{4}$/g, '');
  if (!normalized || normalized === 'ALL' || normalized === 'YEAR') return true;
  const quarter = normalized.match(/^Q([1-4])$/);
  if (quarter) return Math.floor((month - 1) / 3) + 1 === Number(quarter[1]);
  const monthNumber = Number(normalized);
  return Number.isInteger(monthNumber) && monthNumber >= 1 && monthNumber <= 12 && month === monthNumber;
}

function taxNormalizeRate_(value) {
  const text = String(value === undefined || value === null ? '' : value).trim().toUpperCase();
  if (text === 'KCT' || text.indexOf('KHONG CHIU') !== -1 || text.indexOf('KHÔNG CHỊU') !== -1) return 'KCT';
  const normalized = text.replace('%', '').replace(',', '.');
  const numeric = Number(normalized);
  if (numeric === 0 || text === '0.00') return '0%';
  if (numeric === 0.05 || numeric === 5) return '5%';
  if (numeric === 0.08 || numeric === 8) return '8%';
  if (numeric === 0.1 || numeric === 10) return '10%';
  return '';
}

function taxParseVatBreakdown_(value) {
  if (!value) return null;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(parsed) || !parsed.length) return null;
    return parsed.map(function(part) {
      return {
        rate: taxNormalizeRate_(part.taxRate),
        subtotal: Number(part.subtotal),
        taxAmount: Number(part.taxAmount)
      };
    }).filter(function(part) {
      return Boolean(part.rate) && isFinite(part.subtotal) && part.subtotal >= 0 &&
        isFinite(part.taxAmount) && part.taxAmount >= 0;
    });
  } catch (e) {
    return null;
  }
}

function taxIsExcludedStatus_(value) {
  const status = String(value || '').trim().toUpperCase();
  return ['DRAFT', 'PENDING', 'VOID', 'CANCEL', 'CANCELLED', 'CANCELED', 'REJECTED', 'FAILED'].indexOf(status) !== -1;
}

function taxReportError_(code, message) {
  return { success: false, code: code, message: message, data: null };
}

function taxReadPurchaseInvoices_(spreadsheet, period, year) {
  const sheet = spreadsheet.getSheetByName('PurchaseOrders');
  if (!sheet) return taxReportError_('SOURCE_MISSING', 'Không tìm thấy bảng đơn mua hàng (PurchaseOrders).');
  if (sheet.getLastRow() < 1) return taxReportError_('SCHEMA_MISMATCH', 'Bảng PurchaseOrders chưa có hàng tiêu đề.');
  const rows = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(rows[0]);
  const columns = {
    number: taxColumnIndex_(headers, ['InvoiceNumber']),
    series: taxColumnIndex_(headers, ['InvoiceSeries']),
    date: taxColumnIndex_(headers, ['InvoiceDate']),
    vendor: taxColumnIndex_(headers, ['VendorName']),
    taxCode: taxColumnIndex_(headers, ['VendorTaxId']),
    subtotal: taxColumnIndex_(headers, ['Subtotal']),
    tax: taxColumnIndex_(headers, ['TotalVat']),
    total: taxColumnIndex_(headers, ['GrandTotal']),
    status: taxColumnIndex_(headers, ['Status']),
    providerStatus: taxColumnIndex_(headers, ['InvoiceProviderStatus'])
  };
  const required = ['number', 'series', 'date', 'vendor', 'subtotal', 'tax', 'total', 'status'];
  const missing = required.filter(function(key) { return columns[key] < 0; });
  if (missing.length) {
    return taxReportError_('SCHEMA_MISMATCH', 'PurchaseOrders thiếu cột hóa đơn mua vào bắt buộc: ' + missing.join(', ') + '.');
  }

  const classificationMap = {};
  const classificationSheet = spreadsheet.getSheetByName('VatInputClassifications');
  if (classificationSheet && classificationSheet.getLastRow() >= 2) {
    const classificationData = classificationSheet.getDataRange().getValues();
    const classificationHeaders = taxHeaderMap_(classificationData[0]);
    const classificationColumns = {
      number: taxColumnIndex_(classificationHeaders, ['InvoiceNumber']),
      rate: taxColumnIndex_(classificationHeaders, ['TaxRate']),
      taxAmount: taxColumnIndex_(classificationHeaders, ['TaxAmount']),
      deductible: taxColumnIndex_(classificationHeaders, ['DeductibleTaxAmount']),
      deductibleStatus: taxColumnIndex_(classificationHeaders, ['DeductibleStatus']),
      reconciled: taxColumnIndex_(classificationHeaders, ['Reconciled'])
    };
    if (classificationColumns.number >= 0) {
      for (let c = 1; c < classificationData.length; c++) {
        const invoiceNumber = String(classificationData[c][classificationColumns.number] || '').trim();
        if (!invoiceNumber) continue;
        classificationMap[invoiceNumber] = {
          rate: classificationColumns.rate >= 0 ? taxNormalizeRate_(classificationData[c][classificationColumns.rate]) : '',
          sourceTaxAmount: classificationColumns.taxAmount >= 0 ? Number(classificationData[c][classificationColumns.taxAmount]) : null,
          deductibleTaxAmount: classificationColumns.deductible >= 0 ? Number(classificationData[c][classificationColumns.deductible]) : null,
          status: classificationColumns.deductibleStatus >= 0 ? String(classificationData[c][classificationColumns.deductibleStatus] || '').trim().toUpperCase() : '',
          reconciled: classificationColumns.reconciled >= 0
            ? ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(String(classificationData[c][classificationColumns.reconciled] || '').trim().toUpperCase())
            : false
        };
      }
    }
  }

  const invoices = [];
  let unclassifiedCount = 0;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const number = String(row[columns.number] || '').trim();
    if (!number || taxIsExcludedStatus_(row[columns.status])) continue;
    if (!taxMatchesPeriod_(row[columns.date], period, year)) {
      if (!taxDateKey_(row[columns.date])) {
        return taxReportError_('INVALID_SOURCE_DATA', 'PurchaseOrders có ngày hóa đơn không hợp lệ tại dòng ' + (i + 1) + '.');
      }
      continue;
    }

    const subtotal = Number(row[columns.subtotal]);
    const taxAmount = Number(row[columns.tax]);
    const grandTotal = Number(row[columns.total]);
    if (!isFinite(subtotal) || !isFinite(taxAmount) || !isFinite(grandTotal)) {
      return taxReportError_('INVALID_SOURCE_DATA', 'PurchaseOrders có giá trị hóa đơn không hợp lệ tại dòng ' + (i + 1) + '.');
    }
    const classification = classificationMap[number];
    const classified = Boolean(
      classification &&
      classification.reconciled &&
      classification.rate &&
      ['DEDUCTIBLE', 'NON_DEDUCTIBLE', 'NOT_DEDUCTIBLE', 'KHONG_KHAU_TRU', 'KHÔNG KHẤU TRỪ'].includes(classification.status)
    );
    const providerStatus = columns.providerStatus >= 0
      ? String(row[columns.providerStatus] || '').trim().toUpperCase()
      : '';
    const providerIssued = ['ISSUED', 'SIGNED', 'COMPLETED', 'ĐÃ XUẤT', 'ĐÃ PHÁT HÀNH'].includes(providerStatus);
    if (!classified || !providerIssued) unclassifiedCount++;
    var deductibleTaxAmount = classified && classification.status === 'DEDUCTIBLE'
      ? (Number.isFinite(classification.deductibleTaxAmount) ? classification.deductibleTaxAmount : null)
      : 0;
    if (classified && classification.status === 'DEDUCTIBLE' && !Number.isFinite(deductibleTaxAmount)) {
      unclassifiedCount++;
    }
    const normalizedStatus = classification ? classification.status : 'UNCLASSIFIED';
    invoices.push({
      id: i,
      series: columns.series >= 0 ? String(row[columns.series] || '').trim() : '',
      number: number,
      date: taxDateKey_(row[columns.date]),
      buyer: String(row[columns.vendor] || '').trim(),
      taxCode: columns.taxCode >= 0 ? String(row[columns.taxCode] || '').trim() : '',
      subtotal: subtotal,
      rate: classified ? classification.rate : '',
      taxAmount: taxAmount,
      deductibleTaxAmount: deductibleTaxAmount,
      classificationStatus: classified ? normalizedStatus : 'UNCLASSIFIED',
      classificationReconciled: classified,
      providerStatus: providerIssued ? providerStatus : 'UNVERIFIED',
      grandTotal: grandTotal,
      status: String(row[columns.status] || '').trim()
    });
  }
  return {
    success: true,
    data: invoices,
    source: 'PurchaseOrders',
    completeness: unclassifiedCount === 0 ? 'READY' : 'INCOMPLETE',
    unclassifiedCount: unclassifiedCount,
    missingRequirements: unclassifiedCount > 0
      ? [unclassifiedCount + ' hóa đơn mua vào chưa có phân loại VAT đầu vào đã đối soát.']
      : []
  };
}

function taxRequireAccountingRole_(actor) {
  const role = String(actor && actor.role || '').toLowerCase();
  if (!['admin', 'superadmin', 'accounting', 'accountant', 'manager'].includes(role)) {
    return taxReportError_('FORBIDDEN', 'Chỉ kế toán hoặc quản trị viên mới được phân loại VAT đầu vào.');
  }
  return null;
}

function taxSaveVatInputClassification(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token);
    const forbidden = taxRequireAccountingRole_(actor);
    if (forbidden) return forbidden;
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_CLASSIFICATION: Dữ liệu phân loại VAT đầu vào không hợp lệ.');
    const invoiceNumber = String(payload.invoiceNumber || '').trim();
    const status = String(payload.deductibleStatus || '').trim().toUpperCase();
    const taxRate = taxNormalizeRate_(payload.taxRate);
    const taxAmount = Number(payload.taxAmount);
    const deductibleTaxAmount = Number(payload.deductibleTaxAmount);
    if (!invoiceNumber || !['DEDUCTIBLE', 'NOT_DEDUCTIBLE', 'NON_DEDUCTIBLE', 'KHÔNG KHẤU TRỪ'].includes(status) ||
        !taxRate || !isFinite(taxAmount) || taxAmount < 0 ||
        !isFinite(deductibleTaxAmount) || deductibleTaxAmount < 0 ||
        (status === 'DEDUCTIBLE' && deductibleTaxAmount > taxAmount) ||
        (status !== 'DEDUCTIBLE' && deductibleTaxAmount !== 0)) {
      throw new Error('INVALID_VAT_INPUT_CLASSIFICATION: Thiếu số hóa đơn, thuế suất, trạng thái khấu trừ hoặc số tiền.');
    }
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName('VatInputClassifications');
    if (!sheet) throw new Error('SOURCE_MISSING: VatInputClassifications chưa được khởi tạo.');
    if (typeof LockService !== 'undefined') {
      if (typeof LockService !== 'undefined') {
        lock = LockService.getScriptLock();
        lock.waitLock(10000);
      }
    }
    const now = new Date();
    const reconciled = payload.reconciled === true;
    const row = [
      String(payload.purchaseOrderId || '').trim(), invoiceNumber,
      String(payload.invoiceSeries || '').trim(), taxDateKey_(payload.invoiceDate),
      String(payload.vendorTaxId || '').trim(), String(payload.supplierName || '').trim(),
      Number(payload.subtotal) || 0, taxRate, taxAmount,
      status === 'DEDUCTIBLE' ? deductibleTaxAmount : 0, status,
      String(payload.nonDeductibleReason || '').trim(),
      String(payload.debitAccount || '').trim(), String(payload.creditAccount || '').trim(),
      reconciled, reconciled ? actor.username : '', reconciled ? now : '',
      actor.username, now
    ];
    const values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    let found = -1;
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][1] || '').trim() === invoiceNumber) { found = i + 2; break; }
    }
    if (found > 0) sheet.getRange(found, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return {
      success: true,
      code: reconciled ? 'OK' : 'CLASSIFICATION_DRAFT',
      message: reconciled ? 'Đã lưu và đối soát phân loại VAT đầu vào.' : 'Đã lưu phân loại VAT đầu vào ở trạng thái nháp.',
      data: { invoiceNumber: invoiceNumber, reconciled: reconciled }
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_(String(e && e.message || '').startsWith('SOURCE_MISSING') ? 'SOURCE_MISSING' : 'VAT_INPUT_CLASSIFICATION_ERROR',
      String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxSaveVatCarryForward(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token);
    const forbidden = taxRequireAccountingRole_(actor);
    if (forbidden) return forbidden;
    const fiscalYear = Number(payload && payload.fiscalYear);
    const period = String(payload && payload.period || '').trim().toUpperCase();
    const branch = String(payload && payload.branch || 'ALL').trim();
    const closingCredit = accountingSafeNumberForTax_(payload && payload.closingCredit);
    const closingDebit = accountingSafeNumberForTax_(payload && payload.closingDebit);
    if (!fiscalYear || !period || closingCredit < 0 || closingDebit < 0 || (closingCredit > 0 && closingDebit > 0)) {
      throw new Error('INVALID_VAT_CARRY_FORWARD: Kỳ, năm, chi nhánh hoặc số dư chuyển kỳ không hợp lệ.');
    }
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName('VatCarryForwardBalances');
    if (!sheet) throw new Error('SOURCE_MISSING: VatCarryForwardBalances chưa được khởi tạo.');
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    const now = new Date();
    const reconciled = payload.reconciled === true;
    const row = [
      fiscalYear, period, branch, 'VAT', 0, 0,
      accountingSafeNumberForTax_(payload.assessedAmount),
      accountingSafeNumberForTax_(payload.paidAmount),
      closingCredit, closingDebit, reconciled,
      String(payload.sourceReference || '').trim(),
      reconciled ? actor.username : '', reconciled ? now : '',
      actor.username, now
    ];
    const values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    let found = -1;
    for (let i = 0; i < values.length; i++) {
      if (Number(values[i][0]) === fiscalYear &&
          String(values[i][1] || '').trim().toUpperCase() === period &&
          String(values[i][2] || '').trim().toUpperCase() === branch.toUpperCase()) {
        found = i + 2;
        break;
      }
    }
    if (found > 0) sheet.getRange(found, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return {
      success: true,
      code: reconciled ? 'OK' : 'CARRY_FORWARD_DRAFT',
      message: reconciled ? 'Đã lưu số VAT chuyển kỳ đã đối soát.' : 'Đã lưu số VAT chuyển kỳ ở trạng thái nháp.',
      data: { fiscalYear: fiscalYear, period: period, branch: branch }
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_(String(e && e.message || '').startsWith('SOURCE_MISSING') ? 'SOURCE_MISSING' : 'VAT_CARRY_FORWARD_ERROR',
      String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingSafeNumberForTax_(value) {
  if (typeof value === 'number') return isFinite(value) ? value : 0;
  const cleaned = String(value == null ? '' : value).replace(/[^\d.-]/g, '');
  const parsed = parseFloat(cleaned);
  return isFinite(parsed) ? parsed : 0;
}

// Danh mục Tiểu mục nộp Ngân sách Nhà nước chuẩn Kho bạc (TT 324/2016/TT-BTC, TT 80/2021/TT-BTC, NĐ 123/2020, Luật Thuế GTGT 48/2024/QH15)
const TAX_TREASURY_ITEMS_ = [
  { code: '1701', name: 'Thuế GTGT hàng SXKD trong nước', type: 'GTGT', chapter: '754', accountCode: '33311', legalBasis: 'Luật Thuế GTGT 48/2024/QH15 & TT 80/2021/TT-BTC' },
  { code: '1702', name: 'Thuế GTGT hàng nhập khẩu', type: 'GTGT', chapter: '754', accountCode: '33312', legalBasis: 'Luật Thuế GTGT 48/2024/QH15 & TT 324/2016/TT-BTC' },
  { code: '1052', name: 'Thuế TNDN từ hoạt động SXKD', type: 'TNDN', chapter: '754', accountCode: '3334', legalBasis: 'Luật Thuế TNDN & NĐ 91/2022/NĐ-CP' },
  { code: '1053', name: 'Thuế TNDN từ chuyển nhượng BĐS', type: 'TNDN', chapter: '754', accountCode: '3334', legalBasis: 'TT 80/2021/TT-BTC & TT 324/2016/TT-BTC' },
  { code: '1001', name: 'Thuế TNCN từ tiền lương, tiền công', type: 'TNCN', chapter: '754', accountCode: '3335', legalBasis: 'Luật Thuế TNCN & TT 111/2013/TT-BTC' },
  { code: '1003', name: 'Thuế TNCN từ đầu tư vốn, chuyển nhượng', type: 'TNCN', chapter: '754', accountCode: '3335', legalBasis: 'Luật Thuế TNCN & TT 324/2016/TT-BTC' },
  { code: '1004', name: 'Thuế TNCN từ hoạt động kinh doanh cá nhân', type: 'TNCN', chapter: '754', accountCode: '3335', legalBasis: 'TT 40/2021/TT-BTC & TT 324/2016/TT-BTC' },
  { code: '2862', name: 'Lệ phí Môn bài bậc 1 (Vốn > 10 tỷ - 3.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 3000000, accountCode: '33382', legalBasis: 'NĐ 139/2016/NĐ-CP & NĐ 22/2020/NĐ-CP' },
  { code: '2863', name: 'Lệ phí Môn bài bậc 2 (Vốn <= 10 tỷ - 2.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 2000000, accountCode: '33382', legalBasis: 'NĐ 139/2016/NĐ-CP & NĐ 22/2020/NĐ-CP' },
  { code: '2864', name: 'Lệ phí Môn bài chi nhánh, VPĐD (1.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 1000000, accountCode: '33382', legalBasis: 'NĐ 139/2016/NĐ-CP & NĐ 22/2020/NĐ-CP' },
  { code: '1751', name: 'Thuế Tiêu thụ đặc biệt hàng trong nước', type: 'TTDB', chapter: '754', accountCode: '3332', legalBasis: 'Luật Thuế TTĐB & TT 324/2016/TT-BTC' },
  { code: '1752', name: 'Thuế Tiêu thụ đặc biệt hàng nhập khẩu', type: 'TTDB', chapter: '754', accountCode: '3332', legalBasis: 'Luật Thuế TTĐB & TT 324/2016/TT-BTC' },
  { code: '1801', name: 'Thuế Xuất khẩu', type: 'XNK', chapter: '754', accountCode: '3333', legalBasis: 'Luật Thuế XK, NK 107/2016/QH13' },
  { code: '1901', name: 'Thuế Nhập khẩu', type: 'XNK', chapter: '754', accountCode: '3333', legalBasis: 'Luật Thuế XK, NK 107/2016/QH13' },
  { code: '1551', name: 'Thuế Tài nguyên', type: 'TAI_NGUYEN', chapter: '754', accountCode: '3336', legalBasis: 'Luật Thuế Tài nguyên & TT 152/2015/TT-BTC' },
  { code: '1601', name: 'Thuế sử dụng đất phi nông nghiệp', type: 'DAT_DAI', chapter: '754', accountCode: '3337', legalBasis: 'Luật Thuế SDĐPNN & TT 153/2011/TT-BTC' },
  { code: '1351', name: 'Tiền thuê đất, thuê mặt nước', type: 'DAT_DAI', chapter: '754', accountCode: '3337', legalBasis: 'NĐ 103/2024/NĐ-CP' },
  { code: '2001', name: 'Thuế Bảo vệ môi trường', type: 'BVMT', chapter: '754', accountCode: '33381', legalBasis: 'Luật Thuế BVMT 57/2010/QH12' },
  { code: '2601', name: 'Phí, lệ phí và các khoản phải nộp khác', type: 'PHI_LE_PHI', chapter: '754', accountCode: '3339', legalBasis: 'Luật Phí và Lệ phí 97/2015/QH13' },
  { code: '4944', name: 'Tiền chậm nộp thuế GTGT', type: 'TIEN_PHAT', chapter: '754', accountCode: '3339', legalBasis: 'Luật Quản lý thuế 38/2019/QH14' },
  { code: '4918', name: 'Tiền chậm nộp thuế TNDN', type: 'TIEN_PHAT', chapter: '754', accountCode: '3339', legalBasis: 'Luật Quản lý thuế 38/2019/QH14' },
  { code: '4917', name: 'Tiền chậm nộp thuế TNCN', type: 'TIEN_PHAT', chapter: '754', accountCode: '3339', legalBasis: 'Luật Quản lý thuế 38/2019/QH14' }
];

// Bảng thuế, phí, lệ phí & trích nộp theo chuẩn pháp luật Việt Nam hiện hành & Hệ thống tài khoản (TT99/TT200/TT133)
const VN_TAX_SCHEDULE_PRESET_ = [
  { taxCode: 'VAT-KCT', taxGroup: 'VAT_RATE', taxName: 'Không chịu thuế GTGT (KCT)', englishName: 'VAT Exempt', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: 'KCT', legalBasis: 'Điều 5 Luật Thuế GTGT 48/2024/QH15', description: 'Hàng hóa, dịch vụ thuộc đối tượng không chịu thuế GTGT', status: 'Đang sử dụng' },
  { taxCode: 'VAT-0', taxGroup: 'VAT_RATE', taxName: 'Thuế GTGT 0% (Xuất khẩu)', englishName: 'Zero-Rated VAT 0%', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '0%', legalBasis: 'Điều 9 Luật Thuế GTGT 48/2024/QH15', description: 'Hàng hóa, dịch vụ xuất khẩu và vận tải quốc tế', status: 'Đang sử dụng' },
  { taxCode: 'VAT-5', taxGroup: 'VAT_RATE', taxName: 'Thuế GTGT 5%', englishName: 'Reduced VAT 5%', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '5%', legalBasis: 'Điều 9 Luật Thuế GTGT 48/2024/QH15', description: 'Nước sạch, phân bón, thiết bị y tế, sản phẩm nông nghiệp', status: 'Đang sử dụng' },
  { taxCode: 'VAT-8', taxGroup: 'VAT_RATE', taxName: 'Thuế GTGT 8% (Nghị định giảm thuế)', englishName: 'Preferential VAT 8%', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '8%', legalBasis: 'Nghị quyết Quốc hội & Nghị định giảm thuế GTGT hiện hành', description: 'Nhóm hàng hóa, dịch vụ áp dụng mức giảm 2% từ 10% xuống 8%', status: 'Đang sử dụng' },
  { taxCode: 'VAT-10', taxGroup: 'VAT_RATE', taxName: 'Thuế GTGT 10% (Phổ thông)', englishName: 'Standard VAT 10%', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '10%', legalBasis: 'Điều 9 Luật Thuế GTGT 48/2024/QH15 & TT 80/2021/TT-BTC', description: 'Thuế suất phổ thông cho hàng hóa, dịch vụ chịu thuế GTGT', status: 'Đang sử dụng' },
  { taxCode: 'TK-133', taxGroup: 'VAT_INPUT', taxName: 'Thuế GTGT được khấu trừ', englishName: 'VAT deductible', accountCode: '133', accountNature: 'Dư Nợ', treasuryItemCode: '', chapterCode: '', defaultRate: '0%-10%', legalBasis: 'Luật Thuế GTGT & TT99/TT200/TT133', description: 'Tài khoản tổng hợp thuế GTGT đầu vào được khấu trừ', status: 'Đang sử dụng' },
  { taxCode: 'TK-1331', taxGroup: 'VAT_INPUT', taxName: 'Thuế GTGT được khấu trừ của hàng hóa, dịch vụ', englishName: 'VAT deductible - goods and services', accountCode: '1331', accountNature: 'Dư Nợ', treasuryItemCode: '', chapterCode: '', defaultRate: '0%-10%', legalBasis: 'TT 80/2021/TT-BTC & NĐ 123/2020/NĐ-CP', description: 'Thuế GTGT đầu vào của hàng hóa, nguyên vật liệu, dịch vụ mua vào', status: 'Đang sử dụng' },
  { taxCode: 'TK-1332', taxGroup: 'VAT_INPUT', taxName: 'Thuế GTGT được khấu trừ của TSCĐ', englishName: 'VAT deductible - fixed assets', accountCode: '1332', accountNature: 'Dư Nợ', treasuryItemCode: '', chapterCode: '', defaultRate: '8%-10%', legalBasis: 'TT 80/2021/TT-BTC & TT99/TT200/TT133', description: 'Thuế GTGT đầu vào của tài sản cố định mua sắm, đầu tư', status: 'Đang sử dụng' },
  { taxCode: 'TK-333', taxGroup: 'STATE_TAX', taxName: 'Thuế và các khoản phải nộp Nhà nước', englishName: 'Taxes and payable to state budget', accountCode: '333', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '754', defaultRate: '', legalBasis: 'Luật Quản lý thuế 38/2019/QH14 & TT 80/2021/TT-BTC', description: 'Tài khoản tổng hợp nghĩa vụ thuế, phí, lệ phí nộp NSNN', status: 'Đang sử dụng' },
  { taxCode: 'TK-3331', taxGroup: 'VAT_OUTPUT', taxName: 'Thuế giá trị gia tăng phải nộp', englishName: 'Value Added Tax payables', accountCode: '3331', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '0%-10%', legalBasis: 'Luật Thuế GTGT 48/2024/QH15 & TT 80/2021/TT-BTC', description: 'Thuế GTGT phải nộp Ngân sách Nhà nước', status: 'Đang sử dụng' },
  { taxCode: 'TK-33311', taxGroup: 'VAT_OUTPUT', taxName: 'Thuế GTGT đầu ra', englishName: 'VAT output', accountCode: '33311', accountNature: 'Lưỡng tính', treasuryItemCode: '1701', chapterCode: '754', defaultRate: '8% / 10%', legalBasis: 'NĐ 123/2020/NĐ-CP & TT 78/2021/TT-BTC & TT 80/2021', description: 'Thuế GTGT đầu ra phát sinh khi bán hàng hóa, cung cấp dịch vụ', status: 'Đang sử dụng' },
  { taxCode: 'TK-33312', taxGroup: 'VAT_IMPORT', taxName: 'Thuế GTGT hàng nhập khẩu', englishName: 'VAT on imported goods', accountCode: '33312', accountNature: 'Lưỡng tính', treasuryItemCode: '1702', chapterCode: '754', defaultRate: '8% / 10%', legalBasis: 'Luật Thuế GTGT & TT 324/2016/TT-BTC', description: 'Thuế GTGT phải nộp khâu nhập khẩu theo tờ khai hải quan', status: 'Đang sử dụng' },
  { taxCode: 'TK-3332', taxGroup: 'EXCISE_TAX', taxName: 'Thuế tiêu thụ đặc biệt', englishName: 'Special consumption tax', accountCode: '3332', accountNature: 'Lưỡng tính', treasuryItemCode: '1751', chapterCode: '754', defaultRate: 'Biểu TTĐB', legalBasis: 'Luật Thuế TTĐB & TT 195/2015/TT-BTC', description: 'Thuế TTĐB đối với hàng hóa, dịch vụ chịu thuế đặc biệt (rượu, bia, thuốc lá...)', status: 'Đang sử dụng' },
  { taxCode: 'TK-3333', taxGroup: 'CUSTOMS_TAX', taxName: 'Thuế xuất, nhập khẩu', englishName: 'Import & export duties', accountCode: '3333', accountNature: 'Lưỡng tính', treasuryItemCode: '1901', chapterCode: '754', defaultRate: 'Biểu XNK', legalBasis: 'Luật Thuế XK, NK 107/2016/QH13 & NĐ 26/2023/NĐ-CP', description: 'Thuế xuất khẩu, thuế nhập khẩu theo biểu thuế hải quan', status: 'Đang sử dụng' },
  { taxCode: 'TK-3334', taxGroup: 'CIT', taxName: 'Thuế thu nhập doanh nghiệp', englishName: 'Company income tax', accountCode: '3334', accountNature: 'Lưỡng tính', treasuryItemCode: '1052', chapterCode: '754', defaultRate: '20%', legalBasis: 'Luật Thuế TNDN & NĐ 91/2022/NĐ-CP & TT 80/2021', description: 'Thuế TNDN tạm nộp hàng quý (tối thiểu 80%) và quyết toán Mẫu 03/TNDN', status: 'Đang sử dụng' },
  { taxCode: 'TK-3335', taxGroup: 'PIT', taxName: 'Thuế thu nhập cá nhân', englishName: 'Personal income tax', accountCode: '3335', accountNature: 'Lưỡng tính', treasuryItemCode: '1001', chapterCode: '754', defaultRate: '5%-35% / 10%', legalBasis: 'Luật Thuế TNCN & TT 111/2013/TT-BTC & NQ 954/2020', description: 'Thuế TNCN khấu trừ tại nguồn từ tiền lương, tiền công (Mẫu 05/KK-TNCN)', status: 'Đang sử dụng' },
  { taxCode: 'TK-3336', taxGroup: 'RESOURCE_TAX', taxName: 'Thuế tài nguyên', englishName: 'Natural resource tax', accountCode: '3336', accountNature: 'Lưỡng tính', treasuryItemCode: '1551', chapterCode: '754', defaultRate: 'Biểu TN', legalBasis: 'Luật Thuế Tài nguyên & TT 152/2015/TT-BTC', description: 'Thuế khai thác tài nguyên thiên nhiên, nước, khoáng sản', status: 'Đang sử dụng' },
  { taxCode: 'TK-3337', taxGroup: 'LAND_TAX', taxName: 'Thuế nhà đất, tiền thuê đất', englishName: 'Land & housing tax, land rental charges', accountCode: '3337', accountNature: 'Lưỡng tính', treasuryItemCode: '1351', chapterCode: '754', defaultRate: 'Theo TB thuế', legalBasis: 'Luật Thuế SDĐPNN & NĐ 103/2024/NĐ-CP', description: 'Thuế sử dụng đất phi nông nghiệp, tiền thuê đất, thuê mặt nước', status: 'Đang sử dụng' },
  { taxCode: 'TK-3338', taxGroup: 'OTHER_TAX', taxName: 'Thuế bảo vệ môi trường và các loại thuế khác', englishName: 'Tax environment protection tax and other taxes', accountCode: '3338', accountNature: 'Lưỡng tính', treasuryItemCode: '2001', chapterCode: '754', defaultRate: 'Theo biểu', legalBasis: 'Luật Thuế BVMT & NĐ 139/2016/NĐ-CP', description: 'Tài khoản tổng hợp thuế BVMT và các loại thuế khác', status: 'Đang sử dụng' },
  { taxCode: 'TK-33381', taxGroup: 'ENV_TAX', taxName: 'Thuế bảo vệ môi trường', englishName: 'Environment protection tax', accountCode: '33381', accountNature: 'Lưỡng tính', treasuryItemCode: '2001', chapterCode: '754', defaultRate: 'Mức tuyệt đối', legalBasis: 'Luật Thuế BVMT 57/2010/QH12 & NQ UBTVQH', description: 'Thuế BVMT đối với xăng dầu, túi ni lông, hóa chất hạn chế', status: 'Đang sử dụng' },
  { taxCode: 'TK-33382', taxGroup: 'LICENSE_FEE', taxName: 'Các loại thuế khác & Lệ phí Môn bài', englishName: 'Other taxes & Business License Fee', accountCode: '33382', accountNature: 'Lưỡng tính', treasuryItemCode: '2862', chapterCode: '754', defaultRate: '1tr-3tr/năm', legalBasis: 'NĐ 139/2016/NĐ-CP & NĐ 22/2020/NĐ-CP', description: 'Lệ phí môn bài (Bậc 1: 3tr, Bậc 2: 2tr, Chi nhánh: 1tr) & thuế khác', status: 'Đang sử dụng' },
  { taxCode: 'TK-3339', taxGroup: 'FEES_CHARGES', taxName: 'Phí, lệ phí và các khoản phải nộp khác', englishName: 'Fee & charge & other payables', accountCode: '3339', accountNature: 'Lưỡng tính', treasuryItemCode: '2601', chapterCode: '754', defaultRate: '0.03%/ngày', legalBasis: 'Luật Phí & Lệ phí 97/2015/QH13 & Luật QLT 38/2019', description: 'Phí, lệ phí nộp NSNN, tiền chậm nộp thuế (0.03%/ngày) & phạt hành chính', status: 'Đang sử dụng' },
  { taxCode: 'TK-3382', taxGroup: 'PAYROLL_FEE', taxName: 'Kinh phí công đoàn (2%)', englishName: 'Trade Union fees', accountCode: '3382', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '', defaultRate: '2%', legalBasis: 'Luật Công đoàn & NĐ 191/2013/NĐ-CP', description: 'Kinh phí công đoàn doanh nghiệp đóng trên quỹ lương làm căn cứ BHXH', status: 'Đang sử dụng' },
  { taxCode: 'TK-3383', taxGroup: 'PAYROLL_FEE', taxName: 'Bảo hiểm xã hội (BHXH)', englishName: 'Social insurance', accountCode: '3383', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '', defaultRate: 'DN 17.5% / NLĐ 8%', legalBasis: 'Luật BHXH 41/2024/QH15 & NĐ 58/2020/NĐ-CP', description: 'Trích nộp BHXH bắt buộc (bao gồm BHTNLĐ-BNN 0.5%)', status: 'Đang sử dụng' },
  { taxCode: 'TK-3384', taxGroup: 'PAYROLL_FEE', taxName: 'Bảo hiểm y tế (BHYT)', englishName: 'Health insurance', accountCode: '3384', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '', defaultRate: 'DN 3% / NLĐ 1.5%', legalBasis: 'Luật BHYT sửa đổi 51/2024/QH15', description: 'Trích nộp Bảo hiểm y tế bắt buộc theo tỷ lệ quy định', status: 'Đang sử dụng' },
  { taxCode: 'TK-3385', taxGroup: 'PAYROLL_FEE', taxName: 'Bảo hiểm thất nghiệp (BHTN - TT133)', englishName: 'Unemployment insurance', accountCode: '3385', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '', defaultRate: 'DN 1% / NLĐ 1%', legalBasis: 'Luật Việc làm & TT 133/2016/TT-BTC', description: 'Trích nộp Bảo hiểm thất nghiệp (TT 133 dùng TK 3385, TT 200/99 dùng TK 3386)', status: 'Đang sử dụng' },
  { taxCode: 'TK-3386', taxGroup: 'PAYROLL_FEE', taxName: 'Bảo hiểm thất nghiệp (BHTN - TT99/TT200)', englishName: 'Unemployment insurance (TT99/TT200)', accountCode: '3386', accountNature: 'Lưỡng tính', treasuryItemCode: '', chapterCode: '', defaultRate: 'DN 1% / NLĐ 1%', legalBasis: 'Luật Việc làm & TT 99/2025/TT-BTC / TT 200/2014', description: 'Trích nộp Bảo hiểm thất nghiệp theo chế độ doanh nghiệp lớn TT99/TT200', status: 'Đang sử dụng' },
  { taxCode: 'TK-821', taxGroup: 'CIT_EXPENSE', taxName: 'Chi phí thuế thu nhập doanh nghiệp', englishName: 'Business income tax charge', accountCode: '821', accountNature: 'Lưỡng tính', treasuryItemCode: '1052', chapterCode: '754', defaultRate: '20%', legalBasis: 'TT 99/2025/TT-BTC & TT 200/2014 & TT 133/2016', description: 'Ghi nhận chi phí thuế TNDN hiện hành (8211) và thuế TNDN hoãn lại (8212)', status: 'Đang sử dụng' }
];

// Hệ thống tài khoản chuẩn Việt Nam (137 TK theo bảng DANH SÁCH HỆ THỐNG TÀI KHOẢN + mở rộng TT99/TT200)
// Tuple format: [code, name, nature, englishName, description, standardsCsv]
const VN_CHART_OF_ACCOUNTS_TUPLES_ = [
  ['111', 'Tiền mặt', 'Dư Nợ', 'Cash in hand', '', 'ALL'],
  ['1111', 'Tiền Việt Nam', 'Dư Nợ', 'Vietnam dong', '', 'ALL'],
  ['1112', 'Ngoại tệ', 'Dư Nợ', 'Foreign currency', '', 'ALL'],
  ['1113', 'Vàng tiền tệ', 'Dư Nợ', 'Monetary gold', '', 'TT99,TT200'],
  ['112', 'Tiền gửi Ngân hàng', 'Dư Nợ', 'Cash in bank', '', 'ALL'],
  ['1121', 'Tiền Việt Nam', 'Dư Nợ', 'Vietnam dong', '', 'ALL'],
  ['1122', 'Ngoại tệ', 'Dư Nợ', 'Foreign currency', '', 'ALL'],
  ['1123', 'Vàng tiền tệ', 'Dư Nợ', 'Monetary gold', '', 'TT99,TT200'],
  ['121', 'Chứng khoán kinh doanh', 'Dư Nợ', 'Trading securities', '', 'ALL'],
  ['128', 'Đầu tư nắm giữ đến ngày đáo hạn', 'Dư Nợ', 'Held to maturity investment', '', 'ALL'],
  ['1281', 'Tiền gửi có kỳ hạn', 'Dư Nợ', 'Term deposits', '', 'ALL'],
  ['1288', 'Các khoản đầu tư khác nắm giữ đến ngày đáo hạn', 'Dư Nợ', 'Other held to maturity investments', '', 'ALL'],
  ['131', 'Phải thu của khách hàng', 'Lưỡng tính', 'Receivable from customers', '', 'ALL'],
  ['133', 'Thuế GTGT được khấu trừ', 'Dư Nợ', 'VAT deductible', '', 'ALL'],
  ['1331', 'Thuế GTGT được khấu trừ của hàng hóa, dịch vụ', 'Dư Nợ', 'VAT deductible - goods and services', '', 'ALL'],
  ['1332', 'Thuế GTGT được khấu trừ của TSCĐ', 'Dư Nợ', 'VAT deductible - fixed assets', '', 'ALL'],
  ['136', 'Phải thu nội bộ', 'Dư Nợ', 'Internal receivables', '', 'ALL'],
  ['1361', 'Vốn kinh doanh ở đơn vị trực thuộc', 'Dư Nợ', 'Investment in equity of subsidiaries', '', 'ALL'],
  ['1368', 'Phải thu nội bộ khác', 'Dư Nợ', 'Other internal receivables', '', 'ALL'],
  ['138', 'Phải thu khác', 'Lưỡng tính', 'Other receivable', '', 'ALL'],
  ['1381', 'Tài sản thiếu chờ xử lý', 'Dư Nợ', 'Shortage of assets awaiting resolution', '', 'ALL'],
  ['1386', 'Cầm cố, thế chấp, ký quỹ, ký cược', 'Dư Nợ', 'Deposits, mortgages and collateral', '', 'ALL'],
  ['1388', 'Phải thu khác', 'Lưỡng tính', 'Other receivable', '', 'ALL'],
  ['141', 'Tạm ứng', 'Dư Nợ', 'Advances', '', 'ALL'],
  ['151', 'Hàng mua đang đi đường', 'Dư Nợ', 'Goods in transit', '', 'ALL'],
  ['152', 'Nguyên liệu, vật liệu', 'Dư Nợ', 'Raw materials', '', 'ALL'],
  ['153', 'Công cụ, dụng cụ', 'Dư Nợ', 'Tools and equipments', '', 'ALL'],
  ['154', 'Chi phí sản xuất, kinh doanh dở dang', 'Dư Nợ', 'Work in progress', '', 'ALL'],
  ['155', 'Thành phẩm', 'Dư Nợ', 'Finished goods', '', 'ALL'],
  ['156', 'Hàng hóa', 'Dư Nợ', 'Goods', '', 'ALL'],
  ['1561', 'Giá mua hàng hóa', 'Dư Nợ', 'Purchase cost of goods', '', 'TT99,TT200'],
  ['1562', 'Chi phí thu mua hàng hóa', 'Dư Nợ', 'Purchasing overheads', '', 'TT99,TT200'],
  ['157', 'Hàng gửi đi bán', 'Dư Nợ', 'Goods on consignment', '', 'ALL'],
  ['211', 'Tài sản cố định', 'Dư Nợ', 'Tangible fixed assets', '', 'ALL'],
  ['2111', 'TSCĐ hữu hình', 'Dư Nợ', 'House, building', '', 'ALL'],
  ['21111', 'Nhà cửa, vật kiến trúc', 'Dư Nợ', 'House, building', '', 'ALL'],
  ['21112', 'Máy móc, thiết bị', 'Dư Nợ', 'Equipment & machinery', '', 'ALL'],
  ['21113', 'Phương tiện vận tải, truyền dẫn', 'Dư Nợ', 'Means of transport, conveyance equipment', '', 'ALL'],
  ['21114', 'Thiết bị, dụng cụ quản lý', 'Dư Nợ', 'Management equipment and instruments', '', 'ALL'],
  ['21115', 'Cây lâu năm, súc vật làm việc và cho sản phẩm', 'Dư Nợ', 'Plants and livestock', '', 'ALL'],
  ['21116', 'Các TSCĐ là kết cấu hạ tầng, có giá trị lớn do Nhà nước ĐTXD từ NSNN giao cho các tổ chức kinh tế quản lý, khai thác, sử dụng', 'Dư Nợ', 'Fixed assets which are infrastructure funded from State Budget transferred to business entities', '', 'ALL'],
  ['21118', 'TSCĐ khác', 'Dư Nợ', 'Other tangible fixed assets', '', 'ALL'],
  ['2112', 'TSCĐ thuê tài chính', 'Dư Nợ', 'Financial leased fixed assets', '', 'ALL'],
  ['2113', 'TSCĐ vô hình', 'Dư Nợ', 'Intangible fixed assets', '', 'ALL'],
  ['21131', 'Quyền sử dụng đất', 'Dư Nợ', 'Right for land use', '', 'ALL'],
  ['21132', 'Quyền phát hành', 'Dư Nợ', 'Publishing rights', '', 'ALL'],
  ['21133', 'Bản quyền, bằng sáng chế', 'Dư Nợ', 'Copyright, patents', '', 'ALL'],
  ['21134', 'Nhãn hiệu hàng hóa', 'Dư Nợ', 'Trademark', '', 'ALL'],
  ['21135', 'Phần mềm máy vi tính', 'Dư Nợ', 'Software', '', 'ALL'],
  ['21136', 'Giấy phép và giấy phép nhượng quyền', 'Dư Nợ', 'License and right concession permits', '', 'ALL'],
  ['21138', 'TSCĐ vô hình khác', 'Dư Nợ', 'Other intangible fixed assets', '', 'ALL'],
  ['214', 'Hao mòn TSCĐ', 'Dư Có', 'Accumulated depreciation - fixed assets', '', 'ALL'],
  ['2141', 'Hao mòn TSCĐ hữu hình', 'Dư Có', 'Accumulated depreciation - tangible fixed assets', '', 'ALL'],
  ['2142', 'Hao mòn TSCĐ thuê tài chính', 'Dư Có', 'Accumulated depreciation - financial leasing fixed assets', '', 'ALL'],
  ['2143', 'Hao mòn TSCĐ vô hình', 'Dư Có', 'Accumulated depreciation - intangible fixed assets', '', 'ALL'],
  ['2147', 'Hao mòn bất động sản đầu tư', 'Dư Có', 'Accumulated depreciation - investment property', '', 'ALL'],
  ['217', 'Bất động sản đầu tư', 'Dư Nợ', 'Investment property', '', 'ALL'],
  ['228', 'Đầu tư góp vốn vào đơn vị khác', 'Dư Nợ', 'Equity investments in other entities', '', 'ALL'],
  ['2281', 'Đầu tư vào công ty liên doanh, liên kết', 'Dư Nợ', 'Investments in joint ventures and associates', '', 'ALL'],
  ['2288', 'Đầu tư khác', 'Dư Nợ', 'Other investments', '', 'ALL'],
  ['229', 'Dự phòng tổn thất tài sản', 'Dư Có', 'Provisions for impairment of assets', '', 'ALL'],
  ['2291', 'Dự phòng giảm giá chứng khoán kinh doanh', 'Dư Có', 'Provision for diminution in the value of trading securities', '', 'ALL'],
  ['2292', 'Dự phòng tổn thất đầu tư vào đơn vị khác', 'Dư Có', 'Provisions for impairment of investments in other entities', '', 'ALL'],
  ['2293', 'Dự phòng phải thu khó đòi', 'Dư Có', 'Provisions for doubtful debts', '', 'ALL'],
  ['2294', 'Dự phòng giảm giá hàng tồn kho', 'Dư Có', 'Provisions for inventories', '', 'ALL'],
  ['241', 'Xây dựng cơ bản dở dang', 'Dư Nợ', 'Construction in process', '', 'ALL'],
  ['2411', 'Mua sắm TSCĐ', 'Dư Nợ', 'Fixed assets purchases', '', 'ALL'],
  ['2412', 'Xây dựng cơ bản', 'Dư Nợ', 'Construction in process', '', 'ALL'],
  ['2413', 'Sửa chữa lớn TSCĐ', 'Dư Nợ', 'Major repair of fixed assets', '', 'ALL'],
  ['242', 'Chi phí trả trước', 'Dư Nợ', 'Prepaid expenses', '', 'ALL'],
  ['331', 'Phải trả cho người bán', 'Lưỡng tính', 'Payable to suppliers', '', 'ALL'],
  ['333', 'Thuế và các khoản phải nộp Nhà nước', 'Lưỡng tính', 'Taxes and payable to state budget', '', 'ALL'],
  ['3331', 'Thuế giá trị gia tăng phải nộp', 'Lưỡng tính', 'Value Added Tax payables', '', 'ALL'],
  ['33311', 'Thuế GTGT đầu ra', 'Lưỡng tính', 'VAT output', '', 'ALL'],
  ['33312', 'Thuế GTGT hàng nhập khẩu', 'Lưỡng tính', 'VAT on imported goods', '', 'ALL'],
  ['3332', 'Thuế tiêu thụ đặc biệt', 'Lưỡng tính', 'Special consumption tax', '', 'ALL'],
  ['3333', 'Thuế xuất, nhập khẩu', 'Lưỡng tính', 'Import & export duties', '', 'ALL'],
  ['3334', 'Thuế thu nhập doanh nghiệp', 'Lưỡng tính', 'Company income tax', '', 'ALL'],
  ['3335', 'Thuế thu nhập cá nhân', 'Lưỡng tính', 'Personal income tax', '', 'ALL'],
  ['3336', 'Thuế tài nguyên', 'Lưỡng tính', 'Natural resource tax', '', 'ALL'],
  ['3337', 'Thuế nhà đất, tiền thuê đất', 'Lưỡng tính', 'Land & housing tax, land rental charges', '', 'ALL'],
  ['3338', 'Thuế bảo vệ môi trường và các loại thuế khác', 'Lưỡng tính', 'Tax environment protection tax and other taxes', '', 'ALL'],
  ['33381', 'Thuế bảo vệ môi trường', 'Lưỡng tính', 'Environment protection tax', '', 'ALL'],
  ['33382', 'Các loại thuế khác', 'Lưỡng tính', 'Other taxes', '', 'ALL'],
  ['3339', 'Phí, lệ phí và các khoản phải nộp khác', 'Lưỡng tính', 'Fee & charge & other payables', '', 'ALL'],
  ['334', 'Phải trả người lao động', 'Dư Có', 'Payable to employees', '', 'ALL'],
  ['335', 'Chi phí phải trả', 'Dư Có', 'Payable expenses', '', 'ALL'],
  ['336', 'Phải trả nội bộ', 'Dư Có', 'Internal payables', '', 'ALL'],
  ['3361', 'Phải trả nội bộ về vốn kinh doanh', 'Dư Có', 'Internal payables for operating capital received', '', 'ALL'],
  ['3368', 'Phải trả nội bộ khác', 'Dư Có', 'Other internal payables', '', 'ALL'],
  ['338', 'Phải trả, phải nộp khác', 'Lưỡng tính', 'Other payable', '', 'ALL'],
  ['3381', 'Tài sản thừa chờ giải quyết', 'Lưỡng tính', 'Surplus assets awaiting for resolution', '', 'ALL'],
  ['3382', 'Kinh phí công đoàn', 'Lưỡng tính', 'Trade Union fees', '', 'ALL'],
  ['3383', 'Bảo hiểm xã hội', 'Lưỡng tính', 'Social insurance', '', 'ALL'],
  ['3384', 'Bảo hiểm y tế', 'Lưỡng tính', 'Health insurance', '', 'ALL'],
  ['3385', 'Bảo hiểm thất nghiệp', 'Lưỡng tính', 'Unemployment insurance', '', 'ALL'],
  ['3386', 'Bảo hiểm thất nghiệp (TT99/TT200)', 'Lưỡng tính', 'Unemployment insurance (TT99/TT200)', '', 'TT99,TT200'],
  ['3387', 'Doanh thu chưa thực hiện', 'Lưỡng tính', 'Unearned revenue', '', 'ALL'],
  ['3388', 'Phải trả, phải nộp khác', 'Lưỡng tính', 'Other payable', '', 'ALL'],
  ['341', 'Vay và nợ thuê tài chính', 'Dư Có', 'Borrowings and financial lease liabilities', '', 'ALL'],
  ['3411', 'Các khoản đi vay', 'Dư Có', 'Borrowings', '', 'ALL'],
  ['3412', 'Nợ thuê tài chính', 'Dư Có', 'Financial lease liabilities', '', 'ALL'],
  ['352', 'Dự phòng phải trả', 'Dư Có', 'Provisions for payables', '', 'ALL'],
  ['3521', 'Dự phòng bảo hành sản phẩm hàng hóa', 'Dư Có', 'Products warranty provisions', '', 'ALL'],
  ['3522', 'Dự phòng bảo hành công trình xây dựng', 'Dư Có', 'Construction warranty provisions', '', 'ALL'],
  ['3524', 'Dự phòng phải trả khác', 'Dư Có', 'Other payable provisions', '', 'ALL'],
  ['353', 'Quỹ khen thưởng, phúc lợi', 'Dư Có', 'Bonus and welfare funds', '', 'ALL'],
  ['3531', 'Quỹ khen thưởng', 'Dư Có', 'Bonus fund', '', 'ALL'],
  ['3532', 'Quỹ phúc lợi', 'Dư Có', 'Welfare fund', '', 'ALL'],
  ['3533', 'Quỹ phúc lợi đã hình thành TSCĐ', 'Dư Có', 'Welfare fund used to acquire fixed assets', '', 'ALL'],
  ['3534', 'Quỹ thưởng ban quản lý điều hành công ty', 'Dư Có', 'Management bonus fund', '', 'ALL'],
  ['356', 'Quỹ phát triển khoa học và công nghệ', 'Dư Có', 'Science and technology development fund', '', 'ALL'],
  ['3561', 'Quỹ phát triển khoa học công nghệ', 'Dư Có', 'Science and technology development fund', '', 'ALL'],
  ['3562', 'Quỹ phát triển khoa học công nghệ đã hình thành TSCĐ', 'Dư Có', 'Science and technology development fund used for fixed asset acquisition', '', 'ALL'],
  ['411', 'Vốn đầu tư của chủ sở hữu', 'Dư Có', 'Contributed legal capital', '', 'ALL'],
  ['4111', 'Vốn góp của chủ sở hữu', 'Dư Có', 'Contributed capital', '', 'ALL'],
  ['4112', 'Thặng dư vốn cổ phần', 'Dư Có', 'Share capital surplus', '', 'ALL'],
  ['4118', 'Vốn khác', 'Dư Có', 'Other capital', '', 'ALL'],
  ['413', 'Chênh lệch tỷ giá hối đoái', 'Lưỡng tính', 'Foreign exchange differences', '', 'ALL'],
  ['418', 'Các quỹ thuộc vốn chủ sở hữu', 'Dư Có', 'Other funds', '', 'ALL'],
  ['419', 'Cổ phiếu quỹ', 'Dư Nợ', 'Treasury shares', '', 'ALL'],
  ['421', 'Lợi nhuận sau thuế chưa phân phối', 'Lưỡng tính', 'Undistributed earnings', '', 'ALL'],
  ['4211', 'Lợi nhuận sau thuế chưa phân phối năm trước', 'Lưỡng tính', 'Previous year undistributed earnings', '', 'ALL'],
  ['4212', 'Lợi nhuận sau thuế chưa phân phối năm nay', 'Lưỡng tính', 'This year undistributed earnings', '', 'ALL'],
  ['511', 'Doanh thu bán hàng và cung cấp dịch vụ', 'Lưỡng tính', 'Revenue from sales of goods and provision of services', '', 'ALL'],
  ['5111', 'Doanh thu bán hàng hóa', 'Lưỡng tính', 'Revenue from sales of goods', '', 'ALL'],
  ['5112', 'Doanh thu bán thành phẩm', 'Lưỡng tính', 'Revenue from sales of finished goods', '', 'ALL'],
  ['5113', 'Doanh thu cung cấp dịch vụ', 'Lưỡng tính', 'Revenue from provision of services', '', 'ALL'],
  ['5118', 'Doanh thu khác', 'Lưỡng tính', 'Other revenues', '', 'ALL'],
  ['515', 'Doanh thu hoạt động tài chính', 'Lưỡng tính', 'Revenue from financial operations', '', 'ALL'],
  ['521', 'Các khoản giảm trừ doanh thu', 'Dư Nợ', 'Revenue deductions', '', 'TT99,TT200'],
  ['611', 'Mua hàng', 'Lưỡng tính', 'Cost of purchases', '', 'ALL'],
  ['621', 'Chi phí nguyên liệu, vật liệu trực tiếp', 'Dư Nợ', 'Direct raw materials cost', '', 'TT99,TT200'],
  ['622', 'Chi phí nhân công trực tiếp', 'Dư Nợ', 'Direct labor cost', '', 'TT99,TT200'],
  ['623', 'Chi phí sử dụng máy thi công', 'Dư Nợ', 'Construction machinery usage cost', '', 'TT99,TT200'],
  ['627', 'Chi phí sản xuất chung', 'Dư Nợ', 'Manufacturing overheads', '', 'TT99,TT200'],
  ['631', 'Giá thành sản xuất', 'Lưỡng tính', 'Cost of production', '', 'ALL'],
  ['632', 'Giá vốn hàng bán', 'Lưỡng tính', 'Cost of goods sold', '', 'ALL'],
  ['635', 'Chi phí tài chính', 'Lưỡng tính', 'Financial activities expenses', '', 'ALL'],
  ['641', 'Chi phí bán hàng', 'Dư Nợ', 'Selling expenses', '', 'TT99,TT200'],
  ['642', 'Chi phí quản lý kinh doanh', 'Lưỡng tính', 'Business management expenses', '', 'ALL'],
  ['6421', 'Chi phí bán hàng', 'Lưỡng tính', 'Selling expenses', '', 'ALL'],
  ['6422', 'Chi phí quản lý doanh nghiệp', 'Lưỡng tính', 'General & administrative expenses', '', 'ALL'],
  ['711', 'Thu nhập khác', 'Lưỡng tính', 'Other incomes', '', 'ALL'],
  ['811', 'Chi phí khác', 'Lưỡng tính', 'Other expenses', '', 'ALL'],
  ['821', 'Chi phí thuế thu nhập doanh nghiệp', 'Lưỡng tính', 'Business income tax charge', '', 'ALL'],
  ['8211', 'Chi phí thuế TNDN hiện hành', 'Lưỡng tính', 'Current corporate income tax expense', '', 'TT99,TT200'],
  ['8212', 'Chi phí thuế TNDN hoãn lại', 'Lưỡng tính', 'Deferred corporate income tax expense', '', 'TT99,TT200'],
  ['911', 'Xác định kết quả kinh doanh', 'Lưỡng tính', 'Evaluation of business results', '', 'ALL']
];

// Danh sách loại tiền chuẩn ISO 4217 theo bảng DANH SÁCH LOẠI TIỀN (VND & USD mặc định đang sử dụng tại VN)
// Tuple format: [code, name, exchangeRate, isFunctional, status]
const VN_CURRENCY_CATALOG_TUPLES_ = [
  ['VND', 'Việt Nam Đồng', 1, true, 'Đang sử dụng'],
  ['USD', 'Đô la Mỹ', 25400, false, 'Đang sử dụng'],
  ['EUR', 'Đồng tiền chung châu Âu', 27400, false, 'Ngừng sử dụng'],
  ['JPY', 'Yên Nhật', 165, false, 'Ngừng sử dụng'],
  ['AUD', 'Đô la Úc', 16500, false, 'Ngừng sử dụng'],
  ['CNY', 'Nhân dân tệ Trung Quốc', 3500, false, 'Ngừng sử dụng'],
  ['GBP', 'Bảng Anh', 32200, false, 'Ngừng sử dụng'],
  ['HKD', 'Đô la Hồng Kông', 3260, false, 'Ngừng sử dụng'],
  ['KHR', 'Riel Campuchia', 6.2, false, 'Ngừng sử dụng'],
  ['LAK', 'Kíp Lào', 1.15, false, 'Ngừng sử dụng'],
  ['SGD', 'Đô la Singapore', 18900, false, 'Ngừng sử dụng'],
  ['THB', 'Baht Thái', 730, false, 'Ngừng sử dụng'],
  ['UAH', 'Gríp-na Ucraine', 615, false, 'Ngừng sử dụng'],
  ['AOA', 'Angola Kwanza', 28, false, 'Ngừng sử dụng'],
  ['RUB', 'Rúp Nga', 260, false, 'Ngừng sử dụng'],
  ['LBP', 'Lebanese Pound', 0.28, false, 'Ngừng sử dụng'],
  ['MKD', 'Macedonian Denar', 445, false, 'Ngừng sử dụng'],
  ['AED', 'Dirham UAE', 6915, false, 'Ngừng sử dụng'],
  ['UGX', 'Ugandan Shilling', 6.8, false, 'Ngừng sử dụng'],
  ['NZD', 'Đô la New Zealand', 15100, false, 'Ngừng sử dụng'],
  ['XOF', 'CFA Franc BCEAO', 41.7, false, 'Ngừng sử dụng'],
  ['MYR', 'Ringgit Malaysia', 5700, false, 'Ngừng sử dụng'],
  ['TZS', 'Tanzanian Shilling', 9.5, false, 'Ngừng sử dụng'],
  ['RON', 'Romanian Leu', 5500, false, 'Ngừng sử dụng'],
  ['HRK', 'Croatian Kuna', 3630, false, 'Ngừng sử dụng'],
  ['LVL', 'Latvian Lats', 38900, false, 'Ngừng sử dụng'],
  ['KRW', 'Won Hàn Quốc', 18.2, false, 'Ngừng sử dụng'],
  ['CLF', 'Chilean Unit of Account (UF)', 990000, false, 'Ngừng sử dụng'],
  ['BGN', 'Bulgarian Lev', 14000, false, 'Ngừng sử dụng'],
  ['EGP', 'Bảng Ai Cập', 515, false, 'Ngừng sử dụng'],
  ['UYU', 'Uruguayan Peso', 610, false, 'Ngừng sử dụng'],
  ['NOK', 'Krone Na Uy', 2310, false, 'Ngừng sử dụng'],
  ['TND', 'Tunisian Dinar', 8100, false, 'Ngừng sử dụng'],
  ['SRD', 'Surinamese Dollar', 720, false, 'Ngừng sử dụng'],
  ['LYD', 'Libyan Dinar', 5200, false, 'Ngừng sử dụng'],
  ['BBD', 'Barbadian Dollar', 12700, false, 'Ngừng sử dụng'],
  ['DOP', 'Dominican Peso', 420, false, 'Ngừng sử dụng'],
  ['SAR', 'Saudi Riyal', 6770, false, 'Ngừng sử dụng'],
  ['DJF', 'Djiboutian Franc', 143, false, 'Ngừng sử dụng'],
  ['JEP', 'Jersey Pound', 32200, false, 'Ngừng sử dụng'],
  ['GGP', 'Guernsey Pound', 32200, false, 'Ngừng sử dụng'],
  ['IMP', 'Manx Pound', 32200, false, 'Ngừng sử dụng'],
  ['KZT', 'Kazakhstani Tenge', 52, false, 'Ngừng sử dụng'],
  ['TTD', 'Trinidad and Tobago Dollar', 3740, false, 'Ngừng sử dụng'],
  ['TOP', 'Tongan Paanga', 10700, false, 'Ngừng sử dụng'],
  ['HUF', 'Forint Hungary', 68, false, 'Ngừng sử dụng'],
  ['CUP', 'Cuban Peso', 1058, false, 'Ngừng sử dụng'],
  ['STD', 'Sao Tome and Principe Dobra', 1.1, false, 'Ngừng sử dụng'],
  ['XDR', 'Special Drawing Rights', 33500, false, 'Ngừng sử dụng'],
  ['BDT', 'Bangladeshi Taka', 212, false, 'Ngừng sử dụng'],
  ['GMD', 'Gambian Dalasi', 365, false, 'Ngừng sử dụng'],
  ['COP', 'Colombian Peso', 6.1, false, 'Ngừng sử dụng'],
  ['LRD', 'Liberian Dollar', 132, false, 'Ngừng sử dụng'],
  ['MYK', 'Malaysian Ringgit (Legacy)', 5700, false, 'Ngừng sử dụng'],
  ['MUR', 'Mauritian Rupee', 545, false, 'Ngừng sử dụng'],
  ['PEN', 'Peruvian Sol', 6750, false, 'Ngừng sử dụng'],
  ['FKP', 'Falkland Islands Pound', 32200, false, 'Ngừng sử dụng'],
  ['BND', 'Đô la Brunei', 18900, false, 'Ngừng sử dụng'],
  ['SVC', 'Salvadoran Colon', 2900, false, 'Ngừng sử dụng'],
  ['PYG', 'Paraguayan Guarani', 3.3, false, 'Ngừng sử dụng'],
  ['BIF', 'Burundian Franc', 8.7, false, 'Ngừng sử dụng'],
  ['MZN', 'Mozambican Metical', 397, false, 'Ngừng sử dụng'],
  ['BTN', 'Bhutanese Ngultrum', 300, false, 'Ngừng sử dụng'],
  ['SEK', 'Krona Thụy Điển', 2400, false, 'Ngừng sử dụng'],
  ['LKR', 'Sri Lankan Rupee', 85, false, 'Ngừng sử dụng'],
  ['XPF', 'CFP Franc', 230, false, 'Ngừng sử dụng'],
  ['GTQ', 'Guatemalan Quetzal', 3280, false, 'Ngừng sử dụng'],
  ['QAR', 'Qatari Rial', 6975, false, 'Ngừng sử dụng'],
  ['PKR', 'Pakistani Rupee', 91, false, 'Ngừng sử dụng'],
  ['IDR', 'Rupiah Indonesia', 1.62, false, 'Ngừng sử dụng'],
  ['IQD', 'Iraqi Dinar', 19.4, false, 'Ngừng sử dụng'],
  ['MMK', 'Kyat Myanmar', 12.1, false, 'Ngừng sử dụng'],
  ['YER', 'Yemeni Rial', 101, false, 'Ngừng sử dụng'],
  ['IRR', 'Iranian Rial', 0.6, false, 'Ngừng sử dụng'],
  ['SDG', 'Sudanese Pound', 42, false, 'Ngừng sử dụng'],
  ['BWP', 'Botswanan Pula', 1860, false, 'Ngừng sử dụng'],
  ['KMF', 'Comorian Franc', 55.6, false, 'Ngừng sử dụng'],
  ['ZMW', 'Zambian Kwacha', 960, false, 'Ngừng sử dụng'],
  ['MDL', 'Moldovan Leu', 1420, false, 'Ngừng sử dụng'],
  ['SLL', 'Sierra Leonean Leone', 1.12, false, 'Ngừng sử dụng'],
  ['MTL', 'Maltese Lira', 63800, false, 'Ngừng sử dụng'],
  ['ZAR', 'Rand Nam Phi', 1410, false, 'Ngừng sử dụng'],
  ['LTL', 'Lithuanian Litas', 7930, false, 'Ngừng sử dụng'],
  ['KPW', 'North Korean Won', 28.2, false, 'Ngừng sử dụng'],
  ['INR', 'Rupee Ấn Độ', 301, false, 'Ngừng sử dụng'],
  ['PHP', 'Peso Philippines', 435, false, 'Ngừng sử dụng'],
  ['PLN', 'Zloty Ba Lan', 6350, false, 'Ngừng sử dụng'],
  ['SHP', 'Saint Helena Pound', 32200, false, 'Ngừng sử dụng'],
  ['CZK', 'Koruna Séc', 1080, false, 'Ngừng sử dụng'],
  ['BHD', 'Bahraini Dinar', 67370, false, 'Ngừng sử dụng'],
  ['SCR', 'Seychellois Rupee', 1820, false, 'Ngừng sử dụng'],
  ['BMD', 'Bermudian Dollar', 25400, false, 'Ngừng sử dụng'],
  ['TRY', 'Lira Thổ Nhĩ Kỳ', 740, false, 'Ngừng sử dụng'],
  ['DJF', 'Djiboutian Franc', 143, false, 'Ngừng sử dụng'],
  ['ANG', 'Netherlands Antillean Guilder', 14180, false, 'Ngừng sử dụng'],
  ['MXN', 'Peso Mexico', 1260, false, 'Ngừng sử dụng'],
  ['AFN', 'Afghan Afghani', 365, false, 'Ngừng sử dụng'],
  ['ISK', 'Icelandic Krona', 183, false, 'Ngừng sử dụng'],
  ['DKK', 'Krone Đan Mạch', 3670, false, 'Ngừng sử dụng'],
  ['TMT', 'Turkmenistani Manat', 7250, false, 'Ngừng sử dụng'],
  ['GEL', 'Georgian Lari', 9250, false, 'Ngừng sử dụng'],
  ['AMD', 'Armenian Dram', 65, false, 'Ngừng sử dụng'],
  ['CDF', 'Congolese Franc', 8.9, false, 'Ngừng sử dụng'],
  ['PGK', 'Papua New Guinean Kina', 6400, false, 'Ngừng sử dụng'],
  ['BZD', 'Belize Dollar', 12700, false, 'Ngừng sử dụng'],
  ['DZD', 'Algerian Dinar', 189, false, 'Ngừng sử dụng'],
  ['GYD', 'Guyanese Dollar', 121, false, 'Ngừng sử dụng'],
  ['XAF', 'CFA Franc BEAC', 41.7, false, 'Ngừng sử dụng'],
  ['HNL', 'Honduran Lempira', 1010, false, 'Ngừng sử dụng'],
  ['RWF', 'Rwandan Franc', 18.7, false, 'Ngừng sử dụng'],
  ['ALL', 'Albanian Lek', 272, false, 'Ngừng sử dụng'],
  ['BRL', 'Real Brazil', 4400, false, 'Ngừng sử dụng'],
  ['AED', 'Dirham UAE', 6915, false, 'Ngừng sử dụng'],
  ['GIP', 'Gibraltar Pound', 32200, false, 'Ngừng sử dụng'],
  ['KES', 'Kenyan Shilling', 196, false, 'Ngừng sử dụng'],
  ['ERN', 'Eritrean Nakfa', 1690, false, 'Ngừng sử dụng'],
  ['PAB', 'Panamanian Balboa', 25400, false, 'Ngừng sử dụng'],
  ['KYD', 'Cayman Islands Dollar', 30900, false, 'Ngừng sử dụng'],
  ['SYP', 'Syrian Pound', 1.95, false, 'Ngừng sử dụng'],
  ['BGN', 'Bulgarian Lev', 14000, false, 'Ngừng sử dụng'],
  ['MMK', 'Kyat Myanmar', 12.1, false, 'Ngừng sử dụng'],
  ['SBD', 'Solomon Islands Dollar', 3020, false, 'Ngừng sử dụng'],
  ['ARS', 'Peso Argentina', 25.4, false, 'Ngừng sử dụng'],
  ['AWG', 'Aruban Florin', 14180, false, 'Ngừng sử dụng'],
  ['ILS', 'Shekel Israel', 6850, false, 'Ngừng sử dụng'],
  ['RSD', 'Serbian Dinar', 234, false, 'Ngừng sử dụng'],
  ['CLP', 'Peso Chile', 26.5, false, 'Ngừng sử dụng'],
  ['MAD', 'Moroccan Dirham', 2560, false, 'Ngừng sử dụng'],
  ['HTG', 'Haitian Gourde', 193, false, 'Ngừng sử dụng'],
  ['CVE', 'Cape Verdean Escudo', 248, false, 'Ngừng sử dụng'],
  ['KGS', 'Kyrgystani Som', 293, false, 'Ngừng sử dụng'],
  ['TWD', 'Đô la Đài Loan mới', 785, false, 'Ngừng sử dụng'],
  ['SOS', 'Somali Shilling', 44.5, false, 'Ngừng sử dụng'],
  ['CAD', 'Đô la Canada', 18150, false, 'Ngừng sử dụng'],
  ['MGA', 'Malagasy Ariary', 5.5, false, 'Ngừng sử dụng'],
  ['MYR', 'Ringgit Malaysia', 5700, false, 'Ngừng sử dụng'],
  ['KWD', 'Kuwaiti Dinar', 82700, false, 'Ngừng sử dụng'],
  ['GHS', 'Ghanaian Cedi', 1630, false, 'Ngừng sử dụng'],
  ['TJS', 'Tajikistani Somoni', 2370, false, 'Ngừng sử dụng'],
  ['AZN', 'Azerbaijani Manat', 14940, false, 'Ngừng sử dụng'],
  ['WST', 'Samoan Tala', 9100, false, 'Ngừng sử dụng'],
  ['NPR', 'Nepalese Rupee', 188, false, 'Ngừng sử dụng'],
  ['MNT', 'Mongolian Tugrik', 7.4, false, 'Ngừng sử dụng'],
  ['NGN', 'Nigerian Naira', 15.5, false, 'Ngừng sử dụng'],
  ['CHF', 'Franc Thụy Sĩ', 28800, false, 'Ngừng sử dụng'],
  ['LSL', 'Lesotho Loti', 1410, false, 'Ngừng sử dụng'],
  ['FJD', 'Fijian Dollar', 11200, false, 'Ngừng sử dụng'],
  ['JMD', 'Jamaican Dollar', 161, false, 'Ngừng sử dụng'],
  ['DOP', 'Dominican Peso', 420, false, 'Ngừng sử dụng'],
  ['CRC', 'Costa Rican Colon', 49.5, false, 'Ngừng sử dụng'],
  ['VUV', 'Vanuatu Vatu', 212, false, 'Ngừng sử dụng'],
  ['XCD', 'East Caribbean Dollar', 9400, false, 'Ngừng sử dụng'],
  ['AMD', 'Armenian Dram', 65, false, 'Ngừng sử dụng'],
  ['BAM', 'Bosnia-Herzegovina Convertible Mark', 14000, false, 'Ngừng sử dụng'],
  ['NAD', 'Namibian Dollar', 1410, false, 'Ngừng sử dụng']
];

function taxNormalizeCountryCode_(rawCountry) {
  const raw = String(rawCountry === undefined || rawCountry === null ? '' : rawCountry).trim().toUpperCase();
  if (!raw) return '';
  if (raw === 'VIETNAM' || raw === 'VIỆT NAM' || raw === 'VN') return 'VN';
  return raw.replace(/[^A-Z0-9_-]+/g, '_').slice(0, 16);
}

function taxResolveActiveCountry_(spreadsheet, explicitCountry) {
  const explicit = taxNormalizeCountryCode_(explicitCountry);
  if (explicit) return explicit;
  try {
    const ss = spreadsheet || (typeof getPurchaseSpreadsheet_ === 'function' ? getPurchaseSpreadsheet_() : null);
    if (ss) {
      const cfgSheet = ss.getSheetByName('Config_System');
      if (cfgSheet && cfgSheet.getLastRow() >= 2) {
        const rows = cfgSheet.getDataRange().getValues();
        for (let i = 1; i < rows.length; i++) {
          if (String(rows[i][1] || '').trim() === 'country') {
            const val = taxNormalizeCountryCode_(rows[i][2]);
            if (val) return val;
          }
        }
      }
    }
  } catch (e) {}
  return 'VN';
}

function taxBuildVnChartOfAccounts_(accStandard) {
  const std = String(accStandard || 'TT99').trim().toUpperCase();
  return VN_CHART_OF_ACCOUNTS_TUPLES_
    .filter(function(item) {
      if (std === 'TT133') return item[5] === 'ALL';
      return true;
    })
    .map(function(item, idx) {
      return {
        stt: idx + 1,
        country: 'VN',
        accountingStandard: std === 'TT133' ? 'TT133' : (std === 'TT200' ? 'TT200' : 'TT99'),
        accountCode: item[0],
        accountName: item[1],
        accountNature: item[2],
        englishName: item[3],
        description: item[4],
        status: 'Đang sử dụng'
      };
    });
}

function taxBuildVnCurrencyCatalog_() {
  const seen = {};
  const list = [];
  VN_CURRENCY_CATALOG_TUPLES_.forEach(function(item) {
    const code = String(item[0] || '').trim().toUpperCase();
    if (!code || seen[code]) return;
    seen[code] = true;
    list.push({
      stt: list.length + 1,
      country: 'VN',
      currencyCode: code,
      currencyName: item[1],
      exchangeRate: Number(item[2]) || 1,
      isFunctional: item[3] === true,
      status: item[4] || 'Ngừng sử dụng'
    });
  });
  return list;
}

function taxBuildVnTaxSchedule_() {
  return VN_TAX_SCHEDULE_PRESET_.map(function(item, idx) {
    return Object.assign({ stt: idx + 1, country: 'VN' }, item);
  });
}

// 1. BIỂU TÍNH THUẾ THU NHẬP CÁ NHÂN LŨY TIẾN TỪNG PHẦN (5 BẬC)
const VN_INCOME_TAX_BRACKETS_PRESET_ = [
  { bracketNo: 1, monthlyFrom: 0, monthlyTo: 10000000, yearlyFrom: 0, yearlyTo: 120000000, taxRatePercent: 5, note: 'Phần thu nhập tính thuế đến 10 triệu/tháng (120 triệu/năm)', status: 'Đang sử dụng' },
  { bracketNo: 2, monthlyFrom: 10000000, monthlyTo: 30000000, yearlyFrom: 120000000, yearlyTo: 360000000, taxRatePercent: 10, note: 'Trên 10 triệu đến 30 triệu/tháng (120 - 360 triệu/năm)', status: 'Đang sử dụng' },
  { bracketNo: 3, monthlyFrom: 30000000, monthlyTo: 60000000, yearlyFrom: 360000000, yearlyTo: 720000000, taxRatePercent: 20, note: 'Trên 30 triệu đến 60 triệu/tháng (360 - 720 triệu/năm)', status: 'Đang sử dụng' },
  { bracketNo: 4, monthlyFrom: 60000000, monthlyTo: 100000000, yearlyFrom: 720000000, yearlyTo: 1200000000, taxRatePercent: 30, note: 'Trên 60 triệu đến 100 triệu/tháng (720 triệu - 1,2 tỷ/năm)', status: 'Đang sử dụng' },
  { bracketNo: 5, monthlyFrom: 100000000, monthlyTo: '', yearlyFrom: 1200000000, yearlyTo: '', taxRatePercent: 35, note: 'Trên 100 triệu/tháng (Trên 1,2 tỷ/năm)', status: 'Đang sử dụng' }
];

// 2. BIỂU THUẾ TIÊU THỤ ĐẶC BIỆT (LUẬT THUẾ TTĐB HIỆN HÀNH)
// Tuple: [itemCode, groupName, itemName, unit, taxRatePercent, legalBasis]
const VN_EXCISE_TAX_TUPLES_ = [
  ['TTDB-HH-01', 'Hàng hóa', 'Thuốc lá điếu, xì gà và các chế phẩm khác từ cây thuốc lá', 'Bao/Kg', 75, 'Luật Thuế TTĐB & Luật sửa đổi 106/2016/QH13'],
  ['TTDB-HH-02', 'Hàng hóa', 'Rượu từ 20 độ trở lên', 'Lít', 65, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-03', 'Hàng hóa', 'Rượu dưới 20 độ', 'Lít', 35, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-04', 'Hàng hóa', 'Bia các loại', 'Lít', 65, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-05A', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: dung tích xi lanh <= 1.500 cm3', 'Chiếc', 35, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05B', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 1.500 cm3 đến 2.000 cm3', 'Chiếc', 40, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05C', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 2.000 cm3 đến 2.500 cm3', 'Chiếc', 50, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05D', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 2.500 cm3 đến 3.000 cm3', 'Chiếc', 60, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05E', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 3.000 cm3 đến 4.000 cm3', 'Chiếc', 90, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05F', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 4.000 cm3 đến 5.000 cm3', 'Chiếc', 110, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05G', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: trên 5.000 cm3 đến 6.000 cm3', 'Chiếc', 130, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-05H', 'Hàng hóa', 'Xe ô tô chở người <= 9 chỗ: dung tích trên 6.000 cm3', 'Chiếc', 150, 'Luật Thuế TTĐB (106/2016/QH13)'],
  ['TTDB-HH-06', 'Hàng hóa', 'Xe ô tô chở người từ 10 đến dưới 16 chỗ', 'Chiếc', 15, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-07', 'Hàng hóa', 'Xe ô tô chở người từ 16 đến dưới 24 chỗ', 'Chiếc', 10, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-08A', 'Hàng hóa', 'Xe ô tô vừa chở người, vừa chở hàng (Pick-up / Van <= 2.500 cm3)', 'Chiếc', 15, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-08B', 'Hàng hóa', 'Xe ô tô vừa chở người, vừa chở hàng (> 2.500 cm3 đến 3.000 cm3)', 'Chiếc', 20, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-08C', 'Hàng hóa', 'Xe ô tô vừa chở người, vừa chở hàng (> 3.000 cm3)', 'Chiếc', 25, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-09A', 'Hàng hóa', 'Xe ô tô chạy bằng điện: loại chở người từ 9 chỗ trở xuống', 'Chiếc', 3, 'Luật 03/2022/QH15 (giai đoạn ưu đãi)'],
  ['TTDB-HH-09B', 'Hàng hóa', 'Xe ô tô chạy bằng điện: loại chở người từ 10 đến dưới 16 chỗ', 'Chiếc', 2, 'Luật 03/2022/QH15'],
  ['TTDB-HH-09C', 'Hàng hóa', 'Xe ô tô chạy bằng điện: loại chở người từ 16 đến dưới 24 chỗ', 'Chiếc', 1, 'Luật 03/2022/QH15'],
  ['TTDB-HH-10', 'Hàng hóa', 'Xe mô tô hai bánh, ba bánh có dung tích xi lanh trên 125 cm3', 'Chiếc', 20, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-11', 'Hàng hóa', 'Tàu bay, du thuyền sử dụng cho mục đích dân dụng', 'Chiếc', 30, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-12A', 'Hàng hóa', 'Xăng các loại', 'Lít', 10, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-12B', 'Hàng hóa', 'Xăng sinh học E5', 'Lít', 8, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-12C', 'Hàng hóa', 'Xăng sinh học E10', 'Lít', 7, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-13', 'Hàng hóa', 'Điều hòa nhiệt độ công suất từ 90.000 BTU trở xuống', 'Chiếc', 10, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-14', 'Hàng hóa', 'Bài lá', 'Bộ', 40, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-HH-15', 'Hàng hóa', 'Vàng mã, hàng mã (không bao gồm hàng mã là đồ chơi trẻ em, đồ dùng dạy học)', 'Bộ/Cái', 70, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-01', 'Dịch vụ', 'Kinh doanh vũ trường', 'Lần', 40, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-02', 'Dịch vụ', 'Kinh doanh mát-xa (massage), ka-ra-ô-kê (karaoke)', 'Giờ/Lần', 30, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-03', 'Dịch vụ', 'Kinh doanh ca-si-nô (casino), trò chơi điện tử có thưởng', 'Lần', 35, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-04', 'Dịch vụ', 'Kinh doanh đặt cược', 'Lần', 30, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-05', 'Dịch vụ', 'Kinh doanh gôn (golf): bán thẻ hội viên, vé chơi gôn', 'Lần', 20, 'Luật Thuế TTĐB hiện hành'],
  ['TTDB-DV-06', 'Dịch vụ', 'Kinh doanh xổ số', 'Lần', 15, 'Luật Thuế TTĐB hiện hành']
];

// 3. DANH SÁCH ĐƠN VỊ TÍNH (39 ĐƠN VỊ CHUẨN)
const VN_UNITS_OF_MEASURE_TUPLES_ = [
  ['Bao', ''],
  ['Bình', ''],
  ['Bộ', ''],
  ['Cái', ''],
  ['Cây', ''],
  ['Chai', ''],
  ['Chiếc', ''],
  ['cm', 'Xentimét'],
  ['Cuốn', ''],
  ['Điếu', ''],
  ['dm', 'Đêximét'],
  ['g', 'Gam'],
  ['Giờ', ''],
  ['Gói', ''],
  ['Hộp', ''],
  ['Két', ''],
  ['kg', 'Kilôgam'],
  ['Kwh', 'Kilôoát/giờ'],
  ['Lần', ''],
  ['Lít', 'Lít'],
  ['Lọ', ''],
  ['m', 'Mét'],
  ['m2', 'Mét vuông'],
  ['m3', 'Mét khối'],
  ['ml', 'Mililít'],
  ['mm', 'Milimet'],
  ['Ngày', ''],
  ['Phút', ''],
  ['Quyển', ''],
  ['Tạ', ''],
  ['Tấm', ''],
  ['Tấn', ''],
  ['Thùng', ''],
  ['Túi', ''],
  ['Tuýp', ''],
  ['Vỉ', ''],
  ['Viên', ''],
  ['w', 'Oát'],
  ['Yến', '']
];

// 4. DANH SÁCH LOẠI CHỨNG TỪ (35 LOẠI CHỨNG TỪ KẾ TOÁN CHUẨN)
const VN_VOUCHER_TYPES_TUPLES_ = [
  ['BHCTT', 'Bán hàng chưa thanh toán'],
  ['CKDV', 'Các khoản đi vay'],
  ['CPL', 'Hạch toán chi phí lương'],
  ['CTNVK', 'Chứng từ nghiệp vụ khác'],
  ['GBC', 'Giấy Báo Có'],
  ['GGHB', 'Giảm giá hàng bán'],
  ['GTSCDHH', 'Ghi giảm TSCĐ hữu hình'],
  ['GTSCĐVH', 'Ghi giảm TSCĐ vô hình'],
  ['HBBTL', 'Hàng bán bị trả lại'],
  ['HGBĐL', 'Xuất kho hàng gửi bán đại lý'],
  ['KHTSCĐ', 'Khấu hao TSCĐ'],
  ['MHCTT', 'Mua hàng hóa, dịch vụ chưa thanh toán'],
  ['NK', 'Nhập kho vật tư'],
  ['NKCCDC', 'Nhập kho CCDC'],
  ['NKHGB', 'Nhập kho hàng gửi bán đại lý'],
  ['NKHH', 'Nhập kho hàng hóa'],
  ['NKTP', 'Nhập kho thành phẩm'],
  ['NT', 'Nghiệm thu công trình, đơn hàng, hợp đồng'],
  ['NTTC', 'Nợ thuê tài chính'],
  ['PBCCDC', 'Phân bổ CCDC'],
  ['PC', 'Phiếu chi'],
  ['PT', 'Phiếu thu'],
  ['TL', 'Trả lương'],
  ['TTKHTG', 'Thu tiền khách hàng bằng tiền gửi ngân hàng'],
  ['TTKHTM', 'Thu tiền khách hàng bằng tiền mặt'],
  ['TTNCCTG', 'Trả tiền nhà cung cấp bằng tiền gửi ngân hàng'],
  ['TTNCCTM', 'Trả tiền nhà cung cấp bằng tiền mặt'],
  ['TTSCĐHH', 'Ghi tăng TSCĐ hữu hình'],
  ['TTSCĐVH', 'Ghi tăng TSCĐ vô hình'],
  ['TƯ', 'Tạm ứng'],
  ['UNC', 'Séc/Ủy nhiệm chi'],
  ['XKCCDC', 'Xuất kho CCDC'],
  ['XKHH', 'Xuất kho hàng hóa'],
  ['XKTP', 'Xuất kho thành phẩm'],
  ['XKVT', 'Xuất kho vật tư']
];

// 5. DANH SÁCH KHOẢN MỤC CHI PHÍ (17 KHOẢN MỤC)
const VN_COST_ITEMS_TUPLES_ = [
  ['CPSX', 'Chi phí sản xuất', '', 'Nhóm khoản mục tổng hợp'],
  ['MTC', 'Chi phí sử dụng máy thi công', 'CPSX', 'Nhóm chi phí máy thi công'],
  ['MTC.DCSX', 'Chi phí dụng cụ sản xuất', 'MTC', ''],
  ['MTC.K', 'Chi phí bằng tiền khác', 'MTC', ''],
  ['MTC.KH', 'Chi phí khấu hao máy thi công', 'MTC', ''],
  ['MTC.MN', 'Chi phí dịch vụ mua ngoài', 'MTC', ''],
  ['MTC.NC', 'Chi phí nhân công', 'MTC', ''],
  ['MTC.VL', 'Chi phí vật liệu', 'MTC', ''],
  ['NCTT', 'Chi phí nhân công trực tiếp', 'CPSX', ''],
  ['NVLTT', 'Chi phí nguyên liệu, vật liệu trực tiếp', 'CPSX', ''],
  ['SXC', 'Chi phí sản xuất chung', 'CPSX', 'Nhóm chi phí sản xuất chung'],
  ['SXC.DCSX', 'Chi phí dụng cụ sản xuất', 'SXC', ''],
  ['SXC.K', 'Chi phí bằng tiền khác', 'SXC', ''],
  ['SXC.KH', 'Chi phí khấu hao TSCĐ', 'SXC', ''],
  ['SXC.MN', 'Chi phí dịch vụ mua ngoài', 'SXC', ''],
  ['SXC.NVPX', 'Chi phí nhân viên phân xưởng', 'SXC', ''],
  ['SXC.VL', 'Chi phí vật liệu', 'SXC', '']
];

// 6. DANH SÁCH LOẠI TÀI SẢN CỐ ĐỊNH (16 LOẠI TSCĐ)
const VN_FIXED_ASSET_TYPES_TUPLES_ = [
  ['10', 'Tài sản cố định hữu hình', '', '', ''],
  ['11', 'Nhà cửa, vật kiến trúc', '10', '21111', '2141'],
  ['12', 'Máy móc, thiết bị', '10', '21112', '2141'],
  ['13', 'Phương tiện vận tải, truyền dẫn', '10', '21113', '2141'],
  ['14', 'Thiết bị, dụng cụ quản lý', '10', '21114', '2141'],
  ['15', 'Vườn cây lâu năm, súc vật làm việc và cho sản phẩm', '10', '21115', '2141'],
  ['16', 'Các TSCĐ là kết cấu hạ tầng, có giá trị lớn do Nhà nước ĐTXD từ NSNN giao cho các tổ chức kinh tế quản lý, khai thác, sử dụng', '10', '21116', ''],
  ['17', 'Tài sản cố định khác', '10', '21118', '2141'],
  ['20', 'Tài sản cố định vô hình', '', '', ''],
  ['21', 'Quyền sử dụng đất', '20', '21131', '2143'],
  ['22', 'Quyền phát hành', '20', '21132', '2143'],
  ['23', 'Bản quyền, bằng sáng chế', '20', '21133', '2143'],
  ['24', 'Nhãn hiệu hàng hóa', '20', '21134', '2143'],
  ['25', 'Phần mềm máy vi tính', '20', '21135', '2143'],
  ['26', 'Giấy phép và giấy phép nhượng quyền', '20', '21136', '2143'],
  ['27', 'Tài sản cố định vô hình khác', '20', '21138', '2143']
];

// 7. DANH SÁCH MÃ MỤC THU / CHI (42 MỤC THU CHI CHUẨN)
const VN_CASH_FLOW_CATEGORIES_TUPLES_ = [
  ['100', 'Thu từ bán hàng thu tiền ngay', 'Mục thu', false],
  ['101', 'Thu nợ từ bán hàng', 'Mục thu', false],
  ['102', 'Thu nợ từ hợp đồng bán', 'Mục thu', false],
  ['103', 'Thu tiền góp vốn', 'Mục thu', false],
  ['104', 'Thu tiền vay', 'Mục thu', false],
  ['105', 'Thu từ lãi tiền gửi ngân hàng, các khoản cho vay', 'Mục thu', true],
  ['106', 'Thu lãi từ các khoản đầu tư', 'Mục thu', true],
  ['107', 'Thu nhận ký quỹ, ký cược', 'Mục thu', true],
  ['108', 'Thu hồi các khoản đi ký cược, ký quỹ', 'Mục thu', true],
  ['109', 'Thu từ thanh lý, nhượng bán', 'Mục thu', false],
  ['110', 'Thu tiền từ lãi cổ tức', 'Mục thu', false],
  ['111', 'Thu khác', 'Mục thu', false],
  ['200', 'Chi tiền mua TSCĐ', 'Mục chi', false],
  ['201', 'Chi tiền mua CCDC', 'Mục chi', false],
  ['202', 'Chi mua hàng hóa thanh toán ngay', 'Mục chi', false],
  ['203', 'Chi trả nợ từ mua hàng', 'Mục chi', false],
  ['204', 'Chi trả nợ từ hợp đồng mua', 'Mục chi', false],
  ['205', 'Chi tiền lương', 'Mục chi', true],
  ['206', 'Chi tiền thưởng', 'Mục chi', true],
  ['207', 'Chi tiền phụ cấp', 'Mục chi', true],
  ['208', 'Chi thanh toán bảo hiểm', 'Mục chi', false],
  ['209', 'Chi tiền tạm ứng', 'Mục chi', true],
  ['210', 'Chi tiền công tác phí', 'Mục chi', true],
  ['211', 'Chi tiền điện', 'Mục chi', true],
  ['212', 'Chi tiền nước', 'Mục chi', true],
  ['213', 'Chi tiền điện thoại', 'Mục chi', true],
  ['214', 'Chi tiền thuê văn phòng, cửa hàng, thuê tài sản', 'Mục chi', true],
  ['215', 'Chi tiền bốc dỡ, vận chuyển', 'Mục chi', true],
  ['216', 'Chi tiền hoa hồng đại lý', 'Mục chi', true],
  ['217', 'Chi tiền bảo trì, bảo dưỡng tài sản', 'Mục chi', false],
  ['218', 'Chi tiền mua văn phòng phẩm', 'Mục chi', true],
  ['219', 'Chi tiền nộp thuế', 'Mục chi', false],
  ['220', 'Chi tiền trả tiền lãi vay, chi phí tài chính', 'Mục chi', true],
  ['221', 'Chi tiền đào tạo cán bộ', 'Mục chi', false],
  ['222', 'Chi tiền hội nghị', 'Mục chi', false],
  ['223', 'Chi tiền tiếp khách', 'Mục chi', true],
  ['224', 'Chi tiền tuyển dụng', 'Mục chi', true],
  ['225', 'Chi tiền quảng cáo, giới thiệu sản phẩm, hàng hóa', 'Mục chi', true],
  ['226', 'Chi tiền cầm cố, ký cược, ký quỹ', 'Mục chi', true],
  ['227', 'Chi tiền đầu tư xây dựng cơ bản', 'Mục chi', false],
  ['228', 'Chi khác', 'Mục chi', false],
  ['229', 'Chi tiền trả nợ gốc vay', 'Mục chi', false]
];

function taxBuildVnIncomeTaxBrackets_() {
  return VN_INCOME_TAX_BRACKETS_PRESET_.map(function(item, idx) {
    return Object.assign({ stt: idx + 1, country: 'VN' }, item);
  });
}

function taxBuildVnExciseTaxSchedule_() {
  return VN_EXCISE_TAX_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      itemCode: t[0],
      groupName: t[1],
      itemName: t[2],
      unit: t[3],
      taxRatePercent: Number(t[4]),
      legalBasis: t[5],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildVnUnitsOfMeasure_() {
  return VN_UNITS_OF_MEASURE_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      unitCode: t[0],
      description: t[1],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildVnVoucherTypes_() {
  return VN_VOUCHER_TYPES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      voucherCode: t[0],
      voucherName: t[1],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildVnCostItems_() {
  return VN_COST_ITEMS_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      costItemCode: t[0],
      costItemName: t[1],
      parentCode: t[2],
      description: t[3],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildVnFixedAssetTypes_() {
  return VN_FIXED_ASSET_TYPES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      assetTypeCode: t[0],
      assetTypeName: t[1],
      parentCode: t[2],
      originalCostAccount: t[3],
      depreciationAccount: t[4],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildVnCashFlowCategories_() {
  return VN_CASH_FLOW_CATEGORIES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: 'VN',
      itemCode: t[0],
      itemName: t[1],
      itemType: t[2],
      isRecurring: t[3] === true,
      status: 'Đang sử dụng'
    };
  });
}

// ============================================================================
// GLOBAL ERP DYNAMIC DEFAULT OPERATIONAL CATALOGS (ISO/SI & IFRS — NON-VN)
// ============================================================================
const GLOBAL_UNITS_OF_MEASURE_TUPLES_ = [
  ['pcs', 'Piece'],
  ['unit', 'Unit / Each'],
  ['box', 'Box'],
  ['carton', 'Carton / Case'],
  ['pack', 'Pack / Package'],
  ['set', 'Set / Kit'],
  ['pair', 'Pair'],
  ['bottle', 'Bottle'],
  ['can', 'Can / Tin'],
  ['bag', 'Bag / Sack'],
  ['roll', 'Roll'],
  ['sheet', 'Sheet'],
  ['pallet', 'Pallet'],
  ['kg', 'Kilogram (SI)'],
  ['g', 'Gram (SI)'],
  ['t', 'Metric Ton'],
  ['lb', 'Pound (Imperial)'],
  ['oz', 'Ounce (Imperial)'],
  ['L', 'Liter'],
  ['mL', 'Milliliter'],
  ['gal', 'Gallon'],
  ['m', 'Meter (SI)'],
  ['cm', 'Centimeter'],
  ['mm', 'Millimeter'],
  ['m2', 'Square Meter'],
  ['m3', 'Cubic Meter'],
  ['ft', 'Foot'],
  ['min', 'Minute'],
  ['hr', 'Hour'],
  ['day', 'Day'],
  ['month', 'Month'],
  ['kWh', 'Kilowatt-hour'],
  ['W', 'Watt'],
  ['lot', 'Lot / Batch'],
  ['job', 'Job / Project'],
  ['svc', 'Service Unit']
];

const GLOBAL_VOUCHER_TYPES_TUPLES_ = [
  ['INV', 'Sales Invoice'],
  ['BILL', 'Vendor Bill / Purchase Invoice'],
  ['CR', 'Cash Receipt'],
  ['CP', 'Cash Payment'],
  ['BR', 'Bank Receipt'],
  ['BP', 'Bank Payment'],
  ['JV', 'General Journal Voucher'],
  ['GRN', 'Goods Receipt Note'],
  ['GIN', 'Goods Issue Note'],
  ['ST', 'Stock Transfer'],
  ['ADJ', 'Inventory Adjustment'],
  ['CN', 'Credit Note / Sales Return'],
  ['DN', 'Debit Note / Purchase Return'],
  ['PAY', 'Payroll Journal'],
  ['FA-ADD', 'Fixed Asset Acquisition'],
  ['FA-DEP', 'Fixed Asset Depreciation'],
  ['FA-DISP', 'Fixed Asset Disposal'],
  ['ADV', 'Employee Advance'],
  ['EXP', 'Expense Claim / Reimbursement'],
  ['PRE', 'Prepayment & Amortization'],
  ['LOAN', 'Loan & Borrowing Voucher'],
  ['FX', 'Foreign Exchange Revaluation']
];

const GLOBAL_COST_ITEMS_TUPLES_ = [
  ['COGS', 'Cost of Goods Sold / Production Cost', '', 'Direct production and procurement cost'],
  ['DM', 'Direct Materials', 'COGS', 'Raw materials and components'],
  ['DL', 'Direct Labor', 'COGS', 'Direct production wages'],
  ['MOH', 'Manufacturing Overhead', 'COGS', 'Indirect production costs'],
  ['MOH.MAT', 'Indirect Materials', 'MOH', 'Factory consumables'],
  ['MOH.LAB', 'Indirect Labor', 'MOH', 'Supervision and QA staff'],
  ['MOH.DEP', 'Factory Depreciation', 'MOH', 'Plant and machinery depreciation'],
  ['MOH.UTIL', 'Factory Utilities', 'MOH', 'Power, water, gas for production'],
  ['MOH.OUT', 'Outsourced Processing', 'MOH', 'Subcontracted manufacturing'],
  ['MOH.TOOL', 'Production Tools & Supplies', 'MOH', 'Tools and small equipment'],
  ['MOH.OTH', 'Other Factory Overhead', 'MOH', 'Miscellaneous manufacturing overhead'],
  ['OPEX', 'Operating Expenses', '', 'Selling, G&A and operating costs'],
  ['OPEX.SELL', 'Selling & Marketing Expenses', 'OPEX', 'Advertising, commissions, promotion'],
  ['OPEX.ADMIN', 'General & Administrative Expenses', 'OPEX', 'Office, legal, management overhead'],
  ['OPEX.LOG', 'Logistics & Freight', 'OPEX', 'Shipping, delivery and warehousing'],
  ['OPEX.IT', 'IT & Software Subscriptions', 'OPEX', 'Cloud, ERP and software licenses'],
  ['OPEX.FIN', 'Finance & Interest Expenses', 'OPEX', 'Bank charges and loan interest'],
  ['OPEX.OTH', 'Other Operating Expenses', 'OPEX', 'Miscellaneous operating expenses']
];

const GLOBAL_FIXED_ASSET_TYPES_TUPLES_ = [
  ['10', 'Tangible Fixed Assets (PP&E - IAS 16)', '', '', ''],
  ['11', 'Buildings & Structures', '10', '', ''],
  ['12', 'Machinery & Plant Equipment', '10', '', ''],
  ['13', 'Vehicles & Transport Equipment', '10', '', ''],
  ['14', 'Office Furniture, Fixtures & IT Hardware', '10', '', ''],
  ['15', 'Leasehold Improvements', '10', '', ''],
  ['16', 'Biological & Infrastructure Assets', '10', '', ''],
  ['17', 'Other Tangible Fixed Assets', '10', '', ''],
  ['20', 'Intangible Assets (IAS 38)', '', '', ''],
  ['21', 'Land Use Rights', '20', '', ''],
  ['22', 'Patents, Copyrights & Intellectual Property', '20', '', ''],
  ['23', 'Trademarks & Brand Rights', '20', '', ''],
  ['24', 'Computer Software & Licenses', '20', '', ''],
  ['25', 'Franchises & Concessions', '20', '', ''],
  ['26', 'Other Intangible Assets', '20', '', '']
];

const GLOBAL_CASH_FLOW_CATEGORIES_TUPLES_ = [
  ['100', 'Cash Sales Receipts', 'Receipt', false],
  ['101', 'Customer Accounts Receivable Collections', 'Receipt', false],
  ['102', 'Contract & Milestone Receipts', 'Receipt', false],
  ['103', 'Equity & Capital Contributions', 'Receipt', false],
  ['104', 'Loan & Borrowing Proceeds', 'Receipt', false],
  ['105', 'Bank & Loan Interest Received', 'Receipt', true],
  ['106', 'Investment Income & Dividends Received', 'Receipt', true],
  ['107', 'Security Deposits Received', 'Receipt', true],
  ['108', 'Refund of Security Deposits Paid', 'Receipt', true],
  ['109', 'Proceeds from Fixed Asset Disposal', 'Receipt', false],
  ['110', 'Tax Refunds & Government Grants', 'Receipt', false],
  ['111', 'Other Cash Receipts', 'Receipt', false],
  ['200', 'Purchase of Fixed Assets (CapEx)', 'Payment', false],
  ['201', 'Purchase of Tools & Low-Value Assets', 'Payment', false],
  ['202', 'Cash Inventory & Goods Purchases', 'Payment', false],
  ['203', 'Supplier Accounts Payable Payments', 'Payment', false],
  ['204', 'Salaries & Wages', 'Payment', true],
  ['205', 'Bonuses & Performance Incentives', 'Payment', true],
  ['206', 'Employee Benefits & Allowances', 'Payment', true],
  ['207', 'Social & Health Insurance Contributions', 'Payment', true],
  ['208', 'Employee Advances', 'Payment', false],
  ['209', 'Travel & Business Expenses', 'Payment', true],
  ['210', 'Utilities (Electricity, Water, Telecom)', 'Payment', true],
  ['211', 'Rent & Facility Leases', 'Payment', true],
  ['212', 'Freight, Shipping & Logistics', 'Payment', true],
  ['213', 'Sales Commissions & Agency Fees', 'Payment', true],
  ['214', 'Repairs & Maintenance', 'Payment', false],
  ['215', 'Office Supplies & Software Subscriptions', 'Payment', true],
  ['216', 'Taxes & Government Duties', 'Payment', false],
  ['217', 'Interest & Bank Finance Charges', 'Payment', true],
  ['218', 'Training & Recruitment', 'Payment', false],
  ['219', 'Marketing & Advertising', 'Payment', true],
  ['220', 'Security Deposits Paid', 'Payment', false],
  ['221', 'Capital Construction & Projects', 'Payment', false],
  ['222', 'Loan Principal Repayments', 'Payment', false],
  ['223', 'Dividend Distributions', 'Payment', false],
  ['224', 'Other Cash Payments', 'Payment', false]
];

function taxBuildGlobalUnitsOfMeasure_(country) {
  var c = taxNormalizeCountryCode_(country) || 'GLOBAL';
  return GLOBAL_UNITS_OF_MEASURE_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: c,
      unitCode: t[0],
      description: t[1],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildGlobalVoucherTypes_(country) {
  var c = taxNormalizeCountryCode_(country) || 'GLOBAL';
  return GLOBAL_VOUCHER_TYPES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: c,
      voucherCode: t[0],
      voucherName: t[1],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildGlobalCostItems_(country) {
  var c = taxNormalizeCountryCode_(country) || 'GLOBAL';
  return GLOBAL_COST_ITEMS_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: c,
      costItemCode: t[0],
      costItemName: t[1],
      parentCode: t[2],
      description: t[3],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildGlobalFixedAssetTypes_(country) {
  var c = taxNormalizeCountryCode_(country) || 'GLOBAL';
  return GLOBAL_FIXED_ASSET_TYPES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: c,
      assetTypeCode: t[0],
      assetTypeName: t[1],
      parentCode: t[2],
      originalCostAccount: t[3],
      depreciationAccount: t[4],
      status: 'Đang sử dụng'
    };
  });
}

function taxBuildGlobalCashFlowCategories_(country) {
  var c = taxNormalizeCountryCode_(country) || 'GLOBAL';
  return GLOBAL_CASH_FLOW_CATEGORIES_TUPLES_.map(function(t, idx) {
    return {
      stt: idx + 1,
      country: c,
      itemCode: t[0],
      itemName: t[1],
      itemType: t[2],
      isRecurring: t[3] === true,
      status: 'Đang sử dụng'
    };
  });
}

const TAX_MASTER_CATALOG_DEFS_ = {
  excise_tax: {
    sheetName: 'ExciseTaxSchedule',
    headers: ['Country', 'ItemCode', 'GroupName', 'ItemName', 'Unit', 'TaxRatePercent', 'LegalBasis', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'itemCode',
    buildPreset: taxBuildVnExciseTaxSchedule_,
    buildGlobalPreset: null,
    fromRow: function(r, stt, country) {
      return {
        stt: stt,
        country: country,
        itemCode: String(r[1] || '').trim(),
        groupName: String(r[2] || '').trim(),
        itemName: String(r[3] || '').trim(),
        unit: String(r[4] || '').trim(),
        taxRatePercent: r[5] === '' ? 0 : Number(r[5]),
        legalBasis: String(r[6] || '').trim(),
        status: String(r[7] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.itemCode || '').trim().toUpperCase();
      var name = String(p.itemName || '').trim();
      var rate = Number(p.taxRatePercent);
      if (!code || !name || !isFinite(rate) || rate < 0 || rate > 500) {
        throw new Error('INVALID_EXCISE_TAX: Mã mặt hàng, Tên hàng hóa/dịch vụ và Thuế suất % hợp lệ là bắt buộc.');
      }
      return [country, code, String(p.groupName || 'Hàng hóa').trim(), name, String(p.unit || '').trim(), rate, String(p.legalBasis || '').trim(), String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  },
  units_of_measure: {
    sheetName: 'UnitsOfMeasure',
    headers: ['Country', 'UnitCode', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'unitCode',
    buildPreset: taxBuildVnUnitsOfMeasure_,
    buildGlobalPreset: taxBuildGlobalUnitsOfMeasure_,
    fromRow: function(r, stt, country) {
      return {
        stt: stt,
        country: country,
        unitCode: String(r[1] || '').trim(),
        description: String(r[2] || '').trim(),
        status: String(r[3] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.unitCode || '').trim();
      if (!code) throw new Error('INVALID_UNIT: Tên đơn vị tính là bắt buộc.');
      return [country, code, String(p.description || '').trim(), String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  },
  voucher_types: {
    sheetName: 'VoucherTypes',
    headers: ['Country', 'VoucherCode', 'VoucherName', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'voucherCode',
    buildPreset: taxBuildVnVoucherTypes_,
    buildGlobalPreset: taxBuildGlobalVoucherTypes_,
    fromRow: function(r, stt, country) {
      return {
        stt: stt,
        country: country,
        voucherCode: String(r[1] || '').trim(),
        voucherName: String(r[2] || '').trim(),
        status: String(r[3] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.voucherCode || '').trim().toUpperCase();
      var name = String(p.voucherName || '').trim();
      if (!code || !name) throw new Error('INVALID_VOUCHER_TYPE: Mã loại chứng từ và Tên loại chứng từ là bắt buộc.');
      return [country, code, name, String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  },
  cost_items: {
    sheetName: 'CostItems',
    headers: ['Country', 'CostItemCode', 'CostItemName', 'ParentCode', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'costItemCode',
    buildPreset: taxBuildVnCostItems_,
    buildGlobalPreset: taxBuildGlobalCostItems_,
    fromRow: function(r, stt, country) {
      return {
        stt: stt,
        country: country,
        costItemCode: String(r[1] || '').trim(),
        costItemName: String(r[2] || '').trim(),
        parentCode: String(r[3] || '').trim(),
        description: String(r[4] || '').trim(),
        status: String(r[5] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.costItemCode || '').trim().toUpperCase();
      var name = String(p.costItemName || '').trim();
      if (!code || !name) throw new Error('INVALID_COST_ITEM: Mã khoản mục và Tên khoản mục chi phí là bắt buộc.');
      return [country, code, name, String(p.parentCode || '').trim().toUpperCase(), String(p.description || '').trim(), String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  },
  fixed_asset_types: {
    sheetName: 'FixedAssetTypes',
    headers: ['Country', 'AssetTypeCode', 'AssetTypeName', 'ParentCode', 'OriginalCostAccount', 'DepreciationAccount', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'assetTypeCode',
    buildPreset: taxBuildVnFixedAssetTypes_,
    buildGlobalPreset: taxBuildGlobalFixedAssetTypes_,
    fromRow: function(r, stt, country) {
      return {
        stt: stt,
        country: country,
        assetTypeCode: String(r[1] || '').trim(),
        assetTypeName: String(r[2] || '').trim(),
        parentCode: String(r[3] || '').trim(),
        originalCostAccount: String(r[4] || '').trim(),
        depreciationAccount: String(r[5] || '').trim(),
        status: String(r[6] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.assetTypeCode || '').trim();
      var name = String(p.assetTypeName || '').trim();
      if (!code || !name) throw new Error('INVALID_FIXED_ASSET_TYPE: Mã loại TSCĐ và Tên loại TSCĐ là bắt buộc.');
      return [country, code, name, String(p.parentCode || '').trim(), String(p.originalCostAccount || '').trim(), String(p.depreciationAccount || '').trim(), String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  },
  cash_flow_categories: {
    sheetName: 'CashFlowCategories',
    headers: ['Country', 'ItemCode', 'ItemName', 'ItemType', 'IsRecurring', 'Status', 'UpdatedBy', 'UpdatedAt'],
    keyProp: 'itemCode',
    buildPreset: taxBuildVnCashFlowCategories_,
    buildGlobalPreset: taxBuildGlobalCashFlowCategories_,
    fromRow: function(r, stt, country) {
      var recRaw = r[4];
      return {
        stt: stt,
        country: country,
        itemCode: String(r[1] || '').trim(),
        itemName: String(r[2] || '').trim(),
        itemType: String(r[3] || (country === 'VN' ? 'Mục chi' : 'Payment')).trim(),
        isRecurring: recRaw === true || String(recRaw || '').trim().toUpperCase() === 'TRUE' || String(recRaw || '').trim() === '✓',
        status: String(r[5] || 'Đang sử dụng').trim()
      };
    },
    toRow: function(p, country, actorName, now) {
      var code = String(p.itemCode || '').trim();
      var name = String(p.itemName || '').trim();
      if (!code || !name) throw new Error('INVALID_CASH_FLOW_ITEM: Mã mục thu/chi và Tên mục là bắt buộc.');
      var isRec = p.isRecurring === true || String(p.isRecurring || '').trim().toUpperCase() === 'TRUE';
      var defaultType = country === 'VN' ? 'Mục chi' : 'Payment';
      return [country, code, name, String(p.itemType || defaultType).trim(), isRec, String(p.status || 'Đang sử dụng').trim(), actorName, now];
    }
  }
};

function taxBuildCatalogPreset_(def, country) {
  if (!def) return [];
  if (country === 'VN') {
    return typeof def.buildPreset === 'function' ? def.buildPreset() : [];
  }
  if (typeof def.buildGlobalPreset === 'function') {
    return def.buildGlobalPreset(country);
  }
  return [];
}

function setupTaxBackend(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin']);
  const ss = getPurchaseSpreadsheet_();
  const sheets = [
    {
      name: 'TaxDeclarations',
      headers: [
        'DeclarationCode', 'TaxType', 'Period', 'Year', 'QuarterOrMonth',
        'SubmissionDate', 'Status', 'RevenueKct', 'Revenue0', 'Revenue5',
        'Tax5', 'Revenue8', 'Tax8', 'Revenue10', 'Tax10', 'TotalTaxPayable',
        'Notes', 'CreatedBy', 'CreatedAt'
      ]
    },
    {
      name: 'TaxPayments',
      headers: [
        'PaymentCode', 'TreasuryItemCode', 'TreasuryItemName', 'Period', 'Amount',
        'PaymentDate', 'PaymentMethod', 'BankAccount', 'ReferenceNo', 'Status',
        'Notes', 'CreatedBy', 'CreatedAt'
      ]
    },
    {
      name: 'VatInputClassifications',
      headers: [
        'PurchaseOrderId', 'InvoiceNumber', 'InvoiceSeries', 'InvoiceDate',
        'VendorTaxId', 'SupplierName', 'Subtotal', 'TaxRate', 'TaxAmount',
        'DeductibleTaxAmount', 'DeductibleStatus', 'NonDeductibleReason',
        'DebitAccount', 'CreditAccount', 'Reconciled', 'ReconciledBy',
        'ReconciledAt', 'CreatedBy', 'CreatedAt'
      ]
    },
    {
      name: 'VatCarryForwardBalances',
      headers: [
        'FiscalYear', 'Period', 'Branch', 'TaxType', 'OpeningCredit',
        'OpeningDebit', 'AssessedAmount', 'PaidAmount', 'ClosingCredit',
        'ClosingDebit', 'Reconciled', 'SourceReference', 'ReconciledBy',
        'ReconciledAt', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'TaxSchedule',
      headers: [
        'Country', 'TaxCode', 'TaxGroup', 'TaxName', 'EnglishName',
        'AccountCode', 'AccountNature', 'TreasuryItemCode', 'ChapterCode',
        'DefaultRate', 'LegalBasis', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'ChartOfAccounts',
      headers: [
        'Country', 'AccountingStandard', 'AccountCode', 'AccountName',
        'AccountNature', 'EnglishName', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'CurrencyCatalog',
      headers: [
        'Country', 'CurrencyCode', 'CurrencyName', 'ExchangeRate',
        'IsFunctional', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'IncomeTaxBrackets',
      headers: [
        'Country', 'BracketNo', 'MonthlyFrom', 'MonthlyTo', 'YearlyFrom', 'YearlyTo',
        'TaxRatePercent', 'Note', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'ExciseTaxSchedule',
      headers: [
        'Country', 'ItemCode', 'GroupName', 'ItemName', 'Unit',
        'TaxRatePercent', 'LegalBasis', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'UnitsOfMeasure',
      headers: ['Country', 'UnitCode', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt']
    },
    {
      name: 'VoucherTypes',
      headers: ['Country', 'VoucherCode', 'VoucherName', 'Status', 'UpdatedBy', 'UpdatedAt']
    },
    {
      name: 'CostItems',
      headers: [
        'Country', 'CostItemCode', 'CostItemName', 'ParentCode',
        'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'FixedAssetTypes',
      headers: [
        'Country', 'AssetTypeCode', 'AssetTypeName', 'ParentCode',
        'OriginalCostAccount', 'DepreciationAccount', 'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    },
    {
      name: 'CashFlowCategories',
      headers: [
        'Country', 'ItemCode', 'ItemName', 'ItemType', 'IsRecurring',
        'Status', 'UpdatedBy', 'UpdatedAt'
      ]
    }
  ];

  const initialized = [];
  sheets.forEach(s => {
    let sheet = ss.getSheetByName(s.name);
    if (!sheet) {
      sheet = ss.insertSheet(s.name);
      sheet.appendRow(s.headers);
      if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
      initialized.push(s.name);
    } else if (sheet.getLastRow() === 0) {
      sheet.appendRow(s.headers);
      if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
      initialized.push(s.name);
    }
  });

  return {
    success: true,
    message: 'Khởi tạo cấu trúc phân hệ Quản lý Thuế & Tờ khai thành công.',
    initialized: initialized
  };
}

/**
 * 1. LẤY DANH MỤC TIỂU MỤC NỘP THUẾ KHO BẠC
 */
function taxGetTreasuryItems(countryOrToken) {
  const argText = taxNormalizeCountryCode_(countryOrToken);
  const explicitCountry = (argText && argText.length <= 16 && /^[A-Z0-9_-]+$/.test(argText) &&
    (argText === 'VN' || argText === 'OTHER' || argText.length === 2 || argText.length === 3))
    ? argText
    : '';
  const activeCountry = taxResolveActiveCountry_(null, explicitCountry);
  if (activeCountry !== 'VN') {
    return {
      success: true,
      country: activeCountry,
      isVietnam: false,
      pendingConfiguration: true,
      data: []
    };
  }
  return {
    success: true,
    country: 'VN',
    isVietnam: true,
    pendingConfiguration: false,
    data: TAX_TREASURY_ITEMS_
  };
}

/**
 * 1B. GÓI CẤU HÌNH ĐỊA PHƯƠNG HÓA THUẾ / TÀI KHOẢN / TIỀN TỆ THEO LOCATION (GLOBAL ERP)
 */
function taxGetLocationLocalizationBundle(country, accStandard, token) {
  const activeCountry = taxResolveActiveCountry_(null, country);
  if (activeCountry !== 'VN') {
    return {
      success: true,
      country: activeCountry,
      isVietnam: false,
      pendingConfiguration: true,
      hasGlobalOperationalDefaults: true,
      defaults: {
        country: activeCountry,
        accStandard: '',
        vatRate: '',
        functionalCurrency: '',
        reportingCurrency: '',
        fxSource: '',
        dateFormat: 'YYYY-MM-DD',
        vatProvider: '',
        certProvider: ''
      },
      taxSchedule: [],
      chartOfAccounts: [],
      currencies: [],
      treasuryItems: [],
      incomeTaxBrackets: [],
      exciseTaxSchedule: [],
      unitsOfMeasure: taxBuildGlobalUnitsOfMeasure_(activeCountry),
      voucherTypes: taxBuildGlobalVoucherTypes_(activeCountry),
      costItems: taxBuildGlobalCostItems_(activeCountry),
      fixedAssetTypes: taxBuildGlobalFixedAssetTypes_(activeCountry),
      cashFlowCategories: taxBuildGlobalCashFlowCategories_(activeCountry),
      message: 'Địa điểm ' + activeCountry + ' (Global ERP Dynamic): các bảng thuế, biểu thuế thu nhập, thuế TTĐB, hệ thống tài khoản và tiền tệ để trống chờ cấu hình theo quy định quốc gia; đã tự động nạp 5 danh mục vận hành quốc tế (Đơn vị tính, Chứng từ, Khoản mục chi phí, Loại TSCĐ, Mã mục thu chi).'
    };
  }
  const std = String(accStandard || 'TT99').trim().toUpperCase();
  return {
    success: true,
    country: 'VN',
    isVietnam: true,
    pendingConfiguration: false,
    defaults: {
      country: 'VN',
      accStandard: ['TT99', 'TT200', 'TT133'].includes(std) ? std : 'TT99',
      vatRate: '8',
      functionalCurrency: 'VND',
      reportingCurrency: 'USD',
      fxSource: 'VIETCOMBANK',
      dateFormat: 'DD/MM/YYYY',
      vatProvider: 'misa',
      certProvider: 'VNPT-CA'
    },
    taxSchedule: taxBuildVnTaxSchedule_(),
    chartOfAccounts: taxBuildVnChartOfAccounts_(std),
    currencies: taxBuildVnCurrencyCatalog_(),
    treasuryItems: TAX_TREASURY_ITEMS_.slice(),
    incomeTaxBrackets: taxBuildVnIncomeTaxBrackets_(),
    exciseTaxSchedule: taxBuildVnExciseTaxSchedule_(),
    unitsOfMeasure: taxBuildVnUnitsOfMeasure_(),
    voucherTypes: taxBuildVnVoucherTypes_(),
    costItems: taxBuildVnCostItems_(),
    fixedAssetTypes: taxBuildVnFixedAssetTypes_(),
    cashFlowCategories: taxBuildVnCashFlowCategories_(),
    message: 'Áp dụng chuẩn pháp luật Việt Nam hiện hành (TT99/TT200/TT133, Luật Thuế GTGT 48/2024, TNCN, TTĐB, NĐ 123, TT 80, TT 324).'
  };
}

function taxEnsureCatalogSheet_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  }
  return sheet;
}

function taxReplaceSheetRows_(sheet, headers, rows) {
  sheet.clearContents();
  const payload = [headers].concat(rows || []);
  sheet.getRange(1, 1, payload.length, headers.length).setValues(payload);
  if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
}

function taxApplyLocationPreset(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const accStandard = String((payload && payload.accStandard) || 'TT99').trim().toUpperCase();
    const overwrite = payload && payload.overwriteExisting === true;

    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }

    const taxHeaders = [
      'Country', 'TaxCode', 'TaxGroup', 'TaxName', 'EnglishName',
      'AccountCode', 'AccountNature', 'TreasuryItemCode', 'ChapterCode',
      'DefaultRate', 'LegalBasis', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    const coaHeaders = [
      'Country', 'AccountingStandard', 'AccountCode', 'AccountName',
      'AccountNature', 'EnglishName', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    const currHeaders = [
      'Country', 'CurrencyCode', 'CurrencyName', 'ExchangeRate',
      'IsFunctional', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    const incomeTaxHeaders = [
      'Country', 'BracketNo', 'MonthlyFrom', 'MonthlyTo', 'YearlyFrom', 'YearlyTo',
      'TaxRatePercent', 'Note', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];

    const taxSheet = taxEnsureCatalogSheet_(ss, 'TaxSchedule', taxHeaders);
    const coaSheet = taxEnsureCatalogSheet_(ss, 'ChartOfAccounts', coaHeaders);
    const currSheet = taxEnsureCatalogSheet_(ss, 'CurrencyCatalog', currHeaders);
    const incomeTaxSheet = taxEnsureCatalogSheet_(ss, 'IncomeTaxBrackets', incomeTaxHeaders);
    const catalogSheets = Object.keys(TAX_MASTER_CATALOG_DEFS_).map(function(key) {
      const def = TAX_MASTER_CATALOG_DEFS_[key];
      return {
        key: key,
        def: def,
        sheet: taxEnsureCatalogSheet_(ss, def.sheetName, def.headers)
      };
    });
    const now = new Date();
    const actorName = actor.username || actor.email || 'Admin';

    if (country !== 'VN') {
      const statutorySheets = [
        { sheet: taxSheet, headers: taxHeaders },
        { sheet: coaSheet, headers: coaHeaders },
        { sheet: currSheet, headers: currHeaders },
        { sheet: incomeTaxSheet, headers: incomeTaxHeaders }
      ];
      const globalOperationalSheets = [];
      let exciseSheetRef = null;
      catalogSheets.forEach(function(item) {
        if (typeof item.def.buildGlobalPreset === 'function') {
          globalOperationalSheets.push(item);
        } else {
          statutorySheets.push({ sheet: item.sheet, headers: item.def.headers });
          if (item.key === 'excise_tax') exciseSheetRef = item.sheet;
        }
      });

      if (overwrite) {
        statutorySheets.forEach(function(item) {
          taxReplaceSheetRows_(item.sheet, item.headers, []);
        });
      } else {
        // Giữ lại cấu hình tự nhập cho quốc gia non-VN nếu đã có; chỉ xóa preset VN khi chuyển vùng
        statutorySheets.forEach(function(item) {
          if (item.sheet.getLastRow() <= 1) return;
          const existingRows = item.sheet.getDataRange().getValues().slice(1).filter(function(r) {
            return taxNormalizeCountryCode_(r[0]) === country;
          });
          taxReplaceSheetRows_(item.sheet, item.headers, existingRows);
        });
      }

      const opCounts = {};
      globalOperationalSheets.forEach(function(item) {
        const presetRows = item.def.buildGlobalPreset(country).map(function(rowObj) {
          return item.def.toRow(rowObj, country, actorName, now);
        });
        if (overwrite) {
          taxReplaceSheetRows_(item.sheet, item.def.headers, presetRows);
        } else {
          const existingRows = item.sheet.getLastRow() > 1
            ? item.sheet.getDataRange().getValues().slice(1).filter(function(r) {
                return taxNormalizeCountryCode_(r[0]) === country && String(r[1] || '').trim() !== '';
              })
            : [];
          taxReplaceSheetRows_(item.sheet, item.def.headers, existingRows.length > 0 ? existingRows : presetRows);
        }
        opCounts[item.key] = Math.max(0, item.sheet.getLastRow() - 1);
      });

      return {
        success: true,
        country: country,
        isVietnam: false,
        pendingConfiguration: true,
        hasGlobalOperationalDefaults: true,
        taxScheduleCount: Math.max(0, taxSheet.getLastRow() - 1),
        chartOfAccountsCount: Math.max(0, coaSheet.getLastRow() - 1),
        currencyCount: Math.max(0, currSheet.getLastRow() - 1),
        incomeTaxBracketCount: Math.max(0, incomeTaxSheet.getLastRow() - 1),
        exciseTaxCount: exciseSheetRef ? Math.max(0, exciseSheetRef.getLastRow() - 1) : 0,
        unitsOfMeasureCount: opCounts.units_of_measure || 0,
        voucherTypesCount: opCounts.voucher_types || 0,
        costItemsCount: opCounts.cost_items || 0,
        fixedAssetTypesCount: opCounts.fixed_asset_types || 0,
        cashFlowCategoriesCount: opCounts.cash_flow_categories || 0,
        message: 'Đã đặt cấu hình địa điểm ' + country + ' (Global ERP Dynamic): giữ trống bảng thuế/tài khoản/tiền tệ chờ cấu hình theo quốc gia và nạp sẵn 5 danh mục vận hành quốc tế.'
      };
    }

    const vnTaxes = taxBuildVnTaxSchedule_();
    const vnCoa = taxBuildVnChartOfAccounts_(accStandard);
    const vnCurrencies = taxBuildVnCurrencyCatalog_();
    const vnIncomeBrackets = taxBuildVnIncomeTaxBrackets_();

    if (overwrite || taxSheet.getLastRow() <= 1 || taxNormalizeCountryCode_(taxSheet.getRange(2, 1).getValue()) !== 'VN') {
      taxReplaceSheetRows_(taxSheet, taxHeaders, vnTaxes.map(function(t) {
        return [
          'VN', t.taxCode, t.taxGroup, t.taxName, t.englishName,
          t.accountCode, t.accountNature, t.treasuryItemCode, t.chapterCode,
          t.defaultRate, t.legalBasis, t.description, t.status, actorName, now
        ];
      }));
    }
    if (overwrite || coaSheet.getLastRow() <= 1 || taxNormalizeCountryCode_(coaSheet.getRange(2, 1).getValue()) !== 'VN') {
      taxReplaceSheetRows_(coaSheet, coaHeaders, vnCoa.map(function(a) {
        return [
          'VN', a.accountingStandard, a.accountCode, a.accountName,
          a.accountNature, a.englishName, a.description, a.status, actorName, now
        ];
      }));
    }
    if (overwrite || currSheet.getLastRow() <= 1 || taxNormalizeCountryCode_(currSheet.getRange(2, 1).getValue()) !== 'VN') {
      taxReplaceSheetRows_(currSheet, currHeaders, vnCurrencies.map(function(c) {
        return [
          'VN', c.currencyCode, c.currencyName, c.exchangeRate,
          c.isFunctional, c.status, actorName, now
        ];
      }));
    }
    if (overwrite || incomeTaxSheet.getLastRow() <= 1 || taxNormalizeCountryCode_(incomeTaxSheet.getRange(2, 1).getValue()) !== 'VN') {
      taxReplaceSheetRows_(incomeTaxSheet, incomeTaxHeaders, vnIncomeBrackets.map(function(b) {
        return [
          'VN', b.bracketNo, b.monthlyFrom, b.monthlyTo, b.yearlyFrom, b.yearlyTo,
          b.taxRatePercent, b.note, b.status, actorName, now
        ];
      }));
    }
    catalogSheets.forEach(function(item) {
      if (overwrite || item.sheet.getLastRow() <= 1 || taxNormalizeCountryCode_(item.sheet.getRange(2, 1).getValue()) !== 'VN') {
        const presetRows = item.def.buildPreset().map(function(rowObj) {
          return item.def.toRow(rowObj, 'VN', actorName, now);
        });
        taxReplaceSheetRows_(item.sheet, item.def.headers, presetRows);
      }
    });

    return {
      success: true,
      country: 'VN',
      isVietnam: true,
      pendingConfiguration: false,
      taxScheduleCount: vnTaxes.length,
      chartOfAccountsCount: vnCoa.length,
      currencyCount: vnCurrencies.length,
      incomeTaxBracketCount: vnIncomeBrackets.length,
      message: 'Đã áp dụng đầy đủ Bảng thuế, Biểu thuế TNCN, Thuế TTĐB, Hệ thống tài khoản (' + vnCoa.length + ' TK) & các Danh mục chuẩn Việt Nam.'
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('LOCALIZATION_APPLY_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxGetTaxSchedule(token, options) {
  try {
    purchaseRequireActor_(token);
    const ss = getPurchaseSpreadsheet_();
    const opts = options || {};
    const country = taxResolveActiveCountry_(ss, opts.country);
    const sheet = ss.getSheetByName('TaxSchedule');
    if (sheet && sheet.getLastRow() >= 2) {
      const data = sheet.getDataRange().getValues();
      const headers = taxHeaderMap_(data[0]);
      const idx = {
        country: taxColumnIndex_(headers, ['Country']),
        taxCode: taxColumnIndex_(headers, ['TaxCode']),
        taxGroup: taxColumnIndex_(headers, ['TaxGroup']),
        taxName: taxColumnIndex_(headers, ['TaxName']),
        englishName: taxColumnIndex_(headers, ['EnglishName']),
        accountCode: taxColumnIndex_(headers, ['AccountCode']),
        accountNature: taxColumnIndex_(headers, ['AccountNature']),
        treasuryItemCode: taxColumnIndex_(headers, ['TreasuryItemCode']),
        chapterCode: taxColumnIndex_(headers, ['ChapterCode']),
        defaultRate: taxColumnIndex_(headers, ['DefaultRate']),
        legalBasis: taxColumnIndex_(headers, ['LegalBasis']),
        description: taxColumnIndex_(headers, ['Description']),
        status: taxColumnIndex_(headers, ['Status'])
      };
      const rows = [];
      for (let i = 1; i < data.length; i++) {
        const r = data[i];
        const rowCountry = idx.country >= 0 ? taxNormalizeCountryCode_(r[idx.country]) : country;
        const taxCode = idx.taxCode >= 0 ? String(r[idx.taxCode] || '').trim() : '';
        if (!taxCode || (rowCountry && rowCountry !== country)) continue;
        rows.push({
          stt: rows.length + 1,
          country: rowCountry || country,
          taxCode: taxCode,
          taxGroup: idx.taxGroup >= 0 ? String(r[idx.taxGroup] || '').trim() : '',
          taxName: idx.taxName >= 0 ? String(r[idx.taxName] || '').trim() : '',
          englishName: idx.englishName >= 0 ? String(r[idx.englishName] || '').trim() : '',
          accountCode: idx.accountCode >= 0 ? String(r[idx.accountCode] || '').trim() : '',
          accountNature: idx.accountNature >= 0 ? String(r[idx.accountNature] || '').trim() : '',
          treasuryItemCode: idx.treasuryItemCode >= 0 ? String(r[idx.treasuryItemCode] || '').trim() : '',
          chapterCode: idx.chapterCode >= 0 ? String(r[idx.chapterCode] || '').trim() : '',
          defaultRate: idx.defaultRate >= 0 ? String(r[idx.defaultRate] || '').trim() : '',
          legalBasis: idx.legalBasis >= 0 ? String(r[idx.legalBasis] || '').trim() : '',
          description: idx.description >= 0 ? String(r[idx.description] || '').trim() : '',
          status: idx.status >= 0 ? String(r[idx.status] || 'Đang sử dụng').trim() : 'Đang sử dụng'
        });
      }
      if (rows.length > 0 || country !== 'VN') {
        return {
          success: true,
          country: country,
          isVietnam: country === 'VN',
          pendingConfiguration: country !== 'VN' && rows.length === 0,
          fromPreset: false,
          data: rows
        };
      }
    }
    if (country !== 'VN') {
      return {
        success: true,
        country: country,
        isVietnam: false,
        pendingConfiguration: true,
        fromPreset: false,
        data: []
      };
    }
    return {
      success: true,
      country: 'VN',
      isVietnam: true,
      pendingConfiguration: false,
      fromPreset: true,
      data: taxBuildVnTaxSchedule_()
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('TAX_SCHEDULE_READ_ERROR', String(e && e.message || e));
  }
}

function taxSaveTaxScheduleRow(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const taxCode = String(payload && payload.taxCode || '').trim().toUpperCase();
    const taxName = String(payload && payload.taxName || '').trim();
    if (!taxCode || !taxName) {
      throw new Error('INVALID_TAX_SCHEDULE: Mã thuế/phí và Tên sắc thuế là bắt buộc.');
    }
    const headers = [
      'Country', 'TaxCode', 'TaxGroup', 'TaxName', 'EnglishName',
      'AccountCode', 'AccountNature', 'TreasuryItemCode', 'ChapterCode',
      'DefaultRate', 'LegalBasis', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, 'TaxSchedule', headers);
    const values = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
    const matchCode = String((payload && payload.originalTaxCode) || taxCode).trim().toUpperCase();
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][1] || '').trim().toUpperCase() === matchCode) {
        foundRow = i + 1;
        break;
      }
    }
    const row = [
      country,
      taxCode,
      String(payload.taxGroup || 'CUSTOM').trim().toUpperCase(),
      taxName,
      String(payload.englishName || '').trim(),
      String(payload.accountCode || '').trim(),
      String(payload.accountNature || 'Lưỡng tính').trim(),
      String(payload.treasuryItemCode || '').trim(),
      String(payload.chapterCode || '').trim(),
      String(payload.defaultRate || '').trim(),
      String(payload.legalBasis || '').trim(),
      String(payload.description || '').trim(),
      String(payload.status || 'Đang sử dụng').trim(),
      actor.username || actor.email || 'Admin',
      new Date()
    ];
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { success: true, message: 'Đã lưu dòng cấu hình thuế/phí ' + taxCode + '.', taxCode: taxCode, country: country };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('TAX_SCHEDULE_SAVE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxDeleteTaxScheduleRow(taxCode, token, countryArg) {
  let lock;
  try {
    purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, countryArg);
    const cleanCode = String(taxCode || '').trim().toUpperCase();
    if (!cleanCode) throw new Error('INVALID_TAX_SCHEDULE: Thiếu mã thuế cần xóa.');
    const sheet = ss.getSheetByName('TaxSchedule');
    if (!sheet || sheet.getLastRow() <= 1) return { success: true, deleted: 0 };
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const values = sheet.getDataRange().getValues();
    let deleted = 0;
    for (let i = values.length - 1; i >= 1; i--) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][1] || '').trim().toUpperCase() === cleanCode) {
        sheet.deleteRow(i + 1);
        deleted++;
      }
    }
    return { success: true, deleted: deleted, taxCode: cleanCode };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('TAX_SCHEDULE_DELETE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxGetChartOfAccounts(token, options) {
  try {
    purchaseRequireActor_(token);
    const ss = getPurchaseSpreadsheet_();
    const opts = options || {};
    const country = taxResolveActiveCountry_(ss, opts.country);
    const accStandard = String(opts.accStandard || 'TT99').trim().toUpperCase();
    const sheet = ss.getSheetByName('ChartOfAccounts');
    if (sheet && sheet.getLastRow() >= 2) {
      const data = sheet.getDataRange().getValues();
      const headers = taxHeaderMap_(data[0]);
      const idx = {
        country: taxColumnIndex_(headers, ['Country']),
        standard: taxColumnIndex_(headers, ['AccountingStandard']),
        code: taxColumnIndex_(headers, ['AccountCode']),
        name: taxColumnIndex_(headers, ['AccountName']),
        nature: taxColumnIndex_(headers, ['AccountNature']),
        englishName: taxColumnIndex_(headers, ['EnglishName']),
        description: taxColumnIndex_(headers, ['Description']),
        status: taxColumnIndex_(headers, ['Status'])
      };
      const rows = [];
      for (let i = 1; i < data.length; i++) {
        const r = data[i];
        const rowCountry = idx.country >= 0 ? taxNormalizeCountryCode_(r[idx.country]) : country;
        const code = idx.code >= 0 ? String(r[idx.code] || '').trim() : '';
        if (!code || (rowCountry && rowCountry !== country)) continue;
        rows.push({
          stt: rows.length + 1,
          country: rowCountry || country,
          accountingStandard: idx.standard >= 0 ? String(r[idx.standard] || '').trim() : '',
          accountCode: code,
          accountName: idx.name >= 0 ? String(r[idx.name] || '').trim() : '',
          accountNature: idx.nature >= 0 ? String(r[idx.nature] || '').trim() : '',
          englishName: idx.englishName >= 0 ? String(r[idx.englishName] || '').trim() : '',
          description: idx.description >= 0 ? String(r[idx.description] || '').trim() : '',
          status: idx.status >= 0 ? String(r[idx.status] || 'Đang sử dụng').trim() : 'Đang sử dụng'
        });
      }
      if (rows.length > 0 || country !== 'VN') {
        return {
          success: true,
          country: country,
          isVietnam: country === 'VN',
          pendingConfiguration: country !== 'VN' && rows.length === 0,
          fromPreset: false,
          data: rows
        };
      }
    }
    if (country !== 'VN') {
      return {
        success: true,
        country: country,
        isVietnam: false,
        pendingConfiguration: true,
        fromPreset: false,
        data: []
      };
    }
    return {
      success: true,
      country: 'VN',
      isVietnam: true,
      pendingConfiguration: false,
      fromPreset: true,
      data: taxBuildVnChartOfAccounts_(accStandard)
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('COA_READ_ERROR', String(e && e.message || e));
  }
}

function taxSaveChartAccount(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const accountCode = String(payload && payload.accountCode || '').trim();
    const accountName = String(payload && payload.accountName || '').trim();
    if (!/^[A-Za-z0-9._-]{2,16}$/.test(accountCode) || !accountName) {
      throw new Error('INVALID_ACCOUNT: Số tài khoản và Tên tài khoản là bắt buộc.');
    }
    const headers = [
      'Country', 'AccountingStandard', 'AccountCode', 'AccountName',
      'AccountNature', 'EnglishName', 'Description', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, 'ChartOfAccounts', headers);
    const values = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
    const matchCode = String((payload && payload.originalAccountCode) || accountCode).trim().toUpperCase();
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][2] || '').trim().toUpperCase() === matchCode) {
        foundRow = i + 1;
        break;
      }
    }
    const row = [
      country,
      String(payload.accountingStandard || (country === 'VN' ? 'TT99' : 'CUSTOM')).trim().toUpperCase(),
      accountCode,
      accountName,
      String(payload.accountNature || 'Lưỡng tính').trim(),
      String(payload.englishName || '').trim(),
      String(payload.description || '').trim(),
      String(payload.status || 'Đang sử dụng').trim(),
      actor.username || actor.email || 'Admin',
      new Date()
    ];
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { success: true, message: 'Đã lưu tài khoản ' + accountCode + '.', accountCode: accountCode, country: country };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('COA_SAVE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxGetCurrencyCatalog(token, options) {
  try {
    purchaseRequireActor_(token);
    const ss = getPurchaseSpreadsheet_();
    const opts = options || {};
    const country = taxResolveActiveCountry_(ss, opts.country);
    const sheet = ss.getSheetByName('CurrencyCatalog');
    if (sheet && sheet.getLastRow() >= 2) {
      const data = sheet.getDataRange().getValues();
      const headers = taxHeaderMap_(data[0]);
      const idx = {
        country: taxColumnIndex_(headers, ['Country']),
        code: taxColumnIndex_(headers, ['CurrencyCode']),
        name: taxColumnIndex_(headers, ['CurrencyName']),
        rate: taxColumnIndex_(headers, ['ExchangeRate']),
        isFunctional: taxColumnIndex_(headers, ['IsFunctional']),
        status: taxColumnIndex_(headers, ['Status'])
      };
      const rows = [];
      for (let i = 1; i < data.length; i++) {
        const r = data[i];
        const rowCountry = idx.country >= 0 ? taxNormalizeCountryCode_(r[idx.country]) : country;
        const code = idx.code >= 0 ? String(r[idx.code] || '').trim().toUpperCase() : '';
        if (!code || (rowCountry && rowCountry !== country)) continue;
        const funcRaw = idx.isFunctional >= 0 ? r[idx.isFunctional] : false;
        rows.push({
          stt: rows.length + 1,
          country: rowCountry || country,
          currencyCode: code,
          currencyName: idx.name >= 0 ? String(r[idx.name] || '').trim() : '',
          exchangeRate: idx.rate >= 0 ? (Number(r[idx.rate]) || 0) : 1,
          isFunctional: funcRaw === true || String(funcRaw || '').trim().toUpperCase() === 'TRUE',
          status: idx.status >= 0 ? String(r[idx.status] || 'Ngừng sử dụng').trim() : 'Ngừng sử dụng'
        });
      }
      if (rows.length > 0 || country !== 'VN') {
        return {
          success: true,
          country: country,
          isVietnam: country === 'VN',
          pendingConfiguration: country !== 'VN' && rows.length === 0,
          fromPreset: false,
          data: rows
        };
      }
    }
    if (country !== 'VN') {
      return {
        success: true,
        country: country,
        isVietnam: false,
        pendingConfiguration: true,
        fromPreset: false,
        data: []
      };
    }
    return {
      success: true,
      country: 'VN',
      isVietnam: true,
      pendingConfiguration: false,
      fromPreset: true,
      data: taxBuildVnCurrencyCatalog_()
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('CURRENCY_READ_ERROR', String(e && e.message || e));
  }
}

function taxSaveCurrencyRow(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const currencyCode = String(payload && payload.currencyCode || '').trim().toUpperCase();
    const currencyName = String(payload && payload.currencyName || '').trim();
    const exchangeRate = Number(payload && payload.exchangeRate);
    if (!/^[A-Z]{3,6}$/.test(currencyCode) || !currencyName || !isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('INVALID_CURRENCY: Mã loại tiền (3-6 ký tự), Tên loại tiền và Tỷ giá > 0 là bắt buộc.');
    }
    const headers = [
      'Country', 'CurrencyCode', 'CurrencyName', 'ExchangeRate',
      'IsFunctional', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, 'CurrencyCatalog', headers);
    const values = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][1] || '').trim().toUpperCase() === currencyCode) {
        foundRow = i + 1;
        break;
      }
    }
    const row = [
      country,
      currencyCode,
      currencyName,
      exchangeRate,
      payload.isFunctional === true,
      String(payload.status || 'Đang sử dụng').trim(),
      actor.username || actor.email || 'Admin',
      new Date()
    ];
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { success: true, message: 'Đã lưu loại tiền ' + currencyCode + '.', currencyCode: currencyCode, country: country };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('CURRENCY_SAVE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxGetIncomeTaxBrackets(token, options) {
  try {
    purchaseRequireActor_(token);
    const ss = getPurchaseSpreadsheet_();
    const opts = options || {};
    const country = taxResolveActiveCountry_(ss, opts.country);
    const sheet = ss.getSheetByName('IncomeTaxBrackets');
    if (sheet && sheet.getLastRow() >= 2) {
      const data = sheet.getDataRange().getValues();
      const rows = [];
      for (let i = 1; i < data.length; i++) {
        const r = data[i];
        const rowCountry = taxNormalizeCountryCode_(r[0]) || country;
        const bracketNo = Number(r[1]);
        if (!Number.isInteger(bracketNo) || bracketNo < 1 || (rowCountry && rowCountry !== country)) continue;
        rows.push({
          stt: rows.length + 1,
          country: rowCountry,
          bracketNo: bracketNo,
          monthlyFrom: r[2] === '' || r[2] === null ? '' : Number(r[2]),
          monthlyTo: r[3] === '' || r[3] === null ? '' : Number(r[3]),
          yearlyFrom: r[4] === '' || r[4] === null ? '' : Number(r[4]),
          yearlyTo: r[5] === '' || r[5] === null ? '' : Number(r[5]),
          taxRatePercent: Number(r[6]) || 0,
          note: String(r[7] || '').trim(),
          status: String(r[8] || 'Đang sử dụng').trim()
        });
      }
      rows.sort(function(a, b) { return a.bracketNo - b.bracketNo; });
      rows.forEach(function(item, idx) { item.stt = idx + 1; });
      if (rows.length > 0 || country !== 'VN') {
        return {
          success: true,
          country: country,
          isVietnam: country === 'VN',
          pendingConfiguration: country !== 'VN' && rows.length === 0,
          fromPreset: false,
          data: rows
        };
      }
    }
    if (country !== 'VN') {
      return {
        success: true,
        country: country,
        isVietnam: false,
        pendingConfiguration: true,
        fromPreset: false,
        data: []
      };
    }
    return {
      success: true,
      country: 'VN',
      isVietnam: true,
      pendingConfiguration: false,
      fromPreset: true,
      data: taxBuildVnIncomeTaxBrackets_()
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('INCOME_TAX_READ_ERROR', String(e && e.message || e));
  }
}

function taxSaveIncomeTaxBracket(payload, token) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const bracketNo = Number(payload && payload.bracketNo);
    const taxRatePercent = Number(payload && payload.taxRatePercent);
    const parseOptNum = function(v) {
      if (v === '' || v === null || v === undefined) return '';
      const n = Number(v);
      return isFinite(n) && n >= 0 ? n : NaN;
    };
    const monthlyFrom = parseOptNum(payload && payload.monthlyFrom);
    const monthlyTo = parseOptNum(payload && payload.monthlyTo);
    let yearlyFrom = parseOptNum(payload && payload.yearlyFrom);
    let yearlyTo = parseOptNum(payload && payload.yearlyTo);
    if (yearlyFrom === '' && monthlyFrom !== '' && isFinite(monthlyFrom)) yearlyFrom = monthlyFrom * 12;
    if (yearlyTo === '' && monthlyTo !== '' && isFinite(monthlyTo)) yearlyTo = monthlyTo * 12;

    if (!Number.isInteger(bracketNo) || bracketNo < 1 || !isFinite(taxRatePercent) || taxRatePercent < 0 || taxRatePercent > 100 ||
        Number.isNaN(monthlyFrom) || Number.isNaN(monthlyTo) || Number.isNaN(yearlyFrom) || Number.isNaN(yearlyTo)) {
      throw new Error('INVALID_INCOME_TAX_BRACKET: Bậc thuế (>= 1), ngưỡng thu nhập (>= 0) và thuế suất (0-100%) phải hợp lệ.');
    }
    const headers = [
      'Country', 'BracketNo', 'MonthlyFrom', 'MonthlyTo', 'YearlyFrom', 'YearlyTo',
      'TaxRatePercent', 'Note', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, 'IncomeTaxBrackets', headers);
    // Nếu đang chỉnh sửa từ preset VN lần đầu mà sheet chưa có dữ liệu VN -> materialize preset trước để không mất các bậc khác
    if (country === 'VN' && sheet.getLastRow() <= 1) {
      const nowInit = new Date();
      const actorInit = actor.username || actor.email || 'Admin';
      const presetRows = taxBuildVnIncomeTaxBrackets_().map(function(b) {
        return [
          'VN', b.bracketNo, b.monthlyFrom, b.monthlyTo, b.yearlyFrom, b.yearlyTo,
          b.taxRatePercent, b.note, b.status, actorInit, nowInit
        ];
      });
      taxReplaceSheetRows_(sheet, headers, presetRows);
    }
    const values = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
    const matchBracket = payload && payload.originalBracketNo !== undefined && payload.originalBracketNo !== ''
      ? Number(payload.originalBracketNo)
      : bracketNo;
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (taxNormalizeCountryCode_(values[i][0]) === country && Number(values[i][1]) === matchBracket) {
        foundRow = i + 1;
        break;
      }
    }
    const row = [
      country,
      bracketNo,
      monthlyFrom,
      monthlyTo,
      yearlyFrom,
      yearlyTo,
      taxRatePercent,
      String((payload && payload.note) || '').trim(),
      String((payload && payload.status) || 'Đang sử dụng').trim(),
      actor.username || actor.email || 'Admin',
      new Date()
    ];
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { success: true, message: 'Đã lưu bậc thuế thu nhập #' + bracketNo + '.', bracketNo: bracketNo, country: country };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('INCOME_TAX_SAVE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxDeleteIncomeTaxBracket(bracketNo, token, countryArg) {
  let lock;
  try {
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, countryArg);
    const num = Number(bracketNo);
    if (!Number.isInteger(num) || num < 1) throw new Error('INVALID_INCOME_TAX_BRACKET: Bậc thuế cần xóa không hợp lệ.');
    const headers = [
      'Country', 'BracketNo', 'MonthlyFrom', 'MonthlyTo', 'YearlyFrom', 'YearlyTo',
      'TaxRatePercent', 'Note', 'Status', 'UpdatedBy', 'UpdatedAt'
    ];
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, 'IncomeTaxBrackets', headers);
    if (country === 'VN' && sheet.getLastRow() <= 1) {
      const nowInit = new Date();
      const actorInit = actor.username || actor.email || 'Admin';
      taxReplaceSheetRows_(sheet, headers, taxBuildVnIncomeTaxBrackets_().map(function(b) {
        return ['VN', b.bracketNo, b.monthlyFrom, b.monthlyTo, b.yearlyFrom, b.yearlyTo, b.taxRatePercent, b.note, b.status, actorInit, nowInit];
      }));
    }
    const values = sheet.getDataRange().getValues();
    let deleted = 0;
    for (let i = values.length - 1; i >= 1; i--) {
      if (taxNormalizeCountryCode_(values[i][0]) === country && Number(values[i][1]) === num) {
        sheet.deleteRow(i + 1);
        deleted++;
      }
    }
    return { success: true, deleted: deleted, bracketNo: num };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('INCOME_TAX_DELETE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxGetMasterCatalog(catalogKey, token, options) {
  try {
    purchaseRequireActor_(token);
    const key = String(catalogKey || '').trim().toLowerCase();
    if (key === 'income_tax_brackets') return taxGetIncomeTaxBrackets(token, options);
    const def = TAX_MASTER_CATALOG_DEFS_[key];
    if (!def) return taxReportError_('INVALID_CATALOG', 'Danh mục cấu hình không tồn tại: ' + catalogKey);
    const ss = getPurchaseSpreadsheet_();
    const opts = options || {};
    const country = taxResolveActiveCountry_(ss, opts.country);
    const sheet = ss.getSheetByName(def.sheetName);
    if (sheet && sheet.getLastRow() >= 2) {
      const values = sheet.getDataRange().getValues();
      const rows = [];
      for (let i = 1; i < values.length; i++) {
        const r = values[i];
        const rowCountry = taxNormalizeCountryCode_(r[0]) || country;
        const rowKey = String(r[1] || '').trim();
        if (!rowKey || (rowCountry && rowCountry !== country)) continue;
        rows.push(def.fromRow(r, rows.length + 1, rowCountry));
      }
      if (rows.length > 0) {
        return {
          success: true,
          catalogKey: key,
          country: country,
          isVietnam: country === 'VN',
          pendingConfiguration: false,
          fromPreset: false,
          isGlobalDefault: false,
          data: rows
        };
      }
    }
    const presetData = taxBuildCatalogPreset_(def, country);
    if (presetData.length > 0) {
      return {
        success: true,
        catalogKey: key,
        country: country,
        isVietnam: country === 'VN',
        pendingConfiguration: false,
        fromPreset: true,
        isGlobalDefault: country !== 'VN',
        data: presetData
      };
    }
    return {
      success: true,
      catalogKey: key,
      country: country,
      isVietnam: false,
      pendingConfiguration: true,
      fromPreset: false,
      isGlobalDefault: false,
      data: []
    };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('MASTER_CATALOG_READ_ERROR', String(e && e.message || e));
  }
}

function taxEnsureCountryCatalogSeeded_(sheet, def, country, actorName, now) {
  const existingAll = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
  const hasCountryRows = existingAll.slice(1).some(function(r) {
    return taxNormalizeCountryCode_(r[0]) === country && String(r[1] || '').trim() !== '';
  });
  if (hasCountryRows) return;
  const presetItems = taxBuildCatalogPreset_(def, country);
  if (!presetItems.length) return;
  const presetRows = presetItems.map(function(item) {
    return def.toRow(item, country, actorName, now);
  });
  if (sheet.getLastRow() <= 1) {
    taxReplaceSheetRows_(sheet, def.headers, presetRows);
  } else {
    sheet.getRange(sheet.getLastRow() + 1, 1, presetRows.length, def.headers.length).setValues(presetRows);
  }
}

function taxSaveMasterCatalogRow(catalogKey, payload, token) {
  let lock;
  try {
    const key = String(catalogKey || '').trim().toLowerCase();
    if (key === 'income_tax_brackets') return taxSaveIncomeTaxBracket(payload, token);
    const def = TAX_MASTER_CATALOG_DEFS_[key];
    if (!def) return taxReportError_('INVALID_CATALOG', 'Danh mục cấu hình không tồn tại: ' + catalogKey);
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, payload && payload.country);
    const actorName = actor.username || actor.email || 'Admin';
    const now = new Date();
    const row = def.toRow(payload || {}, country, actorName, now);
    const primaryVal = String(row[1] || '').trim();

    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, def.sheetName, def.headers);
    taxEnsureCountryCatalogSeeded_(sheet, def, country, actorName, now);
    const values = sheet.getLastRow() > 1 ? sheet.getDataRange().getValues() : [];
    const matchKey = String((payload && payload.originalKey) || primaryVal).trim().toUpperCase();
    let foundRow = -1;
    for (let i = 1; i < values.length; i++) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][1] || '').trim().toUpperCase() === matchKey) {
        foundRow = i + 1;
        break;
      }
    }
    if (foundRow > 0) sheet.getRange(foundRow, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return { success: true, message: 'Đã lưu dòng cấu hình ' + primaryVal + '.', catalogKey: key, key: primaryVal, country: country };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('MASTER_CATALOG_SAVE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function taxDeleteMasterCatalogRow(catalogKey, rowKey, token, countryArg) {
  let lock;
  try {
    const key = String(catalogKey || '').trim().toLowerCase();
    if (key === 'income_tax_brackets') return taxDeleteIncomeTaxBracket(rowKey, token, countryArg);
    const def = TAX_MASTER_CATALOG_DEFS_[key];
    if (!def) return taxReportError_('INVALID_CATALOG', 'Danh mục cấu hình không tồn tại: ' + catalogKey);
    const actor = purchaseRequireActor_(token, TAX_ROLES_);
    const ss = getPurchaseSpreadsheet_();
    const country = taxResolveActiveCountry_(ss, countryArg);
    const cleanKey = String(rowKey || '').trim().toUpperCase();
    if (!cleanKey) throw new Error('INVALID_CATALOG_KEY: Thiếu mã dòng cần xóa.');

    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    const sheet = taxEnsureCatalogSheet_(ss, def.sheetName, def.headers);
    const actorName = actor.username || actor.email || 'Admin';
    const now = new Date();
    taxEnsureCountryCatalogSeeded_(sheet, def, country, actorName, now);
    const values = sheet.getDataRange().getValues();
    let deleted = 0;
    for (let i = values.length - 1; i >= 1; i--) {
      if (taxNormalizeCountryCode_(values[i][0]) === country &&
          String(values[i][1] || '').trim().toUpperCase() === cleanKey) {
        sheet.deleteRow(i + 1);
        deleted++;
      }
    }
    return { success: true, deleted: deleted, catalogKey: key, key: cleanKey };
  } catch (e) {
    if (e && e.success === false) return e;
    return taxReportError_('MASTER_CATALOG_DELETE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

/**
 * 2. LẤY DANH SÁCH TỜ KHAI THUẾ (TAX DECLARATIONS)
 */
function taxGetDeclarations(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxDeclarations');
  if (!sheet) return { success: true, data: [] };
  if (sheet.getLastRow() < 1) return taxReportError_('SCHEMA_MISMATCH', 'Bảng TaxDeclarations chưa có hàng tiêu đề.');
  const opts = options || {};
  const data = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(data[0]);
  const columns = {
    code: taxColumnIndex_(headers, ['DeclarationCode']),
    type: taxColumnIndex_(headers, ['TaxType']),
    period: taxColumnIndex_(headers, ['Period']),
    year: taxColumnIndex_(headers, ['Year']),
    quarterOrMonth: taxColumnIndex_(headers, ['QuarterOrMonth']),
    submissionDate: taxColumnIndex_(headers, ['SubmissionDate']),
    status: taxColumnIndex_(headers, ['Status']),
    revenueKct: taxColumnIndex_(headers, ['RevenueKct']),
    revenue0: taxColumnIndex_(headers, ['Revenue0']),
    revenue5: taxColumnIndex_(headers, ['Revenue5']),
    tax5: taxColumnIndex_(headers, ['Tax5']),
    revenue8: taxColumnIndex_(headers, ['Revenue8']),
    tax8: taxColumnIndex_(headers, ['Tax8']),
    revenue10: taxColumnIndex_(headers, ['Revenue10']),
    tax10: taxColumnIndex_(headers, ['Tax10']),
    totalTaxPayable: taxColumnIndex_(headers, ['TotalTaxPayable']),
    notes: taxColumnIndex_(headers, ['Notes']),
    createdBy: taxColumnIndex_(headers, ['CreatedBy']),
    createdAt: taxColumnIndex_(headers, ['CreatedAt'])
  };
  const missing = Object.keys(columns).filter(function(key) { return columns[key] < 0; });
  if (missing.length) {
    return taxReportError_('SCHEMA_MISMATCH', 'TaxDeclarations thiếu cột bắt buộc: ' + missing.join(', ') + '.');
  }
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(row[columns.code] || '').trim();
    if (!code) continue;

    const taxType = String(row[columns.type] || '').trim().toUpperCase();
    const period = String(row[columns.period] || '').trim();
    const year = Number(row[columns.year]);
    const status = String(row[columns.status] || 'DRAFT').trim().toUpperCase();
    const numericFields = ['revenueKct', 'revenue0', 'revenue5', 'tax5', 'revenue8', 'tax8', 'revenue10', 'tax10', 'totalTaxPayable'];
    const hasInvalidAmount = numericFields.some(function(key) {
      const value = row[columns[key]];
      return value !== '' && !isFinite(Number(value));
    });
    if (!Number.isInteger(year) || !isFinite(year) || hasInvalidAmount) {
      return taxReportError_('INVALID_SOURCE_DATA', 'TaxDeclarations có năm hoặc số tiền không hợp lệ tại dòng ' + (i + 1) + '.');
    }

    if (opts.taxType && opts.taxType.toUpperCase() !== taxType) continue;
    if (opts.period && opts.period !== period) continue;
    if (opts.year && opts.year !== year) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;

    list.push({
      declarationCode: code,
      taxType: taxType,
      period: period,
      year: year,
      quarterOrMonth: String(row[columns.quarterOrMonth] || '').trim(),
      submissionDate: row[columns.submissionDate] ? String(row[columns.submissionDate]).trim() : '',
      status: status,
      revenueKct: row[columns.revenueKct] === '' ? null : Number(row[columns.revenueKct]),
      revenue0: row[columns.revenue0] === '' ? null : Number(row[columns.revenue0]),
      revenue5: row[columns.revenue5] === '' ? null : Number(row[columns.revenue5]),
      tax5: row[columns.tax5] === '' ? null : Number(row[columns.tax5]),
      revenue8: row[columns.revenue8] === '' ? null : Number(row[columns.revenue8]),
      tax8: row[columns.tax8] === '' ? null : Number(row[columns.tax8]),
      revenue10: row[columns.revenue10] === '' ? null : Number(row[columns.revenue10]),
      tax10: row[columns.tax10] === '' ? null : Number(row[columns.tax10]),
      totalTaxPayable: row[columns.totalTaxPayable] === '' ? null : Number(row[columns.totalTaxPayable]),
      notes: String(row[columns.notes] || '').trim(),
      createdBy: String(row[columns.createdBy] || '').trim(),
      createdAt: String(row[columns.createdAt] || '').trim()
    });
  }

  return { success: true, data: list };
}

/**
 * 3. LƯU / CẬP NHẬT TỜ KHAI THUẾ
 */
function taxSaveDeclaration(token, declData) {
  const actor = purchaseRequireActor_(token, TAX_ROLES_);
  if (!declData || !declData.taxType || !declData.period) {
    throw new Error('Thiếu thông tin loại thuế hoặc kỳ kê khai.');
  }

  const now = new Date();
  const nowStr = now.toISOString();
  const taxType = String(declData.taxType).toUpperCase();
  const period = String(declData.period).trim();
  const year = Number(declData.year) || now.getFullYear();
  if (taxType !== 'GTGT') {
    return taxReportError_('UNSUPPORTED_TAX_TYPE', 'Chỉ hỗ trợ lưu tờ khai GTGT sau khi backend đã tính lại từ chứng từ nguồn.');
  }
  const report = taxGetVatDeclarationData(period, year, token);
  if (!report || !report.success || !report.data || !report.data.summary) {
    return report || taxReportError_('REPORT_INCOMPLETE', 'Không thể xác minh số liệu tờ khai từ chứng từ nguồn.');
  }
  const requestedStatus = String(declData.status || 'DRAFT').trim().toUpperCase();
  const isComplete = report.data.meta && report.data.meta.completeness === 'READY';
  if (requestedStatus !== 'DRAFT' && !isComplete) {
    return taxReportError_('REPORT_INCOMPLETE', 'Chưa thể xác nhận tờ khai khi còn chỉ tiêu chưa đối soát; hãy lưu dưới dạng bản nháp.');
  }

  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxDeclarations');
  if (!sheet) return taxReportError_('SOURCE_MISSING', 'Chưa khởi tạo bảng TaxDeclarations.');
  const code = String(declData.declarationCode || ('TK-' + taxType + '-' + period.replace(/\s+/g, '') + '-' + year)).trim();

  const data = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(data[0]);
  const codeIdx = taxColumnIndex_(headers, ['DeclarationCode']);
  if (codeIdx < 0) return taxReportError_('SCHEMA_MISMATCH', 'TaxDeclarations thiếu cột DeclarationCode.');
  let existingIndex = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][codeIdx] || '').trim() === code) {
      existingIndex = i + 1;
      break;
    }
  }

  const summary = report.data.summary;
  const persistedStatus = isComplete ? requestedStatus : 'DRAFT';
  const record = {
    DeclarationCode: code,
    TaxType: taxType,
    Period: period,
    Year: year,
    QuarterOrMonth: String(declData.quarterOrMonth || '').trim(),
    SubmissionDate: declData.submissionDate || now.toISOString().split('T')[0],
    Status: persistedStatus,
    RevenueKct: summary.revKct === null ? '' : summary.revKct,
    Revenue0: summary.rev0 === null ? '' : summary.rev0,
    Revenue5: summary.rev5 === null ? '' : summary.rev5,
    Tax5: summary.tax5 === null ? '' : summary.tax5,
    Revenue8: summary.rev8 === null ? '' : summary.rev8,
    Tax8: summary.tax8 === null ? '' : summary.tax8,
    Revenue10: summary.rev10 === null ? '' : summary.rev10,
    Tax10: summary.tax10 === null ? '' : summary.tax10,
    TotalTaxPayable: summary.taxPayable === null ? '' : summary.taxPayable,
    Notes: String(declData.notes || '').trim()
  };
  if (existingIndex < 1) {
    record.CreatedBy = actor.name || actor.email || 'Admin';
    record.CreatedAt = nowStr;
  }
  const writeResult = taxWriteRecordByHeader_(sheet, record, [
    'DeclarationCode', 'TaxType', 'Period', 'Year', 'QuarterOrMonth',
    'SubmissionDate', 'Status', 'RevenueKct', 'Revenue0', 'Revenue5',
    'Tax5', 'Revenue8', 'Tax8', 'Revenue10', 'Tax10', 'TotalTaxPayable',
    'Notes', 'CreatedBy', 'CreatedAt'
  ], existingIndex);
  if (!writeResult.success) return writeResult;

  return {
    success: true,
    code: isComplete ? 'OK' : 'DRAFT_INCOMPLETE',
    message: (isComplete ? 'Đã lưu tờ khai thuế: ' : 'Đã lưu bản nháp chưa đủ dữ liệu: ') + code,
    declarationCode: code
  };
}

/**
 * 4. LẤY DANH SÁCH GIẤY NỘP TIỀN THUẾ (TAX PAYMENTS)
 */
function taxGetPayments(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxPayments');
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const opts = options || {};
  const data = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(data[0]);
  const columns = {
    code: taxColumnIndex_(headers, ['PaymentCode']),
    itemCode: taxColumnIndex_(headers, ['TreasuryItemCode']),
    itemName: taxColumnIndex_(headers, ['TreasuryItemName']),
    period: taxColumnIndex_(headers, ['Period']),
    amount: taxColumnIndex_(headers, ['Amount']),
    date: taxColumnIndex_(headers, ['PaymentDate']),
    method: taxColumnIndex_(headers, ['PaymentMethod']),
    bank: taxColumnIndex_(headers, ['BankAccount']),
    reference: taxColumnIndex_(headers, ['ReferenceNo']),
    status: taxColumnIndex_(headers, ['Status']),
    notes: taxColumnIndex_(headers, ['Notes']),
    createdBy: taxColumnIndex_(headers, ['CreatedBy']),
    createdAt: taxColumnIndex_(headers, ['CreatedAt'])
  };
  const required = ['code', 'itemCode', 'period', 'amount', 'date', 'status'];
  const missing = required.filter(function(key) { return columns[key] < 0; });
  if (missing.length) {
    return taxReportError_('SCHEMA_MISMATCH', 'TaxPayments thiếu cột bắt buộc: ' + missing.join(', ') + '.');
  }
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(row[columns.code] || '').trim();
    if (!code) continue;

    const itemCode = String(row[columns.itemCode] || '').trim();
    const period = String(row[columns.period] || '').trim();
    const status = String(row[columns.status] || '').trim().toUpperCase();
    const paymentDate = row[columns.date];
    const amount = Number(row[columns.amount]);
    if (!isFinite(amount) || !taxDateKey_(paymentDate)) {
      return taxReportError_('INVALID_SOURCE_DATA', 'TaxPayments có ngày hoặc số tiền không hợp lệ tại dòng ' + (i + 1) + '.');
    }

    if (opts.treasuryItemCode && opts.treasuryItemCode !== itemCode) continue;
    if (opts.period && opts.period !== period) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;
    if (opts.year && !taxMatchesPeriod_(paymentDate, 'ALL', opts.year)) continue;

    list.push({
      paymentCode: code,
      treasuryItemCode: itemCode,
      treasuryItemName: columns.itemName >= 0 ? String(row[columns.itemName] || '').trim() : '',
      period: period,
      amount: amount,
      paymentDate: taxDateKey_(paymentDate),
      paymentMethod: columns.method >= 0 ? String(row[columns.method] || '').trim() : '',
      bankAccount: columns.bank >= 0 ? String(row[columns.bank] || '').trim() : '',
      referenceNo: columns.reference >= 0 ? String(row[columns.reference] || '').trim() : '',
      status: status,
      notes: columns.notes >= 0 ? String(row[columns.notes] || '').trim() : '',
      createdBy: columns.createdBy >= 0 ? String(row[columns.createdBy] || '').trim() : '',
      createdAt: columns.createdAt >= 0 ? String(row[columns.createdAt] || '').trim() : ''
    });
  }

  return { success: true, data: list };
}

/**
 * 5. LƯU CHỨNG TỪ NỘP THUẾ (GIẤY NỘP TIỀN KHO BẠC)
 */
function taxSavePayment(token, paymentData) {
  const actor = purchaseRequireActor_(token, TAX_ROLES_);
  const amount = Number(paymentData && paymentData.amount);
  if (!paymentData || !paymentData.treasuryItemCode || !isFinite(amount) || amount <= 0) {
    throw new Error('Thiếu thông tin tiểu mục nộp ngân sách hoặc số tiền.');
  }
  const paymentDate = taxDateKey_(paymentData.paymentDate || new Date());
  if (!paymentDate) throw new Error('Ngày nộp thuế không hợp lệ.');
  const status = String(paymentData.status || 'COMPLETED').trim().toUpperCase();
  if (['DRAFT', 'SUBMITTED', 'COMPLETED', 'PAID', 'SUCCESS', 'POSTED', 'VOID', 'CANCELLED'].indexOf(status) === -1) {
    throw new Error('Trạng thái giấy nộp tiền không hợp lệ.');
  }

  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxPayments');

  const now = new Date();
  const code = String(paymentData.paymentCode || ('GNT-' + Date.now().toString().slice(-6))).trim();
  if (!code) throw new Error('Mã giấy nộp tiền không được để trống.');
  const treasuryItemCode = String(paymentData.treasuryItemCode).trim();
  const item = TAX_TREASURY_ITEMS_.find(t => t.code === treasuryItemCode);
  if (!item) throw new Error('Tiểu mục nộp ngân sách không tồn tại trong danh mục ERP.');
  const period = String(paymentData.period || '').trim();
  if (!period) throw new Error('Kỳ nộp thuế là bắt buộc.');

  if (!sheet) return taxReportError_('SOURCE_MISSING', 'Chưa khởi tạo bảng TaxPayments.');
  const data = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(data[0]);
  const codeIdx = taxColumnIndex_(headers, ['PaymentCode']);
  if (codeIdx < 0) return taxReportError_('SCHEMA_MISMATCH', 'TaxPayments thiếu cột PaymentCode.');
  let existingRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][codeIdx] || '').trim() === code) {
      existingRow = i + 1;
      break;
    }
  }
  const record = {
    PaymentCode: code,
    TreasuryItemCode: treasuryItemCode,
    TreasuryItemName: item.name,
    Period: period,
    Amount: amount,
    PaymentDate: paymentDate,
    PaymentMethod: String(paymentData.paymentMethod || 'BANK_TRANSFER').trim(),
    BankAccount: String(paymentData.bankAccount || '').trim(),
    ReferenceNo: String(paymentData.referenceNo || '').trim(),
    Status: status,
    Notes: String(paymentData.notes || '').trim()
  };
  if (existingRow < 1) {
    record.CreatedBy = actor.name || actor.email || 'Admin';
    record.CreatedAt = now.toISOString();
  }
  const writeResult = taxWriteRecordByHeader_(sheet, record, [
    'PaymentCode', 'TreasuryItemCode', 'TreasuryItemName', 'Period', 'Amount',
    'PaymentDate', 'PaymentMethod', 'BankAccount', 'ReferenceNo', 'Status',
    'Notes', 'CreatedBy', 'CreatedAt'
  ], existingRow);
  if (!writeResult.success) return writeResult;

  return {
    success: true,
    message: (existingRow > 0 ? 'Đã cập nhật' : 'Đã ghi nhận') + ' giấy nộp tiền thuế: ' + code,
    paymentCode: code
  };
}

/**
 * 6. TÍNH TOÁN BÓC TÁCH THUẾ GTGT ĐẦU RA (OUTPUT VAT THEO THÔNG TƯ 80)
 * Bóc tách theo thuế suất: KCT, 0%, 5%, 8%, 10% từ bảng VatInvoices & SalesOrders
 */
function taxComputeOutputVat(token, period, year) {
  try {
    purchaseRequireActor_(token);
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'ALL').trim().toUpperCase();
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName('VatInvoices');
    if (!sheet) return taxReportError_('SOURCE_MISSING', 'Không tìm thấy bảng hóa đơn VAT (VatInvoices).');
    if (sheet.getLastRow() < 1) return taxReportError_('SCHEMA_MISMATCH', 'Bảng VatInvoices chưa có hàng tiêu đề.');

    const data = sheet.getDataRange().getValues();
    const headers = taxHeaderMap_(data[0]);
    const dateIdx = taxColumnIndex_(headers, ['InvoiceDate', 'IssueDate', 'Date']);
    const numberIdx = taxColumnIndex_(headers, ['InvoiceNo', 'InvoiceNumber', 'Number']);
    const subtotalIdx = taxColumnIndex_(headers, ['Subtotal', 'TaxableAmount', 'AmountBeforeTax']);
    const rateIdx = taxColumnIndex_(headers, ['TaxRate', 'VatRate', 'VatPercent']);
    const taxIdx = taxColumnIndex_(headers, ['TaxAmount', 'VatAmount']);
    const statusIdx = taxColumnIndex_(headers, ['Status', 'ProviderStatus']);
    const breakdownIdx = taxColumnIndex_(headers, ['TaxBreakdownJson']);
    const required = [
      ['ngày hóa đơn', dateIdx], ['số hóa đơn', numberIdx], ['doanh thu trước thuế', subtotalIdx],
      ['thuế suất', rateIdx], ['tiền thuế', taxIdx], ['trạng thái', statusIdx]
    ];
    const missing = required.filter(function(item) { return item[1] < 0; }).map(function(item) { return item[0]; });
    if (missing.length) {
      return taxReportError_('SCHEMA_MISMATCH', 'VatInvoices thiếu cột bắt buộc: ' + missing.join(', ') + '.');
    }

    const totals = {
      kctDoanhThu: 0, vat0DoanhThu: 0, vat5DoanhThu: 0, vat5Thue: 0,
      vat8DoanhThu: 0, vat8Thue: 0, vat10DoanhThu: 0, vat10Thue: 0
    };
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      if (!String(row[numberIdx] || '').trim() || taxIsExcludedStatus_(row[statusIdx])) continue;
      if (!taxMatchesPeriod_(row[dateIdx], period, year)) {
        if (!taxDateKey_(row[dateIdx])) {
          return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có ngày hóa đơn không hợp lệ tại dòng ' + (i + 1) + '.');
        }
        continue;
      }

      const subtotal = Number(row[subtotalIdx]);
      const taxAmount = Number(row[taxIdx]);
      const rate = taxNormalizeRate_(row[rateIdx]);
      if (!isFinite(subtotal) || !isFinite(taxAmount) || !rate) {
        if (String(row[rateIdx] || '').trim().toUpperCase() === 'MIXED' && breakdownIdx >= 0) {
          const breakdown = taxParseVatBreakdown_(row[breakdownIdx]);
          if (!breakdown || !breakdown.length) {
            return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có thuế MIXED nhưng thiếu TaxBreakdownJson hợp lệ.');
          }
          var breakdownSubtotal = 0;
          var breakdownTax = 0;
          breakdown.forEach(function(part) {
            breakdownSubtotal += part.subtotal;
            breakdownTax += part.taxAmount;
            if (part.rate === 'KCT') totals.kctDoanhThu += part.subtotal;
            else if (part.rate === '0%') totals.vat0DoanhThu += part.subtotal;
            else if (part.rate === '5%') { totals.vat5DoanhThu += part.subtotal; totals.vat5Thue += part.taxAmount; }
            else if (part.rate === '8%') { totals.vat8DoanhThu += part.subtotal; totals.vat8Thue += part.taxAmount; }
            else if (part.rate === '10%') { totals.vat10DoanhThu += part.subtotal; totals.vat10Thue += part.taxAmount; }
          });
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có breakdown thuế không khớp tổng hóa đơn.');
          }
          continue;
        }
        return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có doanh thu, thuế hoặc thuế suất không hợp lệ tại dòng ' + (i + 1) + '.');
      }
      if (rate === 'KCT') {
        totals.kctDoanhThu += subtotal;
      } else if (rate === '0%') {
        totals.vat0DoanhThu += subtotal;
      } else if (rate === '5%') {
        totals.vat5DoanhThu += subtotal;
        totals.vat5Thue += taxAmount;
      } else if (rate === '8%') {
        totals.vat8DoanhThu += subtotal;
        totals.vat8Thue += taxAmount;
      } else if (rate === '10%') {
        totals.vat10DoanhThu += subtotal;
        totals.vat10Thue += taxAmount;
      }
    }

    totals.tongDoanhThu = totals.kctDoanhThu + totals.vat0DoanhThu + totals.vat5DoanhThu + totals.vat8DoanhThu + totals.vat10DoanhThu;
    totals.tongThueBanRa = totals.vat5Thue + totals.vat8Thue + totals.vat10Thue;
    totals.success = true;
    totals.period = period;
    totals.year = year;
    totals.source = 'VatInvoices';
    return totals;
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return taxReportError_('REPORT_ERROR', 'Lỗi tổng hợp thuế GTGT đầu ra: ' + (e.message || e));
  }
}

/**
 * 7. TRA CỨU DOANH NGHIỆP QUA MST THẬT TRONG CSDL (PARTNERS & VAT INVOICES)
 * Tuyệt đối không dùng dữ liệu mock / hardcoded
 */
function taxLookupCompanyByMst(token, taxCode) {
  purchaseRequireActor_(token);
  if (!taxCode) throw new Error('Vui lòng cung cấp mã số thuế cần tra cứu.');

  const mstClean = String(taxCode).trim().replace(/\D/g, '');
  if (mstClean.length < 10) {
    throw new Error('Mã số thuế không hợp lệ (yêu cầu từ 10 đến 13 chữ số).');
  }

  const ss = getPurchaseSpreadsheet_();

  // 1. Tra cứu trong bảng Partners
  const pSheet = ss.getSheetByName('Partners');
  if (pSheet && pSheet.getLastRow() > 1) {
    const pData = pSheet.getDataRange().getValues();
    const headers = pData[0].map(h => String(h || '').trim().toLowerCase());
    let taxCol = headers.indexOf('taxid');
    if (taxCol === -1) taxCol = headers.indexOf('tax_id');
    if (taxCol === -1) taxCol = headers.indexOf('taxcode');
    if (taxCol === -1) taxCol = headers.indexOf('mã số thuế');
    if (taxCol === -1) taxCol = headers.indexOf('mst');
    if (taxCol === -1) taxCol = 5;

    let nameCol = headers.indexOf('partnername');
    if (nameCol === -1) nameCol = headers.indexOf('name');
    if (nameCol === -1) nameCol = headers.indexOf('tên đối tác');
    if (nameCol === -1) nameCol = (headers.indexOf('partnercode') !== -1 ? headers.indexOf('partnercode') + 1 : 2);

    let addrCol = headers.indexOf('address');
    if (addrCol === -1) addrCol = headers.indexOf('địa chỉ');

    let phoneCol = headers.indexOf('phone');
    if (phoneCol === -1) phoneCol = headers.indexOf('số điện thoại');

    let mailCol = headers.indexOf('email');

    for (let i = 1; i < pData.length; i++) {
      const rowTax = String(pData[i][taxCol] || '').trim().replace(/\D/g, '');
      if (rowTax && (rowTax === mstClean || rowTax.startsWith(mstClean))) {
        return {
          success: true,
          found: true,
          source: 'Partners',
          taxCode: String(pData[i][taxCol]).trim(),
          name: String(pData[i][nameCol]).trim(),
          address: addrCol !== -1 ? String(pData[i][addrCol] || '').trim() : '',
          phone: phoneCol !== -1 ? String(pData[i][phoneCol] || '').trim() : '',
          email: mailCol !== -1 ? String(pData[i][mailCol] || '').trim() : ''
        };
      }
    }
  }

  // 2. Tra cứu trong bảng VatInvoices (lịch sử hóa đơn đã lập)
  const vSheet = ss.getSheetByName('VatInvoices');
  if (vSheet && vSheet.getLastRow() > 1) {
    const vData = vSheet.getDataRange().getValues();
    const vHeaders = vData[0].map(h => String(h || '').trim().toLowerCase());
    let vTaxCol = vHeaders.indexOf('taxcode');
    if (vTaxCol === -1) vTaxCol = 8;
    let vCompCol = vHeaders.indexOf('companyname');
    if (vCompCol === -1) vCompCol = 7;
    let vBuyerCol = vHeaders.indexOf('customername');
    if (vBuyerCol === -1) vBuyerCol = 6;
    let vAddrCol = vHeaders.indexOf('address');
    if (vAddrCol === -1) vAddrCol = 9;
    let vMailCol = vHeaders.indexOf('email');
    if (vMailCol === -1) vMailCol = 10;
    let vPhoneCol = vHeaders.indexOf('phone');
    if (vPhoneCol === -1) vPhoneCol = 11;

    for (let j = 1; j < vData.length; j++) {
      const rowTax = String(vData[j][vTaxCol] || '').trim().replace(/\D/g, '');
      if (rowTax && (rowTax === mstClean || rowTax.startsWith(mstClean))) {
        return {
          success: true,
          found: true,
          source: 'VatInvoices',
          taxCode: String(vData[j][vTaxCol]).trim(),
          name: String(vData[j][vCompCol] || vData[j][vBuyerCol]).trim(),
          address: String(vData[j][vAddrCol] || '').trim(),
          phone: String(vData[j][vPhoneCol] || '').trim(),
          email: String(vData[j][vMailCol] || '').trim()
        };
      }
    }
  }

  // 2.5. Tra cứu trong bảng FESTIVE_CONTRACTS (Hợp đồng Hamper đã từng lập)
  const fSheet = ss.getSheetByName('FESTIVE_CONTRACTS');
  if (fSheet && fSheet.getLastRow() > 1) {
    const fData = fSheet.getDataRange().getValues();
    const fHeaders = fData[0].map(h => String(h || '').trim().toLowerCase());
    let fTaxCol = fHeaders.indexOf('taxcode');
    let fCustCol = fHeaders.indexOf('customer');
    let fPartyBNameCol = fHeaders.indexOf('partybname');
    let fPartyBAddrCol = fHeaders.indexOf('partybaddress');
    let fPartyBRepCol = fHeaders.indexOf('partybrepresentative');
    let fPhoneCol = fHeaders.indexOf('phone');
    let fEmailCol = fHeaders.indexOf('email');
    let fAddrCol = fHeaders.indexOf('address');

    for (let k = fData.length - 1; k >= 1; k--) {
      const rowTax = String(fData[k][fTaxCol] || '').trim().replace(/\D/g, '');
      if (rowTax && (rowTax === mstClean || rowTax.startsWith(mstClean))) {
        return {
          success: true,
          found: true,
          source: 'Hợp đồng Hamper đã lưu',
          taxCode: String(fData[k][fTaxCol]).trim(),
          name: String((fPartyBNameCol !== -1 && fData[k][fPartyBNameCol]) || fData[k][fCustCol] || '').trim(),
          address: String((fPartyBAddrCol !== -1 && fData[k][fPartyBAddrCol]) || (fAddrCol !== -1 && fData[k][fAddrCol]) || '').trim(),
          representative: fPartyBRepCol !== -1 ? String(fData[k][fPartyBRepCol] || '').trim() : '',
          phone: fPhoneCol !== -1 ? String(fData[k][fPhoneCol] || '').trim() : '',
          email: fEmailCol !== -1 ? String(fData[k][fEmailCol] || '').trim() : ''
        };
      }
    }
  }

  // 3. Tra cứu từ Cổng Tổng cục Thuế (dự phòng nâng cao qua UrlFetchApp Google Cloud)
  try {
    var extResult = taxFetchExternalMst_(mstClean);
    if (extResult && extResult.found) {
      return extResult;
    }
    // Nếu là MST 13 số mà cổng chưa cập nhật chi nhánh con, tra cứu công ty mẹ (10 số đầu)
    if (mstClean.length === 13) {
      var parentMst = mstClean.substring(0, 10);
      var parentResult = taxFetchExternalMst_(parentMst);
      if (parentResult && parentResult.found) {
        parentResult.taxCode = mstClean;
        parentResult.name = parentResult.name + ' - Chi nhánh/Đơn vị phụ thuộc (' + mstClean.substring(10) + ')';
        parentResult.source = (parentResult.source || 'Cổng Thuế Nhà nước') + ' (Công ty mẹ: ' + parentMst + ')';
        return parentResult;
      }
    }
  } catch (extErr) {
    Logger.log('taxLookupCompanyByMst external fetch error: ' + extErr);
  }

  // Không tìm thấy trong CSDL
  return {
    success: true,
    found: false,
    taxCode: mstClean,
    message: 'Không tìm thấy doanh nghiệp có MST ' + mstClean + ' trong CSDL hoặc Cổng thuế. Vui lòng tự nhập tên và địa chỉ để hệ thống ghi nhớ.'
  };
}

/**
 * Tra cứu MST từ dịch vụ Cổng thông tin doanh nghiệp (hỗ trợ CacheService chống nghẽn & đa cổng VietQR + EscoData)
 */
function taxFetchExternalMst_(cleanMst) {
  if (typeof UrlFetchApp === 'undefined') return null;
  var cache = null;
  try {
    if (typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
      cache = CacheService.getScriptCache();
      var cached = cache.get('MST_' + cleanMst);
      if (cached) {
        return JSON.parse(cached);
      }
    }
  } catch (e) {}

  // 1. Cổng chính: VietQR Open API
  try {
    var response = UrlFetchApp.fetch('https://api.vietqr.io/v2/business/' + cleanMst, {
      method: 'get',
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      muteHttpExceptions: true
    });

    if (response.getResponseCode() === 200) {
      var json = JSON.parse(response.getContentText());
      if (json && json.code === '00' && json.data && json.data.name) {
        var res = {
          success: true,
          found: true,
          source: 'Cổng Tổng cục Thuế (VietQR)',
          taxCode: cleanMst,
          name: String(json.data.name || '').trim(),
          address: String(json.data.address || '').trim(),
          representative: String(json.data.representative || '').trim(),
          status: String(json.data.status || 'Đang hoạt động')
        };
        if (cache) {
          try {
            cache.put('MST_' + cleanMst, JSON.stringify(res), 21600);
          } catch (ce) {}
        }
        return res;
      }
    }
  } catch (err1) {
    Logger.log('VietQR fetch failed: ' + err1);
  }

  // 2. Cổng dự phòng chống nghẽn 429: EscoData Open API
  try {
    var escoResp = UrlFetchApp.fetch('https://escodata.net/api-mst/' + cleanMst + '.htm', {
      method: 'get',
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      muteHttpExceptions: true
    });

    if (escoResp.getResponseCode() === 200) {
      var escoJson = JSON.parse(escoResp.getContentText());
      if (escoJson && (escoJson.error === 0 || escoJson.error === '0') && escoJson.data && escoJson.data.ten) {
        var resEsco = {
          success: true,
          found: true,
          source: 'Cổng Doanh Nghiệp (EscoData)',
          taxCode: cleanMst,
          name: String(escoJson.data.ten || '').trim(),
          address: String(escoJson.data.dc || '').trim(),
          representative: String(escoJson.data.daidien || '').trim(),
          phone: String(escoJson.data.dt || '').trim(),
          status: String(escoJson.data.tinhtrang || 'Đang hoạt động')
        };
        if (cache) {
          try {
            cache.put('MST_' + cleanMst, JSON.stringify(resEsco), 21600);
          } catch (ce) {}
        }
        return resEsco;
      }
    }
  } catch (err2) {
    Logger.log('EscoData fetch failed: ' + err2);
  }

  return null;
}

function taxReadVatCarryForward_(spreadsheet, period, year) {
  const sheet = spreadsheet.getSheetByName('VatCarryForwardBalances');
  if (!sheet) return { found: false, value: null, missing: 'VatCarryForwardBalances chưa được khởi tạo.' };
  if (sheet.getLastRow() < 2) return { found: false, value: null, missing: 'Chưa có số VAT chuyển kỳ đã đối soát.' };
  const rows = sheet.getDataRange().getValues();
  const headers = taxHeaderMap_(rows[0]);
  const columns = {
    year: taxColumnIndex_(headers, ['FiscalYear']),
    period: taxColumnIndex_(headers, ['Period']),
    taxType: taxColumnIndex_(headers, ['TaxType']),
    closingCredit: taxColumnIndex_(headers, ['ClosingCredit']),
    closingDebit: taxColumnIndex_(headers, ['ClosingDebit']),
    reconciled: taxColumnIndex_(headers, ['Reconciled'])
  };
  if (columns.year < 0 || columns.period < 0 || columns.closingCredit < 0 || columns.closingDebit < 0 || columns.reconciled < 0) {
    return { found: false, value: null, missing: 'VatCarryForwardBalances thiếu schema số dư chuyển kỳ.' };
  }
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowYear = Number(row[columns.year]);
    const rowPeriod = String(row[columns.period] || '').trim().toUpperCase();
    const taxType = columns.taxType >= 0 ? String(row[columns.taxType] || '').trim().toUpperCase() : 'VAT';
    const reconciled = ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(String(row[columns.reconciled] || '').trim().toUpperCase());
    if (rowYear === Number(year) && rowPeriod === String(period || '').trim().toUpperCase() &&
        ['VAT', 'GTGT', 'VAT_INPUT'].includes(taxType) && reconciled) {
      const credit = Number(row[columns.closingCredit]) || 0;
      const debit = Number(row[columns.closingDebit]) || 0;
      return { found: true, value: credit > 0 ? credit : (debit > 0 ? -debit : 0), missing: null };
    }
  }
  return { found: false, value: null, missing: 'Chưa có số VAT chuyển kỳ cho kỳ ' + period + '/' + year + ' đã đối soát.' };
}

/**
 * 8. TỜ KHAI THUẾ GIÁ TRỊ GIA TĂNG (MẪU SỐ 01/GTGT)
 * Ban hành kèm theo Thông tư số 80/2021/TT-BTC của Bộ Tài chính
 * Bóc tách đầy đủ các chỉ tiêu thuế suất 0%, 5%, 8% (theo Nghị định của Chính phủ), 10% và KCT
 */
function taxGetVatDeclarationData(period, year, token) {
  try {
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'ALL').trim().toUpperCase();
    purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var outVat = taxComputeOutputVat(token, period, year);
    if (!outVat.success) return outVat;
    var purchaseRes = taxReadPurchaseInvoices_(ss, period, year);
    if (!purchaseRes.success) return purchaseRes;

    var inputSubtotal = purchaseRes.data.reduce(function(total, invoice) { return total + invoice.subtotal; }, 0);
    var inputTax = purchaseRes.data.reduce(function(total, invoice) { return total + invoice.taxAmount; }, 0);
    var deductibleTaxInput = purchaseRes.completeness === 'READY'
      ? purchaseRes.data.reduce(function(total, invoice) {
          return total + (Number(invoice.deductibleTaxAmount) || 0);
        }, 0)
      : null;
    var revKct = outVat.kctDoanhThu;
    var rev0 = outVat.vat0DoanhThu;
    var tax0 = 0;
    var rev5 = outVat.vat5DoanhThu;
    var tax5 = outVat.vat5Thue;
    var rev8 = outVat.vat8DoanhThu;
    var tax8 = outVat.vat8Thue;
    var rev10 = outVat.vat10DoanhThu;
    var tax10 = outVat.vat10Thue;
    var totalRevOut = outVat.tongDoanhThu;
    var totalTaxOut = outVat.tongThueBanRa;
    var taxInDeductible = deductibleTaxInput;
    var carryForward = taxReadVatCarryForward_(ss, period, year);
    var taxPrevPeriod = carryForward.found ? carryForward.value : null;
    var taxPeriodDiff = null;
    var taxPayable = null;
    var taxCarriedOver = null;
    var missingRequirements = [];
    if (purchaseRes.completeness !== 'READY') {
      missingRequirements = missingRequirements.concat(purchaseRes.missingRequirements || []);
    }
    if (!carryForward.found) {
      missingRequirements.push(carryForward.missing);
    }
    if (taxPrevPeriod !== null && deductibleTaxInput !== null) {
      taxPeriodDiff = totalTaxOut - deductibleTaxInput;
      taxPayable = taxPeriodDiff - taxPrevPeriod > 0 ? taxPeriodDiff - taxPrevPeriod : 0;
      taxCarriedOver = taxPeriodDiff - taxPrevPeriod < 0 ? Math.abs(taxPeriodDiff - taxPrevPeriod) : 0;
    }
    var companyMeta = typeof accountingReadCompanyMeta_ === 'function'
      ? accountingReadCompanyMeta_(ss)
      : { companyName: '', taxCode: '', address: '' };

    var declarationForm = {
      meta: {
        formCode: 'Mẫu số 01/GTGT',
        circular: 'Ban hành kèm theo Thông tư số 80/2021/TT-BTC ngày 29/9/2021 của Bộ Tài chính',
        decreeReducedRate: 'Áp dụng chính sách giảm thuế suất GTGT 8% theo Nghị định của Chính phủ',
        taxPayerName: companyMeta.companyName,
        taxCode: companyMeta.taxCode,
        address: companyMeta.address,
        period: period,
        year: year,
        type: period.startsWith('Q') ? 'QUARTER' : 'MONTH',
        completeness: 'INCOMPLETE',
        missingRequirements: missingRequirements,
        sources: ['VatInvoices', 'PurchaseOrders']
      },
      indicators: [
        { code: '[21]', title: 'Thuế GTGT chưa khấu trừ hết kỳ trước chuyển sang', value: taxPrevPeriod, isInput: true, note: 'Số thuế GTGT còn được khấu trừ kỳ trước chuyển sang' },
        { code: '[22]', title: 'Thuế GTGT đầu vào của HHDV mua vào trong kỳ', value: inputTax, isBold: true },
        { code: '[23]', title: '   - Giá trị của HHDV mua vào', value: inputSubtotal, isSub: true },
        { code: '[24]', title: '   - Thuế GTGT của HHDV mua vào', value: inputTax, isSub: true },
        { code: '[25]', title: 'Tổng số thuế GTGT đầu vào được khấu trừ kỳ này', value: taxInDeductible, isBold: true, highlight: 'blue' },
        { code: '[26]', title: 'HHDV bán ra không chịu thuế GTGT (KCT)', value: revKct, tax: 0 },
        { code: '[27]', title: 'HHDV bán ra chịu thuế suất 0%', value: rev0, tax: 0 },
        { code: '[28]', title: '   - Thuế GTGT bán ra 0%', value: 0, isSub: true },
        { code: '[29]', title: 'HHDV bán ra chịu thuế suất 5%', value: rev5, tax: tax5 },
        { code: '[30]', title: '   - Thuế GTGT bán ra 5%', value: tax5, isSub: true },
        { code: '[31]', title: 'HHDV bán ra chịu thuế suất 8% (Nghị định giảm thuế)', value: rev8, tax: tax8, isSpecial: true },
        { code: '[32]', title: '   - Thuế GTGT bán ra 8%', value: tax8, isSub: true, isSpecial: true },
        { code: '[32a]', title: 'HHDV bán ra chịu thuế suất 10%', value: rev10, tax: tax10 },
        { code: '[33]', title: '   - Thuế GTGT bán ra 10%', value: tax10, isSub: true },
        { code: '[34]', title: 'Tổng doanh thu HHDV bán ra ([34] = [26] + [27] + [29] + [31] + [32a])', value: totalRevOut, isBold: true },
        { code: '[35]', title: 'Tổng thuế GTGT của HHDV bán ra ([35] = [28] + [30] + [32] + [33])', value: totalTaxOut, isBold: true, highlight: 'amber' },
        { code: '[36]', title: 'Thuế GTGT phát sinh trong kỳ ([36] = [35] - [25])', value: taxPeriodDiff, isBold: true },
        { code: '[40]', title: 'THUẾ GTGT CÒN PHẢI NỘP TRONG KỲ (Mã [40] = [36] - [21])', value: taxPayable, isTotal: true, highlight: 'rose' },
        { code: '[43]', title: 'THUẾ GTGT CÒN ĐƯỢC KHẤU TRỪ CHUYỂN KỲ SAU (Mã [43])', value: taxCarriedOver, isTotal: true, highlight: 'emerald' }
      ],
      summary: {
        totalRevenue: totalRevOut,
        totalTaxOutput: totalTaxOut,
        totalTaxInput: inputTax,
        totalPurchase: inputSubtotal,
        deductibleTaxInput: taxInDeductible,
        taxCreditBroughtForward: taxPrevPeriod,
        taxPayable: taxPayable,
        taxCarriedOver: taxCarriedOver,
        revKct: revKct,
        rev0: rev0,
        rev5: rev5,
        tax5: tax5,
        rev8: rev8,
        tax8: tax8,
        rev10: rev10,
        tax10: tax10
      }
    };

    return {
      success: true,
      code: 'REPORT_INCOMPLETE',
      message: 'Đã tổng hợp chứng từ có dữ liệu; cần hoàn thiện các đầu vào trước khi xác nhận hoặc xuất tờ khai.',
      data: declarationForm
    };
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return taxReportError_('REPORT_ERROR', 'Lỗi tải Tờ khai thuế GTGT: ' + (e.message || e));
  }
}

/**
 * 9. BẢNG KÊ HÓA ĐƠN HÀNG HÓA DỊCH VỤ BÁN RA (MẪU 01-1/GTGT) & MUA VÀO (MẪU 01-2/GTGT)
 * Chuẩn Nghị định số 123/2020/NĐ-CP & Thông tư số 78/2021/TT-BTC
 */
function taxGetVatInvoicesLedger(period, year, type, token) {
  try {
    purchaseRequireActor_(token);
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'ALL').trim().toUpperCase();
    type = String(type || 'OUTPUT').trim().toUpperCase();
    if (type !== 'OUTPUT' && type !== 'INPUT') return taxReportError_('INVALID_ARGUMENT', 'Loại bảng kê phải là OUTPUT hoặc INPUT.');

    var ss = getPurchaseSpreadsheet_();
    var invoices = [];
    var source = '';
    if (type === 'INPUT') {
      var purchaseRes = taxReadPurchaseInvoices_(ss, period, year);
      if (!purchaseRes.success) return purchaseRes;
      invoices = purchaseRes.data;
      source = purchaseRes.source;
    } else {
      var vatSheet = ss.getSheetByName('VatInvoices');
      if (!vatSheet) return taxReportError_('SOURCE_MISSING', 'Không tìm thấy bảng hóa đơn bán ra (VatInvoices).');
      if (vatSheet.getLastRow() < 1) return taxReportError_('SCHEMA_MISMATCH', 'Bảng VatInvoices chưa có hàng tiêu đề.');
      var data = vatSheet.getDataRange().getValues();
      var headers = taxHeaderMap_(data[0]);
      var columns = {
        number: taxColumnIndex_(headers, ['InvoiceNo', 'InvoiceNumber']),
        series: taxColumnIndex_(headers, ['Serial', 'InvoiceSeries']),
        date: taxColumnIndex_(headers, ['InvoiceDate', 'IssueDate']),
        taxCode: taxColumnIndex_(headers, ['TaxCode', 'CustomerTaxId']),
        buyer: taxColumnIndex_(headers, ['CustomerName', 'CompanyName']),
        subtotal: taxColumnIndex_(headers, ['Subtotal', 'TaxableAmount']),
        rate: taxColumnIndex_(headers, ['TaxRate', 'VatRate', 'VatPercent']),
        tax: taxColumnIndex_(headers, ['TaxAmount', 'VatAmount']),
        total: taxColumnIndex_(headers, ['TotalAmount', 'GrandTotal']),
        status: taxColumnIndex_(headers, ['Status', 'ProviderStatus']),
        breakdown: taxColumnIndex_(headers, ['TaxBreakdownJson'])
      };
      var required = ['number', 'series', 'date', 'taxCode', 'buyer', 'subtotal', 'rate', 'tax', 'total', 'status'];
      var missing = required.filter(function(key) { return columns[key] < 0; });
      if (missing.length) {
        return taxReportError_('SCHEMA_MISMATCH', 'VatInvoices thiếu cột hóa đơn bán ra bắt buộc: ' + missing.join(', ') + '.');
      }

      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        var number = String(row[columns.number] || '').trim();
        if (!number || taxIsExcludedStatus_(row[columns.status])) continue;
        if (!taxMatchesPeriod_(row[columns.date], period, year)) {
          if (!taxDateKey_(row[columns.date])) {
            return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có ngày hóa đơn không hợp lệ tại dòng ' + (i + 1) + '.');
          }
          continue;
        }
        var rate = taxNormalizeRate_(row[columns.rate]);
        var subtotal = Number(row[columns.subtotal]);
        var taxAmount = Number(row[columns.tax]);
        var grandTotal = Number(row[columns.total]);
        var rawRate = String(row[columns.rate] || '').trim();
        var breakdown = columns.breakdown >= 0 ? taxParseVatBreakdown_(row[columns.breakdown]) : null;
        if (rawRate.toUpperCase() === 'MIXED' && breakdown && breakdown.length) {
          var breakdownSubtotal = breakdown.reduce(function(sum, part) { return sum + part.subtotal; }, 0);
          var breakdownTax = breakdown.reduce(function(sum, part) { return sum + part.taxAmount; }, 0);
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có breakdown thuế không khớp tổng hóa đơn.');
          }
          rate = 'MIXED';
        }
        if (!rate || !isFinite(subtotal) || !isFinite(taxAmount) || !isFinite(grandTotal)) {
          return taxReportError_('INVALID_SOURCE_DATA', 'VatInvoices có số tiền hoặc thuế suất không hợp lệ tại dòng ' + (i + 1) + '.');
        }
        invoices.push({
          id: i,
          template: '',
          series: columns.series >= 0 ? String(row[columns.series] || '').trim() : '',
          number: number,
          date: taxDateKey_(row[columns.date]),
          buyer: String(row[columns.buyer] || '').trim(),
          taxCode: columns.taxCode >= 0 ? String(row[columns.taxCode] || '').trim() : '',
          subtotal: subtotal,
          rate: rate,
          taxAmount: taxAmount,
          grandTotal: grandTotal,
          breakdown: breakdown || null,
          status: String(row[columns.status] || '').trim()
        });
      }
      source = 'VatInvoices';
    }

    var totalSub = invoices.reduce(function(a, b) { return a + b.subtotal; }, 0);
    var totalTax = invoices.reduce(function(a, b) { return a + b.taxAmount; }, 0);

    return {
      success: true,
      data: {
        meta: {
          formCode: type === 'OUTPUT' ? 'Mẫu 01-1/GTGT' : 'Mẫu 01-2/GTGT',
          decree: 'Nghị định số 123/2020/NĐ-CP & Thông tư số 78/2021/TT-BTC',
          period: period,
          year: year,
          type: type,
          source: source,
          completeness: type === 'OUTPUT' ? 'READY' : (typeof purchaseRes !== 'undefined' && purchaseRes.completeness === 'READY' ? 'READY' : 'INCOMPLETE'),
          missingRequirements: type === 'INPUT' && typeof purchaseRes !== 'undefined'
            ? (purchaseRes.missingRequirements || ['PurchaseOrders chưa lưu phân loại VAT đầu vào đã đối soát.'])
            : []
        },
        invoices: invoices,
        kpis: {
          totalCount: invoices.length,
          totalSubtotal: totalSub,
          totalTax: totalTax,
          grandTotal: totalSub + totalTax
        }
      }
    };
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return taxReportError_('REPORT_ERROR', 'Lỗi tải Bảng kê hóa đơn: ' + (e.message || e));
  }
}

/**
 * 10. BÁO CÁO QUYẾT TOÁN / TẠM TÍNH THUẾ TNDN (MẪU SỐ 03/TNDN)
 * Chuẩn Thông tư 80/2021/TT-BTC & Nghị định 91/2022/NĐ-CP
 */
function taxGetCorporateIncomeTaxReport(year, quarter, token) {
  try {
    year = Number(year) || new Date().getFullYear();
    quarter = String(quarter || 'ALL').toUpperCase();
    purchaseRequireActor_(token);
    var finRes = accountingGetFinancialPnl(year, quarter, 'ALL', token);
    if (!finRes || !finRes.success || !finRes.data) {
      return taxReportError_('REPORT_INCOMPLETE', 'Không thể xác minh lợi nhuận kế toán trước thuế từ sổ kế toán trong kỳ.');
    }
    if (finRes.data.meta && finRes.data.meta.completeness !== 'READY') {
      return taxReportError_('REPORT_INCOMPLETE', 'Báo cáo kết quả kinh doanh chưa đủ dữ liệu kế toán để lập quyết toán thuế TNDN.');
    }
    return taxReportError_('REPORT_INCOMPLETE', 'Chưa có bảng điều chỉnh thu nhập chịu thuế, lỗ chuyển kỳ và căn cứ thuế suất được xác nhận; không thể tính tờ khai TNDN đáng tin cậy.');
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return taxReportError_('REPORT_ERROR', 'Lỗi tải Báo cáo thuế TNDN: ' + (e.message || e));
  }
}

/**
 * 11. SỔ NGHĨA VỤ THUẾ & GIẤY NỘP TIỀN NGÂN SÁCH NHÀ NƯỚC (TK 333)
 * Chuẩn Thông tư 324/2016/TT-BTC & Thông tư 80/2021/TT-BTC
 */
function taxGetTreasuryLedger(year, token) {
  try {
    year = Number(year) || new Date().getFullYear();
    purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var declarationsSheet = ss.getSheetByName('TaxDeclarations');
    if (!declarationsSheet) return taxReportError_('SOURCE_MISSING', 'Không tìm thấy bảng kê khai thuế (TaxDeclarations).');
    if (declarationsSheet.getLastRow() < 1) return taxReportError_('SCHEMA_MISMATCH', 'Bảng TaxDeclarations chưa có hàng tiêu đề.');

    var declarationsData = declarationsSheet.getDataRange().getValues();
    var declarationHeaders = taxHeaderMap_(declarationsData[0]);
    var declarationColumns = {
      type: taxColumnIndex_(declarationHeaders, ['TaxType']),
      year: taxColumnIndex_(declarationHeaders, ['Year']),
      status: taxColumnIndex_(declarationHeaders, ['Status']),
      amount: taxColumnIndex_(declarationHeaders, ['TotalTaxPayable'])
    };
    var declarationMissing = Object.keys(declarationColumns).filter(function(key) { return declarationColumns[key] < 0; });
    if (declarationMissing.length) {
      return taxReportError_('SCHEMA_MISMATCH', 'TaxDeclarations thiếu cột bắt buộc: ' + declarationMissing.join(', ') + '.');
    }

    var payRes = taxGetPayments(token, { year: year });
    if (!payRes.success) return payRes;
    var payments = payRes.data || [];
    var activeCountry = taxResolveActiveCountry_(ss);
    var isVietnam = activeCountry === 'VN';
    var accountByCode = {
      '1701': '33311',
      '1702': '33312',
      '1751': '3332',
      '1752': '3332',
      '1801': '3333',
      '1901': '3333',
      '1052': '3334',
      '1053': '3334',
      '1001': '3335',
      '1003': '3335',
      '1004': '3335',
      '1551': '3336',
      '1601': '3337',
      '1351': '3337',
      '2001': '33381',
      '2862': '33382',
      '2863': '33382',
      '2864': '33382',
      '2601': '3339',
      '4944': '3339',
      '4918': '3339',
      '4917': '3339'
    };
    var codeByType = { GTGT: '1701', TNDN: '1052', TNCN: '1001' };
    var totalsByCode = {};
    var paidByCode = {};
    var accruedByCode = {};

    payments.forEach(function(payment) {
      var status = String(payment.status || '').toUpperCase();
      if (['COMPLETED', 'PAID', 'SUCCESS', 'POSTED'].indexOf(status) === -1) return;
      paidByCode[payment.treasuryItemCode] = (paidByCode[payment.treasuryItemCode] || 0) + payment.amount;
    });

    for (var i = 1; i < declarationsData.length; i++) {
      var row = declarationsData[i];
      var taxType = String(row[declarationColumns.type] || '').trim().toUpperCase();
      var status = String(row[declarationColumns.status] || '').trim().toUpperCase();
      if (Number(row[declarationColumns.year]) !== year || ['SUBMITTED', 'ACCEPTED', 'FILED'].indexOf(status) === -1) continue;
      var code = codeByType[taxType];
      if (!code) continue;
      var amount = Number(row[declarationColumns.amount]);
      if (!isFinite(amount)) return taxReportError_('INVALID_SOURCE_DATA', 'TaxDeclarations có số thuế phải nộp không hợp lệ tại dòng ' + (i + 1) + '.');
      accruedByCode[code] = (accruedByCode[code] || 0) + amount;
    }

    var relevantCodes = {};
    Object.keys(accruedByCode).forEach(function(code) { relevantCodes[code] = true; });
    Object.keys(paidByCode).forEach(function(code) { relevantCodes[code] = true; });
    var items = Object.keys(relevantCodes).sort().map(function(code) {
      var catalogItem = TAX_TREASURY_ITEMS_.find(function(item) { return item.code === code; });
      return {
        code: code,
        name: catalogItem ? catalogItem.name : code,
        acc: accountByCode[code] || '',
        openDebt: null,
        accrued: accruedByCode[code] || 0,
        paid: paidByCode[code] || 0,
        closeDebt: null,
        status: 'Chưa có số dư đầu kỳ để đối soát'
      };
    });

    var totalAccrued = items.reduce(function(a, b) { return a + b.accrued; }, 0);
    var totalPaid = items.reduce(function(a, b) { return a + b.paid; }, 0);
    var companyMeta = typeof accountingReadCompanyMeta_ === 'function'
      ? accountingReadCompanyMeta_(ss)
      : { companyName: '', taxCode: '', address: '' };

    return {
      success: true,
      data: {
        meta: {
          country: activeCountry,
          isVietnam: isVietnam,
          circular: isVietnam ? 'Thông tư số 324/2016/TT-BTC & Thông tư 80/2021/TT-BTC' : '',
          treasuryBranch: '',
          taxPayerName: companyMeta.companyName,
          taxCode: companyMeta.taxCode,
          year: year,
          completeness: 'INCOMPLETE',
          missingRequirements: [
            isVietnam
              ? 'Chưa cấu hình số dư đầu kỳ theo tiểu mục ngân sách.'
              : ('Quốc gia ' + activeCountry + ' đang để trống cấu hình tiểu mục thuế chờ thiết lập theo quy định địa phương.')
          ],
          sources: ['TaxDeclarations', 'TaxPayments']
        },
        items: items,
        payments: payments,
        totals: {
          totalAccrued: totalAccrued,
          totalPaid: totalPaid,
          totalCloseDebt: null
        }
      }
    };
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return taxReportError_('REPORT_ERROR', 'Lỗi tải Sổ nghĩa vụ thuế: ' + (e.message || e));
  }
}

