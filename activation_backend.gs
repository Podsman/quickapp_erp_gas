var QUICKAPP_ACTIVATION_SHEET_ = 'App_Activations';
var QUICKAPP_ACTIVATION_HEADERS_ = [
  'Device Fingerprint',
  'Username',
  'License Key',
  'Activated At',
  'Expires At',
  'Last Validated At',
  'Status',
  'Validator Message'
];
var QUICKAPP_LICENSE_VALIDATION_URL_ = 'https://www.xpods.vn/api/validate-key.php';

function quickappActivationNormalizeDeviceId_(deviceId) {
  var normalized = String(deviceId || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(normalized) ? normalized : '';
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
  var properties = PropertiesService.getScriptProperties();
  var spreadsheetId = properties.getProperty('QUICKAPP_ACTIVATION_SPREADSHEET_ID');
  if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);

  if (typeof SpreadsheetApp.create !== 'function') {
    throw new Error('QUICKAPP_ACTIVATION_SPREADSHEET_ID is not configured.');
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    spreadsheetId = properties.getProperty('QUICKAPP_ACTIVATION_SPREADSHEET_ID');
    if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);
    var spreadsheet = SpreadsheetApp.create('QuickApp License Activations');
    properties.setProperty('QUICKAPP_ACTIVATION_SPREADSHEET_ID', spreadsheet.getId());
    return spreadsheet;
  } finally {
    lock.releaseLock();
  }
}

function quickappActivationEnsureSheet_() {
  var spreadsheet = quickappActivationGetSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(QUICKAPP_ACTIVATION_SHEET_);
  if (!sheet) {
    var existingSheets = typeof spreadsheet.getSheets === 'function' ? spreadsheet.getSheets() : [];
    if (existingSheets.length === 1 && typeof existingSheets[0].setName === 'function' &&
        existingSheets[0].getLastRow() === 0) {
      existingSheets[0].setName(QUICKAPP_ACTIVATION_SHEET_);
      sheet = existingSheets[0];
    } else {
      try {
        sheet = spreadsheet.insertSheet(QUICKAPP_ACTIVATION_SHEET_);
      } catch (insertError) {
        sheet = spreadsheet.getSheetByName(QUICKAPP_ACTIVATION_SHEET_);
        if (!sheet) throw insertError;
      }
    }
    sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).setValues([QUICKAPP_ACTIVATION_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    if (typeof sheet.protect === 'function') {
      var protection = sheet.protect();
      protection.setDescription('QuickApp license activation records');
      protection.removeEditors(protection.getEditors());
      if (protection.canDomainEdit()) protection.setDomainEdit(false);
    }
    return sheet;
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).setValues([QUICKAPP_ACTIVATION_HEADERS_]);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  } else {
    var actualHeaders = sheet.getRange(1, 1, 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues()[0];
    for (var i = 0; i < QUICKAPP_ACTIVATION_HEADERS_.length; i++) {
      if (String(actualHeaders[i] || '').trim() !== QUICKAPP_ACTIVATION_HEADERS_[i]) {
        throw new Error('SCHEMA_MISMATCH: Cấu trúc sheet App_Activations không hợp lệ.');
      }
    }
  }
  return sheet;
}

function initializeQuickappActivationStorage() {
  try {
    quickappActivationEnsureSheet_();
    return { success: true, message: 'Kho lưu trữ kích hoạt riêng tư đã sẵn sàng.' };
  } catch (error) {
    Logger.log('Unable to initialize QuickApp activation storage: ' + String(error && error.message || error));
    throw new Error('Không thể khởi tạo kho lưu trữ kích hoạt riêng tư.');
  }
}

function quickappActivationFindByDevice_(sheet, deviceId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  var rows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues();
  for (var i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i][0] || '').trim().toLowerCase() === deviceId) {
      return { row: rows[i], rowNumber: i + 2 };
    }
  }
  return null;
}

