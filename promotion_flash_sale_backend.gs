const PROMOTION_FLASH_SALE_HEADERS_ = [
  'STT', 'Mã SKU', 'Tên mặt hàng Flash Sale', 'Giá gốc', 'Giá Flash Sale',
  'Mức giảm', 'Khung giờ vàng', 'Đã bán', 'Giới hạn', 'Trạng thái',
  'CampaignId', 'StartDate', 'EndDate', 'StartTime', 'EndTime', 'Weekdays',
  'BranchScope', 'CurrencyCode'
];

function promotionFlashSaleEnsureSheet_(spreadsheet, createMissing) {
  var sheet = spreadsheet.getSheetByName(FLASH_SALE_SHEET);
  if (!sheet && createMissing) {
    sheet = spreadsheet.insertSheet(FLASH_SALE_SHEET);
    sheet.appendRow(PROMOTION_FLASH_SALE_HEADERS_);
    return sheet;
  }
  if (!sheet) return null;
  if (sheet.getLastRow() === 0) {
    if (!createMissing) throw new Error('FLASH_SALE_SCHEMA: Bảng Flash Sale chưa có tiêu đề.');
    sheet.appendRow(PROMOTION_FLASH_SALE_HEADERS_);
    return sheet;
  }
  var lastColumn = sheet.getLastColumn();
  var existingHeaders = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  for (var i = 0; i < Math.min(lastColumn, 10); i++) {
    if (String(existingHeaders[i] || '').trim() !== PROMOTION_FLASH_SALE_HEADERS_[i]) {
      throw new Error('FLASH_SALE_SCHEMA: Tiêu đề bảng Flash Sale không khớp tại cột ' + (i + 1) + '.');
    }
  }
  if (lastColumn < 10) {
    throw new Error('FLASH_SALE_SCHEMA: Bảng Flash Sale thiếu các cột dữ liệu hiện có.');
  }
  for (var column = 10; column < lastColumn; column++) {
    if (String(existingHeaders[column] || '').trim() !== PROMOTION_FLASH_SALE_HEADERS_[column]) {
      throw new Error('FLASH_SALE_SCHEMA: Tiêu đề bảng Flash Sale không khớp tại cột ' + (column + 1) + '.');
    }
  }
  if (lastColumn < PROMOTION_FLASH_SALE_HEADERS_.length) {
    sheet.getRange(1, lastColumn + 1, 1, PROMOTION_FLASH_SALE_HEADERS_.length - lastColumn)
      .setValues([PROMOTION_FLASH_SALE_HEADERS_.slice(lastColumn)]);
  }
  return sheet;
}

