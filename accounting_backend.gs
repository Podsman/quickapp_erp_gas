/**
 * BACKEND MODULE: ACCOUNTING, CASH, BANK & INVOICING (TÀI CHÍNH KẾ TOÁN & THU CHI)
 * Chuẩn VAS Thông tư 200/2014/TT-BTC & TT 133/2016/TT-BTC
 * Theo chuẩn ERP Minh Quang Enterprise & Annam Gourmet Vietnam
 * Tích hợp CSDL Google Sheets: Sổ Quỹ (TK 111), Phiếu Thu, Phiếu Chi, Đối soát ca, Sổ phụ NH (TK 112), BCTC PnL
 */

const ACCOUNTING_SCHEMA_VERSION_ = 1;

const ACCOUNTING_SHEETS_ = {
  accountMappings: {
    name: 'AccountMappings',
    headers: ['AccountCode', 'AccountName', 'NormalSide', 'OpeningBalanceRequired', 'Active', 'UpdatedBy', 'UpdatedAt']
  },
  accountOpeningBalances: {
    name: 'AccountOpeningBalances',
    headers: ['FiscalYear', 'Branch', 'AccountCode', 'OpeningDebit', 'OpeningCredit', 'Reconciled', 'SourceReference', 'ReconciledBy', 'ReconciledAt', 'UpdatedBy', 'UpdatedAt']
  },
  generalLedger: {
    name: 'GeneralLedger',
    headers: ['SchemaVersion', 'JournalId', 'LineId', 'PostingDate', 'FiscalYear', 'Period', 'Branch', 'AccountCode', 'Debit', 'Credit', 'SourceType', 'SourceId', 'Description', 'Status', 'CreatedBy', 'CreatedAt', 'PostedBy', 'PostedAt']
  },
  vatInputClassifications: {
    name: 'VatInputClassifications',
    headers: ['PurchaseOrderId', 'InvoiceNumber', 'InvoiceSeries', 'InvoiceDate', 'VendorTaxId', 'SupplierName', 'Subtotal', 'TaxRate', 'TaxAmount', 'DeductibleTaxAmount', 'DeductibleStatus', 'NonDeductibleReason', 'DebitAccount', 'CreditAccount', 'Reconciled', 'ReconciledBy', 'ReconciledAt', 'CreatedBy', 'CreatedAt']
  },
  vatCarryForwardBalances: {
    name: 'VatCarryForwardBalances',
    headers: ['FiscalYear', 'Period', 'Branch', 'TaxType', 'OpeningCredit', 'OpeningDebit', 'AssessedAmount', 'PaidAmount', 'ClosingCredit', 'ClosingDebit', 'Reconciled', 'SourceReference', 'ReconciledBy', 'ReconciledAt', 'UpdatedBy', 'UpdatedAt']
  },
  cashBook: {
    name: 'CashBook',
    headers: [
      'SchemaVersion', 'EntryId', 'Date', 'VoucherCode', 'Description',
      'AccountRef', 'ReceiptAmount', 'PaymentAmount', 'Balance', 'Staff',
      'Branch', 'CreatedAt'
    ]
  },
  receipts: {
    name: 'AccountingReceipts',
    headers: [
      'SchemaVersion', 'ReceiptCode', 'Date', 'Payer', 'Reason', 'Amount',
      'DebitAccount', 'CreditAccount', 'Status', 'StatusClass', 'CreatedBy', 'CreatedAt'
    ]
  },
  payments: {
    name: 'AccountingPayments',
    headers: [
      'SchemaVersion', 'PaymentCode', 'Date', 'Payee', 'Reason', 'Amount',
      'DebitAccount', 'CreditAccount', 'Approver', 'Status', 'CreatedBy', 'CreatedAt'
    ]
  },
  shifts: {
    name: 'ShiftReconciliations',
    headers: [
      'SchemaVersion', 'ShiftCode', 'ShiftName', 'Date', 'Staff', 'PosRevenue',
      'CashAmount', 'QrAmount', 'CardAmount', 'Variance', 'Status', 'StatusClass',
      'CreatedAt'
    ]
  },
  bankStatements: {
    name: 'BankStatements',
    headers: [
      'SchemaVersion', 'TransRef', 'TransTime', 'BankName', 'CreditAmount',
      'DebitAmount', 'Content', 'MatchedInvoice', 'Status', 'StatusClass', 'CreatedAt'
    ]
  },
  vatInvoices: {
    name: 'VatInvoices',
    headers: [
      'InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'OrderType', 'BuyerType',
      'CustomerName', 'CompanyName', 'TaxCode', 'Address', 'Email', 'Phone',
      'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount', 'Status', 'ProviderStatus',
      'SignedDate', 'ProviderReference', 'TaxBreakdownJson', 'CreatedBy', 'CreatedAt'
    ]
  }
};

function accountingResult_(success, code, message, data) {
  var result = { success: success, code: code, message: message };
  if (success && data !== undefined) result.data = data;
  return result;
}

function getAccountingSpreadsheet_() {
  var spreadsheet = null;
  if (typeof getDataSpreadsheet_ === 'function') {
    spreadsheet = getDataSpreadsheet_();
  }
  if (!spreadsheet && typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function') {
    spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  }
  if (!spreadsheet && typeof getPurchaseSpreadsheet_ === 'function') {
    spreadsheet = getPurchaseSpreadsheet_();
  }
  if (!spreadsheet && typeof getMasterSpreadsheet === 'function') spreadsheet = getMasterSpreadsheet();
  if (!spreadsheet) throw new Error('Không truy cập được bảng tính ERP.');
  return spreadsheet;
}

function getAccountingActor_(token) {
  var buildNormalized = function(a) {
    var branch = a.branch || a.store || 'ALL';
    var role = a.role || 'staff';
    var isGlobal = Boolean(a.isGlobal)
      || String(role).toLowerCase() === 'admin'
      || accountingNormalizeBranch_(branch) === 'ALL'
      || (Array.isArray(a.allowedStores) && a.allowedStores.indexOf('ALL') !== -1);
    return {
      username: a.username || '',
      role: role,
      store: a.store || branch,
      branch: branch,
      allowedStores: Array.isArray(a.allowedStores) ? a.allowedStores : (isGlobal ? ['ALL'] : [branch]),
      isGlobal: isGlobal
    };
  };
  if (typeof purchaseRequireActor_ === 'function') {
    var actor = purchaseRequireActor_(token);
    if (actor && !actor.error) {
      return buildNormalized(actor);
    }
  }
  if (typeof getPurchaseActor_ === 'function') {
    var check = getPurchaseActor_(token);
    if (check && !check.error) {
      var resolved = check.actor || check;
      if (resolved && resolved.username) {
        return buildNormalized(resolved);
      }
    }
  }
  throw { success: false, code: 'UNAUTHORIZED', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' };
}

function accountingNormalizeBranch_(branch) {
  var raw = String(branch == null ? '' : branch).trim();
  if (!raw || raw.toUpperCase() === 'ALL' || raw.toUpperCase() === 'SYSTEM') return 'ALL';
  return raw;
}

function accountingSafeNumber_(val) {
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  var cleaned = String(val == null ? '' : val).replace(/[^\d.-]/g, '');
  var parsed = parseFloat(cleaned);
  return isFinite(parsed) ? parsed : 0;
}

function accountingFormatIsoDate_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    var y = val.getFullYear();
    var m = ('0' + (val.getMonth() + 1)).slice(-2);
    var d = ('0' + val.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }
  var s = String(val).trim();
  var isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  var dmY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmY) {
    return dmY[3] + '-' + ('0' + dmY[2]).slice(-2) + '-' + ('0' + dmY[1]).slice(-2);
  }
  return s;
}

function accountingBuildHeaderMap_(headers) {
  var map = {};
  (headers || []).forEach(function(h, idx) {
    var k = String(h || '').trim().toLowerCase();
    if (k && map[k] === undefined) map[k] = idx;
  });
  return map;
}

function accountingPickCell_(row, headerMap, candidates, fallbackIdx) {
  for (var i = 0; i < candidates.length; i++) {
    var idx = headerMap[String(candidates[i]).toLowerCase()];
    if (idx !== undefined && idx < row.length) return row[idx];
  }
  if (fallbackIdx !== undefined && fallbackIdx >= 0 && fallbackIdx < row.length) {
    return row[fallbackIdx];
  }
  return '';
}

function accountingResolveDefaultBranch_(actor) {
  if (actor && actor.branch && accountingNormalizeBranch_(actor.branch) !== 'ALL') {
    return actor.branch;
  }
  if (typeof getStoreListFromConfig_ === 'function') {
    var stores = getStoreListFromConfig_();
    if (Array.isArray(stores) && stores.length > 0) {
      return stores[0].code || stores[0].name || 'MAIN';
    }
  }
  return 'MAIN';
}

function accountingAuthorizedBranchSet_(actor) {
  if (
    !actor
    || actor.isGlobal
    || String(actor.role || '').toLowerCase() === 'admin'
    || accountingNormalizeBranch_(actor.branch) === 'ALL'
    || (Array.isArray(actor.allowedStores) && actor.allowedStores.indexOf('ALL') !== -1)
  ) {
    return null;
  }
  var set = {};
  if (actor.branch) set[String(actor.branch).trim().toLowerCase()] = true;
  if (actor.store) set[String(actor.store).trim().toLowerCase()] = true;
  (actor.allowedStores || []).forEach(function(s) {
    var norm = String(s || '').trim().toLowerCase();
    if (norm) set[norm] = true;
  });
  return set;
}

function accountingCanAccessBranch_(actor, branch) {
  var norm = accountingNormalizeBranch_(branch);
  var set = accountingAuthorizedBranchSet_(actor);
  if (!set) return true;
  if (norm === 'ALL') return false;
  if (typeof warehouseActorCanAccessWarehouse_ === 'function') {
    if (warehouseActorCanAccessWarehouse_(actor, norm)) return true;
  }
  return !!set[norm.toLowerCase()];
}

function accountingEnsureAuthorizedBranchFilter_(actor, requestedBranch) {
  var req = accountingNormalizeBranch_(requestedBranch);
  var set = accountingAuthorizedBranchSet_(actor);
  if (!set) return req;
  if (req === 'ALL') return actor.branch || actor.store || 'ALL';
  if (!accountingCanAccessBranch_(actor, req)) {
    throw { success: false, code: 'FORBIDDEN', message: 'Bạn không có quyền truy cập dữ liệu chi nhánh ' + req + '.' };
  }
  return req;
}

function accountingRecalculateCashBookBalances_(ss) {
  var sheet = ss.getSheetByName(ACCOUNTING_SHEETS_.cashBook.name);
  if (!sheet || sheet.getLastRow() <= 1) return 0;
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastCol < 9) return 0;
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var hMap = accountingBuildHeaderMap_(headers);
  var colVoucher = hMap['vouchercode'] !== undefined ? hMap['vouchercode'] : 3;
  var colAccount = hMap['accountref'] !== undefined ? hMap['accountref'] : 5;
  var colReceipt = hMap['receiptamount'] !== undefined ? hMap['receiptamount'] : 6;
  var colPayment = hMap['paymentamount'] !== undefined ? hMap['paymentamount'] : 7;
  var colBalance = hMap['balance'] !== undefined ? hMap['balance'] : 8;

  var values = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var running = 0;
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var voucher = String(row[colVoucher] || '').trim().toUpperCase();
    var acc = String(row[colAccount] || '').trim().toUpperCase();
    var receipt = accountingSafeNumber_(row[colReceipt]);
    var payment = accountingSafeNumber_(row[colPayment]);
    if (voucher === 'OPENING' || acc === 'OPENING') {
      running = receipt - payment || accountingSafeNumber_(row[colBalance]);
    } else {
      running = running + receipt - payment;
    }
    values[i][colBalance] = running;
  }
  sheet.getRange(2, 1, lastRow - 1, lastCol).setValues(values);
  return running;
}

function accountingDeleteCashBookByVoucher_(ss, voucherCode) {
  var code = String(voucherCode || '').trim().toLowerCase();
  if (!code) return false;
  var sheet = ss.getSheetByName(ACCOUNTING_SHEETS_.cashBook.name);
  if (!sheet || sheet.getLastRow() <= 1) return false;
  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var hMap = accountingBuildHeaderMap_(headers);
  var colVoucher = hMap['vouchercode'] !== undefined ? hMap['vouchercode'] : 3;

  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
  var deleted = false;
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][colVoucher] || '').trim().toLowerCase() === code) {
      sheet.deleteRow(i + 2);
      deleted = true;
    }
  }
  if (deleted) {
    accountingRecalculateCashBookBalances_(ss);
  }
  return deleted;
}

function accountingEnsureSheets_(createMissing) {
  var spreadsheet = getAccountingSpreadsheet_();
  var keys = Object.keys(ACCOUNTING_SHEETS_);
  var result = {};
  var foundCount = 0;

  keys.forEach(function(key) {
    var definition = ACCOUNTING_SHEETS_[key];
    var sheet = spreadsheet.getSheetByName(definition.name);
    if (!sheet) {
      if (createMissing) {
        sheet = spreadsheet.insertSheet(definition.name);
      } else {
        return;
      }
    }
    foundCount++;
    if (sheet.getLastRow() === 0 && createMissing) {
      sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
      sheet.setFrozenRows(1);
    }
    result[key] = sheet;
  });

  if (!createMissing && foundCount === 0) return null;
  return result;
}

function setupAccountingBackend(token) {
  try {
    var sheets = accountingEnsureSheets_(true);
    return accountingResult_(true, 'OK', 'Đã kiểm tra cấu trúc kế toán; các bảng foundation được tạo rỗng, không có seed dữ liệu.');
  } catch (e) {
    return accountingResult_(false, 'SETUP_FAILED', 'Không thể khởi tạo bảng kế toán: ' + e.message);
  }
}

function accountingRequireFoundationRole_(actor) {
  var role = String(actor && actor.role || '').toLowerCase();
  if (!['admin', 'superadmin', 'accounting', 'accountant', 'manager'].includes(role)) {
    throw { success: false, code: 'FORBIDDEN', message: 'Chỉ kế toán hoặc quản trị viên mới được ghi cấu hình foundation kế toán.' };
  }
}

function accountingNormalizeNormalSide_(rawSide) {
  var raw = String(rawSide || '').trim().toUpperCase();
  if (raw === 'DEBIT' || raw === 'DƯ NỢ' || raw === 'DU NO') return 'DEBIT';
  if (raw === 'CREDIT' || raw === 'DƯ CÓ' || raw === 'DU CO') return 'CREDIT';
  if (raw === 'BOTH' || raw === 'LƯỠNG TÍNH' || raw === 'LUONG TINH') return 'BOTH';
  return raw;
}

