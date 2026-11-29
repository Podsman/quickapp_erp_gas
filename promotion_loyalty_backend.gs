const PROMOTION_LOYALTY_TIER_SHEET_ = 'Promo_VipTiers';
const PROMOTION_LOYALTY_TIER_HEADERS_ = [
  'Mã hạng thẻ', 'Tên hạng thẻ', 'Icon', 'Màu sắc', 'Hạn mức chi tiêu',
  'Tỷ lệ tích điểm (%)', 'Quy tắc đổi điểm', 'Chiết khấu hóa đơn (%)',
  'Quyền lợi đặc quyền', 'Trạng thái'
];
const PROMOTION_LOYALTY_MANAGERS_ = [
  'admin', 'superadmin', 'manager', 'storemanager', 'store_manager'
];

function promotionLoyaltyEnsureTierSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName(PROMOTION_LOYALTY_TIER_SHEET_);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(PROMOTION_LOYALTY_TIER_SHEET_);
    sheet.appendRow(PROMOTION_LOYALTY_TIER_HEADERS_);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(PROMOTION_LOYALTY_TIER_HEADERS_);
    return sheet;
  }
  if (sheet.getLastColumn() < PROMOTION_LOYALTY_TIER_HEADERS_.length) {
    throw new Error('LOYALTY_SCHEMA_MISMATCH: Bảng hạng thành viên thiếu cột bắt buộc.');
  }
  var headers = sheet.getRange(1, 1, 1, PROMOTION_LOYALTY_TIER_HEADERS_.length).getValues()[0];
  for (var i = 0; i < PROMOTION_LOYALTY_TIER_HEADERS_.length; i++) {
    if (String(headers[i] || '').trim() !== PROMOTION_LOYALTY_TIER_HEADERS_[i]) {
      throw new Error('LOYALTY_SCHEMA_MISMATCH: Tiêu đề bảng hạng thành viên không khớp.');
    }
  }
  return sheet;
}

function promotionLoyaltyMapTierRow_(row) {
  return {
    id: String(row[0] || '').trim().toLowerCase(),
    name: String(row[1] || '').trim(),
    icon: String(row[2] || 'fa-crown').trim(),
    color: String(row[3] || 'amber').trim(),
    spendLabel: String(row[4] || '').trim(),
    pointRate: Number(row[5]) || 0,
    pointNote: String(row[6] || '').trim(),
    billDiscount: Number(row[7]) || 0,
    benefits: String(row[8] || '').trim(),
    status: String(row[9] || 'OPEN').trim().toUpperCase()
  };
}

function promotionLoyaltyReadTiers_(spreadsheet) {
  var sheet = promotionLoyaltyEnsureTierSheet_(spreadsheet);
  if (sheet.getLastRow() < 2) return [];
  return sheet.getDataRange().getValues().slice(1)
    .filter(function(row) { return String(row[1] || '').trim(); })
    .map(promotionLoyaltyMapTierRow_);
}

function promotionLoyaltyNormalizeTier_(item) {
  if (!item || typeof item !== 'object') {
    throw new Error('INVALID_LOYALTY_TIER: Thiếu dữ liệu hạng thành viên.');
  }
  var id = String(item.id || '').trim().toLowerCase();
  var name = String(item.name || '').trim();
  var pointRate = Number(item.pointRate);
  var billDiscount = Number(item.billDiscount);
  var status = String(item.status || 'OPEN').trim().toUpperCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) {
    throw new Error('INVALID_LOYALTY_TIER_ID: Mã hạng thành viên không hợp lệ.');
  }
  if (!name || name.length > 100) {
    throw new Error('INVALID_LOYALTY_TIER_NAME: Tên hạng thành viên là bắt buộc và tối đa 100 ký tự.');
  }
  if (!isFinite(pointRate) || pointRate < 0 || pointRate > 100 ||
      !isFinite(billDiscount) || billDiscount < 0 || billDiscount > 100) {
    throw new Error('INVALID_LOYALTY_TIER_RATE: Tỷ lệ tích điểm và chiết khấu phải từ 0 đến 100.');
  }
  if (!['OPEN', 'CLOSE'].includes(status)) {
    throw new Error('INVALID_LOYALTY_TIER_STATUS: Trạng thái hạng thành viên không hợp lệ.');
  }
  return [
    id,
    name,
    String(item.icon || 'fa-crown').trim().substring(0, 40),
    String(item.color || 'amber').trim().substring(0, 30),
    String(item.spendLabel || '').trim().substring(0, 100),
    pointRate,
    String(item.pointNote || '').trim().substring(0, 500),
    billDiscount,
    String(item.benefits || '').trim().substring(0, 500),
    status
  ];
}

function promotionLoyaltyResultError_(error, fallbackCode) {
  var raw = String(error && error.message || error);
  var separator = raw.indexOf(':');
  return {
    success: false,
    code: separator > 0 ? raw.substring(0, separator) : fallbackCode,
    message: separator > 0 ? raw.substring(separator + 1).trim() : raw
  };
}

function promotionLoyaltyGetTiers_(token, spreadsheet) {
  try {
    purchaseRequireActor_(token);
    return {
      success: true,
      vipTiers: promotionLoyaltyReadTiers_(spreadsheet || getPurchaseSpreadsheet_())
    };
  } catch (error) {
    return promotionLoyaltyResultError_(error, 'LOYALTY_READ_FAILED');
  }
}

function promotionLoyaltySaveTier_(token, item) {
  var lock;
  try {
    purchaseRequireActor_(token, PROMOTION_LOYALTY_MANAGERS_);
    var row = promotionLoyaltyNormalizeTier_(item);
    var spreadsheet = getPurchaseSpreadsheet_();
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    var sheet = promotionLoyaltyEnsureTierSheet_(spreadsheet);
    var values = sheet.getDataRange().getValues();
    var matchRow = -1;
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0] || '').trim().toLowerCase() === row[0]) {
        matchRow = i + 1;
        break;
      }
    }
    if (matchRow > 0) {
      sheet.getRange(matchRow, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
    }
    return { success: true, message: 'Đã lưu cấu hình hạng thành viên.', tier: promotionLoyaltyMapTierRow_(row) };
  } catch (error) {
    return promotionLoyaltyResultError_(error, 'LOYALTY_SAVE_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release loyalty tier lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}

function promotionLoyaltyDeleteTier_(token, tierId) {
  var lock;
  try {
    purchaseRequireActor_(token, PROMOTION_LOYALTY_MANAGERS_);
    var id = String(tierId || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(id)) {
      throw new Error('INVALID_LOYALTY_TIER_ID: Mã hạng thành viên không hợp lệ.');
    }
    var spreadsheet = getPurchaseSpreadsheet_();
    lock = LockService.getScriptLock();
    lock.waitLock(10000);
    var sheet = promotionLoyaltyEnsureTierSheet_(spreadsheet);
    var values = sheet.getDataRange().getValues();
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0] || '').trim().toLowerCase() === id) {
        sheet.deleteRow(i + 1);
        return { success: true, message: 'Đã xóa cấu hình hạng thành viên.' };
      }
    }
    throw new Error('LOYALTY_TIER_NOT_FOUND: Không tìm thấy hạng thành viên cần xóa.');
  } catch (error) {
    return promotionLoyaltyResultError_(error, 'LOYALTY_DELETE_FAILED');
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (releaseError) {
        console.error('Unable to release loyalty tier lock: ' + String(releaseError && releaseError.message || releaseError));
      }
    }
  }
}
