/**
 * =============================================================================
 * ENTERPRISE SYSTEM CONFIGURATION & AUDIT TRAIL BACKEND (QUẢN TRỊ HỆ THỐNG)
 * Tham chiếu thiết kế: minh-quang-enterprise/src/system
 * Quản lý:
 * 1. Cấu hình tham số hệ thống động (Config_System)
 * 2. Nhật ký kiểm toán an toàn (AuditLog / Enterprise Audit Trail)
 * 3. Trung tâm Sao lưu & Phục hồi CSDL (DataBackups Snapshot & Recovery)
 * 4. Cấu hình mạng lưới chi nhánh & ngân hàng VietQR (StoreConfigs)
 * =============================================================================
 */

const SYSTEM_ADMIN_ROLES_ = ['admin', 'superadmin'];

function setupSystemBackend(token) {
  purchaseRequireActor_(token, SYSTEM_ADMIN_ROLES_);
  const ss = getPurchaseSpreadsheet_();
  const configSheetExists = !!ss.getSheetByName('Config_System');
  ensureSystemConfigSheet_();
  const sheets = [
    {
      name: 'AuditLog',
      headers: ['Id', 'Timestamp', 'User', 'Role', 'Action', 'Module', 'Detail', 'Level', 'ClientIp']
    },
    {
      name: 'DataBackups',
      headers: ['BackupId', 'CreatedAt', 'CreatedBy', 'SheetsCount', 'TotalRows', 'FileUrl', 'Status', 'Notes']
    },
    {
      name: 'StoreConfigs',
      headers: ['Username', 'CompanyName', 'Address', 'BranchName', 'MST', 'Hotline', 'FooterText']
    }
  ];

  const initialized = configSheetExists ? [] : ['Config_System'];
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
    message: 'Khởi tạo cấu trúc bảng Quản trị Hệ thống thành công.',
    initialized: initialized
  };
}

function systemGoLiveHeaderMap_(headers) {
  const map = {};
  (headers || []).forEach(function(header, index) {
    const key = String(header || '').trim();
    if (key) map[key] = index;
  });
  return map;
}

function systemGoLiveIsTrue_(value) {
  return ['TRUE', '1', 'YES', 'ĐÃ ĐỐI SOÁT'].includes(
    String(value || '').trim().toUpperCase()
  );
}

function systemGoLiveIsActive_(value) {
  const normalized = String(value || '').trim().toUpperCase();
  if (!normalized) return false;
  return ['TRUE', '1', 'YES', 'ACTIVE', 'ĐANG HOẠT ĐỘNG', 'ĐANG KÍCH HOẠT'].includes(normalized);
}

function systemGoLiveProviderIssued_(value) {
  return ['ISSUED', 'SIGNED', 'COMPLETED', 'ĐÃ XUẤT', 'ĐÃ PHÁT HÀNH', 'ISSUED_BY_PROVIDER'].includes(
    String(value || '').trim().toUpperCase()
  );
}

function systemGoLiveInvoiceYear_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value.getFullYear();
  const text = String(value || '').trim();
  const match = text.match(/(\d{4})/);
  return match ? Number(match[1]) : null;
}

function systemParseDateValue_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  const text = String(value || '').trim();
  if (!text) return null;
  const parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function systemLatestSuccessfulBackupAt_(ss) {
  const backupSheet = ss && ss.getSheetByName('DataBackups');
  if (!backupSheet || backupSheet.getLastRow() < 2) return null;
  const rows = backupSheet.getDataRange().getValues();
  const headers = systemGoLiveHeaderMap_(rows[0]);
  const statusIdx = headers.Status;
  const fileUrlIdx = headers.FileUrl;
  const createdAtIdx = headers.CreatedAt;
  if (statusIdx === undefined || fileUrlIdx === undefined || createdAtIdx === undefined) return null;
  let latest = null;
  for (let i = 1; i < rows.length; i++) {
    const status = String(rows[i][statusIdx] || '').trim().toUpperCase();
    const fileUrl = String(rows[i][fileUrlIdx] || '').trim();
    if (!fileUrl || !['SUCCESS', 'SUCCESSFUL', 'THÀNH CÔNG', 'COMPLETED'].includes(status)) continue;
    const parsed = systemParseDateValue_(rows[i][createdAtIdx]);
    if (parsed && (!latest || parsed.getTime() > latest.getTime())) {
      latest = parsed;
    }
  }
  return latest;
}

function systemLatestFoundationChangeAt_(ss) {
  if (!ss) return null;
  let latest = null;
  ['AccountMappings', 'AccountOpeningBalances', 'VatCarryForwardBalances'].forEach(function(name) {
    const sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    const rows = sheet.getDataRange().getValues();
    const headers = systemGoLiveHeaderMap_(rows[0]);
    const updatedIdx = headers.UpdatedAt;
    const reconciledIdx = headers.ReconciledAt;
    for (let i = 1; i < rows.length; i++) {
      [updatedIdx, reconciledIdx].forEach(function(colIdx) {
        if (colIdx === undefined) return;
        const parsed = systemParseDateValue_(rows[i][colIdx]);
        if (parsed && (!latest || parsed.getTime() > latest.getTime())) {
          latest = parsed;
        }
      });
    }
  });
  return latest;
}

function systemHasRecentBackup_(ss, maxAgeMs) {
  const ageLimit = Number(maxAgeMs) > 0 ? Number(maxAgeMs) : 24 * 60 * 60 * 1000;
  const latest = systemLatestSuccessfulBackupAt_(ss);
  if (!latest) return false;
  return (Date.now() - latest.getTime()) <= ageLimit;
}

function systemReadActiveCountry_(ss) {
  if (!ss) return 'VN';
  const cfgSheet = ss.getSheetByName('Config_System');
  if (!cfgSheet || cfgSheet.getLastRow() < 2) return 'VN';
  const rows = cfgSheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const key = String(rows[i][1] || '').trim();
    if (key === 'country') {
      const val = String(rows[i][2] || '').trim().toUpperCase();
      return val === 'VIETNAM' ? 'VN' : (val || 'VN');
    }
  }
  return 'VN';
}