function accountingSaveAccountMapping(payload, token) {
  var lock;
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    var accountCode = String(payload && payload.accountCode || '').trim();
    var accountName = String(payload && payload.accountName || '').trim();
    var normalSide = accountingNormalizeNormalSide_(payload && payload.normalSide);
    if (!/^[A-Za-z0-9._-]{3,16}$/.test(accountCode) || !accountName || !['DEBIT', 'CREDIT', 'BOTH'].includes(normalSide)) {
      throw new Error('INVALID_ACCOUNT_MAPPING: Tài khoản, tên tài khoản và NormalSide bắt buộc.');
    }
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.accountMappings) throw new Error('SOURCE_MISSING: AccountMappings chưa được khởi tạo.');
    var sheet = sheets.accountMappings;
    var now = new Date();
    var row = [accountCode, accountName, normalSide,
      payload.openingBalanceRequired !== false, payload.active !== false,
      actor.username, now];
    var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    var found = -1;
    for (var i = 0; i < values.length; i++) {
      if (String(values[i][0] || '').trim() === accountCode) { found = i + 2; break; }
    }
    if (found > 0) sheet.getRange(found, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return accountingResult_(true, 'OK', 'Đã lưu mapping tài khoản ' + accountCode + '.', { accountCode: accountCode });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'ACCOUNT_MAPPING_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingSaveOpeningBalance(payload, token) {
  var lock;
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    var fiscalYear = Number(payload && payload.fiscalYear);
    var branch = String(payload && payload.branch || '').trim();
    var accountCode = String(payload && payload.accountCode || '').trim();
    var openingDebit = accountingSafeNumber_(payload && payload.openingDebit);
    var openingCredit = accountingSafeNumber_(payload && payload.openingCredit);
    if (!fiscalYear || !branch || !/^[A-Za-z0-9._-]{3,16}$/.test(accountCode) ||
        openingDebit < 0 || openingCredit < 0 || (openingDebit > 0 && openingCredit > 0)) {
      throw new Error('INVALID_OPENING_BALANCE: Năm, chi nhánh, tài khoản hoặc số dư đầu kỳ không hợp lệ.');
    }
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.accountOpeningBalances) throw new Error('SOURCE_MISSING: AccountOpeningBalances chưa được khởi tạo.');
    var sheet = sheets.accountOpeningBalances;
    var now = new Date();
    var reconciled = payload.reconciled === true;
    var row = [fiscalYear, branch, accountCode, openingDebit, openingCredit, reconciled,
      String(payload.sourceReference || '').trim(),
      reconciled ? actor.username : '', reconciled ? now : '',
      actor.username, now];
    var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    var found = -1;
    for (var i = 0; i < values.length; i++) {
      if (Number(values[i][0]) === fiscalYear &&
          String(values[i][1] || '').trim().toUpperCase() === branch.toUpperCase() &&
          String(values[i][2] || '').trim() === accountCode) { found = i + 2; break; }
    }
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    if (found > 0) sheet.getRange(found, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    return accountingResult_(true, 'OK', 'Đã lưu số dư đầu kỳ.', { fiscalYear: fiscalYear, branch: branch, accountCode: accountCode });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'OPENING_BALANCE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingGetGoLiveFoundation(year, token) {
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    var targetYear = Number(year) || new Date().getFullYear();
    var ss = getAccountingSpreadsheet_();
    var mappings = {};
    var mappingSheet = ss.getSheetByName(ACCOUNTING_SHEETS_.accountMappings.name);
    if (mappingSheet && mappingSheet.getLastRow() >= 2) {
      var mRows = mappingSheet.getDataRange().getValues();
      var mMap = accountingBuildHeaderMap_(mRows[0]);
      for (var i = 1; i < mRows.length; i++) {
        var code = String(accountingPickCell_(mRows[i], mMap, ['AccountCode'], 0) || '').trim();
        if (!code) continue;
        var activeVal = accountingPickCell_(mRows[i], mMap, ['Active'], 4);
        var activeNorm = String(activeVal === undefined || activeVal === null ? '' : activeVal).trim().toUpperCase();
        var active = activeVal === true || ['TRUE', '1', 'YES', 'ACTIVE', 'ĐANG HOẠT ĐỘNG', 'ĐANG KÍCH HOẠT'].includes(activeNorm);
        mappings[code] = {
          name: String(accountingPickCell_(mRows[i], mMap, ['AccountName'], 1) || '').trim(),
          normalSide: String(accountingPickCell_(mRows[i], mMap, ['NormalSide'], 2) || 'DEBIT').trim().toUpperCase(),
          active: active
        };
      }
    }

    var openingBalances = {};
    var openingSheet = ss.getSheetByName(ACCOUNTING_SHEETS_.accountOpeningBalances.name);
    if (openingSheet && openingSheet.getLastRow() >= 2) {
      var oRows = openingSheet.getDataRange().getValues();
      var oMap = accountingBuildHeaderMap_(oRows[0]);
      for (var j = 1; j < oRows.length; j++) {
        var rowYear = Number(accountingPickCell_(oRows[j], oMap, ['FiscalYear'], 0));
        var rowBranch = String(accountingPickCell_(oRows[j], oMap, ['Branch'], 1) || '').trim().toUpperCase();
        var oCode = String(accountingPickCell_(oRows[j], oMap, ['AccountCode'], 2) || '').trim();
        if (rowYear !== targetYear || rowBranch !== 'ALL' || !oCode) continue;
        var recNorm = String(accountingPickCell_(oRows[j], oMap, ['Reconciled'], 5) || '').trim().toUpperCase();
        openingBalances[oCode] = {
          debit: accountingSafeNumber_(accountingPickCell_(oRows[j], oMap, ['OpeningDebit'], 3)),
          credit: accountingSafeNumber_(accountingPickCell_(oRows[j], oMap, ['OpeningCredit'], 4)),
          reconciled: ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(recNorm),
          sourceReference: String(accountingPickCell_(oRows[j], oMap, ['SourceReference'], 6) || '').trim()
        };
      }
    }

    var vatCarryForward = [];
    var carrySheet = ss.getSheetByName(ACCOUNTING_SHEETS_.vatCarryForwardBalances.name);
    if (carrySheet && carrySheet.getLastRow() >= 2) {
      var cRows = carrySheet.getDataRange().getValues();
      var cMap = accountingBuildHeaderMap_(cRows[0]);
      for (var k = 1; k < cRows.length; k++) {
        var cYear = Number(accountingPickCell_(cRows[k], cMap, ['FiscalYear'], 0));
        var cBranch = String(accountingPickCell_(cRows[k], cMap, ['Branch'], 2) || '').trim().toUpperCase();
        if (cYear !== targetYear || cBranch !== 'ALL') continue;
        var cRecNorm = String(accountingPickCell_(cRows[k], cMap, ['Reconciled'], 10) || '').trim().toUpperCase();
        vatCarryForward.push({
          fiscalYear: cYear,
          period: String(accountingPickCell_(cRows[k], cMap, ['Period'], 1) || '').trim().toUpperCase(),
          branch: 'ALL',
          taxType: String(accountingPickCell_(cRows[k], cMap, ['TaxType'], 3) || 'VAT').trim().toUpperCase(),
          closingCredit: accountingSafeNumber_(accountingPickCell_(cRows[k], cMap, ['ClosingCredit'], 8)),
          closingDebit: accountingSafeNumber_(accountingPickCell_(cRows[k], cMap, ['ClosingDebit'], 9)),
          reconciled: ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(cRecNorm),
          sourceReference: String(accountingPickCell_(cRows[k], cMap, ['SourceReference'], 11) || '').trim()
        });
      }
    }

    return accountingResult_(true, 'OK', 'Đã tải dữ liệu foundation kế toán.', {
      year: targetYear,
      mappings: mappings,
      openingBalances: openingBalances,
      vatCarryForward: vatCarryForward
    });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'GO_LIVE_FOUNDATION_LOAD_ERROR', String(e && e.message || e));
  }
}

