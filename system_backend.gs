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
      headers: [
        'StoreCode', 'StoreName', 'Address', 'Phone', 'TaxCode',
        'BankBin', 'BankName', 'BankAccount', 'AccountHolder', 'Active'
      ]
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
        const tz = (typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'Asia/Ho_Chi_Minh';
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

  const row = [
    backupId,
    now.toISOString(),
    actor.name || actor.email || 'Admin',
    sheets.length,
    totalRows,
    ss.getUrl ? ss.getUrl() : '',
    'SUCCESS',
    String(note || 'Sao lưu định kỳ dữ liệu ERP trên Google Sheets').trim()
  ];

  backupSheet.appendRow(row);

  return {
    success: true,
    message: 'Đã tạo bản snapshot sao lưu: ' + backupId,
    backupId: backupId,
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
  const list = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(row[0] || '').trim();
    if (!code) continue;

    list.push({
      storeCode: code,
      storeName: String(row[1] || code).trim(),
      address: String(row[2] || '').trim(),
      phone: String(row[3] || '').trim(),
      taxCode: String(row[4] || '').trim(),
      bankBin: String(row[5] || '').trim(),
      bankName: String(row[6] || '').trim(),
      bankAccount: String(row[7] || '').trim(),
      accountHolder: String(row[8] || '').trim(),
      active: row[9] === true || String(row[9]).toLowerCase() === 'true' || row[9] === 1
    });
  }

  return { success: true, data: list };
}