function systemRunGoLivePreflight(year, token) {
  try {
    const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'accounting', 'accountant', 'manager']);
    const ss = getPurchaseSpreadsheet_();
    year = Number(year) || new Date().getFullYear();
    const checks = [];
    const missing = [];
    const addCheck = function(id, status, message, details) {
      checks.push({ id: id, status: status, message: message, details: details || {} });
      if (status !== 'READY') missing.push(message);
    };

    // Schema/header validation is read-only and respects each entry's validation mode.
    let schemaMismatchCount = 0;
    const schemaMismatchDetails = [];
    if (typeof ERP_SCHEMAS_REGISTRY_ !== 'undefined') {
      Object.keys(ERP_SCHEMAS_REGISTRY_).forEach(function(key) {
        const def = ERP_SCHEMAS_REGISTRY_[key];
        const sheet = ss.getSheetByName(def.sheetName);
        if (!sheet) {
          schemaMismatchCount++;
          schemaMismatchDetails.push({ sheet: def.sheetName, issue: 'MISSING_SHEET' });
          return;
        }
        if (sheet.getLastRow() < 1) {
          schemaMismatchCount++;
          schemaMismatchDetails.push({ sheet: def.sheetName, issue: 'MISSING_HEADER_ROW' });
          return;
        }
        const actual = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
          .map(function(header) { return String(header || '').trim(); });
        const comparison = typeof systemCompareSchemaHeaders_ === 'function'
          ? systemCompareSchemaHeaders_(def, actual)
          : { ok: true, missingHeaders: [], mismatchedPositions: [], duplicateHeaders: [], extraHeaders: [] };
        if (!comparison.ok) {
          schemaMismatchCount++;
          schemaMismatchDetails.push({
            sheet: def.sheetName,
            validation: comparison.validation,
            missingHeaders: comparison.missingHeaders,
            mismatchedPositions: comparison.mismatchedPositions,
            duplicateHeaders: comparison.duplicateHeaders,
            extraHeaders: comparison.extraHeaders
          });
        }
      });
    }
    addCheck('SCHEMA_HEADERS',
      schemaMismatchCount === 0 ? 'READY' : 'BLOCKED',
      schemaMismatchCount === 0 ? 'Header registry khớp schema ERP.' : 'Có sheet thiếu hoặc header registry không khớp.', {
        mismatchCount: schemaMismatchCount,
        mismatches: schemaMismatchDetails.slice(0, 50)
      });

    const activeCountry = systemReadActiveCountry_(ss);
    const isVietnamCountry = activeCountry === 'VN';
    const isAustraliaCountry = activeCountry === 'AU';
    const isConfiguredStatutoryCountry = isVietnamCountry || isAustraliaCountry;
    const mappingSheet = ss.getSheetByName('AccountMappings');
    const vnRequiredAccounts = ['111', '112', '131', '133', '156', '211', '331', '3331', '411', '421', '511', '632', '641', '642'];
    const auRequiredAccounts = ['1110', '1120', '1200', '1300', '1510', '2000', '2110', '2120', '2130', '2140', '3100', '3200', '4100', '5100', '6100', '6110', '6200'];
    const statutoryRequiredAccounts = isVietnamCountry ? vnRequiredAccounts : (isAustraliaCountry ? auRequiredAccounts : []);
    const activeMappedCodes = [];
    var mappingMissing = [];
    var pendingCountryConfig = false;
    if (!mappingSheet || mappingSheet.getLastRow() < 2) {
      if (isConfiguredStatutoryCountry) {
        mappingMissing = statutoryRequiredAccounts.slice();
      } else {
        pendingCountryConfig = true;
      }
    } else {
      const rows = mappingSheet.getDataRange().getValues();
      const mappingHeaders = systemGoLiveHeaderMap_(rows[0]);
      const codeIdx = mappingHeaders.AccountCode;
      const activeIdx = mappingHeaders.Active;
      const mapped = {};
      for (let i = 1; i < rows.length; i++) {
        if (codeIdx === undefined || activeIdx === undefined) break;
        const code = String(rows[i][codeIdx] || '').trim();
        if (code && systemGoLiveIsActive_(rows[i][activeIdx])) {
          mapped[code] = true;
          activeMappedCodes.push(code);
        }
      }
      if (isConfiguredStatutoryCountry) {
        mappingMissing = statutoryRequiredAccounts.filter(function(code) { return !mapped[code]; });
      } else if (activeMappedCodes.length === 0) {
        pendingCountryConfig = true;
      }
    }
    const mappingReady = isConfiguredStatutoryCountry ? mappingMissing.length === 0 : (!pendingCountryConfig && activeMappedCodes.length > 0);
    addCheck('ACCOUNT_MAPPINGS',
      mappingReady ? 'READY' : 'BLOCKED',
      mappingReady
        ? 'Mapping tài khoản bắt buộc đã đủ.'
        : (pendingCountryConfig
            ? ('Chưa cấu hình hệ thống tài khoản cho quốc gia ' + activeCountry + '.')
            : 'Thiếu hoặc inactive account mappings.'),
      {
        country: activeCountry,
        pendingCountryConfig: pendingCountryConfig,
        missingAccounts: mappingMissing
      });

    const requiredAccounts = isConfiguredStatutoryCountry ? statutoryRequiredAccounts : activeMappedCodes;
    const openingSheet = ss.getSheetByName('AccountOpeningBalances');
    var openingMissing = [];
    var openingUnreconciled = [];
    var openingDebitTotal = 0;
    var openingCreditTotal = 0;
    var openingTotalDifference = 0;
    if (!isConfiguredStatutoryCountry && requiredAccounts.length === 0) {
      openingMissing = [];
    } else if (!openingSheet || openingSheet.getLastRow() < 2) {
      openingMissing = requiredAccounts.slice();
    } else {
      const rows = openingSheet.getDataRange().getValues();
      const openingHeaders = systemGoLiveHeaderMap_(rows[0]);
      const yearIdx = openingHeaders.FiscalYear;
      const branchIdx = openingHeaders.Branch;
      const codeIdx = openingHeaders.AccountCode;
      const reconciledIdx = openingHeaders.Reconciled;
      const debitIdx = openingHeaders.OpeningDebit;
      const creditIdx = openingHeaders.OpeningCredit;
      const reconciledByAccount = {};
      for (let i = 1; i < rows.length; i++) {
        if (yearIdx === undefined || branchIdx === undefined || codeIdx === undefined || reconciledIdx === undefined) break;
        if (Number(rows[i][yearIdx]) !== year) continue;
        const branch = String(rows[i][branchIdx] || '').trim().toUpperCase();
        const code = String(rows[i][codeIdx] || '').trim();
        const reconciled = systemGoLiveIsTrue_(rows[i][reconciledIdx]);
        if (branch === 'ALL' && code) {
          if (reconciled) {
            reconciledByAccount[code] = true;
            if (debitIdx !== undefined) openingDebitTotal += Number(rows[i][debitIdx] || 0);
            if (creditIdx !== undefined) openingCreditTotal += Number(rows[i][creditIdx] || 0);
          } else {
            openingUnreconciled.push(code);
          }
        }
      }
      openingMissing = requiredAccounts.filter(function(code) { return !reconciledByAccount[code]; });
      openingTotalDifference = Math.round((openingDebitTotal - openingCreditTotal) * 100) / 100;
    }
    const openingBalanced = Math.abs(openingTotalDifference) < 0.005;
    const openingReady = (isConfiguredStatutoryCountry || requiredAccounts.length > 0) &&
      openingMissing.length === 0 && openingUnreconciled.length === 0 && openingBalanced;
    addCheck('OPENING_BALANCES',
      openingReady ? 'READY' : 'BLOCKED',
      openingReady
        ? 'Số dư đầu kỳ đã reconciled cho năm ' + year + '.'
        : (!isConfiguredStatutoryCountry && requiredAccounts.length === 0
            ? ('Chưa thể nhập số dư đầu kỳ do chưa cấu hình tài khoản cho quốc gia ' + activeCountry + '.')
            : 'Số dư đầu kỳ thiếu, chưa reconciled hoặc không cân đối Nợ = Có.'),
      {
        country: activeCountry,
        pendingCountryConfig: !isVietnamCountry && requiredAccounts.length === 0,
        missingAccounts: openingMissing,
        unreconciledAccounts: openingUnreconciled,
        openingDebitTotal: openingDebitTotal,
        openingCreditTotal: openingCreditTotal,
        difference: openingTotalDifference,
        balanced: openingBalanced
      });

    const purchaseSheet = ss.getSheetByName('PurchaseOrders');
    var purchaseProviderMissing = [];
    var purchaseMissingColumns = [];
    var purchaseUnresolvedItems = [];
    const formatPurchaseIsoDate = function(value) {
      if (value instanceof Date && !isNaN(value.getTime())) {
        return value.getFullYear() + '-' +
          String(value.getMonth() + 1).padStart(2, '0') + '-' +
          String(value.getDate()).padStart(2, '0');
      }
      return String(value || '').trim();
    };
    if (!purchaseSheet || purchaseSheet.getLastRow() < 1) {
      purchaseProviderMissing.push('PurchaseOrders chưa được khởi tạo');
    } else {
      const rows = purchaseSheet.getDataRange().getValues();
      const purchaseHeaders = systemGoLiveHeaderMap_(rows[0].map(function(h) { return String(h || '').trim(); }));
      const providerIdx = purchaseHeaders.InvoiceProviderStatus;
      const numberIdx = purchaseHeaders.InvoiceNumber;
      const dateIdx = purchaseHeaders.InvoiceDate;
      const vendorTaxIdx = purchaseHeaders.VendorTaxId;
      const vendorNameIdx = purchaseHeaders.VendorName;
      purchaseMissingColumns = ['InvoiceProviderStatus', 'InvoiceNumber', 'InvoiceDate'].filter(function(col) {
        return purchaseHeaders[col] === undefined;
      });
      if (purchaseMissingColumns.length) {
        purchaseProviderMissing.push('Thiếu ' + purchaseMissingColumns.join('/'));
      } else {
        for (let i = 1; i < rows.length; i++) {
          const number = String(rows[i][numberIdx] || '').trim();
          if (!number) continue;
          const invoiceDate = rows[i][dateIdx];
          const invoiceYear = systemGoLiveInvoiceYear_(invoiceDate);
          if (invoiceYear !== null && invoiceYear !== year) continue;
          const status = rows[i][providerIdx];
          if (!invoiceDate || !systemGoLiveProviderIssued_(status)) {
            purchaseProviderMissing.push(number);
            purchaseUnresolvedItems.push({
              invoiceNumber: number,
              vendorTaxId: vendorTaxIdx !== undefined ? String(rows[i][vendorTaxIdx] || '').trim() : '',
              vendorName: vendorNameIdx !== undefined ? String(rows[i][vendorNameIdx] || '').trim() : '',
              invoiceDate: formatPurchaseIsoDate(invoiceDate)
            });
          }
        }
      }
    }
    const purchaseDetails = { unresolvedInvoices: purchaseProviderMissing.slice(0, 50) };
    if (purchaseMissingColumns.length) purchaseDetails.missingColumns = purchaseMissingColumns;
    if (purchaseUnresolvedItems.length) purchaseDetails.unresolvedItems = purchaseUnresolvedItems.slice(0, 50);
    addCheck('PURCHASE_INVOICE_PROVIDER',
      purchaseProviderMissing.length === 0 ? 'READY' : 'BLOCKED',
      purchaseProviderMissing.length === 0
        ? 'Trạng thái hóa đơn mua vào đã được xác nhận provider.'
        : 'Có hóa đơn mua vào thiếu số/được phát hành hoặc provider status.',
      purchaseDetails);

    const carrySheet = ss.getSheetByName('VatCarryForwardBalances');
    var carryMissing = true;
    if (carrySheet && carrySheet.getLastRow() >= 2) {
      const rows = carrySheet.getDataRange().getValues();
      const carryHeaders = systemGoLiveHeaderMap_(rows[0].map(function(h) { return String(h || '').trim(); }));
      const yearIdx = carryHeaders.FiscalYear;
      const reconciledIdx = carryHeaders.Reconciled;
      for (let i = 1; i < rows.length; i++) {
        if (yearIdx === undefined || reconciledIdx === undefined) break;
        if (Number(rows[i][yearIdx]) === year &&
            systemGoLiveIsTrue_(rows[i][reconciledIdx])) {
          carryMissing = false;
          break;
        }
      }
    }
    addCheck('VAT_CARRY_FORWARD',
      carryMissing ? 'BLOCKED' : 'READY',
      carryMissing ? 'Chưa có VAT carry-forward đã reconciled cho năm tài chính.' : 'VAT carry-forward đã reconciled.',
      { year: year });

    const backupSheet = ss.getSheetByName('DataBackups');
    var successfulBackupCount = 0;
    if (backupSheet && backupSheet.getLastRow() >= 2) {
      const rows = backupSheet.getDataRange().getValues();
      const backupHeaders = systemGoLiveHeaderMap_(rows[0].map(function(h) { return String(h || '').trim(); }));
      const statusIdx = backupHeaders.Status;
      const fileUrlIdx = backupHeaders.FileUrl;
      for (let i = 1; i < rows.length; i++) {
        if (statusIdx === undefined || fileUrlIdx === undefined) break;
        const status = String(rows[i][statusIdx] || '').trim().toUpperCase();
        const fileUrl = String(rows[i][fileUrlIdx] || '').trim();
        if (fileUrl && ['SUCCESS', 'SUCCESSFUL', 'THÀNH CÔNG', 'COMPLETED'].includes(status)) {
          successfulBackupCount++;
        }
      }
    }
    const latestBackupAt = systemLatestSuccessfulBackupAt_(ss);
    const latestFoundationChangeAt = systemLatestFoundationChangeAt_(ss);
    const backupStale = !!(
      successfulBackupCount > 0 &&
      latestBackupAt &&
      latestFoundationChangeAt &&
      latestBackupAt.getTime() < latestFoundationChangeAt.getTime()
    );
    const backupReady = successfulBackupCount > 0 && !!latestBackupAt && !backupStale;
    addCheck('BACKUP_ROLLBACK',
      backupReady ? 'READY' : 'BLOCKED',
      backupReady
        ? 'Có snapshot/backup thành công để rollback.'
        : (backupStale
            ? 'Backup cũ hơn lần sửa dữ liệu kế toán gần nhất; cần tạo backup mới.'
            : 'Chưa có backup thành công trước rollout.'),
      {
        successfulBackupCount: successfulBackupCount,
        latestBackupAt: latestBackupAt ? latestBackupAt.toISOString() : null,
        latestFoundationChangeAt: latestFoundationChangeAt ? latestFoundationChangeAt.toISOString() : null,
        hasRecentBackup24h: systemHasRecentBackup_(ss)
      });

    var vatMixedMismatch = [];
    const vatSheet = ss.getSheetByName('VatInvoices');
    if (vatSheet && vatSheet.getLastRow() >= 2) {
      const rows = vatSheet.getDataRange().getValues();
      const headers = rows[0].map(function(h) { return String(h || '').trim(); });
      const rateIdx = headers.indexOf('TaxRate');
      const breakdownIdx = headers.indexOf('TaxBreakdownJson');
      const subtotalIdx = headers.indexOf('Subtotal');
      const taxIdx = headers.indexOf('TaxAmount');
      if (rateIdx >= 0 && breakdownIdx >= 0) {
        for (let i = 1; i < rows.length; i++) {
          if (String(rows[i][rateIdx] || '').trim().toUpperCase() !== 'MIXED') continue;
          try {
            const breakdown = JSON.parse(String(rows[i][breakdownIdx] || ''));
            const subtotal = breakdown.reduce(function(sum, part) { return sum + Number(part.subtotal || 0); }, 0);
            const tax = breakdown.reduce(function(sum, part) { return sum + Number(part.taxAmount || 0); }, 0);
            if (subtotal !== Number(rows[i][subtotalIdx]) || tax !== Number(rows[i][taxIdx])) {
              vatMixedMismatch.push(String(rows[i][headers.indexOf('InvoiceNo')] || ('row-' + (i + 1))));
            }
          } catch (e) {
            vatMixedMismatch.push(String(rows[i][headers.indexOf('InvoiceNo')] || ('row-' + (i + 1))));
          }
        }
      }
    }
    addCheck('VAT_MIXED_BREAKDOWN',
      vatMixedMismatch.length === 0 ? 'READY' : 'BLOCKED',
      vatMixedMismatch.length === 0 ? 'VAT mixed-breakdown cân đối hoặc không có dòng MIXED.' : 'Có hóa đơn MIXED thiếu/không khớp breakdown.',
      { invoiceNumbers: vatMixedMismatch.slice(0, 50) });

    var warehouseStatus = { completeness: 'READY', pendingCount: 0, items: [] };
    if (typeof warehouseGetReconciliationStatus === 'function') {
      const reconciliation = warehouseGetReconciliationStatus(token);
      if (reconciliation && reconciliation.success) warehouseStatus = reconciliation.data || warehouseStatus;
    }
    addCheck('WAREHOUSE_RECONCILIATION',
      warehouseStatus.completeness === 'READY' ? 'READY' : 'BLOCKED',
      warehouseStatus.completeness === 'READY' ? 'Không có chứng từ kho dở dang.' : 'Có chứng từ kho dở dang cần reconciled.',
      { pendingCount: warehouseStatus.pendingCount, items: (warehouseStatus.items || []).slice(0, 50) });

    const blockedChecks = checks.filter(function(check) { return check.status !== 'READY'; });
    const ready = blockedChecks.length === 0;
    return {
      success: true,
      code: ready ? 'GO_LIVE_READY' : 'GO_LIVE_BLOCKED',
      message: ready ? 'Tất cả điều kiện go-live đã đạt.' : 'Go-live pháp định bị chặn bởi các điều kiện chưa đạt.',
      data: { year: year, ready: ready, blockedCount: blockedChecks.length, checks: checks }
    };
  } catch (error) {
    if (error && error.success === false) return error;
    return { success: false, code: 'GO_LIVE_PREFLIGHT_ERROR', message: 'Không thể chạy preflight: ' + String(error && error.message || error), data: null };
  }
}