function accountingSaveAccountMappingsBatch(rows, token) {
  var lock;
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    if (!Array.isArray(rows) || !rows.length) {
      throw new Error('INVALID_ACCOUNT_MAPPING: Danh sách mapping tài khoản không được trống.');
    }
    var seen = {};
    var normalized = rows.map(function(item) {
      var accountCode = String(item && item.accountCode || '').trim();
      var accountName = String(item && item.accountName || '').trim();
      var normalSide = accountingNormalizeNormalSide_(item && item.normalSide);
      if (!/^[A-Za-z0-9._-]{3,16}$/.test(accountCode) || !accountName || !['DEBIT', 'CREDIT', 'BOTH'].includes(normalSide)) {
        throw new Error('INVALID_ACCOUNT_MAPPING: Tài khoản, tên tài khoản và NormalSide bắt buộc (' + (accountCode || 'TRỐNG') + ').');
      }
      if (seen[accountCode]) {
        throw new Error('INVALID_ACCOUNT_MAPPING: Trùng mã tài khoản ' + accountCode + ' trong danh sách.');
      }
      seen[accountCode] = true;
      return {
        accountCode: accountCode,
        accountName: accountName,
        normalSide: normalSide,
        openingBalanceRequired: item.openingBalanceRequired !== false,
        active: item.active !== false
      };
    });

    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.accountMappings) throw new Error('SOURCE_MISSING: AccountMappings chưa được khởi tạo.');
    var sheet = sheets.accountMappings;
    var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    var rowIndexByCode = {};
    for (var i = 0; i < values.length; i++) {
      var code = String(values[i][0] || '').trim();
      if (code) rowIndexByCode[code] = i + 2;
    }
    var now = new Date();
    var toAppend = [];
    normalized.forEach(function(item) {
      var row = [item.accountCode, item.accountName, item.normalSide, item.openingBalanceRequired, item.active, actor.username, now];
      var found = rowIndexByCode[item.accountCode];
      if (found) {
        sheet.getRange(found, 1, 1, row.length).setValues([row]);
      } else {
        toAppend.push(row);
      }
    });
    if (toAppend.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, toAppend[0].length).setValues(toAppend);
    }
    return accountingResult_(true, 'OK', 'Đã lưu ' + normalized.length + ' mapping tài khoản.', { count: normalized.length });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'ACCOUNT_MAPPING_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingSaveOpeningBalancesBatch(payload, token) {
  var lock;
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    var fiscalYear = Number(payload && payload.fiscalYear);
    var branch = String(payload && payload.branch || 'ALL').trim();
    var sourceReference = String(payload && payload.sourceReference || '').trim();
    var reconciled = payload && payload.reconciled === true;
    var rows = payload && payload.rows;
    if (!fiscalYear || !branch || !Array.isArray(rows) || !rows.length) {
      throw new Error('INVALID_OPENING_BALANCE: Năm, chi nhánh và danh sách số dư đầu kỳ là bắt buộc.');
    }
    var seen = {};
    var totalDebit = 0;
    var totalCredit = 0;
    var normalized = rows.map(function(item) {
      var accountCode = String(item && item.accountCode || '').trim();
      var openingDebit = accountingSafeNumber_(item && item.openingDebit);
      var openingCredit = accountingSafeNumber_(item && item.openingCredit);
      if (!/^[A-Za-z0-9._-]{3,16}$/.test(accountCode) || openingDebit < 0 || openingCredit < 0 || (openingDebit > 0 && openingCredit > 0)) {
        throw new Error('INVALID_OPENING_BALANCE: Số dư đầu kỳ không hợp lệ cho tài khoản ' + (accountCode || 'TRỐNG') + '.');
      }
      if (seen[accountCode]) {
        throw new Error('INVALID_OPENING_BALANCE: Trùng tài khoản ' + accountCode + ' trong batch.');
      }
      seen[accountCode] = true;
      totalDebit += openingDebit;
      totalCredit += openingCredit;
      return { accountCode: accountCode, openingDebit: openingDebit, openingCredit: openingCredit };
    });
    var difference = Math.round((totalDebit - totalCredit) * 100) / 100;
    if (reconciled && Math.abs(difference) >= 0.005) {
      return accountingResult_(false, 'OPENING_UNBALANCED', 'Không thể đối soát: tổng Nợ và tổng Có chưa cân bằng.', {
        openingDebitTotal: totalDebit,
        openingCreditTotal: totalCredit,
        difference: difference
      });
    }

    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.accountOpeningBalances) throw new Error('SOURCE_MISSING: AccountOpeningBalances chưa được khởi tạo.');
    var sheet = sheets.accountOpeningBalances;
    var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues() : [];
    var rowIndexByCode = {};
    var branchUpper = branch.toUpperCase();
    for (var i = 0; i < values.length; i++) {
      if (Number(values[i][0]) === fiscalYear && String(values[i][1] || '').trim().toUpperCase() === branchUpper) {
        var code = String(values[i][2] || '').trim();
        if (code) rowIndexByCode[code] = i + 2;
      }
    }
    var now = new Date();
    var toAppend = [];
    normalized.forEach(function(item) {
      var row = [
        fiscalYear, branch, item.accountCode, item.openingDebit, item.openingCredit, reconciled,
        sourceReference, reconciled ? actor.username : '', reconciled ? now : '',
        actor.username, now
      ];
      var found = rowIndexByCode[item.accountCode];
      if (found) {
        sheet.getRange(found, 1, 1, row.length).setValues([row]);
      } else {
        toAppend.push(row);
      }
    });
    if (toAppend.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, toAppend[0].length).setValues(toAppend);
    }
    return accountingResult_(true, 'OK', 'Đã lưu ' + normalized.length + ' số dư đầu kỳ.', {
      fiscalYear: fiscalYear,
      branch: branch,
      count: normalized.length,
      openingDebitTotal: totalDebit,
      openingCreditTotal: totalCredit
    });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'OPENING_BALANCE_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingSaveJournal(payload, token) {
  var lock;
  try {
    var actor = getAccountingActor_(token);
    accountingRequireFoundationRole_(actor);
    if (!payload || !payload.journalId || !payload.postingDate || !Array.isArray(payload.lines) || payload.lines.length < 2) {
      throw new Error('INVALID_JOURNAL: JournalId, PostingDate và ít nhất hai dòng Nợ/Có là bắt buộc.');
    }
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.generalLedger || !sheets.accountMappings) {
      throw new Error('SOURCE_MISSING: GeneralLedger hoặc AccountMappings chưa được khởi tạo.');
    }
    var mappingData = sheets.accountMappings.getLastRow() > 1
      ? sheets.accountMappings.getDataRange().getValues()
      : null;
    var mappingMap = {};
    if (mappingData) {
      for (var m = 1; m < mappingData.length; m++) {
        if (String(mappingData[m][4] || '').trim().toLowerCase() !== 'false') {
          mappingMap[String(mappingData[m][0] || '').trim()] = true;
        }
      }

      function accountingGetFoundationStatus_(year, period, branch) {
        var spreadsheet = getAccountingSpreadsheet_();
        year = Number(year) || new Date().getFullYear();
        period = String(period || 'YEAR').toUpperCase();
        branch = String(branch || 'ALL').trim().toUpperCase();
        var missing = [];
        var mappings = {};
        var mappingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountMappings.name);
        if (!mappingSheet) missing.push('AccountMappings chưa được khởi tạo');
        else if (mappingSheet.getLastRow() < 2) missing.push('AccountMappings chưa có tài khoản được mapping');
        else {
          var mappingData = mappingSheet.getDataRange().getValues();
          for (var m = 1; m < mappingData.length; m++) {
            var active = String(mappingData[m][4] || '').trim().toUpperCase();
            if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
            var code = String(mappingData[m][0] || '').trim();
            if (code) mappings[code] = {
              name: String(mappingData[m][1] || code),
              normalSide: String(mappingData[m][2] || '').trim().toUpperCase()
            };
          }
        }

        var openingRows = [];
        var openingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountOpeningBalances.name);
        if (!openingSheet) missing.push('AccountOpeningBalances chưa được khởi tạo');
        else if (openingSheet.getLastRow() < 2) missing.push('Số dư đầu kỳ chưa được nhập và đối soát');
        else {
          var openingData = openingSheet.getDataRange().getValues();
          for (var o = 1; o < openingData.length; o++) {
            var rowYear = Number(openingData[o][0]);
            var rowBranch = String(openingData[o][1] || '').trim().toUpperCase();
            var accountCode = String(openingData[o][2] || '').trim();
            var reconciled = ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(String(openingData[o][5] || '').trim().toUpperCase());
            if (rowYear === year && (branch === 'ALL' || rowBranch === branch)) {
              if (!reconciled) missing.push('Số dư đầu kỳ tài khoản ' + accountCode + ' chưa đối soát');
              if (!mappings[accountCode]) missing.push('Số dư đầu kỳ tài khoản ' + accountCode + ' chưa có mapping');
              openingRows.push({
                accountCode: accountCode,
                debit: accountingSafeNumber_(openingData[o][3]),
                credit: accountingSafeNumber_(openingData[o][4])
              });
            }
          }
        }

        var ledgerRows = [];
        var ledgerSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.generalLedger.name);
        if (!ledgerSheet) missing.push('GeneralLedger chưa được khởi tạo');
        else if (ledgerSheet.getLastRow() >= 2) {
          var ledgerData = ledgerSheet.getDataRange().getValues();
          for (var l = 1; l < ledgerData.length; l++) {
            var ledgerStatus = String(ledgerData[l][13] || '').trim().toUpperCase();
            var rowYear = Number(ledgerData[l][4]);
            var rowPeriod = String(ledgerData[l][5] || '').trim().toUpperCase();
            var rowBranch = String(ledgerData[l][6] || '').trim().toUpperCase();
            var accountCode = String(ledgerData[l][7] || '').trim();
            if (ledgerStatus !== 'POSTED' || rowYear !== year) continue;
            if (branch !== 'ALL' && rowBranch !== branch) continue;
            if (period !== 'YEAR' && rowPeriod !== 'YEAR' && rowPeriod !== period) continue;
            if (!mappings[accountCode]) missing.push('Bút toán tài khoản ' + accountCode + ' chưa có mapping');
            ledgerRows.push({
              accountCode: accountCode,
              debit: accountingSafeNumber_(ledgerData[l][8]),
              credit: accountingSafeNumber_(ledgerData[l][9])
            });
          }
        }

        var openingDebit = 0, openingCredit = 0, ledgerDebit = 0, ledgerCredit = 0;
        openingRows.forEach(function(row) { openingDebit += row.debit; openingCredit += row.credit; });
        ledgerRows.forEach(function(row) { ledgerDebit += row.debit; ledgerCredit += row.credit; });
        if (openingRows.length && openingDebit !== openingCredit) missing.push('Số dư đầu kỳ không cân Nợ/Có');
        if (ledgerRows.length && ledgerDebit !== ledgerCredit) missing.push('Sổ cái phát sinh không cân Nợ/Có');

        var byAccount = {};
        openingRows.forEach(function(row) {
          if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
          byAccount[row.accountCode].openDebit += row.debit;
          byAccount[row.accountCode].openCredit += row.credit;
        });
        ledgerRows.forEach(function(row) {
          if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
          byAccount[row.accountCode].deltaDebit += row.debit;
          byAccount[row.accountCode].deltaCredit += row.credit;
        });
        var accounts = Object.keys(byAccount).sort().map(function(accountCode) {
          var item = byAccount[accountCode];
          var normal = mappings[accountCode] && mappings[accountCode].normalSide;
          var closeDebit = item.openDebit + item.deltaDebit;
          var closeCredit = item.openCredit + item.deltaCredit;
          if (normal === 'BOTH') {
            if (closeDebit >= closeCredit) {
              closeDebit = closeDebit - closeCredit;
              closeCredit = 0;
            } else {
              closeCredit = closeCredit - closeDebit;
              closeDebit = 0;
            }
          } else if (normal === 'CREDIT') {
            var creditClose = closeCredit - closeDebit;
            closeDebit = 0;
            closeCredit = creditClose > 0 ? creditClose : 0;
          } else {
            var debitClose = closeDebit - closeCredit;
            closeDebit = debitClose > 0 ? debitClose : 0;
            closeCredit = 0;
          }
          return {
            accountCode: accountCode,
            accountName: mappings[accountCode] ? mappings[accountCode].name : accountCode,
            openDebit: item.openDebit, openCredit: item.openCredit,
            deltaDebit: item.deltaDebit, deltaCredit: item.deltaCredit,
            closeDebit: closeDebit, closeCredit: closeCredit
          };
        });
        var uniqueMissing = missing.filter(function(value, index, list) { return list.indexOf(value) === index; });
        return {
          completeness: uniqueMissing.length === 0 ? 'READY' : 'INCOMPLETE',
          missing: uniqueMissing,
          accounts: accounts,
          totals: {
            openingDebit: openingDebit, openingCredit: openingCredit,
            ledgerDebit: ledgerDebit, ledgerCredit: ledgerCredit
          }
        };
      }

      function accountingGetFoundationStatus(year, period, branch, token) {
        try {
          getAccountingActor_(token);
          var status = accountingGetFoundationStatus_(year, period, branch);
          return accountingResult_(true, status.completeness === 'READY' ? 'OK' : 'REPORT_INCOMPLETE',
            status.completeness === 'READY' ? 'Foundation kế toán đã đủ căn cứ.' : 'Foundation kế toán chưa đủ dữ liệu đối soát.',
            status);
        } catch (e) {
          if (e && e.success === false) return e;
          return accountingResult_(false, 'FOUNDATION_ERROR', 'Không thể kiểm tra foundation kế toán: ' + e.message);
        }
      }

      function accountingGetFoundationStatus_(year, period, branch) {
        var spreadsheet = getAccountingSpreadsheet_();
        year = Number(year) || new Date().getFullYear();
        period = String(period || 'YEAR').toUpperCase();
        branch = String(branch || 'ALL').trim().toUpperCase();
        var missing = [];
        var mappings = {};
        var mappingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountMappings.name);
        if (!mappingSheet) missing.push('AccountMappings chưa được khởi tạo');
        else if (mappingSheet.getLastRow() < 2) missing.push('AccountMappings chưa có tài khoản được mapping');
        else {
          var mappingData = mappingSheet.getDataRange().getValues();
          for (var m = 1; m < mappingData.length; m++) {
            var active = String(mappingData[m][4] || '').trim().toUpperCase();
            if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
            var code = String(mappingData[m][0] || '').trim();
            if (code) mappings[code] = {
              name: String(mappingData[m][1] || code),
              normalSide: String(mappingData[m][2] || '').trim().toUpperCase()
            };
          }
        }

        var openingRows = [];
        var openingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountOpeningBalances.name);
        if (!openingSheet) missing.push('AccountOpeningBalances chưa được khởi tạo');
        else if (openingSheet.getLastRow() < 2) missing.push('Số dư đầu kỳ chưa được nhập và đối soát');
        else {
          var openingData = openingSheet.getDataRange().getValues();
          for (var o = 1; o < openingData.length; o++) {
            var rowYear = Number(openingData[o][0]);
            var rowBranch = String(openingData[o][1] || '').trim().toUpperCase();
            var code = String(openingData[o][2] || '').trim();
            var reconciled = ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(String(openingData[o][5] || '').trim().toUpperCase());
            if (rowYear === year && (branch === 'ALL' || rowBranch === branch)) {
              if (!reconciled) missing.push('Số dư đầu kỳ tài khoản ' + code + ' chưa đối soát');
              if (!mappings[code]) missing.push('Số dư đầu kỳ tài khoản ' + code + ' chưa có mapping');
              openingRows.push({
                accountCode: code,
                debit: accountingSafeNumber_(openingData[o][3]),
                credit: accountingSafeNumber_(openingData[o][4])
              });
            }
          }
        }

        var ledgerRows = [];
        var ledgerSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.generalLedger.name);
        if (!ledgerSheet) missing.push('GeneralLedger chưa được khởi tạo');
        else if (ledgerSheet.getLastRow() >= 2) {
          var ledgerData = ledgerSheet.getDataRange().getValues();
          for (var l = 1; l < ledgerData.length; l++) {
            var status = String(ledgerData[l][13] || '').trim().toUpperCase();
            var rowYear = Number(ledgerData[l][4]);
            var rowPeriod = String(ledgerData[l][5] || '').trim().toUpperCase();
            var rowBranch = String(ledgerData[l][6] || '').trim().toUpperCase();
            var code = String(ledgerData[l][7] || '').trim();
            if (status !== 'POSTED' || rowYear !== year) continue;
            if (branch !== 'ALL' && rowBranch !== branch) continue;
            if (period !== 'YEAR' && rowPeriod !== 'YEAR' && rowPeriod !== period) continue;
            if (!mappings[code]) missing.push('Bút toán tài khoản ' + code + ' chưa có mapping');
            ledgerRows.push({
              journalId: String(ledgerData[l][1] || ''),
              accountCode: code,
              debit: accountingSafeNumber_(ledgerData[l][8]),
              credit: accountingSafeNumber_(ledgerData[l][9])
            });
          }
        }

        var totalOpeningDebit = 0;
        var totalOpeningCredit = 0;
        var totalLedgerDebit = 0;
        var totalLedgerCredit = 0;
        openingRows.forEach(function(row) { totalOpeningDebit += row.debit; totalOpeningCredit += row.credit; });
        ledgerRows.forEach(function(row) { totalLedgerDebit += row.debit; totalLedgerCredit += row.credit; });
        if (openingRows.length > 0 && totalOpeningDebit !== totalOpeningCredit) {
          missing.push('Số dư đầu kỳ không cân Nợ/Có');
        }
        if (ledgerRows.length > 0 && totalLedgerDebit !== totalLedgerCredit) {
          missing.push('Sổ cái phát sinh không cân Nợ/Có');
        }

        var byAccount = {};
        openingRows.forEach(function(row) {
          if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { accountCode: row.accountCode, openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
          byAccount[row.accountCode].openDebit += row.debit;
          byAccount[row.accountCode].openCredit += row.credit;
        });
        ledgerRows.forEach(function(row) {
          if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { accountCode: row.accountCode, openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
          byAccount[row.accountCode].deltaDebit += row.debit;
          byAccount[row.accountCode].deltaCredit += row.credit;
        });
        var accounts = Object.keys(byAccount).sort().map(function(code) {
          var item = byAccount[code];
          var closeDebit = item.openDebit + item.deltaDebit;
          var closeCredit = item.openCredit + item.deltaCredit;
          var normal = mappings[code] && mappings[code].normalSide;
          if (normal === 'BOTH') {
            if (closeDebit >= closeCredit) {
              closeDebit = closeDebit - closeCredit;
              closeCredit = 0;
            } else {
              closeCredit = closeCredit - closeDebit;
              closeDebit = 0;
            }
          } else if (normal === 'CREDIT') {
            var creditClose = closeCredit - closeDebit;
            closeDebit = 0;
            closeCredit = creditClose > 0 ? creditClose : 0;
          } else {
            var debitClose = closeDebit - closeCredit;
            closeDebit = debitClose > 0 ? debitClose : 0;
            closeCredit = 0;
          }
          return {
            accountCode: code,
            accountName: mappings[code] ? mappings[code].name : code,
            openDebit: item.openDebit,
            openCredit: item.openCredit,
            deltaDebit: item.deltaDebit,
            deltaCredit: item.deltaCredit,
            closeDebit: closeDebit,
            closeCredit: closeCredit
          };
        });

        var uniqueMissing = missing.filter(function(value, index, list) { return list.indexOf(value) === index; });
        return {
          completeness: uniqueMissing.length === 0 ? 'READY' : 'INCOMPLETE',
          missing: uniqueMissing,
          accounts: accounts,
          totals: {
            openingDebit: totalOpeningDebit,
            openingCredit: totalOpeningCredit,
            ledgerDebit: totalLedgerDebit,
            ledgerCredit: totalLedgerCredit
          }
        };
      }

      function accountingGetFoundationStatus(year, period, branch, token) {
        try {
          getAccountingActor_(token);
          var status = accountingGetFoundationStatus_(year, period, branch);
          return accountingResult_(true, status.completeness === 'READY' ? 'OK' : 'REPORT_INCOMPLETE',
            status.completeness === 'READY' ? 'Foundation kế toán đã đủ căn cứ.' : 'Foundation kế toán chưa đủ dữ liệu đối soát.',
            status);
        } catch (e) {
          if (e && e.success === false) return e;
          return accountingResult_(false, 'FOUNDATION_ERROR', 'Không thể kiểm tra foundation kế toán: ' + e.message);
        }
      }
    }
    var totalDebit = 0;
    var totalCredit = 0;
    var prepared = [];
    for (var i = 0; i < payload.lines.length; i++) {
      var line = payload.lines[i];
      var accountCode = String(line.accountCode || '').trim();
      var debit = accountingSafeNumber_(line.debit);
      var credit = accountingSafeNumber_(line.credit);
      if (!mappingMap[accountCode] || debit < 0 || credit < 0 || (debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
        throw new Error('INVALID_JOURNAL_LINE: Tài khoản chưa mapping hoặc dòng Nợ/Có không hợp lệ.');
      }
      totalDebit += debit;
      totalCredit += credit;
      prepared.push(line);
    }
    if (totalDebit !== totalCredit) throw new Error('UNBALANCED_JOURNAL: Tổng Nợ phải bằng Tổng Có.');
    var journalId = String(payload.journalId).trim();
    var ledger = sheets.generalLedger;
    var ledgerValues = ledger.getLastRow() > 1 ? ledger.getRange(2, 1, ledger.getLastRow() - 1, ledger.getLastColumn()).getValues() : [];
    for (var e = 0; e < ledgerValues.length; e++) {
      if (String(ledgerValues[e][1] || '').trim() === journalId) {
        throw new Error('DUPLICATE_JOURNAL: JournalId đã tồn tại; không ghi thêm dòng trùng.');
      }
    }
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    var now = new Date();
    var postingDate = accountingFormatIsoDate_(payload.postingDate);
    var fiscalYear = Number(payload.fiscalYear) || Number(postingDate.substring(0, 4));
    var period = String(payload.period || 'YEAR').trim().toUpperCase();
    var branch = String(payload.branch || actor.branch || 'ALL').trim();
    var status = payload.status === 'DRAFT' ? 'DRAFT' : 'POSTED';
    prepared.forEach(function(line, index) {
      var accountCode = String(line.accountCode).trim();
      ledger.appendRow([
        ACCOUNTING_SCHEMA_VERSION_, journalId, String(index + 1), postingDate, fiscalYear,
        period, branch, accountCode, accountingSafeNumber_(line.debit),
        accountingSafeNumber_(line.credit), String(payload.sourceType || '').trim(),
        String(payload.sourceId || '').trim(), String(line.description || payload.description || '').trim(),
        status, actor.username, now,
        status === 'POSTED' ? actor.username : '', status === 'POSTED' ? now : ''
      ]);
    });
    return accountingResult_(true, 'OK', 'Đã ghi sổ cái kép; ' + (status === 'POSTED' ? 'dòng đã POSTED.' : 'dòng ở trạng thái DRAFT.'), { journalId: journalId, status: status, totalDebit: totalDebit, totalCredit: totalCredit });
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'JOURNAL_ERROR', String(e && e.message || e));
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function accountingGetFoundationStatus_(year, period, branch) {
  var spreadsheet = getAccountingSpreadsheet_();
  year = Number(year) || new Date().getFullYear();
  period = String(period || 'YEAR').toUpperCase();
  branch = String(branch || 'ALL').trim().toUpperCase();
  var missing = [];
  var mappings = {};
  var mappingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountMappings.name);
  if (!mappingSheet) missing.push('AccountMappings chưa được khởi tạo');
  else if (mappingSheet.getLastRow() < 2) missing.push('AccountMappings chưa có tài khoản được mapping');
  else {
    var mappingData = mappingSheet.getDataRange().getValues();
    for (var m = 1; m < mappingData.length; m++) {
      var active = String(mappingData[m][4] || '').trim().toUpperCase();
      if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
      var code = String(mappingData[m][0] || '').trim();
      if (code) mappings[code] = { name: String(mappingData[m][1] || code), normalSide: String(mappingData[m][2] || '').trim().toUpperCase() };
    }
  }
  var openingRows = [];
  var openingSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountOpeningBalances.name);
  if (!openingSheet) missing.push('AccountOpeningBalances chưa được khởi tạo');
  else if (openingSheet.getLastRow() < 2) missing.push('Số dư đầu kỳ chưa được nhập và đối soát');
  else {
    var openingData = openingSheet.getDataRange().getValues();
    for (var o = 1; o < openingData.length; o++) {
      var rowYear = Number(openingData[o][0]);
      var rowBranch = String(openingData[o][1] || '').trim().toUpperCase();
      var code = String(openingData[o][2] || '').trim();
      var reconciled = ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(String(openingData[o][5] || '').trim().toUpperCase());
      if (rowYear === year && (branch === 'ALL' || rowBranch === branch)) {
        if (!reconciled) missing.push('Số dư đầu kỳ tài khoản ' + code + ' chưa đối soát');
        if (!mappings[code]) missing.push('Số dư đầu kỳ tài khoản ' + code + ' chưa có mapping');
        openingRows.push({ accountCode: code, debit: accountingSafeNumber_(openingData[o][3]), credit: accountingSafeNumber_(openingData[o][4]) });
      }
    }
  }
  var ledgerRows = [];
  var ledgerSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.generalLedger.name);
  if (!ledgerSheet) missing.push('GeneralLedger chưa được khởi tạo');
  else if (ledgerSheet.getLastRow() >= 2) {
    var ledgerData = ledgerSheet.getDataRange().getValues();
    for (var l = 1; l < ledgerData.length; l++) {
      var ledgerStatus = String(ledgerData[l][13] || '').trim().toUpperCase();
      var rowYear = Number(ledgerData[l][4]);
      var rowPeriod = String(ledgerData[l][5] || '').trim().toUpperCase();
      var rowBranch = String(ledgerData[l][6] || '').trim().toUpperCase();
      var code = String(ledgerData[l][7] || '').trim();
      if (ledgerStatus !== 'POSTED' || rowYear !== year) continue;
      if (branch !== 'ALL' && rowBranch !== branch) continue;
      if (period !== 'YEAR' && rowPeriod !== 'YEAR' && rowPeriod !== period) continue;
      if (!mappings[code]) missing.push('Bút toán tài khoản ' + code + ' chưa có mapping');
      ledgerRows.push({ accountCode: code, debit: accountingSafeNumber_(ledgerData[l][8]), credit: accountingSafeNumber_(ledgerData[l][9]) });
    }
  }
  var openingDebit = 0, openingCredit = 0, ledgerDebit = 0, ledgerCredit = 0;
  openingRows.forEach(function(row) { openingDebit += row.debit; openingCredit += row.credit; });
  ledgerRows.forEach(function(row) { ledgerDebit += row.debit; ledgerCredit += row.credit; });
  if (openingRows.length && openingDebit !== openingCredit) missing.push('Số dư đầu kỳ không cân Nợ/Có');
  if (ledgerRows.length && ledgerDebit !== ledgerCredit) missing.push('Sổ cái phát sinh không cân Nợ/Có');
  var byAccount = {};
  openingRows.forEach(function(row) {
    if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
    byAccount[row.accountCode].openDebit += row.debit;
    byAccount[row.accountCode].openCredit += row.credit;
  });
  ledgerRows.forEach(function(row) {
    if (!byAccount[row.accountCode]) byAccount[row.accountCode] = { openDebit: 0, openCredit: 0, deltaDebit: 0, deltaCredit: 0 };
    byAccount[row.accountCode].deltaDebit += row.debit;
    byAccount[row.accountCode].deltaCredit += row.credit;
  });
  var accounts = Object.keys(byAccount).sort().map(function(code) {
    var item = byAccount[code];
    var closeDebit = item.openDebit + item.deltaDebit;
    var closeCredit = item.openCredit + item.deltaCredit;
    if ((mappings[code] && mappings[code].normalSide) === 'CREDIT') {
      var creditClose = closeCredit - closeDebit;
      closeDebit = 0;
      closeCredit = creditClose > 0 ? creditClose : 0;
    } else {
      var debitClose = closeDebit - closeCredit;
      closeDebit = debitClose > 0 ? debitClose : 0;
      closeCredit = 0;
    }
    return {
      accountCode: code,
      accountName: mappings[code] ? mappings[code].name : code,
      openDebit: item.openDebit, openCredit: item.openCredit,
      deltaDebit: item.deltaDebit, deltaCredit: item.deltaCredit,
      closeDebit: closeDebit, closeCredit: closeCredit
    };
  });
  var uniqueMissing = missing.filter(function(value, index, list) { return list.indexOf(value) === index; });
  return {
    completeness: uniqueMissing.length === 0 ? 'READY' : 'INCOMPLETE',
    missing: uniqueMissing,
    accounts: accounts,
    totals: { openingDebit: openingDebit, openingCredit: openingCredit, ledgerDebit: ledgerDebit, ledgerCredit: ledgerCredit }
  };
}

function accountingGetFoundationStatus(year, period, branch, token) {
  try {
    getAccountingActor_(token);
    var status = accountingGetFoundationStatus_(year, period, branch);
    return accountingResult_(true, status.completeness === 'READY' ? 'OK' : 'REPORT_INCOMPLETE',
      status.completeness === 'READY' ? 'Foundation kế toán đã đủ căn cứ.' : 'Foundation kế toán chưa đủ dữ liệu đối soát.',
      status);
  } catch (e) {
    if (e && e.success === false) return e;
    return accountingResult_(false, 'FOUNDATION_ERROR', 'Không thể kiểm tra foundation kế toán: ' + e.message);
  }
}

/**
 * 1. SỔ QUỸ TIỀN MẶT (CASH BOOK - MẪU S01-DN)
 */
function accountingGetCashBook(token) {
  try {
    var actor = getAccountingActor_(token);
    var authSet = accountingAuthorizedBranchSet_(actor);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.cashBook || sheets.cashBook.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có bản ghi sổ quỹ.', {
        items: [],
        openingBalance: 0,
        totalReceipts: 0,
        totalPayments: 0,
        closingBalance: 0
      });
    }

    var sheet = sheets.cashBook;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var items = [];
    var totalReceipts = 0;
    var totalPayments = 0;
    var currentBalance = 0;

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      var branchVal = String(r[headers.indexOf('Branch')] || '').trim();
      if (authSet && branchVal && accountingNormalizeBranch_(branchVal) !== 'ALL' && !accountingCanAccessBranch_(actor, branchVal)) {
        continue;
      }
      var rec = Number(r[headers.indexOf('ReceiptAmount')]) || 0;
      var pay = Number(r[headers.indexOf('PaymentAmount')]) || 0;
      var bal = Number(r[headers.indexOf('Balance')]) || 0;

      totalReceipts += rec;
      totalPayments += pay;
      currentBalance = authSet ? (currentBalance + rec - pay) : bal;

      items.push({
        id: i,
        date: accountingFormatIsoDate_(r[headers.indexOf('Date')]),
        code: String(r[headers.indexOf('VoucherCode')] || ''),
        desc: String(r[headers.indexOf('Description')] || ''),
        account: String(r[headers.indexOf('AccountRef')] || ''),
        receipt: rec,
        payment: pay,
        balance: authSet ? currentBalance : bal,
        staff: String(r[headers.indexOf('Staff')] || ''),
        branch: branchVal
      });
    }

    var opening = currentBalance - (totalReceipts - totalPayments);

    return accountingResult_(true, 'OK', 'Tải sổ quỹ tiền mặt thành công.', {
      items: items,
      openingBalance: opening >= 0 ? opening : 0,
      totalReceipts: totalReceipts,
      totalPayments: totalPayments,
      closingBalance: currentBalance
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải sổ quỹ: ' + e.message, { items: [], openingBalance: 0, totalReceipts: 0, totalPayments: 0, closingBalance: 0 });
  }
}

