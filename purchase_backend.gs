const PURCHASE_SESSION_CACHE_PREFIX_ = 'purchase_session_';
const PURCHASE_SESSION_TTL_SECONDS_ = 21600;
const PURCHASE_SCHEMA_VERSION_ = 1;

const PURCHASE_SHEETS_ = {
  orders: {
    name: 'PurchaseOrders',
    headers: [
      'SchemaVersion', 'Id', 'OrderNumber', 'Branch', 'Warehouse', 'VendorCode', 'VendorName',
      'VendorTaxId', 'VendorAddress', 'ContactPerson', 'Phone', 'Email', 'BankAccount',
      'OrderDate', 'DeliveryDate', 'PaymentTerm', 'BuyerStaff', 'Note', 'Status', 'StatusText',
      'InvoiceForm', 'InvoiceSeries', 'InvoiceNumber', 'InvoiceDate', 'InvoiceLookupCode',
      'InvoiceProviderStatus',
      'ShippingCost', 'AllocationMethod', 'Subtotal', 'TotalDiscount', 'TotalVat', 'GrandTotal',
      'CreatedBy', 'CreatedAt', 'UpdatedBy', 'UpdatedAt', 'ApprovedBy', 'ApprovedAt',
      'Version', 'IdempotencyKey', 'RequestHash', 'ApprovalKey', 'ApprovalHash'
    ]
  },
  lines: {
    name: 'PurchaseOrderLines',
    headers: [
      'SchemaVersion', 'OrderId', 'OrderVersion', 'LineId', 'Code', 'Name', 'Unit',
      'Quantity', 'ReceivedQuantity', 'UnitPrice', 'DiscountPercent', 'DiscountAmount',
      'VatPercent', 'VatAmount', 'TotalAmount', 'DebitAccount', 'CreditAccount', 'Note'
    ]
  },
  receipts: {
    name: 'PurchaseReceipts',
    headers: [
      'SchemaVersion', 'ReceiptId', 'OrderId', 'OrderNumber', 'Branch', 'Warehouse',
      'ReceiptDate', 'VendorName', 'Deliverer', 'CreatedBy', 'CreatedAt', 'Status',
      'IdempotencyKey', 'RequestHash', 'Error'
    ]
  },
  receiptLines: {
    name: 'PurchaseReceiptLines',
    headers: [
      'SchemaVersion', 'ReceiptId', 'OrderId', 'OrderLineId', 'Code', 'Name', 'Unit',
      'Quantity', 'UnitPrice', 'Amount'
    ]
  },
  audit: {
    name: 'ErpAuditLog',
    headers: [
      'SchemaVersion', 'EventId', 'Timestamp', 'Actor', 'Branch', 'Action',
      'EntityType', 'EntityId', 'Summary'
    ]
  },
  vendorQuotes: {
    name: 'VendorQuotes',
    headers: [
      'SchemaVersion', 'QuoteId', 'VendorCode', 'VendorName', 'ItemCode', 'ItemName',
      'Unit', 'ListPrice', 'DiscountPercent', 'NetPrice', 'LeadTime', 'ValidUntil',
      'MinOrderQty', 'Rating', 'Note', 'Status', 'CreatedBy', 'CreatedAt', 'UpdatedBy', 'UpdatedAt'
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

function purchaseResult_(success, code, message, data) {
  var result = { success: success, code: code, message: message };
  if (success && data !== undefined) result.data = data;
  return result;
}

function purchaseGetVendorMasterData() {
  try {
    var spreadsheet = typeof getMasterSpreadsheet === 'function' ? getMasterSpreadsheet() : null;
    var sheet = spreadsheet && (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));
    if (!sheet) throw new Error('Không tìm thấy sheet Export trong Master Data.');

    var lastColumn = sheet.getLastColumn();
    if (lastColumn < 1) throw new Error('Sheet Query result không có hàng tiêu đề.');
    var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
      return String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
    });
    var codeColumn = headers.findIndex(function(header) {
      return ['vendor id', 'vendor code', 'supplier id', 'supplier code'].indexOf(header) !== -1;
    }) + 1;
    var nameColumn = headers.findIndex(function(header) {
      return ['vendor name', 'supplier name'].indexOf(header) !== -1;
    }) + 1;

    var groupCodeColumn = headers.findIndex(function(header) {
      return ['vendor group', 'supplier group', 'nhóm ncc'].indexOf(header) !== -1;
    }) + 1;
    var groupNameColumn = headers.lastIndexOf('vendor group') + 1;

    if (codeColumn === 0 && lastColumn >= 38) codeColumn = 38;
    if (nameColumn === 0 && lastColumn >= 39) nameColumn = 39;
    if (groupCodeColumn === 0 && lastColumn >= 40) groupCodeColumn = 40;
    if ((groupNameColumn === 0 || groupNameColumn === groupCodeColumn) && lastColumn >= 41) groupNameColumn = 41;
    if (codeColumn === 0 || nameColumn === 0) {
      throw new Error('Không tìm thấy cột Vendor ID/Vendor Name (hoặc cột AL/AM) trong Query result.');
    }

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return purchaseResult_(true, 'OK', 'Chưa có nhà cung cấp trong Master Data.', []);
    var rowCount = lastRow - 1;
    var codes = sheet.getRange(2, codeColumn, rowCount, 1).getValues();
    var names = sheet.getRange(2, nameColumn, rowCount, 1).getValues();
    var groupCodes = groupCodeColumn > 0 ? sheet.getRange(2, groupCodeColumn, rowCount, 1).getValues() : null;
    var groupNames = groupNameColumn > 0 ? sheet.getRange(2, groupNameColumn, rowCount, 1).getValues() : null;
    var seen = Object.create(null);
    var vendors = [];
    var invalidTokens = ['undefined', 'null', 'na', 'n/a', '#n/a', '-'];

    for (var rowIndex = 0; rowIndex < rowCount; rowIndex++) {
      var code = String(codes[rowIndex][0] == null ? '' : codes[rowIndex][0]).trim();
      var name = String(names[rowIndex][0] == null ? '' : names[rowIndex][0]).trim();
      var grpCode = groupCodes ? String(groupCodes[rowIndex][0] == null ? '' : groupCodes[rowIndex][0]).trim() : '';
      var grpName = groupNames ? String(groupNames[rowIndex][0] == null ? '' : groupNames[rowIndex][0]).trim() : '';
      var normalizedCode = code.toLowerCase();
      var normalizedName = name.toLowerCase();
      if (!code || !name ||
          invalidTokens.indexOf(normalizedCode) !== -1 ||
          invalidTokens.indexOf(normalizedName) !== -1 ||
          seen[normalizedCode]) continue;
      if (invalidTokens.indexOf(grpCode.toLowerCase()) !== -1) grpCode = '';
      if (invalidTokens.indexOf(grpName.toLowerCase()) !== -1) grpName = '';
      seen[normalizedCode] = true;
      var groupLabel = (grpCode && grpName && grpCode !== grpName) ? (grpCode + ' - ' + grpName) : (grpName || grpCode || 'Nhà cung cấp (Query result)');
      vendors.push({ id: code, code: code, name: name, group: groupLabel });
    }

    var resObj = purchaseResult_(true, 'OK', 'Đã tải danh sách nhà cung cấp từ Master Data.', vendors);
    resObj.vendors = vendors;
    return resObj;
  } catch (error) {
    return purchaseResult_(
      false,
      'MASTER_VENDOR_READ_FAILED',
      String(error && error.message || error)
    );
  }
}

function purchaseHash_(value) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value),
    Utilities.Charset.UTF_8
  );
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function purchaseSessionCacheKey_(token) {
  return PURCHASE_SESSION_CACHE_PREFIX_ + purchaseHash_(token);
}

function createPurchaseSession_(username, deviceId, tenantId, bootstrap) {
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!bootstrap && !normalizedDeviceId) throw new Error('ACTIVATION_REQUIRED: WebID chưa được kích hoạt.');
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put(
    purchaseSessionCacheKey_(token),
    JSON.stringify({
      username: String(username),
      deviceId: normalizedDeviceId || '',
      issuedAt: Date.now(),
      tenantId: String(tenantId || ''),
      bootstrap: bootstrap === true
    }),
    PURCHASE_SESSION_TTL_SECONDS_
  );
  if (tenantId && !bootstrap && typeof quickappTenantBindSessionToActiveUser_ === 'function') {
    quickappTenantBindSessionToActiveUser_(token);
  }
  return token;
}

function logoutPurchaseSession(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    return purchaseResult_(false, 'INVALID_SESSION', 'Phiên đăng nhập không hợp lệ.');
  }
  var cache = CacheService.getScriptCache();
  if (typeof quickappTenantContextCacheKey_ === 'function') {
    try {
      var contextKey = quickappTenantContextCacheKey_();
      if (cache.get(contextKey) === token) cache.remove(contextKey);
    } catch (ignored) {}
  }
  cache.remove(purchaseSessionCacheKey_(token));
  return purchaseResult_(true, 'OK', 'Đã đăng xuất phiên mua hàng.');
}

function getPurchaseSpreadsheet_() {
  if (typeof quickappTenantModeEnabled_ === 'function' && quickappTenantModeEnabled_()) {
    return quickappTenantSpreadsheetForCurrentSession_();
  }
  var spreadsheet = null;
  if (typeof SpreadsheetApp !== 'undefined') {
    spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  }
  if (!spreadsheet && typeof getMasterSpreadsheet === 'function') spreadsheet = getMasterSpreadsheet();
  if (!spreadsheet) throw new Error('Không truy cập được bảng tính ERP.');
  return spreadsheet;
}