function quickappActivationValidateWithIssuer_(key, deviceId) {
  if (typeof UrlFetchApp === 'undefined') {
    return { success: false, temporaryFailure: true, message: 'Dịch vụ xác thực key chưa khả dụng.' };
  }
  try {
    var response = UrlFetchApp.fetch(QUICKAPP_LICENSE_VALIDATION_URL_, {
      method: 'post',
      contentType: 'application/json',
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
        message: 'Máy chủ xpods.vn trả về dữ liệu xác thực không hợp lệ.'
      };
    }
    if (statusCode < 200 || statusCode >= 300) {
      return {
        success: false,
        temporaryFailure: statusCode >= 500,
        message: String(data && data.message || 'Không thể xác thực key với xpods.vn.')
      };
    }
    if (!data || data.success !== true) {
      return {
        success: false,
        temporaryFailure: false,
        message: String(data && data.message || 'Key không hợp lệ hoặc đã được gắn với thiết bị khác.')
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
    Logger.log('QuickApp license validation failed: ' + String(error && error.message || error));
    return {
      success: false,
      temporaryFailure: true,
      message: 'Không thể kết nối máy chủ xpods.vn. Vui lòng kiểm tra mạng và thử lại.'
    };
  }
}

function quickappActivationHasActiveBinding_(deviceId) {
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) return false;
  var sheet = quickappActivationEnsureSheet_();
  var record = quickappActivationFindByDevice_(sheet, normalizedDeviceId);
  if (!record || String(record.row[6] || '').trim() !== 'ACTIVE') return false;
  var expiry = quickappActivationParseExpiry_(record.row[4]);
  if (!expiry || expiry.getTime() <= Date.now()) return false;
  return true;
}

function getQuickappActivationStatus(deviceId) {
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) {
    return { success: false, temporaryFailure: false, message: 'Không nhận được hardware ID hợp lệ từ ứng dụng desktop.' };
  }

  var sheet;
  var record;
  try {
    sheet = quickappActivationEnsureSheet_();
    record = quickappActivationFindByDevice_(sheet, normalizedDeviceId);
  } catch (error) {
    Logger.log('Unable to read QuickApp activation sheet: ' + String(error && error.message || error));
    return { success: false, temporaryFailure: true, message: 'Không thể đọc dữ liệu kích hoạt. Vui lòng thử lại khi có mạng.' };
  }
  if (!record || String(record.row[6] || '').trim() !== 'ACTIVE') {
    return { success: true, activated: false };
  }

  var currentExpiry = quickappActivationParseExpiry_(record.row[4]);
  if (!currentExpiry || currentExpiry.getTime() <= Date.now()) {
    sheet.getRange(record.rowNumber, 7).setValue('EXPIRED');
    return { success: true, activated: false, requiresActivation: true, message: 'Key kích hoạt đã hết hạn.' };
  }
  var validation = quickappActivationValidateWithIssuer_(String(record.row[2] || ''), normalizedDeviceId);
  if (!validation.success) {
    if (validation.temporaryFailure) {
      return { success: false, temporaryFailure: true, message: validation.message };
    }
    sheet.getRange(record.rowNumber, 7).setValue('REVOKED');
    sheet.getRange(record.rowNumber, 8).setValue(validation.message);
    return { success: true, activated: false, requiresActivation: true, message: validation.message };
  }

  var now = new Date();
  sheet.getRange(record.rowNumber, 5).setValue(validation.expiry);
  sheet.getRange(record.rowNumber, 6).setValue(now);
  sheet.getRange(record.rowNumber, 8).setValue(validation.message);
  return {
    success: true,
    activated: true,
    expiry: validation.expiry.toISOString(),
    serverCheckedAt: now.toISOString()
  };
}

function activateQuickapp(licenseKey, deviceId) {
  var cleanKey = String(licenseKey || '').trim().toUpperCase();
  var normalizedDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
  if (!normalizedDeviceId) {
    return { success: false, message: 'Không nhận được hardware ID hợp lệ từ ứng dụng desktop.' };
  }
  if (!/^[A-Z0-9][A-Z0-9-]{5,127}$/.test(cleanKey)) {
    return { success: false, message: 'Định dạng key không hợp lệ.' };
  }
  try {
    quickappActivationEnsureSheet_();
  } catch (error) {
    Logger.log('Unable to initialize QuickApp activation storage: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể khởi tạo kho lưu trữ kích hoạt riêng tư.' };
  }

  var validation = quickappActivationValidateWithIssuer_(cleanKey, normalizedDeviceId);
  if (!validation.success) return { success: false, message: validation.message, temporaryFailure: validation.temporaryFailure };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (lockError) {
    Logger.log('Unable to lock QuickApp activation sheet: ' + String(lockError && lockError.message || lockError));
    return { success: false, message: 'Hệ thống đang bận. Vui lòng thử kích hoạt lại.' };
  }
  try {
    var sheet = quickappActivationEnsureSheet_();
    var lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      var existingRows = sheet.getRange(2, 1, lastRow - 1, QUICKAPP_ACTIVATION_HEADERS_.length).getValues();
      for (var i = 0; i < existingRows.length; i++) {
        var existingDevice = String(existingRows[i][0] || '').trim().toLowerCase();
        var existingKey = String(existingRows[i][2] || '').trim().toUpperCase();
        var existingStatus = String(existingRows[i][6] || '').trim();
        if (existingKey === cleanKey && existingDevice !== normalizedDeviceId && existingStatus === 'ACTIVE') {
          return { success: false, message: 'Key đang được gắn với một thiết bị khác. Vui lòng liên hệ xpods.vn để reset thiết bị cũ.' };
        }
      }
    }

    var now = new Date();
    var row = [
      normalizedDeviceId,
      '',
      cleanKey,
      now,
      validation.expiry,
      now,
      'ACTIVE',
      validation.message
    ];
    var deviceRecord = quickappActivationFindByDevice_(sheet, normalizedDeviceId);
    if (deviceRecord) {
      sheet.getRange(deviceRecord.rowNumber, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
    }
    return {
      success: true,
      expiry: validation.expiry.toISOString(),
      serverCheckedAt: now.toISOString()
    };
  } catch (error) {
    Logger.log('Unable to save QuickApp activation: ' + String(error && error.message || error));
    return { success: false, message: 'Không thể lưu thông tin kích hoạt vào sheet. Vui lòng thử lại.' };
  } finally {
    lock.releaseLock();
  }
}
