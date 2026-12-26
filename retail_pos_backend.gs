const RETAIL_POS_SCHEMA_VERSION_ = 1;
const RETAIL_POS_ALLOWED_ROLES_ = [
  'admin', 'superadmin', 'manager', 'storemanager', 'store_manager',
  'cashier', 'pos', 'retail', 'staff', 'employee'
];
const RETAIL_POS_SHEETS_ = {
  branches: {
    name: 'RetailPOSBranches',
    headers: ['Branch', 'Warehouse', 'PriceRegion', 'Enabled', 'AllowedRegisters']
  },
  sales: {
    name: 'RetailPOSSales',
    headers: [
      'SchemaVersion', 'SaleId', 'BusinessDate', 'Timestamp', 'Branch', 'Warehouse',
      'Register', 'Cashier', 'CustomerName', 'Status', 'Subtotal', 'Discount',
      'Tax', 'GrandTotal', 'PaymentStatus', 'PaymentMethod', 'IdempotencyKey',
      'RequestHash', 'VatRequestJson', 'VatRequestStatus', 'RecoveryMessage',
      'PromotionId', 'VoucherCode', 'PromotionName', 'DiscountCurrency',
      'PromotionDiscount', 'CustomerCode', 'CurrencyCode'
    ]
  },
  returns: {
    name: 'RetailPOSReturns',
    headers: [
      'SchemaVersion', 'ReturnId', 'SaleId', 'ReturnDate', 'Branch', 'CustomerCode',
      'CurrencyCode', 'Reason', 'RefundTotal', 'Status', 'IdempotencyKey',
      'RequestHash', 'CreatedBy', 'CreatedAt', 'RefundMethod', 'RefundReference',
      'CompletedBy', 'CompletedAt', 'RejectionReason', 'RecoveryMessage'
    ]
  },
  returnLines: {
    name: 'RetailPOSReturnLines',
    headers: [
      'SchemaVersion', 'ReturnId', 'SaleId', 'SaleLineId', 'Sku', 'Name', 'Unit',
      'OriginalQuantity', 'ReturnedQuantity', 'CurrencyCode', 'RefundAmount', 'Restockable'
    ]
  },
  lines: {
    name: 'RetailPOSSaleLines',
    headers: [
      'SchemaVersion', 'SaleId', 'LineId', 'Sku', 'Name', 'Unit', 'Quantity',
      'UnitPrice', 'LineDiscount', 'BillDiscount', 'TaxRuleId', 'TaxRate',
      'TaxableAmount', 'VatAmount', 'GrossAmount', 'MarketingType',
      'MarketingCampaignId', 'ListUnitPrice', 'PromotionDiscount',
      'MarketingCampaignName'
    ]
  },
  payments: {
    name: 'RetailPOSPayments',
    headers: [
      'SchemaVersion', 'PaymentId', 'SaleId', 'Method', 'AmountDue',
      'AmountReceived', 'Change', 'Status', 'RecordedBy', 'RecordedAt', 'Reference'
    ]
  },
  taxRates: {
    name: 'RetailPOSTaxRates',
    headers: [
      'SchemaVersion', 'RuleId', 'Sku', 'RatePercent', 'EffectiveFrom',
      'EffectiveToExclusive', 'TaxCategory', 'LegalBasis', 'Active',
      'CreatedBy', 'CreatedAt'
    ]
  },
  audit: {
    name: 'ErpAuditLog',
    headers: [
      'SchemaVersion', 'EventId', 'Timestamp', 'Actor', 'Branch', 'Action',
      'EntityType', 'EntityId', 'Summary'
    ]
  },
  warehouse: {
    name: 'WarehouseLog',
    headers: [
      'Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity',
      'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Nhà Cung Cấp'
    ]
  }
};

function retailPosResult_(success, code, message, data) {
  var result = { success: success, code: code, message: message };
  if (success && data !== undefined) result.data = data;
  return result;
}

function retailPosFailureDetails_(code, message, data) {
  return { success: false, code: code, message: message, data: data };
}

function retailPosActor_(token, adminOnly) {
  var resolved = getPurchaseActor_(token, adminOnly
    ? ['admin', 'superadmin']
    : RETAIL_POS_ALLOWED_ROLES_);
  if (resolved.error) throw resolved.error;
  return resolved.actor;
}

function retailPosResolveCustomer_(spreadsheet, payload) {
  var requestedCode = String(payload && payload.customerCode || '').trim();
  if (!requestedCode || requestedCode.toUpperCase() === 'GC') {
    return {
      code: '',
      name: String(payload && payload.customerName || 'Khách lẻ').trim().substring(0, 200) || 'Khách lẻ'
    };
  }
  if (requestedCode.length > 80) {
    throw new Error('INVALID_CUSTOMER_CODE: Mã khách hàng không hợp lệ.');
  }
  var sheet = spreadsheet.getSheetByName('Partners');
  if (!sheet || sheet.getLastRow() < 2) {
    throw new Error('CUSTOMER_NOT_FOUND: Không tìm thấy khách hàng trong danh mục đối tác.');
  }
  var lastColumn = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
    return String(value || '').trim();
  });
  var codeIndex = headers.indexOf('PartnerCode');
  var nameIndex = headers.indexOf('PartnerName');
  var typeIndex = headers.indexOf('PartnerType');
  var statusIndex = headers.indexOf('Status');
  if (codeIndex < 0 || nameIndex < 0) {
    throw new Error('CUSTOMER_SCHEMA_MISMATCH: Bảng Partners thiếu mã hoặc tên khách hàng.');
  }
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastColumn).getValues();
  var match = null;
  var matchingCodeCount = 0;
  rows.forEach(function(row) {
    if (String(row[codeIndex] || '').trim().toLowerCase() !== requestedCode.toLowerCase()) return;
    matchingCodeCount++;
    if (!match) {
      match = {
        code: String(row[codeIndex]).trim(),
        name: String(row[nameIndex] || '').trim(),
        type: typeIndex >= 0 ? String(row[typeIndex] || 'KHACH_HANG').trim().toUpperCase() : 'KHACH_HANG',
        status: statusIndex >= 0 ? String(row[statusIndex] || 'ACTIVE').trim().toUpperCase() : 'ACTIVE'
      };
    }
  });
  if (matchingCodeCount > 1) {
    throw new Error('DUPLICATE_CUSTOMER_CODE: Mã khách hàng bị trùng trong danh mục đối tác.');
  }
  if (!match || !match.name || match.status !== 'ACTIVE' || !['KHACH_HANG', 'CA_HAI'].includes(match.type)) {
    throw new Error('CUSTOMER_NOT_FOUND: Khách hàng không tồn tại, không hoạt động hoặc không phải loại khách hàng.');
  }
  delete match.type;
  delete match.status;
  return match;
}

function retailPosGetSpreadsheet_() {
  return getPurchaseSpreadsheet_();
}

function retailPosCurrencyCode_() {
  var config = typeof getSystemConfig === 'function' ? getSystemConfig() || {} : {};
  var currencyCode = typeof taxResolveFunctionalCurrency_ === 'function'
    ? taxResolveFunctionalCurrency_(config.country, config)
    : String(config.functionalCurrency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new Error('CURRENCY_NOT_CONFIGURED: Cần cấu hình tiền chức năng ISO 4217 trước khi giao dịch POS.');
  }
  return currencyCode;
}

function retailPosEnsureSheet_(spreadsheet, key, createMissing) {
  var definition = RETAIL_POS_SHEETS_[key];
  var sheet = spreadsheet.getSheetByName(definition.name);
  if (!sheet && createMissing) {
    sheet = spreadsheet.insertSheet(definition.name);
    sheet.appendRow(definition.headers);
  }
  if (!sheet) throw new Error('SCHEMA_MISMATCH:' + definition.name + ' chưa được khởi tạo.');
  if (sheet.getLastRow() === 0) {
    if (!createMissing) throw new Error('SCHEMA_MISMATCH:' + definition.name + ' thiếu tiêu đề.');
    sheet.appendRow(definition.headers);
  }
  if (sheet.getLastColumn() < definition.headers.length) {
    if (key !== 'sales' && key !== 'lines') throw new Error('SCHEMA_MISMATCH:' + definition.name + ' thiếu cột bắt buộc.');
    var existingColumns = sheet.getLastColumn();
    if (existingColumns > 0) {
      var existingHeaders = sheet.getRange(1, 1, 1, existingColumns).getValues()[0];
      for (var existingIndex = 0; existingIndex < existingColumns; existingIndex++) {
        if (String(existingHeaders[existingIndex] || '').trim() !== definition.headers[existingIndex]) {
          throw new Error('SCHEMA_MISMATCH:' + definition.name + ' có tiêu đề không khớp tại cột ' + (existingIndex + 1) + '.');
        }
      }
    }
    sheet.getRange(1, existingColumns + 1, 1, definition.headers.length - existingColumns)
      .setValues([definition.headers.slice(existingColumns)]);
  }
  var actual = sheet.getRange(1, 1, 1, definition.headers.length).getValues()[0];
  for (var i = 0; i < definition.headers.length; i++) {
    if (String(actual[i] || '').trim() !== definition.headers[i]) {
      throw new Error('SCHEMA_MISMATCH:' + definition.name + ' có tiêu đề không khớp tại cột ' + (i + 1) + '.');
    }
  }
  return sheet;
}

function setupRetailPosSheets(token) {
  try {
    retailPosActor_(token, true);
    var spreadsheet = retailPosGetSpreadsheet_();
    Object.keys(RETAIL_POS_SHEETS_).forEach(function(key) {
      retailPosEnsureSheet_(spreadsheet, key, true);
    });
    return retailPosResult_(true, 'OK', 'Đã kiểm tra cấu trúc dữ liệu POS.');
  } catch (error) {
    if (error && error.success === false) return error;
    console.error('setupRetailPosSheets failed: ' + String(error && error.message || error));
    return retailPosResult_(false, 'SETUP_FAILED', String(error && error.message || error));
  }
}

function retailPosAllowedPriceRegions_() {
  var allowed = ['HN', 'HCM'];
  try {
    if (typeof getSystemConfig === 'function') {
      var sysCfg = getSystemConfig();
      var raw = sysCfg && sysCfg.priceRegions;
      var parsed = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? JSON.parse(raw) : null);
      if (Array.isArray(parsed)) {
        parsed.forEach(function(item) {
          var code = String((item && (item.code || item.id)) || item || '').trim().toUpperCase();
          if (code && allowed.indexOf(code) === -1) allowed.push(code);
        });
      }
    }
  } catch (e) {}
  return allowed;
}

function retailPosWithScopedLock_(scope, spreadsheet, subKey, callback) {
  if (typeof quickappWithScopedLock_ === 'function') {
    return quickappWithScopedLock_(scope, { spreadsheet: spreadsheet, subKey: subKey, timeoutMs: 10000 }, callback);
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
    if (acquired && lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release retail POS configuration lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function saveRetailPosBranchConfig(payload, token) {
  try {
    var actor = retailPosActor_(token, true);
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_REQUEST: Dữ liệu chi nhánh không hợp lệ.');
    var branch = String(payload.branch || '').trim().toUpperCase();
    var warehouse = String(payload.warehouse || '').trim().toUpperCase();
    var priceRegion = String(payload.priceRegion || '').trim().toUpperCase();
    var registers = Array.isArray(payload.registers)
      ? payload.registers.map(function(value) { return String(value || '').trim(); }).filter(Boolean)
      : [];
    var allowedRegions = retailPosAllowedPriceRegions_();
    if (!/^[A-Z0-9_-]{2,30}$/.test(branch) || !warehouse ||
        !allowedRegions.includes(priceRegion) || !registers.length ||
        registers.length > 50 || registers.some(function(value) { return value.length > 80; })) {
      throw new Error('INVALID_BRANCH_CONFIGURATION: Cần mã chi nhánh, kho, vùng giá hợp lệ (' + allowedRegions.join('/') + ') và ít nhất một quầy POS.');
    }
    var uniqueRegisters = {};
    registers.forEach(function(value) { uniqueRegisters[value.toLowerCase()] = value; });
    registers = Object.keys(uniqueRegisters).map(function(key) { return uniqueRegisters[key]; });

    var spreadsheet = retailPosGetSpreadsheet_();
    var sheet = retailPosEnsureSheet_(spreadsheet, 'branches', false);
    return retailPosWithScopedLock_('RETAIL_POS_BRANCH_CONFIG', spreadsheet, branch, function() {
      var rows = sheet.getDataRange().getValues();
      var matches = [];
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim().toUpperCase() === branch) matches.push(i + 1);
      }
      if (matches.length > 1) throw new Error('BRANCH_CONFIGURATION: Có nhiều cấu hình trùng chi nhánh; cần đối soát trước khi lưu.');
      var config = [branch, warehouse, priceRegion, payload.enabled !== false, registers.join(',')];
      if (matches.length === 1) {
        sheet.getRange(matches[0], 1, 1, config.length).setValues([config]);
      } else {
        sheet.appendRow(config);
      }
      var audit = retailPosEnsureSheet_(spreadsheet, 'audit', false);
      audit.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), new Date(), actor.username, branch,
        'POS_BRANCH_CONFIGURED', 'RetailPOSBranch', branch, 'POS branch, warehouse, price region and registers configured'
      ]);
      return retailPosResult_(true, 'OK', 'Đã lưu cấu hình chi nhánh POS.');
    });
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'BRANCH_CONFIG_FAILED';
    console.error('saveRetailPosBranchConfig failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể lưu cấu hình chi nhánh POS.');
  }
}

function retailPosTimeZone_() {
  return (typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC'));
}

function retailPosNormalizeDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, retailPosTimeZone_(), 'yyyy-MM-dd');
  }
  var text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function retailPosAutoResolveBranchFromWarehouseConfig_(branch, branchSheet) {
  var code = String(branch || '').trim().toUpperCase();
  if (!code || code === 'ALL') return null;
  var ss = branchSheet && typeof branchSheet.getParent === 'function'
    ? branchSheet.getParent()
    : (typeof retailPosGetSpreadsheet_ === 'function' ? retailPosGetSpreadsheet_() : null);
  if (!ss || typeof ss.getSheetByName !== 'function') return null;
  var cfgSheet = ss.getSheetByName('Config_Warehouse');
  if (!cfgSheet || cfgSheet.getLastRow() < 2) return null;

  var rows = cfgSheet.getDataRange().getValues();
  var headers = rows[0].map(function(v) {
    return String(v || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  });
  var deptIdx = headers.indexOf('DEPT');
  if (deptIdx < 0) deptIdx = headers.indexOf('STORECODE');
  if (deptIdx < 0) deptIdx = 0;
  var whIdx = headers.indexOf('WAREHOUSE');
  var nameIdx = headers.indexOf('STORENAME');
  if (nameIdx < 0) nameIdx = headers.indexOf('NAME');
  var regionIdx = headers.indexOf('PRICEREGION');
  if (regionIdx < 0) regionIdx = headers.indexOf('REGION');

  var found = null;
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    var dept = String(row[deptIdx] || '').trim().toUpperCase();
    var wh = whIdx >= 0 ? String(row[whIdx] || '').trim().toUpperCase() : '';
    if (dept === code || (wh && wh === code)) {
      found = row;
      break;
    }
  }
  if (!found) return null;

  var warehouse = (whIdx >= 0 && String(found[whIdx] || '').trim())
    ? String(found[whIdx]).trim().toUpperCase()
    : code;
  var allowedRegions = retailPosAllowedPriceRegions_();
  var rawRegion = regionIdx >= 0 ? String(found[regionIdx] || '').trim().toUpperCase() : '';
  var region = allowedRegions.includes(rawRegion) ? rawRegion : '';
  if (!region) {
    var hint = (code + ' ' + warehouse + ' ' + (nameIdx >= 0 ? String(found[nameIdx] || '') : '')).toUpperCase();
    if ((hint.indexOf('HANOI') !== -1 || hint.indexOf('HA NOI') !== -1 || hint.indexOf('HN') !== -1 || hint.indexOf('XUAN DIEU') !== -1 || hint.indexOf('SYRENA') !== -1) && allowedRegions.includes('HN')) {
      region = 'HN';
    } else if (allowedRegions.includes('HCM')) {
      region = 'HCM';
    } else {
      region = allowedRegions[0] || 'HCM';
    }
  }
  var defaultRegisters = ['Quầy 01', 'Quầy 02', 'POS-01', 'POS-02', 'REG-01'];
  try {
    if (branchSheet && typeof branchSheet.appendRow === 'function') {
      branchSheet.appendRow([code, warehouse, region, true, defaultRegisters.join(',')]);
    }
  } catch (appendErr) {}
  return {
    branch: code,
    warehouse: warehouse,
    priceRegion: region,
    registers: defaultRegisters.map(function(v) { return v.toLowerCase(); })
  };
}

