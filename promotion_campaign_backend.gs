const PROMOTION_CAMPAIGN_COLUMNS_ = [
  'CampaignId', 'VoucherCode', 'TargetAudience', 'BranchScope', 'MaxDiscount',
  'TimeSchedule', 'DayOfWeek', 'UsageLimit', 'PosFooterNote', 'CurrencyCode',
  'CreatedBy', 'CreatedAt', 'UpdatedBy', 'UpdatedAt'
];
const PROMOTION_CAMPAIGN_MANAGERS_ = ['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'];

function promotionCampaignFunctionalCurrency_() {
  if (typeof getSystemConfig !== 'function') return '';
  var config = getSystemConfig() || {};
  if (typeof taxResolveFunctionalCurrency_ === 'function') {
    return taxResolveFunctionalCurrency_(config.country, config);
  }
  var currency = String(config.functionalCurrency || '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(currency) ? currency : '';
}

function promotionCampaignEnsureSchema_() {
  var sheet = getDiscountConfigSheet_();
  if (!sheet) throw new Error('PROMOTION_SCHEMA: Không thể mở bảng discountConfig.');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'STT', 'Tên chương trình', 'Loại (PERCENT/FIXED)', 'Giá trị',
      'Danh mục áp dụng', 'Từ ngày', 'Đến ngày',
      'Trạng thái (OPEN/CLOSE)', 'Đơn tối thiểu'
    ]);
  }
  var lastColumn = sheet.getLastColumn();
  if (lastColumn < 9) throw new Error('PROMOTION_SCHEMA: discountConfig thiếu các cột dữ liệu chiến dịch hiện có.');
  var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(function(value) {
    return String(value || '').trim();
  });
  for (var i = 0; i < PROMOTION_CAMPAIGN_COLUMNS_.length; i++) {
    var required = PROMOTION_CAMPAIGN_COLUMNS_[i];
    if (headers.indexOf(required) >= 0) continue;
    lastColumn++;
    sheet.getRange(1, lastColumn).setValue(required);
    headers.push(required);
  }
  var indexes = {};
  headers.forEach(function(header, index) {
    if (header) indexes[header] = index;
  });
  return { sheet: sheet, headers: headers, indexes: indexes };
}

function promotionCampaignCreateId_() {
  return 'CMP-' + Utilities.getUuid().replace(/-/g, '').substring(0, 16).toUpperCase();
}

function promotionCampaignCreateCode_() {
  return 'PROMO-' + Utilities.getUuid().replace(/-/g, '').substring(0, 10).toUpperCase();
}

function promotionCampaignNormalizeStatus_(value) {
  var status = String(value || 'OPEN').trim().toUpperCase();
  return ['CLOSE', 'PAUSED', 'TẠM DỪNG', 'HẾT HẠN'].includes(status) ? 'CLOSE' : 'OPEN';
}

function promotionCampaignMapRow_(row, index, headers, indexes) {
  var id = row[0] !== '' && row[0] !== undefined ? row[0] : index;
  var campaignId = String(row[indexes.CampaignId] || '').trim();
  var voucherCode = String(row[indexes.VoucherCode] || '').trim().toUpperCase();
  return {
    id: id,
    stt: Number(row[0]) || index,
    rowNumber: index + 1,
    campaignId: campaignId,
    code: voucherCode,
    name: String(row[1] || '').trim(),
    type: String(row[2] || 'PERCENT').trim().toUpperCase(),
    value: Number(row[3]) || 0,
    category: String(row[4] || 'ALL').trim(),
    fromDate: promotionCampaignDateString_(row[5]),
    toDate: promotionCampaignDateString_(row[6]),
    status: promotionCampaignNormalizeStatus_(row[7]),
    minOrder: Number(row[8]) || 0,
    targetAudience: String(row[indexes.TargetAudience] || 'ALL').trim().toUpperCase(),
    branchScope: String(row[indexes.BranchScope] || 'ALL').trim().toUpperCase(),
    maxCap: Number(row[indexes.MaxDiscount]) || 0,
    timeSchedule: String(row[indexes.TimeSchedule] || 'ALL_DAY').trim().toUpperCase(),
    dayOfWeek: String(row[indexes.DayOfWeek] || 'EVERYDAY').trim().toUpperCase(),
    usageLimit: Number(row[indexes.UsageLimit]) || 0,
    posFooterNote: String(row[indexes.PosFooterNote] || '').trim(),
    currencyCode: String(row[indexes.CurrencyCode] || '').trim().toUpperCase(),
    createdBy: String(row[indexes.CreatedBy] || '').trim(),
    createdAt: row[indexes.CreatedAt] || '',
    updatedBy: String(row[indexes.UpdatedBy] || '').trim(),
    updatedAt: row[indexes.UpdatedAt] || ''
  };
}