/**
 * 1. ĐỌC CẤU HÌNH THAM SỐ HỆ THỐNG (CONFIG_SYSTEM)
 */
function systemGetConfigs(token) {
  purchaseRequireActor_(token);
  const sheet = ensureSystemConfigSheet_();
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, configs: {}, list: [] };
  }

  const data = sheet.getDataRange().getValues();
  const configsMap = {};
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const k = String(data[i][1] || '').trim();
    if (!k) continue;
    let v = data[i][2];
    if (v instanceof Date && !isNaN(v.getTime())) {
      if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
        const tz = (typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC'));
        const formatted = String(Utilities.formatDate(v, tz, 'yyyy-MM-dd') || '');
        v = /^\d{4}-\d{2}-\d{2}$/.test(formatted)
          ? formatted
          : (v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0'));
      } else {
        v = v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
      }
    } else if (typeof v === 'number') {
      v = String(v);
    }
    configsMap[k] = v;
    list.push({
      configKey: k,
      configValue: v,
      group: String(data[i][0] || 'Hệ thống').trim(),
      description: String(data[i][3] || '').trim(),
      updatedAt: data[i][4] ? String(data[i][4]).trim() : '',
      updatedBy: String(data[i][5] || '').trim()
    });
  }

  return {
    success: true,
    configs: configsMap,
    list: list
  };
}