function retailPosGetBranchConfig_(branch, sheet) {
  var data = sheet.getDataRange().getValues();
  var matches = [];
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').trim().toUpperCase() === branch) matches.push(data[i]);
  }
  if (matches.length === 0) {
    var autoResolved = retailPosAutoResolveBranchFromWarehouseConfig_(branch, sheet);
    if (autoResolved) return autoResolved;
  }
  if (matches.length !== 1) throw new Error('BRANCH_CONFIGURATION: Chi nhánh POS chưa được cấu hình duy nhất.');
  var row = matches[0];
  var enabled = String(row[3]).trim().toLowerCase();
  if (!['true', '1', 'yes', 'active', 'enabled', 'đang sử dụng'].includes(enabled)) {
    throw new Error('BRANCH_DISABLED: Chi nhánh POS chưa được kích hoạt.');
  }
  var region = String(row[2] || '').trim().toUpperCase();
  var allowedRegions = retailPosAllowedPriceRegions_();
  if (!allowedRegions.includes(region) || !String(row[1] || '').trim()) {
    throw new Error('BRANCH_CONFIGURATION: Thiếu kho hoặc vùng giá hợp lệ.');
  }
  var registers = String(row[4] || '').split(/[,;|]/).map(function(value) {
    return value.trim().toLowerCase();
  }).filter(Boolean);
  if (!registers.length) throw new Error('BRANCH_CONFIGURATION: Chưa cấu hình quầy POS được phép.');
  return { branch: branch, warehouse: String(row[1]).trim(), priceRegion: region, registers: registers };
}

function retailPosValidateRegister_(register, branchConfig) {
  if (!register || register.length > 80 || branchConfig.registers.indexOf(register.toLowerCase()) === -1) {
    throw new Error('REGISTER_FORBIDDEN: Quầy POS không được cấu hình cho chi nhánh này.');
  }
}

function retailPosParsePriceNumber_(rawValue) {
  if (typeof rawValue === 'number') return rawValue;
  var text = String(rawValue || '').trim();
  if (!text) return 0;
  // Hỗ trợ định dạng số Việt Nam (VD: "85.000" hoặc "1.250.000 đ") và quốc tế ("85,000")
  if (/^\d{1,3}(?:\.\d{3})+(?:\s*[^\d]*)?$/.test(text)) {
    text = text.replace(/\./g, '');
  }
  return Number(text.replace(/[^\d.-]/g, ''));
}

function retailPosLookupProductFast_(sku, branchConfig, masterSheetRef, fallbackValuesRef) {
  var sheet = masterSheetRef && masterSheetRef.sheet ? masterSheetRef.sheet : null;
  if (!sheet) {
    sheet = typeof getMasterDataSheet_ === 'function'
      ? getMasterDataSheet_()
      : retailPosGetSpreadsheet_().getSheetByName('MasterData');
    if (!sheet || sheet.getLastRow() < 2) {
      throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
    }
    if (masterSheetRef) masterSheetRef.sheet = sheet;
  }

  // Fast path trên Google Sheets thật: dùng TextFinder chỉ đọc đúng dòng khớp SKU (~100ms thay vì đọc 20.000 dòng mất 15s)
  if (typeof sheet.getLastColumn === 'function' && typeof sheet.getRange === 'function') {
    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow >= 2 && lastCol >= 2) {
      if (!masterSheetRef.headers) {
        masterSheetRef.headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
        var lowerH = masterSheetRef.headers.map(function(v) { return String(v || '').trim().toLowerCase(); });
        masterSheetRef.codeIdx = lowerH.findIndex(function(v) {
          return ['product id', 'item number', 'item code', 'mã hàng', 'mã sp', 'sku', 'code'].includes(v);
        });
      }
      if (masterSheetRef.codeIdx >= 0) {
        var colRange = sheet.getRange(2, masterSheetRef.codeIdx + 1, lastRow - 1, 1);
        if (colRange && typeof colRange.createTextFinder === 'function') {
          var foundRanges = colRange.createTextFinder(sku).matchCase(false).findAll();
          if (Array.isArray(foundRanges) && foundRanges.length > 0 && foundRanges.length <= 10) {
            var matchedRows = [masterSheetRef.headers];
            var seenRows = {};
            for (var f = 0; f < foundRanges.length; f++) {
              var rNum = foundRanges[f].getRow();
              if (seenRows[rNum]) continue;
              seenRows[rNum] = true;
              matchedRows.push(sheet.getRange(rNum, 1, 1, lastCol).getValues()[0]);
            }
            return retailPosFindProduct_(sku, branchConfig, matchedRows);
          }
          // Nếu TextFinder trả về rỗng, báo không tìm thấy ngay (tránh đọc toàn bộ 20.000 dòng)
          if (Array.isArray(foundRanges) && foundRanges.length === 0) {
            throw new Error('PRODUCT_NOT_FOUND: Mã hàng không tồn tại hoặc bị trùng: ' + sku);
          }
        }
      }
    }
  }

  // Fallback tương thích cho môi trường mock test không có TextFinder
  if (!fallbackValuesRef.values) {
    fallbackValuesRef.values = sheet.getDataRange().getValues();
  }
  return retailPosFindProduct_(sku, branchConfig, fallbackValuesRef.values);
}

function retailPosFindProduct_(sku, branchConfig, preloadedValues) {
  var values = preloadedValues;
  if (!values) {
    var sheet = typeof getMasterDataSheet_ === 'function'
      ? getMasterDataSheet_()
      : retailPosGetSpreadsheet_().getSheetByName('MasterData');
    if (!sheet || sheet.getLastRow() < 2) throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
    values = sheet.getDataRange().getValues();
  }
  if (!values || values.length < 2) throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
  var headers = values[0].map(function(value) { return String(value || '').trim(); });
  var lower = headers.map(function(value) { return value.toLowerCase(); });
  var codeIdx = lower.findIndex(function(value) {
    return ['product id', 'item number', 'item code', 'mã hàng', 'mã sp', 'sku', 'code'].includes(value);
  });
  var nameIdx = lower.findIndex(function(value) {
    return value.includes('product name') || value.includes('item name') ||
      value.includes('tên hàng') || value.includes('tên sp');
  });
  var unitIdx = lower.findIndex(function(value) {
    return value === 'unit' || value.includes('inventory unit') || value.includes('đvt');
  });
  var categoryIdx = lower.findIndex(function(value) {
    return value === 'category' || value.includes('product category') ||
      value.includes('item category') || value.includes('nhóm hàng') || value.includes('danh mục');
  });
  var statusIdx = lower.findIndex(function(value) {
    return value.includes('purchasing status') || value === 'status';
  });
  var priceIdx = -1;
  try {
    var ssForMap = typeof getMasterSpreadsheet === 'function' ? getMasterSpreadsheet() : retailPosGetSpreadsheet_();
    var mapSheet = ssForMap ? ssForMap.getSheetByName('Config_ColumnMapping') : null;
    if (mapSheet) {
      var mapRows = mapSheet.getDataRange().getValues();
      var colMap = {};
      for (var m = 0; m < mapRows.length; m++) {
        if (mapRows[m][0] && mapRows[m][1]) colMap[String(mapRows[m][0]).trim()] = String(mapRows[m][1]).trim();
      }
      var targetHeader = colMap['price_' + branchConfig.priceRegion] ||
        (branchConfig.priceRegion === 'HN' ? colMap['pHN'] : (branchConfig.priceRegion === 'HCM' ? colMap['pHCM'] : ''));
      if (targetHeader) {
        priceIdx = headers.indexOf(targetHeader);
      }
    }
  } catch (eMap) {}
  if (priceIdx < 0) {
    var regLow = String(branchConfig.priceRegion || '').toLowerCase();
    priceIdx = lower.findIndex(function(value) {
      var hasRegion = branchConfig.priceRegion === 'HN'
        ? (value.includes('hanoi') || value.includes('hn'))
        : (branchConfig.priceRegion === 'HCM'
          ? (value.includes('hcm') || value.includes('saigon') || value.includes('hồ chí minh'))
          : (regLow && value.includes(regLow)));
      return hasRegion &&
        value.includes('price') && !value.includes('exclude') &&
        !value.includes('currency') && !value.includes('unit');
    });
  }
  if (codeIdx < 0 || nameIdx < 0 || unitIdx < 0 || priceIdx < 0) {
    throw new Error('PRODUCT_SCHEMA: Danh mục thiếu mã hàng, tên, đơn vị hoặc cột giá ' + branchConfig.priceRegion + '.');
  }
  var matches = [];
  for (var i = 1; i < values.length; i++) {
    var productCode = String(values[i][codeIdx] || '').trim().replace(/^MS\s+D365\s+FO\s+/i, '').toUpperCase();
    if (productCode !== sku) continue;
    var status = statusIdx < 0 ? '' : String(values[i][statusIdx] || '').trim().toLowerCase();
    if (['discontinued', 'canceled', 'cancelled', 'ngừng kinh doanh', 'đã hủy'].includes(status)) continue;
    matches.push(values[i]);
  }
  if (matches.length !== 1) throw new Error('PRODUCT_NOT_FOUND: Mã hàng không tồn tại hoặc bị trùng: ' + sku);
  var price = retailPosParsePriceNumber_(matches[0][priceIdx]);
  // Fallback sang cột giá bán vùng còn lại nếu sản phẩm chỉ khai báo giá 1 vùng (tránh báo thiếu giá sai)
  if (!isFinite(price) || price <= 0) {
    for (var pIdx = 0; pIdx < lower.length; pIdx++) {
      if (pIdx === priceIdx) continue;
      var hLow = lower[pIdx];
      if (hLow.includes('price') && !hLow.includes('exclude') && !hLow.includes('currency') &&
          !hLow.includes('unit') && !hLow.includes('cost') && !hLow.includes('purchase') && !hLow.includes('buy')) {
        var altPrice = retailPosParsePriceNumber_(matches[0][pIdx]);
        if (isFinite(altPrice) && altPrice > 0 && Math.floor(altPrice) === altPrice) {
          price = altPrice;
          break;
        }
      }
    }
  }
  if (!isFinite(price) || price < 0 || Math.floor(price) !== price) {
    throw new Error('PRODUCT_PRICE: Giá bán chưa hợp lệ cho mã hàng ' + sku + '.');
  }
  var name = String(matches[0][nameIdx] || '').trim();
  var unit = String(matches[0][unitIdx] || '').trim() || 'PCS';
  if (!name || !unit || price === 0) throw new Error('PRODUCT_CONFIGURATION: Thiếu tên, đơn vị hoặc giá bán cho mã hàng ' + sku + '.');
  return {
    sku: sku,
    name: name,
    unit: unit,
    price: price,
    category: categoryIdx >= 0 ? String(matches[0][categoryIdx] || '').trim() : ''
  };
}

function retailPosFindTaxRule_(sku, businessDate, sheet, preloadedRows) {
  var rows = preloadedRows || sheet.getDataRange().getValues();
  var matches = [];
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    if (String(row[2] || '').trim().toUpperCase() !== sku) continue;
    var active = String(row[8]).trim().toLowerCase();
    if (!['true', '1', 'yes', 'active', 'enabled'].includes(active)) continue;
    var from = retailPosNormalizeDate_(row[4]);
    var to = row[5] ? retailPosNormalizeDate_(row[5]) : '';
    if (!from || (row[5] && !to)) throw new Error('TAX_CONFIGURATION: Ngày hiệu lực không hợp lệ cho ' + sku + '.');
    if (from <= businessDate && (!to || businessDate < to)) matches.push(row);
  }
  if (matches.length !== 1) {
    throw new Error(matches.length
      ? 'TAX_OVERLAP: Có nhiều mức thuế hiệu lực cho mã hàng ' + sku + '.'
      : 'TAX_RATE_MISSING: Chưa có mức thuế hiệu lực cho mã hàng ' + sku + ' tại ngày bán.');
  }
  var rate = Number(matches[0][3]);
  if (!isFinite(rate) || rate < 0 || rate > 100) throw new Error('TAX_CONFIGURATION: Thuế suất không hợp lệ cho ' + sku + '.');
  return {
    id: String(matches[0][1]),
    rate: rate / 100
  };
}

function retailPosQuantity_(value) {
  var number = Number(value);
  if (!isFinite(number) || number <= 0 || Math.round(number * 1000) !== number * 1000) {
    throw new Error('INVALID_QUANTITY: Số lượng phải lớn hơn 0 và tối đa 3 chữ số thập phân.');
  }
  return number;
}