function accountingSaveCashEntry(payload, token) {
  try {
    if (!payload || !payload.desc || (!payload.receipt && !payload.payment)) {
      return accountingResult_(false, 'VALIDATION_ERROR', 'Diễn giải và số tiền thu hoặc chi là bắt buộc.');
    }
    var actor = getAccountingActor_(token);
    var branch = accountingNormalizeBranch_(payload.branch) !== 'ALL' ? String(payload.branch).trim() : accountingResolveDefaultBranch_(actor);
    if (accountingNormalizedCheckRequired_(actor, branch)) {
      return accountingResult_(false, 'FORBIDDEN', 'Bạn không có quyền ghi sổ quỹ cho chi nhánh ' + branch + '.');
    }
    var sheets = accountingEnsureSheets_(true);
    var sheet = sheets.cashBook;
    var now = new Date().toISOString();
    var yearStr = String(new Date().getFullYear());

    var rec = Number(payload.receipt) || 0;
    var pay = Number(payload.payment) || 0;

    var prevBalance = 0;
    if (sheet.getLastRow() > 1) {
      var lastRowBal = sheet.getRange(sheet.getLastRow(), 9).getValue();
      prevBalance = Number(lastRowBal) || 0;
    }
    var newBalance = prevBalance + rec - pay;

    var voucherCode = payload.code;
    if (!voucherCode) {
      var prefix = rec > 0 ? 'PT' : 'PC';
      var nextIdx = sheet.getLastRow();
      voucherCode = prefix + '-' + yearStr + '-' + ('0000' + nextIdx).slice(-4);
    }

    var roles = accountingResolveAccountRoles_(getAccountingSpreadsheet_());
    var row = [
      ACCOUNTING_SCHEMA_VERSION_,
      'CB-' + Date.now(),
      payload.date || now.split('T')[0],
      voucherCode,
      payload.desc,
      payload.account || (rec > 0 ? roles.revenue : roles.opex),
      rec,
      pay,
      newBalance,
      payload.staff || actor.username,
      branch,
      now
    ];

    sheet.appendRow(row);
    return accountingResult_(true, 'OK', 'Đã ghi sổ quỹ thành công số chứng từ ' + voucherCode, { voucherCode: voucherCode, balance: newBalance, branch: branch });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi ghi sổ quỹ: ' + e.message);
  }
}

function accountingNormalizedCheckRequired_(actor, branch) {
  var authSet = accountingAuthorizedBranchSet_(actor);
  if (!authSet) return false;
  return !accountingCanAccessBranch_(actor, branch);
}

/**
 * 2. PHIẾU THU TIỀN MẶT (RECEIPTS)
 */
function accountingGetReceipts(token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.receipts || sheets.receipts.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có phiếu thu nào.', []);
    }
    var sheet = sheets.receipts;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var receipts = [];

    var roles = accountingResolveAccountRoles_(getAccountingSpreadsheet_());
    var defaultRecAcc = 'Nợ ' + roles.cash + ' / Có ' + roles.receivable;
    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      receipts.push({
        id: i,
        code: String(r[headers.indexOf('ReceiptCode')] || ''),
        date: accountingFormatIsoDate_(r[headers.indexOf('Date')]),
        payer: String(r[headers.indexOf('Payer')] || ''),
        reason: String(r[headers.indexOf('Reason')] || ''),
        amount: Number(r[headers.indexOf('Amount')]) || 0,
        account: String(r[headers.indexOf('DebitAccount')] || defaultRecAcc),
        creditAccount: String(r[headers.indexOf('CreditAccount')] || ''),
        status: String(r[headers.indexOf('Status')] || 'Đã ghi sổ'),
        statusClass: String(r[headers.indexOf('StatusClass')] || 'bg-emerald-50 text-emerald-700')
      });
    }
    return accountingResult_(true, 'OK', 'Tải danh sách phiếu thu thành công.', receipts);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải phiếu thu: ' + e.message, []);
  }
}

function accountingSaveReceipt(payload, token) {
  try {
    var payer = payload ? (payload.payer || payload.customer) : '';
    var amount = payload ? (Number(payload.amount) || 0) : 0;
    if (!payload || !payer || amount <= 0) {
      return accountingResult_(false, 'VALIDATION_ERROR', 'Người nộp và số tiền hợp lệ là bắt buộc.');
    }
    var actor = getAccountingActor_(token);
    var branch = accountingNormalizeBranch_(payload.branch) !== 'ALL' ? String(payload.branch).trim() : accountingResolveDefaultBranch_(actor);
    if (accountingNormalizedCheckRequired_(actor, branch)) {
      return accountingResult_(false, 'FORBIDDEN', 'Bạn không có quyền lập phiếu thu cho chi nhánh ' + branch + '.');
    }
    var sheets = accountingEnsureSheets_(true);
    var sheet = sheets.receipts;
    var ss = getAccountingSpreadsheet_();
    var roles = accountingResolveAccountRoles_(ss);
    var now = new Date().toISOString();
    var yearStr = String(new Date().getFullYear());

    var code = payload.code || payload.voucherNo;
    if (!code) {
      var nextIdx = sheet.getLastRow() >= 2 ? (sheet.getLastRow()) : 1;
      code = 'PT-' + yearStr + '-' + ('0000' + nextIdx).slice(-4);
    }

    var row = [
      ACCOUNTING_SCHEMA_VERSION_,
      code,
      payload.date || now.split('T')[0],
      payer,
      payload.reason || '',
      amount,
      payload.account || ('Nợ ' + roles.cash + ' / Có ' + roles.receivable),
      payload.creditAccount || roles.receivable,
      payload.status || 'Đã ghi sổ',
      'bg-emerald-50 text-emerald-700',
      payload.creator || actor.username,
      now
    ];

    sheet.appendRow(row);

    accountingSaveCashEntry({
      date: payload.date || now.split('T')[0],
      code: code,
      desc: (payer ? payer + ': ' : '') + (payload.reason || 'Thu tiền mặt'),
      account: payload.creditAccount || payload.account || roles.receivable,
      receipt: amount,
      payment: 0,
      staff: payload.creator || actor.username,
      branch: branch
    }, token);
    accountingRecalculateCashBookBalances_(ss);

    return accountingResult_(true, 'OK', 'Đã lưu phiếu thu ' + code, { code: code, amount: amount, branch: branch });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi lưu phiếu thu: ' + e.message);
  }
}

function accountingDeleteReceipt(code, token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.receipts || sheets.receipts.getLastRow() < 2) {
      return accountingResult_(false, 'NOT_FOUND', 'Không có phiếu thu để xóa.');
    }
    var ss = getAccountingSpreadsheet_();
    var sheet = sheets.receipts;
    var data = sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][1] || '').trim().toLowerCase() === String(code).trim().toLowerCase()) {
        var voucherCode = String(data[i][1] || '').trim();
        sheet.deleteRow(i + 1);
        accountingDeleteCashBookByVoucher_(ss, voucherCode);
        return accountingResult_(true, 'OK', 'Đã xóa phiếu thu ' + code + ' và cập nhật lại sổ quỹ tiền mặt.');
      }
    }
    return accountingResult_(false, 'NOT_FOUND', 'Không tìm thấy phiếu thu ' + code);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi xóa phiếu thu: ' + e.message);
  }
}

/**
 * 3. PHIẾU CHI TIỀN MẶT (PAYMENTS)
 */
function accountingGetPayments(token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.payments || sheets.payments.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có phiếu chi nào.', []);
    }
    var sheet = sheets.payments;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var payments = [];

    var roles = accountingResolveAccountRoles_(getAccountingSpreadsheet_());
    var defaultPayAcc = 'Nợ ' + roles.payable + ' / Có ' + roles.cash;
    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      payments.push({
        id: i,
        code: String(r[headers.indexOf('PaymentCode')] || ''),
        date: accountingFormatIsoDate_(r[headers.indexOf('Date')]),
        payee: String(r[headers.indexOf('Payee')] || ''),
        reason: String(r[headers.indexOf('Reason')] || ''),
        amount: Number(r[headers.indexOf('Amount')]) || 0,
        account: String(r[headers.indexOf('DebitAccount')] || defaultPayAcc),
        creditAccount: String(r[headers.indexOf('CreditAccount')] || roles.cash),
        approver: String(r[headers.indexOf('Approver')] || ''),
        status: String(r[headers.indexOf('Status')] || 'Đã xuất quỹ')
      });
    }
    return accountingResult_(true, 'OK', 'Tải danh sách phiếu chi thành công.', payments);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải phiếu chi: ' + e.message, []);
  }
}

function accountingSavePayment(payload, token) {
  try {
    var payee = payload ? (payload.payee || payload.receiver) : '';
    var amount = payload ? (Number(payload.amount) || 0) : 0;
    if (!payload || !payee || amount <= 0) {
      return accountingResult_(false, 'VALIDATION_ERROR', 'Người nhận và số tiền chi hợp lệ là bắt buộc.');
    }
    var actor = getAccountingActor_(token);
    var branch = accountingNormalizeBranch_(payload.branch) !== 'ALL' ? String(payload.branch).trim() : accountingResolveDefaultBranch_(actor);
    if (accountingNormalizedCheckRequired_(actor, branch)) {
      return accountingResult_(false, 'FORBIDDEN', 'Bạn không có quyền lập phiếu chi cho chi nhánh ' + branch + '.');
    }
    var sheets = accountingEnsureSheets_(true);
    var sheet = sheets.payments;
    var ss = getAccountingSpreadsheet_();
    var roles = accountingResolveAccountRoles_(ss);
    var now = new Date().toISOString();
    var yearStr = String(new Date().getFullYear());

    var code = payload.code || payload.voucherNo;
    if (!code) {
      var nextIdx = sheet.getLastRow() >= 2 ? (sheet.getLastRow()) : 1;
      code = 'PC-' + yearStr + '-' + ('0000' + nextIdx).slice(-4);
    }

    var row = [
      ACCOUNTING_SCHEMA_VERSION_,
      code,
      payload.date || now.split('T')[0],
      payee,
      payload.reason || '',
      amount,
      payload.account || ('Nợ ' + roles.payable + ' / Có ' + roles.cash),
      payload.creditAccount || roles.cash,
      payload.approver || actor.username,
      payload.status || 'Đã xuất quỹ',
      actor.username,
      now
    ];

    sheet.appendRow(row);

    accountingSaveCashEntry({
      date: payload.date || now.split('T')[0],
      code: code,
      desc: (payee ? payee + ': ' : '') + (payload.reason || 'Chi tiền mặt'),
      account: payload.account || roles.payable,
      receipt: 0,
      payment: amount,
      staff: actor.username,
      branch: branch
    }, token);
    accountingRecalculateCashBookBalances_(ss);

    return accountingResult_(true, 'OK', 'Đã lưu phiếu chi ' + code, { code: code, amount: amount, branch: branch });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi lưu phiếu chi: ' + e.message);
  }
}

function accountingDeletePayment(code, token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.payments || sheets.payments.getLastRow() < 2) {
      return accountingResult_(false, 'NOT_FOUND', 'Không có phiếu chi để xóa.');
    }
    var ss = getAccountingSpreadsheet_();
    var sheet = sheets.payments;
    var data = sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][1] || '').trim().toLowerCase() === String(code).trim().toLowerCase()) {
        var voucherCode = String(data[i][1] || '').trim();
        sheet.deleteRow(i + 1);
        accountingDeleteCashBookByVoucher_(ss, voucherCode);
        return accountingResult_(true, 'OK', 'Đã xóa phiếu chi ' + code + ' và cập nhật lại sổ quỹ tiền mặt.');
      }
    }
    return accountingResult_(false, 'NOT_FOUND', 'Không tìm thấy phiếu chi ' + code);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi xóa phiếu chi: ' + e.message);
  }
}

/**
 * 4. BÀN GIAO & ĐỐI SOÁT CA THU NGÂN (SHIFT RECONCILIATIONS)
 */
function accountingGetShiftReconciliations(token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.shifts || sheets.shifts.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có đối soát ca.', []);
    }
    var sheet = sheets.shifts;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var shifts = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      shifts.push({
        id: i,
        code: String(r[headers.indexOf('ShiftCode')] || ''),
        shift: String(r[headers.indexOf('ShiftName')] || ''),
        date: accountingFormatIsoDate_(r[headers.indexOf('Date')]),
        staff: String(r[headers.indexOf('Staff')] || ''),
        posRev: Number(r[headers.indexOf('PosRevenue')]) || 0,
        cash: Number(r[headers.indexOf('CashAmount')]) || 0,
        qr: Number(r[headers.indexOf('QrAmount')]) || 0,
        card: Number(r[headers.indexOf('CardAmount')]) || 0,
        variance: Number(r[headers.indexOf('Variance')]) || 0,
        status: String(r[headers.indexOf('Status')] || 'Đã khóa ca (Khớp 100%)'),
        statusClass: String(r[headers.indexOf('StatusClass')] || 'bg-emerald-50 text-emerald-700')
      });
    }
    return accountingResult_(true, 'OK', 'Tải danh sách đối soát ca thành công.', shifts);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải đối soát ca: ' + e.message, []);
  }
}

function accountingSaveShiftReconciliation(payload, token) {
  try {
    if (!payload || !payload.shift) {
      return accountingResult_(false, 'VALIDATION_ERROR', 'Tên ca làm việc là bắt buộc.');
    }
    var actor = getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(true);
    var sheet = sheets.shifts;
    var now = new Date().toISOString();

    var code = payload.code || ('CA-' + now.split('T')[0].replace(/-/g, '') + '-' + ('00' + Math.max(1, sheet.getLastRow())).slice(-2));
    var posRev = Number(payload.posRev) || 0;
    var cash = Number(payload.cash) || 0;
    var qr = Number(payload.qr) || 0;
    var card = Number(payload.card) || 0;
    var variance = cash + qr + card - posRev;

    var row = [
      ACCOUNTING_SCHEMA_VERSION_,
      code,
      payload.shift,
      payload.date || now.split('T')[0],
      payload.staff || actor.username,
      posRev,
      cash,
      qr,
      card,
      variance,
      variance === 0 ? 'Đã khóa ca (Khớp 100%)' : 'Lệch ' + variance.toLocaleString('vi-VN') + ' đ',
      variance === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700',
      now
    ];

    sheet.appendRow(row);
    return accountingResult_(true, 'OK', 'Đã lưu và khóa ca ' + code, { code: code, variance: variance });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi lưu đối soát ca: ' + e.message);
  }
}

/**
 * 5. SỔ PHỤ & ĐỐI SOÁT NGÂN HÀNG (BANK STATEMENTS - TK 112)
 */
function accountingGetBankStatements(token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.bankStatements || sheets.bankStatements.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có giao dịch ngân hàng.', []);
    }
    var sheet = sheets.bankStatements;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var list = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      list.push({
        id: i,
        ref: String(r[headers.indexOf('TransRef')] || ''),
        time: String(r[headers.indexOf('TransTime')] || ''),
        bank: String(r[headers.indexOf('BankName')] || ''),
        credit: Number(r[headers.indexOf('CreditAmount')]) || 0,
        debit: Number(r[headers.indexOf('DebitAmount')]) || 0,
        content: String(r[headers.indexOf('Content')] || ''),
        invoice: String(r[headers.indexOf('MatchedInvoice')] || ''),
        status: String(r[headers.indexOf('Status')] || 'Chưa đối soát'),
        statusClass: String(r[headers.indexOf('StatusClass')] || 'bg-amber-50 text-amber-700')
      });
    }
    return accountingResult_(true, 'OK', 'Tải sổ phụ ngân hàng thành công.', list);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải sổ phụ ngân hàng: ' + e.message, []);
  }
}

function accountingSaveBankStatement(payload, token) {
  try {
    if (!payload || !payload.ref) {
      return accountingResult_(false, 'VALIDATION_ERROR', 'Mã giao dịch ngân hàng là bắt buộc.');
    }
    var actor = getAccountingActor_(token);
    var branch = accountingNormalizeBranch_(payload.branch) !== 'ALL' ? String(payload.branch).trim() : accountingResolveDefaultBranch_(actor);
    if (accountingNormalizedCheckRequired_(actor, branch)) {
      return accountingResult_(false, 'FORBIDDEN', 'Bạn không có quyền ghi giao dịch ngân hàng cho chi nhánh ' + branch + '.');
    }
    var sheets = accountingEnsureSheets_(true);
    var sheet = sheets.bankStatements;
    var now = new Date().toISOString();
    var invoice = String(payload.invoice || '').trim();
    var status = String(payload.status || '').trim() || (invoice ? 'Khớp CSDL' : 'Chưa đối soát');
    var statusClass = invoice || status.indexOf('Khớp') !== -1 || status.indexOf('Đối soát') !== -1
      ? 'bg-emerald-50 text-emerald-700'
      : 'bg-amber-50 text-amber-700';

    var row = [
      ACCOUNTING_SCHEMA_VERSION_,
      String(payload.ref).trim(),
      payload.time || now,
      String(payload.bank || '').trim(),
      Number(payload.credit) || 0,
      Number(payload.debit) || 0,
      payload.content || '',
      invoice,
      status,
      statusClass,
      now
    ];

    sheet.appendRow(row);
    return accountingResult_(true, 'OK', 'Đã lưu giao dịch ngân hàng ' + payload.ref);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi lưu giao dịch ngân hàng: ' + e.message);
  }
}