function getPurchaseUserByName_(username, tenantId, allowInitializing) {
  var userSheetName = typeof USERS_SHEET_NAME !== 'undefined' ? USERS_SHEET_NAME : 'Users';
  var spreadsheet = tenantId && typeof quickappTenantSpreadsheetById_ === 'function'
    ? quickappTenantSpreadsheetById_(tenantId, allowInitializing === true)
    : getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(userSheetName);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = sheet.getDataRange().getValues();
  var target = String(username || '').trim().toLowerCase();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim().toLowerCase() === target) {
      return {
        row: rows[i],
        rowNumber: i + 1,
        headers: sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      };
    }
  }
  return null;
}

function getPurchaseActor_(token, allowedRoles, options) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token)) {
    return { error: purchaseResult_(false, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.') };
  }

  var cache;
  var session;
  try {
    cache = CacheService.getScriptCache();
    session = JSON.parse(cache.get(purchaseSessionCacheKey_(token)) || 'null');
  } catch (error) {
    return { error: purchaseResult_(false, 'SESSION_UNAVAILABLE', 'Không xác thực được phiên làm việc. Vui lòng thử lại.') };
  }
  if (!session || !session.username) {
    return { error: purchaseResult_(false, 'UNAUTHENTICATED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.') };
  }
  if (!session.bootstrap && !quickappActivationNormalizeDeviceId_(session.deviceId)) {
    return { error: purchaseResult_(false, 'ACTIVATION_REQUIRED', 'Phiên làm việc chưa được gắn với WebID đã kích hoạt. Vui lòng đăng nhập lại.') };
  }
  if (typeof quickappTenantModeEnabled_ === 'function' && quickappTenantModeEnabled_() &&
      !session.tenantId && !session.bootstrap) {
    return { error: purchaseResult_(false, 'TENANT_SESSION_REQUIRED', 'Phiên đăng nhập chưa được gắn với doanh nghiệp. Vui lòng đăng nhập lại.') };
  }
  if (!(options && options.allowExpiredActivation === true)) {
    try {
      if (session.bootstrap) {
        // The bootstrap session is created only inside the verified tenant setup flow.
      } else {
      if (!quickappActivationHasActiveBinding_(session.deviceId)) {
        return { error: purchaseResult_(false, 'ACTIVATION_REQUIRED', 'Key kích hoạt của WebID đã hết hạn hoặc bị thu hồi. Vui lòng kích hoạt lại.') };
      }
      }
    } catch (activationError) {
      Logger.log('Unable to verify purchase-session activation: ' + String(activationError && activationError.message || activationError));
      return { error: purchaseResult_(false, 'ACTIVATION_UNAVAILABLE', 'Không thể xác minh kích hoạt WebID lúc này.') };
    }
  }

  var user;
  try {
    user = getPurchaseUserByName_(session.username, session.tenantId, session.bootstrap);
  } catch (error) {
    return { error: purchaseResult_(false, 'USER_LOOKUP_FAILED', 'Không thể xác minh quyền người dùng lúc này.') };
  }
  if (!user) return { error: purchaseResult_(false, 'USER_NOT_FOUND', 'Tài khoản không còn được cấp quyền.') };
  if (!(options && options.allowMustChangePassword === true) &&
      typeof userAccessMustChangePassword_ === 'function' &&
      userAccessMustChangePassword_(user.headers, user.row)) {
    return { error: purchaseResult_(false, 'PASSWORD_CHANGE_REQUIRED', 'Bạn phải đổi mật khẩu trước khi sử dụng hệ thống.') };
  }

  var row = user.row;
  var status = String(row[14] || '').trim().toLowerCase();
  if (status && !['active', 'enabled', 'đang sử dụng', 'đang làm việc', '1', 'true'].includes(status)) {
    return { error: purchaseResult_(false, 'ACCOUNT_DISABLED', 'Tài khoản đã bị khóa hoặc ngừng hoạt động.') };
  }

  var role = String(row[2] || '').trim().toLowerCase();
  var store = String(row[4] || '').trim().toUpperCase();
  if (!store && ['admin', 'superadmin'].includes(role)) store = 'ALL';
  if (!role || !store) {
    return { error: purchaseResult_(false, 'USER_CONFIGURATION', 'Tài khoản thiếu vai trò hoặc mã chi nhánh trong cấu hình Users.') };
  }

  var allowedStoresRaw = String(row[36] || '').trim();
  var allowedStores = allowedStoresRaw
    ? allowedStoresRaw.split(/[,;|]/).map(function(value) { return value.trim().toUpperCase(); }).filter(Boolean)
    : [store];
  if (!allowedStores.length) allowedStores = [store];
  if (allowedStores.includes('ALL') && role !== 'admin' && role !== 'superadmin') {
    return { error: purchaseResult_(false, 'USER_CONFIGURATION', 'Chỉ tài khoản quản trị mới được gán phạm vi ALL.') };
  }

  if (allowedRoles && allowedRoles.indexOf(role) === -1) {
    return { error: purchaseResult_(false, 'FORBIDDEN', 'Vai trò hiện tại không được phép thực hiện thao tác này.') };
  }

  if (session.tenantId && !session.bootstrap &&
      typeof quickappTenantBindSessionToActiveUser_ === 'function') {
    quickappTenantBindSessionToActiveUser_(token);
  }

  return {
    actor: {
      username: String(row[0]),
      role: role,
      store: store,
      allowedStores: allowedStores,
      isGlobal: ['admin', 'superadmin'].includes(role) && allowedStores.includes('ALL'),
      tenantId: String(session.tenantId || '')
    }
  };
}

function purchaseRequireActor_(token, allowedRoles) {
  var result = getPurchaseActor_(token, allowedRoles);
  if (result.error) throw result.error;
  return result.actor;
}

function purchaseEnsureSheets_(createMissing) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var keys = Object.keys(PURCHASE_SHEETS_);
  var existing = {};

  keys.forEach(function(key) {
    var definition = PURCHASE_SHEETS_[key];
    var sheet = spreadsheet.getSheetByName(definition.name);
    existing[key] = sheet;
    if (sheet && sheet.getLastRow() > 0) {
      if (sheet.getLastColumn() < definition.headers.length) {
        throw new Error('SCHEMA_MISMATCH:' + definition.name + ' thiếu cột bắt buộc.');
      }
      var actual = sheet.getRange(1, 1, 1, definition.headers.length).getValues()[0];
      for (var i = 0; i < definition.headers.length; i++) {
        if (String(actual[i] || '').trim() !== definition.headers[i]) {
          throw new Error('SCHEMA_MISMATCH:' + definition.name + ' cột ' + (i + 1) + ' cần là ' + definition.headers[i] + '.');
        }
      }
    } else if (sheet && !createMissing) {
      throw new Error('SCHEMA_NOT_INITIALIZED:' + definition.name + ' chưa có tiêu đề.');
    } else if (!sheet && !createMissing) {
      throw new Error('SCHEMA_NOT_INITIALIZED:Thiếu bảng ' + definition.name + '. Admin cần chạy thiết lập ERP.');
    }
  });

  if (createMissing) {
    keys.forEach(function(key) {
      var definition = PURCHASE_SHEETS_[key];
      var sheet = existing[key] || spreadsheet.insertSheet(definition.name);
      if (sheet.getLastRow() === 0) {
        sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
        sheet.setFrozenRows(1);
      }
      existing[key] = sheet;
    });
  }
  return existing;
}

function purchaseEnsureSingleSheet_(sheetKey) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var definition = PURCHASE_SHEETS_[sheetKey];
  if (!definition) throw new Error('SCHEMA_NOT_FOUND: ' + sheetKey);
  var sheet = spreadsheet.getSheetByName(definition.name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(definition.name);
    sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function setupPurchaseBackend(token) {
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin']);
    if (!actor.isGlobal) return purchaseResult_(false, 'FORBIDDEN', 'Chỉ quản trị viên toàn hệ thống mới được khởi tạo cấu trúc dữ liệu.');
    purchaseEnsureSheets_(true);
    warehouseVoucherEnsureSheets_(true);
    warehouseVoucherEnsureLedgerMetadata_();
    return purchaseResult_(true, 'OK', 'Đã xác thực cấu trúc dữ liệu mua hàng và vòng đời chứng từ kho.');
  } catch (error) {
    if (error && error.success === false) return error;
    var message = String(error && error.message || error);
    return purchaseResult_(false, 'SETUP_FAILED', message.replace(/^Error:\s*/, ''));
  }
}

function purchaseTableRows_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).getValues();
  return values.map(function(row, index) {
    var record = {};
    PURCHASE_SHEETS_[Object.keys(PURCHASE_SHEETS_).find(function(key) {
      return PURCHASE_SHEETS_[key].name === sheet.getName();
    })].headers.forEach(function(header, column) {
      record[header] = row[column];
    });
    record._row = index + 2;
    return record;
  });
}