function promotionCampaignDateString_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    var timeZone = typeof getSystemTimeZone_ === 'function' ? getSystemTimeZone_() : Session.getScriptTimeZone();
    return Utilities.formatDate(value, timeZone || 'UTC', 'yyyy-MM-dd');
  }
  var text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function promotionCampaignReadRows_(sheetInfo) {
  var info = sheetInfo || promotionCampaignEnsureSchema_();
  var data = info.sheet.getDataRange().getValues();
  var campaigns = [];
  var seenCodes = {};
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    if (!String(row[1] || '').trim()) continue;
    var campaign = promotionCampaignMapRow_(row, i, info.headers, info.indexes);
    var campaignId = campaign.campaignId || promotionCampaignCreateId_();
    var code = campaign.code;
    if (!code) code = 'PROMO-' + String(campaign.id || i).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    if (seenCodes[code]) code += '-' + i;
    seenCodes[code] = true;
    var updates = [];
    if (!campaign.campaignId) updates.push({ column: info.indexes.CampaignId + 1, value: campaignId });
    if (campaign.code !== code) updates.push({ column: info.indexes.VoucherCode + 1, value: code });
    updates.forEach(function(update) {
      info.sheet.getRange(i + 1, update.column).setValue(update.value);
    });
    campaign.campaignId = campaignId;
    campaign.code = code;
    if (!campaign.currencyCode && (campaign.type === 'FIXED' || campaign.minOrder > 0 || campaign.maxCap > 0)) {
      campaign.currencyCode = promotionCampaignFunctionalCurrency_();
    }
    campaigns.push(campaign);
  }
  return campaigns;
}

function promotionCampaignActor_(token, managementOnly) {
  return managementOnly
    ? purchaseRequireActor_(token, PROMOTION_CAMPAIGN_MANAGERS_)
    : purchaseRequireActor_(token);
}

function promotionCampaignCanAccessBranch_(actor, branch) {
  return actor.isGlobal || actor.allowedStores.indexOf(branch) >= 0;
}

function promotionCampaignBranchList_(value) {
  var text = String(value || 'ALL').trim().toUpperCase();
  if (!text || text === 'ALL') return ['ALL'];
  var branches = text.split(/[,;|]/).map(function(branch) {
    return branch.trim();
  }).filter(Boolean);
  if (!branches.length || branches.length > 50 ||
      branches.some(function(branch) { return !/^[A-Z0-9_-]{2,30}$/.test(branch); })) {
    throw new Error('INVALID_BRANCH_SCOPE: Phạm vi chi nhánh không hợp lệ.');
  }
  return branches.filter(function(branch, index) { return branches.indexOf(branch) === index; });
}

