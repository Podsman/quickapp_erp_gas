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
      'RequestHash', 'VatRequestJson', 'VatRequestStatus', 'RecoveryMessage'
    ]
  },
  lines: {
    name: 'RetailPOSSaleLines',
    headers: [
      'SchemaVersion', 'SaleId', 'LineId', 'Sku', 'Name', 'Unit', 'Quantity',
      'UnitPrice', 'LineDiscount', 'BillDiscount', 'TaxRuleId', 'TaxRate',
      'TaxableAmount', 'VatAmount', 'GrossAmount'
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

function retailPosGetSpreadsheet_() {
  return getPurchaseSpreadsheet_();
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
    throw new Error('SCHEMA_MISMATCH:' + definition.name + ' thiếu cột bắt buộc.');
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

function saveRetailPosBranchConfig(payload, token) {
  var lock;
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
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }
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
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'BRANCH_CONFIG_FAILED';
    console.error('saveRetailPosBranchConfig failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể lưu cấu hình chi nhánh POS.');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release branch configuration lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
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

function retailPosGetBranchConfig_(branch, sheet) {
  var data = sheet.getDataRange().getValues();
  var matches = [];
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').trim().toUpperCase() === branch) matches.push(data[i]);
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
  return { warehouse: String(row[1]).trim(), priceRegion: region, registers: registers };
}

function retailPosValidateRegister_(register, branchConfig) {
  if (!register || register.length > 80 || branchConfig.registers.indexOf(register.toLowerCase()) === -1) {
    throw new Error('REGISTER_FORBIDDEN: Quầy POS không được cấu hình cho chi nhánh này.');
  }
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
  var priceValue = matches[0][priceIdx];
  var price = typeof priceValue === 'number' ? priceValue : Number(String(priceValue || '').trim().replace(/[^\d.-]/g, ''));
  if (!isFinite(price) || price < 0 || Math.floor(price) !== price) {
    throw new Error('PRODUCT_PRICE: Giá bán chưa hợp lệ cho mã hàng ' + sku + '.');
  }
  var name = String(matches[0][nameIdx] || '').trim();
  var unit = String(matches[0][unitIdx] || '').trim();
  if (!name || !unit || price === 0) throw new Error('PRODUCT_CONFIGURATION: Thiếu tên, đơn vị hoặc giá bán cho mã hàng ' + sku + '.');
  return { sku: sku, name: name, unit: unit, price: price };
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

function retailPosCalculateLines_(items, billDiscount, businessDate, branchConfig, taxSheet, actor) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new Error('INVALID_LINES: Đơn hàng phải có từ 1 đến 100 dòng hàng.');
  }
  var mayDiscount = ['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'].includes(actor.role);
  var lines = [];
  var subtotal = 0;
  var lineDiscountTotal = 0;
  var masterValues = null;
  var taxRows = null;
  items.forEach(function(input) {
    var sku = String(input && input.sku || '').trim().toUpperCase();
    if (!sku || sku.length > 80) throw new Error('INVALID_SKU: Mã hàng không hợp lệ.');
    if (!masterValues) {
      var masterSheet = typeof getMasterDataSheet_ === 'function'
        ? getMasterDataSheet_()
        : retailPosGetSpreadsheet_().getSheetByName('MasterData');
      if (!masterSheet || masterSheet.getLastRow() < 2) throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
      masterValues = masterSheet.getDataRange().getValues();
    }
    var product = retailPosFindProduct_(sku, branchConfig, masterValues);
    var quantity = retailPosQuantity_(input.quantity);
    var grossBeforeDiscount = Math.round(product.price * quantity);
    var discount = Number(input.discountAmount || 0);
    if (!isFinite(discount) || discount < 0 || Math.floor(discount) !== discount || discount > grossBeforeDiscount) {
      throw new Error('INVALID_DISCOUNT: Chiết khấu dòng không hợp lệ.');
    }
    if (discount > 0 && !mayDiscount) throw new Error('FORBIDDEN_DISCOUNT: Vai trò hiện tại không được áp dụng chiết khấu.');
    if (!taxRows) taxRows = taxSheet.getDataRange().getValues();
    var taxRule = retailPosFindTaxRule_(sku, businessDate, taxSheet, taxRows);
    lines.push({
      sku: sku,
      name: product.name,
      unit: product.unit,
      quantity: quantity,
      unitPrice: product.price,
      lineDiscount: discount,
      grossBeforeBillDiscount: grossBeforeDiscount - discount,
      billDiscount: 0,
      taxRuleId: taxRule.id,
      taxRate: taxRule.rate
    });
    subtotal += grossBeforeDiscount;
    lineDiscountTotal += discount;
  });
  var maxBillDiscount = subtotal - lineDiscountTotal;
  billDiscount = Number(billDiscount || 0);
  if (!isFinite(billDiscount) || billDiscount < 0 || Math.floor(billDiscount) !== billDiscount || billDiscount > maxBillDiscount) {
    throw new Error('INVALID_DISCOUNT: Chiết khấu hóa đơn không hợp lệ.');
  }
  if (billDiscount > 0 && !mayDiscount) throw new Error('FORBIDDEN_DISCOUNT: Vai trò hiện tại không được áp dụng chiết khấu.');
  var taxableBase = maxBillDiscount;
  var allocatedDiscount = 0;
  var tax = 0;
  lines.forEach(function(line, index) {
    var allocated = taxableBase && billDiscount
      ? (index === lines.length - 1
        ? billDiscount - allocatedDiscount
        : Math.round(billDiscount * line.grossBeforeBillDiscount / taxableBase))
      : 0;
    allocatedDiscount += allocated;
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
    items: payload.items,
    billDiscount: payload.billDiscount || 0,
    payment: payload.payment,
    vatRequest: payload.vatRequest || null
  });
}

function retailPosBuildQuote_(payload, actor, spreadsheet) {
  var branch = String(payload.branch || actor.store || '').trim().toUpperCase();
  if (!branch || !(actor.isGlobal || actor.allowedStores.indexOf(branch) !== -1)) {
    throw new Error('BRANCH_FORBIDDEN: Không được phép bán tại chi nhánh này.');
  }
  var branchSheet = retailPosEnsureSheet_(spreadsheet, 'branches', false);
  var branchConfig = retailPosGetBranchConfig_(branch, branchSheet);
  retailPosValidateRegister_(String(payload.register || '').trim(), branchConfig);
  var businessDate = Utilities.formatDate(new Date(), retailPosTimeZone_(), 'yyyy-MM-dd');
  var taxSheet = retailPosEnsureSheet_(spreadsheet, 'taxRates', false);
  var warehouseSheet = retailPosEnsureSheet_(spreadsheet, 'warehouse', false);
  var totals = retailPosCalculateLines_(
    payload.items,
    payload.billDiscount,
    businessDate,
    branchConfig,
    taxSheet,
    actor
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
    totals: totals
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
      subtotal: quote.totals.subtotal,
      discount: quote.totals.discount,
      lineDiscounts: quote.totals.lineDiscounts,
      billDiscount: quote.totals.billDiscount,
      tax: quote.totals.tax,
      total: quote.totals.total,
      lines: quote.totals.lines.map(function(line) {
        return {
          sku: line.sku, name: line.name, unit: line.unit, quantity: line.quantity,
          unitPrice: line.unitPrice, discount: line.lineDiscount + line.billDiscount,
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
        subtotal: existing.row[10],
        discount: existing.row[11],
        tax: existing.row[12],
        total: existing.row[13],
        paymentMethod: existing.row[15],
        replayed: true
      });
    }

    var now = new Date();
    var businessDate = Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd');
    var taxSheet = retailPosEnsureSheet_(spreadsheet, 'taxRates', false);
    var warehouseSheet = retailPosEnsureSheet_(spreadsheet, 'warehouse', false);
    var totals = retailPosCalculateLines_(
      payload.items,
      payload.billDiscount,
      businessDate,
      branchConfig,
      taxSheet,
      actor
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
      register, actor.username, String(payload.customerName || 'Khách lẻ').trim().substring(0, 200),
      'POSTING', totals.subtotal, totals.discount, totals.tax, totals.total, status, method,
      key, requestHash, vatRequest ? JSON.stringify(vatRequest) : '',
      vatRequest ? 'PENDING_PROVIDER' : 'NOT_REQUESTED', ''
    ];
    salesSheet.appendRow(saleRow);
    var saleRowNumber = salesSheet.getLastRow();

    try {
      var lineRows = totals.lines.map(function(line, index) {
        return [
          RETAIL_POS_SCHEMA_VERSION_, saleId, String(index + 1), line.sku, line.name,
          line.unit, line.quantity, line.unitPrice, line.lineDiscount, line.billDiscount,
          line.taxRuleId, line.taxRate, line.taxableAmount, line.vatAmount, line.grossAmount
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
      subtotal: totals.subtotal,
      discount: totals.discount,
      tax: totals.tax,
      total: totals.total,
      paymentMethod: method,
      change: change,
      lines: totals.lines.map(function(line) {
        return {
          sku: line.sku, name: line.name, unit: line.unit, quantity: line.quantity,
          unitPrice: line.unitPrice, discount: line.lineDiscount + line.billDiscount,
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
  var lock;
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
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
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
  } catch (error) {
    if (error && error.success === false) return error;
    var raw = String(error && error.message || error);
    var code = raw.indexOf(':') > 0 ? raw.substring(0, raw.indexOf(':')) : 'TAX_CONFIG_FAILED';
    console.error('saveRetailPosTaxRate failed: ' + raw);
    return retailPosResult_(false, code, raw.indexOf(':') > 0 ? raw.substring(raw.indexOf(':') + 1).trim() : 'Không thể lưu cấu hình thuế.');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release tax configuration lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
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