function purchaseLineObjects_(sheet, orderId, orderVersion) {
  return purchaseTableRows_(sheet).filter(function(row) {
    return String(row.OrderId) === String(orderId) && Number(row.OrderVersion) === Number(orderVersion);
  }).map(function(row) {
    return {
      lineId: String(row.LineId),
      code: String(row.Code),
      name: String(row.Name),
      unit: String(row.Unit),
      quantity: Number(row.Quantity),
      receivedQuantity: Number(row.ReceivedQuantity) || 0,
      unitPrice: Number(row.UnitPrice),
      discountPercent: Number(row.DiscountPercent),
      discountAmount: Number(row.DiscountAmount),
      vatPercent: Number(row.VatPercent),
      vatAmount: Number(row.VatAmount),
      totalAmount: Number(row.TotalAmount),
      debitAcc: String(row.DebitAccount),
      creditAcc: String(row.CreditAccount),
      note: String(row.Note || '')
    };
  });
}

function purchaseObjectFromRow_(row, lineSheet) {
  var result = {
    id: String(row.Id),
    orderNumber: String(row.OrderNumber),
    branch: String(row.Branch),
    warehouse: String(row.Warehouse),
    vendorCode: String(row.VendorCode),
    vendorName: String(row.VendorName),
    vendorTaxId: String(row.VendorTaxId || ''),
    vendorAddress: String(row.VendorAddress || ''),
    contactPerson: String(row.ContactPerson || ''),
    phone: String(row.Phone || ''),
    email: String(row.Email || ''),
    bankAccount: String(row.BankAccount || ''),
    orderDate: String(row.OrderDate),
    deliveryDate: String(row.DeliveryDate),
    paymentTerm: String(row.PaymentTerm || ''),
    buyerStaff: String(row.BuyerStaff || ''),
    note: String(row.Note || ''),
    status: String(row.Status),
    statusText: String(row.StatusText),
    invForm: String(row.InvoiceForm || ''),
    invSerial: String(row.InvoiceSeries || ''),
    invNumber: String(row.InvoiceNumber || ''),
    invDate: String(row.InvoiceDate || ''),
    invLookupCode: String(row.InvoiceLookupCode || ''),
    invProviderStatus: String(row.InvoiceProviderStatus || ''),
    shippingCost: Number(row.ShippingCost) || 0,
    allocationMethod: String(row.AllocationMethod || 'VALUE'),
    subtotal: Number(row.Subtotal) || 0,
    totalDiscount: Number(row.TotalDiscount) || 0,
    totalVat: Number(row.TotalVat) || 0,
    grandTotal: Number(row.GrandTotal) || 0,
    version: Number(row.Version),
    createdBy: String(row.CreatedBy),
    createdAt: row.CreatedAt,
    items: purchaseLineObjects_(lineSheet, row.Id, row.Version)
  };
  return result;
}

function purchaseBranchAllowed_(actor, branch) {
  var normalized = String(branch || '').trim().toUpperCase();
  return actor.isGlobal || actor.allowedStores.includes(normalized);
}

function purchaseGetOrders(token) {
  try {
    var actor = purchaseRequireActor_(token, null);
    var sheets;
    try {
      sheets = purchaseEnsureSheets_(false);
    } catch (schemaErr) {
      if (String(schemaErr && schemaErr.message || schemaErr).indexOf('SCHEMA_NOT_INITIALIZED') === 0) {
        if (actor.isGlobal) {
          sheets = purchaseEnsureSheets_(true);
        } else {
          return purchaseResult_(true, 'OK', 'Chưa có dữ liệu đơn mua hàng.', []);
        }
      } else {
        throw schemaErr;
      }
    }
    var orders = purchaseTableRows_(sheets.orders);
    var visible = orders.filter(function(row) {
      return actor.isGlobal || purchaseBranchAllowed_(actor, row.Branch);
    }).map(function(row) {
      return purchaseObjectFromRow_(row, sheets.lines);
    });
    visible.sort(function(a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    return purchaseResult_(true, 'OK', 'Đã tải đơn mua hàng.', visible);
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'PURCHASE_READ_FAILED', String(error && error.message || error));
  }
}

function purchaseValidateDate_(value, fieldName) {
  var text = String(value || '');
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) throw purchaseResult_(false, 'VALIDATION', fieldName + ' không hợp lệ.');
  var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
    throw purchaseResult_(false, 'VALIDATION', fieldName + ' không tồn tại.');
  }
  return text;
}

function purchaseKnownWarehouses_() {
  var names = [];
  var warehouseSheetName = typeof WAREHOUSE_CONFIG !== 'undefined' ? WAREHOUSE_CONFIG : 'Config_Warehouse';
  var sheet = getPurchaseSpreadsheet_().getSheetByName(warehouseSheetName);
  if (!sheet || sheet.getLastRow() < 2) return names;
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var c0 = String(rows[i][0] || '').trim(); // Details Store (Cột A)
    var c1 = String(rows[i][1] || '').trim(); // Dept (Cột B)
    var c2 = String(rows[i][2] || '').trim(); // Warehouse (Cột C)
    [c0, c1, c2, c0 + ' (' + c1 + ')', c1 + ' - ' + c0, c0 + ' - ' + c1, c2 + ' ' + c0, c1 + ' - ' + c0, c2 + ' - ' + c0].forEach(function(value) {
      var text = String(value || '').trim();
      if (text && names.indexOf(text) === -1) names.push(text);
    });
  }
  return names;
}

function purchaseGetWarehouseMasterData(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var warehouseSheetName = typeof WAREHOUSE_CONFIG !== 'undefined' ? WAREHOUSE_CONFIG : 'Config_Warehouse';
    var sheet = ss.getSheetByName(warehouseSheetName);
    if (!sheet || sheet.getLastRow() < 2) {
      return purchaseResult_(true, 'OK', 'Chưa có cấu hình kho trong CSDL.', []);
    }
    var rows = sheet.getDataRange().getValues();
    var warehouses = [];
    var seen = {};
    for (var i = 1; i < rows.length; i++) {
      var detailsStore = String(rows[i][0] || '').trim(); // Cột A: Details Store
      var deptCode = String(rows[i][1] || '').trim().toUpperCase(); // Cột B: Dept (Mã store)
      var whCode = String(rows[i][2] || '').trim();       // Cột C: Warehouse
      var siteCode = String(rows[i][3] || '').trim();     // Cột D: Site
      if (!detailsStore && !deptCode && !whCode) continue;
      var key = (deptCode + '_' + detailsStore).toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      warehouses.push({
        label: detailsStore + (deptCode ? ' (' + deptCode + ')' : ''),
        detailsStore: detailsStore,
        storeName: detailsStore,
        code: deptCode,
        dept: deptCode,
        deptCode: deptCode,
        warehouseCode: whCode || deptCode || 'S01_17',
        site: siteCode
      });
    }
    var res = purchaseResult_(true, 'OK', 'Đã tải danh sách kho từ CSDL.', warehouses);
    res.warehouses = warehouses;
    return res;
  } catch (error) {
    return purchaseResult_(false, 'WAREHOUSE_READ_FAILED', String(error && error.message || error));
  }
}