function promotionCampaignNormalize_(promo, existing) {
  if (!promo || typeof promo !== 'object') throw new Error('INVALID_PROMOTION: Thiếu dữ liệu chiến dịch.');
  var name = String(promo.name || '').trim();
  if (!name || name.length > 200) throw new Error('INVALID_PROMOTION_NAME: Tên chương trình là bắt buộc và tối đa 200 ký tự.');
  var type = String(promo.type || 'PERCENT').trim().toUpperCase();
  var value = Number(promo.value);
  if (!['PERCENT', 'FIXED'].includes(type) || !isFinite(value) || value <= 0 ||
      (type === 'PERCENT' && value > 100)) {
    throw new Error('INVALID_PROMOTION_VALUE: Loại và giá trị ưu đãi không hợp lệ.');
  }
  var minOrder = Number(promo.minOrder || 0);
  var maxCap = Number(promo.maxCap || 0);
  if (!isFinite(minOrder) || minOrder < 0 || !isFinite(maxCap) || maxCap < 0) {
    throw new Error('INVALID_PROMOTION_LIMIT: Giá trị đơn tối thiểu hoặc mức giảm tối đa không hợp lệ.');
  }
  var fromDate = String(promo.fromDate || '').trim();
  var toDate = String(promo.toDate || '').trim();
  if (!promotionCampaignIsIsoDate_(fromDate) || !promotionCampaignIsIsoDate_(toDate) || toDate < fromDate) {
    throw new Error('INVALID_PROMOTION_DATES: Ngày hiệu lực không hợp lệ.');
  }
  var usageLimit = Number(promo.usageLimit || 0);
  if (!isFinite(usageLimit) || usageLimit < 0 || Math.floor(usageLimit) !== usageLimit) {
    throw new Error('INVALID_PROMOTION_LIMIT: Giới hạn sử dụng phải là số nguyên không âm.');
  }
  var code = String(promo.code || (existing && existing.code) || '').trim().toUpperCase();
  if (code && !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code)) {
    throw new Error('INVALID_VOUCHER_CODE: Mã voucher chỉ được gồm 3-40 ký tự A-Z, 0-9, dấu gạch ngang hoặc gạch dưới.');
  }
  var currencyCode = String(promo.currencyCode || (existing && existing.currencyCode) || '').trim().toUpperCase();
  if (type === 'FIXED' || minOrder > 0 || maxCap > 0) {
    var functionalCurrency = promotionCampaignFunctionalCurrency_();
    if (!currencyCode) currencyCode = functionalCurrency;
    if (!functionalCurrency) {
      throw new Error('CURRENCY_NOT_CONFIGURED: Cần cấu hình mã tiền chức năng ISO 4217 cho giá trị tiền của chương trình.');
    }
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error('INVALID_CURRENCY: Mã tiền phải là mã ISO 4217 gồm ba chữ cái.');
    if (currencyCode !== functionalCurrency) {
      throw new Error('PROMOTION_CURRENCY_MISMATCH: Mã tiền phải khớp tiền chức năng của doanh nghiệp (' + functionalCurrency + ').');
    }
  }
  var timeSchedule = String(promo.timeSchedule || 'ALL_DAY').trim().toUpperCase();
  var dayOfWeek = String(promo.dayOfWeek || 'EVERYDAY').trim().toUpperCase();
  if (!['ALL_DAY', 'MORNING', 'LUNCH', 'EVENING'].includes(timeSchedule) ||
      !['EVERYDAY', 'WEEKDAYS', 'WEEKENDS'].includes(dayOfWeek)) {
    throw new Error('INVALID_PROMOTION_SCHEDULE: Khung giờ hoặc ngày áp dụng không hợp lệ.');
  }
  var targetAudience = String(promo.targetAudience || 'ALL').trim().toUpperCase();
  if (!['ALL', 'NEW', 'LOYAL', 'VIP'].includes(targetAudience)) {
    throw new Error('INVALID_PROMOTION_AUDIENCE: Đối tượng áp dụng không hợp lệ.');
  }
  return {
    name: name,
    code: code,
    type: type,
    value: value,
    category: String(promo.category || 'ALL').trim() || 'ALL',
    fromDate: fromDate,
    toDate: toDate,
    minOrder: minOrder,
    status: promotionCampaignNormalizeStatus_(promo.status),
    targetAudience: targetAudience,
    branchScope: promotionCampaignBranchList_(promo.branchScope).join(','),
    maxCap: maxCap,
    timeSchedule: timeSchedule,
    dayOfWeek: dayOfWeek,
    usageLimit: usageLimit,
    posFooterNote: String(promo.posFooterNote || '').trim().substring(0, 500),
    currencyCode: currencyCode
  };
}

