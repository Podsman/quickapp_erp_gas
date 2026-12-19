var QUICKAPP_ACTIVATION_SHEET_ = 'App_Activations';
var QUICKAPP_ACTIVATION_HEADERS_ = [
  'WebID',
  'Username',
  'License Key',
  'Activated At',
  'Expires At',
  'Last Validated At',
  'Status',
  'Validator Message',
  'Cumulative Expires At',
  'Granted Days',
  'Store',
  'Hidden Login Accounts'
];
var QUICKAPP_ACTIVATION_LEGACY_HEADERS_ = QUICKAPP_ACTIVATION_HEADERS_.slice(0, 8);
var QUICKAPP_LICENSE_VALIDATION_URL_ = 'https://www.xpods.vn/api/validate-key.php';

/**
 * Chạy hàm này MỘT LẦN trong trình soạn thảo Apps Script (bằng tài khoản chủ sở hữu)
 * để cấp quyền script.external_request cho UrlFetchApp.
 */
function authorizeQuickappExternalRequest() {
  var response = UrlFetchApp.fetch(QUICKAPP_LICENSE_VALIDATION_URL_, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ key_value: 'AUTH-CHECK', hwid: 'WEB-0000000000000000', remaining_trial_days: 0, platform: 'web' }),
    muteHttpExceptions: true
  });
  Logger.log('Đã cấp quyền kết nối ngoài. HTTP ' + response.getResponseCode());
  return response.getResponseCode();
}

function quickappActivationNowMs_() {
  try {
    if (typeof __xpodsGetTrustedNowMs === 'function') {
      var trusted = Number(__xpodsGetTrustedNowMs());
      if (isFinite(trusted) && trusted > 0) return trusted;
    }
  } catch (e) {}
  return Date.now();
}

function quickappActivationNormalizeDeviceId_(deviceId) {
  var match = String(deviceId || '').trim().match(/^web-([a-f0-9]{16,64})$/i);
  return match ? ('WEB-' + match[1].toLowerCase()) : '';
}

function quickappActivationParseExpiry_(value) {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }
  var text = String(value || '').trim();
  if (!text) return null;

  var localDate = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (localDate) {
    return new Date(
      Date.UTC(
        Number(localDate[1]),
        Number(localDate[2]) - 1,
        Number(localDate[3]),
        Number(localDate[4]),
        Number(localDate[5]),
        Number(localDate[6])
      ) - 7 * 60 * 60 * 1000
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  var parsed = new Date(text);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function quickappActivationGetSpreadsheet_() {
  if (typeof quickappTenantModeEnabled_ === 'function' && quickappTenantModeEnabled_()) {
    return quickappTenantRegistrySpreadsheet_();
  }
  if (typeof getPurchaseSpreadsheet_ === 'function') return getPurchaseSpreadsheet_();
  if (typeof getMasterSpreadsheet === 'function') return getMasterSpreadsheet();
  if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp.getActiveSpreadsheet()) {
    return SpreadsheetApp.getActiveSpreadsheet();
  }
  throw new Error('Không truy cập được workbook ERP để lưu key kích hoạt.');
}

function quickappActivationEnsureSheet_() {
  var spreadsheet = quickappActivationGetSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(QUICKAPP_ACTIVATION_SHEET_);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(QUICKAPP_ACTIVATION_SHEET_);
    var foodSafetySheet = spreadsheet.getSheetByName('FoodSafetyLog');
    if (foodSafetySheet && typeof sheet.setIndex === 'function' &&
        typeof foodSafetySheet.getIndex === 'function') {
      sheet.setIndex(foodSafetySheet.getIndex() + 1);
    }
    sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).setValues([QUICKAPP_ACTIVATION_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    if (typeof sheet.protect === 'function') {
      var protection = sheet.protect();
      protection.setDescription('xPods-miniERP license activation records; contains product keys');
      protection.removeEditors(protection.getEditors());
      if (protection.canDomainEdit()) protection.setDomainEdit(false);
    }
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).setValues([QUICKAPP_ACTIVATION_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  } else {
    if (typeof sheet.getMaxColumns === 'function' && typeof sheet.insertColumnsAfter === 'function' &&
        sheet.getMaxColumns() < QUICKAPP_ACTIVATION_HEADERS_.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), QUICKAPP_ACTIVATION_HEADERS_.length - sheet.getMaxColumns());
    }
    var headerRow = sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues()[0];
    for (var i = 0; i < QUICKAPP_ACTIVATION_LEGACY_HEADERS_.length; i++) {
      var actualHeader = String(headerRow[i] || '').trim();
      if (i === 0 && (actualHeader === 'WebID' || actualHeader === 'Device Fingerprint')) continue;
      if (actualHeader !== QUICKAPP_ACTIVATION_LEGACY_HEADERS_[i]) {
        throw new Error('SCHEMA_MISMATCH: Cấu trúc sheet App_Activations không hợp lệ.');
      }
    }
    var extensionHeaders = headerRow.slice(8, QUICKAPP_ACTIVATION_HEADERS_.length);
    for (var extensionIndex = 0; extensionIndex < extensionHeaders.length; extensionIndex++) {
      var extensionHeader = String(extensionHeaders[extensionIndex] || '').trim();
      if (extensionHeader && extensionHeader !== QUICKAPP_ACTIVATION_HEADERS_[8 + extensionIndex]) {
        throw new Error('SCHEMA_MISMATCH: Tiêu đề cột bổ sung trong App_Activations không hợp lệ.');
      }
    }
    if (extensionHeaders.some(function (header, index) {
      return String(header || '').trim() !== QUICKAPP_ACTIVATION_HEADERS_[8 + index];
    })) {
      sheet.getRange(1, 9, 1, QUICKAPP_ACTIVATION_HEADERS_.length - 8).setValues([QUICKAPP_ACTIVATION_HEADERS_.slice(8)]);
    }
  }
  var foodSafetySheet = spreadsheet.getSheetByName('FoodSafetyLog');
  if (foodSafetySheet && typeof sheet.setIndex === 'function' &&
      typeof sheet.getIndex === 'function' && typeof foodSafetySheet.getIndex === 'function' &&
      sheet.getIndex() !== foodSafetySheet.getIndex() + 1) {
    var targetIndex = foodSafetySheet.getIndex() + 1;
    if (sheet.getIndex() < foodSafetySheet.getIndex()) targetIndex -= 1;
    sheet.setIndex(targetIndex);
  }
  quickappActivationMigrateLegacyRecords_(spreadsheet, sheet);
  return sheet;
}