/**
 * 2. LƯU THAM SỐ CẤU HÌNH HỆ THỐNG
 */
function systemSaveConfig(token, configKey, configValue, group, description) {
  const actor = purchaseRequireActor_(token, SYSTEM_ADMIN_ROLES_);
  if (!configKey) throw new Error('Vui lòng cung cấp khóa cấu hình (ConfigKey).');

  setupSystemBackend(token);
  const sheet = ensureSystemConfigSheet_();

  const key = String(configKey).trim();
  const nowStr = new Date().toISOString();
  const data = sheet.getDataRange().getValues();
  let existingIndex = -1;

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][1] || '').trim() === key) {
      existingIndex = i + 1;
      break;
    }
  }

  const row = [
    String(group || (existingIndex > 0 ? data[existingIndex - 1][0] : 'Hệ thống')).trim(),
    key,
    configValue !== undefined ? configValue : '',
    String(description || (existingIndex > 0 ? data[existingIndex - 1][3] : '')).trim(),
    nowStr,
    actor.name || actor.email || 'Admin'
  ];

  if (existingIndex > 0) {
    sheet.getRange(existingIndex, 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }

  return {
    success: true,
    message: 'Đã lưu cấu hình: ' + key,
    configKey: key
  };
}

/**
 * 3. ĐỌC NHẬT KÝ KIỂM TOÁN HỆ THỐNG (AUDIT LOGS)
 */