function retailPosCalculateLines_(items, billDiscount, businessDate, branchConfig, taxSheet, actor, promotion, spreadsheet, now) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new Error('INVALID_LINES: Đơn hàng phải có từ 1 đến 100 dòng hàng.');
  }
  spreadsheet = spreadsheet || retailPosGetSpreadsheet_();
  now = now || new Date();
  var flashSales = retailPosApplicableFlashSales_(spreadsheet, actor, branchConfig.branch || '', items, now);
  var hasFlashSale = Object.keys(flashSales).length > 0;
  var hasManualLineDiscount = items.some(function(item) {
    return Number(item && item.discountAmount || 0) > 0;
  });
  if (hasFlashSale && (promotion || Number(billDiscount || 0) > 0 || hasManualLineDiscount)) {
    throw new Error('PROMOTION_STACKING_FORBIDDEN: Flash Sale không được cộng với voucher hoặc chiết khấu thủ công.');
  }
  var mayDiscount = ['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'].includes(actor.role);
  var lines = [];
  var subtotal = 0;
  var lineDiscountTotal = 0;
  var flashSaleDiscountTotal = 0;
  var giftPromotionDiscountTotal = 0;
  var masterSheetRef = {};
  var masterValuesRef = { values: null };
  var taxRows = null;
  items.forEach(function(input) {
    var sku = String(input && input.sku || '').trim().toUpperCase();
    if (!sku || sku.length > 80) throw new Error('INVALID_SKU: Mã hàng không hợp lệ.');
    var product = retailPosLookupProductFast_(sku, branchConfig, masterSheetRef, masterValuesRef);
    var quantity = retailPosQuantity_(input.quantity);
    var grossBeforeDiscount = Math.round(product.price * quantity);
    var flashSale = flashSales[sku] || null;
    if (flashSale && Number(flashSale.flashPrice) >= product.price) {
      throw new Error('INVALID_FLASH_SALE_PRICE: Giá Flash Sale phải thấp hơn giá niêm yết tại chi nhánh ' + branchConfig.branch + '.');
    }
    var discount = Number(input.discountAmount || 0);
    if (!isFinite(discount) || discount < 0 || Math.floor(discount) !== discount || discount > grossBeforeDiscount) {
      throw new Error('INVALID_DISCOUNT: Chiết khấu dòng không hợp lệ.');
    }
    if (flashSale && discount > 0) {
      throw new Error('PROMOTION_STACKING_FORBIDDEN: Flash Sale không được cộng với chiết khấu dòng.');
    }
    if (promotion && discount > 0) {
      throw new Error('PROMOTION_STACKING_FORBIDDEN: Hãy bỏ chiết khấu dòng trước khi áp dụng voucher.');
    }
    if (discount > 0 && !mayDiscount) throw new Error('FORBIDDEN_DISCOUNT: Vai trò hiện tại không được áp dụng chiết khấu.');
    var promotionDiscount = flashSale
      ? Math.round((product.price - Number(flashSale.flashPrice)) * quantity)
      : 0;
    var lineDiscount = discount + promotionDiscount;
    if (!taxRows) taxRows = taxSheet.getDataRange().getValues();
    var taxRule = retailPosFindTaxRule_(sku, businessDate, taxSheet, taxRows);
    lines.push({
      sku: sku,
      name: product.name,
      category: product.category,
      unit: product.unit,
      quantity: quantity,
      unitPrice: product.price,
      lineDiscount: lineDiscount,
      grossBeforeBillDiscount: grossBeforeDiscount - lineDiscount,
      billDiscount: 0,
      taxRuleId: taxRule.id,
      taxRate: taxRule.rate,
      marketingType: flashSale ? 'FLASH_SALE' : '',
      marketingCampaignId: flashSale ? flashSale.campaignId : '',
      marketingCampaignName: flashSale ? flashSale.name : '',
      listUnitPrice: product.price,
      promotionDiscount: promotionDiscount,
      flashSale: flashSale ? {
        campaignId: flashSale.campaignId,
        name: flashSale.name,
        flashPrice: Number(flashSale.flashPrice),
        currencyCode: flashSale.currencyCode
      } : null
    });
    subtotal += grossBeforeDiscount;
    lineDiscountTotal += lineDiscount;
    flashSaleDiscountTotal += promotionDiscount;
  });
  var giftOffer = retailPosApplicableGift_(
    spreadsheet, actor, branchConfig.branch || '', lines, now, retailPosCurrencyCode_()
  );
  if (giftOffer) {
    var hasManualLineDiscount = items.some(function(item) {
      return Number(item && item.discountAmount || 0) > 0;
    });
    if (promotion || Number(billDiscount || 0) > 0 || hasManualLineDiscount || flashSaleDiscountTotal > 0) {
      throw new Error('PROMOTION_STACKING_FORBIDDEN: Quà tặng không được cộng với voucher, Flash Sale hoặc chiết khấu thủ công.');
    }
    var giftProduct = retailPosLookupProductFast_(giftOffer.giftSku, branchConfig, masterSheetRef, masterValuesRef);
    if (!taxRows) taxRows = taxSheet.getDataRange().getValues();
    var giftTaxRule = retailPosFindTaxRule_(giftOffer.giftSku, businessDate, taxSheet, taxRows);
    var giftValue = Math.round(giftProduct.price * giftOffer.quantity);
    lines.push({
      sku: giftProduct.sku,
      name: giftProduct.name,
      category: giftProduct.category,
      unit: giftProduct.unit,
      quantity: giftOffer.quantity,
      unitPrice: giftProduct.price,
      lineDiscount: giftValue,
      grossBeforeBillDiscount: 0,
      billDiscount: 0,
      taxRuleId: giftTaxRule.id,
      taxRate: giftTaxRule.rate,
      marketingType: 'GIFT',
      marketingCampaignId: giftOffer.campaignId,
      marketingCampaignName: giftOffer.name,
      listUnitPrice: giftProduct.price,
      promotionDiscount: giftValue,
      flashSale: null,
      giftOffer: {
        campaignId: giftOffer.campaignId,
        name: giftOffer.name,
        quantity: giftOffer.quantity,
        currencyCode: giftOffer.currencyCode
      }
    });
    subtotal += giftValue;
    lineDiscountTotal += giftValue;
    giftPromotionDiscountTotal += giftValue;
  }
  var maxBillDiscount = subtotal - lineDiscountTotal;
  billDiscount = Number(billDiscount || 0);
  var discountLines = lines;
  var eligibleSubtotal = maxBillDiscount;
  if (promotion) {
    if (billDiscount > 0) {
      throw new Error('PROMOTION_STACKING_FORBIDDEN: Không được cộng chiết khấu thủ công với chiến dịch/voucher.');
    }
    var campaignCategory = String(promotion.category || 'ALL').trim().toLowerCase();
    discountLines = campaignCategory === 'all'
      ? lines
      : lines.filter(function(line) {
        return String(line.category || '').trim().toLowerCase() === campaignCategory;
      });
    if (!discountLines.length) {
      throw new Error('PROMOTION_CATEGORY_MISMATCH: Giỏ hàng không có mặt hàng thuộc danh mục áp dụng.');
    }
    eligibleSubtotal = discountLines.reduce(function(sum, line) {
      return sum + line.grossBeforeBillDiscount;
    }, 0);
    if (eligibleSubtotal < promotion.minOrder) {
      throw new Error('PROMOTION_MINIMUM_NOT_MET: Giá trị mặt hàng đủ điều kiện chưa đạt mức tối thiểu.');
    }
    billDiscount = promotion.type === 'PERCENT'
      ? Math.round(eligibleSubtotal * promotion.value / 100)
      : Math.round(promotion.value);
    if (promotion.maxCap > 0) billDiscount = Math.min(billDiscount, promotion.maxCap);
    billDiscount = Math.min(billDiscount, eligibleSubtotal);
  }
  if (!isFinite(billDiscount) || billDiscount < 0 || Math.floor(billDiscount) !== billDiscount || billDiscount > maxBillDiscount) {
    throw new Error('INVALID_DISCOUNT: Chiết khấu hóa đơn không hợp lệ.');
  }
  if (billDiscount > 0 && !mayDiscount && !promotion) throw new Error('FORBIDDEN_DISCOUNT: Vai trò hiện tại không được áp dụng chiết khấu.');
  var taxableBase = promotion ? eligibleSubtotal : maxBillDiscount;
  var discountSkuSet = {};
  discountLines.forEach(function(line) { discountSkuSet[line.sku] = true; });
  var discountAllocations = new Array(lines.length).fill(0);
  var allocatedDiscount = 0;
  var allocationRemainders = [];
  if (taxableBase > 0 && billDiscount > 0) {
    lines.forEach(function(line, index) {
      if (promotion && !discountSkuSet[line.sku]) return;
      var exactShare = billDiscount * line.grossBeforeBillDiscount / taxableBase;
      var baseShare = Math.floor(exactShare);
      discountAllocations[index] = baseShare;
      allocatedDiscount += baseShare;
      allocationRemainders.push({ index: index, remainder: exactShare - baseShare });
    });
    allocationRemainders.sort(function(a, b) {
      return b.remainder - a.remainder || a.index - b.index;
    });
    for (var remainderIndex = 0; remainderIndex < billDiscount - allocatedDiscount; remainderIndex++) {
      discountAllocations[allocationRemainders[remainderIndex].index]++;
    }
  }
  var tax = 0;
  lines.forEach(function(line, index) {
    var allocated = discountAllocations[index];
    line.billDiscount = allocated;
    line.grossAmount = line.grossBeforeBillDiscount - allocated;
    line.vatAmount = line.taxRate > 0
      ? Math.round(line.grossAmount * line.taxRate / (1 + line.taxRate))
      : 0;
    line.taxableAmount = line.grossAmount - line.vatAmount;
    tax += line.vatAmount;
  });
  return {
    lines: lines,
    subtotal: subtotal,
    discount: lineDiscountTotal + billDiscount,
    lineDiscounts: lineDiscountTotal,
    billDiscount: billDiscount,
    promotionDiscount: promotion ? billDiscount : flashSaleDiscountTotal,
    flashSaleDiscount: flashSaleDiscountTotal,
    giftPromotionDiscount: giftPromotionDiscountTotal,
    giftOffer: giftOffer,
    promotion: promotion || null,
    tax: tax,
    total: lines.reduce(function(sum, line) { return sum + line.grossAmount; }, 0)
  };
}

function retailPosAvailableStock_(warehouse, sku, sheet) {
  if (sheet.getLastRow() < 2) return 0;
  var rows = sheet.getDataRange().getValues();
  var stock = 0;
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    if (String(row[2] || '').trim().toUpperCase() !== sku ||
        String(row[7] || '').trim().toUpperCase() !== warehouse.toUpperCase()) continue;
    var action = String(row[1] || '').trim().toUpperCase();
    var status = String(row[11] || '').trim().toUpperCase();
    var quantity = Number(row[5]);
    if (!isFinite(quantity) || quantity < 0) continue;
    if (['IMPORT', 'RETURN', 'NHẬP'].includes(action) &&
        ['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].includes(status)) stock += quantity;
    if (['EXPORT', 'XUẤT'].includes(action) &&
        ['DONE', 'COMPLETED', 'HOÀN THÀNH', 'POSTED'].includes(status)) stock -= quantity;
  }
  return stock;
}

function retailPosNormalizeVatRequest_(request) {
  if (request === null || request === undefined) return null;
  if (typeof request !== 'object' || Array.isArray(request)) {
    throw new Error('INVALID_VAT_REQUEST: Thông tin yêu cầu hóa đơn không hợp lệ.');
  }
  var normalized = {
    buyerType: String(request.buyerType || 'INDIVIDUAL').trim().toUpperCase(),
    email: String(request.email || '').trim().substring(0, 254),
    taxCode: String(request.taxCode || '').trim().substring(0, 30),
    idCard: String(request.idCard || '').trim().substring(0, 30),
    buyerName: String(request.buyerName || '').trim().substring(0, 200),
    companyName: String(request.companyName || '').trim().substring(0, 200),
    address: String(request.address || '').trim().substring(0, 500),
    phone: String(request.phone || '').trim().substring(0, 30),
    note: String(request.note || '').trim().substring(0, 500)
  };
  if (!['BUSINESS', 'INDIVIDUAL'].includes(normalized.buyerType) ||
      (normalized.buyerType === 'BUSINESS' && (!normalized.taxCode || !normalized.companyName || !normalized.address)) ||
      (normalized.buyerType === 'INDIVIDUAL' && !normalized.buyerName && !normalized.companyName) ||
      (normalized.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized.email))) {
    throw new Error('INVALID_VAT_REQUEST: Thiếu hoặc sai thông tin người mua yêu cầu hóa đơn.');
  }
  if (normalized.buyerType === 'BUSINESS') normalized.idCard = '';
  return normalized;
}

function retailPosFindIdempotentSale_(salesSheet, actor, branch, key) {
  var values = salesSheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (String(row[16] || '') === key && String(row[4] || '').toUpperCase() === branch &&
        String(row[7] || '').toLowerCase() === actor.username.toLowerCase()) {
      return { row: row, rowNumber: i + 1 };
    }
  }
  return null;
}

function retailPosSerializeRequest_(payload, branch) {
  return JSON.stringify({
    branch: branch,
    register: String(payload.register || '').trim(),
    customerName: String(payload.customerName || '').trim(),
    customerCode: String(payload.customerCode || '').trim().toUpperCase(),
    items: payload.items,
    billDiscount: payload.billDiscount || 0,
    campaignId: String(payload.campaignId || ''),
    voucherCode: String(payload.voucherCode || '').trim().toUpperCase(),
    payment: payload.payment,
    vatRequest: payload.vatRequest || null
  });
}

function retailPosGiftOfferForSale_(spreadsheet, saleId, currencyCode) {
  var sheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.lines.name);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = sheet.getDataRange().getValues();
  var headers = rows[0].map(function(value) { return String(value || '').trim(); });
  var indexes = {
    saleId: headers.indexOf('SaleId'),
    type: headers.indexOf('MarketingType'),
    campaignId: headers.indexOf('MarketingCampaignId'),
    campaignName: headers.indexOf('MarketingCampaignName'),
    sku: headers.indexOf('Sku'),
    quantity: headers.indexOf('Quantity')
  };
  if (Object.keys(indexes).some(function(key) { return indexes[key] < 0; })) return null;
  var gift = null;
  rows.slice(1).forEach(function(row) {
    if (String(row[indexes.saleId] || '').trim() !== saleId ||
        String(row[indexes.type] || '').trim().toUpperCase() !== 'GIFT') return;
    if (!gift) {
      gift = {
        campaignId: String(row[indexes.campaignId] || '').trim(),
        name: String(row[indexes.campaignName] || '').trim(),
        giftSku: String(row[indexes.sku] || '').trim(),
        quantity: 0,
        currencyCode: currencyCode
      };
    }
    gift.quantity += Number(row[indexes.quantity]) || 0;
  });
  return gift;
}

function retailPosBuildQuote_(payload, actor, spreadsheet) {
  var now = new Date();
  var branch = String(payload.branch || actor.store || '').trim().toUpperCase();
  if (!branch || !(actor.isGlobal || actor.allowedStores.indexOf(branch) !== -1)) {
    throw new Error('BRANCH_FORBIDDEN: Không được phép bán tại chi nhánh này.');
  }
  var branchSheet = retailPosEnsureSheet_(spreadsheet, 'branches', false);
  var branchConfig = retailPosGetBranchConfig_(branch, branchSheet);
  var currencyCode = retailPosCurrencyCode_();
  retailPosValidateRegister_(String(payload.register || '').trim(), branchConfig);
  var customer = retailPosResolveCustomer_(spreadsheet, payload);
  var businessDate = Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd');
  var taxSheet = retailPosEnsureSheet_(spreadsheet, 'taxRates', false);
  var warehouseSheet = retailPosEnsureSheet_(spreadsheet, 'warehouse', false);
  var promotion = promotionCampaignValidateForPos_(spreadsheet, actor, payload, payload.items, now);
  var totals = retailPosCalculateLines_(
    payload.items,
    payload.billDiscount,
    businessDate,
    branchConfig,
    taxSheet,
    actor,
    promotion,
    spreadsheet,
    now
  );
  var quantitiesBySku = {};
  totals.lines.forEach(function(line) {
    quantitiesBySku[line.sku] = (quantitiesBySku[line.sku] || 0) + line.quantity;
  });
  Object.keys(quantitiesBySku).forEach(function(sku) {
    if (quantitiesBySku[sku] > retailPosAvailableStock_(branchConfig.warehouse, sku, warehouseSheet)) {
      throw new Error('INSUFFICIENT_STOCK: Tồn khả dụng không đủ cho mã hàng ' + sku + '.');
    }
  });
  return {
    branch: branch,
    businessDate: businessDate,
    totals: totals,
    promotion: promotion,
    customer: customer,
    currencyCode: currencyCode
  };
}