function quickappActivationMigrateLegacyRecords_(spreadsheet, targetSheet) {
  var properties = PropertiesService.getScriptProperties();
  var targetId = typeof spreadsheet.getId === 'function' ? spreadsheet.getId() : '';
  var completedTargetId = properties.getProperty('QUICKAPP_ACTIVATION_MIGRATION_DONE');
  if (completedTargetId && completedTargetId === targetId) return;

  var legacySpreadsheetId = properties.getProperty('QUICKAPP_ACTIVATION_SPREADSHEET_ID');
  if (legacySpreadsheetId && typeof spreadsheet.getId === 'function' &&
      legacySpreadsheetId !== spreadsheet.getId()) {
    var legacySpreadsheet = SpreadsheetApp.openById(legacySpreadsheetId);
    var legacySheet = legacySpreadsheet.getSheetByName(QUICKAPP_ACTIVATION_SHEET_);
    if (legacySheet && legacySheet.getLastRow() > 1) {
      var legacyRows = legacySheet.getRange(
        2, 1, legacySheet.getLastRow() - 1, QUICKAPP_ACTIVATION_LEGACY_HEADERS_.length
      ).getValues();
      var knownKeys = {};
      if (targetSheet.getLastRow() > 1) {
        var currentRows = targetSheet.getRange(
          2, 1, targetSheet.getLastRow() - 1, QUICKAPP_ACTIVATION_HEADERS_.length
        ).getValues();
        currentRows.forEach(function (row) {
          knownKeys[String(row[0] || '').trim().toLowerCase() + '|' +
            String(row[2] || '').trim().toUpperCase()] = true;
        });
      }
      legacyRows.forEach(function (row) {
        var webId = quickappActivationNormalizeDeviceId_(row[0]);
        var key = String(row[2] || '').trim().toUpperCase();
        if (!webId || !key || knownKeys[webId.toLowerCase() + '|' + key]) return;
        var expiry = quickappActivationParseExpiry_(row[4]);
        var activatedAt = quickappActivationParseExpiry_(row[3]);
        var grantedDays = expiry && activatedAt
          ? Math.max(0, Math.ceil((expiry.getTime() - activatedAt.getTime()) / 86400000))
          : 0;
        targetSheet.appendRow(row.concat([expiry || '', grantedDays]));
        knownKeys[webId.toLowerCase() + '|' + key] = true;
      });
    }
  }
  properties.setProperty('QUICKAPP_ACTIVATION_MIGRATION_DONE', targetId || 'true');
}

function initializeQuickappActivationStorage() {
  try {
    quickappActivationEnsureSheet_();
    return { success: true, message: 'Sheet lưu key kích hoạt trong workbook ERP đã sẵn sàng.' };
  } catch (error) {
    Logger.log('Unable to initialize xPods-miniERP activation storage: ' + String(error && error.message || error));
    throw new Error('Không thể khởi tạo sheet key trong workbook ERP: ' +
      String(error && error.message || error || 'Lỗi không xác định.'));
  }
}

function quickappActivationFindAllByDevice_(sheet, deviceId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var target = String(deviceId || '').trim().toLowerCase();
  var rows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues();
  return rows.reduce(function (matches, row, index) {
    if (String(row[0] || '').trim().toLowerCase() === target) {
      matches.push({ row: row, rowNumber: index + 2 });
    }
    return matches;
  }, []);
}

function quickappActivationValidateWithIssuer_(key, deviceId) {
  if (typeof UrlFetchApp === 'undefined') {
    return { success: false, temporaryFailure: true, message: 'Dịch vụ xác thực key chưa khả dụng.' };
  }
  try {
    var response = UrlFetchApp.fetch(QUICKAPP_LICENSE_VALIDATION_URL_, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      payload: JSON.stringify({
        key_value: key,
        hwid: deviceId,
        remaining_trial_days: 0,
        platform: 'web'
      }),
      muteHttpExceptions: true
    });
    var statusCode = response.getResponseCode();
    var data;
    try {
      data = JSON.parse(response.getContentText());
    } catch (parseError) {
      return {
        success: false,
        temporaryFailure: statusCode >= 500,
        message: 'Máy chủ Podsman Enterprise trả về dữ liệu xác thực không hợp lệ.'
      };
    }
    if (statusCode < 200 || statusCode >= 300) {
      return {
        success: false,
        temporaryFailure: statusCode >= 500,
        message: String(data && data.message || 'Không thể xác thực key với Podsman Enterprise.')
      };
    }
    if (!data || data.success !== true) {
      return {
        success: false,
        temporaryFailure: false,
        message: String(data && data.message || 'Key không hợp lệ hoặc đã được gắn với WebID khác.')
      };
    }
    var expiry = quickappActivationParseExpiry_(data.expiry);
    if (!expiry || expiry.getTime() <= Date.now()) {
      return {
        success: false,
        temporaryFailure: false,
        message: 'Key đã hết hạn hoặc máy chủ không trả về thời hạn hợp lệ.'
      };
    }
    return {
      success: true,
      expiry: expiry,
      message: String(data.message || 'Key đã được xác thực.')
    };
  } catch (error) {
    var rawDetail = String(error && error.message || error || '').replace(/\s+/g, ' ').trim();
    var detail = key ? rawDetail.split(key).join('***') : rawDetail;
    if (detail.length > 180) detail = detail.slice(0, 177) + '...';
    Logger.log('xPods-miniERP license validation failed: ' + detail);
    if (/script\.external_request|UrlFetchApp\.fetch|do not have permission|không có quyền/i.test(rawDetail)) {
      return {
        success: false,
        temporaryFailure: true,
        diagnostic: detail,
        message: 'Apps Script chưa được cấp quyền kết nối ra ngoài (script.external_request). Chủ sở hữu script cần mở trình soạn thảo Apps Script, chạy lại một hàm để cấp quyền và cập nhật bản triển khai Web App.' +
          (detail ? ' (' + detail + ')' : '')
      };
    }
    return {
      success: false,
      temporaryFailure: true,
      diagnostic: detail,
      message: 'Không thể kết nối máy chủ Podsman Enterprise. Vui lòng kiểm tra mạng và thử lại.' +
        (detail ? ' (' + detail + ')' : '')
    };
  }
}

function quickappActivationHasActiveBinding_(deviceId) {
  return quickappActivationLoginStore_(deviceId) !== null;
}