/**
 * 6. BÁO CÁO TÀI CHÍNH / KẾT QUẢ KINH DOANH NGÀY (DAILY P&L)
 * Tính toán động từ InvoiceLog, SalesOrders, WarehouseLog và AccountingPayments
 */
function accountingGetDailyPnl(token) {
  try {
    if (typeof purchaseRequireActor_ !== 'function') {
      return accountingResult_(false, 'UNAVAILABLE', 'Chưa thể xác thực quyền truy cập báo cáo P&L.');
    }
    purchaseRequireActor_(token);
    return accountingResult_(
      false,
      'UNAVAILABLE',
      'Chưa thể lập P&L đáng tin cậy: chưa có dữ liệu giá vốn thực tế, khoản giảm trừ đã hạch toán và chi phí đã phân loại theo chi nhánh.'
    );
  } catch (e) {
    return accountingResult_(false, 'ERROR', 'Lỗi tính toán P&L: ' + e.message, []);
  }
}

function accountingReadCompanyMeta_(spreadsheet) {
  var meta = {
    companyName: '',
    taxCode: '',
    address: '',
    phone: '',
    email: '',
    country: 'VN',
    accStandard: '',
    functionalCurrency: ''
  };
  try {
    var sysSheet = spreadsheet.getSheetByName('Config_System');
    if (sysSheet && sysSheet.getLastRow() > 1) {
      var sData = sysSheet.getDataRange().getValues();
      var sHeaders = sData[0].map(function(h) { return String(h || '').trim().toLowerCase(); });
      var keyIdx = sHeaders.indexOf('configkey');
      if (keyIdx === -1) keyIdx = sHeaders.indexOf('key');
      if (keyIdx === -1) keyIdx = 1;
      var valIdx = sHeaders.indexOf('configvalue');
      if (valIdx === -1) valIdx = sHeaders.indexOf('value');
      if (valIdx === -1) valIdx = 2;
      for (var i = 1; i < sData.length; i++) {
        var k = String(sData[i][keyIdx] || '').trim().toLowerCase();
        var v = String(sData[i][valIdx] || '').trim();
        if (!k || !v) continue;
        if (k === 'company_name' || k === 'companyname' || k === 'store_name') meta.companyName = meta.companyName || v;
        if (k === 'tax_code' || k === 'taxcode' || k === 'mst') meta.taxCode = meta.taxCode || v;
        if (k === 'company_address' || k === 'address' || k === 'store_address') meta.address = meta.address || v;
        if (k === 'company_phone' || k === 'phone' || k === 'store_phone') meta.phone = meta.phone || v;
        if (k === 'company_email' || k === 'email') meta.email = meta.email || v;
        if (k === 'country') meta.country = String(v || 'VN').trim().toUpperCase();
        if (k === 'accstandard' || k === 'accountingstandard') meta.accStandard = meta.accStandard || v;
        if (k === 'functionalcurrency') meta.functionalCurrency = meta.functionalCurrency || v;
      }
    }
    var scSheet = spreadsheet.getSheetByName('StoreConfigs');
    if (scSheet && scSheet.getLastRow() > 1) {
      var scData = scSheet.getDataRange().getValues();
      var scMap = accountingBuildHeaderMap_(scData[0]);
      for (var r = 1; r < scData.length; r++) {
        var row = scData[r];
        var active = String(accountingPickCell_(row, scMap, ['Active'], 9)).toUpperCase();
        if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
        if (!meta.companyName) meta.companyName = String(accountingPickCell_(row, scMap, ['StoreName'], 1) || '').trim();
        if (!meta.taxCode) meta.taxCode = String(accountingPickCell_(row, scMap, ['TaxCode'], 4) || '').trim();
        if (!meta.address) meta.address = String(accountingPickCell_(row, scMap, ['Address'], 2) || '').trim();
        if (!meta.phone) meta.phone = String(accountingPickCell_(row, scMap, ['Phone'], 3) || '').trim();
        if (meta.companyName) break;
      }
    }
  } catch (e) {}
  return meta;
}

function accountingResolveAccountRoles_(spreadsheet, companyMeta) {
  var meta = companyMeta || accountingReadCompanyMeta_(spreadsheet);
  var rawCountry = String(meta.country || 'VN').trim().toUpperCase();
  var country = (rawCountry === 'VIETNAM' || !rawCountry) ? 'VN' : rawCountry;
  var std = String(meta.accStandard || '').trim().toUpperCase();
  var roles;
  if (country === 'AU') {
    roles = {
      country: 'AU',
      cash: '1110',
      cashDetail: '1110',
      bank: '1120',
      bankDetail: '1120',
      receivable: '1200',
      payable: '2000',
      revenue: '4100',
      cogs: '5100',
      opex: '6200',
      advance: '1250',
      otherIncome: '4200',
      equity: '3100',
      standardBadge: 'CSDL Thực • ' + (std || 'AASB'),
      cashBookFormBadge: 'Cash Ledger (' + (std || 'AASB') + ')',
      cashDenominations: [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05]
    };
  } else if (country === 'US') {
    roles = {
      country: 'US',
      cash: '1010',
      cashDetail: '1010',
      bank: '1020',
      bankDetail: '1020',
      receivable: '1200',
      payable: '2000',
      revenue: '4000',
      cogs: '5000',
      opex: '6100',
      advance: '1300',
      otherIncome: '4200',
      equity: '3100',
      standardBadge: 'CSDL Thực • ' + (std || 'US GAAP'),
      cashBookFormBadge: 'US Cash & Treasury Ledger (' + (std || 'US GAAP') + ')',
      cashDenominations: [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05, 0.01]
    };
  } else if (['EU', 'DE', 'FR', 'IT', 'ES', 'NL'].indexOf(country) !== -1) {
    var euStd = std || (country === 'DE' ? 'HGB' : (country === 'FR' ? 'PCG' : 'IFRS'));
    roles = {
      country: country,
      cash: '1000',
      cashDetail: '1000',
      bank: '1200',
      bankDetail: '1200',
      receivable: '1400',
      payable: '3300',
      revenue: '4000',
      cogs: '5000',
      opex: '6300',
      advance: '1500',
      otherIncome: '4800',
      equity: '2000',
      standardBadge: 'CSDL Thực • ' + euStd,
      cashBookFormBadge: country + ' Fiscal Cash Ledger (' + euStd + ')',
      cashDenominations: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01]
    };
  } else if (country === 'VN') {
    roles = {
      country: 'VN',
      cash: '111',
      cashDetail: '1111',
      bank: '112',
      bankDetail: '1121',
      receivable: '131',
      payable: '331',
      revenue: '5111',
      cogs: '632',
      opex: '6422',
      advance: '141',
      otherIncome: '711',
      equity: '411',
      standardBadge: 'CSDL Thực • ' + (std || 'TT200'),
      cashBookFormBadge: 'Mẫu S01-DN (' + (std || 'TT200') + ')',
      cashDenominations: [500000, 200000, 100000, 50000, 20000, 10000, 5000, 2000, 1000]
    };
  } else {
    roles = {
      country: country,
      cash: '1000',
      cashDetail: '1010',
      bank: '1020',
      bankDetail: '1020',
      receivable: '1200',
      payable: '2000',
      revenue: '4000',
      cogs: '5000',
      opex: '6000',
      advance: '1300',
      otherIncome: '4900',
      equity: '3000',
      standardBadge: 'Global ERP • ' + (std || country),
      cashBookFormBadge: country + ' Cash Ledger',
      cashDenominations: [100, 50, 20, 10, 5, 1]
    };
  }
  try {
    var mapSheet = spreadsheet ? spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.accountMappings.name) : null;
    if (mapSheet && mapSheet.getLastRow() >= 2) {
      var rows = mapSheet.getDataRange().getValues();
      var mMap = accountingBuildHeaderMap_(rows[0]);
      var found = {};
      for (var i = 1; i < rows.length; i++) {
        var active = String(accountingPickCell_(rows[i], mMap, ['Active'], 4) || '').trim().toUpperCase();
        if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
        var code = String(accountingPickCell_(rows[i], mMap, ['AccountCode'], 0) || '').trim();
        var name = String(accountingPickCell_(rows[i], mMap, ['AccountName'], 1) || '').toLowerCase();
        if (!code) continue;
        if (!found.cash && (name.indexOf('tiền mặt') !== -1 || name.indexOf('cash on hand') !== -1 || name === 'cash')) found.cash = code;
        if (!found.bank && (name.indexOf('ngân hàng') !== -1 || name.indexOf('cash at bank') !== -1 || name.indexOf('bank') !== -1)) found.bank = code;
        if (!found.receivable && (name.indexOf('phải thu') !== -1 || name.indexOf('receivable') !== -1)) found.receivable = code;
        if (!found.payable && (name.indexOf('phải trả người bán') !== -1 || name.indexOf('accounts payable') !== -1)) found.payable = code;
        if (!found.revenue && (name.indexOf('doanh thu bán') !== -1 || name.indexOf('sales revenue') !== -1)) found.revenue = code;
        if (!found.cogs && (name.indexOf('giá vốn') !== -1 || name.indexOf('cost of goods') !== -1)) found.cogs = code;
      }
      if (found.cash) { roles.cash = found.cash; roles.cashDetail = found.cash; }
      if (found.bank) { roles.bank = found.bank; roles.bankDetail = found.bank; }
      if (found.receivable) roles.receivable = found.receivable;
      if (found.payable) roles.payable = found.payable;
      if (found.revenue) roles.revenue = found.revenue;
      if (found.cogs) roles.cogs = found.cogs;
    }
  } catch (e) {}
  return roles;
}

function accountingComputeSheetBankSummary_(spreadsheet) {
  var totalCredit = 0;
  var totalDebit = 0;
  var matchedCount = 0;
  var totalCount = 0;
  try {
    var sheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.bankStatements.name);
    if (sheet && sheet.getLastRow() > 1) {
      var data = sheet.getDataRange().getValues();
      var hMap = accountingBuildHeaderMap_(data[0]);
      for (var i = 1; i < data.length; i++) {
        var r = data[i];
        totalCredit += accountingSafeNumber_(accountingPickCell_(r, hMap, ['CreditAmount'], 4));
        totalDebit += accountingSafeNumber_(accountingPickCell_(r, hMap, ['DebitAmount'], 5));
        totalCount++;
        var st = String(accountingPickCell_(r, hMap, ['Status'], 8) || '').toLowerCase();
        var inv = String(accountingPickCell_(r, hMap, ['MatchedInvoice'], 7) || '').trim();
        if (inv || st.indexOf('khớp') !== -1 || st.indexOf('đối soát') !== -1 || st.indexOf('reconcil') !== -1) {
          matchedCount++;
        }
      }
    }
  } catch (e) {}
  return {
    totalCredit: totalCredit,
    totalDebit: totalDebit,
    bankBalance: totalCredit - totalDebit,
    matchedCount: matchedCount,
    totalCount: totalCount
  };
}

function accountingAggregateAccountFlows_(spreadsheet) {
  var totals = {
    acc131In: 0, acc511In: 0, acc141In: 0, acc711In: 0, acc515In: 0,
    acc331Out: 0, acc641Out: 0, acc642Out: 0, acc141Out: 0, acc811Out: 0, acc635Out: 0,
    payableFromPO: 0
  };
  try {
    var recSheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.receipts.name);
    if (recSheet && recSheet.getLastRow() > 1) {
      var rData = recSheet.getDataRange().getValues();
      var rMap = accountingBuildHeaderMap_(rData[0]);
      for (var i = 1; i < rData.length; i++) {
        var amt = accountingSafeNumber_(accountingPickCell_(rData[i], rMap, ['Amount'], 5));
        var accStr = String(accountingPickCell_(rData[i], rMap, ['CreditAccount'], 7) || accountingPickCell_(rData[i], rMap, ['DebitAccount'], 6) || '');
        if (accStr.indexOf('131') !== -1) totals.acc131In += amt;
        else if (accStr.indexOf('511') !== -1) totals.acc511In += amt;
        else if (accStr.indexOf('141') !== -1) totals.acc141In += amt;
        else if (accStr.indexOf('515') !== -1) totals.acc515In += amt;
        else if (accStr.indexOf('711') !== -1) totals.acc711In += amt;
      }
    }
    var paySheet = spreadsheet.getSheetByName(ACCOUNTING_SHEETS_.payments.name);
    if (paySheet && paySheet.getLastRow() > 1) {
      var pData = paySheet.getDataRange().getValues();
      var pMap = accountingBuildHeaderMap_(pData[0]);
      for (var j = 1; j < pData.length; j++) {
        var pAmt = accountingSafeNumber_(accountingPickCell_(pData[j], pMap, ['Amount'], 5));
        var pAcc = String(accountingPickCell_(pData[j], pMap, ['DebitAccount'], 6) || '');
        if (pAcc.indexOf('331') !== -1) totals.acc331Out += pAmt;
        else if (pAcc.indexOf('641') !== -1) totals.acc641Out += pAmt;
        else if (pAcc.indexOf('642') !== -1) totals.acc642Out += pAmt;
        else if (pAcc.indexOf('141') !== -1) totals.acc141Out += pAmt;
        else if (pAcc.indexOf('635') !== -1) totals.acc635Out += pAmt;
        else if (pAcc.indexOf('811') !== -1) totals.acc811Out += pAmt;
      }
    }
    var poSheet = spreadsheet.getSheetByName('PurchaseOrders');
    if (poSheet && poSheet.getLastRow() > 1) {
      var poData = poSheet.getDataRange().getValues();
      var poMap = accountingBuildHeaderMap_(poData[0]);
      for (var k = 1; k < poData.length; k++) {
        var row = poData[k];
        var st = String(accountingPickCell_(row, poMap, ['PaymentStatus', 'Status'], 8) || '').toUpperCase();
        if (st && st.indexOf('CANCEL') === -1 && st.indexOf('HỦY') === -1 && st.indexOf('PAID') === -1 && st.indexOf('ĐÃ THANH TOÁN') === -1) {
          totals.payableFromPO += accountingSafeNumber_(accountingPickCell_(row, poMap, ['TotalAmount', 'GrandTotal', 'Total'], 7));
        }
      }
    }
  } catch (e) {}
  return totals;
}

/**
 * 7. BẢNG CÂN ĐỐI KẾ TOÁN (BALANCE SHEET - MẪU SỐ B01-DN)
 * Chuẩn mực Kế toán Việt Nam (VAS) Thông tư 200/2014/TT-BTC & Thông tư 133/2016/TT-BTC
 */