function promotionCampaignIsIsoDate_(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  var date = new Date(value + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().substring(0, 10) === value;
}

function promotionCampaignList_(token) {
  var actor = promotionCampaignActor_(token, false);
  var sheetInfo = promotionCampaignEnsureSchema_();
  var campaigns = promotionCampaignReadRows_(sheetInfo);
  return campaigns.filter(function(campaign) {
    if (campaign.branchScope === 'ALL' || actor.isGlobal) return true;
    return campaign.branchScope.split(',').some(function(branch) {
      return promotionCampaignCanAccessBranch_(actor, branch);
    });
  });
}

function promotionCampaignListLegacy_(token) {
  return promotionCampaignList_(token).filter(function(campaign) {
    return campaign.status === 'OPEN';
  }).map(function(campaign) {
    return {
      id: campaign.id,
      campaignId: campaign.campaignId,
      code: campaign.code,
      name: campaign.name,
      type: campaign.type,
      value: campaign.value,
      category: campaign.category,
      fromDate: campaign.fromDate,
      toDate: campaign.toDate,
      status: campaign.status,
      minOrder: campaign.minOrder,
      maxCap: campaign.maxCap,
      currencyCode: campaign.currencyCode
    };
  });
}

function promotionCampaignSave_(token, promo) {
  var actor = promotionCampaignActor_(token, true);
  var info = promotionCampaignEnsureSchema_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var campaigns = promotionCampaignReadRows_(info);
    var requestedId = String(promo && (promo.campaignId || promo.id) || '').trim();
    var existingIndex = campaigns.findIndex(function(campaign) {
      return requestedId && (String(campaign.campaignId) === requestedId || String(campaign.id) === requestedId);
    });
    var existing = existingIndex >= 0 ? campaigns[existingIndex] : null;
    if (existing && !actor.isGlobal &&
        (existing.branchScope === 'ALL' ||
          existing.branchScope.split(',').some(function(branch) {
            return !promotionCampaignCanAccessBranch_(actor, branch);
          }))) {
      throw new Error('BRANCH_FORBIDDEN: Không được quản lý chiến dịch ngoài phạm vi chi nhánh.');
    }
    var normalized = promotionCampaignNormalize_(promo, existing);
    if (!actor.isGlobal) {
      var requestedBranches = promotionCampaignBranchList_(normalized.branchScope);
      var outOfScope = requestedBranches.indexOf('ALL') >= 0 || requestedBranches.some(function(branch) {
        return !promotionCampaignCanAccessBranch_(actor, branch);
      });
      if (outOfScope) throw new Error('BRANCH_FORBIDDEN: Chỉ quản lý toàn cục mới được tạo chiến dịch cho mọi chi nhánh.');
    }
    var duplicate = campaigns.find(function(campaign, index) {
      return campaign.code.toUpperCase() === normalized.code.toUpperCase() && index !== existingIndex;
    });
    if (duplicate) throw new Error('DUPLICATE_VOUCHER_CODE: Mã voucher đã được sử dụng trong doanh nghiệp.');
    if (!normalized.code) normalized.code = promotionCampaignCreateCode_();
    while (campaigns.some(function(campaign, index) {
      return index !== existingIndex && campaign.code.toUpperCase() === normalized.code.toUpperCase();
    })) normalized.code = promotionCampaignCreateCode_();
    var now = new Date();
    var campaignId = existing ? existing.campaignId : promotionCampaignCreateId_();
    var rowIndex = existing ? existing.rowNumber : info.sheet.getLastRow() + 1;
    var row = existing
      ? info.sheet.getRange(rowIndex, 1, 1, info.headers.length).getValues()[0]
      : new Array(info.headers.length).fill('');
    row[0] = existing ? existing.id : Math.max(0, campaigns.reduce(function(max, item) {
      return Math.max(max, Number(item.stt) || 0);
    }, 0)) + 1;
    row[1] = normalized.name;
    row[2] = normalized.type;
    row[3] = normalized.value;
    row[4] = normalized.category;
    row[5] = normalized.fromDate;
    row[6] = normalized.toDate;
    row[7] = normalized.status;
    row[8] = normalized.minOrder;
    function setColumn(name, value) { row[info.indexes[name]] = value; }
    setColumn('CampaignId', campaignId);
    setColumn('VoucherCode', normalized.code);
    setColumn('TargetAudience', normalized.targetAudience);
    setColumn('BranchScope', normalized.branchScope);
    setColumn('MaxDiscount', normalized.maxCap);
    setColumn('TimeSchedule', normalized.timeSchedule);
    setColumn('DayOfWeek', normalized.dayOfWeek);
    setColumn('UsageLimit', normalized.usageLimit);
    setColumn('PosFooterNote', normalized.posFooterNote);
    setColumn('CurrencyCode', normalized.currencyCode);
    setColumn('CreatedBy', existing ? (existing.createdBy || actor.username) : actor.username);
    setColumn('CreatedAt', existing ? (existing.createdAt || now) : now);
    setColumn('UpdatedBy', actor.username);
    setColumn('UpdatedAt', now);
    info.sheet.getRange(rowIndex, 1, 1, info.headers.length).setValues([row]);
    return {
      success: true,
      message: existing ? 'Đã cập nhật chương trình khuyến mãi.' : 'Đã tạo chương trình khuyến mãi.',
      data: Object.assign({}, normalized, { id: row[0], stt: row[0], campaignId: campaignId })
    };
  } finally {
    lock.releaseLock();
  }
}