// null means the WebID cannot log in. An empty store keeps the legacy account list.
function quickappActivationLoginStore_(deviceId, tenantId) {
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) return null;
  var sheet = quickappActivationEnsureSheet_();
  var records = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId);
  var nowMs = quickappActivationNowMs_();
  var active = records.some(function (record) {
    var status = String(record.row[6] || '').trim();
    if (status !== 'ACTIVE' && status !== 'EXPIRED' && status !== 'TRIAL') return false;
    var expiry = quickappActivationParseExpiry_(record.row[8]) ||
      quickappActivationParseExpiry_(record.row[4]);
    return !!expiry && expiry.getTime() > nowMs;
  });
  if (!active) return null;
  return quickappDeviceAssignedStore_(records, tenantId, normalizedDeviceId);
}

function quickappTenantDeviceStoreKey_(tenantId, deviceId) {
  return 'WEBID_STORE:' + tenantId + ':' + quickappActivationNormalizeDeviceId_(deviceId);
}

function quickappDeviceAssignedStore_(records, tenantId, deviceId, propsSnapshot) {
  if (tenantId) {
    var key = quickappTenantDeviceStoreKey_(tenantId, deviceId);
    var override = propsSnapshot
      ? (Object.prototype.hasOwnProperty.call(propsSnapshot, key) ? propsSnapshot[key] : null)
      : PropertiesService.getScriptProperties().getProperty(key);
    if (override != null && override !== 'inherit') return override === 'unrestricted' ? '' : override;
  }
  for (var i = records.length - 1; i >= 0; i--) {
    var store = String(records[i].row[10] == null ? '' : records[i].row[10]).trim().toUpperCase();
    if (store) return store;
  }
  return '';
}

function quickappActivationGrantTrial_(sheet, deviceId) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var existing = quickappActivationFindAllByDevice_(sheet, deviceId);
    if (existing.length) return existing[0].row;

    var issuedAt = new Date(quickappActivationNowMs_());
    var expiry = new Date(issuedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    var trialKey = 'XPM-TRIAL-' + Utilities.getUuid().replace(/-/g, '').toUpperCase();
    var row = [
      deviceId, '', trialKey, issuedAt, expiry, issuedAt, 'TRIAL',
      '30-day trial granted for this WebID', expiry, 30
    ];
    sheet.appendRow(row);
    return row;
  } finally {
    lock.releaseLock();
  }
}

function quickappActivationDaysRemaining_(expiry) {
  var parsed = quickappActivationParseExpiry_(expiry);
  var nowMs = quickappActivationNowMs_();
  return parsed ? Math.max(0, Math.ceil((parsed.getTime() - nowMs) / 86400000)) : 0;
}

function quickappActivationFindKey_(sheet, deviceId, key) {
  var rows = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues()
    : [];
  var normalizedDeviceId = String(deviceId || '').trim().toLowerCase();
  var normalizedKey = String(key || '').trim().toUpperCase();
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][0] || '').trim().toLowerCase() === normalizedDeviceId &&
        String(rows[i][2] || '').trim().toUpperCase() === normalizedKey) {
      return { row: rows[i], rowNumber: i + 2 };
    }
  }
  return null;
}

function quickappActivationGetCumulativeExpiry_(records) {
  var maximum = null;
  records.forEach(function (record) {
    var status = String(record.row[6] || '').trim();
    if (status !== 'ACTIVE' && status !== 'EXPIRED' && status !== 'TRIAL') return;
    var expiry = quickappActivationParseExpiry_(record.row[8]) ||
      quickappActivationParseExpiry_(record.row[4]);
    if (expiry && (!maximum || expiry.getTime() > maximum.getTime())) maximum = expiry;
  });
  return maximum;
}

function quickappActivationIsExplicitRevocation_(message) {
  return /revoke|revoked|thu hồi|suspend|suspended|đã bị khóa|blocked|gắn với web.?id khác|another web.?id|different web.?id/i
    .test(String(message || ''));
}

function quickappActivationHasPriorGrant_(row) {
  return !!(row && (
    quickappActivationParseExpiry_(row[8]) ||
    quickappActivationParseExpiry_(row[5]) ||
    Number(row[9]) > 0
  ));
}