function quoteRetailPosSale(payload, token) {
  var lock;
  try {
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_REQUEST: Dữ liệu giỏ hàng không hợp lệ.');
    var actor = retailPosActor_(token, false);
    var spreadsheet = retailPosGetSpreadsheet_();
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    actor = retailPosActor_(token, false);
    var quote = retailPosBuildQuote_(payload, actor, spreadsheet);
    return retailPosResult_(true, 'OK', 'Đã tính báo giá POS từ dữ liệu máy chủ.', {
      branch: quote.branch,
      businessDate: quote.businessDate,
      currencyCode: quote.currencyCode,
      customerCode: quote.customer.code,
      customerName: quote.customer.name,
      subtotal: quote.totals.subtotal,
      discount: quote.totals.discount,
      lineDiscounts: quote.totals.lineDiscounts,
      billDiscount: quote.totals.billDiscount,
      promotionDiscount: quote.totals.promotionDiscount,
      flashSaleDiscount: quote.totals.flashSaleDiscount,
      giftPromotionDiscount: quote.totals.giftPromotionDiscount,
      giftOffer: quote.totals.giftOffer ? {
        campaignId: quote.totals.giftOffer.campaignId,
        name: quote.totals.giftOffer.name,
        giftSku: quote.totals.giftOffer.giftSku,
        quantity: quote.totals.giftOffer.quantity,
        currencyCode: quote.totals.giftOffer.currencyCode
      } : null,
      tax: quote.totals.tax,
      total: quote.totals.total,
      promotion: quote.promotion ? {
        campaignId: quote.promotion.campaignId,
        code: quote.promotion.code,
        name: quote.promotion.name,
        discountAmount: quote.totals.promotionDiscount,
        currencyCode: quote.promotion.currencyCode
      } : null,
      lines: quote.totals.lines.map(function(line) {
        return {
          sku: line.sku, name: line.name, unit: line.unit, quantity: line.quantity,
          unitPrice: line.unitPrice, appliedUnitPrice: line.flashSale ? line.flashSale.flashPrice : line.unitPrice,
          discount: line.lineDiscount + line.billDiscount,
          promotionDiscount: line.promotionDiscount, marketingType: line.marketingType,
          marketingCampaignId: line.marketingCampaignId,
          marketingCampaignName: line.marketingCampaignName,
          giftOffer: line.giftOffer || null,
          flashSale: line.flashSale,
          taxRate: line.taxRate, vat: line.vatAmount, total: line.grossAmount
        };
      })
    });
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'POS_QUOTE_FAILED';
    console.error('quoteRetailPosSale failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể tính báo giá POS lúc này.');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release POS quote lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function submitRetailPosSale(payload, token) {
  var lock;
  try {
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_REQUEST: Dữ liệu thanh toán không hợp lệ.');
    var actor = retailPosActor_(token, false);
    var branch = String(payload.branch || actor.store || '').trim().toUpperCase();
    var isAllowed = actor.isGlobal || actor.allowedStores.indexOf(branch) !== -1;
    if (!branch || !isAllowed) throw new Error('BRANCH_FORBIDDEN: Không được phép bán tại chi nhánh này.');
    var key = String(payload.idempotencyKey || '').trim();
    if (key.length < 8 || key.length > 128) throw new Error('INVALID_IDEMPOTENCY_KEY: Mã gửi lặp không hợp lệ.');
    var register = String(payload.register || '').trim();
    if (!register || register.length > 80) throw new Error('INVALID_REGISTER: Quầy POS không hợp lệ.');
    var payment = payload.payment || {};
    var method = String(payment.method || '').trim().toUpperCase();
    if (!['CASH', 'BANK_TRANSFER', 'CARD', 'DEPOSIT'].includes(method)) {
      throw new Error('INVALID_PAYMENT_METHOD: Phương thức thanh toán không được hỗ trợ.');
    }

    function confirmRetailPosVatInvoice(payload, token) {
      var lock;
      try {
        var actor = retailPosActor_(token, true);
        if (!payload || typeof payload !== 'object') throw new Error('INVALID_VAT_CONFIRMATION: Thiếu dữ liệu xác nhận hóa đơn điện tử.');
        var saleId = String(payload.saleId || '').trim();
        var invoiceNo = String(payload.invoiceNo || '').trim();
        var serial = String(payload.invoiceSeries || '').trim();
        var providerReference = String(payload.providerReference || '').trim();
        var invoiceDate = retailPosNormalizeDate_(payload.invoiceDate);
        var signedDate = payload.signedDate ? retailPosNormalizeDate_(payload.signedDate) : '';
        var taxRate = String(payload.taxRate || '').trim().toUpperCase();
        var subtotal = Number(payload.subtotal);
        var taxAmount = Number(payload.taxAmount);
        var totalAmount = Number(payload.totalAmount);
        var taxBreakdownJson = '';
        var taxBreakdownJson = '';
        var taxBreakdown = Array.isArray(payload.taxBreakdown) ? payload.taxBreakdown : null;
        var taxBreakdownJson = '';
        if (taxBreakdown && taxBreakdown.length) {
          var breakdownSubtotal = 0;
          var breakdownTax = 0;
          var normalizedBreakdown = [];
          for (var b = 0; b < taxBreakdown.length; b++) {
            var part = taxBreakdown[b];
            var partRate = String(part && part.taxRate || '').trim().toUpperCase();
            var partSubtotal = Number(part && part.subtotal);
            var partTax = Number(part && part.taxAmount);
            if (!['KCT', '0%', '5%', '8%', '10%'].includes(partRate) ||
                !isFinite(partSubtotal) || partSubtotal < 0 ||
                !isFinite(partTax) || partTax < 0) {
              throw new Error('INVALID_VAT_CONFIRMATION: Breakdown thuế suất không hợp lệ.');
            }
            breakdownSubtotal += partSubtotal;
            breakdownTax += partTax;
            normalizedBreakdown.push({ taxRate: partRate, subtotal: partSubtotal, taxAmount: partTax });
          }
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            throw new Error('VAT_CONFIRMATION_MISMATCH: Breakdown thuế không khớp tổng hóa đơn.');
          }
          taxBreakdownJson = JSON.stringify(normalizedBreakdown);
          taxRate = normalizedBreakdown.length === 1 ? normalizedBreakdown[0].taxRate : 'MIXED';
        }
        var taxBreakdown = Array.isArray(payload.taxBreakdown) ? payload.taxBreakdown : null;
        var taxBreakdownJson = '';
        if (taxBreakdown && taxBreakdown.length) {
          var breakdownSubtotal = 0;
          var breakdownTax = 0;
          var normalizedBreakdown = [];
          for (var b = 0; b < taxBreakdown.length; b++) {
            var part = taxBreakdown[b];
            var partRate = String(part && part.taxRate || '').trim().toUpperCase();
            var partSubtotal = Number(part && part.subtotal);
            var partTax = Number(part && part.taxAmount);
            if (!['KCT', '0%', '5%', '8%', '10%'].includes(partRate) ||
                !isFinite(partSubtotal) || partSubtotal < 0 ||
                !isFinite(partTax) || partTax < 0) {
              throw new Error('INVALID_VAT_CONFIRMATION: Breakdown thuế suất không hợp lệ.');
            }
            breakdownSubtotal += partSubtotal;
            breakdownTax += partTax;
            normalizedBreakdown.push({ taxRate: partRate, subtotal: partSubtotal, taxAmount: partTax });
          }
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            throw new Error('VAT_CONFIRMATION_MISMATCH: Breakdown thuế không khớp tổng hóa đơn.');
          }
          taxBreakdownJson = JSON.stringify(normalizedBreakdown);
          taxRate = normalizedBreakdown.length === 1 ? normalizedBreakdown[0].taxRate : 'MIXED';
        }
        var taxBreakdown = Array.isArray(payload.taxBreakdown) ? payload.taxBreakdown : null;
        var taxBreakdownJson = '';
        if (taxBreakdown && taxBreakdown.length) {
          var breakdownSubtotal = 0;
          var breakdownTax = 0;
          var normalizedBreakdown = [];
          for (var b = 0; b < taxBreakdown.length; b++) {
            var part = taxBreakdown[b];
            var partRate = String(part && part.taxRate || '').trim().toUpperCase();
            var partSubtotal = Number(part && part.subtotal);
            var partTax = Number(part && part.taxAmount);
            if (!['KCT', '0%', '5%', '8%', '10%'].includes(partRate) ||
                !isFinite(partSubtotal) || partSubtotal < 0 ||
                !isFinite(partTax) || partTax < 0) {
              throw new Error('INVALID_VAT_CONFIRMATION: Breakdown thuế suất không hợp lệ.');
            }
            breakdownSubtotal += partSubtotal;
            breakdownTax += partTax;
            normalizedBreakdown.push({ taxRate: partRate, subtotal: partSubtotal, taxAmount: partTax });
          }
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            throw new Error('VAT_CONFIRMATION_MISMATCH: Breakdown thuế không khớp tổng hóa đơn.');
          }
          taxBreakdownJson = JSON.stringify(normalizedBreakdown);
          taxRate = normalizedBreakdown.length === 1 ? normalizedBreakdown[0].taxRate : 'MIXED';
        }
        var taxBreakdown = Array.isArray(payload.taxBreakdown) ? payload.taxBreakdown : null;
        var taxBreakdownJson = '';
        if (taxBreakdown && taxBreakdown.length) {
          var breakdownSubtotal = 0;
          var breakdownTax = 0;
          var normalizedBreakdown = [];
          for (var b = 0; b < taxBreakdown.length; b++) {
            var part = taxBreakdown[b];
            var partRate = String(part && part.taxRate || '').trim().toUpperCase();
            var partSubtotal = Number(part && part.subtotal);
            var partTax = Number(part && part.taxAmount);
            if (!['KCT', '0%', '5%', '8%', '10%'].includes(partRate) ||
                !isFinite(partSubtotal) || partSubtotal < 0 ||
                !isFinite(partTax) || partTax < 0) {
              throw new Error('INVALID_VAT_CONFIRMATION: Breakdown thuế suất không hợp lệ.');
            }
            breakdownSubtotal += partSubtotal;
            breakdownTax += partTax;
            normalizedBreakdown.push({ taxRate: partRate, subtotal: partSubtotal, taxAmount: partTax });
          }
          if (breakdownSubtotal !== subtotal || breakdownTax !== taxAmount) {
            throw new Error('VAT_CONFIRMATION_MISMATCH: Breakdown thuế không khớp tổng hóa đơn.');
          }
          taxBreakdownJson = JSON.stringify(normalizedBreakdown);
          taxRate = normalizedBreakdown.length === 1 ? normalizedBreakdown[0].taxRate : 'MIXED';
        }
        if (!saleId || !invoiceNo || !serial || !providerReference || !invoiceDate ||
            !['KCT', '0%', '5%', '8%', '10%', 'MIXED'].includes(taxRate) ||
            !isFinite(subtotal) || subtotal < 0 || !isFinite(taxAmount) || taxAmount < 0 ||
            !isFinite(totalAmount) || totalAmount < 0) {
          throw new Error('INVALID_VAT_CONFIRMATION: Provider confirmation thiếu số/ký hiệu/ngày, thuế suất hoặc tổng tiền hợp lệ.');
        }
        var spreadsheet = retailPosGetSpreadsheet_();
        var salesSheet = retailPosEnsureSheet_(spreadsheet, 'sales', false);
        var salesData = salesSheet.getDataRange().getValues();
        var salesHeaders = salesData[0].map(function(h) { return String(h || '').trim(); });
        var saleRow = -1;
        var saleBranch = '';
        var saleTotal = 0;
        for (var i = 1; i < salesData.length; i++) {
          if (String(salesData[i][1] || '').trim() === saleId) {
            saleRow = i + 1;
            saleBranch = String(salesData[i][4] || '').trim();
            saleTotal = Number(salesData[i][13]) || 0;
            break;
          }
        }
        if (saleRow < 0) throw new Error('VAT_CONFIRMATION_NOT_FOUND: Không tìm thấy giao dịch POS.');
        if (!actor.isGlobal && !actor.allowedStores.includes(saleBranch)) {
          throw new Error('BRANCH_FORBIDDEN: Không có quyền xác nhận hóa đơn cho chi nhánh giao dịch.');
        }
        if (totalAmount !== saleTotal) throw new Error('VAT_CONFIRMATION_MISMATCH: Tổng hóa đơn không khớp tổng giao dịch POS.');

        var vatSheet = spreadsheet.getSheetByName('VatInvoices');
        if (!vatSheet || vatSheet.getLastRow() < 1) throw new Error('SOURCE_MISSING: Bảng VatInvoices chưa được khởi tạo.');
        var vatHeaders = vatSheet.getRange(1, 1, 1, vatSheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
        var vatIndex = {};
        vatHeaders.forEach(function(header, index) { vatIndex[header] = index; });
        ['InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'BuyerType', 'CustomerName', 'CompanyName',
          'TaxCode', 'Address', 'Email', 'Phone', 'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount',
          'Status', 'ProviderStatus', 'SignedDate', 'ProviderReference', 'CreatedBy', 'CreatedAt'].forEach(function(header) {
            if (vatIndex[header] === undefined) throw new Error('SCHEMA_MISMATCH: VatInvoices thiếu cột ' + header + '.');
          });
        var vatData = vatSheet.getDataRange().getValues();
        for (var v = 1; v < vatData.length; v++) {
          if (String(vatData[v][vatIndex.InvoiceNo] || '').trim() === invoiceNo ||
              String(vatData[v][vatIndex.ProviderReference] || '').trim() === providerReference) {
            throw new Error('DUPLICATE_VAT_INVOICE: Số hóa đơn hoặc provider reference đã tồn tại.');
          }
        }

        lock = LockService.getScriptLock();
        lock.waitLock(10000);
        var now = new Date();
        var vatRow = vatHeaders.map(function(header) { return ''; });
        vatRow[vatIndex.InvoiceNo] = invoiceNo;
        vatRow[vatIndex.Serial] = serial;
        vatRow[vatIndex.InvoiceDate] = invoiceDate;
        vatRow[vatIndex.OrderId] = saleId;
        vatRow[vatIndex.BuyerType] = String(payload.buyerType || '').trim().toUpperCase();
        vatRow[vatIndex.CustomerName] = String(payload.customerName || '').trim();
        vatRow[vatIndex.CompanyName] = String(payload.companyName || '').trim();
        vatRow[vatIndex.TaxCode] = String(payload.taxCode || '').trim();
        vatRow[vatIndex.Address] = String(payload.address || '').trim();
        vatRow[vatIndex.Email] = String(payload.email || '').trim();
        vatRow[vatIndex.Phone] = String(payload.phone || '').trim();
        vatRow[vatIndex.Subtotal] = subtotal;
        vatRow[vatIndex.TaxRate] = taxRate;
        vatRow[vatIndex.TaxAmount] = taxAmount;
        vatRow[vatIndex.TotalAmount] = totalAmount;
        vatRow[vatIndex.Status] = 'ISSUED';
        vatRow[vatIndex.ProviderStatus] = 'ISSUED';
        vatRow[vatIndex.SignedDate] = signedDate || now;
        vatRow[vatIndex.ProviderReference] = providerReference;
        if (vatIndex.TaxBreakdownJson !== undefined) vatRow[vatIndex.TaxBreakdownJson] =
          Array.isArray(payload.taxBreakdown) ? JSON.stringify(payload.taxBreakdown) : '';
        vatRow[vatIndex.CreatedBy] = actor.username;
        vatRow[vatIndex.CreatedAt] = now;
        vatSheet.appendRow(vatRow);
        var vatStatusCol = salesHeaders.indexOf('VatRequestStatus') + 1;
        if (vatStatusCol > 0) salesSheet.getRange(saleRow, vatStatusCol).setValue('ISSUED');
        return retailPosResult_(true, 'OK', 'Đã ghi nhận hóa đơn điện tử đã ký từ provider.', {
          saleId: saleId, invoiceNo: invoiceNo, serial: serial, providerReference: providerReference
        });
      } catch (error) {
        if (error && error.success === false) return error;
        var raw = String(error && error.message || error);
        var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'VAT_CONFIRMATION_FAILED';
        return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : raw);
      } finally {
        if (lock) try { lock.releaseLock(); } catch (releaseError) {}
      }
    }

    var spreadsheet = retailPosGetSpreadsheet_();
    var salesSheet = retailPosEnsureSheet_(spreadsheet, 'sales', false);
    var branchSheet = retailPosEnsureSheet_(spreadsheet, 'branches', false);
    var vatRequest = retailPosNormalizeVatRequest_(payload.vatRequest);
    var requestForHash = Object.assign({}, payload, { vatRequest: vatRequest });
    var requestHash = purchaseHash_(retailPosSerializeRequest_(requestForHash, branch));
    var lockService = LockService.getScriptLock();
    lock = lockService;
    lock.waitLock(10000);
    actor = retailPosActor_(token, false);
    if (!(actor.isGlobal || actor.allowedStores.indexOf(branch) !== -1)) {
      throw new Error('BRANCH_FORBIDDEN: Không được phép bán tại chi nhánh này.');
    }
    var branchConfig = retailPosGetBranchConfig_(branch, branchSheet);
    retailPosValidateRegister_(register, branchConfig);
    var now = new Date();
    var promotion = promotionCampaignValidateForPos_(spreadsheet, actor, payload, payload.items, now);

    var existing = retailPosFindIdempotentSale_(salesSheet, actor, branch, key);
    if (existing) {
      if (String(existing.row[17]) !== requestHash) {
        return retailPosResult_(false, 'IDEMPOTENCY_CONFLICT', 'Mã gửi lặp đã được dùng cho nội dung khác.');
      }
      if (String(existing.row[9]) !== 'COMPLETED') {
        return retailPosResult_(false, 'RECONCILIATION_REQUIRED', 'Giao dịch đã bắt đầu nhưng chưa hoàn tất; cần đối soát trước khi thử lại.');
      }
      return retailPosResult_(true, 'OK', 'Giao dịch đã được ghi nhận trước đó.', {
        saleId: existing.row[1],
        businessDate: existing.row[2],
        customerCode: existing.row[26] || '',
        customerName: existing.row[8] || '',
        subtotal: existing.row[10],
        discount: existing.row[11],
        tax: existing.row[12],
        total: existing.row[13],
        paymentMethod: existing.row[15],
        currencyCode: existing.row[27] || '',
        promotion: existing.row[21] ? {
          campaignId: existing.row[21],
          code: existing.row[22],
          name: existing.row[23],
          currencyCode: existing.row[24],
          discountAmount: existing.row[25]
        } : null,
        giftOffer: retailPosGiftOfferForSale_(spreadsheet, String(existing.row[1] || '').trim(), existing.row[27] || ''),
        replayed: true
      });
    }

    var customer = retailPosResolveCustomer_(spreadsheet, payload);
    var currencyCode = retailPosCurrencyCode_();
    var businessDate = Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd');
    var taxSheet = retailPosEnsureSheet_(spreadsheet, 'taxRates', false);
    var warehouseSheet = retailPosEnsureSheet_(spreadsheet, 'warehouse', false);
    var totals = retailPosCalculateLines_(
      payload.items,
      payload.billDiscount,
      businessDate,
      branchConfig,
      taxSheet,
      actor,
      promotion,
      spreadsheet,
      now
    );
    var quantitiesBySku = {};
    totals.lines.forEach(function(line) {
      quantitiesBySku[line.sku] = (quantitiesBySku[line.sku] || 0) + line.quantity;
    });
    Object.keys(quantitiesBySku).forEach(function(sku) {
      var available = retailPosAvailableStock_(branchConfig.warehouse, sku, warehouseSheet);
      if (quantitiesBySku[sku] > available) {
        throw new Error('INSUFFICIENT_STOCK: Tồn khả dụng không đủ cho mã hàng ' + sku + '.');
      }
    });

    var amountReceived = method === 'CASH' ? Number(payment.amountReceived) : totals.total;
    if (!isFinite(amountReceived) || Math.floor(amountReceived) !== amountReceived) {
      throw new Error('PAYMENT_AMOUNT: Số tiền nhận phải là số nguyên VND.');
    }
    if (amountReceived < totals.total) {
      return retailPosFailureDetails_(
        'PAYMENT_AMOUNT',
        'Tiền khách đưa chưa đủ; số tiền cần thu là ' + totals.total.toLocaleString('vi-VN') + ' VND.',
        { requiredAmount: totals.total }
      );
    }
    var change = amountReceived - totals.total;
    var saleId = 'POS-' + branch + '-' + Utilities.formatDate(now, retailPosTimeZone_(), 'yyyyMMdd-HHmmss') +
      '-' + Utilities.getUuid().replace(/-/g, '').substring(0, 8).toUpperCase();
    var status = method === 'CASH' ? 'CASHIER_CONFIRMED' : 'CASHIER_ATTESTED';
    var saleRow = [
      RETAIL_POS_SCHEMA_VERSION_, saleId, businessDate, now, branch, branchConfig.warehouse,
      register, actor.username, customer.name.substring(0, 200),
      'POSTING', totals.subtotal, totals.discount, totals.tax, totals.total, status, method,
      key, requestHash, vatRequest ? JSON.stringify(vatRequest) : '',
      vatRequest ? 'PENDING_PROVIDER' : 'NOT_REQUESTED', '',
      promotion ? promotion.campaignId : '',
      promotion ? promotion.code : '',
      promotion ? promotion.name : '',
      promotion ? (promotion.currencyCode || promotionCampaignFunctionalCurrency_()) : '',
      totals.promotionDiscount,
      customer.code,
      currencyCode
    ];
    salesSheet.appendRow(saleRow);
    var saleRowNumber = salesSheet.getLastRow();

    try {
      var lineRows = totals.lines.map(function(line, index) {
        return [
          RETAIL_POS_SCHEMA_VERSION_, saleId, String(index + 1), line.sku, line.name,
          line.unit, line.quantity, line.unitPrice, line.lineDiscount, line.billDiscount,
          line.taxRuleId, line.taxRate, line.taxableAmount, line.vatAmount, line.grossAmount,
          line.marketingType, line.marketingCampaignId, line.listUnitPrice, line.promotionDiscount,
          line.marketingCampaignName
        ];
      });
      var linesSheet = retailPosEnsureSheet_(spreadsheet, 'lines', false);
      linesSheet.getRange(linesSheet.getLastRow() + 1, 1, lineRows.length, lineRows[0].length).setValues(lineRows);
      var paymentsSheet = retailPosEnsureSheet_(spreadsheet, 'payments', false);
      paymentsSheet.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), saleId, method, totals.total,
        amountReceived, change, status, actor.username, now, String(payment.reference || '').substring(0, 100)
      ]);
      var warehouseRows = totals.lines.map(function(line) {
        return [
          now, 'EXPORT', line.sku, line.name, line.unit, line.quantity, actor.username,
          branchConfig.warehouse, saleId, 'Retail POS sale ' + saleId, businessDate,
          'DONE', ''
        ];
      });
      warehouseSheet.getRange(warehouseSheet.getLastRow() + 1, 1, warehouseRows.length, warehouseRows[0].length)
        .setValues(warehouseRows);
      var auditSheet = retailPosEnsureSheet_(spreadsheet, 'audit', false);
      auditSheet.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), now, actor.username, branch,
        'POS_SALE_COMPLETED', 'RetailPOSSale', saleId,
        'POS sale ' + saleId + ' lines=' + lineRows.length + ' total=' + totals.total
      ]);
      salesSheet.getRange(saleRowNumber, 10).setValue('COMPLETED');
      salesSheet.getRange(saleRowNumber, 21).setValue('');
    } catch (writeError) {
      try {
        salesSheet.getRange(saleRowNumber, 10).setValue('RECONCILIATION_REQUIRED');
        salesSheet.getRange(saleRowNumber, 21).setValue(String(writeError && writeError.message || writeError).substring(0, 500));
      } catch (stateError) {
        console.error('Unable to mark POS sale for reconciliation: ' + String(stateError && stateError.message || stateError));
      }
      console.error('POS sale write failed: ' + String(writeError && writeError.message || writeError));
      return retailPosResult_(false, 'RECONCILIATION_REQUIRED', 'Giao dịch đã bắt đầu ghi nhưng chưa hoàn tất. Vui lòng đối soát, không tạo giao dịch mới.');
    }

    return retailPosResult_(true, 'OK', 'Đã ghi nhận giao dịch POS.', {
      saleId: saleId,
      businessDate: businessDate,
      currencyCode: currencyCode,
      customerCode: customer.code,
      customerName: customer.name,
      subtotal: totals.subtotal,
      discount: totals.discount,
      tax: totals.tax,
      total: totals.total,
      paymentMethod: method,
      change: change,
      promotion: promotion ? {
        campaignId: promotion.campaignId,
        code: promotion.code,
        name: promotion.name,
        currencyCode: promotion.currencyCode || promotionCampaignFunctionalCurrency_(),
        discountAmount: totals.promotionDiscount
      } : null,
      giftOffer: totals.giftOffer ? {
        campaignId: totals.giftOffer.campaignId,
        name: totals.giftOffer.name,
        giftSku: totals.giftOffer.giftSku,
        quantity: totals.giftOffer.quantity,
        currencyCode: totals.giftOffer.currencyCode
      } : null,
      lines: totals.lines.map(function(line) {
        return {
          sku: line.sku, name: line.name, unit: line.unit, quantity: line.quantity,
          unitPrice: line.unitPrice, appliedUnitPrice: line.flashSale ? line.flashSale.flashPrice : line.unitPrice,
          discount: line.lineDiscount + line.billDiscount,
          promotionDiscount: line.promotionDiscount, marketingType: line.marketingType,
          marketingCampaignId: line.marketingCampaignId,
          marketingCampaignName: line.marketingCampaignName,
          giftOffer: line.giftOffer || null,
          flashSale: line.flashSale,
          taxRate: line.taxRate, vat: line.vatAmount, total: line.grossAmount
        };
      }),
      vatRequestStatus: vatRequest ? 'PENDING_PROVIDER' : 'NOT_REQUESTED',
      replayed: false
    });
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'POS_TRANSACTION_FAILED';
    console.error('submitRetailPosSale failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể ghi nhận giao dịch POS lúc này.');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release POS lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function retailPosReturnIndexes_(headers) {
  var indexes = Object.create(null);
  headers.forEach(function(header, index) {
    indexes[String(header || '').trim()] = index;
  });
  return indexes;
}