function purchaseNormalizeOrder_(input, actor) {
  if (!input || typeof input !== 'object') throw purchaseResult_(false, 'VALIDATION', 'Thiếu dữ liệu đơn mua hàng.');
  var orderNumber = String(input.orderNumber || '').trim();
  var vendorCode = String(input.vendorCode || '').trim();
  var vendorName = String(input.vendorName || '').trim();
  var warehouse = String(input.warehouse || '').trim();
  var orderDate = purchaseValidateDate_(input.orderDate, 'Ngày đặt hàng');
  var deliveryDate = purchaseValidateDate_(input.deliveryDate, 'Hạn giao hàng');
  if (deliveryDate < orderDate) throw purchaseResult_(false, 'VALIDATION', 'Hạn giao hàng không được trước ngày đặt hàng.');
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(orderNumber)) throw purchaseResult_(false, 'VALIDATION', 'Mã đơn PO không hợp lệ.');
  if (!vendorCode || vendorCode.length > 50 || !vendorName || vendorName.length > 250) {
    throw purchaseResult_(false, 'VALIDATION', 'Cần chọn nhà cung cấp hợp lệ.');
  }
  if (!purchaseKnownWarehouses_().includes(warehouse)) throw purchaseResult_(false, 'VALIDATION', 'Kho tiếp nhận không có trong cấu hình kho.');

  var inputLines = Array.isArray(input.items) ? input.items : [];
  if (!inputLines.length || inputLines.length > 500) throw purchaseResult_(false, 'VALIDATION', 'Đơn PO cần có từ 1 đến 500 dòng hàng.');
  var subtotal = 0;
  var totalDiscount = 0;
  var totalVat = 0;
  var lines = inputLines.map(function(item, index) {
    var code = String(item && item.code || '').trim();
    var name = String(item && item.name || '').trim();
    var unit = String(item && item.unit || '').trim();
    var quantity = Number(item && item.quantity);
    var unitPrice = Number(item && item.unitPrice);
    var discountPercent = Number(item && item.discountPercent || 0);
    var vatPercent = Number(item && item.vatPercent || 0);
    if (!code || code.length > 100 || !name || name.length > 300 || !unit || unit.length > 40) {
      throw purchaseResult_(false, 'VALIDATION', 'Dòng ' + (index + 1) + ' thiếu mã, tên hoặc đơn vị tính.');
    }
    if (!isFinite(quantity) || quantity <= 0 || quantity > 1000000000 ||
        !isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000000000 ||
        !isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100 ||
        !isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) {
      throw purchaseResult_(false, 'VALIDATION', 'Số lượng, đơn giá, chiết khấu hoặc thuế suất dòng ' + (index + 1) + ' không hợp lệ.');
    }
    var gross = Math.round(quantity * unitPrice);
    var discountAmount = Math.round(gross * discountPercent / 100);
    var net = gross - discountAmount;
    var vatAmount = Math.round(net * vatPercent / 100);
    subtotal += gross;
    totalDiscount += discountAmount;
    totalVat += vatAmount;
    return {
      lineId: 'L' + String(index + 1).padStart(4, '0'),
      code: code,
      name: name,
      unit: unit,
      quantity: quantity,
      receivedQuantity: 0,
      unitPrice: Math.round(unitPrice),
      discountPercent: discountPercent,
      discountAmount: discountAmount,
      vatPercent: vatPercent,
      vatAmount: vatAmount,
      totalAmount: net + vatAmount,
      debitAcc: String(item.debitAcc || '1561').trim(),
      creditAcc: String(item.creditAcc || '331').trim(),
      note: String(item.note || '').slice(0, 500)
    };
  });
  var shippingCost = Number(input.shippingCost || 0);
  if (!isFinite(shippingCost) || shippingCost < 0 || shippingCost > 1000000000000) {
    throw purchaseResult_(false, 'VALIDATION', 'Chi phí vận chuyển không hợp lệ.');
  }
  var normalized = {
    id: String(input.id || '').trim(),
    orderNumber: orderNumber,
    branch: (actor.isGlobal && input.branch) ? String(input.branch).trim().toUpperCase() : (actor.store !== 'ALL' ? actor.store : (String(input.branch || '').trim().toUpperCase() || 'ALL')),
    warehouse: warehouse,
    vendorCode: vendorCode,
    vendorName: vendorName,
    vendorTaxId: String(input.vendorTaxId || '').trim().slice(0, 50),
    vendorAddress: String(input.vendorAddress || '').trim().slice(0, 500),
    contactPerson: String(input.contactPerson || '').trim().slice(0, 150),
    phone: String(input.phone || '').trim().slice(0, 50),
    email: String(input.email || '').trim().slice(0, 150),
    bankAccount: String(input.bankAccount || '').trim().slice(0, 150),
    orderDate: orderDate,
    deliveryDate: deliveryDate,
    paymentTerm: String(input.paymentTerm || 'CREDIT_30').trim(),
    buyerStaff: actor.username,
    note: String(input.note || '').trim().slice(0, 1000),
    invForm: String(input.invForm || '').trim().slice(0, 20),
    invSerial: String(input.invSerial || '').trim().slice(0, 30),
    invNumber: String(input.invNumber || '').trim().slice(0, 50),
    invDate: input.invDate ? purchaseValidateDate_(input.invDate, 'Ngày hóa đơn') : '',
    invLookupCode: String(input.invLookupCode || '').trim().slice(0, 100),
    invProviderStatus: String(input.invProviderStatus || '').trim().toUpperCase().slice(0, 30),
    shippingCost: Math.round(shippingCost),
    allocationMethod: String(input.allocationMethod || 'VALUE').trim(),
    subtotal: subtotal,
    totalDiscount: totalDiscount,
    totalVat: totalVat,
    grandTotal: subtotal - totalDiscount + totalVat,
    items: lines
  };
  return normalized;
}

function purchaseAppendAudit_(sheet, actor, action, entityType, entityId, summary) {
  sheet.appendRow([
    PURCHASE_SCHEMA_VERSION_, Utilities.getUuid(), new Date(), actor.username, actor.store,
    action, entityType, entityId, String(summary || '').slice(0, 1000)
  ]);
}

function purchaseOrderRow_(order, metadata) {
  return [
    PURCHASE_SCHEMA_VERSION_, order.id, order.orderNumber, order.branch, order.warehouse,
    order.vendorCode, order.vendorName, order.vendorTaxId, order.vendorAddress,
    order.contactPerson, order.phone, order.email, order.bankAccount, order.orderDate,
    order.deliveryDate, order.paymentTerm, order.buyerStaff, order.note, metadata.status,
    metadata.statusText, order.invForm, order.invSerial, order.invNumber, order.invDate,
    order.invLookupCode, order.invProviderStatus, order.shippingCost, order.allocationMethod, order.subtotal,
    order.totalDiscount, order.totalVat, order.grandTotal, metadata.createdBy,
    metadata.createdAt, metadata.updatedBy, metadata.updatedAt, metadata.approvedBy,
    metadata.approvedAt, metadata.version, metadata.idempotencyKey, metadata.requestHash,
    metadata.approvalKey, metadata.approvalHash
  ];
}

function purchaseLineRows_(order, orderVersion) {
  return order.items.map(function(item) {
    return [
      PURCHASE_SCHEMA_VERSION_, order.id, orderVersion, item.lineId, item.code, item.name,
      item.unit, item.quantity, item.receivedQuantity, item.unitPrice, item.discountPercent,
      item.discountAmount, item.vatPercent, item.vatAmount, item.totalAmount, item.debitAcc,
      item.creditAcc, item.note
    ];
  });
}