function getQuickappActivationStatus(deviceId) {
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) {
    return { success: false, temporaryFailure: false, message: 'Không nhận được WebID hợp lệ từ trình duyệt.' };
  }

  var sheet;
  var records;
  try {
    sheet = quickappActivationEnsureSheet_();
    records = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId);
  } catch (error) {
    Logger.log('Unable to read xPods-miniERP activation sheet: ' + String(error && error.message || error));
    return { success: false, temporaryFailure: true, message: 'Không thể đọc dữ liệu kích hoạt. Vui lòng thử lại khi có mạng.' };
  }
  if (!records.length) {
    if (typeof quickappTenantModeEnabled_ !== 'function' || !quickappTenantModeEnabled_()) {
      return { success: true, activated: false };
    }
    try {
      var nowMs = quickappActivationNowMs_();
      var trial = quickappActivationGrantTrial_(sheet, normalizedDeviceId);
      var trialExpiry = quickappActivationParseExpiry_(trial[8]);
      return {
        success: true,
        activated: !!trialExpiry && trialExpiry.getTime() > nowMs,
        isTrial: true,
        trialKey: String(trial[2] || ''),
        expiry: trialExpiry ? trialExpiry.toISOString() : '',
        daysRemaining: quickappActivationDaysRemaining_(trialExpiry),
        keyCount: 1,
        serverCheckedAt: new Date(nowMs).toISOString(),
        serverNowMs: nowMs
      };
    } catch (error) {
      Logger.log('Unable to grant 30-day trial: ' + String(error && error.message || error));
      return { success: false, temporaryFailure: true, message: 'Không thể cấp thời gian dùng thử. Vui lòng thử lại.' };
    }
  }

  var validCount = 0;
  var validTrialCount = 0;
  var temporaryFailure = null;
  var trustedNowMs = quickappActivationNowMs_();
  var now = new Date(trustedNowMs);
  records.forEach(function (record) {
    var status = String(record.row[6] || '').trim();
    var validatorMessage = String(record.row[7] || '').trim();
    if (status === 'TRIAL') {
      var trialExpiry = quickappActivationParseExpiry_(record.row[8]) ||
        quickappActivationParseExpiry_(record.row[4]);
      if (trialExpiry && trialExpiry.getTime() > now.getTime()) {
        validCount += 1;
        validTrialCount += 1;
      } else {
        sheet.getRange(record.rowNumber, 7).setValue('EXPIRED');
      }
      return;
    }
    var adminRevoked = status === 'REVOKED' &&
      /^Thu hồi bởi quản trị viên\b/i.test(validatorMessage);
    if (status !== 'ACTIVE' && (status !== 'REVOKED' || adminRevoked)) return;
    var cumulativeExpiry = quickappActivationParseExpiry_(record.row[8]) ||
      quickappActivationParseExpiry_(record.row[4]);
    if (!cumulativeExpiry || cumulativeExpiry.getTime() <= now.getTime()) {
      if (status === 'ACTIVE') sheet.getRange(record.rowNumber, 7).setValue('EXPIRED');
      return;
    }

    var validation = quickappActivationValidateWithIssuer_(String(record.row[2] || ''), normalizedDeviceId);
    if (!validation.success) {
      if (validation.temporaryFailure) {
        temporaryFailure = temporaryFailure || validation;
        return;
      }
      var isExpired = /hết hạn|expired/i.test(validation.message || '');
      var explicitRevocation = quickappActivationIsExplicitRevocation_(validation.message);
      if (explicitRevocation) {
        sheet.getRange(record.rowNumber, 7).setValue('REVOKED');
      } else if (isExpired) {
        sheet.getRange(record.rowNumber, 7).setValue('EXPIRED');
      } else if (quickappActivationHasPriorGrant_(record.row)) {
        sheet.getRange(record.rowNumber, 7).setValue('ACTIVE');
      } else {
        sheet.getRange(record.rowNumber, 7).setValue('REVOKED');
      }
      sheet.getRange(record.rowNumber, 8).setValue(validation.message);
      return;
    }
    validCount += 1;
    sheet.getRange(record.rowNumber, 7).setValue('ACTIVE');
    sheet.getRange(record.rowNumber, 5).setValue(validation.expiry);
    sheet.getRange(record.rowNumber, 6).setValue(now);
    sheet.getRange(record.rowNumber, 8).setValue(validation.message);
    if (!quickappActivationParseExpiry_(record.row[8])) {
      sheet.getRange(record.rowNumber, 9).setValue(cumulativeExpiry);
    }
  });

  var currentRecords = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId);
  var aggregateExpiry = quickappActivationGetCumulativeExpiry_(currentRecords);
  var creditedKeyCount = currentRecords.filter(function (record) {
    var status = String(record.row[6] || '').trim();
    var expiry = quickappActivationParseExpiry_(record.row[8]) ||
      quickappActivationParseExpiry_(record.row[4]);
    return (status === 'ACTIVE' || status === 'EXPIRED' || status === 'TRIAL') &&
      expiry && expiry.getTime() > now.getTime();
  }).length;
  if (validCount === 0) {
    if (temporaryFailure) {
      return {
        success: false,
        temporaryFailure: true,
        diagnostic: temporaryFailure.diagnostic,
        message: temporaryFailure.message
      };
    }
    if (creditedKeyCount === 0 || !aggregateExpiry || aggregateExpiry.getTime() <= now.getTime()) {
      return {
        success: true,
        activated: false,
        requiresActivation: true,
        message: 'Không còn key hợp lệ cho WebID này. Vui lòng nhập key còn hạn.'
      };
    }
  }
  if (!aggregateExpiry || aggregateExpiry.getTime() <= now.getTime()) {
    return { success: true, activated: false, requiresActivation: true, message: 'Key kích hoạt đã hết hạn.' };
  }

  return {
    success: true,
    activated: true,
    expiry: aggregateExpiry.toISOString(),
    daysRemaining: quickappActivationDaysRemaining_(aggregateExpiry),
    keyCount: creditedKeyCount,
    isTrial: validTrialCount > 0 && validCount === validTrialCount,
    trialKey: validTrialCount > 0
      ? String(currentRecords.find(function(record) {
          return String(record.row[6] || '').trim() === 'TRIAL';
        }).row[2] || '')
      : '',
    serverCheckedAt: now.toISOString(),
    serverNowMs: trustedNowMs
  };
}