function promotionCampaignDelete_(token, campaignId, name) {
  var actor = promotionCampaignActor_(token, true);
  var info = promotionCampaignEnsureSchema_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var campaigns = promotionCampaignReadRows_(info);
    var target = campaigns.find(function(campaign) {
      return String(campaign.campaignId) === String(campaignId || '') ||
        (!campaignId && String(campaign.name).toLowerCase() === String(name || '').trim().toLowerCase());
    });
    if (!target) return { success: false, code: 'PROMOTION_NOT_FOUND', message: 'Không tìm thấy chương trình khuyến mãi.' };
    if (!actor.isGlobal && target.branchScope !== 'ALL' &&
        target.branchScope.split(',').some(function(branch) { return !promotionCampaignCanAccessBranch_(actor, branch); })) {
      throw new Error('BRANCH_FORBIDDEN: Không được quản lý chiến dịch ngoài phạm vi chi nhánh.');
    }
    if (promotionCampaignHasRedemption_(getPurchaseSpreadsheet_(), target.campaignId)) {
      return promotionCampaignSetStatus_(info, target, 'CLOSE', actor);
    }
    var data = info.sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][info.indexes.CampaignId] || '') === target.campaignId) {
        info.sheet.deleteRow(i + 1);
        return { success: true, message: 'Đã xóa chương trình khuyến mãi.' };
      }
    }
    return { success: false, code: 'PROMOTION_NOT_FOUND', message: 'Không tìm thấy chương trình khuyến mãi.' };
  } finally {
    lock.releaseLock();
  }
}

function promotionCampaignHasRedemption_(spreadsheet, campaignId) {
  if (typeof RETAIL_POS_SHEETS_ === 'undefined') return false;
  var definition = RETAIL_POS_SHEETS_.sales;
  var sheet = spreadsheet.getSheetByName(definition.name);
  if (!sheet || sheet.getLastRow() < 2) return false;
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(value) {
    return String(value || '').trim();
  });
  var campaignColumn = headers.indexOf('PromotionId');
  var statusColumn = headers.indexOf('Status');
  if (campaignColumn < 0 || statusColumn < 0) return false;
  var rows = sheet.getDataRange().getValues();
  return rows.slice(1).some(function(row) {
    return String(row[campaignColumn] || '') === String(campaignId) &&
      String(row[statusColumn] || '').toUpperCase() === 'COMPLETED';
  });
}

function promotionCampaignSetStatus_(info, campaign, status, actor) {
  var data = info.sheet.getDataRange().getValues();
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][info.indexes.CampaignId] || '') !== campaign.campaignId) continue;
    info.sheet.getRange(i + 1, 8).setValue(status);
    info.sheet.getRange(i + 1, info.indexes.UpdatedBy + 1).setValue(actor.username);
    info.sheet.getRange(i + 1, info.indexes.UpdatedAt + 1).setValue(new Date());
    return { success: true, message: 'Đã tạm dừng chiến dịch đã có giao dịch để bảo toàn lịch sử.' };
  }
  return { success: false, code: 'PROMOTION_NOT_FOUND', message: 'Không tìm thấy chương trình khuyến mãi.' };
}

function promotionCampaignToggle_(token, campaignId, newStatus) {
  var actor = promotionCampaignActor_(token, true);
  var info = promotionCampaignEnsureSchema_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var campaign = promotionCampaignReadRows_(info).find(function(item) {
      return String(item.campaignId) === String(campaignId || '');
    });
    if (!campaign) return { success: false, code: 'PROMOTION_NOT_FOUND', message: 'Không tìm thấy chương trình khuyến mãi.' };
    if (!actor.isGlobal && (campaign.branchScope === 'ALL' ||
        campaign.branchScope.split(',').some(function(branch) { return !promotionCampaignCanAccessBranch_(actor, branch); }))) {
      throw new Error('BRANCH_FORBIDDEN: Không được quản lý chiến dịch ngoài phạm vi chi nhánh.');
    }
    return promotionCampaignSetStatus_(info, campaign, promotionCampaignNormalizeStatus_(newStatus), actor);
  } finally {
    lock.releaseLock();
  }
}