function accountingGetBalanceSheet(year, period, branch, token) {
  try {
    var actor = getAccountingActor_(token);
    var spreadsheet = getAccountingSpreadsheet_();
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'YEAR').toUpperCase();
    branch = accountingEnsureAuthorizedBranchFilter_(actor, branch || 'ALL').toUpperCase();

    var companyMeta = accountingReadCompanyMeta_(spreadsheet);
    var cashBookRes = accountingGetCashBook(token);
    var cashBalance = (cashBookRes && cashBookRes.data && cashBookRes.data.closingBalance) ? cashBookRes.data.closingBalance : 0;
    var bankSummary = accountingComputeSheetBankSummary_(spreadsheet);
    var bankBalance = bankSummary.bankBalance;
    var flowTotals = accountingAggregateAccountFlows_(spreadsheet);

    var receivableDebt = 0;
    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soMap = accountingBuildHeaderMap_(soData[0]);
      for (var s = 1; s < soData.length; s++) {
        var st = String(accountingPickCell_(soData[s], soMap, ['PaymentStatus'], -1) || '').toUpperCase();
        var orderStatus = String(accountingPickCell_(soData[s], soMap, ['Status'], -1) || '').toUpperCase();
        if (orderStatus.indexOf('CANCEL') === -1 && orderStatus.indexOf('HỦY') === -1 && st.indexOf('PAID') === -1 && st.indexOf('HOÀN TẤT') === -1 && st.indexOf('ĐÃ THU') === -1) {
          receivableDebt += accountingSafeNumber_(accountingPickCell_(soData[s], soMap, ['GrandTotal', 'TotalAmount', 'Total'], -1));
        }
      }
    }

    var inventoryValue = 0;
    var prodSheet = (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));
    if (prodSheet && prodSheet.getLastRow() > 1) {
      var pData = prodSheet.getDataRange().getValues();
      var pMap = accountingBuildHeaderMap_(pData[0]);
      for (var p = 1; p < pData.length; p++) {
        var c = accountingSafeNumber_(accountingPickCell_(pData[p], pMap, ['wHN', 'Giá vốn', 'Cost', 'ImportPrice'], -1));
        var q = accountingSafeNumber_(accountingPickCell_(pData[p], pMap, ['stock', 'Tồn kho', 'Stock'], -1));
        if (c > 0 && q > 0) inventoryValue += c * q;
      }
    }

    var vatDeductible = 0;
    var advances = Math.max(0, flowTotals.acc141Out - flowTotals.acc141In);
    var totalCurrentAssets = cashBalance + bankBalance + receivableDebt + advances + inventoryValue + vatDeductible;

    var fixedAssetsCost = 0;
    var accumulatedDeprec = 0;
    var depositLongTerm = 0;
    var totalNonCurrentAssets = fixedAssetsCost + accumulatedDeprec + depositLongTerm;
    var totalAssets = totalCurrentAssets + totalNonCurrentAssets;

    var payableToSuppliers = flowTotals.payableFromPO;
    var taxPayables = 0;
    var salaryPayables = 0;
    var accruedExpenses = 0;
    var totalCurrentLiabilities = payableToSuppliers + taxPayables + salaryPayables + accruedExpenses;
    var longTermLoans = 0;
    var totalLiabilities = totalCurrentLiabilities + longTermLoans;

    var ownerCapital = 0;
    var retainedEarnings = totalAssets - totalLiabilities - ownerCapital;
    var totalEquity = ownerCapital + retainedEarnings;
    var totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

    var balanceSheetData = {
      meta: {
        formCode: 'Mẫu số B01-DN',
        circular: 'Thông tư số 200/2014/TT-BTC & TT 133/2016/TT-BTC',
        unit: companyMeta.companyName || '',
        taxCode: companyMeta.taxCode || '',
        year: year,
        period: period,
        branch: branch,
        isBalanced: (totalAssets === totalLiabilitiesAndEquity)
      },
      assets: [
        { code: '100', name: 'A. TÀI SẢN NGẮN HẠN (Mã 100 = 110 + 120 + 130 + 140 + 150)', note: '', startYear: 0, endYear: totalCurrentAssets, isHeader: true },
        { code: '110', name: 'I. Tiền và tương đương tiền (TK 111, 112)', note: 'V.01', startYear: 0, endYear: cashBalance + bankBalance, isHeader: false },
        { code: '111', name: '   1. Tiền mặt tại quỹ (TK 111 - Sổ quỹ Mẫu S01-DN)', note: '', startYear: 0, endYear: cashBalance, isSub: true },
        { code: '112', name: '   2. Tiền gửi ngân hàng (TK 112 - Sao kê ngân hàng)', note: '', startYear: 0, endYear: bankBalance, isSub: true },
        { code: '130', name: 'II. Các khoản phải thu ngắn hạn', note: 'V.03', startYear: 0, endYear: receivableDebt + advances, isHeader: false },
        { code: '131', name: '   1. Phải thu ngắn hạn của khách hàng (TK 131)', note: '', startYear: 0, endYear: receivableDebt, isSub: true },
        { code: '135', name: '   2. Tạm ứng cho nhân viên (TK 141)', note: '', startYear: 0, endYear: advances, isSub: true },
        { code: '140', name: 'III. Hàng tồn kho (TK 156)', note: 'V.04', startYear: 0, endYear: inventoryValue, isHeader: false },
        { code: '141', name: '   1. Hàng hóa trong kho siêu thị (TK 1561)', note: '', startYear: 0, endYear: inventoryValue, isSub: true },
        { code: '150', name: 'IV. Tài sản ngắn hạn khác', note: 'V.05', startYear: 0, endYear: vatDeductible, isHeader: false },
        { code: '152', name: '   1. Thuế GTGT được khấu trừ (TK 133)', note: '', startYear: 0, endYear: vatDeductible, isSub: true },
        { code: '200', name: 'B. TÀI SẢN DÀI HẠN (Mã 200 = 220 + 260)', note: '', startYear: 0, endYear: totalNonCurrentAssets, isHeader: true },
        { code: '220', name: 'I. Tài sản cố định (TK 211, 214)', note: 'V.08', startYear: 0, endYear: fixedAssetsCost + accumulatedDeprec, isHeader: false },
        { code: '221', name: '   1. Nguyên giá tài sản cố định (TK 211)', note: '', startYear: 0, endYear: fixedAssetsCost, isSub: true },
        { code: '222', name: '   2. Giá trị hao mòn lũy kế (TK 214) (*)', note: '', startYear: 0, endYear: accumulatedDeprec, isSub: true },
        { code: '260', name: 'II. Tài sản dài hạn khác (Cọc mặt bằng)', note: 'V.12', startYear: 0, endYear: depositLongTerm, isHeader: false },
        { code: '270', name: 'TỔNG CỘNG TÀI SẢN (Mã 270 = Mã 100 + Mã 200)', note: '', startYear: 0, endYear: totalAssets, isTotal: true }
      ],
      liabilitiesAndEquity: [
        { code: '300', name: 'A. NỢ PHẢI TRẢ (Mã 300 = 310 + 330)', note: '', startYear: 0, endYear: totalLiabilities, isHeader: true },
        { code: '310', name: 'I. Nợ ngắn hạn', note: 'V.15', startYear: 0, endYear: totalCurrentLiabilities, isHeader: false },
        { code: '311', name: '   1. Phải trả người bán ngắn hạn (TK 331)', note: '', startYear: 0, endYear: payableToSuppliers, isSub: true },
        { code: '313', name: '   2. Thuế và các khoản phải nộp Nhà nước (TK 333)', note: '', startYear: 0, endYear: taxPayables, isSub: true },
        { code: '314', name: '   3. Phải trả người lao động (TK 334)', note: '', startYear: 0, endYear: salaryPayables, isSub: true },
        { code: '315', name: '   4. Chi phí phải trả ngắn hạn (TK 335)', note: '', startYear: 0, endYear: accruedExpenses, isSub: true },
        { code: '330', name: 'II. Nợ dài hạn (Vay và nợ thuê tài chính TK 341)', note: 'V.16', startYear: 0, endYear: longTermLoans, isHeader: false },
        { code: '400', name: 'B. VỐN CHỦ SỞ HỮU (Mã 400 = 410)', note: '', startYear: 0, endYear: totalEquity, isHeader: true },
        { code: '410', name: 'I. Vốn chủ sở hữu', note: 'V.22', startYear: 0, endYear: totalEquity, isHeader: false },
        { code: '411', name: '   1. Vốn góp của chủ sở hữu (TK 411)', note: '', startYear: 0, endYear: ownerCapital, isSub: true },
        { code: '421', name: '   2. Lợi nhuận sau thuế chưa phân phối (TK 421)', note: '', startYear: 0, endYear: retainedEarnings, isSub: true },
        { code: '440', name: 'TỔNG CỘNG NGUỒN VỐN (Mã 440 = Mã 300 + Mã 400)', note: '', startYear: 0, endYear: totalLiabilitiesAndEquity, isTotal: true }
      ],
      kpis: {
        totalAssets: totalAssets,
        totalLiabilities: totalLiabilities,
        totalEquity: totalEquity,
        currentRatio: totalCurrentLiabilities > 0 ? Math.round((totalCurrentAssets / totalCurrentLiabilities) * 10) / 10 : 0
      }
    };

    return accountingResult_(false, 'REPORT_INCOMPLETE', 'Chưa thể xác nhận Bảng cân đối kế toán: cần sổ cái đầy đủ, số dư đầu kỳ và mapping tài khoản đã đối soát.', null);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải Bảng cân đối kế toán: ' + e.message, null);
  }
}

/**
 * 8. BÁO CÁO KẾT QUẢ KINH DOANH CHUẨN VAS (P&L - MẪU SỐ B02-DN)
 * 15 chỉ tiêu chuẩn Bộ Tài chính Thông tư 200/2014 & TT 133/2016
 */
function accountingGetFinancialPnl(year, period, branch, token) {
  try {
    var actor = getAccountingActor_(token);
    var spreadsheet = getAccountingSpreadsheet_();
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'YEAR').toUpperCase();
    branch = accountingEnsureAuthorizedBranchFilter_(actor, branch || 'ALL').toUpperCase();
    var companyMeta = accountingReadCompanyMeta_(spreadsheet);
    var flowTotals = accountingAggregateAccountFlows_(spreadsheet);

    var grossRev = 0;
    var cogs = 0;
    var cogsVerified = true;

    var invSheet = spreadsheet.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog');
    if (invSheet && invSheet.getLastRow() > 1) {
      var invData = invSheet.getDataRange().getValues();
      var invMap = accountingBuildHeaderMap_(invData[0]);
      for (var i = 1; i < invData.length; i++) {
        grossRev += accountingSafeNumber_(accountingPickCell_(invData[i], invMap, ['GrandTotal', 'Total', 'TotalAmount', 'Grand Total'], -1));
      }
    }

    var soSheet = spreadsheet.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soMap = accountingBuildHeaderMap_(soData[0]);
      for (var j = 1; j < soData.length; j++) {
        var soStatus = String(accountingPickCell_(soData[j], soMap, ['Status'], -1) || '').toUpperCase();
        if (soStatus.indexOf('CANCEL') === -1 && soStatus.indexOf('HỦY') === -1) {
          grossRev += accountingSafeNumber_(accountingPickCell_(soData[j], soMap, ['GrandTotal', 'TotalAmount', 'Total'], -1));
        }
      }
    }

    var rposSheet = spreadsheet.getSheetByName('RetailPOSSales');
    if (rposSheet && rposSheet.getLastRow() > 1) {
      var rpData = rposSheet.getDataRange().getValues();
      var rpMap = accountingBuildHeaderMap_(rpData[0]);
      for (var k = 1; k < rpData.length; k++) {
        var rpStatus = String(accountingPickCell_(rpData[k], rpMap, ['Status'], -1) || '').toUpperCase();
        if (rpStatus.indexOf('VOID') === -1 && rpStatus.indexOf('CANCEL') === -1) {
          grossRev += accountingSafeNumber_(accountingPickCell_(rpData[k], rpMap, ['GrandTotal'], 4));
        }
      }
    }

    if (grossRev > 0) {
      cogsVerified = false;
    }

    var deductions = 0;
    var netRevenue = grossRev - deductions;
    var grossProfit = netRevenue - cogs;

    var finRevenue = flowTotals.acc515In;
    var finExpense = flowTotals.acc635Out;
    var interestExpense = 0;
    var sellingExpense = flowTotals.acc641Out;
    var adminExpense = flowTotals.acc642Out;
    var operatingProfit = grossProfit + finRevenue - finExpense - sellingExpense - adminExpense;

    var otherIncome = flowTotals.acc711In;
    var otherExpense = flowTotals.acc811Out;
    var otherProfit = otherIncome - otherExpense;

    var profitBeforeTax = operatingProfit + otherProfit;
    var corporateTax = profitBeforeTax > 0 ? Math.round(profitBeforeTax * 0.20) : 0;
    var netProfitAfterTax = profitBeforeTax - corporateTax;
    var pctFmt = function(val) {
      if (!netRevenue || netRevenue <= 0) return '0.0%';
      return (Math.round((val / netRevenue) * 1000) / 10) + '%';
    };

    var pnlRows = [
      { code: '01', title: '1. Doanh thu bán hàng và cung cấp dịch vụ', acc: 'TK 511', currentPeriod: grossRev, prevPeriod: 0, pct: netRevenue > 0 ? '100.0%' : '0.0%' },
      { code: '02', title: '2. Các khoản giảm trừ doanh thu', acc: 'TK 521', currentPeriod: deductions, prevPeriod: 0, pct: pctFmt(deductions) },
      { code: '10', title: '3. Doanh thu thuần về bán hàng và CCDV (Mã 10 = 01 - 02)', acc: 'TK 511', currentPeriod: netRevenue, prevPeriod: 0, pct: pctFmt(netRevenue), isBold: true },
      { code: '11', title: '4. Giá vốn hàng bán (COGS)', acc: 'TK 632', currentPeriod: cogs, prevPeriod: 0, pct: pctFmt(cogs) },
      { code: '20', title: '5. LỢI NHUẬN GỘP VỀ BÁN HÀNG VÀ CCDV (Mã 20 = 10 - 11)', acc: '', currentPeriod: grossProfit, prevPeriod: 0, pct: pctFmt(grossProfit), isBold: true, highlight: 'emerald' },
      { code: '21', title: '6. Doanh thu hoạt động tài chính', acc: 'TK 515', currentPeriod: finRevenue, prevPeriod: 0, pct: pctFmt(finRevenue) },
      { code: '22', title: '7. Chi phí tài chính', acc: 'TK 635', currentPeriod: finExpense, prevPeriod: 0, pct: pctFmt(finExpense) },
      { code: '23', title: '   - Trong đó: Chi phí lãi vay', acc: 'TK 635', currentPeriod: interestExpense, prevPeriod: 0, pct: pctFmt(interestExpense), isSub: true },
      { code: '25', title: '8. Chi phí bán hàng & Marketing chuỗi', acc: 'TK 641', currentPeriod: sellingExpense, prevPeriod: 0, pct: pctFmt(sellingExpense) },
      { code: '26', title: '9. Chi phí quản lý doanh nghiệp & Cửa hàng', acc: 'TK 642', currentPeriod: adminExpense, prevPeriod: 0, pct: pctFmt(adminExpense) },
      { code: '30', title: '10. LỢI NHUẬN THUẦN TỪ HOẠT ĐỘNG KINH DOANH (Mã 30 = 20 + 21 - 22 - 25 - 26)', acc: '', currentPeriod: operatingProfit, prevPeriod: 0, pct: pctFmt(operatingProfit), isBold: true },
      { code: '31', title: '11. Thu nhập khác (Thưởng doanh số, chiết khấu quý)', acc: 'TK 711', currentPeriod: otherIncome, prevPeriod: 0, pct: pctFmt(otherIncome) },
      { code: '32', title: '12. Chi phí khác', acc: 'TK 811', currentPeriod: otherExpense, prevPeriod: 0, pct: pctFmt(otherExpense) },
      { code: '40', title: '13. Lợi nhuận khác (Mã 40 = Mã 31 - Mã 32)', acc: '', currentPeriod: otherProfit, prevPeriod: 0, pct: pctFmt(otherProfit) },
      { code: '50', title: '14. TỔNG LỢI NHUẬN KẾ TOÁN TRƯỚC THUẾ (Mã 50 = Mã 30 + Mã 40)', acc: '', currentPeriod: profitBeforeTax, prevPeriod: 0, pct: pctFmt(profitBeforeTax), isBold: true, highlight: 'blue' },
      { code: '51', title: '15. Chi phí thuế TNDN hiện hành (Thuế suất 20%)', acc: 'TK 8211', currentPeriod: corporateTax, prevPeriod: 0, pct: pctFmt(corporateTax) },
      { code: '60', title: '16. LỢI NHUẬN SAU THUẾ THU NHẬP DOANH NGHIỆP (Mã 60 = Mã 50 - Mã 51)', acc: 'TK 421', currentPeriod: netProfitAfterTax, prevPeriod: 0, pct: pctFmt(netProfitAfterTax), isBold: true, highlight: 'emerald' }
    ];

    return accountingResult_(false, 'REPORT_INCOMPLETE', 'Chưa thể xác nhận Báo cáo KQKD: nguồn doanh thu có thể trùng/chưa lọc kỳ và chưa có giá vốn cùng sổ cái đã đối soát.', null);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải Báo cáo KQKD: ' + e.message, null);
  }
}

/**
 * 9. BÁO CÁO LƯU CHUYỂN TIỀN TỆ (CASH FLOW STATEMENT - MẪU SỐ B03-DN)
 * Chuẩn phương pháp trực tiếp Thông tư 200/2014/TT-BTC
 */
function accountingGetCashFlowStatement(year, period, token) {
  try {
    getAccountingActor_(token);
    var spreadsheet = getAccountingSpreadsheet_();
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'YEAR').toUpperCase();
    var companyMeta = accountingReadCompanyMeta_(spreadsheet);

    var cashBookRes = accountingGetCashBook(token);
    var endCash = (cashBookRes && cashBookRes.data && cashBookRes.data.closingBalance) ? cashBookRes.data.closingBalance : 0;
    var bankSummary = accountingComputeSheetBankSummary_(spreadsheet);
    var endBank = bankSummary.bankBalance;
    var totalEndCash = endCash + endBank;
    var flowTotals = accountingAggregateAccountFlows_(spreadsheet);

    var inSales = flowTotals.acc131In + flowTotals.acc511In;
    var outSuppliers = -flowTotals.acc331Out;
    var outEmployees = 0;
    var outInterest = 0;
    var outTax = 0;
    var outOtherOp = -(flowTotals.acc641Out + flowTotals.acc642Out + flowTotals.acc811Out + flowTotals.acc635Out);
    var netOperatingCash = inSales + outSuppliers + outEmployees + outInterest + outTax + outOtherOp;

    var outCapex = 0;
    var inCapex = 0;
    var netInvestingCash = outCapex + inCapex;

    var inEquity = 0;
    var outLoanPrincipal = 0;
    var netFinancingCash = inEquity + outLoanPrincipal;

    var netCashChange = netOperatingCash + netInvestingCash + netFinancingCash;
    var startCash = totalEndCash - netCashChange;

    var rows = [
      { code: '01', name: 'I. Lưu chuyển tiền từ hoạt động kinh doanh', note: '', currentPeriod: netOperatingCash, isHeader: true },
      { code: '01.1', name: '   1. Tiền thu từ bán hàng, cung cấp dịch vụ và doanh thu khác', note: '', currentPeriod: inSales, isSub: true },
      { code: '01.2', name: '   2. Tiền chi trả cho người cung cấp hàng hóa và dịch vụ', note: '', currentPeriod: outSuppliers, isSub: true },
      { code: '01.3', name: '   3. Tiền chi trả cho người lao động (Lương, thưởng)', note: '', currentPeriod: outEmployees, isSub: true },
      { code: '01.4', name: '   4. Tiền lãi vay đã trả', note: '', currentPeriod: outInterest, isSub: true },
      { code: '01.5', name: '   5. Thuế thu nhập doanh nghiệp & nghĩa vụ NSNN đã nộp', note: '', currentPeriod: outTax, isSub: true },
      { code: '01.7', name: '   6. Tiền chi khác cho hoạt động kinh doanh', note: '', currentPeriod: outOtherOp, isSub: true },
      { code: '20', name: 'Lưu chuyển tiền thuần từ hoạt động kinh doanh (Mã 20)', note: 'VI.01', currentPeriod: netOperatingCash, isBold: true, highlight: 'emerald' },

      { code: '02', name: 'II. Lưu chuyển tiền từ hoạt động đầu tư', note: '', currentPeriod: netInvestingCash, isHeader: true },
      { code: '21', name: '   1. Tiền chi để mua sắm, xây dựng TSCĐ và các TSDH khác', note: '', currentPeriod: outCapex, isSub: true },
      { code: '22', name: '   2. Tiền thu từ thanh lý, nhượng bán TSCĐ', note: '', currentPeriod: inCapex, isSub: true },
      { code: '30', name: 'Lưu chuyển tiền thuần từ hoạt động đầu tư (Mã 30)', note: 'VI.02', currentPeriod: netInvestingCash, isBold: true },

      { code: '03', name: 'III. Lưu chuyển tiền từ hoạt động tài chính', note: '', currentPeriod: netFinancingCash, isHeader: true },
      { code: '31', name: '   1. Tiền thu từ phát hành cổ phiếu, nhận vốn góp của CSH', note: '', currentPeriod: inEquity, isSub: true },
      { code: '34', name: '   2. Tiền trả nợ gốc vay ngân hàng', note: '', currentPeriod: outLoanPrincipal, isSub: true },
      { code: '40', name: 'Lưu chuyển tiền thuần từ hoạt động tài chính (Mã 40)', note: 'VI.03', currentPeriod: netFinancingCash, isBold: true },

      { code: '50', name: 'LƯU CHUYỂN TIỀN THUẦN TRONG KỲ (Mã 50 = 20 + 30 + 40)', note: '', currentPeriod: netCashChange, isTotal: true, highlight: 'blue' },
      { code: '60', name: 'Tiền và tương đương tiền đầu kỳ (TK 111, 112)', note: 'VII.01', currentPeriod: startCash, isBold: true },
      { code: '70', name: 'TIỀN VÀ TƯƠNG ĐƯƠNG TIỀN CUỐI KỲ (Mã 70 = 50 + 60)', note: 'VII.02', currentPeriod: totalEndCash, isTotal: true, highlight: 'emerald' }
    ];

    return accountingResult_(false, 'REPORT_INCOMPLETE', 'Chưa thể xác nhận Báo cáo lưu chuyển tiền tệ: cần số dư đầu kỳ và phân loại đầy đủ dòng tiền theo kỳ.', null);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải Lưu chuyển tiền tệ: ' + e.message, null);
  }
}