function activateQuickapp(licenseKey, deviceId) {
  var cleanKey = String(licenseKey || '').trim().toUpperCase();
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) {
    return { success: false, message: 'Không nhận được WebID hợp lệ từ trình duyệt.' };
  }
  if (!/^[A-Z0-9][A-Z0-9-]{5,127}$/.test(cleanKey)) {
    return { success: false, message: 'Định dạng key không hợp lệ.' };
  }
  try {
    quickappActivationEnsureSheet_();
  } catch (error) {
    Logger.log('Unable to initialize xPods-miniERP activation storage: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể khởi tạo sheet key trong workbook ERP.' };
  }
  if (cleanKey.indexOf('XPM-TRIAL-') === 0) {
    var issuedTrial = quickappActivationFindKey_(
      quickappActivationEnsureSheet_(),
      normalizedDeviceId,
      cleanKey
    );
    var trialExpiry = issuedTrial && (quickappActivationParseExpiry_(issuedTrial.row[8]) ||
      quickappActivationParseExpiry_(issuedTrial.row[4]));
    var trialNowMs = quickappActivationNowMs_();
    if (!issuedTrial || String(issuedTrial.row[6] || '').trim() !== 'TRIAL' ||
        !trialExpiry || trialExpiry.getTime() <= trialNowMs) {
      return { success: false, message: 'Mã dùng thử này không hợp lệ hoặc không thuộc WebID hiện tại.' };
    }
    return {
      success: true,
      isTrial: true,
      trialKey: cleanKey,
      expiry: trialExpiry.toISOString(),
      daysRemaining: quickappActivationDaysRemaining_(trialExpiry),
      keyCount: 1,
      serverCheckedAt: new Date(trialNowMs).toISOString(),
      serverNowMs: trialNowMs
    };
  }

  var validation = quickappActivationValidateWithIssuer_(cleanKey, normalizedDeviceId);
  if (!validation.success) {
    return {
      success: false,
      message: validation.message,
      temporaryFailure: validation.temporaryFailure,
      diagnostic: validation.diagnostic
    };
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (lockError) {
    Logger.log('Unable to lock xPods-miniERP activation sheet: ' + String(lockError && lockError.message || lockError));
    return { success: false, message: 'Hệ thống đang bận. Vui lòng thử kích hoạt lại.' };
  }
  try {
    var sheet = quickappActivationEnsureSheet_();
    var lastRow = sheet.getLastRow();
    var sameDeviceRecords = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId);
    var existingKeyRecord = quickappActivationFindKey_(sheet, normalizedDeviceId, cleanKey);
    if (lastRow >= 2) {
      var checkNowMs = quickappActivationNowMs_();
      var existingRows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues();
      for (var i = 0; i < existingRows.length; i++) {
        var existingDevice = quickappActivationNormalizeDeviceId_(existingRows[i][0]);
        var existingKey = String(existingRows[i][2] || '').trim().toUpperCase();
        var existingStatus = String(existingRows[i][6] || '').trim();
        var existingExpiry = quickappActivationParseExpiry_(existingRows[i][8]) ||
          quickappActivationParseExpiry_(existingRows[i][4]);
        if (existingKey === cleanKey && existingDevice !== normalizedDeviceId &&
            existingStatus === 'ACTIVE' && existingExpiry && existingExpiry.getTime() > checkNowMs) {
          return { success: false, message: 'Key đang được gắn với một WebID khác. Vui lòng liên hệ Podsman Enterprise để reset kích hoạt cũ.' };
        }
      }
    }

    var trustedActNowMs = quickappActivationNowMs_();
    var now = new Date(trustedActNowMs);
    var aggregateExpiry = quickappActivationGetCumulativeExpiry_(sameDeviceRecords);
    var existingVendorExpiry = existingKeyRecord
      ? quickappActivationParseExpiry_(existingKeyRecord.row[4])
      : null;
    var rawGrantMilliseconds = existingKeyRecord
      ? (existingVendorExpiry
        ? Math.max(0, validation.expiry.getTime() - existingVendorExpiry.getTime())
        : Math.max(0, validation.expiry.getTime() - now.getTime()))
      : Math.max(0, validation.expiry.getTime() - now.getTime());
    var grantMilliseconds = existingKeyRecord && existingVendorExpiry
      ? Math.floor(rawGrantMilliseconds / 86400000) * 86400000
      : rawGrantMilliseconds;
    var extensionBase = aggregateExpiry && aggregateExpiry.getTime() > now.getTime()
      ? aggregateExpiry.getTime()
      : now.getTime();
    if (existingKeyRecord && grantMilliseconds === 0) {
      var existingCumulativeExpiry = quickappActivationParseExpiry_(existingKeyRecord.row[8]) ||
        quickappActivationParseExpiry_(existingKeyRecord.row[4]);
      if (!aggregateExpiry || (existingCumulativeExpiry &&
          existingCumulativeExpiry.getTime() > aggregateExpiry.getTime())) {
        aggregateExpiry = existingCumulativeExpiry;
      }
    } else {
      aggregateExpiry = new Date(extensionBase + grantMilliseconds);
    }
    if (!aggregateExpiry || aggregateExpiry.getTime() <= now.getTime()) {
      return { success: false, message: 'Key không còn thời hạn để kích hoạt.' };
    }
    var grantedDays = Math.max(
      Number(existingKeyRecord && existingKeyRecord.row[9] || 0),
      Math.ceil(grantMilliseconds / 86400000)
    );
    var row = [
      normalizedDeviceId,
      '',
      cleanKey,
      existingKeyRecord ? existingKeyRecord.row[3] : now,
      validation.expiry,
      now,
      'ACTIVE',
      validation.message,
      aggregateExpiry,
      grantedDays
    ];
    if (existingKeyRecord) {
      sheet.getRange(existingKeyRecord.rowNumber, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
    }
    var activeKeyCount = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId).filter(function (record) {
      return String(record.row[6] || '').trim() === 'ACTIVE';
    }).length;
    return {
      success: true,
      isTrial: false,
      expiry: aggregateExpiry.toISOString(),
      daysRemaining: quickappActivationDaysRemaining_(aggregateExpiry),
      keyCount: activeKeyCount,
      serverCheckedAt: now.toISOString(),
      serverNowMs: trustedActNowMs
    };
  } catch (error) {
    Logger.log('Unable to save xPods-miniERP activation: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể lưu thông tin kích hoạt vào sheet. Vui lòng thử lại.' };
  } finally {
    lock.releaseLock();
  }
}

function quickappActivationFormatIso_(value) {
  var parsed = quickappActivationParseExpiry_(value);
  return parsed ? parsed.toISOString() : '';
}

function quickappDeviceHiddenAccountsKey_(tenantId, deviceId) {
  return 'WEBID_HIDDEN_ACCOUNTS:' + (tenantId || 'default') + ':' + quickappActivationNormalizeDeviceId_(deviceId);
}

function quickappNormalizeHiddenAccounts_(list) {
  if (!Array.isArray(list)) return [];
  var seen = {};
  var result = [];
  list.forEach(function(item) {
    var normalized = String(item || '').trim().toLowerCase();
    if (!normalized || seen[normalized]) return;
    seen[normalized] = true;
    result.push(normalized);
  });
  result.sort();
  return result;
}

function quickappReadScriptPropertiesSnapshot_() {
  if (typeof PropertiesService === 'undefined') return null;
  var props = PropertiesService.getScriptProperties();
  return typeof props.getProperties === 'function' ? props.getProperties() : null;
}

function quickappParseHiddenAccountsCell_(value) {
  if (Array.isArray(value)) return quickappNormalizeHiddenAccounts_(value);
  var text = String(value == null ? '' : value).trim();
  if (!text) return [];
  if (text.charAt(0) === '[') {
    try {
      return quickappNormalizeHiddenAccounts_(JSON.parse(text));
    } catch (e) {}
  }
  return quickappNormalizeHiddenAccounts_(text.split(/[,;\r\n]+/));
}

function quickappDeviceHiddenAccountsFromRecords_(records) {
  if (!Array.isArray(records)) return [];
  for (var i = records.length - 1; i >= 0; i--) {
    var parsed = quickappParseHiddenAccountsCell_(records[i].row[11]);
    if (parsed.length) return parsed;
  }
  return [];
}

function quickappDeviceHiddenLoginAccounts_(tenantId, deviceId, propsSnapshot, records) {
  var id = quickappActivationNormalizeDeviceId_(deviceId);
  if (!id) return [];
  if (!tenantId) {
    var deviceRecords = Array.isArray(records) ? records : null;
    if (!deviceRecords) {
      try {
        deviceRecords = quickappActivationFindAllByDevice_(quickappActivationEnsureSheet_(), id);
      } catch (e) {
        deviceRecords = [];
      }
    }
    var fromSheet = quickappDeviceHiddenAccountsFromRecords_(deviceRecords);
    if (fromSheet.length) return fromSheet;
  }
  if (typeof PropertiesService === 'undefined') return [];
  var key = quickappDeviceHiddenAccountsKey_(tenantId, id);
  var raw = propsSnapshot
    ? (Object.prototype.hasOwnProperty.call(propsSnapshot, key) ? propsSnapshot[key] : null)
    : PropertiesService.getScriptProperties().getProperty(key);
  return quickappParseHiddenAccountsCell_(raw);
}