function systemGetAuditLogs(token, options) {
  purchaseRequireActor_(token, SYSTEM_ADMIN_ROLES_);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('AuditLog');
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const opts = options || {};
  const data = sheet.getDataRange().getValues();
  const logs = [];

  // Đọc từ mới nhất đến cũ nhất
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const id = String(row[0] || '').trim();
    if (!id) continue;

    const module = String(row[5] || '').trim().toUpperCase();
    const level = String(row[7] || 'INFO').trim().toUpperCase();
    const user = String(row[2] || '').trim();

    if (opts.module && opts.module.toUpperCase() !== module) continue;
    if (opts.level && opts.level.toUpperCase() !== level) continue;
    if (opts.user && opts.user.toLowerCase() !== user.toLowerCase()) continue;

    logs.push({
      id: id,
      timestamp: row[1] ? String(row[1]).trim() : '',
      username: user,
      role: String(row[3] || 'Staff').trim(),
      action: String(row[4] || 'ACTION').trim(),
      module: module,
      details: String(row[6] || '').trim(),
      level: level,
      clientIp: String(row[8] || '127.0.0.1').trim()
    });

    if (opts.limit && logs.length >= Number(opts.limit)) break;
  }

  return { success: true, data: logs };
}

/**
 * 4. GHI NHẬN MỘT BẢN GHI KIỂM TOÁN HỆ THỐNG (AUDIT TRAIL)
 */
function systemRecordAuditLog(token, logEntry) {
  let actor = null;
  try {
    actor = purchaseRequireActor_(token);
  } catch (e) {
    actor = { name: 'System', role: 'System' };
  }

  if (!logEntry) return { success: false, message: 'Dữ liệu log trống.' };

  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName('AuditLog');
  if (!sheet) {
    sheet = ss.insertSheet('AuditLog');
    sheet.appendRow(['Id', 'Timestamp', 'User', 'Role', 'Action', 'Module', 'Detail', 'Level', 'ClientIp']);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  }

  const now = new Date();
  const timeStr = now.toLocaleDateString('vi-VN') + ' ' + now.toLocaleTimeString('vi-VN');
  const logId = String(logEntry.id || ('LOG-' + Date.now().toString().slice(-6)));

  const row = [
    logId,
    logEntry.timestamp || timeStr,
    logEntry.username || actor.name || actor.email || 'Admin',
    logEntry.role || actor.role || 'Staff',
    String(logEntry.action || 'OPERATION').toUpperCase(),
    String(logEntry.module || 'SYSTEM').toUpperCase(),
    String(logEntry.details || logEntry.detail || '').trim(),
    String(logEntry.level || 'INFO').toUpperCase(),
    String(logEntry.clientIp || '127.0.0.1').trim()
  ];

  sheet.appendRow(row);

  return {
    success: true,
    message: 'Đã lưu nhật ký kiểm toán.',
    id: logId
  };
}

/**
 * 5. TẠO BẢN SAO LƯU DỮ LIỆU NÓNG (DATABASE SNAPSHOT)
 */