function promotionCampaignValidateForPos_(spreadsheet, actor, payload, lines, now) {
  var campaignId = String(payload && payload.campaignId || '').trim();
  var code = String(payload && payload.voucherCode || '').trim().toUpperCase();
  if (!campaignId && !code) return null;
  if (campaignId && code) throw new Error('INVALID_PROMOTION_REQUEST: Chỉ được gửi campaignId hoặc voucherCode.');
  var campaign = promotionCampaignReadRows_(promotionCampaignEnsureSchema_()).find(function(item) {
    return campaignId
      ? String(item.campaignId) === campaignId
      : String(item.code).toUpperCase() === code;
  });
  if (!campaign) throw new Error('VOUCHER_NOT_FOUND: Không tìm thấy mã ưu đãi.');
  if (campaign.status !== 'OPEN') throw new Error('PROMOTION_INACTIVE: Chương trình đã tạm dừng.');
  if (campaign.targetAudience !== 'ALL') {
    throw new Error('PROMOTION_AUDIENCE_UNSUPPORTED: Ưu đãi theo phân khúc thành viên chưa được bật trong giai đoạn này.');
  }
  var timeZone = typeof getSystemTimeZone_ === 'function'
    ? getSystemTimeZone_()
    : ((typeof Session !== 'undefined' && Session.getScriptTimeZone()) || 'UTC');
  var today = Utilities.formatDate(now, timeZone, 'yyyy-MM-dd');
  if (!campaign.fromDate || !campaign.toDate || today < campaign.fromDate || today > campaign.toDate) {
    throw new Error('PROMOTION_OUT_OF_WINDOW: Chương trình chưa bắt đầu hoặc đã hết hạn.');
  }
  var weekday = Number(Utilities.formatDate(now, timeZone, 'u'));
  if (campaign.dayOfWeek === 'WEEKDAYS' && (weekday < 1 || weekday > 5) ||
      campaign.dayOfWeek === 'WEEKENDS' && (weekday < 6 || weekday > 7)) {
    throw new Error('PROMOTION_DAY_MISMATCH: Chương trình không áp dụng vào ngày này.');
  }
  var clock = Utilities.formatDate(now, timeZone, 'HH:mm');
  var windows = { MORNING: ['06:00', '11:00'], LUNCH: ['11:00', '14:00'], EVENING: ['17:00', '23:00'] };
  if (windows[campaign.timeSchedule] &&
      (clock < windows[campaign.timeSchedule][0] || clock >= windows[campaign.timeSchedule][1])) {
    throw new Error('PROMOTION_TIME_MISMATCH: Chương trình không áp dụng trong khung giờ này.');
  }
  var branch = String(payload.branch || actor.store || '').trim().toUpperCase();
  if (!promotionCampaignCanAccessBranch_(actor, branch)) {
    throw new Error('BRANCH_FORBIDDEN: Không được áp dụng ưu đãi tại chi nhánh này.');
  }
  if (campaign.branchScope !== 'ALL' && campaign.branchScope.split(',').indexOf(branch) < 0) {
    throw new Error('PROMOTION_BRANCH_MISMATCH: Chương trình không áp dụng tại chi nhánh này.');
  }
  var currencyCode = promotionCampaignFunctionalCurrency_();
  if ((campaign.type === 'FIXED' || campaign.minOrder > 0 || campaign.maxCap > 0) &&
      (!currencyCode || campaign.currencyCode !== currencyCode)) {
    throw new Error('PROMOTION_CURRENCY_MISMATCH: Mã tiền của giá trị ưu đãi không khớp tiền chức năng của doanh nghiệp.');
  }
  if (campaign.usageLimit > 0) {
    var saleSheet = spreadsheet.getSheetByName('RetailPOSSales');
    if (saleSheet && saleSheet.getLastRow() > 1) {
      var headers = saleSheet.getRange(1, 1, 1, saleSheet.getLastColumn()).getValues()[0].map(function(value) {
        return String(value || '').trim();
      });
      var idColumn = headers.indexOf('PromotionId');
      var statusColumn = headers.indexOf('Status');
      var rows = saleSheet.getDataRange().getValues();
      var used = rows.slice(1).filter(function(row) {
        return idColumn >= 0 && statusColumn >= 0 &&
          String(row[idColumn] || '') === campaign.campaignId &&
          String(row[statusColumn] || '').toUpperCase() === 'COMPLETED';
      }).length;
      if (used >= campaign.usageLimit) throw new Error('PROMOTION_LIMIT_REACHED: Đã hết lượt sử dụng chương trình.');
    }
  }
  return campaign;
}

function promotionCampaignErrorResult_(error, fallbackCode) {
  if (error && error.success === false) return error;
  var raw = String(error && error.message || error);
  var separator = raw.indexOf(':');
  return {
    success: false,
    code: separator > 0 ? raw.substring(0, separator) : (fallbackCode || 'PROMOTION_FAILED'),
    message: separator > 0 ? raw.substring(separator + 1).trim() : raw
  };
}