function purchaseSaveOrder(payload, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'purchasing', 'buyer']);
    var idempotencyKey = String(payload && payload.idempotencyKey || '');
    if (!/^[a-f0-9-]{32,64}$/i.test(idempotencyKey)) {
      return purchaseResult_(false, 'IDEMPOTENCY_REQUIRED', 'Thiếu mã chống gửi trùng hợp lệ.');
    }
    var sheets;
    try {
      sheets = purchaseEnsureSheets_(false);
    } catch (schemaErr) {
      if (String(schemaErr && schemaErr.message || schemaErr).indexOf('SCHEMA_NOT_INITIALIZED') === 0) {
        sheets = purchaseEnsureSheets_(true);
      } else {
        throw schemaErr;
      }
    }
    var incoming = purchaseNormalizeOrder_(payload.order, actor);
    var requestHash = purchaseHash_(JSON.stringify(incoming));
    lock.waitLock(10000);
    var orderRows = purchaseTableRows_(sheets.orders);
    var duplicate = orderRows.find(function(row) { return String(row.IdempotencyKey) === idempotencyKey; });
    if (duplicate) {
      if (String(duplicate.RequestHash) !== requestHash) return purchaseResult_(false, 'IDEMPOTENCY_CONFLICT', 'Mã chống gửi trùng đã được dùng cho yêu cầu khác.');
      var savedLines = purchaseLineObjects_(sheets.lines, duplicate.Id, duplicate.Version);
      if (Number(duplicate.Version) < 1 || savedLines.length !== incoming.items.length) {
        return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Đơn PO đang thiếu dòng hàng hoặc cần đối soát trước khi tiếp tục.');
      }
      return purchaseResult_(true, 'OK', 'Yêu cầu đã được xử lý trước đó.', purchaseObjectFromRow_(duplicate, sheets.lines));
    }

    var existing = incoming.id ? orderRows.find(function(row) { return String(row.Id) === incoming.id; }) : null;
    var now = new Date();
    var version = 1;
    var metadata = {
      status: 'PENDING', statusText: 'Chờ duyệt', createdBy: actor.username,
      createdAt: now, updatedBy: actor.username, updatedAt: now, approvedBy: '',
      approvedAt: '', version: version, idempotencyKey: idempotencyKey,
      requestHash: requestHash, approvalKey: '', approvalHash: ''
    };
    if (existing) {
      if (!purchaseBranchAllowed_(actor, existing.Branch)) return purchaseResult_(false, 'FORBIDDEN', 'Không có quyền truy cập chi nhánh của đơn PO.');
      if (String(existing.Status) !== 'PENDING') return purchaseResult_(false, 'INVALID_STATE', 'Chỉ đơn PO chờ duyệt mới được chỉnh sửa.');
      if (String(existing.CreatedBy) !== actor.username && !['admin', 'superadmin'].includes(actor.role)) {
        return purchaseResult_(false, 'FORBIDDEN', 'Chỉ người lập đơn hoặc quản trị viên được sửa đơn PO.');
      }
      if (Number(payload.expectedVersion) !== Number(existing.Version)) return purchaseResult_(false, 'VERSION_CONFLICT', 'Đơn PO đã được người khác cập nhật. Hãy tải lại dữ liệu.');
      version = Number(existing.Version) + 1;
      metadata.status = existing.Status;
      metadata.statusText = existing.StatusText;
      metadata.createdBy = existing.CreatedBy;
      metadata.createdAt = existing.CreatedAt;
      metadata.approvedBy = existing.ApprovedBy;
      metadata.approvedAt = existing.ApprovedAt;
      metadata.version = version;
      metadata.approvalKey = existing.ApprovalKey;
      metadata.approvalHash = existing.ApprovalHash;
      incoming.branch = String(existing.Branch);
      incoming.id = String(existing.Id);
      var orphanedLines = purchaseLineObjects_(sheets.lines, existing.Id, version);
      if (orphanedLines.length) {
        return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Đơn PO có dữ liệu dở dang ở phiên bản tiếp theo; cần đối soát trước khi sửa.');
      }
    } else {
      if (incoming.id) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn PO cần chỉnh sửa.');
      if (orderRows.some(function(row) { return String(row.OrderNumber).toLowerCase() === incoming.orderNumber.toLowerCase(); })) {
        return purchaseResult_(false, 'DUPLICATE_ORDER', 'Mã đơn PO đã tồn tại.');
      }
      incoming.id = Utilities.getUuid();
    }

    var newOrderNumberConflict = orderRows.some(function(row) {
      return String(row.OrderNumber).toLowerCase() === incoming.orderNumber.toLowerCase() && String(row.Id) !== incoming.id;
    });
    if (newOrderNumberConflict) return purchaseResult_(false, 'DUPLICATE_ORDER', 'Mã đơn PO đã tồn tại.');
    metadata.version = version;

    var newLines = purchaseLineRows_(incoming, version);
    if (existing) {
      sheets.lines.getRange(sheets.lines.getLastRow() + 1, 1, newLines.length, newLines[0].length).setValues(newLines);
      sheets.orders.getRange(existing._row, 1, 1, PURCHASE_SHEETS_.orders.headers.length)
        .setValues([purchaseOrderRow_(incoming, metadata)]);
    } else {
      sheets.orders.appendRow(purchaseOrderRow_(incoming, metadata));
      sheets.lines.getRange(sheets.lines.getLastRow() + 1, 1, newLines.length, newLines[0].length).setValues(newLines);
    }
    purchaseAppendAudit_(sheets.audit, actor, existing ? 'UPDATE_DRAFT' : 'CREATE_DRAFT', 'PURCHASE_ORDER', incoming.id,
      'PO ' + incoming.orderNumber + ' version ' + version);
    return purchaseResult_(true, 'OK', 'Đã lưu đơn mua hàng.', purchaseObjectFromRow_({
      Id: incoming.id, OrderNumber: incoming.orderNumber, Branch: incoming.branch,
      Warehouse: incoming.warehouse, VendorCode: incoming.vendorCode, VendorName: incoming.vendorName,
      VendorTaxId: incoming.vendorTaxId, VendorAddress: incoming.vendorAddress, ContactPerson: incoming.contactPerson,
      Phone: incoming.phone, Email: incoming.email, BankAccount: incoming.bankAccount, OrderDate: incoming.orderDate,
      DeliveryDate: incoming.deliveryDate, PaymentTerm: incoming.paymentTerm, BuyerStaff: incoming.buyerStaff,
      Note: incoming.note, Status: metadata.status, StatusText: metadata.statusText, InvoiceForm: incoming.invForm,
      InvoiceSeries: incoming.invSerial, InvoiceNumber: incoming.invNumber, InvoiceDate: incoming.invDate,
      InvoiceLookupCode: incoming.invLookupCode, InvoiceProviderStatus: incoming.invProviderStatus,
      ShippingCost: incoming.shippingCost, AllocationMethod: incoming.allocationMethod,
      Subtotal: incoming.subtotal, TotalDiscount: incoming.totalDiscount, TotalVat: incoming.totalVat,
      GrandTotal: incoming.grandTotal, Version: version, CreatedBy: metadata.createdBy
    }, sheets.lines));
  } catch (error) {
    if (error && error.success === false) return error;
    var message = String(error && error.message || error);
    return purchaseResult_(false, 'PURCHASE_SAVE_FAILED', message.replace(/^Error:\s*/, ''));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function purchaseApproveOrder(request, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'purchasing_manager']);
    var poId = String(request && request.poId || '');
    var idempotencyKey = String(request && request.idempotencyKey || '');
    if (!poId || !/^[a-f0-9-]{32,64}$/i.test(idempotencyKey)) {
      return purchaseResult_(false, 'VALIDATION', 'Thiếu mã PO hoặc mã chống gửi trùng.');
    }
    var requestHash = purchaseHash_(poId);
    var sheets;
    try {
      sheets = purchaseEnsureSheets_(false);
    } catch (schemaErr) {
      if (String(schemaErr && schemaErr.message || schemaErr).indexOf('SCHEMA_NOT_INITIALIZED') === 0) {
        sheets = purchaseEnsureSheets_(true);
      } else {
        throw schemaErr;
      }
    }
    lock.waitLock(10000);
    var rows = purchaseTableRows_(sheets.orders);
    var order = rows.find(function(row) { return String(row.Id) === poId; });
    if (!order) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn PO.');
    if (!purchaseBranchAllowed_(actor, order.Branch)) return purchaseResult_(false, 'FORBIDDEN', 'Không có quyền duyệt chi nhánh của đơn PO.');
    if (String(order.ApprovalKey) === idempotencyKey && String(order.ApprovalHash) === requestHash) {
      return purchaseResult_(true, 'OK', 'Đơn PO đã được duyệt trước đó.', purchaseObjectFromRow_(order, sheets.lines));
    }
    if (String(order.Status) !== 'PENDING') return purchaseResult_(false, 'INVALID_STATE', 'Chỉ đơn chờ duyệt mới được phê duyệt.');
    if (String(order.CreatedBy) === actor.username) return purchaseResult_(false, 'SEGREGATION_OF_DUTIES', 'Người lập đơn không được tự phê duyệt.');
    if (Number(request.expectedVersion) !== Number(order.Version)) return purchaseResult_(false, 'VERSION_CONFLICT', 'Đơn PO đã thay đổi. Hãy tải lại dữ liệu.');
    var approvedLines = purchaseLineObjects_(sheets.lines, order.Id, order.Version);
    if (!approvedLines.length) return purchaseResult_(false, 'DATA_INTEGRITY', 'Không tìm thấy dòng hàng của PO ở phiên bản hiện tại.');
    order.Status = 'APPROVED';
    order.StatusText = 'Đã duyệt';
    order.ApprovedBy = actor.username;
    order.ApprovedAt = new Date();
    order.UpdatedBy = actor.username;
    order.UpdatedAt = new Date();
    order.ApprovalKey = idempotencyKey;
    order.ApprovalHash = requestHash;
    var values = purchaseOrderRowFromRecord_(order);
    sheets.orders.getRange(order._row, 1, 1, values.length).setValues([values]);
    purchaseAppendAudit_(sheets.audit, actor, 'APPROVE', 'PURCHASE_ORDER', poId, 'PO ' + order.OrderNumber + ' version ' + order.Version);
    return purchaseResult_(true, 'OK', 'Đã phê duyệt đơn mua hàng.', purchaseObjectFromRow_(order, sheets.lines));
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'APPROVAL_FAILED', String(error && error.message || error));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function purchaseOrderRowFromRecord_(order) {
  return PURCHASE_SHEETS_.orders.headers.map(function(header) {
    return header === 'SchemaVersion' ? PURCHASE_SCHEMA_VERSION_ : order[header];
  });
}

