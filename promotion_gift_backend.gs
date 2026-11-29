const PROMOTION_GIFT_SHEET_ = 'Promo_GiftCombos';
const PROMOTION_GIFT_HEADERS_ = [
  'STT', 'Tên chương trình combo', 'Loại combo', 'Điều kiện áp dụng',
  'Sản phẩm quà tặng đính kèm', 'Trị giá quà', 'Đã tặng', 'Hạn mức', 'Trạng thái',
  'CampaignId', 'TriggerSku', 'MinimumSpend', 'BuyQuantity', 'GiftSku',
  'GiftQuantity', 'BranchScope', 'CurrencyCode', 'StartDate', 'EndDate', 'Priority'
];

function promotionGiftEnsureSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName(PROMOTION_GIFT_SHEET_);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(PROMOTION_GIFT_SHEET_);
    sheet.appendRow(PROMOTION_GIFT_HEADERS_);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(PROMOTION_GIFT_HEADERS_);
    return sheet;
  }
  var columns = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, columns).getValues()[0];
  for (var i = 0; i < Math.min(columns, 9); i++) {
    if (String(headers[i] || '').trim() !== PROMOTION_GIFT_HEADERS_[i]) {
      throw new Error('GIFT_SCHEMA_MISMATCH: Tiêu đề bảng quà tặng không khớp.');
    }
  }
  if (columns < 9) throw new Error('GIFT_SCHEMA_MISMATCH: Bảng quà tặng thiếu cột nền.');
  if (columns < PROMOTION_GIFT_HEADERS_.length) {
    for (var j = columns; j < PROMOTION_GIFT_HEADERS_.length; j++) {
      if (j < 9) throw new Error('GIFT_SCHEMA_MISMATCH: Không thể mở rộng bảng quà tặng an toàn.');
    }
    sheet.getRange(1, columns + 1, 1, PROMOTION_GIFT_HEADERS_.length - columns)
      .setValues([PROMOTION_GIFT_HEADERS_.slice(columns)]);
  }
  var actual = sheet.getRange(1, 1, 1, PROMOTION_GIFT_HEADERS_.length).getValues()[0];
  for (var h = 0; h < PROMOTION_GIFT_HEADERS_.length; h++) {
    if (String(actual[h] || '').trim() !== PROMOTION_GIFT_HEADERS_[h]) {
      throw new Error('GIFT_SCHEMA_MISMATCH: Tiêu đề bảng quà tặng không khớp.');
    }
  }
  return sheet;
}

function promotionGiftConsumption_(spreadsheet, campaignId, includePending) {
  var sales = spreadsheet.getSheetByName('RetailPOSSales');
  var lines = spreadsheet.getSheetByName('RetailPOSSaleLines');
  if (!sales || !lines || sales.getLastRow() < 2 || lines.getLastRow() < 2) return 0;
  var saleRows = sales.getDataRange().getValues();
  var saleHeaders = saleRows[0].map(function(value) { return String(value || '').trim(); });
  var saleIdIndex = saleHeaders.indexOf('SaleId');
  var statusIndex = saleHeaders.indexOf('Status');
  if (saleIdIndex < 0 || statusIndex < 0) return 0;
  var includedStatuses = includePending ? ['COMPLETED', 'POSTING', 'RECONCILIATION_REQUIRED'] : ['COMPLETED'];
  var saleStatus = Object.create(null);
  for (var i = 1; i < saleRows.length; i++) {
    var status = String(saleRows[i][statusIndex] || '').trim().toUpperCase();
    if (includedStatuses.indexOf(status) >= 0) {
      saleStatus[String(saleRows[i][saleIdIndex] || '').trim()] = status;
    }
  }
  var lineRows = lines.getDataRange().getValues();
  var lineHeaders = lineRows[0].map(function(value) { return String(value || '').trim(); });
  var lineSaleId = lineHeaders.indexOf('SaleId');
  var typeIndex = lineHeaders.indexOf('MarketingType');
  var campaignIndex = lineHeaders.indexOf('MarketingCampaignId');
  var quantityIndex = lineHeaders.indexOf('Quantity');
  if ([lineSaleId, typeIndex, campaignIndex, quantityIndex].some(function(index) { return index < 0; })) return 0;
  return lineRows.slice(1).reduce(function(total, row) {
    var saleId = String(row[lineSaleId] || '').trim();
    if (!saleStatus[saleId] || String(row[typeIndex] || '').trim().toUpperCase() !== 'GIFT' ||
        String(row[campaignIndex] || '').trim() !== campaignId) return total;
    var quantity = Number(row[quantityIndex]);
    return total + (isFinite(quantity) && quantity > 0 ? quantity : 0);
  }, 0);
}