function retailPosReturnResultError_(error, fallbackCode) {
  if (error && error.success === false) return error;
  var raw = String(error && error.message || error);
  var separator = raw.indexOf(':');
  return retailPosResult_(
    false,
    separator > 0 ? raw.substring(0, separator) : fallbackCode,
    separator > 0 ? raw.substring(separator + 1).trim() : raw
  );
}

function retailPosReturnLineSummary_(items) {
  return items.map(function(item) {
    return String(item.saleLineId || '') + ':' + String(item.quantity || 0);
  }).join(',');
}

function retailPosAuditReturnReconciliation_(spreadsheet, actor, branch, returnId, saleId, details) {
  try {
    var auditSheet = retailPosEnsureSheet_(spreadsheet, 'audit', false);
    auditSheet.appendRow([
      RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), new Date(),
      actor && actor.username || '', branch || '',
      'POS_RETURN_RECONCILIATION_REQUIRED', 'RetailPOSReturn', returnId || '',
      'sale=' + String(saleId || '') + ' details=' + String(details || '').substring(0, 1000)
    ]);
  } catch (auditError) {
    console.error('Unable to audit POS return reconciliation: ' + String(auditError && auditError.message || auditError));
  }
}

function retailPosReturnContext_(spreadsheet, saleId, actor) {
  var salesSheet = retailPosEnsureSheet_(spreadsheet, 'sales', true);
  var linesSheet = retailPosEnsureSheet_(spreadsheet, 'lines', false);
  var returnsSheet = retailPosEnsureSheet_(spreadsheet, 'returns', true);
  var returnLinesSheet = retailPosEnsureSheet_(spreadsheet, 'returnLines', true);
  var salesData = salesSheet.getDataRange().getValues();
  var salesHeaders = salesData[0].map(function(header) { return String(header || '').trim(); });
  var salesIndexes = retailPosReturnIndexes_(salesHeaders);
  var saleRowNumber = -1;
  var saleRow = null;
  for (var i = 1; i < salesData.length; i++) {
    if (String(salesData[i][salesIndexes.SaleId] || '').trim() === saleId) {
      saleRowNumber = i + 1;
      saleRow = salesData[i];
      break;
    }
  }
  if (!saleRow) throw new Error('RETURN_SALE_NOT_FOUND: Không tìm thấy hóa đơn POS gốc.');
  if (String(saleRow[salesIndexes.Status] || '').trim().toUpperCase() !== 'COMPLETED') {
    throw new Error('RETURN_SALE_NOT_COMPLETED: Chỉ được trả hàng từ giao dịch POS đã hoàn tất.');
  }
  var branch = String(saleRow[salesIndexes.Branch] || '').trim().toUpperCase();
  if (!(actor.isGlobal || actor.allowedStores.indexOf(branch) >= 0)) {
    throw new Error('BRANCH_FORBIDDEN: Không có quyền xử lý trả hàng tại chi nhánh của hóa đơn.');
  }
  var currencyCode = String(saleRow[salesIndexes.CurrencyCode] || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new Error('RETURN_CURRENCY_MISSING: Hóa đơn cũ không có snapshot tiền tệ đáng tin cậy.');
  }

  var lineData = linesSheet.getDataRange().getValues();
  var lineIndexes = retailPosReturnIndexes_(lineData[0].map(function(header) { return String(header || '').trim(); }));
  var sourceLines = Object.create(null);
  for (var lineIndex = 1; lineIndex < lineData.length; lineIndex++) {
    var row = lineData[lineIndex];
    if (String(row[lineIndexes.SaleId] || '').trim() !== saleId) continue;
    var lineId = String(row[lineIndexes.LineId] || '').trim();
    var quantity = Number(row[lineIndexes.Quantity]);
    var grossAmount = Number(row[lineIndexes.GrossAmount]);
    if (!lineId || sourceLines[lineId] || !isFinite(quantity) || quantity <= 0 ||
        !isFinite(grossAmount) || grossAmount < 0) {
      throw new Error('RETURN_SALE_LINES_INVALID: Dòng hàng hóa đơn gốc không hợp lệ hoặc bị trùng.');
    }
    sourceLines[lineId] = {
      lineId: lineId,
      sku: String(row[lineIndexes.Sku] || ''),
      name: String(row[lineIndexes.Name] || ''),
      unit: String(row[lineIndexes.Unit] || ''),
      quantity: quantity,
      unitPrice: Number(row[lineIndexes.UnitPrice]) || 0,
      lineDiscount: Number(row[lineIndexes.LineDiscount]) || 0,
      billDiscount: Number(row[lineIndexes.BillDiscount]) || 0,
      vatAmount: Number(row[lineIndexes.VatAmount]) || 0,
      grossAmount: grossAmount,
      returnedQuantity: 0,
      refundedAmount: 0
    };
  }
  if (!Object.keys(sourceLines).length) throw new Error('RETURN_SALE_LINES_MISSING: Hóa đơn gốc không có dòng hàng để trả.');

  var returnData = returnsSheet.getDataRange().getValues();
  var returnIndexes = retailPosReturnIndexes_(returnData[0].map(function(header) { return String(header || '').trim(); }));
  var returnStatuses = Object.create(null);
  var hasPendingReturn = false;
  for (var returnIndex = 1; returnIndex < returnData.length; returnIndex++) {
    var returnRow = returnData[returnIndex];
    if (String(returnRow[returnIndexes.SaleId] || '').trim() !== saleId) continue;
    var returnStatus = String(returnRow[returnIndexes.Status] || '').trim().toUpperCase();
    returnStatuses[String(returnRow[returnIndexes.ReturnId] || '').trim()] = returnStatus;
    if (returnStatus === 'PENDING_APPROVAL' || returnStatus === 'RECONCILIATION_REQUIRED') {
      hasPendingReturn = true;
    }
  }
  var returnLineData = returnLinesSheet.getDataRange().getValues();
  var returnLineIndexes = retailPosReturnIndexes_(returnLineData[0].map(function(header) { return String(header || '').trim(); }));
  for (var returnedIndex = 1; returnedIndex < returnLineData.length; returnedIndex++) {
    var returnedRow = returnLineData[returnedIndex];
    if (String(returnedRow[returnLineIndexes.SaleId] || '').trim() !== saleId) continue;
    if (returnStatuses[String(returnedRow[returnLineIndexes.ReturnId] || '').trim()] !== 'COMPLETED') continue;
    var source = sourceLines[String(returnedRow[returnLineIndexes.SaleLineId] || '').trim()];
    if (!source) throw new Error('RETURN_LEDGER_MISMATCH: Dòng hoàn không khớp dòng bán gốc.');
    source.returnedQuantity += Number(returnedRow[returnLineIndexes.ReturnedQuantity]) || 0;
    source.refundedAmount += Number(returnedRow[returnLineIndexes.RefundAmount]) || 0;
  }
  return {
    spreadsheet: spreadsheet,
    salesSheet: salesSheet,
    saleRowNumber: saleRowNumber,
    saleRow: saleRow,
    salesIndexes: salesIndexes,
    linesSheet: linesSheet,
    returnsSheet: returnsSheet,
    returnLinesSheet: returnLinesSheet,
    returnIndexes: returnIndexes,
    returnLineIndexes: returnLineIndexes,
    saleId: saleId,
    branch: branch,
    warehouse: String(saleRow[salesIndexes.Warehouse] || '').trim(),
    customerCode: String(saleRow[salesIndexes.CustomerCode] || '').trim(),
    customerName: String(saleRow[salesIndexes.CustomerName] || '').trim(),
    currencyCode: currencyCode,
    hasPendingReturn: hasPendingReturn,
    sourceLines: sourceLines
  };
}