function quickappDeviceHiddenLoginAccountsSet_(tenantId, deviceId) {
  return new Set(quickappDeviceHiddenLoginAccounts_(tenantId, deviceId));
}

function quickappDeviceIsLoginAccountHidden_(tenantId, deviceId, username) {
  var key = String(username || '').trim().toLowerCase();
  if (!key) return false;
  return quickappDeviceHiddenLoginAccounts_(tenantId, deviceId).indexOf(key) >= 0;
}

function quickappSaveDeviceHiddenLoginAccounts_(tenantId, deviceId, hiddenAccounts, scoped) {
  var id = quickappActivationNormalizeDeviceId_(deviceId);
  if (!id) return [];
  var normalized = quickappNormalizeHiddenAccounts_(hiddenAccounts);
  if (tenantId) {
    if (typeof PropertiesService !== 'undefined') {
      var props = PropertiesService.getScriptProperties();
      var key = quickappDeviceHiddenAccountsKey_(tenantId, id);
      if (normalized.length) props.setProperty(key, JSON.stringify(normalized));
      else if (typeof props.deleteProperty === 'function') props.deleteProperty(key);
      else props.setProperty(key, '[]');
    }
    return normalized;
  }
  var sheet = scoped && scoped.sheet ? scoped.sheet : quickappActivationEnsureSheet_();
  var records = scoped && Array.isArray(scoped.records)
    ? scoped.records
    : quickappActivationFindAllByDevice_(sheet, id);
  if (records.length) {
    if (normalized.length) {
      for (var i = 0; i < records.length - 1; i++) {
        if (String(records[i].row[11] || '').trim()) {
          sheet.getRange(records[i].rowNumber, 12).setValue('');
        }
      }
      sheet.getRange(records[records.length - 1].rowNumber, 12).setValue(normalized.join(', '));
    } else {
      records.forEach(function(record) {
        sheet.getRange(record.rowNumber, 12).setValue('');
      });
    }
  }
  if (typeof PropertiesService !== 'undefined') {
    var legacyProps = PropertiesService.getScriptProperties();
    var legacyKey = quickappDeviceHiddenAccountsKey_('', id);
    if (typeof legacyProps.deleteProperty === 'function') legacyProps.deleteProperty(legacyKey);
    else legacyProps.setProperty(legacyKey, '');
  }
  return normalized;
}

function quickappAssertAdminDeviceInScope_(actor, id) {
  var sheet = quickappActivationEnsureSheet_();
  var records = quickappActivationFindAllByDevice_(sheet, id);
  if (!id || !records.length) throw new Error('Không tìm thấy WebID.');
  var props = null;
  var key = '';
  if (actor.tenantId) {
    props = PropertiesService.getScriptProperties();
    key = quickappTenantDeviceStoreKey_(actor.tenantId, id);
    if (props.getProperty(key) == null) throw new Error('WebID chưa đăng nhập vào doanh nghiệp này.');
  }
  var previous = quickappDeviceAssignedStore_(records, actor.tenantId, id);
  if (!actor.isGlobal && actor.allowedStores.indexOf(previous) < 0) throw new Error('WebID nằm ngoài phạm vi quản trị.');
  return { sheet: sheet, records: records, props: props, key: key };
}

function quickappAuthorizedStoresForWebId_(actor) {
  var stores = getStoreListFromConfig_();
  if (!stores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không tải được Config_Warehouse.');
  return stores.filter(function(store) {
    var code = String(store.code || '').trim().toUpperCase();
    return actor.isGlobal || actor.allowedStores.indexOf(code) !== -1;
  }).map(function(store) {
    return { code: String(store.code || '').trim().toUpperCase(), name: store.name };
  });
}

function getWebIdStoreSettings(token) {
  var actor = userAccessRequireAdmin_(token, { allowExpiredActivation: true });
  var stores = quickappAuthorizedStoresForWebId_(actor);
  var sheet = quickappActivationEnsureSheet_();
  var rows = sheet.getDataRange().getValues().slice(1);
  var devices = {};
  rows.forEach(function(row) {
    var id = quickappActivationNormalizeDeviceId_(row[0]);
    if (!id) return;
    if (!devices[id]) devices[id] = [];
    devices[id].push({row: row});
  });
  var allProps = quickappReadScriptPropertiesSnapshot_();
  var props = (actor.tenantId && !allProps) ? PropertiesService.getScriptProperties() : null;
  var allEntries = quickappActiveUserEntriesForStore_(getPurchaseSpreadsheet_(), '');
  var authorizedAccounts = allEntries.filter(function(entry) {
    return actor.isGlobal || actor.allowedStores.indexOf(entry.store) >= 0;
  }).map(function(entry) {
    return {
      username: entry.username,
      fullName: entry.fullName,
      role: entry.role,
      store: entry.store
    };
  });
  return {
    devices: Object.keys(devices).filter(function(id) {
      if (!actor.tenantId) return true;
      var key = quickappTenantDeviceStoreKey_(actor.tenantId, id);
      return allProps
        ? (Object.prototype.hasOwnProperty.call(allProps, key) && allProps[key] != null)
        : props.getProperty(key) != null;
    }).map(function(id) {
      return {
        id: id,
        store: quickappDeviceAssignedStore_(devices[id], actor.tenantId, id, allProps),
        hiddenAccounts: quickappDeviceHiddenLoginAccounts_(actor.tenantId, id, allProps, devices[id])
      };
    }).filter(function(device) {
      return actor.isGlobal || actor.allowedStores.indexOf(device.store) >= 0;
    }),
    stores: stores,
    unrestricted: actor.isGlobal,
    accounts: authorizedAccounts
  };
}

function previewWebIdStoreAccounts(token, store) {
  var actor = userAccessRequireAdmin_(token, { allowExpiredActivation: true });
  var code = quickappValidateStoreChoice_(actor, store);
  return quickappLoginAccountsForStore_(getPurchaseSpreadsheet_(), code).map(function(account) { return account.username; });
}

function getWebIdStoreAccountsList(token, deviceId, store) {
  var actor = userAccessRequireAdmin_(token, { allowExpiredActivation: true });
  var id = quickappActivationNormalizeDeviceId_(deviceId);
  var code = quickappValidateStoreChoice_(actor, store);
  var scoped = quickappAssertAdminDeviceInScope_(actor, id);
  var hidden = quickappDeviceHiddenLoginAccounts_(actor.tenantId, id, null, scoped.records);
  var entries = quickappActiveUserEntriesForStore_(getPurchaseSpreadsheet_(), code);
  return {
    deviceId: id,
    store: code,
    hiddenAccounts: hidden,
    accounts: entries.map(function(entry) {
      var key = entry.username.toLowerCase();
      return {
        username: entry.username,
        fullName: entry.fullName,
        role: entry.role,
        store: entry.store,
        visible: hidden.indexOf(key) < 0
      };
    })
  };
}

function quickappValidateStoreChoice_(actor, store) {
  if (typeof store !== 'string') throw new Error('Mã kho không hợp lệ.');
  var code = store.trim().toUpperCase();
  if ((!code && actor.isGlobal) || quickappAuthorizedStoresForWebId_(actor).some(function(s) { return s.code === code; })) return code;
  throw new Error('Kho nằm ngoài phạm vi quản trị.');
}

function saveWebIdStoreSettings(token, deviceId, store, hiddenAccounts) {
  var actor = userAccessRequireAdmin_(token, { allowExpiredActivation: true });
  var id = quickappActivationNormalizeDeviceId_(deviceId);
  var code = quickappValidateStoreChoice_(actor, store);
  var writeSettings_ = function () {
    var scoped = quickappAssertAdminDeviceInScope_(actor, id);
    if (actor.tenantId) scoped.props.setProperty(scoped.key, code || 'unrestricted');
    else if (code) scoped.sheet.getRange(scoped.records[scoped.records.length - 1].rowNumber, 11).setValue(code);
    else scoped.records.forEach(function(record) { scoped.sheet.getRange(record.rowNumber, 11).setValue(''); });
    var savedHidden = Array.isArray(hiddenAccounts)
      ? quickappSaveDeviceHiddenLoginAccounts_(actor.tenantId, id, hiddenAccounts, scoped)
      : quickappDeviceHiddenLoginAccounts_(actor.tenantId, id, null, scoped.records);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    return {id: id, store: code, hiddenAccounts: savedHidden};
  };
  if (typeof quickappWithScopedLock_ === 'function') {
    return quickappWithScopedLock_('WEBID_ACTIVATION', { subKey: id, timeoutMs: 10000 }, writeSettings_);
  }
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    if (typeof lock.tryLock === 'function') {
      lockAcquired = lock.tryLock(3000);
    } else {
      lock.waitLock(3000);
      lockAcquired = true;
    }
  } catch (lockError) {
    lockAcquired = false;
  }
  try {
    return writeSettings_();
  } finally {
    if (lockAcquired) {
      try { lock.releaseLock(); } catch (ignored) {}
    }
  }
}