function promotionGiftMapRow_(row, spreadsheet, index) {
  var campaignId = String(row[9] || '').trim();
  var structured = Boolean(campaignId && String(row[13] || '').trim() &&
    Number(row[14]) > 0 && String(row[15] || '').trim() &&
    String(row[16] || '').trim() && promotionGiftDate_(row[17]) &&
    promotionGiftDate_(row[18]));
  var status = String(row[8] || '').trim().toUpperCase();
  var consumed = campaignId ? promotionGiftConsumption_(spreadsheet, campaignId, false) : 0;
  return {
    campaignId: campaignId,
    name: String(row[1] || '').trim(),
    comboType: String(row[2] || '').trim().toUpperCase(),
    condition: String(row[3] || '').trim(),
    gift: String(row[4] || '').trim(),
    value: Number(row[5]) || 0,
    countGiven: consumed,
    limit: Number(row[7]) || 0,
    status: structured ? status : 'CLOSE',
    triggerSku: String(row[10] || '').trim().toUpperCase(),
    minimumSpend: Number(row[11]) || 0,
    buyQuantity: Number(row[12]) || 0,
    giftSku: String(row[13] || '').trim().toUpperCase(),
    giftQuantity: Number(row[14]) || 0,
    branchScope: String(row[15] || '').trim().toUpperCase(),
    currencyCode: String(row[16] || '').trim().toUpperCase(),
    startDate: promotionGiftDate_(row[17]),
    endDate: promotionGiftDate_(row[18]),
    priority: Number(row[19]) || 0,
    migrationRequired: !structured,
    reserved: campaignId ? promotionGiftConsumption_(spreadsheet, campaignId, true) - consumed : 0
  };
}