function purchasePostReceipt(request, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'warehouse', 'storekeeper']);
    var poId = String(request && request.poId || '');
    var idempotencyKey = String(request && request.idempotencyKey || '');
    if (!poId || !/^[a-f0-9-]{32,64}$/i.test(idempotencyKey)) {
      return purchaseResult_(false, 'VALIDATION', 'Thiếu mã PO hoặc mã chống gửi trùng.');
    }
    var receiptDate = purchaseValidateDate_(request.receiptDate, 'Ngày thực nhập');
    var warehouse = String(request.warehouse || '').trim();
    var deliverer = String(request.deliverer || '').trim().slice(0, 150);
    var quantities = Array.isArray(request.lines) ? request.lines : [];
    if (!warehouse || !deliverer || !quantities.length) {
      return purchaseResult_(false, 'VALIDATION', 'Cần có kho, người giao và ít nhất một dòng nhập kho.');
    }
    if (!purchaseKnownWarehouses_().includes(warehouse)) return purchaseResult_(false, 'VALIDATION', 'Kho nhận không có trong cấu hình kho.');

    var requestHash = purchaseHash_(JSON.stringify({
      poId: poId, receiptDate: receiptDate, warehouse: warehouse,
      deliverer: deliverer, lines: quantities
    }));
    var sheets;
    try {
      sheets = purchaseEnsureSheets_(false);
    } catch (schemaErr) {
      if (String(schemaErr && schemaErr.message || schemaErr).indexOf('SCHEMA_NOT_INITIALIZED') === 0) {
        sheets = purchaseEnsureSheets_(true);
      } else {
        throw schemaErr;
      }
    }
    lock.waitLock(10000);
    var receiptRows = purchaseTableRows_(sheets.receipts);
    var duplicate = receiptRows.find(function(row) { return String(row.IdempotencyKey) === idempotencyKey; });
    if (duplicate) {
      if (String(duplicate.RequestHash) !== requestHash) return purchaseResult_(false, 'IDEMPOTENCY_CONFLICT', 'Mã chống gửi trùng đã được dùng cho phiếu khác.');
      if (!purchaseBranchAllowed_(actor, duplicate.Branch)) return purchaseResult_(false, 'FORBIDDEN', 'Không có quyền truy cập chi nhánh của phiếu nhập.');
      if (String(duplicate.Status) !== 'POSTED') return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Phiếu nhập đang ở trạng thái dở dang; cần đối soát trước khi thử lại.');
      return purchaseResult_(true, 'OK', 'Phiếu nhập đã được ghi sổ trước đó.', {
        receiptId: duplicate.ReceiptId, orderId: duplicate.OrderId, status: duplicate.Status
      });
    }

    var orderRows = purchaseTableRows_(sheets.orders);
    var order = orderRows.find(function(row) { return String(row.Id) === poId; });
    if (!order) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn PO.');
    if (!purchaseBranchAllowed_(actor, order.Branch)) return purchaseResult_(false, 'FORBIDDEN', 'Không có quyền nhập kho cho chi nhánh của đơn PO.');
    var unresolvedReceipt = receiptRows.find(function(row) {
      return String(row.OrderId) === poId && String(row.Status) !== 'POSTED';
    });
    if (unresolvedReceipt) {
      return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Đơn PO có phiếu nhập dở dang ' + unresolvedReceipt.ReceiptId + '; cần đối soát trước khi ghi sổ tiếp.');
    }
    if (String(order.Status) !== 'APPROVED') return purchaseResult_(false, 'INVALID_STATE', 'Chỉ đơn PO đã duyệt mới được nhập kho.');
    if (String(order.Warehouse) !== warehouse) return purchaseResult_(false, 'WAREHOUSE_MISMATCH', 'Kho nhập phải trùng với kho đã duyệt trên đơn PO.');
    var lines = purchaseLineObjects_(sheets.lines, order.Id, order.Version);
    if (!lines.length) return purchaseResult_(false, 'DATA_INTEGRITY', 'Đơn PO không có dòng hàng ở phiên bản hiện tại.');

    var orderLineMap = {};
    lines.forEach(function(line) { orderLineMap[line.lineId] = line; });
    var seen = {};
    var normalizedLines = quantities.map(function(inputLine) {
      var lineId = String(inputLine && inputLine.lineId || '');
      var quantity = Number(inputLine && inputLine.quantity);
      var orderLine = orderLineMap[lineId];
      if (!orderLine || seen[lineId]) throw purchaseResult_(false, 'VALIDATION', 'Dòng nhập không hợp lệ hoặc bị trùng.');
      if (!isFinite(quantity) || quantity <= 0) throw purchaseResult_(false, 'VALIDATION', 'Số lượng thực nhập phải lớn hơn 0.');
      if (quantity > orderLine.quantity - orderLine.receivedQuantity) {
        throw purchaseResult_(false, 'OVER_RECEIPT', 'Số lượng nhập vượt phần còn lại của mã ' + orderLine.code + '.');
      }
      seen[lineId] = true;
      return {
        orderLine: orderLine,
        quantity: quantity,
        amount: Math.round(quantity * orderLine.unitPrice)
      };
    });

    var timezone = typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC');
    var receiptId = 'PNK-MH-' + Utilities.formatDate(new Date(), timezone, 'yyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();
    var createdAt = new Date();
    sheets.receipts.appendRow([
      PURCHASE_SCHEMA_VERSION_, receiptId, order.Id, order.OrderNumber, order.Branch,
      warehouse, receiptDate, String(order.VendorName), deliverer, actor.username, createdAt,
      'PREPARING', idempotencyKey, requestHash, ''
    ]);
    var receiptRow = sheets.receipts.getLastRow();
    try {
      var receiptLineRows = normalizedLines.map(function(line) {
        return [
          PURCHASE_SCHEMA_VERSION_, receiptId, order.Id, line.orderLine.lineId,
          line.orderLine.code, line.orderLine.name, line.orderLine.unit, line.quantity,
          line.orderLine.unitPrice, line.amount
        ];
      });
      sheets.receiptLines.getRange(sheets.receiptLines.getLastRow() + 1, 1, receiptLineRows.length, receiptLineRows[0].length)
        .setValues(receiptLineRows);

      var latestLines = purchaseLineObjects_(sheets.lines, order.Id, order.Version);
      var receivedByLine = {};
      normalizedLines.forEach(function(line) {
        receivedByLine[line.orderLine.lineId] = line.quantity;
      });
      var nextVersion = Number(order.Version) + 1;
      var nextOrder = purchaseOrderRecordToObject_(order);
      nextOrder.Version = nextVersion;
      nextOrder.UpdatedBy = actor.username;
      nextOrder.UpdatedAt = new Date();
      nextOrder.Status = 'APPROVED';
      nextOrder.StatusText = 'Đã duyệt - Nhập một phần';
      var allReceived = true;
      latestLines.forEach(function(line) {
        var delta = receivedByLine[line.lineId] || 0;
        line.receivedQuantity += delta;
        if (line.receivedQuantity > line.quantity) throw new Error('Concurrent over-receipt detected for ' + line.code);
        if (line.receivedQuantity < line.quantity) allReceived = false;
      });
      if (allReceived) {
        nextOrder.Status = 'RECEIVED';
        nextOrder.StatusText = 'Đã nhập kho';
      }
      var nextLineRows = latestLines.map(function(line) {
        return [
          PURCHASE_SCHEMA_VERSION_, order.Id, nextVersion, line.lineId, line.code,
          line.name, line.unit, line.quantity, line.receivedQuantity, line.unitPrice,
          line.discountPercent, line.discountAmount, line.vatPercent, line.vatAmount,
          line.totalAmount, line.debitAcc, line.creditAcc, line.note
        ];
      });
      sheets.lines.getRange(sheets.lines.getLastRow() + 1, 1, nextLineRows.length, nextLineRows[0].length).setValues(nextLineRows);

      sheets.orders.getRange(order._row, 1, 1, PURCHASE_SHEETS_.orders.headers.length)
        .setValues([purchaseOrderRowFromRecord_(nextOrder)]);

      var warehouseRows = normalizedLines.map(function(line) {
        return [
          createdAt, 'IMPORT', line.orderLine.code, line.orderLine.name, line.orderLine.unit,
          line.quantity, actor.username, order.Branch, order.VendorName,
          '[' + receiptId + '] PO:' + order.OrderNumber + ' • ' + deliverer,
          receiptDate, 'COMPLETED', order.VendorName
        ];
      });
      sheets.warehouse.getRange(sheets.warehouse.getLastRow() + 1, 1, warehouseRows.length, warehouseRows[0].length)
        .setValues(warehouseRows);
      sheets.receipts.getRange(receiptRow, 12).setValue('POSTED');
      purchaseAppendAudit_(sheets.audit, actor, 'RECEIVE', 'PURCHASE_RECEIPT', receiptId,
        'PO ' + order.OrderNumber + '; lines ' + normalizedLines.length);
      return purchaseResult_(true, 'OK', 'Đã ghi sổ phiếu nhập kho ' + receiptId + '.', {
        receiptId: receiptId, orderId: order.Id, orderNumber: order.OrderNumber,
        status: nextOrder.Status, version: nextVersion
      });
    } catch (writeError) {
      sheets.receipts.getRange(receiptRow, 12).setValue('RECOVERY_REQUIRED');
      sheets.receipts.getRange(receiptRow, 15).setValue(String(writeError && writeError.message || writeError).slice(0, 500));
      return purchaseResult_(false, 'RECOVERY_REQUIRED', 'Không hoàn tất được ghi sổ phiếu nhập. Mã đối soát: ' + receiptId + '. Không gửi lại với mã khác; cần kiểm tra các sheet receipt, PO và WarehouseLog.');
    }
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'RECEIPT_FAILED', String(error && error.message || error));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function purchaseOrderRecordToObject_(row) {
  var result = {};
  PURCHASE_SHEETS_.orders.headers.forEach(function(header) {
    result[header] = row[header];
  });
  return result;
}

function purchaseGetApAging(token) {
  try {
    var ordersRes = purchaseGetOrders(token);
    var orders = Array.isArray(ordersRes.data) ? ordersRes.data : [];
    var vendorDebtMap = {};

    orders.forEach(function(po) {
      if (po.status !== 'DONE' && po.status !== 'CANCELLED') {
        var vCode = po.vendorCode || 'NCC_UNKNOWN';
        if (!vendorDebtMap[vCode]) {
          vendorDebtMap[vCode] = {
            code: vCode,
            name: po.vendorName || vCode,
            total: 0,
            current: 0,
            overdue30: 0,
            overdue60: 0,
            overdue90: 0,
            dueDate: po.deliveryDate || '30/11/2026',
            statusBadge: '<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Trong hạn</span>'
          };
        }
        var amt = Number(po.grandTotal) || 0;
        vendorDebtMap[vCode].total += amt;
        vendorDebtMap[vCode].current += amt;
      }
    });

    var debtList = Object.values(vendorDebtMap);
    return purchaseResult_(true, 'OK', 'Tải báo cáo tuổi nợ NCC thành công.', debtList);
  } catch (e) {
    return purchaseResult_(false, 'ERROR', 'Lỗi tải tuổi nợ NCC: ' + e.message, []);
  }
}

function purchaseGetReceivingSchedule(token) {
  try {
    var ordersRes = purchaseGetOrders(token);
    var orders = Array.isArray(ordersRes.data) ? ordersRes.data : [];
    var scheduleItems = [];

    orders.forEach(function(po) {
      if (['PENDING', 'APPROVED', 'SHIPPING'].includes(po.status)) {
        var statusColor = 'bg-amber-100 text-amber-800 border-amber-300';
        var statusText = 'LÊN KẾ HOẠCH';
        if (po.status === 'APPROVED') {
          statusColor = 'bg-emerald-100 text-emerald-800 border-emerald-300';
          statusText = 'SẴN SÀNG NHẬN';
        } else if (po.status === 'SHIPPING') {
          statusColor = 'bg-purple-100 text-purple-800 border-purple-300';
          statusText = 'ĐANG TRÊN ĐƯỜNG';
        }

        scheduleItems.push({
          date: po.deliveryDate || po.orderDate || 'Hôm nay',
          time: '08:00 AM',
          poNumber: po.orderNumber,
          vendor: po.vendorName,
          warehouse: po.warehouse,
          driver: po.contactPerson ? ('LH: ' + po.contactPerson + ' (' + (po.phone || '') + ')') : 'Tài xế giao hàng NCC',
          status: statusText,
          statusColor: statusColor
        });
      }
    });

    return purchaseResult_(true, 'OK', 'Tải lịch giao nhận hàng thành công.', scheduleItems);
  } catch (e) {
    return purchaseResult_(false, 'ERROR', 'Lỗi tải lịch giao nhận: ' + e.message, []);
  }
}