/**
 * 10. BẢNG CÂN ĐỐI PHÁT SINH TÀI KHOẢN (TRIAL BALANCE - MẪU SỐ F01-DN)
 * Đối soát cân đối Nợ = Có chuẩn hệ thống tài khoản kế toán Việt Nam
 */
function accountingGetTrialBalance(year, period, token) {
  try {
    var actor = getAccountingActor_(token);
    year = Number(year) || new Date().getFullYear();
    period = String(period || 'YEAR').toUpperCase();
    var status = accountingGetFoundationStatus_(year, period, 'ALL');
    if (status.completeness !== 'READY') {
      return accountingResult_(false, 'REPORT_INCOMPLETE',
        'Chưa thể xác nhận Bảng cân đối phát sinh: ' + status.missing.join('; ') + '.',
        { completeness: 'INCOMPLETE', missingPrerequisites: status.missing });
    }
    var sumOpenDebit = status.totals.openingDebit;
    var sumOpenCredit = status.totals.openingCredit;
    var sumDeltaDebit = status.totals.ledgerDebit;
    var sumDeltaCredit = status.totals.ledgerCredit;
    var sumCloseDebit = status.accounts.reduce(function(total, item) { return total + item.closeDebit; }, 0);
    var sumCloseCredit = status.accounts.reduce(function(total, item) { return total + item.closeCredit; }, 0);
    var data = {
      completeness: 'READY',
      year: year,
      period: period,
      accounts: status.accounts,
      totals: {
        openDebit: sumOpenDebit, openCredit: sumOpenCredit,
        deltaDebit: sumDeltaDebit, deltaCredit: sumDeltaCredit,
        closeDebit: sumCloseDebit, closeCredit: sumCloseCredit
      }
    };
    return accountingResult_(true, 'OK', 'Bảng cân đối phát sinh đã đối soát từ sổ cái kép.', data);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải Bảng cân đối phát sinh: ' + e.message, null);
  }
}

/**
 * 11. NGỮ CẢNH CSDL KẾ TOÁN (BRANCHES, BANK ACCOUNTS, PARTNERS, COMPANY)
 */
function accountingGetContext(token) {
  try {
    var actor = getAccountingActor_(token);
    var ss = getAccountingSpreadsheet_();
    var company = accountingReadCompanyMeta_(ss);

    var branchMap = {};
    var bankMap = {};

    if (typeof getStoreListFromConfig_ === 'function') {
      var cfgStores = getStoreListFromConfig_() || [];
      cfgStores.forEach(function(s) {
        var code = String(s.code || s.name || '').trim();
        var name = String(s.name || s.fullName || s.code || '').trim();
        if (!code || !accountingCanAccessBranch_(actor, code)) return;
        branchMap[code.toLowerCase()] = {
          code: code,
          name: name || code,
          address: '',
          phone: '',
          bankName: '',
          bankAccount: '',
          accountHolder: ''
        };
      });
    }

    var scSheet = ss.getSheetByName('StoreConfigs');
    if (scSheet && scSheet.getLastRow() > 1) {
      var scData = scSheet.getDataRange().getValues();
      var scMap = accountingBuildHeaderMap_(scData[0]);
      for (var i = 1; i < scData.length; i++) {
        var row = scData[i];
        var active = String(accountingPickCell_(row, scMap, ['Active'], 9)).toUpperCase();
        if (active === 'FALSE' || active === '0' || active === 'INACTIVE') continue;
        var sCode = String(accountingPickCell_(row, scMap, ['StoreCode'], 0) || '').trim();
        var sName = String(accountingPickCell_(row, scMap, ['StoreName'], 1) || sCode).trim();
        var addr = String(accountingPickCell_(row, scMap, ['Address'], 2) || '').trim();
        var phone = String(accountingPickCell_(row, scMap, ['Phone'], 3) || '').trim();
        var bankBin = String(accountingPickCell_(row, scMap, ['BankBin'], 5) || '').trim();
        var bankName = String(accountingPickCell_(row, scMap, ['BankName'], 6) || '').trim();
        var bankAcc = String(accountingPickCell_(row, scMap, ['BankAccount'], 7) || '').trim();
        var holder = String(accountingPickCell_(row, scMap, ['AccountHolder'], 8) || '').trim();

        if (sCode && accountingCanAccessBranch_(actor, sCode)) {
          var key = sCode.toLowerCase();
          branchMap[key] = {
            code: sCode,
            name: sName || sCode,
            address: addr,
            phone: phone,
            bankName: bankName,
            bankAccount: bankAcc,
            accountHolder: holder
          };
          if (bankName && bankAcc) {
            var bKey = (bankName + '|' + bankAcc).toLowerCase();
            bankMap[bKey] = {
              bankName: bankName,
              bankAccount: bankAcc,
              accountHolder: holder,
              bankBin: bankBin,
              branchCode: sCode,
              label: bankName + ' - ' + bankAcc + (holder ? ' (' + holder + ')' : '')
            };
          }
        }
      }
    }

    var bsSheet = ss.getSheetByName(ACCOUNTING_SHEETS_.bankStatements.name);
    if (bsSheet && bsSheet.getLastRow() > 1) {
      var bsData = bsSheet.getDataRange().getValues();
      var bsMap = accountingBuildHeaderMap_(bsData[0]);
      for (var b = 1; b < bsData.length; b++) {
        var bName = String(accountingPickCell_(bsData[b], bsMap, ['BankName'], 3) || '').trim();
        if (bName) {
          var keyB = bName.toLowerCase() + '|';
          var exists = Object.keys(bankMap).some(function(k) { return bankMap[k].bankName.toLowerCase() === bName.toLowerCase(); });
          if (!exists && !bankMap[keyB]) {
            bankMap[keyB] = {
              bankName: bName,
              bankAccount: '',
              accountHolder: '',
              bankBin: '',
              branchCode: '',
              label: bName
            };
          }
        }
      }
    }

    var partners = [];
    var pSheet = ss.getSheetByName('Partners');
    if (pSheet && pSheet.getLastRow() > 1) {
      var pData = pSheet.getDataRange().getValues();
      var pMap = accountingBuildHeaderMap_(pData[0]);
      for (var p = 1; p < pData.length; p++) {
        var pRow = pData[p];
        var pName = String(accountingPickCell_(pRow, pMap, ['PartnerName', 'Name'], 1) || '').trim();
        if (!pName) continue;
        partners.push({
          code: String(accountingPickCell_(pRow, pMap, ['PartnerCode', 'Code'], 0) || '').trim(),
          name: pName,
          type: String(accountingPickCell_(pRow, pMap, ['PartnerType', 'Type'], 2) || '').toUpperCase(),
          taxId: String(accountingPickCell_(pRow, pMap, ['TaxId', 'TaxCode'], 3) || '').trim(),
          address: String(accountingPickCell_(pRow, pMap, ['Address'], 4) || '').trim(),
          phone: String(accountingPickCell_(pRow, pMap, ['Phone'], 5) || '').trim()
        });
      }
    }

    var branches = Object.keys(branchMap).map(function(k) { return branchMap[k]; });
    var bankAccounts = Object.keys(bankMap).map(function(k) { return bankMap[k]; });
    var accountRoles = accountingResolveAccountRoles_(ss, company);

    return accountingResult_(true, 'OK', 'Tải ngữ cảnh tài chính từ CSDL thành công.', {
      branches: branches,
      bankAccounts: bankAccounts,
      partners: partners,
      company: company,
      accountRoles: accountRoles,
      cashDenominations: accountRoles.cashDenominations,
      actor: {
        username: actor.username,
        role: actor.role,
        branch: actor.branch,
        isGlobal: !!actor.isGlobal
      }
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải ngữ cảnh tài chính: ' + e.message, null);
  }
}

/**
 * 12. XÓA ĐỐI SOÁT CA & XÓA GIAO DỊCH SỔ PHỤ NGÂN HÀNG
 */
function accountingDeleteShiftReconciliation(code, token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.shifts || sheets.shifts.getLastRow() < 2) {
      return accountingResult_(false, 'NOT_FOUND', 'Không có bản ghi đối soát ca để xóa.');
    }
    var sheet = sheets.shifts;
    var data = sheet.getDataRange().getValues();
    var hMap = accountingBuildHeaderMap_(data[0]);
    var colCode = hMap['shiftcode'] !== undefined ? hMap['shiftcode'] : 1;
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][colCode] || '').trim().toLowerCase() === String(code || '').trim().toLowerCase()) {
        sheet.deleteRow(i + 1);
        return accountingResult_(true, 'OK', 'Đã xóa biên bản đối soát ca ' + code);
      }
    }
    return accountingResult_(false, 'NOT_FOUND', 'Không tìm thấy biên bản đối soát ca ' + code);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi xóa đối soát ca: ' + e.message);
  }
}

function accountingDeleteBankStatement(ref, token) {
  try {
    getAccountingActor_(token);
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.bankStatements || sheets.bankStatements.getLastRow() < 2) {
      return accountingResult_(false, 'NOT_FOUND', 'Không có giao dịch ngân hàng để xóa.');
    }
    var sheet = sheets.bankStatements;
    var data = sheet.getDataRange().getValues();
    var hMap = accountingBuildHeaderMap_(data[0]);
    var colRef = hMap['transref'] !== undefined ? hMap['transref'] : 1;
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][colRef] || '').trim().toLowerCase() === String(ref || '').trim().toLowerCase()) {
        sheet.deleteRow(i + 1);
        return accountingResult_(true, 'OK', 'Đã xóa giao dịch ngân hàng ' + ref);
      }
    }
    return accountingResult_(false, 'NOT_FOUND', 'Không tìm thấy giao dịch ngân hàng ' + ref);
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi xóa giao dịch ngân hàng: ' + e.message);
  }
}

/**
 * 13. ĐỒNG BỘ DOANH THU CA POS THỰC TẾ TỪ CSDL (RETAILPOS / INVOICELOG)
 */