// A command stays pending across restarts until this WebID commits the new catalog.
function exportSyncPrefix_(tenantId) {
  return 'EXPORT_SYNC:' + (tenantId || 'default') + ':';
}

function exportSyncState_(props, prefix, id) {
  var request = props.getProperty(prefix + 'request:' + id) || '';
  var receipt = JSON.parse(props.getProperty(prefix + 'done:' + id) || '{}');
  return {
    aiVisible: props.getProperty(prefix + 'aiVisible') !== '0',
    scope: prefix, request: request, completed: receipt.request || '',
    completedAt: receipt.at || '', always: props.getProperty(prefix + 'always') === '1'
  };
}

function exportSyncContext_(deviceId, token) {
  var id = quickappActivationNormalizeDeviceId_(deviceId);
  if (!id) throw new Error('WebID không hợp lệ.');
  var tenantId = '';
  if (quickappTenantModeEnabled_()) {
    if (!token || !/^[a-f0-9]{64}$/i.test(token)) return null;
    var session = JSON.parse(CacheService.getScriptCache().get(purchaseSessionCacheKey_(token)) || 'null');
    if (!session || !session.tenantId || session.deviceId !== id) return null;
    tenantId = session.tenantId;
  }
  if (!quickappActivationHasActiveBinding_(id)) throw new Error('WebID chưa được kích hoạt.');
  return { id: id, prefix: exportSyncPrefix_(tenantId) };
}

function getExportSyncState(deviceId, token, receipt) {
  var ctx = exportSyncContext_(deviceId, token);
  if (!ctx) return { loginRequired: true };
  var props = PropertiesService.getScriptProperties();
  var state = exportSyncState_(props, ctx.prefix, ctx.id);
  if (receipt && receipt.scope === ctx.prefix && receipt.request === state.request) {
    props.setProperty(ctx.prefix + 'done:' + ctx.id, JSON.stringify({
      request: state.request, at: new Date().toISOString()
    }));
    state.completed = state.request;
  }
  return state;
}

function downloadRequiredExport(deviceId, token, scope) {
  var ctx = exportSyncContext_(deviceId, token);
  if (!ctx || ctx.prefix !== scope) throw new Error('Vui lòng đăng nhập lại đúng doanh nghiệp.');
  if (quickappTenantModeEnabled_()) {
    var actor = purchaseRequireActor_(token);
    if (exportSyncPrefix_(actor.tenantId) !== scope ||
        exportSyncPrefix_(quickappTenantCurrentSession_().tenantId) !== scope) {
      throw new Error('Phiên CSDL đã thay đổi.');
    }
  }
  var products = getAllDataForCacheInternal_(true);
  if (!products.length) throw new Error('Sheet Export không có sản phẩm hợp lệ.');
  return products;
}