// ============================================================================
// BÁO GIÁ NHÀ CUNG CẤP & SO SÁNH GIÁ MUA CẠNH TRANH (VENDOR QUOTES ERP)
// ============================================================================

const PURCHASE_DEFAULT_QUOTES_SEED_ = [
  {
    quoteId: 'VQ-260001',
    vendorCode: 'NCC003',
    vendorName: 'Công Ty TNHH Rượu Vang Red Apron',
    itemCode: 'WIN-MARGAUX-750',
    itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
    unit: 'Chai',
    listPrice: 2450000,
    discountPercent: 10,
    netPrice: 2205000,
    leadTime: '1 - 2 ngày',
    validUntil: '2026-12-31',
    minOrderQty: 6,
    rating: 'TỐI ƯU NHẤT (Giá thấp nhất & hàng sẵn có)',
    note: 'Hàng chính ngạch kèm CO/CQ',
    status: 'ACTIVE'
  },
  {
    quoteId: 'VQ-260002',
    vendorCode: 'NCC_ALT1',
    vendorName: 'Công Ty Cổ Phần Rượu Vang Hà Nội Cellar',
    itemCode: 'WIN-MARGAUX-750',
    itemName: 'Rượu vang đỏ Château Margaux Premier Grand Cru 750ml',
    unit: 'Chai',
    listPrice: 2600000,
    discountPercent: 5,
    netPrice: 2470000,
    leadTime: '3 - 5 ngày',
    validUntil: '2026-12-31',
    minOrderQty: 12,
    rating: 'Giá cao hơn 12%',
    note: 'Nhà phân phối miền Bắc',
    status: 'ACTIVE'
  },
  {
    quoteId: 'VQ-260003',
    vendorCode: 'NCC002',
    vendorName: 'Công Ty CP Sữa Quốc Tế Lactalis Việt Nam',
    itemCode: 'LAC-BRIE-200',
    itemName: 'Phô mai Camembert / Brie President 200g',
    unit: 'Hộp',
    listPrice: 95000,
    discountPercent: 5,
    netPrice: 90250,
    leadTime: '1 ngày',
    validUntil: '2026-12-31',
    minOrderQty: 24,
    rating: 'TỐI ƯU NHẤT (Nhập khẩu độc quyền)',
    note: 'Bảo quản mát 2-6°C',
    status: 'ACTIVE'
  },
  {
    quoteId: 'VQ-260004',
    vendorCode: 'NCC_ALT2',
    vendorName: 'Công Ty CP Thực Phẩm Nhập Khẩu New Viet Dairy',
    itemCode: 'LAC-BRIE-200',
    itemName: 'Phô mai Camembert / Brie President 200g',
    unit: 'Hộp',
    listPrice: 98000,
    discountPercent: 3,
    netPrice: 95060,
    leadTime: '2 ngày',
    validUntil: '2026-12-31',
    minOrderQty: 48,
    rating: 'Giá cao hơn 5%',
    note: 'Giao tại kho trung tâm',
    status: 'ACTIVE'
  },
  {
    quoteId: 'VQ-260005',
    vendorCode: 'NCC001',
    vendorName: 'Công Ty TNHH Thực Phẩm Tươi Sống Dalat GAPs',
    itemCode: 'VEG-LOLO-KG',
    itemName: 'Xà lách thủy canh hữu cơ Lôlô Bionda',
    unit: 'Kg',
    listPrice: 45000,
    discountPercent: 0,
    netPrice: 45000,
    leadTime: 'Hằng ngày (giao sáng)',
    validUntil: '2026-12-31',
    minOrderQty: 10,
    rating: 'TỐI ƯU NHẤT (Nguồn rau sạch GlobalG.A.P)',
    note: 'Thu hoạch 4h sáng mỗi ngày',
    status: 'ACTIVE'
  },
  {
    quoteId: 'VQ-260006',
    vendorCode: 'NCC004',
    vendorName: 'Công Ty CP Kỹ Nghệ Súc Sản (VISSAN)',
    itemCode: 'MEAT-BEEF-AUS',
    itemName: 'Thịt thăn ngoại bò Úc tươi mát (Striploin Chilled)',
    unit: 'Kg',
    listPrice: 320000,
    discountPercent: 2,
    netPrice: 313600,
    leadTime: 'Giao trong 24h',
    validUntil: '2026-12-31',
    minOrderQty: 5,
    rating: 'TỐI ƯU NHẤT (Kiểm dịch an toàn thú y)',
    note: 'Đạt chuẩn kiểm dịch thú y quốc tế',
    status: 'ACTIVE'
  }
];

function purchaseQuoteObjectFromRow_(row) {
  var listPrice = Number(row.ListPrice) || 0;
  var discountPercent = Number(row.DiscountPercent) || 0;
  var netPrice = Number(row.NetPrice) || Math.round(listPrice * (1 - discountPercent / 100));
  return {
    quoteId: String(row.QuoteId || ''),
    vendorCode: String(row.VendorCode || ''),
    vendorName: String(row.VendorName || ''),
    itemCode: String(row.ItemCode || ''),
    itemName: String(row.ItemName || ''),
    unit: String(row.Unit || 'Hộp'),
    listPrice: listPrice,
    discountPercent: discountPercent,
    discount: discountPercent,
    netPrice: netPrice,
    leadTime: String(row.LeadTime || ''),
    validUntil: String(row.ValidUntil || ''),
    minOrderQty: Number(row.MinOrderQty) || 1,
    rating: String(row.Rating || ''),
    note: String(row.Note || ''),
    status: String(row.Status || 'ACTIVE'),
    createdBy: String(row.CreatedBy || ''),
    createdAt: row.CreatedAt ? String(row.CreatedAt) : '',
    updatedBy: String(row.UpdatedBy || ''),
    updatedAt: row.UpdatedAt ? String(row.UpdatedAt) : ''
  };
}

function purchaseGetVendorQuotes(token) {
  try {
    var actorResult = token ? getPurchaseActor_(token, null) : null;
    var actor = actorResult && actorResult.actor ? actorResult.actor : null;

    var sheet = purchaseEnsureSingleSheet_('vendorQuotes');
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      // Bảng báo giá mới khởi tạo, trả về danh sách rỗng để sẵn sàng lưu báo giá thực tế của doanh nghiệp
      return purchaseResult_(true, 'OK', 'Tải danh sách báo giá nhà cung cấp thành công.', []);
    }

    var rows = purchaseTableRows_(sheet);
    var quotes = rows.filter(function(r) {
      if (String(r.Status || 'ACTIVE').toUpperCase() === 'INACTIVE') return false;
      // Loại bỏ triệt để các dữ liệu giả lập / mẫu cũ (mock / sample seeds)
      var qId = String(r.QuoteId || '').trim();
      var vCode = String(r.VendorCode || '').trim();
      var iCode = String(r.ItemCode || '').trim();
      if (/^(VQ-26000[1-6]|QTE-2026-00[1-6])$/i.test(qId)) return false;
      if (['NCC_ALT1', 'NCC_ALT2'].indexOf(vCode) !== -1) return false;
      if (['WIN-MARGAUX-750', 'LAC-BRIE-200', 'VEG-LOLO-KG', 'MEAT-BEEF-AUS'].indexOf(iCode) !== -1 && /^NCC00[1-4]$/i.test(vCode)) return false;
      return true;
    }).map(purchaseQuoteObjectFromRow_);

    return purchaseResult_(true, 'OK', 'Đã tải danh sách báo giá nhà cung cấp thành công.', quotes);
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'VENDOR_QUOTES_READ_FAILED', String(error && error.message || error));
  }
}