function accountingGetLivePosShiftSummary(payload, token) {
  try {
    var actor = getAccountingActor_(token);
    var ss = getAccountingSpreadsheet_();
    var targetDate = accountingFormatIsoDate_((payload && payload.date) || new Date().toISOString().split('T')[0]);
    var targetBranch = accountingEnsureAuthorizedBranchFilter_(actor, (payload && payload.branch) || 'ALL');

    var cashRevenue = 0;
    var qrRevenue = 0;
    var cardRevenue = 0;
    var otherRevenue = 0;
    var posRevenue = 0;
    var orderCount = 0;
    var paymentExpenses = 0;

    var rpSheet = ss.getSheetByName('RetailPOSSales');
    if (rpSheet && rpSheet.getLastRow() > 1) {
      var rpData = rpSheet.getDataRange().getValues();
      var rpMap = accountingBuildHeaderMap_(rpData[0]);
      for (var i = 1; i < rpData.length; i++) {
        var r = rpData[i];
        var st = String(accountingPickCell_(r, rpMap, ['Status'], -1) || '').toUpperCase();
        if (st.indexOf('VOID') !== -1 || st.indexOf('CANCEL') !== -1 || st.indexOf('HỦY') !== -1) continue;
        var bDate = accountingFormatIsoDate_(accountingPickCell_(r, rpMap, ['BusinessDate', 'Timestamp', 'Date'], 1));
        if (targetDate && bDate !== targetDate) continue;
        var rowBranch = String(accountingPickCell_(r, rpMap, ['Branch', 'Store'], 3) || '').trim();
        if (targetBranch !== 'ALL' && rowBranch && rowBranch.toLowerCase() !== targetBranch.toLowerCase()) continue;
        if (!accountingCanAccessBranch_(actor, rowBranch || 'ALL')) continue;

        var total = accountingSafeNumber_(accountingPickCell_(r, rpMap, ['GrandTotal', 'Total'], 4));
        var method = String(accountingPickCell_(r, rpMap, ['PaymentMethod', 'Method'], 6) || '').toUpperCase();
        posRevenue += total;
        orderCount++;
        if (method.indexOf('QR') !== -1 || method.indexOf('BANK') !== -1 || method.indexOf('TRANSFER') !== -1 || method.indexOf('CHUYỂN') !== -1) {
          qrRevenue += total;
        } else if (method.indexOf('CARD') !== -1 || method.indexOf('POS') !== -1 || method.indexOf('THẺ') !== -1) {
          cardRevenue += total;
        } else if (method.indexOf('CASH') !== -1 || method.indexOf('TIỀN MẶT') !== -1 || !method) {
          cashRevenue += total;
        } else {
          otherRevenue += total;
        }
      }
    }

    if (orderCount === 0) {
      var invSheet = ss.getSheetByName(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog');
      if (invSheet && invSheet.getLastRow() > 1) {
        var invData = invSheet.getDataRange().getValues();
        var invMap = accountingBuildHeaderMap_(invData[0]);
        for (var j = 1; j < invData.length; j++) {
          var ir = invData[j];
          var iDate = accountingFormatIsoDate_(accountingPickCell_(ir, invMap, ['Date', 'Timestamp'], 1));
          if (targetDate && iDate !== targetDate) continue;
          var iBranch = String(accountingPickCell_(ir, invMap, ['Store', 'Branch'], -1) || '').trim();
          if (targetBranch !== 'ALL' && iBranch && iBranch.toLowerCase() !== targetBranch.toLowerCase()) continue;
          if (iBranch && !accountingCanAccessBranch_(actor, iBranch)) continue;

          var iTotal = accountingSafeNumber_(accountingPickCell_(ir, invMap, ['Grand Total', 'GrandTotal', 'TotalAmount', 'Total'], -1));
          var iMethod = String(accountingPickCell_(ir, invMap, ['PaymentMethod', 'Method'], -1) || '').toUpperCase();
          posRevenue += iTotal;
          orderCount++;
          if (iMethod.indexOf('QR') !== -1 || iMethod.indexOf('BANK') !== -1 || iMethod.indexOf('CHUYỂN') !== -1) qrRevenue += iTotal;
          else if (iMethod.indexOf('CARD') !== -1 || iMethod.indexOf('THẺ') !== -1) cardRevenue += iTotal;
          else cashRevenue += iTotal;
        }
      }
    }

    var paySheet = ss.getSheetByName(ACCOUNTING_SHEETS_.payments.name);
    if (paySheet && paySheet.getLastRow() > 1) {
      var pData = paySheet.getDataRange().getValues();
      var pMap = accountingBuildHeaderMap_(pData[0]);
      for (var p = 1; p < pData.length; p++) {
        var pDate = accountingFormatIsoDate_(accountingPickCell_(pData[p], pMap, ['Date'], 2));
        if (targetDate && pDate === targetDate) {
          paymentExpenses += accountingSafeNumber_(accountingPickCell_(pData[p], pMap, ['Amount'], 5));
        }
      }
    }

    return accountingResult_(true, 'OK', orderCount > 0 ? ('Đã đồng bộ ' + orderCount + ' đơn POS thực tế từ CSDL.') : 'Chưa có đơn hàng POS nào phát sinh trong ngày ' + targetDate + '.', {
      date: targetDate,
      branch: targetBranch,
      orderCount: orderCount,
      posRevenue: posRevenue,
      cashRevenue: cashRevenue,
      qrRevenue: qrRevenue,
      cardRevenue: cardRevenue,
      otherRevenue: otherRevenue,
      paymentExpenses: paymentExpenses
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi đồng bộ dữ liệu ca POS: ' + e.message, null);
  }
}

/**
 * 14. TỰ ĐỘNG ĐỐI SOÁT SAO KÊ NGÂN HÀNG VỚI ĐƠN HÀNG CSDL
 */
function accountingReconcileBankStatements(token) {
  try {
    getAccountingActor_(token);
    var ss = getAccountingSpreadsheet_();
    var sheets = accountingEnsureSheets_(false);
    if (!sheets || !sheets.bankStatements || sheets.bankStatements.getLastRow() < 2) {
      return accountingResult_(true, 'OK', 'Chưa có giao dịch ngân hàng nào để đối soát.', { matchedCount: 0, totalChecked: 0, matches: [] });
    }

    var orders = [];
    var pushOrdersFromSheet = function(sheetName, codeCols, totalCols, dateCols) {
      var sh = ss.getSheetByName(sheetName);
      if (!sh || sh.getLastRow() <= 1) return;
      var data = sh.getDataRange().getValues();
      var hMap = accountingBuildHeaderMap_(data[0]);
      for (var i = 1; i < data.length; i++) {
        var code = String(accountingPickCell_(data[i], hMap, codeCols, 0) || '').trim();
        var amt = accountingSafeNumber_(accountingPickCell_(data[i], hMap, totalCols, -1));
        var d = accountingFormatIsoDate_(accountingPickCell_(data[i], hMap, dateCols, 1));
        if (code && amt > 0) orders.push({ code: code, amount: amt, date: d });
      }
    };
    pushOrdersFromSheet('RetailPOSSales', ['SaleId'], ['GrandTotal', 'Total'], ['BusinessDate', 'Timestamp']);
    pushOrdersFromSheet('SalesOrders', ['OrderCode', 'Id'], ['GrandTotal', 'TotalAmount', 'Total'], ['OrderDate', 'Date', 'CreatedAt']);
    pushOrdersFromSheet(typeof INVOICE_SHEET !== 'undefined' ? INVOICE_SHEET : 'InvoiceLog', ['Invoice ID', 'BillNo', 'Code'], ['Grand Total', 'GrandTotal', 'TotalAmount', 'Total'], ['Date', 'Timestamp']);

    var bsSheet = sheets.bankStatements;
    var bsLastCol = bsSheet.getLastColumn();
    var bsData = bsSheet.getDataRange().getValues();
    var bsMap = accountingBuildHeaderMap_(bsData[0]);
    var colRef = bsMap['transref'] !== undefined ? bsMap['transref'] : 1;
    var colTime = bsMap['transtime'] !== undefined ? bsMap['transtime'] : 2;
    var colCredit = bsMap['creditamount'] !== undefined ? bsMap['creditamount'] : 4;
    var colContent = bsMap['content'] !== undefined ? bsMap['content'] : 6;
    var colInv = bsMap['matchedinvoice'] !== undefined ? bsMap['matchedinvoice'] : 7;
    var colStatus = bsMap['status'] !== undefined ? bsMap['status'] : 8;
    var colStatusCls = bsMap['statusclass'] !== undefined ? bsMap['statusclass'] : 9;

    var matchedCount = 0;
    var totalChecked = 0;
    var matches = [];

    for (var r = 1; r < bsData.length; r++) {
      totalChecked++;
      var existingInv = String(bsData[r][colInv] || '').trim();
      var content = String(bsData[r][colContent] || '').trim();
      var credit = accountingSafeNumber_(bsData[r][colCredit]);
      var transDate = accountingFormatIsoDate_(bsData[r][colTime]);
      if (existingInv || credit <= 0) continue;

      var matchedOrder = null;
      var contentUpper = content.toUpperCase();
      for (var o = 0; o < orders.length; o++) {
        if (contentUpper.indexOf(orders[o].code.toUpperCase()) !== -1) {
          matchedOrder = orders[o];
          break;
        }
      }
      if (!matchedOrder) {
        var amountMatches = orders.filter(function(ord) {
          return ord.amount === credit && (!transDate || !ord.date || ord.date === transDate);
        });
        if (amountMatches.length === 1) {
          matchedOrder = amountMatches[0];
        }
      }

      if (matchedOrder) {
        bsData[r][colInv] = matchedOrder.code;
        bsData[r][colStatus] = 'Khớp 100% CSDL';
        bsData[r][colStatusCls] = 'bg-emerald-50 text-emerald-700';
        matchedCount++;
        matches.push({ ref: String(bsData[r][colRef] || ''), invoice: matchedOrder.code, amount: credit });
      }
    }

    if (matchedCount > 0) {
      bsSheet.getRange(2, 1, bsData.length - 1, bsLastCol).setValues(bsData.slice(1));
    }

    return accountingResult_(true, 'OK', matchedCount > 0 ? ('Đã đối soát khớp ' + matchedCount + ' giao dịch với đơn hàng CSDL.') : 'Không tìm thấy cặp giao dịch mới khớp tự động với CSDL.', {
      matchedCount: matchedCount,
      totalChecked: totalChecked,
      matches: matches
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi đối soát ngân hàng tự động: ' + e.message, null);
  }
}

/**
 * 15. BÁO CÁO DÒNG TIỀN & TÀI CHÍNH NGÀY CHUẨN CSDL (KHÔNG ƯỚC LƯỢNG ẢO)
 */
function accountingGetDailyCashflowSummary(options, token) {
  try {
    var actor = getAccountingActor_(token);
    var ss = getAccountingSpreadsheet_();
    var opts = options && typeof options === 'object' ? options : {};
    var targetDate = accountingFormatIsoDate_(opts.date || new Date().toISOString().split('T')[0]);
    var mtdPrefix = targetDate ? targetDate.slice(0, 7) : '';
    var targetBranch = accountingEnsureAuthorizedBranchFilter_(actor, opts.branch || 'ALL');

    var dateCashReceipts = 0, dateCashPayments = 0, mtdCashReceipts = 0, mtdCashPayments = 0;
    var cbSheet = ss.getSheetByName(ACCOUNTING_SHEETS_.cashBook.name);
    if (cbSheet && cbSheet.getLastRow() > 1) {
      var cbData = cbSheet.getDataRange().getValues();
      var cbMap = accountingBuildHeaderMap_(cbData[0]);
      for (var i = 1; i < cbData.length; i++) {
        var rowBranch = String(accountingPickCell_(cbData[i], cbMap, ['Branch'], 10) || '').trim();
        if (targetBranch !== 'ALL' && rowBranch && rowBranch.toLowerCase() !== targetBranch.toLowerCase()) continue;
        var d = accountingFormatIsoDate_(accountingPickCell_(cbData[i], cbMap, ['Date'], 2));
        var rec = accountingSafeNumber_(accountingPickCell_(cbData[i], cbMap, ['ReceiptAmount'], 6));
        var pay = accountingSafeNumber_(accountingPickCell_(cbData[i], cbMap, ['PaymentAmount'], 7));
        if (d === targetDate) {
          dateCashReceipts += rec;
          dateCashPayments += pay;
        }
        if (mtdPrefix && d.indexOf(mtdPrefix) === 0) {
          mtdCashReceipts += rec;
          mtdCashPayments += pay;
        }
      }
    }

    var dateBankCredit = 0, dateBankDebit = 0, mtdBankCredit = 0, mtdBankDebit = 0;
    var bsSheet = ss.getSheetByName(ACCOUNTING_SHEETS_.bankStatements.name);
    if (bsSheet && bsSheet.getLastRow() > 1) {
      var bsData = bsSheet.getDataRange().getValues();
      var bsMap = accountingBuildHeaderMap_(bsData[0]);
      for (var j = 1; j < bsData.length; j++) {
        var bd = accountingFormatIsoDate_(accountingPickCell_(bsData[j], bsMap, ['TransTime'], 2));
        var cr = accountingSafeNumber_(accountingPickCell_(bsData[j], bsMap, ['CreditAmount'], 4));
        var db = accountingSafeNumber_(accountingPickCell_(bsData[j], bsMap, ['DebitAmount'], 5));
        if (bd === targetDate) {
          dateBankCredit += cr;
          dateBankDebit += db;
        }
        if (mtdPrefix && bd.indexOf(mtdPrefix) === 0) {
          mtdBankCredit += cr;
          mtdBankDebit += db;
        }
      }
    }

    var posSummaryRes = accountingGetLivePosShiftSummary({ date: targetDate, branch: targetBranch }, token);
    var posSummary = (posSummaryRes && posSummaryRes.success && posSummaryRes.data) ? posSummaryRes.data : { posRevenue: 0, orderCount: 0 };

    var b2bDateRev = 0, b2bMtdRev = 0;
    var soSheet = ss.getSheetByName('SalesOrders');
    if (soSheet && soSheet.getLastRow() > 1) {
      var soData = soSheet.getDataRange().getValues();
      var soMap = accountingBuildHeaderMap_(soData[0]);
      for (var s = 1; s < soData.length; s++) {
        var st = String(accountingPickCell_(soData[s], soMap, ['Status'], -1) || '').toUpperCase();
        if (st.indexOf('CANCEL') !== -1 || st.indexOf('HỦY') !== -1) continue;
        var sd = accountingFormatIsoDate_(accountingPickCell_(soData[s], soMap, ['OrderDate', 'Date', 'CreatedAt'], 1));
        var sg = accountingSafeNumber_(accountingPickCell_(soData[s], soMap, ['GrandTotal', 'TotalAmount', 'Total'], -1));
        if (sd === targetDate) b2bDateRev += sg;
        if (mtdPrefix && sd.indexOf(mtdPrefix) === 0) b2bMtdRev += sg;
      }
    }

    var dateOpex = 0, mtdOpex = 0, dateVendorPay = 0, mtdVendorPay = 0;
    var paySheet = ss.getSheetByName(ACCOUNTING_SHEETS_.payments.name);
    if (paySheet && paySheet.getLastRow() > 1) {
      var pData = paySheet.getDataRange().getValues();
      var pMap = accountingBuildHeaderMap_(pData[0]);
      for (var p = 1; p < pData.length; p++) {
        var pd = accountingFormatIsoDate_(accountingPickCell_(pData[p], pMap, ['Date'], 2));
        var pAmt = accountingSafeNumber_(accountingPickCell_(pData[p], pMap, ['Amount'], 5));
        var pAcc = String(accountingPickCell_(pData[p], pMap, ['DebitAccount'], 6) || '');
        var isOpex = pAcc.indexOf('641') !== -1 || pAcc.indexOf('642') !== -1 || pAcc.indexOf('811') !== -1 || pAcc.indexOf('635') !== -1;
        if (pd === targetDate) {
          if (isOpex) dateOpex += pAmt;
          else dateVendorPay += pAmt;
        }
        if (mtdPrefix && pd.indexOf(mtdPrefix) === 0) {
          if (isOpex) mtdOpex += pAmt;
          else mtdVendorPay += pAmt;
        }
      }
    }

    var dateTotalRev = posSummary.posRevenue + b2bDateRev;
    var mtdTotalRev = posSummary.posRevenue + b2bMtdRev;
    var dateNetCashflow = (dateCashReceipts + dateBankCredit) - (dateCashPayments + dateBankDebit);
    var mtdNetCashflow = (mtdCashReceipts + mtdBankCredit) - (mtdCashPayments + mtdBankDebit);
    var cogsVerified = dateTotalRev === 0;
    var cogsDate = 0;

    var roles = accountingResolveAccountRoles_(ss);
    var rows = [
      { code: '1.1', category: 'Doanh thu bán lẻ tại quầy POS (RetailPOSSales / InvoiceLog)', acc: 'TK ' + roles.revenue, dayValue: posSummary.posRevenue, mtdValue: posSummary.posRevenue, verified: true, pct: dateTotalRev > 0 ? Math.round((posSummary.posRevenue / dateTotalRev) * 1000) / 10 + '%' : '0.0%' },
      { code: '1.2', category: 'Doanh thu bán buôn / Hợp đồng B2B (SalesOrders)', acc: 'TK ' + roles.revenue, dayValue: b2bDateRev, mtdValue: b2bMtdRev, verified: true, pct: dateTotalRev > 0 ? Math.round((b2bDateRev / dateTotalRev) * 1000) / 10 + '%' : '0.0%' },
      { code: '2.1', category: 'Thu tiền mặt thực tế vào quỹ (CashBook Receipts)', acc: 'TK ' + roles.cash, dayValue: dateCashReceipts, mtdValue: mtdCashReceipts, verified: true, pct: '-' },
      { code: '2.2', category: 'Báo có tiền gửi ngân hàng (BankStatements Credit)', acc: 'TK ' + roles.bank, dayValue: dateBankCredit, mtdValue: mtdBankCredit, verified: true, pct: '-' },
      { code: '3.1', category: 'Giá vốn hàng bán thực tế (COGS)', acc: 'TK ' + roles.cogs, dayValue: cogsDate, mtdValue: 0, verified: cogsVerified, pct: dateTotalRev > 0 && cogsVerified ? Math.round((cogsDate / dateTotalRev) * 1000) / 10 + '%' : 'N/A' },
      { code: '3.2', category: 'Chi trả nhà cung cấp & Tạm ứng (TK ' + roles.payable + ' / ' + roles.advance + ')', acc: 'TK ' + roles.payable + '/' + roles.advance, dayValue: dateVendorPay, mtdValue: mtdVendorPay, verified: true, pct: '-' },
      { code: '3.3', category: 'Chi phí vận hành, bán hàng & quản lý đã chi (TK ' + roles.opex + ')', acc: 'TK ' + roles.opex, dayValue: dateOpex, mtdValue: mtdOpex, verified: true, pct: dateTotalRev > 0 ? Math.round((dateOpex / dateTotalRev) * 1000) / 10 + '%' : '0.0%' },
      { code: '3.4', category: 'Báo nợ chuyển khoản ra (BankStatements Debit)', acc: 'TK ' + roles.bank, dayValue: dateBankDebit, mtdValue: mtdBankDebit, verified: true, pct: '-' },
      { code: '4.0', category: 'DÒNG TIỀN THUẦN TRONG KỲ (THU - CHI QUỸ & NGÂN HÀNG)', acc: 'TK ' + roles.cash + '/' + roles.bank, dayValue: dateNetCashflow, mtdValue: mtdNetCashflow, verified: true, isTotal: true, pct: '-' }
    ];

    return accountingResult_(true, 'OK', 'Đã tổng hợp báo cáo tài chính ngày chuẩn CSDL.', {
      date: targetDate,
      branch: targetBranch,
      revenueTotal: dateTotalRev,
      cogsTotal: cogsDate,
      cogsVerified: cogsVerified,
      opexTotal: dateOpex + dateVendorPay + dateBankDebit,
      netCashflow: dateNetCashflow,
      cashReceipts: dateCashReceipts,
      cashPayments: dateCashPayments,
      bankCredit: dateBankCredit,
      bankDebit: dateBankDebit,
      posOrderCount: posSummary.orderCount,
      rows: rows
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải báo cáo dòng tiền ngày: ' + e.message, null);
  }
}

/**
 * 16. COCKPIT TỔNG QUAN NGHIỆP VỤ TÀI CHÍNH & THU CHI
 */
function accountingGetOverviewSummary(options, token) {
  try {
    var actor = getAccountingActor_(token);
    var ss = getAccountingSpreadsheet_();
    var opts = options && typeof options === 'object' ? options : {};
    var targetDate = accountingFormatIsoDate_(opts.date || new Date().toISOString().split('T')[0]);
    var cashBookRes = accountingGetCashBook(token);
    var recRes = accountingGetReceipts(token);
    var payRes = accountingGetPayments(token);
    var shiftRes = accountingGetShiftReconciliations(token);
    var bankRes = accountingGetBankStatements(token);
    var contextRes = accountingGetContext(token);

    var cashItems = (cashBookRes && cashBookRes.data && cashBookRes.data.items) ? cashBookRes.data.items : [];
    var recItems = (recRes && recRes.data) ? recRes.data : [];
    var payItems = (payRes && payRes.data) ? payRes.data : [];
    var shiftItems = (shiftRes && shiftRes.data) ? shiftRes.data : [];
    var bankItems = (bankRes && bankRes.data) ? bankRes.data : [];

    var cashBalance = (cashBookRes && cashBookRes.data) ? (Number(cashBookRes.data.closingBalance) || 0) : 0;
    var bankCredit = bankItems.reduce(function(s, x) { return s + (Number(x.credit) || 0); }, 0);
    var bankDebit = bankItems.reduce(function(s, x) { return s + (Number(x.debit) || 0); }, 0);
    var bankBalance = bankCredit - bankDebit;
    var unverifiedBankCount = bankItems.filter(function(x) {
      var st = String(x.status || '').toLowerCase();
      return !x.invoice && st.indexOf('khớp') === -1 && st.indexOf('đối soát') === -1;
    }).length;

    var todayReceipts = recItems.filter(function(r) { return r.date === targetDate; }).reduce(function(s, x) { return s + (Number(x.amount) || 0); }, 0);
    var todayPayments = payItems.filter(function(p) { return p.date === targetDate; }).reduce(function(s, x) { return s + (Number(x.amount) || 0); }, 0);
    var shiftVarianceTotal = shiftItems.reduce(function(s, x) { return s + (Number(x.variance) || 0); }, 0);

    var recentEntries = [];
    cashItems.slice(-10).forEach(function(item) {
      recentEntries.push({
        source: Number(item.receipt) > 0 ? 'receipt' : 'payment',
        date: item.date,
        code: item.code,
        desc: item.desc,
        account: item.account,
        inAmount: Number(item.receipt) || 0,
        outAmount: Number(item.payment) || 0,
        branch: item.branch,
        staff: item.staff
      });
    });
    var ovRoles = (contextRes && contextRes.data && contextRes.data.accountRoles) ? contextRes.data.accountRoles : accountingResolveAccountRoles_(ss);
    bankItems.slice(-5).forEach(function(b) {
      recentEntries.push({
        source: 'bank',
        date: accountingFormatIsoDate_(b.time),
        code: b.ref,
        desc: b.content || b.bank,
        account: 'TK ' + ovRoles.bank,
        inAmount: Number(b.credit) || 0,
        outAmount: Number(b.debit) || 0,
        branch: b.bank,
        staff: b.status
      });
    });
    recentEntries.sort(function(a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });

    return accountingResult_(true, 'OK', 'Tải tổng quan Tài chính & Thu chi thành công.', {
      date: targetDate,
      kpis: {
        cashBalance: cashBalance,
        bankBalance: bankBalance,
        totalLiquidity: cashBalance + bankBalance,
        todayReceipts: todayReceipts,
        todayPayments: todayPayments,
        todayNet: todayReceipts - todayPayments,
        unverifiedBankCount: unverifiedBankCount,
        shiftCount: shiftItems.length,
        shiftVarianceTotal: shiftVarianceTotal
      },
      counts: {
        cashBook: cashItems.length,
        receipts: recItems.length,
        payments: payItems.length,
        shifts: shiftItems.length,
        bankStatements: bankItems.length
      },
      recentEntries: recentEntries.slice(0, 12),
      company: (contextRes && contextRes.data) ? contextRes.data.company : accountingReadCompanyMeta_(ss),
      actor: { username: actor.username, role: actor.role, branch: actor.branch }
    });
  } catch (e) {
    if (e && e.success === false && e.code) return e;
    return accountingResult_(false, 'ERROR', 'Lỗi tải tổng quan tài chính: ' + e.message, null);
  }
}