function retailPosReturnAmount_(sourceLine, cumulativeQuantity, currencyCode) {
  if (typeof taxCurrencyDecimalDigits_ !== 'function') {
    throw new Error('CURRENCY_PRECISION_UNAVAILABLE: Không thể xác định độ chính xác tiền tệ.');
  }
  var digits = taxCurrencyDecimalDigits_(currencyCode);
  var scale = Math.pow(10, digits);
  return Math.round((sourceLine.grossAmount * cumulativeQuantity / sourceLine.quantity + Number.EPSILON) * scale) / scale;
}

function retailPosReturnSelections_(context, items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new Error('INVALID_RETURN_LINES: Chọn từ 1 đến 100 dòng hàng hợp lệ để trả.');
  }
  if (context.hasPendingReturn) {
    throw new Error('RETURN_PENDING_EXISTS: Hóa đơn đang có phiếu trả chờ duyệt hoặc đối soát.');
  }
  var seen = Object.create(null);
  var selected = [];
  var refundTotal = 0;
  items.forEach(function(input) {
    var saleLineId = String(input && input.saleLineId || '').trim();
    var source = context.sourceLines[saleLineId];
    if (!source || seen[saleLineId]) throw new Error('INVALID_RETURN_LINE: Dòng hàng không hợp lệ hoặc bị lặp.');
    seen[saleLineId] = true;
    var quantity = retailPosQuantity_(input.quantity);
    var remaining = source.quantity - source.returnedQuantity;
    if (quantity > remaining) {
      throw new Error('RETURN_QUANTITY_EXCEEDED: Số lượng trả vượt quá lượng còn được phép trả cho mã hàng ' + source.sku + '.');
    }
    var amount = retailPosReturnAmount_(
      source,
      source.returnedQuantity + quantity,
      context.currencyCode
    ) - source.refundedAmount;
    if (!isFinite(amount) || amount < 0) throw new Error('RETURN_AMOUNT_INVALID: Không thể tính số tiền hoàn từ hóa đơn gốc.');
    selected.push({
      saleLineId: saleLineId,
      sku: source.sku,
      name: source.name,
      originalQuantity: source.quantity,
      returnedQuantity: quantity,
      remainingQuantity: remaining - quantity,
      refundAmount: amount,
      restockable: input.restockable === true
    });
    refundTotal += amount;
  });
  var digits = taxCurrencyDecimalDigits_(context.currencyCode);
  var scale = Math.pow(10, digits);
  refundTotal = Math.round(refundTotal * scale) / scale;
  return { items: selected, refundTotal: refundTotal };
}

function retailPosFindReturnIdempotent_(context, actor, key) {
  var values = context.returnsSheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    if (String(row[context.returnIndexes.IdempotencyKey] || '') === key &&
        String(row[context.returnIndexes.Branch] || '').toUpperCase() === context.branch &&
        String(row[context.returnIndexes.CreatedBy] || '').toLowerCase() === actor.username.toLowerCase()) {
      return { row: row, rowNumber: i + 1 };
    }
  }
  return null;
}

function retailPosReturnResponse_(context, row, replayed) {
  return {
    returnId: String(row[context.returnIndexes.ReturnId] || ''),
    saleId: String(row[context.returnIndexes.SaleId] || ''),
    status: String(row[context.returnIndexes.Status] || ''),
    branch: String(row[context.returnIndexes.Branch] || ''),
    customerCode: String(row[context.returnIndexes.CustomerCode] || ''),
    currencyCode: String(row[context.returnIndexes.CurrencyCode] || ''),
    refundTotal: Number(row[context.returnIndexes.RefundTotal]) || 0,
    reason: String(row[context.returnIndexes.Reason] || ''),
    replayed: Boolean(replayed)
  };
}

function getRetailPosReturnableSale(token, saleId) {
  try {
    var actor = retailPosActor_(token, false);
    var id = String(saleId || '').trim();
    if (!id || id.length > 100) throw new Error('INVALID_SALE_ID: Mã hóa đơn POS không hợp lệ.');
    var context = retailPosReturnContext_(retailPosGetSpreadsheet_(), id, actor);
    if (context.hasPendingReturn) throw new Error('RETURN_PENDING_EXISTS: Hóa đơn đang có phiếu trả chờ duyệt hoặc đối soát.');
    var items = Object.keys(context.sourceLines).map(function(lineId) {
      var line = context.sourceLines[lineId];
      return {
        saleLineId: line.lineId,
        sku: line.sku,
        name: line.name,
        unit: line.unit,
        soldQuantity: line.quantity,
        returnedQuantity: line.returnedQuantity,
        remainingQuantity: Math.max(0, line.quantity - line.returnedQuantity),
        unitPrice: line.unitPrice
      };
    }).filter(function(line) { return line.remainingQuantity > 0; });
    return retailPosResult_(true, 'OK', 'Đã tải các dòng hàng còn được phép trả.', {
      saleId: context.saleId,
      branch: context.branch,
      customerCode: context.customerCode,
      customerName: context.customerName,
      currencyCode: context.currencyCode,
      items: items
    });
  } catch (error) {
    return retailPosReturnResultError_(error, 'RETURN_LOOKUP_FAILED');
  }
}

function quoteRetailPosReturn(payload, token) {
  try {
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_RETURN_REQUEST: Thiếu dữ liệu trả hàng.');
    var actor = retailPosActor_(token, false);
    var saleId = String(payload.saleId || '').trim();
    if (!saleId || saleId.length > 100) throw new Error('INVALID_SALE_ID: Mã hóa đơn POS không hợp lệ.');
    var context = retailPosReturnContext_(retailPosGetSpreadsheet_(), saleId, actor);
    var quote = retailPosReturnSelections_(context, payload.items);
    return retailPosResult_(true, 'OK', 'Đã tính số tiền hoàn từ snapshot giao dịch gốc.', {
      saleId: context.saleId,
      currencyCode: context.currencyCode,
      refundTotal: quote.refundTotal,
      items: quote.items
    });
  } catch (error) {
    return retailPosReturnResultError_(error, 'RETURN_QUOTE_FAILED');
  }
}

function submitRetailPosReturn(payload, token) {
  var lock;
  var context = null;
  var returnRowNumber = 0;
  try {
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_RETURN_REQUEST: Thiếu dữ liệu trả hàng.');
    var actor = retailPosActor_(token, false);
    var saleId = String(payload.saleId || '').trim();
    var key = String(payload.idempotencyKey || '').trim();
    var reason = String(payload.reason || '').trim().toUpperCase();
    var validReasons = ['DEFECTIVE', 'CUSTOMER_CHANGE', 'NEAR_EXPIRY', 'WRONG_ITEM', 'OTHER'];
    if (!saleId || saleId.length > 100 || !/^[A-Za-z0-9._:-]{8,128}$/.test(key) ||
        validReasons.indexOf(reason) < 0) {
      throw new Error('INVALID_RETURN_REQUEST: Cần mã hóa đơn, khóa idempotency và lý do trả hàng hợp lệ.');
    }
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    actor = retailPosActor_(token, false);
    context = retailPosReturnContext_(retailPosGetSpreadsheet_(), saleId, actor);
    var normalizedItems = payload.items;
    if (!Array.isArray(normalizedItems)) throw new Error('INVALID_RETURN_LINES: Dòng hàng trả không hợp lệ.');
    var requestHash = purchaseHash_(JSON.stringify({
      saleId: saleId,
      reason: reason,
      items: normalizedItems.map(function(item) {
        return {
          saleLineId: String(item && item.saleLineId || '').trim(),
          quantity: Number(item && item.quantity),
          restockable: item && item.restockable === true
        };
      })
    }));
    var existing = retailPosFindReturnIdempotent_(context, actor, key);
    if (existing) {
      if (String(existing.row[context.returnIndexes.RequestHash] || '') !== requestHash) {
        return retailPosResult_(false, 'IDEMPOTENCY_CONFLICT', 'Khóa gửi lặp đã được dùng cho nội dung trả hàng khác.');
      }
      if (String(existing.row[context.returnIndexes.Status] || '').toUpperCase() === 'RECONCILIATION_REQUIRED') {
        return retailPosResult_(false, 'RECONCILIATION_REQUIRED', 'Phiếu trả đang cần đối soát; không thể xác nhận lại bằng khóa gửi lặp.');
      }
      return retailPosResult_(true, 'OK', 'Phiếu trả hàng đã được ghi nhận trước đó.', retailPosReturnResponse_(context, existing.row, true));
    }
    var quote = retailPosReturnSelections_(context, normalizedItems);
    var returnId = 'RTN-' + context.branch + '-' + Utilities.getUuid().replace(/-/g, '').substring(0, 12).toUpperCase();
    var now = new Date();
    var date = Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd');
    var header = [
      RETAIL_POS_SCHEMA_VERSION_, returnId, saleId, date, context.branch, context.customerCode,
      context.currencyCode, reason, quote.refundTotal, 'PENDING_APPROVAL', key,
      requestHash, actor.username, now, '', '', '', '', '', ''
    ];
    context.returnsSheet.appendRow(header);
    returnRowNumber = context.returnsSheet.getLastRow();
    var lineRows = quote.items.map(function(item) {
      var source = context.sourceLines[item.saleLineId];
      return [
        RETAIL_POS_SCHEMA_VERSION_, returnId, saleId, item.saleLineId, item.sku, item.name,
        source.unit, source.quantity, item.returnedQuantity, context.currencyCode,
        item.refundAmount, item.restockable
      ];
    });
    context.returnLinesSheet.getRange(
      context.returnLinesSheet.getLastRow() + 1, 1, lineRows.length, lineRows[0].length
    ).setValues(lineRows);
    var auditSheet = retailPosEnsureSheet_(retailPosGetSpreadsheet_(), 'audit', false);
    auditSheet.appendRow([
      RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), now, actor.username, context.branch,
      'POS_RETURN_SUBMITTED', 'RetailPOSReturn', returnId,
      'sale=' + saleId + ' reason=' + reason + ' items=' + retailPosReturnLineSummary_(quote.items) +
        ' refund=' + quote.refundTotal + ' ' + context.currencyCode
    ]);
    return retailPosResult_(true, 'OK', 'Đã gửi phiếu trả hàng chờ quản lý duyệt.', {
      returnId: returnId,
      saleId: saleId,
      status: 'PENDING_APPROVAL',
      refundTotal: quote.refundTotal,
      currencyCode: context.currencyCode,
      replayed: false
    });
  } catch (error) {
    if (context && returnRowNumber > 0) {
      try {
        context.returnsSheet.getRange(returnRowNumber, context.returnIndexes.Status + 1).setValue('RECONCILIATION_REQUIRED');
        context.returnsSheet.getRange(returnRowNumber, context.returnIndexes.RecoveryMessage + 1)
          .setValue(String(error && error.message || error).substring(0, 500));
      } catch (stateError) {
        console.error('Unable to mark POS return request for reconciliation: ' + String(stateError && stateError.message || stateError));
      }
      retailPosAuditReturnReconciliation_(
        context.spreadsheet, actor, context.branch,
        returnId, saleId, 'submit=' + String(error && error.message || error)
      );
    }
    console.error('submitRetailPosReturn failed: ' + String(error && error.message || error));
    return retailPosReturnResultError_(error, 'RETURN_SUBMIT_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release POS return lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function getRetailPosPendingReturns(token) {
  try {
    var actor = retailPosActor_(token, false);
    if (!['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Chỉ quản lý mới được xem hàng đợi duyệt trả hàng.');
    }
    var spreadsheet = retailPosGetSpreadsheet_();
    var returnsSheet = retailPosEnsureSheet_(spreadsheet, 'returns', true);
    var returnLinesSheet = retailPosEnsureSheet_(spreadsheet, 'returnLines', true);
    var headers = returnsSheet.getDataRange().getValues();
    var indexes = retailPosReturnIndexes_(headers[0].map(function(header) { return String(header || '').trim(); }));
    var lineData = returnLinesSheet.getDataRange().getValues();
    var lineIndexes = retailPosReturnIndexes_(lineData[0].map(function(header) { return String(header || '').trim(); }));
    var list = [];
    for (var i = headers.length - 1; i >= 1; i--) {
      var row = headers[i];
      if (String(row[indexes.Status] || '').toUpperCase() !== 'PENDING_APPROVAL') continue;
      var branch = String(row[indexes.Branch] || '').trim().toUpperCase();
      if (!(actor.isGlobal || actor.allowedStores.indexOf(branch) >= 0)) continue;
      var returnId = String(row[indexes.ReturnId] || '').trim();
      var lines = [];
      for (var j = 1; j < lineData.length; j++) {
        var line = lineData[j];
        if (String(line[lineIndexes.ReturnId] || '').trim() !== returnId) continue;
        lines.push({
          saleLineId: String(line[lineIndexes.SaleLineId] || ''),
          sku: String(line[lineIndexes.Sku] || ''),
          name: String(line[lineIndexes.Name] || ''),
          unit: String(line[lineIndexes.Unit] || ''),
          originalQuantity: Number(line[lineIndexes.OriginalQuantity]) || 0,
          quantity: Number(line[lineIndexes.ReturnedQuantity]) || 0,
          refundAmount: Number(line[lineIndexes.RefundAmount]) || 0,
          requestedRestockable: line[lineIndexes.Restockable] === true || String(line[lineIndexes.Restockable]).toLowerCase() === 'true'
        });
      }
      list.push({
        returnId: returnId,
        saleId: String(row[indexes.SaleId] || ''),
        date: String(row[indexes.ReturnDate] || ''),
        branch: branch,
        customerCode: String(row[indexes.CustomerCode] || ''),
        currencyCode: String(row[indexes.CurrencyCode] || ''),
        reason: String(row[indexes.Reason] || ''),
        refundTotal: Number(row[indexes.RefundTotal]) || 0,
        createdBy: String(row[indexes.CreatedBy] || ''),
        lines: lines
      });
    }
    return retailPosResult_(true, 'OK', 'Đã tải các phiếu trả chờ duyệt.', list);
  } catch (error) {
    return retailPosReturnResultError_(error, 'RETURN_QUEUE_FAILED');
  }
}

function retailPosFindReturnById_(spreadsheet, returnId) {
  var returnsSheet = retailPosEnsureSheet_(spreadsheet, 'returns', true);
  var returnLinesSheet = retailPosEnsureSheet_(spreadsheet, 'returnLines', true);
  var data = returnsSheet.getDataRange().getValues();
  var indexes = retailPosReturnIndexes_(data[0].map(function(header) { return String(header || '').trim(); }));
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][indexes.ReturnId] || '').trim() === returnId) {
      return {
        spreadsheet: spreadsheet,
        sheet: returnsSheet,
        linesSheet: returnLinesSheet,
        row: data[i],
        rowNumber: i + 1,
        indexes: indexes
      };
    }
  }
  throw new Error('RETURN_NOT_FOUND: Không tìm thấy phiếu trả hàng.');
}