function purchaseSaveVendorQuote(quotePayload, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'purchasing', 'buyer', 'ketoan']);
    if (!quotePayload || typeof quotePayload !== 'object') {
      return purchaseResult_(false, 'INVALID_PAYLOAD', 'Dữ liệu báo giá không hợp lệ.');
    }

    var itemCode = String(quotePayload.itemCode || '').trim();
    var itemName = String(quotePayload.itemName || '').trim();
    var vendorCode = String(quotePayload.vendorCode || '').trim();
    var vendorName = String(quotePayload.vendorName || '').trim();
    var listPrice = Number(quotePayload.listPrice) || 0;
    var discountPercent = Math.max(0, Math.min(100, Number(quotePayload.discountPercent !== undefined ? quotePayload.discountPercent : quotePayload.discount) || 0));
    var netPrice = Math.round(listPrice * (1 - discountPercent / 100));

    if (!itemCode || !itemName) {
      return purchaseResult_(false, 'VALIDATION_FAILED', 'Vui lòng nhập mã và tên mặt hàng.');
    }
    if (!vendorCode || !vendorName) {
      return purchaseResult_(false, 'VALIDATION_FAILED', 'Vui lòng chọn hoặc nhập nhà cung cấp.');
    }
    if (listPrice <= 0) {
      return purchaseResult_(false, 'VALIDATION_FAILED', 'Giá niêm yết phải lớn hơn 0.');
    }

    var sheet = purchaseEnsureSingleSheet_('vendorQuotes');

    lock.waitLock(10000);
    var rows = purchaseTableRows_(sheet);
    var quoteId = String(quotePayload.quoteId || '').trim();
    var now = new Date();

    var existing = quoteId ? rows.find(function(r) { return String(r.QuoteId) === quoteId; }) : null;
    if (!quoteId || !existing) {
      var quoteTz = typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC');
      quoteId = 'VQ-' + Utilities.formatDate(now, quoteTz, 'yyMMdd') + '-' + Math.floor(1000 + Math.random() * 9000);
    }

    var rowData = [
      PURCHASE_SCHEMA_VERSION_,
      quoteId,
      vendorCode,
      vendorName,
      itemCode,
      itemName,
      String(quotePayload.unit || 'Hộp').trim(),
      listPrice,
      discountPercent,
      netPrice,
      String(quotePayload.leadTime || '1 - 2 ngày').trim(),
      String(quotePayload.validUntil || '').trim(),
      Number(quotePayload.minOrderQty) || 1,
      String(quotePayload.rating || '').trim(),
      String(quotePayload.note || '').trim(),
      'ACTIVE',
      existing ? String(existing.CreatedBy || actor.username) : actor.username,
      existing ? existing.CreatedAt : now,
      actor.username,
      now
    ];

    if (existing && existing._row) {
      sheet.getRange(existing._row, 1, 1, PURCHASE_SHEETS_.vendorQuotes.headers.length).setValues([rowData]);
      try {
        var auditSheet = purchaseEnsureSingleSheet_('audit');
        purchaseAppendAudit_(auditSheet, actor, 'UPDATE', 'VENDOR_QUOTE', quoteId, 'Cập nhật báo giá NCC ' + vendorName + ' cho hàng ' + itemCode);
      } catch (_) {}
    } else {
      sheet.appendRow(rowData);
      try {
        var auditSheet = purchaseEnsureSingleSheet_('audit');
        purchaseAppendAudit_(auditSheet, actor, 'CREATE', 'VENDOR_QUOTE', quoteId, 'Tạo mới báo giá NCC ' + vendorName + ' cho hàng ' + itemCode);
      } catch (_) {}
    }

    var savedObject = {
      quoteId: quoteId,
      vendorCode: vendorCode,
      vendorName: vendorName,
      itemCode: itemCode,
      itemName: itemName,
      unit: String(quotePayload.unit || 'Hộp').trim(),
      listPrice: listPrice,
      discountPercent: discountPercent,
      discount: discountPercent,
      netPrice: netPrice,
      leadTime: String(quotePayload.leadTime || '1 - 2 ngày').trim(),
      validUntil: String(quotePayload.validUntil || '').trim(),
      minOrderQty: Number(quotePayload.minOrderQty) || 1,
      rating: String(quotePayload.rating || '').trim(),
      note: String(quotePayload.note || '').trim(),
      status: 'ACTIVE',
      createdBy: existing ? String(existing.CreatedBy || actor.username) : actor.username,
      updatedBy: actor.username,
      updatedAt: now.toISOString ? now.toISOString() : String(now)
    };

    return purchaseResult_(true, 'OK', 'Đã lưu báo giá nhà cung cấp thành công.', savedObject);
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'SAVE_QUOTE_FAILED', String(error && error.message || error));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function purchaseSaveVendorQuotesBatch(quotesList, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'purchasing', 'buyer', 'ketoan']);
    if (!Array.isArray(quotesList) || quotesList.length === 0) {
      return purchaseResult_(false, 'INVALID_PAYLOAD', 'Danh sách báo giá trống.');
    }

    var sheet = purchaseEnsureSingleSheet_('vendorQuotes');

    lock.waitLock(15000);
    var rows = purchaseTableRows_(sheet);
    var now = new Date();
    var savedResults = [];

    quotesList.forEach(function(quotePayload, idx) {
      if (!quotePayload || typeof quotePayload !== 'object') return;
      var itemCode = String(quotePayload.itemCode || '').trim();
      var itemName = String(quotePayload.itemName || '').trim();
      var vendorCode = String(quotePayload.vendorCode || '').trim();
      var vendorName = String(quotePayload.vendorName || '').trim();
      var listPrice = Number(quotePayload.listPrice) || 0;
      var discountPercent = Math.max(0, Math.min(100, Number(quotePayload.discountPercent !== undefined ? quotePayload.discountPercent : quotePayload.discount) || 0));
      var netPrice = Math.round(listPrice * (1 - discountPercent / 100));

      if (!itemCode || !itemName || !vendorCode || listPrice <= 0) return;

      var quoteId = String(quotePayload.quoteId || '').trim();
      var existing = quoteId ? rows.find(function(r) { return String(r.QuoteId) === quoteId; }) : null;
      if (!quoteId || !existing) {
        var batchQuoteTz = typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : ((typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'UTC');
        quoteId = 'VQ-' + Utilities.formatDate(now, batchQuoteTz, 'yyMMdd') + '-' + Math.floor(1000 + Math.random() * 9000) + (quotesList.length > 1 ? ('-' + (idx + 1)) : '');
      }

      var rowData = [
        PURCHASE_SCHEMA_VERSION_,
        quoteId,
        vendorCode,
        vendorName,
        itemCode,
        itemName,
        String(quotePayload.unit || 'Hộp').trim(),
        listPrice,
        discountPercent,
        netPrice,
        String(quotePayload.leadTime || '1 - 2 ngày').trim(),
        String(quotePayload.validUntil || '').trim(),
        Number(quotePayload.minOrderQty) || 1,
        String(quotePayload.rating || '').trim(),
        String(quotePayload.note || '').trim(),
        'ACTIVE',
        existing ? String(existing.CreatedBy || actor.username) : actor.username,
        existing ? existing.CreatedAt : now,
        actor.username,
        now
      ];

      if (existing && existing._row) {
        sheet.getRange(existing._row, 1, 1, PURCHASE_SHEETS_.vendorQuotes.headers.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
      }

      savedResults.push({
        quoteId: quoteId,
        vendorCode: vendorCode,
        vendorName: vendorName,
        itemCode: itemCode,
        itemName: itemName,
        unit: String(quotePayload.unit || 'Hộp').trim(),
        listPrice: listPrice,
        discountPercent: discountPercent,
        discount: discountPercent,
        netPrice: netPrice,
        leadTime: String(quotePayload.leadTime || '1 - 2 ngày').trim(),
        validUntil: String(quotePayload.validUntil || '').trim(),
        minOrderQty: Number(quotePayload.minOrderQty) || 1,
        rating: String(quotePayload.rating || '').trim(),
        note: String(quotePayload.note || '').trim(),
        status: 'ACTIVE',
        createdBy: existing ? String(existing.CreatedBy || actor.username) : actor.username,
        updatedBy: actor.username,
        updatedAt: now.toISOString ? now.toISOString() : String(now)
      });
    });

    if (savedResults.length > 0) {
      try {
        var auditSheet = purchaseEnsureSingleSheet_('audit');
        purchaseAppendAudit_(auditSheet, actor, 'BATCH_SAVE', 'VENDOR_QUOTE', savedResults[0].vendorCode, 'Lưu bảng báo giá ' + savedResults.length + ' mặt hàng từ NCC ' + savedResults[0].vendorName);
      } catch (_) {}
    }

    return purchaseResult_(true, 'OK', 'Đã lưu ' + savedResults.length + ' báo giá nhà cung cấp thành công.', savedResults);
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'BATCH_SAVE_FAILED', String(error && error.message || error));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}

function purchaseDeleteVendorQuote(quoteId, token) {
  var lock = LockService.getScriptLock();
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'purchasing', 'buyer', 'ketoan']);
    if (!quoteId) return purchaseResult_(false, 'INVALID_ID', 'Thiếu mã báo giá cần xóa.');

    var sheet = purchaseEnsureSingleSheet_('vendorQuotes');

    lock.waitLock(10000);
    var rows = purchaseTableRows_(sheet);
    var target = rows.find(function(r) { return String(r.QuoteId) === String(quoteId); });
    if (!target) return purchaseResult_(false, 'NOT_FOUND', 'Không tìm thấy báo giá có mã ' + quoteId);

    var statusColIdx = PURCHASE_SHEETS_.vendorQuotes.headers.indexOf('Status') + 1;
    var updatedByColIdx = PURCHASE_SHEETS_.vendorQuotes.headers.indexOf('UpdatedBy') + 1;
    var updatedAtColIdx = PURCHASE_SHEETS_.vendorQuotes.headers.indexOf('UpdatedAt') + 1;
    var now = new Date();

    sheet.getRange(target._row, statusColIdx).setValue('INACTIVE');
    sheet.getRange(target._row, updatedByColIdx).setValue(actor.username);
    sheet.getRange(target._row, updatedAtColIdx).setValue(now);

    try {
      var auditSheet = purchaseEnsureSingleSheet_('audit');
      purchaseAppendAudit_(auditSheet, actor, 'DELETE', 'VENDOR_QUOTE', quoteId, 'Xóa báo giá NCC ' + target.VendorName + ' mã ' + quoteId);
    } catch (_) {}
    return purchaseResult_(true, 'OK', 'Đã xóa báo giá thành công.', { quoteId: quoteId });
  } catch (error) {
    if (error && error.success === false) return error;
    return purchaseResult_(false, 'DELETE_QUOTE_FAILED', String(error && error.message || error));
  } finally {
    try { lock.releaseLock(); } catch (ignored) {}
  }
}