function promotionGiftDate_(value) {
  var text = value instanceof Date
    ? Utilities.formatDate(value, retailPosTimeZone_(), 'yyyy-MM-dd')
    : String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function promotionGiftRead_(spreadsheet) {
  var sheet = promotionGiftEnsureSheet_(spreadsheet);
  if (sheet.getLastRow() < 2) return [];
  var rows = sheet.getDataRange().getValues();
  return rows.slice(1).filter(function(row) { return String(row[1] || '').trim(); })
    .map(function(row, index) { return promotionGiftMapRow_(row, spreadsheet, index); });
}

function promotionGiftBranchScope_(value, actor) {
  var raw = String(value || '').trim().toUpperCase();
  if (raw === 'ALL') {
    if (!actor.isGlobal) throw new Error('GIFT_BRANCH_FORBIDDEN: Chỉ quản trị viên toàn cục được áp dụng quà tại mọi chi nhánh.');
    return 'ALL';
  }
  var branches = raw.split(/[,;|]/).map(function(branch) { return branch.trim(); }).filter(Boolean);
  if (!branches.length || branches.some(function(branch) { return !/^[A-Z0-9_-]{1,40}$/.test(branch); })) {
    throw new Error('INVALID_GIFT_BRANCH_SCOPE: Phạm vi chi nhánh không hợp lệ.');
  }
  if (!actor.isGlobal && branches.some(function(branch) {
    return actor.allowedStores.indexOf(branch) < 0;
  })) {
    throw new Error('GIFT_BRANCH_FORBIDDEN: Không được cấu hình quà cho chi nhánh ngoài phạm vi.');
  }
  return Array.from(new Set(branches)).sort().join(',');
}

function promotionGiftNormalize_(item, actor, existingCampaignId) {
  if (!item || typeof item !== 'object') throw new Error('INVALID_GIFT_COMBO: Thiếu dữ liệu chương trình quà tặng.');
  var name = String(item.name || '').trim();
  var comboType = String(item.comboType || '').trim().toUpperCase();
  var triggerSku = String(item.triggerSku || '').trim().toUpperCase();
  var giftSku = String(item.giftSku || '').trim().toUpperCase();
  var minimumSpend = Number(item.minimumSpend);
  var buyQuantity = Number(item.buyQuantity);
  var giftQuantity = Number(item.giftQuantity);
  var limit = Number(item.limit);
  var priority = Number(item.priority || 0);
  var status = String(item.status || 'OPEN').trim().toUpperCase();
  var startDate = promotionGiftDate_(item.startDate);
  var endDate = promotionGiftDate_(item.endDate);
  if (!name || name.length > 100) throw new Error('INVALID_GIFT_NAME: Tên chương trình là bắt buộc và tối đa 100 ký tự.');
  if (!['MIN_SPEND', 'BUY_QTY'].includes(comboType)) throw new Error('INVALID_GIFT_TYPE: Loại điều kiện quà tặng không hợp lệ.');
  if (!/^[A-Z0-9][A-Z0-9._-]{0,79}$/.test(giftSku) ||
      !Number.isInteger(giftQuantity) || giftQuantity < 1 || giftQuantity > 1000) {
    throw new Error('INVALID_GIFT_PRODUCT: Mã hàng hoặc số lượng quà tặng không hợp lệ.');
  }
  if (comboType === 'MIN_SPEND' && (!Number.isInteger(minimumSpend) || minimumSpend < 1)) {
    throw new Error('INVALID_GIFT_THRESHOLD: Giá trị đơn tối thiểu phải là số nguyên dương theo tiền chức năng.');
  }
  if (comboType === 'BUY_QTY' &&
      (!/^[A-Z0-9][A-Z0-9._-]{0,79}$/.test(triggerSku) ||
       !Number.isInteger(buyQuantity) || buyQuantity < 1 || buyQuantity > 1000)) {
    throw new Error('INVALID_GIFT_TRIGGER: Mã hàng mua và số lượng điều kiện không hợp lệ.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000000 ||
      !Number.isInteger(priority) || priority < 0 || priority > 9999) {
    throw new Error('INVALID_GIFT_LIMIT: Hạn mức hoặc mức ưu tiên không hợp lệ.');
  }
  if (!startDate || !endDate || startDate > endDate) {
    throw new Error('INVALID_GIFT_SCHEDULE: Cần ngày bắt đầu và ngày kết thúc hợp lệ.');
  }
  if (!['OPEN', 'CLOSE'].includes(status)) throw new Error('INVALID_GIFT_STATUS: Trạng thái chương trình không hợp lệ.');
  return {
    campaignId: String(existingCampaignId || item.campaignId || '').trim() ||
      'GIFT-' + Utilities.getUuid().replace(/-/g, '').substring(0, 16).toUpperCase(),
    name: name,
    comboType: comboType,
    triggerSku: comboType === 'BUY_QTY' ? triggerSku : '',
    minimumSpend: comboType === 'MIN_SPEND' ? minimumSpend : 0,
    buyQuantity: comboType === 'BUY_QTY' ? buyQuantity : 0,
    giftSku: giftSku,
    giftQuantity: giftQuantity,
    branchScope: promotionGiftBranchScope_(item.branchScope, actor),
    currencyCode: retailPosCurrencyCode_(),
    startDate: startDate,
    endDate: endDate,
    priority: priority,
    limit: limit,
    status: status
  };
}

function promotionGiftValidateCatalog_(spreadsheet, rule) {
  var branchesSheet = spreadsheet.getSheetByName('RetailPOSBranches');
  if (!branchesSheet || branchesSheet.getLastRow() < 2) {
    throw new Error('GIFT_BRANCH_CONFIGURATION: Cấu hình chi nhánh POS trước khi bật quy tắc quà tặng.');
  }
  var rows = branchesSheet.getDataRange().getValues();
  var branches = rule.branchScope === 'ALL'
    ? rows.slice(1).map(function(row) { return String(row[0] || '').trim().toUpperCase(); }).filter(Boolean)
    : rule.branchScope.split(',');
  if (!branches.length) throw new Error('GIFT_BRANCH_CONFIGURATION: Không tìm thấy chi nhánh áp dụng.');
  var masterSheet = typeof getMasterDataSheet_ === 'function'
    ? getMasterDataSheet_()
    : spreadsheet.getSheetByName('MasterData');
  if (!masterSheet || masterSheet.getLastRow() < 2) {
    throw new Error('PRODUCT_CATALOG_UNAVAILABLE: Không truy cập được danh mục hàng hóa.');
  }
  var masterValues = masterSheet.getDataRange().getValues();
  branches.forEach(function(branch) {
    var config = retailPosGetBranchConfig_(branch, branchesSheet);
    retailPosFindProduct_(rule.giftSku, config, masterValues);
    if (rule.triggerSku) retailPosFindProduct_(rule.triggerSku, config, masterValues);
  });
}

function promotionGiftSave_(token, item, originalName) {
  var lock;
  try {
    var actor = purchaseRequireActor_(token, PROMOTION_SUBMODULE_MANAGERS_);
    var spreadsheet = getPurchaseSpreadsheet_();
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    var sheet = promotionGiftEnsureSheet_(spreadsheet);
    var rows = sheet.getDataRange().getValues();
    var campaignId = String(item && item.campaignId || '').trim();
    var original = String(originalName || '').trim().toLowerCase();
    var matches = [];
    for (var i = 1; i < rows.length; i++) {
      if ((campaignId && String(rows[i][9] || '').trim() === campaignId) ||
          (!campaignId && original && String(rows[i][1] || '').trim().toLowerCase() === original)) {
        matches.push(i);
      }
    }
    if (matches.length > 1) throw new Error('AMBIGUOUS_GIFT_COMBO: Có nhiều chương trình trùng khóa; không thể cập nhật an toàn.');
    var matchIndex = matches.length ? matches[0] : -1;
    if (campaignId && matchIndex < 0) throw new Error('GIFT_COMBO_NOT_FOUND: Không tìm thấy chương trình quà tặng.');
    var existing = matchIndex >= 0 ? promotionGiftMapRow_(rows[matchIndex], spreadsheet, matchIndex) : null;
    var normalized = promotionGiftNormalize_(item, actor, existing ? existing.campaignId : '');
    promotionGiftValidateCatalog_(spreadsheet, normalized);
    var used = existing ? promotionGiftConsumption_(spreadsheet, existing.campaignId, true) : 0;
    if (used > normalized.limit) throw new Error('GIFT_LIMIT_BELOW_GIVEN: Hạn mức không thể thấp hơn số quà đã cấp hoặc đang đối soát.');
    if (existing && used > 0 &&
        (existing.comboType !== normalized.comboType || existing.triggerSku !== normalized.triggerSku ||
         existing.giftSku !== normalized.giftSku || existing.giftQuantity !== normalized.giftQuantity)) {
      throw new Error('GIFT_CAMPAIGN_LOCKED: Không thể đổi điều kiện hoặc SKU sau khi đã phát quà; hãy tạo chương trình mới.');
    }
    for (var d = 1; d < rows.length; d++) {
      if (d !== matchIndex && String(rows[d][1] || '').trim().toLowerCase() === normalized.name.toLowerCase()) {
        throw new Error('DUPLICATE_GIFT_COMBO: Tên chương trình đã tồn tại.');
      }
    }
    var condition = normalized.comboType === 'MIN_SPEND'
      ? 'MIN_SPEND:' + normalized.minimumSpend
      : 'BUY_QTY:' + normalized.triggerSku + ':' + normalized.buyQuantity;
    var row = [
      matchIndex >= 0 ? rows[matchIndex][0] : rows.length,
      normalized.name,
      normalized.comboType,
      condition,
      normalized.giftSku,
      0,
      existing ? existing.countGiven : 0,
      normalized.limit,
      normalized.status,
      normalized.campaignId,
      normalized.triggerSku,
      normalized.minimumSpend,
      normalized.buyQuantity,
      normalized.giftSku,
      normalized.giftQuantity,
      normalized.branchScope,
      normalized.currencyCode,
      normalized.startDate,
      normalized.endDate,
      normalized.priority
    ];
    if (matchIndex >= 0) sheet.getRange(matchIndex + 1, 1, 1, row.length).setValues([row]);
    else sheet.appendRow(row);
    var saved = promotionGiftMapRow_(row, spreadsheet, matchIndex >= 0 ? matchIndex : rows.length - 1);
    return { success: true, message: 'Gift/BOGO được lưu dưới dạng quy tắc POS có kiểm soát tồn kho.', item: saved };
  } catch (error) {
    return promotionSubmodulesErrorResult_(error, 'GIFT_COMBO_SAVE_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release gift campaign lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function promotionGiftDelete_(token, campaignId) {
  var lock;
  try {
    purchaseRequireActor_(token, PROMOTION_SUBMODULE_MANAGERS_);
    var id = String(campaignId || '').trim();
    if (!id) throw new Error('INVALID_GIFT_CAMPAIGN_ID: Mã chương trình quà tặng là bắt buộc.');
    var spreadsheet = getPurchaseSpreadsheet_();
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    var sheet = promotionGiftEnsureSheet_(spreadsheet);
    var rows = sheet.getDataRange().getValues();
    var matches = [];
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][9] || '').trim() === id) matches.push(i);
    }
    if (matches.length !== 1) throw new Error(matches.length ? 'AMBIGUOUS_GIFT_COMBO: Không thể xác định duy nhất chương trình.' : 'GIFT_COMBO_NOT_FOUND: Không tìm thấy chương trình quà tặng.');
    if (promotionGiftConsumption_(spreadsheet, id, true) > 0) {
      throw new Error('GIFT_CAMPAIGN_HAS_FULFILLMENTS: Chương trình đã phát quà; hãy đóng thay vì xóa để giữ dấu vết giao dịch.');
    }
    sheet.deleteRow(matches[0] + 1);
    return { success: true, message: 'Đã xóa chương trình quà tặng chưa phát sinh giao dịch.' };
  } catch (error) {
    return promotionSubmodulesErrorResult_(error, 'GIFT_COMBO_DELETE_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release gift campaign delete lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function retailPosApplicableGift_(spreadsheet, actor, branch, lines, now, currencyCode) {
  var records = promotionGiftRead_(spreadsheet).filter(function(rule) {
    if (rule.migrationRequired || rule.status !== 'OPEN' || rule.currencyCode !== currencyCode ||
        rule.startDate > Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd') ||
        rule.endDate < Utilities.formatDate(now, retailPosTimeZone_(), 'yyyy-MM-dd')) return false;
    return rule.branchScope === 'ALL' || rule.branchScope.split(',').indexOf(branch) >= 0;
  });
  var candidates = records.map(function(rule) {
    var quantity = 0;
    if (rule.comboType === 'MIN_SPEND') {
      var eligibleSubtotal = lines.reduce(function(sum, line) { return sum + line.grossBeforeBillDiscount; }, 0);
      if (eligibleSubtotal >= rule.minimumSpend) quantity = rule.giftQuantity;
    } else if (rule.comboType === 'BUY_QTY') {
      var purchased = lines.reduce(function(sum, line) {
        return sum + (line.sku === rule.triggerSku ? line.quantity : 0);
      }, 0);
      quantity = Math.floor(purchased / rule.buyQuantity) * rule.giftQuantity;
    }
    if (quantity <= 0) return null;
    var capacity = Math.max(0, rule.limit -
      promotionGiftConsumption_(spreadsheet, rule.campaignId, true));
    quantity = Math.min(quantity, capacity);
    return quantity > 0 ? { rule: rule, quantity: quantity } : null;
  }).filter(Boolean);
  if (!candidates.length) return null;
  candidates.sort(function(a, b) {
    return b.rule.priority - a.rule.priority ||
      a.rule.campaignId.localeCompare(b.rule.campaignId);
  });
  if (candidates.length > 1 && candidates[0].rule.priority === candidates[1].rule.priority) {
    throw new Error('GIFT_RULE_AMBIGUOUS: Nhiều quy tắc quà tặng cùng ưu tiên phù hợp; cần chỉnh mức ưu tiên.');
  }
  return {
    campaignId: candidates[0].rule.campaignId,
    name: candidates[0].rule.name,
    giftSku: candidates[0].rule.giftSku,
    quantity: candidates[0].quantity,
    currencyCode: candidates[0].rule.currencyCode
  };
}