function completeRetailPosReturn(payload, token) {
  var lock;
  var record = null;
  var actor = null;
  try {
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_RETURN_DECISION: Thiếu dữ liệu duyệt phiếu trả.');
    actor = retailPosActor_(token, false);
    if (!['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Chỉ quản lý mới được hoàn tất phiếu trả hàng.');
    }
    var returnId = String(payload.returnId || '').trim();
    var method = String(payload.refundMethod || '').trim().toUpperCase();
    var reference = String(payload.refundReference || '').trim().substring(0, 150);
    var restockableIds = payload.restockableLineIds;
    if (!returnId || returnId.length > 100 || !['CASH', 'ORIGINAL_TENDER', 'BANK_TRANSFER', 'CARD'].includes(method) ||
        !Array.isArray(restockableIds) || ((method !== 'CASH') && !reference)) {
      throw new Error('INVALID_RETURN_SETTLEMENT: Cần chọn cách hoàn tiền, tham chiếu nếu không dùng tiền mặt và các dòng nhập lại kho.');
    }
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    actor = retailPosActor_(token, false);
    var spreadsheet = retailPosGetSpreadsheet_();
    record = retailPosFindReturnById_(spreadsheet, returnId);
    var row = record.row;
    var indexes = record.indexes;
    var branch = String(row[indexes.Branch] || '').trim().toUpperCase();
    if (!(actor.isGlobal || actor.allowedStores.indexOf(branch) >= 0)) {
      throw new Error('BRANCH_FORBIDDEN: Không có quyền duyệt phiếu trả tại chi nhánh này.');
    }
    var status = String(row[indexes.Status] || '').trim().toUpperCase();
    var lineData = record.linesSheet.getDataRange().getValues();
    var lineIndexes = retailPosReturnIndexes_(lineData[0].map(function(header) { return String(header || '').trim(); }));
    var selectedIds = Object.create(null);
    restockableIds.forEach(function(value) {
      var id = String(value || '').trim();
      if (!id || selectedIds[id]) throw new Error('INVALID_RESTOCK_SELECTION: Danh sách dòng nhập kho không hợp lệ.');
      selectedIds[id] = true;
    });
    var returnLines = [];
    for (var i = 1; i < lineData.length; i++) {
      if (String(lineData[i][lineIndexes.ReturnId] || '').trim() === returnId) {
        returnLines.push({ row: lineData[i], rowNumber: i + 1 });
      }
    }
    if (!returnLines.length) throw new Error('RETURN_LINES_MISSING: Phiếu trả không có dòng hàng.');
    var availableIds = Object.create(null);
    returnLines.forEach(function(item) {
      availableIds[String(item.row[lineIndexes.SaleLineId] || '').trim()] = true;
    });
    Object.keys(selectedIds).forEach(function(id) {
      if (!availableIds[id]) throw new Error('INVALID_RESTOCK_SELECTION: Dòng nhập kho không thuộc phiếu trả này.');
    });
    if (status === 'COMPLETED') {
      var sameSettlement = String(row[indexes.RefundMethod] || '') === method &&
        String(row[indexes.RefundReference] || '') === reference &&
        returnLines.every(function(item) {
          var lineId = String(item.row[lineIndexes.SaleLineId] || '').trim();
          return (item.row[lineIndexes.Restockable] === true || String(item.row[lineIndexes.Restockable]).toLowerCase() === 'true') === Boolean(selectedIds[lineId]);
        });
      if (!sameSettlement) return retailPosResult_(false, 'IDEMPOTENCY_CONFLICT', 'Phiếu trả đã hoàn tất với thông tin hoàn tiền hoặc nhập kho khác.');
      return retailPosResult_(true, 'OK', 'Phiếu trả hàng đã hoàn tất trước đó.', {
        returnId: returnId, status: 'COMPLETED', refundTotal: Number(row[indexes.RefundTotal]) || 0,
        currencyCode: String(row[indexes.CurrencyCode] || ''), replayed: true
      });
    }
    if (status !== 'PENDING_APPROVAL') throw new Error('RETURN_STATUS_CONFLICT: Chỉ được duyệt phiếu đang chờ quản lý.');

    var now = new Date();
    try {
      var warehouseSheet = retailPosEnsureSheet_(spreadsheet, 'warehouse', false);
      var warehouseRows = [];
      returnLines.forEach(function(item) {
        var lineId = String(item.row[lineIndexes.SaleLineId] || '').trim();
        var restockable = Boolean(selectedIds[lineId]);
        item.row[lineIndexes.Restockable] = restockable;
        if (!restockable) return;
        warehouseRows.push([
          now, 'RETURN', item.row[lineIndexes.Sku], item.row[lineIndexes.Name], item.row[lineIndexes.Unit],
          Number(item.row[lineIndexes.ReturnedQuantity]) || 0, actor.username, branch,
          returnId, 'POS return for sale ' + String(row[indexes.SaleId] || ''), String(row[indexes.ReturnDate] || ''),
          'DONE', ''
        ]);
      });
      if (warehouseRows.length) {
        warehouseSheet.getRange(warehouseSheet.getLastRow() + 1, 1, warehouseRows.length, warehouseRows[0].length)
          .setValues(warehouseRows);
      }
      returnLines.forEach(function(item) {
        record.linesSheet.getRange(item.rowNumber, lineIndexes.Restockable + 1).setValue(item.row[lineIndexes.Restockable]);
      });
      record.sheet.getRange(record.rowNumber, indexes.RefundMethod + 1).setValue(method);
      record.sheet.getRange(record.rowNumber, indexes.RefundReference + 1).setValue(reference);
      record.sheet.getRange(record.rowNumber, indexes.CompletedBy + 1).setValue(actor.username);
      record.sheet.getRange(record.rowNumber, indexes.CompletedAt + 1).setValue(now);
      record.sheet.getRange(record.rowNumber, indexes.Status + 1).setValue('COMPLETED');
      var auditSheet = retailPosEnsureSheet_(spreadsheet, 'audit', false);
      auditSheet.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), now, actor.username, branch,
        'POS_RETURN_COMPLETED', 'RetailPOSReturn', returnId,
        'sale=' + String(row[indexes.SaleId] || '') + ' items=' + retailPosReturnLineSummary_(returnLines.map(function(item) {
          return {
            saleLineId: item.row[lineIndexes.SaleLineId],
            quantity: item.row[lineIndexes.ReturnedQuantity]
          };
        })) + ' refund=' + (Number(row[indexes.RefundTotal]) || 0) +
          ' ' + String(row[indexes.CurrencyCode] || '') + ' method=' + method +
          ' reference=' + reference + ' restockLines=' + warehouseRows.length
      ]);
    } catch (writeError) {
      try {
        record.sheet.getRange(record.rowNumber, indexes.Status + 1).setValue('RECONCILIATION_REQUIRED');
        record.sheet.getRange(record.rowNumber, indexes.RecoveryMessage + 1)
          .setValue(String(writeError && writeError.message || writeError).substring(0, 500));
      } catch (stateError) {
        console.error('Unable to mark POS return for reconciliation: ' + String(stateError && stateError.message || stateError));
      }
      retailPosAuditReturnReconciliation_(
        spreadsheet, actor, branch, returnId, String(row[indexes.SaleId] || ''),
        'completion=' + String(writeError && writeError.message || writeError)
      );
      console.error('completeRetailPosReturn failed during posting: ' + String(writeError && writeError.message || writeError));
      return retailPosResult_(false, 'RECONCILIATION_REQUIRED', 'Phiếu trả đã bắt đầu ghi nhưng chưa hoàn tất; cần đối soát trước khi thử lại.');
    }
    return retailPosResult_(true, 'OK', 'Đã hoàn tất phiếu trả hàng.', {
      returnId: returnId,
      saleId: String(row[indexes.SaleId] || ''),
      status: 'COMPLETED',
      refundTotal: Number(row[indexes.RefundTotal]) || 0,
      currencyCode: String(row[indexes.CurrencyCode] || ''),
      refundMethod: method,
      replayed: false
    });
  } catch (error) {
    return retailPosReturnResultError_(error, 'RETURN_COMPLETION_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release POS return completion lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function rejectRetailPosReturn(payload, token) {
  var lock;
  var record = null;
  var decisionStarted = false;
  try {
    var actor = retailPosActor_(token, false);
    if (!['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Chỉ quản lý mới được từ chối phiếu trả hàng.');
    }
    var returnId = String(payload && payload.returnId || '').trim();
    var reason = String(payload && payload.rejectionReason || '').trim().substring(0, 500);
    if (!returnId || returnId.length > 100 || !reason) {
      throw new Error('INVALID_RETURN_REJECTION: Cần mã phiếu và lý do từ chối.');
    }
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    actor = retailPosActor_(token, false);
    record = retailPosFindReturnById_(retailPosGetSpreadsheet_(), returnId);
    var branch = String(record.row[record.indexes.Branch] || '').trim().toUpperCase();
    if (!(actor.isGlobal || actor.allowedStores.indexOf(branch) >= 0)) {
      throw new Error('BRANCH_FORBIDDEN: Không có quyền từ chối phiếu trả tại chi nhánh này.');
    }
    var status = String(record.row[record.indexes.Status] || '').trim().toUpperCase();
    if (status === 'REJECTED') {
      if (String(record.row[record.indexes.RejectionReason] || '') !== reason) {
        return retailPosResult_(false, 'IDEMPOTENCY_CONFLICT', 'Phiếu trả đã bị từ chối với lý do khác.');
      }
      return retailPosResult_(true, 'OK', 'Phiếu trả đã bị từ chối trước đó.', { returnId: returnId, status: 'REJECTED', replayed: true });
    }
    if (status !== 'PENDING_APPROVAL') throw new Error('RETURN_STATUS_CONFLICT: Chỉ được từ chối phiếu đang chờ quản lý.');
    var lineData = record.linesSheet.getDataRange().getValues();
    var lineIndexes = retailPosReturnIndexes_(lineData[0].map(function(header) { return String(header || '').trim(); }));
    var rejectedLines = [];
    for (var lineIndex = 1; lineIndex < lineData.length; lineIndex++) {
      if (String(lineData[lineIndex][lineIndexes.ReturnId] || '').trim() === returnId) {
        rejectedLines.push({
          saleLineId: lineData[lineIndex][lineIndexes.SaleLineId],
          quantity: lineData[lineIndex][lineIndexes.ReturnedQuantity]
        });
      }
    }
    var now = new Date();
    decisionStarted = true;
    record.sheet.getRange(record.rowNumber, record.indexes.RejectionReason + 1).setValue(reason);
    record.sheet.getRange(record.rowNumber, record.indexes.CompletedBy + 1).setValue(actor.username);
    record.sheet.getRange(record.rowNumber, record.indexes.CompletedAt + 1).setValue(now);
    record.sheet.getRange(record.rowNumber, record.indexes.Status + 1).setValue('REJECTED');
    var auditSheet = retailPosEnsureSheet_(retailPosGetSpreadsheet_(), 'audit', false);
    auditSheet.appendRow([
      RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), now, actor.username, branch,
      'POS_RETURN_REJECTED', 'RetailPOSReturn', returnId,
      'sale=' + String(record.row[record.indexes.SaleId] || '') + ' reason=' + reason +
        ' items=' + retailPosReturnLineSummary_(rejectedLines)
    ]);
    return retailPosResult_(true, 'OK', 'Đã từ chối phiếu trả hàng.', { returnId: returnId, status: 'REJECTED', replayed: false });
  } catch (error) {
    if (decisionStarted && record) {
      try {
        record.sheet.getRange(record.rowNumber, record.indexes.Status + 1).setValue('RECONCILIATION_REQUIRED');
        record.sheet.getRange(record.rowNumber, record.indexes.RecoveryMessage + 1)
          .setValue(String(error && error.message || error).substring(0, 500));
      } catch (stateError) {
        console.error('Unable to mark rejected POS return for reconciliation: ' + String(stateError && stateError.message || stateError));
      }
      retailPosAuditReturnReconciliation_(
        record.spreadsheet, actor,
        String(record.row[record.indexes.Branch] || ''),
        String(record.row[record.indexes.ReturnId] || ''),
        String(record.row[record.indexes.SaleId] || ''),
        'rejection=' + String(error && error.message || error)
      );
    }
    return retailPosReturnResultError_(error, 'RETURN_REJECTION_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release POS return rejection lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function confirmRetailPosVatInvoice(payload, token) {
  var lock;
  try {
    var actor = retailPosActor_(token, true);
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_VAT_CONFIRMATION: Thiếu dữ liệu xác nhận hóa đơn điện tử.');
    var saleId = String(payload.saleId || '').trim();
    var invoiceNo = String(payload.invoiceNo || '').trim();
    var serial = String(payload.invoiceSeries || '').trim();
    var providerReference = String(payload.providerReference || '').trim();
    var invoiceDate = retailPosNormalizeDate_(payload.invoiceDate);
    var signedDate = payload.signedDate ? retailPosNormalizeDate_(payload.signedDate) : '';
    var taxRate = String(payload.taxRate || '').trim().toUpperCase();
    var subtotal = Number(payload.subtotal);
    var taxAmount = Number(payload.taxAmount);
    var totalAmount = Number(payload.totalAmount);
    if (!saleId || !invoiceNo || !serial || !providerReference || !invoiceDate ||
        !['KCT', '0%', '5%', '8%', '10%', 'MIXED'].includes(taxRate) ||
        !isFinite(subtotal) || subtotal < 0 || !isFinite(taxAmount) || taxAmount < 0 ||
        !isFinite(totalAmount) || totalAmount < 0) {
      throw new Error('INVALID_VAT_CONFIRMATION: Provider confirmation thiếu số/ký hiệu/ngày, thuế suất hoặc tổng tiền hợp lệ.');
    }
    var spreadsheet = retailPosGetSpreadsheet_();
    var salesSheet = retailPosEnsureSheet_(spreadsheet, 'sales', false);
    var salesData = salesSheet.getDataRange().getValues();
    var salesHeaders = salesData[0].map(function(h) { return String(h || '').trim(); });
    var saleRow = -1;
    var saleBranch = '';
    var saleTotal = 0;
    for (var i = 1; i < salesData.length; i++) {
      if (String(salesData[i][1] || '').trim() === saleId) {
        saleRow = i + 1;
        saleBranch = String(salesData[i][4] || '').trim();
        saleTotal = Number(salesData[i][13]) || 0;
        break;
      }
    }
    if (saleRow < 0) throw new Error('VAT_CONFIRMATION_NOT_FOUND: Không tìm thấy giao dịch POS.');
    if (!actor.isGlobal && !actor.allowedStores.includes(saleBranch)) {
      throw new Error('BRANCH_FORBIDDEN: Không có quyền xác nhận hóa đơn cho chi nhánh giao dịch.');
    }
    if (totalAmount !== saleTotal) throw new Error('VAT_CONFIRMATION_MISMATCH: Tổng hóa đơn không khớp tổng giao dịch POS.');
    var vatSheet = spreadsheet.getSheetByName('VatInvoices');
    if (!vatSheet || vatSheet.getLastRow() < 1) throw new Error('SOURCE_MISSING: Bảng VatInvoices chưa được khởi tạo.');
    var vatHeaders = vatSheet.getRange(1, 1, 1, vatSheet.getLastColumn()).getValues()[0].map(function(h) { return String(h || '').trim(); });
    var vatIndex = {};
    vatHeaders.forEach(function(header, index) { vatIndex[header] = index; });
    ['InvoiceNo', 'Serial', 'InvoiceDate', 'OrderId', 'BuyerType', 'CustomerName', 'CompanyName',
      'TaxCode', 'Address', 'Email', 'Phone', 'Subtotal', 'TaxRate', 'TaxAmount', 'TotalAmount',
      'Status', 'ProviderStatus', 'SignedDate', 'ProviderReference', 'CreatedBy', 'CreatedAt'].forEach(function(header) {
        if (vatIndex[header] === undefined) throw new Error('SCHEMA_MISMATCH: VatInvoices thiếu cột ' + header + '.');
      });
    var vatData = vatSheet.getDataRange().getValues();
    for (var v = 1; v < vatData.length; v++) {
      if (String(vatData[v][vatIndex.InvoiceNo] || '').trim() === invoiceNo ||
          String(vatData[v][vatIndex.ProviderReference] || '').trim() === providerReference) {
        throw new Error('DUPLICATE_VAT_INVOICE: Số hóa đơn hoặc provider reference đã tồn tại.');
      }
    }
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
    var now = new Date();
    var vatRow = vatHeaders.map(function() { return ''; });
    vatRow[vatIndex.InvoiceNo] = invoiceNo;
    vatRow[vatIndex.Serial] = serial;
    vatRow[vatIndex.InvoiceDate] = invoiceDate;
    vatRow[vatIndex.OrderId] = saleId;
    vatRow[vatIndex.BuyerType] = String(payload.buyerType || '').trim().toUpperCase();
    vatRow[vatIndex.CustomerName] = String(payload.customerName || '').trim();
    vatRow[vatIndex.CompanyName] = String(payload.companyName || '').trim();
    vatRow[vatIndex.TaxCode] = String(payload.taxCode || '').trim();
    vatRow[vatIndex.Address] = String(payload.address || '').trim();
    vatRow[vatIndex.Email] = String(payload.email || '').trim();
    vatRow[vatIndex.Phone] = String(payload.phone || '').trim();
    vatRow[vatIndex.Subtotal] = subtotal;
    vatRow[vatIndex.TaxRate] = taxRate;
    vatRow[vatIndex.TaxAmount] = taxAmount;
    vatRow[vatIndex.TotalAmount] = totalAmount;
    vatRow[vatIndex.Status] = 'ISSUED';
    vatRow[vatIndex.ProviderStatus] = 'ISSUED';
    vatRow[vatIndex.SignedDate] = signedDate || now;
    vatRow[vatIndex.ProviderReference] = providerReference;
    if (vatIndex.TaxBreakdownJson !== undefined) vatRow[vatIndex.TaxBreakdownJson] =
      Array.isArray(payload.taxBreakdown) ? JSON.stringify(payload.taxBreakdown) : '';
    vatRow[vatIndex.CreatedBy] = actor.username;
    vatRow[vatIndex.CreatedAt] = now;
    vatSheet.appendRow(vatRow);
    var vatStatusCol = salesHeaders.indexOf('VatRequestStatus') + 1;
    if (vatStatusCol > 0) salesSheet.getRange(saleRow, vatStatusCol).setValue('ISSUED');
    return retailPosResult_(true, 'OK', 'Đã ghi nhận hóa đơn điện tử đã ký từ provider.', {
      saleId: saleId, invoiceNo: invoiceNo, serial: serial, providerReference: providerReference
    });
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'VAT_CONFIRMATION_FAILED';
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : raw);
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseError) {}
  }
}