function systemCreateBackup(token, note) {
  const actor = purchaseRequireActor_(token, SYSTEM_ADMIN_ROLES_);
  const ss = getPurchaseSpreadsheet_();
  setupSystemBackend(token);
  const backupSheet = ss.getSheetByName('DataBackups');

  const now = new Date();
  const backupId = 'BKP-' + Date.now();
  const sheets = ss.getSheets();
  let totalRows = 0;

  sheets.forEach(s => {
    totalRows += s.getLastRow();
  });

  let copyUrl = '';
  let copyId = '';
  try {
    const copyName = 'ERP-Backup-' + now.toISOString().replace(/[:.]/g, '-') + '-' + backupId;
    const copy = DriveApp.getFileById(ss.getId()).makeCopy(copyName);
    copyId = copy.getId();
    copyUrl = copy.getUrl();
  } catch (error) {
    return {
      success: false,
      code: 'BACKUP_COPY_FAILED',
      message: 'Không thể tạo bản sao workbook trên Google Drive: ' + String(error && error.message || error),
      data: null
    };
  }

  const row = [
    backupId,
    now.toISOString(),
    actor.name || actor.email || 'Admin',
    sheets.length,
    totalRows,
    copyUrl,
    'SUCCESS',
    String(note || 'Sao lưu định kỳ dữ liệu ERP trên Google Sheets').trim()
  ];

  backupSheet.appendRow(row);

  return {
    success: true,
    message: 'Đã tạo bản snapshot sao lưu: ' + backupId,
    backupId: backupId,
    copyId: copyId,
    fileUrl: copyUrl,
    sheetsCount: sheets.length,
    totalRows: totalRows
  };
}

/**
 * 6. LẤY DANH SÁCH LỊCH SỬ SAO LƯU (BACKUP HISTORY)
 */
function systemGetBackups(token) {
  purchaseRequireActor_(token, SYSTEM_ADMIN_ROLES_);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('DataBackups');
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const data = sheet.getDataRange().getValues();
  const list = [];

  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const bId = String(row[0] || '').trim();
    if (!bId) continue;

    list.push({
      backupId: bId,
      createdAt: row[1] ? String(row[1]).trim() : '',
      createdBy: String(row[2] || '').trim(),
      sheetsCount: Number(row[3] || 0),
      totalRows: Number(row[4] || 0),
      fileUrl: String(row[5] || '').trim(),
      status: String(row[6] || 'SUCCESS').trim(),
      notes: String(row[7] || '').trim()
    });
  }

  return { success: true, data: list };
}

function systemWithScopedLock_(scope, spreadsheet, callback) {
  if (typeof quickappWithScopedLock_ === 'function') {
    return quickappWithScopedLock_(scope, { spreadsheet: spreadsheet, timeoutMs: 10000 }, callback);
  }
  var lock = null;
  var acquired = false;
  try {
    if (typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
      acquired = true;
    }
    return callback();
  } finally {
    if (acquired && lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function systemSavePurchaseInvoiceProviderStatus(invoiceNumber, status, invoiceDate, token, vendorTaxId) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin', 'accounting', 'accountant', 'manager']);
    const normalizedStatus = String(status || '').trim().toUpperCase();
    const fixedStatuses = ['ISSUED', 'SIGNED', 'COMPLETED', 'ĐÃ PHÁT HÀNH'];
    const number = String(invoiceNumber || '').trim();
    const taxFilter = String(vendorTaxId || '').trim();
    if (!number || !fixedStatuses.includes(normalizedStatus)) {
      return { success: false, code: 'INVALID_PROVIDER_STATUS', message: 'Số hóa đơn và trạng thái phát hành hợp lệ là bắt buộc.' };
    }
    const ss = getPurchaseSpreadsheet_();
    return systemWithScopedLock_('SYSTEM_PURCHASE_INVOICE_STATUS', ss, function() {
      const sheet = ss.getSheetByName('PurchaseOrders');
      if (!sheet || sheet.getLastRow() < 2) {
        return { success: false, code: 'SOURCE_MISSING', message: 'Không tìm thấy sheet PurchaseOrders.' };
      }
      const rows = sheet.getDataRange().getValues();
      const headers = systemGoLiveHeaderMap_(rows[0].map(function(header) { return String(header || '').trim(); }));
      const numberIdx = headers.InvoiceNumber;
      const statusIdx = headers.InvoiceProviderStatus;
      const dateIdx = headers.InvoiceDate;
      const taxIdx = headers.VendorTaxId;
      if (numberIdx === undefined || statusIdx === undefined) {
        return { success: false, code: 'HEADER_MISMATCH', message: 'Thiếu cột InvoiceNumber hoặc InvoiceProviderStatus.' };
      }
      const matched = [];
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][numberIdx] || '').trim() !== number) continue;
        const rowTaxId = taxIdx !== undefined ? String(rows[i][taxIdx] || '').trim() : '';
        if (taxFilter && rowTaxId !== taxFilter) continue;
        matched.push({ rowIndex: i + 1, taxId: rowTaxId });
      }
      if (!matched.length) {
        return { success: false, code: 'INVOICE_NOT_FOUND', message: 'Không tìm thấy hóa đơn mua vào: ' + number };
      }
      if (!taxFilter) {
        const distinctTaxIds = matched.map(function(item) { return item.taxId; })
          .filter(Boolean)
          .filter(function(val, idx, arr) { return arr.indexOf(val) === idx; });
        if (distinctTaxIds.length > 1) {
          return {
            success: false,
            code: 'AMBIGUOUS_INVOICE',
            message: 'Số hóa đơn ' + number + ' trùng giữa nhiều MST nhà cung cấp. Vui lòng nhập MST nhà cung cấp.',
            data: { invoiceNumber: number, vendorTaxIds: distinctTaxIds }
          };
        }
      }
      const parsedDate = invoiceDate ? new Date(invoiceDate) : null;
      const hasValidDate = !!(parsedDate && !isNaN(parsedDate.getTime()));
      matched.forEach(function(item) {
        sheet.getRange(item.rowIndex, statusIdx + 1).setValue(normalizedStatus);
        if (hasValidDate && dateIdx !== undefined) {
          sheet.getRange(item.rowIndex, dateIdx + 1).setValue(parsedDate);
        }
      });
      return {
        success: true,
        code: 'OK',
        message: 'Đã cập nhật trạng thái hóa đơn mua vào.',
        data: { invoiceNumber: number, status: normalizedStatus, vendorTaxId: taxFilter, updated: matched.length }
      };
    });
  } catch (error) {
    if (error && error.success === false) return error;
    return { success: false, code: 'PURCHASE_INVOICE_STATUS_ERROR', message: String(error && error.message || error) };
  }
}