function promotionFlashSaleIsoDate_(value) {
  var text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  var date = new Date(text + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().substring(0, 10) === text;
}

function promotionFlashSaleNormalizeWeekdays_(value) {
  var raw = Array.isArray(value) ? value : String(value || '').split(/[,;|]/);
  var values = raw.map(function(day) { return String(day || '').trim(); }).filter(Boolean);
  if (values.length === 1 && values[0].toUpperCase() === 'EVERYDAY') {
    return '1,2,3,4,5,6,7';
  }
  var days = values.map(function(day) {
    var number = Number(day);
    if (!isFinite(number) || Math.floor(number) !== number || number < 1 || number > 7) {
      throw new Error('INVALID_FLASH_SALE_WEEKDAYS: Ngày áp dụng phải dùng số ISO từ 1 đến 7.');
    }
    return number;
  }).filter(function(day, index, list) { return list.indexOf(day) === index; }).sort();
  if (!days.length) throw new Error('INVALID_FLASH_SALE_WEEKDAYS: Chọn ít nhất một ngày áp dụng.');
  return days.join(',');
}

function promotionFlashSaleBranchScope_(value, actor) {
  var defaultScope = actor && !actor.isGlobal
    ? (Array.isArray(actor.allowedStores) ? actor.allowedStores.join(',') : actor.store)
    : 'ALL';
  var scope = String(value || defaultScope || 'ALL').trim().toUpperCase();
  if (!scope || scope === 'ALL') {
    if (actor && !actor.isGlobal) {
      throw new Error('FLASH_SALE_BRANCH_FORBIDDEN: Quản lý chi nhánh phải chỉ định phạm vi chi nhánh được phép.');
    }
    return 'ALL';
  }
  var branches = scope.split(/[,;|]/).map(function(branch) { return branch.trim(); }).filter(Boolean);
  if (!branches.length || branches.some(function(branch) { return !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(branch); })) {
    throw new Error('INVALID_FLASH_SALE_BRANCH_SCOPE: Phạm vi chi nhánh không hợp lệ.');
  }
  branches = branches.filter(function(branch, index) { return branches.indexOf(branch) === index; });
  var allowedStores = actor && Array.isArray(actor.allowedStores) ? actor.allowedStores : [];
  if (actor && !actor.isGlobal && branches.some(function(branch) {
    return allowedStores.indexOf(branch) < 0;
  })) {
    throw new Error('FLASH_SALE_BRANCH_FORBIDDEN: Không được cấu hình khuyến mãi cho chi nhánh ngoài phạm vi.');
  }
  return branches.join(',');
}

function promotionFlashSaleNormalize_(item, actor, existingCampaignId) {
  if (!item || typeof item !== 'object') throw new Error('INVALID_FLASH_SALE: Thiếu dữ liệu Flash Sale.');
  var sku = String(item.sku || '').trim().toUpperCase();
  var flashPrice = Number(item.flashPrice);
  var limit = Number(item.limit);
  var startDate = String(item.startDate || '').trim();
  var endDate = String(item.endDate || '').trim();
  var startTime = String(item.startTime || '').trim();
  var endTime = String(item.endTime || '').trim();
  var status = String(item.status || 'OPEN').trim().toUpperCase();
  var currencyCode = retailPosCurrencyCode_();
  if (!sku || sku.length > 80) throw new Error('INVALID_FLASH_SALE_SKU: Mã SKU là bắt buộc và tối đa 80 ký tự.');
  if (!isFinite(flashPrice) || flashPrice <= 0 || Math.floor(flashPrice) !== flashPrice) {
    throw new Error('INVALID_FLASH_SALE_PRICE: Giá Flash Sale phải là số nguyên lớn hơn 0.');
  }
  if (!isFinite(limit) || Math.floor(limit) !== limit || limit < 1) {
    throw new Error('INVALID_FLASH_SALE_LIMIT: Hạn mức phải là số nguyên lớn hơn 0.');
  }
  if (!promotionFlashSaleIsoDate_(startDate) || !promotionFlashSaleIsoDate_(endDate) || startDate > endDate) {
    throw new Error('INVALID_FLASH_SALE_DATES: Ngày bắt đầu và kết thúc phải hợp lệ, ngày kết thúc không trước ngày bắt đầu.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) ||
      startTime === endTime) {
    throw new Error('INVALID_FLASH_SALE_TIMES: Khung giờ phải hợp lệ và thời điểm bắt đầu khác thời điểm kết thúc.');
  }
  if (!['OPEN', 'CLOSE'].includes(status)) {
    throw new Error('INVALID_FLASH_SALE_STATUS: Trạng thái Flash Sale không hợp lệ.');
  }
  var name = typeof retailPosFindProductName_ === 'function'
    ? retailPosFindProductName_(sku)
    : String(item.name || '').trim();
  if (!name) throw new Error('PRODUCT_NOT_FOUND: Không tìm thấy SKU trong danh mục sản phẩm.');
  return {
    campaignId: String(existingCampaignId || item.campaignId || item.id || '').trim() ||
      'FS-' + Utilities.getUuid().replace(/-/g, '').substring(0, 16).toUpperCase(),
    sku: sku,
    name: name,
    originalPrice: 0,
    flashPrice: flashPrice,
    discountPct: String(item.discountPct || '').trim(),
    timeSlot: startTime + '-' + endTime,
    sold: 0,
    limit: limit,
    status: status,
    startDate: startDate,
    endDate: endDate,
    startTime: startTime,
    endTime: endTime,
    weekdays: promotionFlashSaleNormalizeWeekdays_(item.weekdays),
    branchScope: promotionFlashSaleBranchScope_(item.branchScope, actor),
    currencyCode: currencyCode
  };
}

function retailPosFindProductName_(sku) {
  var sheet = typeof getMasterDataSheet_ === 'function'
    ? getMasterDataSheet_()
    : retailPosGetSpreadsheet_().getSheetByName('MasterData');
  if (!sheet || sheet.getLastRow() < 2) throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
  var rows = sheet.getDataRange().getValues();
  var headers = rows[0].map(function(value) { return String(value || '').trim().toLowerCase(); });
  var codeIndex = headers.findIndex(function(value) {
    return ['product id', 'item number', 'item code', 'mã hàng', 'mã sp', 'sku', 'code'].includes(value);
  });
  var nameIndex = headers.findIndex(function(value) {
    return value.includes('product name') || value.includes('item name') ||
      value.includes('tên hàng') || value.includes('tên sp');
  });
  if (codeIndex < 0 || nameIndex < 0) throw new Error('PRODUCT_SCHEMA: Danh mục thiếu mã hoặc tên sản phẩm.');
  var matches = [];
  for (var i = 1; i < rows.length; i++) {
    var code = String(rows[i][codeIndex] || '').trim().replace(/^MS\s+D365\s+FO\s+/i, '').toUpperCase();
    if (code === String(sku || '').trim().toUpperCase()) matches.push(String(rows[i][nameIndex] || '').trim());
  }
  if (matches.length !== 1 || !matches[0]) throw new Error('PRODUCT_NOT_FOUND: Mã hàng không tồn tại hoặc bị trùng: ' + sku);
  return matches[0];
}

function promotionFlashSaleMapRow_(row) {
  var campaignId = String(row[10] || '').trim();
  var startDate = String(row[11] || '').trim();
  var endDate = String(row[12] || '').trim();
  var startTime = String(row[13] || '').trim();
  var endTime = String(row[14] || '').trim();
  var weekdays = String(row[15] || '').trim();
  var branchScope = String(row[16] || '').trim().toUpperCase();
  var currencyCode = String(row[17] || '').trim().toUpperCase();
  var migrated = Boolean(campaignId && startDate && endDate && startTime && endTime && weekdays && branchScope && currencyCode);
  return {
    id: campaignId || 'LEGACY-' + String(row[0] || ''),
    campaignId: campaignId,
    sku: String(row[1] || '').trim().toUpperCase(),
    name: String(row[2] || '').trim(),
    originalPrice: Number(row[3]) || 0,
    flashPrice: Number(row[4]) || 0,
    discountPct: String(row[5] || '').trim(),
    timeSlot: String(row[6] || '').trim(),
    sold: 0,
    limit: Number(row[8]) || 0,
    status: migrated ? String(row[9] || 'CLOSE').trim().toUpperCase() : 'CLOSE',
    startDate: startDate,
    endDate: endDate,
    startTime: startTime,
    endTime: endTime,
    weekdays: weekdays,
    branchScope: branchScope,
    currencyCode: currencyCode,
    migrationRequired: !migrated
  };
}

function promotionFlashSaleConsumption_(spreadsheet, campaignId) {
  var salesSheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.sales.name);
  var linesSheet = spreadsheet.getSheetByName(RETAIL_POS_SHEETS_.lines.name);
  if (!salesSheet || !linesSheet || salesSheet.getLastRow() < 2 || linesSheet.getLastRow() < 2) return 0;
  var sales = salesSheet.getDataRange().getValues();
  var saleHeaders = sales[0].map(function(value) { return String(value || '').trim(); });
  var saleIdIndex = saleHeaders.indexOf('SaleId');
  var statusIndex = saleHeaders.indexOf('Status');
  var completed = Object.create(null);
  for (var i = 1; i < sales.length; i++) {
    if (String(sales[i][statusIndex] || '').trim().toUpperCase() === 'COMPLETED') {
      completed[String(sales[i][saleIdIndex] || '')] = true;
    }
  }
  var lines = linesSheet.getDataRange().getValues();
  var lineHeaders = lines[0].map(function(value) { return String(value || '').trim(); });
  var lineSaleId = lineHeaders.indexOf('SaleId');
  var campaignIndex = lineHeaders.indexOf('MarketingCampaignId');
  var quantityIndex = lineHeaders.indexOf('Quantity');
  if (lineSaleId < 0 || campaignIndex < 0 || quantityIndex < 0) return 0;
  return lines.slice(1).reduce(function(total, row) {
    if (completed[String(row[lineSaleId] || '')] &&
        String(row[campaignIndex] || '').trim() === campaignId) {
      total += Number(row[quantityIndex]) || 0;
    }
    return total;
  }, 0);
}

function promotionFlashSalePreviousDate_(dateKey) {
  var date = new Date(dateKey + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().substring(0, 10);
}

function promotionFlashSaleIsoWeekday_(dateKey) {
  var day = new Date(dateKey + 'T00:00:00Z').getUTCDay();
  return day === 0 ? 7 : day;
}

function promotionFlashSaleEffectiveDate_(rule, now, timeZone) {
  var localDate = Utilities.formatDate(now, timeZone, 'yyyy-MM-dd');
  var localTime = Utilities.formatDate(now, timeZone, 'HH:mm');
  var start = rule.startTime;
  var end = rule.endTime;
  if (start < end) return localTime >= start && localTime < end ? localDate : '';
  if (localTime >= start) return localDate;
  if (localTime < end) return promotionFlashSalePreviousDate_(localDate);
  return '';
}

function promotionFlashSaleIsEligible_(rule, branch, now, timeZone) {
  if (rule.status !== 'OPEN') return false;
  if (!rule.campaignId || !promotionFlashSaleIsoDate_(rule.startDate) ||
      !promotionFlashSaleIsoDate_(rule.endDate) || rule.startDate > rule.endDate ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(rule.startTime) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(rule.endTime) ||
      rule.startTime === rule.endTime || !rule.weekdays || !rule.branchScope) {
    throw new Error('FLASH_SALE_CONFIGURATION_INVALID: Cấu hình Flash Sale đang mở nhưng thiếu lịch hoặc phạm vi hợp lệ.');
  }
  var branches = rule.branchScope === 'ALL' ? ['ALL'] : rule.branchScope.split(',');
  if (branches.indexOf('ALL') < 0 && branches.indexOf(branch) < 0) return false;
  var effectiveDate = promotionFlashSaleEffectiveDate_(rule, now, timeZone);
  if (!effectiveDate || effectiveDate < rule.startDate || effectiveDate > rule.endDate) return false;
  var weekdays = rule.weekdays.split(',').map(Number);
  return weekdays.indexOf(promotionFlashSaleIsoWeekday_(effectiveDate)) >= 0;
}

function retailPosApplicableFlashSales_(spreadsheet, actor, branch, items, now) {
  var sheet = promotionFlashSaleEnsureSheet_(spreadsheet, false);
  if (!sheet || sheet.getLastRow() < 2) return Object.create(null);
  var quantities = Object.create(null);
  items.forEach(function(item) {
    var sku = String(item && item.sku || '').trim().toUpperCase();
    quantities[sku] = (quantities[sku] || 0) + retailPosQuantity_(item.quantity);
  });
  var rows = sheet.getDataRange().getValues().slice(1);
  var currencyCode = retailPosCurrencyCode_();
  var timeZone = retailPosTimeZone_();
  var selected = Object.create(null);
  Object.keys(quantities).forEach(function(sku) {
    var matches = [];
    rows.forEach(function(row) {
      if (String(row[1] || '').trim().toUpperCase() !== sku) return;
      var rule = promotionFlashSaleMapRow_(row);
      if (!rule.campaignId) return;
      if (rule.currencyCode !== currencyCode) {
        if (rule.status === 'OPEN') throw new Error('FLASH_SALE_CURRENCY_MISMATCH: Mã tiền của Flash Sale không khớp tiền chức năng.');
        return;
      }
      if (promotionFlashSaleIsEligible_(rule, branch, now, timeZone)) matches.push(rule);
    });
    if (matches.length > 1) {
      throw new Error('FLASH_SALE_AMBIGUOUS: Có nhiều Flash Sale cùng áp dụng cho SKU ' + sku + ' tại thời điểm này.');
    }
    if (!matches.length) return;
    var rule = matches[0];
    if (!isFinite(Number(rule.flashPrice)) || Number(rule.flashPrice) <= 0 ||
        !isFinite(Number(rule.limit)) || Number(rule.limit) < 1) {
      throw new Error('FLASH_SALE_CONFIGURATION_INVALID: Giá hoặc hạn mức Flash Sale không hợp lệ.');
    }
    var sold = promotionFlashSaleConsumption_(spreadsheet, rule.campaignId);
    if (sold + quantities[sku] > Number(rule.limit)) {
      throw new Error('FLASH_SALE_LIMIT_REACHED: Đã hết hạn mức Flash Sale cho SKU ' + sku + '.');
    }
    rule.sold = sold;
    selected[sku] = rule;
  });
  return selected;
}

function promotionFlashSaleSave_(token, item) {
  try {
    var actor = promotionSubmodulesRequireManager_(token);
    var ss = getPurchaseSpreadsheet_();
    return promotionSubmodulesWithLock_(function() {
      actor = promotionSubmodulesRequireManager_(token);
      var sheet = promotionFlashSaleEnsureSheet_(ss, true);
      var data = sheet.getDataRange().getValues();
      var requestedId = String(item && (item.campaignId || item.id) || '').trim();
      var sku = String(item && item.sku || '').trim().toUpperCase();
      var matches = [];
      for (var i = 1; i < data.length; i++) {
        var rowCampaignId = String(data[i][10] || '').trim();
        var rowSku = String(data[i][1] || '').trim().toUpperCase();
        if ((requestedId && rowCampaignId === requestedId) || (!requestedId && rowSku === sku)) matches.push(i);
      }
      if (matches.length > 1) throw new Error('AMBIGUOUS_FLASH_SALE: Có nhiều cấu hình cho SKU này; không thể cập nhật an toàn.');
      var matchIndex = matches.length ? matches[0] : -1;
      var existingId = matchIndex >= 0 ? String(data[matchIndex][10] || '').trim() : '';
      var normalized = promotionFlashSaleNormalize_(item, actor, existingId);
      var duplicateSku = [];
      for (var j = 1; j < data.length; j++) {
        if (j === matchIndex) continue;
        if (String(data[j][1] || '').trim().toUpperCase() === normalized.sku &&
            String(data[j][10] || '').trim()) duplicateSku.push(j);
      }
      if (duplicateSku.length) {
        throw new Error('DUPLICATE_FLASH_SALE_SKU: Một SKU chỉ được có một cấu hình Flash Sale; hãy cập nhật cấu hình hiện có.');
      }
      var consumed = existingId ? promotionFlashSaleConsumption_(ss, existingId) : 0;
      if (consumed > normalized.limit) {
        throw new Error('FLASH_SALE_LIMIT_BELOW_SOLD: Hạn mức không thể thấp hơn số lượng đã bán.');
      }
      var row = [
        matchIndex >= 0 ? data[matchIndex][0] || matchIndex : data.length,
        normalized.sku,
        normalized.name,
        0,
        normalized.flashPrice,
        '',
        normalized.timeSlot,
        consumed,
        normalized.limit,
        normalized.status,
        normalized.campaignId,
        normalized.startDate,
        normalized.endDate,
        normalized.startTime,
        normalized.endTime,
        normalized.weekdays,
        normalized.branchScope,
        normalized.currencyCode
      ];
      if (matchIndex >= 0) sheet.getRange(matchIndex + 1, 1, 1, row.length).setValues([row]);
      else sheet.appendRow(row);
      return {
        success: true,
        message: 'Đã lưu cấu hình Flash Sale theo doanh nghiệp.',
        item: promotionFlashSaleMapRow_(row)
      };
    });
  } catch (error) {
    return promotionSubmodulesErrorResult_(error, 'FLASH_SALE_SAVE_FAILED');
  }
}

function promotionFlashSaleDelete_(token, campaignIdOrSku) {
  try {
    promotionSubmodulesRequireManager_(token);
    var key = String(campaignIdOrSku || '').trim();
    if (!key) throw new Error('INVALID_FLASH_SALE_ID: Thiếu mã Flash Sale.');
    var ss = getPurchaseSpreadsheet_();
    var sheet = promotionFlashSaleEnsureSheet_(ss, false);
    if (!sheet) throw new Error('FLASH_SALE_NOT_FOUND: Không tìm thấy cấu hình Flash Sale.');
    return promotionSubmodulesWithLock_(function() {
      var data = sheet.getDataRange().getValues();
      var matches = [];
      for (var i = 1; i < data.length; i++) {
        if (String(data[i][10] || '').trim() === key ||
            String(data[i][1] || '').trim().toUpperCase() === key.toUpperCase()) matches.push(i);
      }
      if (matches.length !== 1) {
        throw new Error(matches.length ? 'AMBIGUOUS_FLASH_SALE: Không thể xóa an toàn cấu hình bị trùng.' : 'FLASH_SALE_NOT_FOUND: Không tìm thấy cấu hình Flash Sale.');
      }
      sheet.deleteRow(matches[0] + 1);
      return { success: true, message: 'Đã xóa cấu hình Flash Sale.' };
    });
  } catch (error) {
    return promotionSubmodulesErrorResult_(error, 'FLASH_SALE_DELETE_FAILED');
  }
}