function configureExportSync(token, action, targets) {
  var actor = userAccessRequireAdmin_(token);
  var prefix = exportSyncPrefix_(actor.tenantId);
  var props = PropertiesService.getScriptProperties();
  if (action === 'aiRead' || action === 'aiSet') {
    if (!actor.isGlobal) throw new Error('Chỉ Admin phạm vi ALL được quản lý biểu tượng AI.');
    if (action === 'aiSet') {
      if (typeof targets !== 'boolean') throw new Error('Trạng thái AI không hợp lệ.');
      props.setProperty(prefix + 'aiVisible', targets ? '1' : '0');
    }
    return { success: true, aiVisible: props.getProperty(prefix + 'aiVisible') !== '0' };
  }
  if (action === 'always') {
    if (!actor.isGlobal || typeof targets !== 'boolean') throw new Error('Chỉ Admin có phạm vi ALL được đổi cấu hình chung.');
    props.setProperty(prefix + 'always', targets ? '1' : '0');
    return { success: true };
  }
  // The desktop RPC bridge converts null to an empty string. Never interpret an empty target as a broadcast.
  var allDevices = targets === 'ALL' || targets === null;
  if (action !== 'sync' || !(allDevices || Array.isArray(targets))) throw new Error('Lệnh không hợp lệ.');
  var list = listQuickappActivations(token);
  if (!list.success) throw new Error(list.message);
  var eligible = Array.from(new Set(list.records.filter(function (r) {
    return r.exportSync && (r.status === 'ACTIVE' || r.status === 'TRIAL');
  }).map(function (r) { return r.webId; })));
  var ids = allDevices ? eligible : Array.from(new Set(targets));
  if (!ids.length || ids.some(function (id) { return eligible.indexOf(id) < 0; })) {
    throw new Error('Không có WebID hợp lệ hoặc máy nằm ngoài phạm vi quản trị.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var version = String(Math.max(Date.now(), Number(props.getProperty(prefix + 'version') || 0) + 1));
    props.setProperty(prefix + 'version', version);
    ids.forEach(function (id) { props.setProperty(prefix + 'request:' + id, version); });
    return { success: true, count: ids.length, version: version };
  } finally { lock.releaseLock(); }
}

function listQuickappActivations(token) {
  var actor = userAccessRequireAdmin_(token, { allowExpiredActivation: true });
  var props = PropertiesService.getScriptProperties();
  var prefix = exportSyncPrefix_(actor.tenantId);
  try {
    var sheet = quickappActivationEnsureSheet_();
    var lastRow = sheet.getLastRow();
    var summary = { total: 0, active: 0, expired: 0, revoked: 0 };
    var records = [];
    if (lastRow >= 2) {
      var rows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues();
      for (var i = rows.length - 1; i >= 0; i--) {
        var row = rows[i];
        var webId = String(row[0] || '').trim();
        if (!webId) continue;
        var rawStatus = String(row[6] || '').trim().toUpperCase() || 'ACTIVE';
        var issuerExpiry = quickappActivationParseExpiry_(row[4]);
        var expiresDate = quickappActivationParseExpiry_(row[8]) || issuerExpiry;
        var effectiveStatus = rawStatus;
        if ((rawStatus === 'ACTIVE' || rawStatus === 'TRIAL') &&
            (!expiresDate || expiresDate.getTime() <= Date.now())) {
          effectiveStatus = 'EXPIRED';
        }
        summary.total += 1;
        if (effectiveStatus === 'ACTIVE' || effectiveStatus === 'TRIAL') summary.active += 1;
        else if (effectiveStatus === 'EXPIRED') summary.expired += 1;
        else summary.revoked += 1;
        records.push({
          webId: webId,
          username: String(row[1] || '').trim(),
          licenseKey: String(row[2] || '').trim(),
          activatedAt: quickappActivationFormatIso_(row[3]),
          expiresAt: expiresDate ? expiresDate.toISOString() : '',
          issuerExpiresAt: issuerExpiry ? issuerExpiry.toISOString() : '',
          daysRemaining: quickappActivationDaysRemaining_(expiresDate),
          grantedDays: Number(row[9] || 0),
          lastValidatedAt: quickappActivationFormatIso_(row[5]),
          status: effectiveStatus,
          validatorMessage: String(row[7] || '').trim()
        });
      }
    }
    var devices = {};
    (rows || []).forEach(function (row) {
      var id = quickappActivationNormalizeDeviceId_(row[0]);
      if (id) (devices[id] || (devices[id] = [])).push({ row: row });
    });
    records.forEach(function (record) {
      var id = record.webId;
      if (!devices[id] || !quickappActivationNormalizeDeviceId_(id)) return;
      if (actor.tenantId && props.getProperty(quickappTenantDeviceStoreKey_(actor.tenantId, id)) == null) return;
      if (!actor.isGlobal && (actor.allowedStores || []).indexOf(quickappDeviceAssignedStore_(devices[id], actor.tenantId, id)) < 0) return;
      record.exportSync = exportSyncState_(props, prefix, id);
    });
    return { success: true, records: records, summary: summary,
      alwaysExport: props.getProperty(prefix + 'always') === '1', canConfigureExport: !!actor.isGlobal };
  } catch (error) {
    Logger.log('Unable to list xPods-miniERP activations: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể tải danh sách key kích hoạt.' };
  }
}

function updateQuickappActivationStatusAdmin(token, targetWebId, nextStatus) {
  var actor = (typeof userAccessRequireAdmin_ === 'function')
    ? userAccessRequireAdmin_(token, { allowExpiredActivation: true })
    : { username: 'admin' };
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(targetWebId);
  if (!normalizedDeviceId) {
    return { success: false, message: 'WebID không hợp lệ.' };
  }
  var cleanStatus = String(nextStatus || '').trim().toUpperCase();
  if (cleanStatus !== 'ACTIVE' && cleanStatus !== 'REVOKED') {
    return { success: false, message: 'Trạng thái cập nhật không hợp lệ.' };
  }
  var updateStatus_ = function () {
    var sheet = quickappActivationEnsureSheet_();
    var records = quickappActivationFindAllByDevice_(sheet, normalizedDeviceId);
    if (!records.length) {
      return { success: false, message: 'Không tìm thấy bản ghi WebID trong kho lưu trữ.' };
    }
    var actorName = String(actor && actor.username || 'admin');
    var note = cleanStatus === 'REVOKED'
      ? ('Thu hồi bởi quản trị viên (' + actorName + ')')
      : ('Kích hoạt lại bởi quản trị viên (' + actorName + ')');
    records.forEach(function (record) {
      var isTrialKey = String(record.row[2] || '').trim().indexOf('XPM-TRIAL-') === 0;
      sheet.getRange(record.rowNumber, 7).setValue(
        cleanStatus === 'ACTIVE' && isTrialKey ? 'TRIAL' : cleanStatus
      );
      sheet.getRange(record.rowNumber, 8).setValue(note);
    });
    return { success: true, webId: normalizedDeviceId, status: cleanStatus, message: note };
  };
  if (typeof quickappWithScopedLock_ === 'function') {
    try {
      return quickappWithScopedLock_('WEBID_ACTIVATION', { subKey: normalizedDeviceId, timeoutMs: 10000 }, updateStatus_);
    } catch (error) {
      var msg = String(error && error.message || error);
      if (/LOCK_TIMEOUT|lock|khóa/i.test(msg)) {
        return { success: false, message: 'Hệ thống đang bận. Vui lòng thử lại.' };
      }
      Logger.log('Unable to update xPods-miniERP activation status: ' + msg);
      return { success: false, message: 'Không thể cập nhật trạng thái WebID.' };
    }
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (lockError) {
    return { success: false, message: 'Hệ thống đang bận. Vui lòng thử lại.' };
  }
  try {
    return updateStatus_();
  } catch (error) {
    Logger.log('Unable to update xPods-miniERP activation status: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể cập nhật trạng thái WebID.' };
  } finally {
    lock.releaseLock();
  }
}