function systemMigrateLegacyVatInvoices(token) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    const ss = getPurchaseSpreadsheet_();
    return systemWithScopedLock_('SYSTEM_VAT_MIGRATION', ss, function() {
      if (!systemHasRecentBackup_(ss)) {
        return {
          success: false,
          code: 'BACKUP_REQUIRED',
          message: 'Cần tạo backup thành công trong vòng 24 giờ trước khi migrate VatInvoices.'
        };
      }
      const sheet = ss.getSheetByName('VatInvoices');
      if (!sheet) {
        return { success: false, code: 'SOURCE_MISSING', message: 'Không tìm thấy sheet VatInvoices.' };
      }
      if (sheet.getLastRow() < 1) {
        return { success: false, code: 'UNKNOWN_SCHEMA', message: 'VatInvoices chưa có hàng tiêu đề.', data: { headers: [] } };
      }
      const vatDef = typeof ERP_SCHEMAS_REGISTRY_ !== 'undefined' ? ERP_SCHEMAS_REGISTRY_.VatInvoices : null;
      if (!vatDef) {
        return { success: false, code: 'REGISTRY_MISSING', message: 'Thiếu cấu hình schema VatInvoices.' };
      }
      const rows = sheet.getDataRange().getValues();
      const actualHeaders = rows[0].map(function(h) { return String(h || '').trim(); });
      if (typeof systemCompareSchemaHeaders_ === 'function' && systemCompareSchemaHeaders_(vatDef, actualHeaders).ok) {
        return {
          success: true,
          code: 'OK',
          noop: true,
          message: 'VatInvoices đã đúng schema chuẩn, không cần migrate.',
          data: { noop: true, migratedRows: 0 }
        };
      }
      const isLegacy = (actualHeaders.indexOf('InvoiceNumber') >= 0 || actualHeaders.indexOf('IssueDate') >= 0) &&
        actualHeaders.indexOf('InvoiceNo') < 0;
      if (!isLegacy) {
        return {
          success: false,
          code: 'UNKNOWN_SCHEMA',
          message: 'Cấu trúc VatInvoices không khớp schema legacy để migrate tự động.',
          data: { headers: actualHeaders }
        };
      }

      const now = new Date();
      const tz = (typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session.getScriptTimeZone) ? Session.getScriptTimeZone() : 'UTC'));
      const stamp = Utilities.formatDate(now, tz, 'yyyyMMddHHmm');
      let legacySheetName = 'VatInvoices_Legacy_' + stamp;
      let suffix = 1;
      while (ss.getSheetByName(legacySheetName)) {
        legacySheetName = 'VatInvoices_Legacy_' + stamp + '_' + suffix;
        suffix++;
      }
      sheet.setName(legacySheetName);

      const newSheet = ss.insertSheet('VatInvoices');
      const targetHeaders = vatDef.headers.slice();
      newSheet.getRange(1, 1, 1, targetHeaders.length).setValues([targetHeaders]);
      if (typeof newSheet.setFrozenRows === 'function') newSheet.setFrozenRows(1);

      const legacyMap = systemGoLiveHeaderMap_(actualHeaders);
      const pick = function(row, col) {
        const idx = legacyMap[col];
        return idx !== undefined ? row[idx] : '';
      };
      const consumedHeaders = [
        'InvoiceNumber', 'InvoiceSeries', 'IssueDate', 'OrderId', 'OrderType',
        'CustomerName', 'CustomerTaxId', 'Address', 'Email', 'Phone',
        'Subtotal', 'VatAmount', 'GrandTotal', 'Status', 'ProviderStatus',
        'InvoiceId', 'CreatedBy', 'CreatedAt'
      ];
      const unmappedLegacyHeaders = actualHeaders.filter(function(header) {
        return header && consumedHeaders.indexOf(header) < 0;
      });

      const migratedData = [];
      const reviewRows = [];
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const hasAnyValue = row.some(function(cell) { return String(cell === undefined || cell === null ? '' : cell).trim() !== ''; });
        if (!hasAnyValue) continue;
        const invoiceNo = pick(row, 'InvoiceNumber');
        const taxCode = String(pick(row, 'CustomerTaxId') || '').trim();
        const customerName = pick(row, 'CustomerName');
        const subtotalRaw = pick(row, 'Subtotal');
        const vatAmountRaw = pick(row, 'VatAmount');
        const subtotalNum = Number(subtotalRaw);
        const vatAmountNum = Number(vatAmountRaw);
        let taxRate = '';
        if (isFinite(subtotalNum) && subtotalNum > 0 && isFinite(vatAmountNum)) {
          const computedRate = Math.round((vatAmountNum / subtotalNum) * 100 * 100) / 100;
          if ([0, 5, 8, 10].includes(computedRate)) {
            taxRate = computedRate;
          } else {
            reviewRows.push(String(invoiceNo || ('row-' + (i + 1))));
          }
        }
        migratedData.push([
          invoiceNo,
          pick(row, 'InvoiceSeries'),
          pick(row, 'IssueDate'),
          pick(row, 'OrderId'),
          pick(row, 'OrderType'),
          taxCode ? 'COMPANY' : 'INDIVIDUAL',
          customerName,
          taxCode ? customerName : '',
          taxCode,
          pick(row, 'Address'),
          pick(row, 'Email'),
          pick(row, 'Phone'),
          subtotalRaw,
          taxRate,
          vatAmountRaw,
          pick(row, 'GrandTotal'),
          pick(row, 'Status'),
          pick(row, 'ProviderStatus'),
          '',
          pick(row, 'InvoiceId'),
          '',
          String(pick(row, 'CreatedBy') || '').trim() || 'LEGACY_MIGRATION',
          pick(row, 'CreatedAt')
        ]);
      }
      if (migratedData.length > 0) {
        newSheet.getRange(2, 1, migratedData.length, targetHeaders.length).setValues(migratedData);
      }
      return {
        success: true,
        code: 'OK',
        message: 'Đã migrate ' + migratedData.length + ' hóa đơn sang cấu trúc VatInvoices chuẩn.',
        data: {
          migratedRows: migratedData.length,
          legacySheetName: legacySheetName,
          reviewRows: reviewRows.slice(0, 50),
          unmappedLegacyHeaders: unmappedLegacyHeaders
        }
      };
    });
  } catch (error) {
    if (error && error.success === false) return error;
    return { success: false, code: 'VAT_MIGRATION_ERROR', message: String(error && error.message || error) };
  }
}