function saveRetailPosTaxRate(payload, token) {
  try {
    var actor = retailPosActor_(token, true);
    if (!payload || typeof payload !== 'object') throw new Error('INVALID_REQUEST: Dữ liệu thuế không hợp lệ.');
    var sku = String(payload.sku || '').trim().toUpperCase();
    var rate = Number(payload.ratePercent);
    var from = retailPosNormalizeDate_(payload.effectiveFrom);
    var to = payload.effectiveToExclusive ? retailPosNormalizeDate_(payload.effectiveToExclusive) : '';
    var category = String(payload.taxCategory || '').trim();
    var legalBasis = String(payload.legalBasis || '').trim();
    if (!sku || sku.length > 80 || !isFinite(rate) || rate < 0 || rate > 100 ||
        !from || (payload.effectiveToExclusive && !to) || (to && to <= from) ||
        !category || category.length > 100 || !legalBasis || legalBasis.length > 300) {
      throw new Error('INVALID_TAX_RULE: Mã hàng, thuế suất, hiệu lực, nhóm thuế và căn cứ pháp lý là bắt buộc.');
    }
    var spreadsheet = retailPosGetSpreadsheet_();
    var sheet = retailPosEnsureSheet_(spreadsheet, 'taxRates', false);
    return retailPosWithScopedLock_('RETAIL_POS_TAX_RATE', spreadsheet, sku, function() {
      var values = sheet.getDataRange().getValues();
      for (var i = 1; i < values.length; i++) {
        var row = values[i];
        if (String(row[2] || '').trim().toUpperCase() !== sku ||
            !['true', '1', 'yes', 'active', 'enabled'].includes(String(row[8]).trim().toLowerCase())) continue;
        var existingFrom = retailPosNormalizeDate_(row[4]);
        var existingTo = row[5] ? retailPosNormalizeDate_(row[5]) : '';
        var overlaps = (!to || !existingFrom || existingFrom < to) &&
          (!existingTo || existingTo > from);
        if (overlaps) throw new Error('TAX_OVERLAP: Khoảng hiệu lực bị trùng với quy tắc đang hoạt động cho mã hàng này.');
      }
      var now = new Date();
      var ruleId = 'TAX-' + Utilities.getUuid().replace(/-/g, '').toUpperCase();
      sheet.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, ruleId, sku, rate, from, to, category, legalBasis,
        true, actor.username, now
      ]);
      var audit = retailPosEnsureSheet_(spreadsheet, 'audit', false);
      audit.appendRow([
        RETAIL_POS_SCHEMA_VERSION_, Utilities.getUuid(), now, actor.username, actor.store,
        'POS_TAX_RATE_CREATED', 'RetailPOSTaxRate', ruleId, 'Tax rate configured for ' + sku
      ]);
      return retailPosResult_(true, 'OK', 'Đã thêm quy tắc thuế có hiệu lực.', { ruleId: ruleId });
    });
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'TAX_CONFIG_FAILED';
    console.error('saveRetailPosTaxRate failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể lưu cấu hình thuế.');
  }
}

function getRetailPosTransactions(token, options) {
  try {
    var actor = retailPosActor_(token, false);
    var spreadsheet = retailPosGetSpreadsheet_();
    var salesSheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.sales.name);
    var linesSheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.lines.name);
    if (!salesSheet || salesSheet.getLastRow() <= 1) {
      return retailPosResult_(true, 'OK', 'Danh sách giao dịch rỗng.', []);
    }
    var opts = options || {};
    var salesData = salesSheet.getDataRange().getValues();
    var linesData = (linesSheet && linesSheet.getLastRow() > 1) ? linesSheet.getDataRange().getValues() : [];
    var salesHeaders = salesData[0].map(function(header) { return String(header || '').trim(); });
    var customerCodeIndex = salesHeaders.indexOf('CustomerCode');
    var currencyCodeIndex = salesHeaders.indexOf('CurrencyCode');
    var promotionIndexes = {
      campaignId: salesHeaders.indexOf('PromotionId'),
      code: salesHeaders.indexOf('VoucherCode'),
      name: salesHeaders.indexOf('PromotionName'),
      currencyCode: salesHeaders.indexOf('DiscountCurrency'),
      discountAmount: salesHeaders.indexOf('PromotionDiscount')
    };

    var linesBySale = {};
    for (var j = 1; j < linesData.length; j++) {
      var lRow = linesData[j];
      var sId = String(lRow[1] || '').trim();
      if (!sId) continue;
      if (!linesBySale[sId]) linesBySale[sId] = [];
      linesBySale[sId].push({
        lineId: lRow[2],
        sku: lRow[3],
        name: lRow[4],
        unit: lRow[5],
        quantity: Number(lRow[6] || 0),
        unitPrice: Number(lRow[7] || 0),
        lineDiscount: Number(lRow[8] || 0),
        billDiscount: Number(lRow[9] || 0),
        vatAmount: Number(lRow[13] || 0),
        grossAmount: Number(lRow[14] || 0)
      });
    }

    var list = [];
    for (var i = salesData.length - 1; i >= 1; i--) {
      var row = salesData[i];
      var saleId = String(row[1] || '').trim();
      if (!saleId) continue;
      var branch = String(row[4] || '').trim();
      var bDate = String(row[2] || '').trim();

      if (opts.branch && opts.branch !== 'ALL' && opts.branch !== branch) continue;
      if (opts.date && bDate !== opts.date) continue;
      if (opts.status && String(row[9] || '').toUpperCase() !== opts.status.toUpperCase()) continue;

      list.push({
        saleId: saleId,
        businessDate: bDate,
        timestamp: row[3],
        branch: branch,
        warehouse: row[5],
        register: row[6],
        cashier: row[7],
        customerName: row[8],
        customerCode: customerCodeIndex >= 0 ? String(row[customerCodeIndex] || '') : '',
        currencyCode: currencyCodeIndex >= 0 ? String(row[currencyCodeIndex] || '') : '',
        promotion: promotionIndexes.campaignId >= 0 && row[promotionIndexes.campaignId] ? {
          campaignId: String(row[promotionIndexes.campaignId] || ''),
          code: promotionIndexes.code >= 0 ? String(row[promotionIndexes.code] || '') : '',
          name: promotionIndexes.name >= 0 ? String(row[promotionIndexes.name] || '') : '',
          currencyCode: promotionIndexes.currencyCode >= 0 ? String(row[promotionIndexes.currencyCode] || '') : '',
          discountAmount: Number(row[promotionIndexes.discountAmount] || 0)
        } : null,
        status: row[9],
        subtotal: Number(row[10] || 0),
        discount: Number(row[11] || 0),
        tax: Number(row[12] || 0),
        grandTotal: Number(row[13] || 0),
        paymentStatus: row[14],
        paymentMethod: row[15],
        vatRequestStatus: row[19],
        lines: linesBySale[saleId] || []
      });

      if (opts.limit && list.length >= Number(opts.limit)) break;
    }
    return retailPosResult_(true, 'OK', 'Đã tải danh sách giao dịch POS.', list);
  } catch (error) {
    return retailPosResult_(false, 'FETCH_FAILED', String(error && error.message || error));
  }
}

function getRetailPosDailyReport(token, date, branch) {
  try {
    var actor = retailPosActor_(token, false);
    var spreadsheet = retailPosGetSpreadsheet_();
    var salesSheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.sales.name);
    var targetBranch = branch || actor.store || 'RGSTBP';
    var targetDate = date || (new Date().toISOString().split('T')[0]);

    if (!salesSheet || salesSheet.getLastRow() <= 1) {
      return retailPosResult_(true, 'OK', 'Báo cáo ngày', {
        date: targetDate,
        branch: targetBranch,
        totalSales: 0,
        subtotal: 0,
        discount: 0,
        tax: 0,
        grandTotal: 0,
        paymentBreakdown: { CASH: 0, CARD: 0, BANK_TRANSFER: 0, DEPOSIT: 0 },
        invoicesCount: 0
      });
    }

    var salesData = salesSheet.getDataRange().getValues();
    var totalRev = 0;
    var totalSub = 0;
    var totalDisc = 0;
    var totalTax = 0;
    var count = 0;
    var payMap = { CASH: 0, CARD: 0, BANK_TRANSFER: 0, DEPOSIT: 0 };

    for (var i = 1; i < salesData.length; i++) {
      var row = salesData[i];
      var bDate = String(row[2] || '').trim();
      var bBranch = String(row[4] || '').trim();
      var status = String(row[9] || '').trim().toUpperCase();

      if (targetDate && bDate !== targetDate) continue;
      if (targetBranch && targetBranch !== 'ALL' && bBranch !== targetBranch) continue;
      if (status === 'VOID' || status === 'CANCELLED') continue;

      var grand = Number(row[13] || 0);
      var method = String(row[15] || 'CASH').trim().toUpperCase();

      totalSub += Number(row[10] || 0);
      totalDisc += Number(row[11] || 0);
      totalTax += Number(row[12] || 0);
      totalRev += grand;
      count++;

      if (payMap[method] !== undefined) payMap[method] += grand;
      else payMap[method] = grand;
    }

    return retailPosResult_(true, 'OK', 'Báo cáo bán hàng ngày ' + targetDate, {
      date: targetDate,
      branch: targetBranch,
      totalSales: count,
      subtotal: totalSub,
      discount: totalDisc,
      tax: totalTax,
      grandTotal: totalRev,
      paymentBreakdown: payMap,
      invoicesCount: count
    });
  } catch (error) {
    return retailPosResult_(false, 'DAILY_REPORT_FAILED', String(error && error.message || error));
  }
}
