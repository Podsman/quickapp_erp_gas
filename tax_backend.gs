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

// Danh mục Tiểu mục nộp Ngân sách Nhà nước chuẩn Kho bạc (TT 324/2016/TT-BTC & TT 80)
const TAX_TREASURY_ITEMS_ = [
  { code: '1701', name: 'Thuế GTGT hàng SXKD trong nước', type: 'GTGT', chapter: '754' },
  { code: '1702', name: 'Thuế GTGT hàng nhập khẩu', type: 'GTGT', chapter: '754' },
  { code: '1052', name: 'Thuế TNDN từ hoạt động SXKD', type: 'TNDN', chapter: '754' },
  { code: '1053', name: 'Thuế TNDN từ chuyển nhượng BĐS', type: 'TNDN', chapter: '754' },
  { code: '1001', name: 'Thuế TNCN từ tiền lương, tiền công', type: 'TNCN', chapter: '754' },
  { code: '1003', name: 'Thuế TNCN từ đầu tư vốn, chuyển nhượng', type: 'TNCN', chapter: '754' },
  { code: '1004', name: 'Thuế TNCN từ hoạt động kinh doanh cá nhân', type: 'TNCN', chapter: '754' },
  { code: '2862', name: 'Lệ phí Môn bài bậc 1 (Vốn > 10 tỷ - 3.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 3000000 },
  { code: '2863', name: 'Lệ phí Môn bài bậc 2 (Vốn <= 10 tỷ - 2.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 2000000 },
  { code: '2864', name: 'Lệ phí Môn bài chi nhánh, VPĐD (1.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 1000000 },
  { code: '1751', name: 'Thuế Tiêu thụ đặc biệt hàng trong nước', type: 'TTDB', chapter: '754' },
  { code: '4944', name: 'Tiền chậm nộp thuế GTGT', type: 'TIEN_PHAT', chapter: '754' },
  { code: '4918', name: 'Tiền chậm nộp thuế TNDN', type: 'TIEN_PHAT', chapter: '754' },
  { code: '4917', name: 'Tiền chậm nộp thuế TNCN', type: 'TIEN_PHAT', chapter: '754' }
];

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
function taxGetTreasuryItems() {
  return {
    success: true,
    data: TAX_TREASURY_ITEMS_
  };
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
    var accountByCode = { '1701': '33311', '1052': '3334', '1001': '3335' };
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
          circular: 'Thông tư số 324/2016/TT-BTC & Thông tư 80/2021/TT-BTC',
          treasuryBranch: '',
          taxPayerName: companyMeta.companyName,
          taxCode: companyMeta.taxCode,
          year: year,
          completeness: 'INCOMPLETE',
          missingRequirements: ['Chưa cấu hình số dư đầu kỳ theo tiểu mục ngân sách.'],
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