function systemRepairPurchaseOrderColumns(token) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    const ss = getPurchaseSpreadsheet_();
    return systemWithScopedLock_('SYSTEM_PO_REPAIR', ss, function() {
      if (!systemHasRecentBackup_(ss)) {
        return {
          success: false,
          code: 'BACKUP_REQUIRED',
          message: 'Cần tạo backup thành công trong vòng 24 giờ trước khi bổ sung cột PurchaseOrders.'
        };
      }
      const sheet = ss.getSheetByName('PurchaseOrders');
      if (!sheet || sheet.getLastRow() < 1) {
        return { success: false, code: 'SOURCE_MISSING', message: 'Không tìm thấy sheet PurchaseOrders hoặc chưa có tiêu đề.' };
      }
      if (typeof PURCHASE_SHEETS_ === 'undefined' || !PURCHASE_SHEETS_.orders) {
        return { success: false, code: 'REGISTRY_MISSING', message: 'Không tìm thấy định nghĩa PURCHASE_SHEETS_.orders.' };
      }
      const expected = PURCHASE_SHEETS_.orders.headers.slice();
      const actual = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
        .map(function(h) { return String(h || '').trim(); });
      const extraHeaders = actual.filter(function(h) { return h && expected.indexOf(h) < 0; });
      const duplicateHeaders = actual.filter(function(h, idx) { return h && actual.indexOf(h) !== idx; })
        .filter(function(h, idx, all) { return all.indexOf(h) === idx; });
      if (extraHeaders.length || duplicateHeaders.length) {
        return {
          success: false,
          code: 'HEADER_CONFLICT',
          message: 'PurchaseOrders có cột lạ hoặc tiêu đề trùng.',
          data: { extraHeaders: extraHeaders, duplicateHeaders: duplicateHeaders }
        };
      }

      const insertedHeaders = [];
      for (let i = 0; i < expected.length; i++) {
        if (actual[i] === expected[i]) continue;
        const existingPos = actual.indexOf(expected[i]);
        if (existingPos >= 0) {
          return {
            success: false,
            code: 'ORDER_CONFLICT',
            message: 'Cột ' + expected[i] + ' nằm sai thứ tự tại vị trí ' + (existingPos + 1) + '.',
            data: { header: expected[i], expectedIndex: i, actualIndex: existingPos }
          };
        }
        if (i + 1 <= sheet.getLastColumn()) {
          sheet.insertColumnBefore(i + 1);
        }
        sheet.getRange(1, i + 1).setValue(expected[i]);
        actual.splice(i, 0, expected[i]);
        insertedHeaders.push(expected[i]);
      }

      const verified = sheet.getRange(1, 1, 1, expected.length).getValues()[0]
        .map(function(h) { return String(h || '').trim(); });
      const matchesExactly = verified.length === expected.length && expected.every(function(h, idx) {
        return verified[idx] === h;
      });
      if (!matchesExactly) {
        return {
          success: false,
          code: 'REPAIR_VERIFY_FAILED',
          message: 'Không thể xác nhận header PurchaseOrders khớp schema sau khi chèn cột.',
          data: { insertedHeaders: insertedHeaders, verifiedHeaders: verified }
        };
      }
      return {
        success: true,
        code: 'OK',
        message: insertedHeaders.length
          ? 'Đã bổ sung ' + insertedHeaders.length + ' cột vào PurchaseOrders.'
          : 'PurchaseOrders đã khớp đầy đủ cột chuẩn.',
        data: { insertedHeaders: insertedHeaders }
      };
    });
  } catch (error) {
    if (error && error.success === false) return error;
    return { success: false, code: 'PURCHASE_REPAIR_ERROR', message: String(error && error.message || error) };
  }
}

/**
 * 7. LẤY CẤU HÌNH CHI NHÁNH & TÀI KHOẢN NGÂN HÀNG VIETQR (STORE CONFIGS)
 */
function systemGetStoreConfigs(token) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('StoreConfigs');
  if (!sheet || sheet.getLastRow() <= 1) {
    // Nếu chưa có, nạp danh sách từ Config_Warehouse
    const whSheet = ss.getSheetByName('Config_Warehouse');
    if (whSheet && whSheet.getLastRow() > 1) {
      const whData = whSheet.getDataRange().getValues();
      const list = [];
      for (let i = 1; i < whData.length; i++) {
        const storeName = String(whData[i][0] || '').trim();
        const dept = String(whData[i][1] || '').trim();
        if (!dept) continue;
        list.push({
          storeCode: dept,
          storeName: storeName || dept,
          address: '',
          phone: '',
          taxCode: '',
          bankBin: '',
          bankName: '',
          bankAccount: '',
          accountHolder: '',
          active: true
        });
      }
      return { success: true, data: list };
    }
    return { success: true, data: [] };
  }

  const data = sheet.getDataRange().getValues();
  const headers = systemGoLiveHeaderMap_(data[0]);
  const usernameIdx = headers.Username;
  const companyIdx = headers.CompanyName;
  const addressIdx = headers.Address;
  const branchIdx = headers.BranchName;
  const mstIdx = headers.MST;
  const hotlineIdx = headers.Hotline;
  const list = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(usernameIdx !== undefined ? row[usernameIdx] : row[0] || '').trim();
    if (!code) continue;
    const branchName = String(branchIdx !== undefined ? row[branchIdx] : '').trim();
    const companyName = String(companyIdx !== undefined ? row[companyIdx] : '').trim();

    list.push({
      storeCode: code,
      storeName: branchName || companyName || code,
      address: String(addressIdx !== undefined ? row[addressIdx] : '').trim(),
      phone: String(hotlineIdx !== undefined ? row[hotlineIdx] : '').trim(),
      taxCode: String(mstIdx !== undefined ? row[mstIdx] : '').trim(),
      bankBin: '',
      bankName: '',
      bankAccount: '',
      accountHolder: '',
      active: true
    });
  }

  return { success: true, data: list };
}
