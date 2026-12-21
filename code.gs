/* ==========================================================================
   CONFIG & CONSTANTS
   ========================================================================== */
const SHEET_NAME = 'Export';            // Sheet dữ liệu hàng hóa (tên cũ: 'Query result' - chỉ dùng làm fallback)
const USERS_SHEET_NAME = 'Users';        // Sheet user
const CONFIG_SHEET = 'StoreConfigs';     // Sheet cấu hình cửa hàng
const SYSTEM_CONFIG_SHEET = 'Config_System'; // Bảng cấu hình hệ thống tập trung (Annam Gourmet Distribution System Core Settings)
const INVOICE_SHEET = 'InvoiceLog';      // Sheet lưu lịch sử Bill
const DELIVERY_SHEET = 'DeliveryLogs';   // Sheet lưu Delivery Note
const SAFETY_SHEET = 'FoodSafetyLog';    // Sheet lưu Sổ 3 bước
const MAPPING_SHEET = 'Config_ColumnMapping'; // Sheet cấu hình cột
const WAREHOUSE_CONFIG = 'Config_Warehouse';  // Sheet cấu hình kho
const PARTNER_SHEET = 'Partners';             // Sheet CSDL nguồn Đối tác (Nhà cung cấp & Khách hàng)

const VN_TIMEZONE = "GMT+7"; 

var QUICKAPP_SERVER_BUILD_SIG = 'dev';
var QUICKAPP_SERVER_BUILD_TIME = '';

/**
 * Trả về chữ ký phiên bản build mới nhất để các máy trạm đang mở bản cũ tự phát hiện và cập nhật.
 * Đồng bộ thêm qua ScriptProperties để kể cả máy trạm mở URL deployment cũ cũng nhận biết bản mới nhất.
 */
function getClientBuildVersion() {
  var localSig = String(QUICKAPP_SERVER_BUILD_SIG || 'dev').trim();
  var localTime = String(QUICKAPP_SERVER_BUILD_TIME || '').trim();
  var localUrl = '';
  try {
    if (typeof ScriptApp !== 'undefined' && ScriptApp && typeof ScriptApp.getService === 'function') {
      var svcUrl = String(ScriptApp.getService().getUrl() || '').trim();
      if (/^https:\/\/script\.google\.com\/.*\/exec(?:\?.*)?$/i.test(svcUrl)) {
        localUrl = svcUrl;
      }
    }
  } catch (e) {}

  var latestSig = localSig;
  var latestTime = localTime;
  var latestUrl = localUrl;

  try {
    if (typeof PropertiesService !== 'undefined' && PropertiesService && typeof PropertiesService.getScriptProperties === 'function') {
      var props = PropertiesService.getScriptProperties();
      var storedSig = String(props.getProperty('QUICKAPP_LATEST_BUILD_SIG') || '').trim();
      var storedTime = String(props.getProperty('QUICKAPP_LATEST_BUILD_TIME') || '').trim();
      var storedUrl = String(props.getProperty('QUICKAPP_LATEST_DEPLOY_URL') || '').trim();

      if (localSig && localSig !== 'dev' && localTime) {
        if (!storedTime || localTime > storedTime || (localTime === storedTime && localSig !== storedSig)) {
          var patch = {
            QUICKAPP_LATEST_BUILD_SIG: localSig,
            QUICKAPP_LATEST_BUILD_TIME: localTime
          };
          if (localUrl) patch.QUICKAPP_LATEST_DEPLOY_URL = localUrl;
          props.setProperties(patch, false);
          latestSig = localSig;
          latestTime = localTime;
          latestUrl = localUrl || storedUrl;
        } else if (storedSig && storedSig !== 'dev') {
          latestSig = storedSig;
          latestTime = storedTime;
          latestUrl = storedUrl || localUrl;
        }
      } else if (storedSig && storedSig !== 'dev') {
        latestSig = storedSig;
        latestTime = storedTime;
        latestUrl = storedUrl || localUrl;
      }
    }
  } catch (e) {}

  return {
    success: true,
    buildSig: latestSig || 'dev',
    builtAt: latestTime || '',
    deployUrl: latestUrl || ''
  };
}

function isValidTimeZone_(tz) {
  var raw = String(tz || '').trim();
  if (!raw || raw.toUpperCase() === 'AUTO') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw }).format(new Date(0));
    return true;
  } catch (e) {
    return /^GMT(?:[+-]\d{1,2}(?::00)?)?$|^UTC$/i.test(raw);
  }
}

function getSystemTimeZone_(preferredTz) {
  var pref = String(preferredTz || '').trim();
  if (pref && pref.toUpperCase() !== 'AUTO' && isValidTimeZone_(pref)) {
    return pref;
  }
  try {
    if (typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function') {
      var scriptTz = String(Session.getScriptTimeZone() || '').trim();
      if (scriptTz && scriptTz.toUpperCase() !== 'AUTO') return scriptTz;
    }
  } catch (e) {}
  try {
    if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp && typeof SpreadsheetApp.getActiveSpreadsheet === 'function') {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      if (ss && typeof ss.getSpreadsheetTimeZone === 'function') {
        var sheetTz = String(ss.getSpreadsheetTimeZone() || '').trim();
        if (sheetTz && sheetTz.toUpperCase() !== 'AUTO') return sheetTz;
      }
    }
  } catch (e) {}
  return 'UTC';
}

function formatIsoUtc_(value) {
  var d = value instanceof Date ? value : new Date(value || Date.now());
  return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function quickappScopedLockKey_(scope, spreadsheet, subKey) {
  var ns = String(scope || 'DEFAULT').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '_') || 'DEFAULT';
  var ssId = (spreadsheet && typeof spreadsheet.getId === 'function' && spreadsheet.getId()) || 'ACTIVE';
  var suffix = String(subKey || '').trim().toUpperCase().replace(/[^A-Z0-9_.:-]+/g, '_');
  return 'QUICKAPP_LOCK:' + ns + ':' + ssId + (suffix ? (':' + suffix) : '');
}

function quickappAcquireScopedLock_(scope, options) {
  var opts = options || {};
  var timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  var ttlSeconds = Math.min(300, Math.max(15, Number(opts.ttlSeconds) || 45));
  var lockKey = quickappScopedLockKey_(scope, opts.spreadsheet, opts.subKey);

  var cache = null;
  try {
    if (typeof CacheService !== 'undefined' && CacheService && typeof CacheService.getScriptCache === 'function') {
      var candidate = CacheService.getScriptCache();
      if (candidate && typeof candidate.get === 'function' && typeof candidate.put === 'function') {
        cache = candidate;
      }
    }
  } catch (cacheError) {
    cache = null;
  }

  if (cache) {
    var ownerToken = (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.getUuid === 'function')
      ? Utilities.getUuid()
      : (String(Date.now()) + '-' + String(Math.random()).slice(2));
    var canSleep = typeof Utilities !== 'undefined' && Utilities && typeof Utilities.sleep === 'function';
    var deadline = Date.now() + timeoutMs;

    while (true) {
      if (!cache.get(lockKey)) {
        cache.put(lockKey, ownerToken, ttlSeconds);
        if (canSleep) Utilities.sleep(35);
        if (cache.get(lockKey) === ownerToken) {
          return { mode: 'cache', acquired: true, cache: cache, key: lockKey, owner: ownerToken };
        }
      }
      if (!canSleep || Date.now() >= deadline) break;
      Utilities.sleep(100 + Math.floor(Math.random() * 100));
    }
    throw new Error('LOCK_TIMEOUT: Hệ thống đang xử lý tác vụ cùng nhóm (' + String(scope || '') + '). Vui lòng thử lại sau giây lát.');
  }

  var scriptLock = typeof LockService !== 'undefined' && LockService && typeof LockService.getScriptLock === 'function'
    ? LockService.getScriptLock()
    : null;
  if (!scriptLock) {
    return { mode: 'noop', acquired: false, key: lockKey };
  }
  var scriptTimeoutMs = Number(opts.scriptLockTimeoutMs) > 0 ? Number(opts.scriptLockTimeoutMs) : timeoutMs;
  var acquired = false;
  try {
    if (!opts.useWaitLockFallback && typeof scriptLock.tryLock === 'function') {
      acquired = Boolean(scriptLock.tryLock(scriptTimeoutMs));
    } else if (typeof scriptLock.waitLock === 'function') {
      scriptLock.waitLock(scriptTimeoutMs);
      acquired = true;
    } else if (typeof scriptLock.tryLock === 'function') {
      acquired = Boolean(scriptLock.tryLock(scriptTimeoutMs));
    }
  } catch (lockError) {
    acquired = false;
  }
  if (!acquired) {
    throw new Error('LOCK_TIMEOUT: Hệ thống đang bận (' + String(scope || '') + '). Vui lòng thử lại sau giây lát.');
  }
  return { mode: 'script', acquired: true, lock: scriptLock, key: lockKey };
}

function quickappReleaseScopedLock_(lease) {
  if (!lease || !lease.acquired) return;
  if (lease.mode === 'cache' && lease.cache) {
    try {
      if (lease.cache.get(lease.key) === lease.owner) {
        lease.cache.remove(lease.key);
      }
    } catch (ignored) {}
    return;
  }
  if (lease.mode === 'script' && lease.lock && typeof lease.lock.releaseLock === 'function') {
    try {
      lease.lock.releaseLock();
    } catch (ignored) {}
  }
}

function quickappWithScopedLock_(scope, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  var lease = quickappAcquireScopedLock_(scope, options);
  try {
    return callback();
  } finally {
    quickappReleaseScopedLock_(lease);
  }
}

/* ==========================================================================
   CORE: SERVE HTML
   ========================================================================== */
function doGet() {
  if (!quickappTenantModeEnabled_()) {
    try {
      initUsersSheet();
    } catch(e) {
      Logger.log("doGet initUsersSheet warning: " + e.toString());
    }
  }
  return HtmlService.createTemplateFromFile('index')
      .evaluate()
      .setTitle('Annam Gourmet Distribution System')
      .setFaviconUrl('https://iili.io/nSmjCOP.png')
      // DEFAULT => X-Frame-Options: SAMEORIGIN (chống Clickjacking). Desktop shell tải trực tiếp, không nhúng iframe.
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Helper function để nạp các partial HTML/CSS/JS con vào template chính
 * @param {string} filename Tên file HTML con (không cần đuôi .html)
 * @return {string} Nội dung HTML đã render
 */
function include(filename) {
  var content = HtmlService.createHtmlOutputFromFile(filename).getContent();
  return filename === 'i18n_vi' ? content : decodeLazyHtml_(content);
}

/**
 * Helper bỏ qua các partial nặng lúc khởi tạo (doGet); dữ liệu sẽ được nạp theo nhu cầu.
 * Lưu ý: Các bundler preview tĩnh offline (bundle_test_preview.py, smoke tests) vẫn giữ đủ các partial này.
 * @param {string} filename Tên file HTML con
 * @return {string} Chuỗi rỗng trong live Apps Script
 */
function lazyInclude(filename) {
  return '';
}

function readLazyHtmlRaw_(filename) {
  var raw = HtmlService.createHtmlOutputFromFile(filename).getContent();
  if (!raw && typeof HtmlService.createTemplateFromFile === 'function') {
    raw = HtmlService.createTemplateFromFile(filename).getRawContent();
  }
  return raw;
}

function ungzipBase64_(b64) {
  var cleanB64 = String(b64 || '').replace(/\s+/g, '');
  if (!cleanB64) return '';
  var blob = Utilities.newBlob(Utilities.base64Decode(cleanB64), 'application/x-gzip');
  return Utilities.ungzip(blob).getDataAsString('UTF-8');
}

function decodeLazyHtml_(raw) {
  if (typeof raw !== 'string') return raw;
  var trimmed = raw.trim();
  if (!trimmed) return '';

  // Định dạng chính: <script type="application/json">{"gz1":"<base64>"}</script> hoặc GZ1:<base64>
  var scriptMatch = trimmed.match(/^<script\b[^>]*>([\s\S]*?)<\/script>$/i);
  if (scriptMatch) {
    var inner = scriptMatch[1].trim();
    var jsonGzMatch = inner.match(/^\{\s*"gz1"\s*:\s*"([A-Za-z0-9+/=\s]+)"\s*\}$/);
    if (jsonGzMatch) return ungzipBase64_(jsonGzMatch[1]);
    if (inner.indexOf('GZ1:') === 0) return ungzipBase64_(inner.slice(4));
  }

  // Định dạng phần tử HTML bọc GZ1 (<pre>/<div/span/template>)
  var tagMatch = trimmed.match(/^<(?:pre|div|span|template)\b[^>]*>\s*GZ1:([A-Za-z0-9+/=\s]+)\s*<\/(?:pre|div|span|template)>$/i);
  if (tagMatch) return ungzipBase64_(tagMatch[1]);

  // Tương thích ngược định dạng comment cũ <!--GZ1:<base64>-->
  var commentMatch = trimmed.match(/^<!--GZ1:([A-Za-z0-9+/=\s]+)-->$/);
  if (commentMatch) return ungzipBase64_(commentMatch[1]);

  return raw;
}

var LAZY_I18N_FILES_ = {
  vi: 'i18n_vi',
  en: 'i18n_en',
  fr: 'i18n_fr'
};

/**
 * Trả về chuỗi JSON từ điển đa ngôn ngữ theo yêu cầu (lazy load cho 'en', 'fr', 'vi').
 * @param {string} lang Mã ngôn ngữ ('vi' | 'en' | 'fr')
 * @return {string} Chuỗi JSON từ điển
 */
function getI18nDictionary(lang) {
  var key = String(lang || '').toLowerCase();
  var file = LAZY_I18N_FILES_[key];
  if (!file) throw new Error('Unsupported language: ' + lang);
  var raw = decodeLazyHtml_(readLazyHtmlRaw_(file));
  var match = raw.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
  var jsonStr = (match ? match[1] : raw || '').trim();
  if (!jsonStr) throw new Error('Empty i18n dictionary payload: ' + lang);
  return jsonStr;
}

var LAZY_MODAL_FILES_ = {
  modal_lounge: true,
  modal_sales: true,
  modal_purchase: true,
  modal_employee: true,
  modal_settings: true,
  modal_detention: true,
  modal_accounting: true,
  modal_reports: true,
  modal_released_products: true,
  modal_warehouse: true,
  modal_promotions: true,
  modal_activation_admin: true
};

/**
 * Trả về HTML partial của một modal nghiệp vụ theo danh sách cho phép (whitelist).
 * @param {string} modalName Tên modal không có đuôi .html
 * @return {string} HTML của modal partial
 */
function getModalPartial(modalName) {
  var name = String(modalName || '').trim();
  if (!Object.prototype.hasOwnProperty.call(LAZY_MODAL_FILES_, name)) {
    throw new Error('Unsupported modal partial: ' + name);
  }
  var html = String(decodeLazyHtml_(readLazyHtmlRaw_(name)) || '').trim();
  if (!html) throw new Error('Empty modal partial payload: ' + name);
  return html;
}

/**
 * Trả về nhiều HTML modal partial trong một lần gọi RPC để giảm độ trễ mạng.
 * @param {string[]|string} modalNames Danh sách tên modal trong whitelist LAZY_MODAL_FILES_
 * @return {Object.<string, string>} Bản đồ { modalName: html }
 */
function getModalPartialsBatch(modalNames) {
  var names = Array.isArray(modalNames)
    ? modalNames
    : String(modalNames || '').split(',');
  var out = {};
  var seen = {};
  var count = 0;
  for (var i = 0; i < names.length; i++) {
    var name = String(names[i] || '').trim();
    if (!name || seen[name]) continue;
    if (!Object.prototype.hasOwnProperty.call(LAZY_MODAL_FILES_, name)) {
      throw new Error('Unsupported modal partial: ' + name);
    }
    seen[name] = true;
    count++;
    if (count > 12) break;
    var html = String(decodeLazyHtml_(readLazyHtmlRaw_(name)) || '').trim();
    if (html) out[name] = html;
  }
  return out;
}

/**
 * Trả về nội dung HTML tĩnh của Sổ tay hướng dẫn sử dụng (không nhận tham số đầu vào để tránh đọc file tùy ý)
 * @return {string} Nội dung HTML của user_manual.html
 */
function getUserManualHtml() {
  var html = String(decodeLazyHtml_(readLazyHtmlRaw_('user_manual')) || '').trim();
  if (!html) throw new Error('Empty user manual payload');
  return html;
}


/* ==========================================================================
   MASTER DATA CLOUD DATABASE CONFIGURATION (ADMIN & DEVELOPER ONLY)
   ========================================================================== */

// Trích xuất Spreadsheet ID từ URL Google Sheets / Google Drive hoặc chuỗi ID trần
function extractSpreadsheetId(input) {
  if (!input) return '';
  input = String(input).trim();
  const match = input.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  return input;
}

/* ==========================================================================
   SECURITY: Phân quyền dựa trên phiên đăng nhập (session token) phía máy chủ.
   Không bao giờ tin vào username/role do client gửi lên.
   ========================================================================== */
var SECURITY_ADMIN_ROLES_ = ['admin', 'superadmin'];

/**
 * Xác thực token phiên và trả về actor, hoặc null nếu không hợp lệ / không đủ quyền.
 * @param {string} token Session token do loginUser() cấp.
 * @param {string[]=} allowedRoles Danh sách vai trò được phép (bỏ trống = mọi vai trò).
 * @return {?Object}
 */
function securityResolveActor_(token, allowedRoles) {
  try {
    const resolved = getPurchaseActor_(token, allowedRoles || null);
    return resolved && !resolved.error ? resolved.actor : null;
  } catch (e) {
    Logger.log('securityResolveActor_ failed: ' + String(e && e.message || e));
    return null;
  }
}

// Chỉ Admin/Superadmin (đã đăng nhập hợp lệ) mới có quyền can thiệp CSDL Master Data
function isUserAdminOrDev_(token) {
  return !!securityResolveActor_(token, SECURITY_ADMIN_ROLES_);
}

// Lấy Spreadsheet chứa Master Data (Mở file ngoài theo ID nếu có cấu hình, fallback về Active)
function getMasterSpreadsheet() {
  if (quickappTenantModeEnabled_()) {
    return getPurchaseSpreadsheet_();
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const masterId = props.getProperty('MASTER_DATA_SHEET_ID');
    if (masterId && masterId.trim() !== '') {
      return SpreadsheetApp.openById(masterId.trim());
    }
  } catch (err) {
    console.warn("Không mở được Master Sheet theo ID đã lưu: " + err.message);
  }
  try {
    const act = getPurchaseSpreadsheet_();
    if (act) return act;
  } catch (err) {}
  try {
    return SpreadsheetApp.openById("1OPkLYlSsB1KW81DygYxNGq1VhGz9MiMHymvQMcJjkOY");
  } catch (err) {}
  return null;
}

// Helper tìm Sheet dữ liệu hàng hóa linh hoạt
function getMasterDataSheet_() {
  const ss = getMasterSpreadsheet();
  if (!ss) {
    console.warn("getMasterDataSheet_: getMasterSpreadsheet() trả về null");
    return null;
  }

  // 1. Kiểm tra các tên sheet chuẩn
  const candidateNames = ["Export", "Query result", "Master Data", "query", "Data", "Sản phẩm", "San Pham", "Hàng hóa", "Hang Hoa", "Products", "Items", "Catalog"];
  for (let i = 0; i < candidateNames.length; i++) {
    const s = ss.getSheetByName(candidateNames[i]);
    if (s && s.getLastRow() > 1) return s;
  }

  // 2. Tìm không phân biệt hoa thường
  try {
    const allSheets = ss.getSheets();
    for (let i = 0; i < allSheets.length; i++) {
      const s = allSheets[i];
      const sName = s.getName().toLowerCase().trim();
      if (sName.includes('query') || sName.includes('export') || sName.includes('master') || sName.includes('sản phẩm') || sName.includes('hang hoa') || sName.includes('product') || sName.includes('data')) {
        if (s.getLastRow() > 1) return s;
      }
    }

    // 3. Tìm sheet có nhiều dòng nhất không thuộc hệ thống
    const systemSheets = [
      'users', 'storeconfigs', 'foodsafetylog', 'invoicelog', 'deliverylogs',
      'config_warehouse', 'config_columnmapping', 'retailposbranches', 'partners',
      'releasedproducts_config', 'releasedproducts_categories', 'releasedproducts_units',
      'warehouselog', 'festivewarehouselog'
    ];
    let bestSheet = null;
    let maxRows = 0;
    for (let i = 0; i < allSheets.length; i++) {
      const s = allSheets[i];
      const sName = s.getName().toLowerCase().trim();
      if (systemSheets.includes(sName)) continue;
      const r = s.getLastRow();
      if (r > maxRows) {
        maxRows = r;
        bestSheet = s;
      }
    }
    if (bestSheet && maxRows > 1) return bestSheet;
    const queryResultSheet = ss.getSheetByName('Export') || ss.getSheetByName('Query result');
    if (queryResultSheet) return queryResultSheet;
    return bestSheet || (allSheets.length > 0 ? allSheets[0] : null);
  } catch(e) {
    console.warn("Lỗi getMasterDataSheet_: " + e.message);
  }
  return null;
}

// API: Lưu cấu hình ID/URL Master Data mới (Bảo mật: Chỉ Admin / Developer)
function saveMasterSheetConfig(urlOrId, token) {
  const actor = securityResolveActor_(token, SECURITY_ADMIN_ROLES_);
  if (!actor) {
    return {
      success: false,
      message: "Quyền truy cập bị từ chối! Chỉ tài khoản Quản trị viên (Admin) hoặc Nhà phát triển (Developer) mới có quyền thay đổi CSDL Master Data."
    };
  }
  const username = actor.username;
  if (quickappTenantModeEnabled_()) {
    return {
      success: false,
      message: "Cấu hình Master Data dùng chung đã bị tắt để bảo vệ dữ liệu từng doanh nghiệp. Hãy nhập dữ liệu trong CSDL riêng của doanh nghiệp."
    };
  }

  const id = extractSpreadsheetId(urlOrId);
  if (!id) {
    return { success: false, message: "ID hoặc Link Google Sheet không hợp lệ!" };
  }

  try {
    const targetSs = SpreadsheetApp.openById(id);
    const fileName = targetSs.getName();
    
    // Tìm sheet hàng hóa tương ứng
    const sheet = targetSs.getSheetByName("Export") || 
                  targetSs.getSheetByName("Query result") || 
                  targetSs.getSheetByName("Master Data") || 
                  targetSs.getSheetByName(SHEET_NAME) ||
                  targetSs.getSheetByName("query") || 
                  (targetSs.getSheets().length > 0 ? targetSs.getSheets()[0] : null);
    
    if (!sheet) {
      return { success: false, message: `Mở được file "${fileName}" nhưng không tìm thấy Sheet dữ liệu hàng hóa nào!` };
    }

    const rowCount = Math.max(0, sheet.getLastRow() - 1);
    
    // Lưu cấu hình an toàn trên Cloud ScriptProperties
    const props = PropertiesService.getScriptProperties();
    props.setProperty('MASTER_DATA_SHEET_ID', id);
    props.setProperty('MASTER_DATA_SHEET_NAME', fileName);
    props.setProperty('MASTER_DATA_UPDATED_AT', new Date().toISOString());
    props.setProperty('MASTER_DATA_UPDATED_BY', String(username || 'Admin'));

    return {
      success: true,
      id: id,
      fileName: fileName,
      sheetName: sheet.getName(),
      rowCount: rowCount,
      updatedBy: username || 'Admin',
      message: `Đã kết nối thành công CSDL mới: "${fileName}" (Sheet: ${sheet.getName()} - ${rowCount} sản phẩm)!`
    };
  } catch (err) {
    return {
      success: false,
      message: "Không thể mở file với ID này. Hãy chắc chắn bạn đã Share quyền 'Người xem' (Viewer) hoặc 'Người chỉnh sửa' (Editor) cho tài khoản Google chạy Web App! Chi tiết: " + err.message
    };
  }
}

const MASTER_DATA_PRICE_STATUS_FIELDS_ = [
  'hanoi sales price',
  'hanoi sales price exclude vat',
  'hcm sales price',
  'hcm sales price exclude vat',
  'purchasing status'
];

function normalizeMasterDataHeader_(header) {
  return String(header == null ? '' : header).trim().toLowerCase().replace(/\s+/g, ' ');
}

function getMasterDataUpdateHeaderMap_(headers) {
  const map = {};
  headers.forEach(function(header, index) {
    const key = normalizeMasterDataHeader_(header);
    if (key) {
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        throw new Error('Header bị trùng trong sheet Master Data: ' + header);
      }
      map[key] = index;
    }
  });

  // Alias chuẩn Zone 1 / Zone 2 mới <-> Hanoi / Hcm cũ
  if (!Object.prototype.hasOwnProperty.call(map, 'hanoi sales price') && Object.prototype.hasOwnProperty.call(map, 'zone 1 sales price')) {
    map['hanoi sales price'] = map['zone 1 sales price'];
  }
  if (!Object.prototype.hasOwnProperty.call(map, 'hanoi sales price exclude vat') && Object.prototype.hasOwnProperty.call(map, 'zone 1 sales price exclude vat')) {
    map['hanoi sales price exclude vat'] = map['zone 1 sales price exclude vat'];
  }
  if (!Object.prototype.hasOwnProperty.call(map, 'hcm sales price') && Object.prototype.hasOwnProperty.call(map, 'zone 2 sales price')) {
    map['hcm sales price'] = map['zone 2 sales price'];
  }
  if (!Object.prototype.hasOwnProperty.call(map, 'hcm sales price exclude vat') && Object.prototype.hasOwnProperty.call(map, 'zone 2 sales price exclude vat')) {
    map['hcm sales price exclude vat'] = map['zone 2 sales price exclude vat'];
  }

  ['product id'].concat(MASTER_DATA_PRICE_STATUS_FIELDS_).forEach(function(required) {
    if (!Object.prototype.hasOwnProperty.call(map, required)) {
      throw new Error('Thiếu cột bắt buộc trong Master Data: ' + required);
    }
  });
  return map;
}

function getMasterDataProductIds(token) {
  if (!isUserAdminOrDev_(token)) {
    return { success: false, message: 'Chỉ tài khoản Admin hoặc Developer mới có quyền cập nhật Master Data.' };
  }

  try {
    const sheet = getMasterDataSheet_();
    if (!sheet) throw new Error('Không tìm thấy sheet Master Data.');
    const lastRow = sheet.getLastRow();
    const lastColumn = sheet.getLastColumn();
    if (lastRow < 1 || lastColumn < 1) throw new Error('Sheet Master Data chưa có tiêu đề.');

    const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
    const headerMap = getMasterDataUpdateHeaderMap_(headers);
    const ids = lastRow > 1
      ? sheet.getRange(2, headerMap['product id'] + 1, lastRow - 1, 1).getValues()
      : [];
    return {
      success: true,
      productIds: ids.map(function(row) { return String(row[0] == null ? '' : row[0]).trim(); }).filter(Boolean)
    };
  } catch (err) {
    console.error('getMasterDataProductIds failed: ' + err.message);
    return { success: false, message: 'Không thể đọc danh sách sản phẩm Master Data: ' + err.message };
  }
}

function normalizeMasterDataPrice_(value, fieldName) {
  if (value == null || String(value).trim() === '') return '';
  if (typeof value === 'number' && isFinite(value)) return value;
  const normalized = String(value).trim().replace(/,/g, '');
  const numberValue = Number(normalized);
  if (!isFinite(numberValue)) {
    throw new Error('Giá trị không hợp lệ ở cột ' + fieldName + ': ' + value);
  }
  return numberValue;
}

function masterDataValuesEqual_(current, incoming, isPrice) {
  if (current == null || current === '') current = '';
  if (incoming == null || incoming === '') incoming = '';
  if (isPrice && current !== '' && incoming !== '') {
    const currentNumber = Number(String(current).replace(/,/g, '').trim());
    const incomingNumber = Number(String(incoming).replace(/,/g, '').trim());
    if (isFinite(currentNumber) && isFinite(incomingNumber)) return currentNumber === incomingNumber;
  }
  return String(current).trim() === String(incoming).trim();
}

function updateMasterDataPriceStatus(token, payload) {
  if (!isUserAdminOrDev_(token)) {
    return { success: false, message: 'Chỉ tài khoản Admin hoặc Developer mới có quyền cập nhật Master Data.' };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return { success: false, message: 'Đang có tiến trình cập nhật Master Data khác. Vui lòng thử lại sau.' };
  }

  try {
    if (!payload || !Array.isArray(payload.sourceHeaders) ||
        !Array.isArray(payload.updates) || !Array.isArray(payload.newProducts)) {
      throw new Error('Dữ liệu tải lên không đúng định dạng.');
    }

    const sourceHeaderMap = getMasterDataUpdateHeaderMap_(payload.sourceHeaders);
    const sheet = getMasterDataSheet_();
    if (!sheet) throw new Error('Không tìm thấy sheet Master Data.');

    const lastColumn = sheet.getLastColumn();
    const targetHeaders = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
    const targetHeaderMap = getMasterDataUpdateHeaderMap_(targetHeaders);
    const sourceIdIndex = sourceHeaderMap['product id'];
    const sourceFieldIndexes = MASTER_DATA_PRICE_STATUS_FIELDS_.map(function(field) {
      return sourceHeaderMap[field];
    });
    const targetFieldIndexes = MASTER_DATA_PRICE_STATUS_FIELDS_.map(function(field) {
      return targetHeaderMap[field];
    });

    const incomingById = new Map();
    function addIncoming(id, fields, sourceRow) {
      const cleanId = String(id == null ? '' : id).trim();
      if (!cleanId) throw new Error('Có sản phẩm không có Product ID.');
      if (incomingById.has(cleanId)) throw new Error('Product ID bị trùng trong file tải lên: ' + cleanId);
      if (!Array.isArray(fields) || fields.length !== MASTER_DATA_PRICE_STATUS_FIELDS_.length) {
        throw new Error('Dữ liệu giá/trạng thái không hợp lệ cho Product ID: ' + cleanId);
      }

      const normalizedFields = fields.map(function(value, index) {
        if (value == null || (typeof value === 'string' && value.trim() === '')) return '';
        if (index < 4) return normalizeMasterDataPrice_(value, MASTER_DATA_PRICE_STATUS_FIELDS_[index]);
        return String(value).trim();
      });
      incomingById.set(cleanId, {
        fields: normalizedFields,
        sourceRow: sourceRow || null
      });
    }

    payload.updates.forEach(function(record) {
      if (!Array.isArray(record) || record.length !== 1 + MASTER_DATA_PRICE_STATUS_FIELDS_.length) {
        throw new Error('Có dòng cập nhật sản phẩm không hợp lệ.');
      }
      addIncoming(record[0], record.slice(1), null);
    });

    payload.newProducts.forEach(function(record) {
      if (!Array.isArray(record) || record.length !== 2 || !Array.isArray(record[1])) {
        throw new Error('Có dòng sản phẩm mới không hợp lệ.');
      }
      const sourceRow = record[1];
      const id = sourceRow[sourceIdIndex];
      if (String(id == null ? '' : id).trim() !== String(record[0] == null ? '' : record[0]).trim()) {
        throw new Error('Product ID trong dòng sản phẩm mới không khớp.');
      }
      const fields = sourceFieldIndexes.map(function(index) { return sourceRow[index]; });
      addIncoming(id, fields, sourceRow);
    });

    if (!incomingById.size) throw new Error('File không có dòng sản phẩm hợp lệ.');

    const productIdIndex = targetHeaderMap['product id'];
    const existingRows = sheet.getLastRow() > 1
      ? sheet.getRange(2, productIdIndex + 1, sheet.getLastRow() - 1, 1).getValues()
      : [];
    const existingIds = new Map();
    existingRows.forEach(function(row, offset) {
      const id = String(row[0] == null ? '' : row[0]).trim();
      if (!id) return;
      if (existingIds.has(id)) throw new Error('Product ID bị trùng trong sheet Master Data: ' + id);
      existingIds.set(id, offset + 2);
    });

    const currentFields = MASTER_DATA_PRICE_STATUS_FIELDS_.map(function(field, fieldOffset) {
      return sheet.getLastRow() > 1
        ? sheet.getRange(2, targetFieldIndexes[fieldOffset] + 1, sheet.getLastRow() - 1, 1).getValues()
        : [];
    });
    const changedByColumn = MASTER_DATA_PRICE_STATUS_FIELDS_.map(function() { return []; });
    const rowsToAppend = [];
    let unchangedProducts = 0;
    let updatedProducts = 0;
    let updatedFields = 0;

    incomingById.forEach(function(item, id) {
      const targetRow = existingIds.get(id);
      if (!targetRow) {
        if (!item.sourceRow) {
          throw new Error('Sản phẩm ' + id + ' không còn trong Master Data. Vui lòng tải lại file và thử lại.');
        }
        const newRow = targetHeaders.map(function(header) {
          const sourceIndex = sourceHeaderMap[normalizeMasterDataHeader_(header)];
          return sourceIndex == null ? '' : (item.sourceRow[sourceIndex] == null ? '' : item.sourceRow[sourceIndex]);
        });
        targetFieldIndexes.forEach(function(columnIndex, fieldOffset) {
          newRow[columnIndex] = item.fields[fieldOffset];
        });
        rowsToAppend.push(newRow);
        return;
      }

      let productChanged = false;
      item.fields.forEach(function(value, fieldOffset) {
        if (value === '') return;
        const currentValue = currentFields[fieldOffset][targetRow - 2][0];
        const isPrice = fieldOffset < 4;
        if (!masterDataValuesEqual_(currentValue, value, isPrice)) {
          changedByColumn[fieldOffset].push([targetRow, value]);
          productChanged = true;
          updatedFields++;
        }
      });
      if (productChanged) updatedProducts++;
      else unchangedProducts++;
    });

    changedByColumn.forEach(function(changes, fieldOffset) {
      changes.sort(function(a, b) { return a[0] - b[0]; });
      let index = 0;
      while (index < changes.length) {
        let end = index + 1;
        while (end < changes.length && changes[end][0] === changes[end - 1][0] + 1) end++;
        const rangeValues = changes.slice(index, end).map(function(change) { return [change[1]]; });
        sheet.getRange(changes[index][0], targetFieldIndexes[fieldOffset] + 1, rangeValues.length, 1)
          .setValues(rangeValues);
        index = end;
      }
    });

    if (rowsToAppend.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, lastColumn).setValues(rowsToAppend);
    }

    return {
      success: true,
      updatedProducts: updatedProducts,
      updatedFields: updatedFields,
      unchangedProducts: unchangedProducts,
      addedProducts: rowsToAppend.length,
      processedProducts: incomingById.size,
      message: 'Cập nhật Master Data hoàn tất.'
    };
  } catch (err) {
    console.error('updateMasterDataPriceStatus failed: ' + err.message);
    return { success: false, message: 'Không thể cập nhật Master Data: ' + err.message };
  } finally {
    lock.releaseLock();
  }
}

// API: Lấy thông tin cấu hình Master Data hiện tại
function getMasterSheetConfig(token) {
  if (!securityResolveActor_(token)) {
    return { success: false, canConfigure: false, message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' };
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const tenantMode = quickappTenantModeEnabled_();
    const customId = tenantMode ? '' : (props.getProperty('MASTER_DATA_SHEET_ID') || '');
    const customName = tenantMode ? '' : (props.getProperty('MASTER_DATA_SHEET_NAME') || '');
    const updatedAt = tenantMode ? '' : (props.getProperty('MASTER_DATA_UPDATED_AT') || '');
    const updatedBy = tenantMode ? '' : (props.getProperty('MASTER_DATA_UPDATED_BY') || '');
    
    const canConfigure = isUserAdminOrDev_(token);
    
    let currentSs = null;
    let isExternal = false;

    if (tenantMode) {
      currentSs = getPurchaseSpreadsheet_();
    } else if (customId) {
      try {
        currentSs = SpreadsheetApp.openById(customId);
        isExternal = true;
      } catch (e) {
        console.warn("Không mở được file theo customId: " + e.message);
      }
    }
    
    if (!currentSs && !tenantMode) {
      try {
        currentSs = getPurchaseSpreadsheet_();
      } catch(e) {}
      if (!currentSs) {
        try {
          currentSs = SpreadsheetApp.openById("1OPkLYlSsB1KW81DygYxNGq1VhGz9MiMHymvQMcJjkOY");
        } catch(e) {}
      }
      isExternal = false;
    }

    if (!currentSs) {
      return {
        success: false,
        canConfigure: canConfigure,
        message: "Chưa cấu hình CSDL Master Data. Vui lòng dán ID hoặc Link Google Sheet!"
      };
    }

    const actualFileName = currentSs.getName();
    const sheet = getMasterDataSheet_() || (currentSs.getSheets().length > 0 ? currentSs.getSheets()[0] : null);

    let actualSheetName = "Không xác định";
    let rowCount = 0;
    if (sheet) {
      actualSheetName = sheet.getName();
      rowCount = Math.max(0, sheet.getLastRow() - 1);
    }

    return {
      success: true,
      canConfigure: canConfigure,
      isExternal: isExternal,
      customId: customId,
      currentId: currentSs.getId(),
      fileName: actualFileName,
      sheetName: actualSheetName,
      rowCount: rowCount,
      updatedAt: updatedAt,
      updatedBy: updatedBy
    };
  } catch (err) {
    return {
      success: false,
      canConfigure: isUserAdminOrDev_(token),
      message: err.message
    };
  }
}

// API: Khôi phục CSDL về bảng tính mặc định (Bảo mật: Chỉ Admin / Developer)
function resetMasterSheetToDefault(token) {
  if (!isUserAdminOrDev_(token)) {
    return {
      success: false,
      message: "Quyền truy cập bị từ chối! Chỉ tài khoản Quản trị viên (Admin) hoặc Nhà phát triển (Developer) mới có quyền đặt lại CSDL Master Data."
    };
  }

  if (quickappTenantModeEnabled_()) {
    const tenantSpreadsheet = getPurchaseSpreadsheet_();
    return {
      success: true,
      message: `Đã sử dụng CSDL riêng của doanh nghiệp (${tenantSpreadsheet.getName()}).`
    };
  }

  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('MASTER_DATA_SHEET_ID');
  props.deleteProperty('MASTER_DATA_SHEET_NAME');
  props.deleteProperty('MASTER_DATA_UPDATED_AT');
  props.deleteProperty('MASTER_DATA_UPDATED_BY');

  const activeSs = getPurchaseSpreadsheet_();
  return {
    success: true,
    message: `Đã khôi phục CSDL Master Data về bảng tính mặc định (${activeSs.getName()})!`
  };
}

/* ==========================================================================
   1. DATA LOADING & MAPPING (SỬA LỖI GIÁ & MAP CỘT)
   ========================================================================== */

// Lấy danh sách cột (kèm mẫu dòng 2) và schema mapping để hiển thị trên Modal Mapping
function getSheetHeadersAndMapping() {
  const sheet = getMasterDataSheet_();
  
  if (!sheet) return { headers: [], samples: [], mapping: {}, schema: null };
  
  const lastCol = Math.max(1, sheet.getLastColumn());
  const lastRow = sheet.getLastRow();
  // Lấy dòng 1 làm Header & dòng 2 làm dữ liệu mẫu
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
  const samples = lastRow >= 2
    ? sheet.getRange(2, 1, 1, lastCol).getValues()[0].map(v => String(v === undefined || v === null ? '' : v).trim().slice(0, 60))
    : [];
  
  // Lấy mapping đã lưu trước đó từ Spreadsheet vận hành của ứng dụng
  let savedMapping = {};
  let parsedSchema = null;
  const ss = getMasterSpreadsheet() || (sheet ? sheet.getParent() : null);
  if (ss) {
    const mapSheet = ss.getSheetByName(MAPPING_SHEET);
    if (mapSheet) {
      const data = mapSheet.getDataRange().getValues();
      data.forEach(r => {
        if (r[0] && r[1] !== undefined && r[1] !== '') {
          savedMapping[String(r[0]).trim()] = String(r[1]);
        }
      });
    }
  }
  if (savedMapping['_SCHEMA_V2']) {
    try {
      parsedSchema = JSON.parse(savedMapping['_SCHEMA_V2']);
    } catch (e) {
      parsedSchema = null;
    }
  }
  
  return { headers: headers, samples: samples, mapping: savedMapping, schema: parsedSchema };
}

// Lưu cấu hình Mapping người dùng chọn (hỗ trợ cả flat mapping và _SCHEMA_V2)
function saveColumnMapping(mappingObj) {
  const ss = getMasterSpreadsheet() || (function() { try { return getPurchaseSpreadsheet_(); } catch(e) { return null; } })();
  if (!ss) return { success: false, message: "Không tìm thấy bảng tính!" };
  let sheet = ss.getSheetByName(MAPPING_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(MAPPING_SHEET);
    sheet.appendRow(["Key", "Header Name (Do not edit)"]);
  } else {
    sheet.clearContents();
    sheet.appendRow(["Key", "Header Name (Do not edit)"]);
  }

  let flatObj = mappingObj;
  if (mappingObj && typeof mappingObj === 'object' && mappingObj.mapping && typeof mappingObj.mapping === 'object') {
    flatObj = { ...mappingObj.mapping };
    if (mappingObj.schema && typeof mappingObj.schema === 'object') {
      flatObj._SCHEMA_V2 = JSON.stringify(mappingObj.schema);
    }
  }

  const rows = Object.entries(flatObj || {})
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .map(([key, value]) => [String(key), String(value)]);
  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 2).setValues(rows);
  }
  return { success: true };
}

/* =========================================
   BACKEND: LẤY DỮ LIỆU CACHE (ĐỦ 8 CATEGORY LEVELS)
   ========================================= */
function resolveReleasedProductSourceColumn_(headers, mapping, mappingKeys, matchesHeader) {
  const normalize = value => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
  const normalizedHeaders = headers.map(normalize);
  const keys = Array.isArray(mappingKeys) ? mappingKeys : [mappingKeys];

  for (const key of keys) {
    const mappedKey = Object.keys(mapping).find(existingKey =>
      String(existingKey).toLowerCase() === String(key).toLowerCase()
    );
    const mappedHeader = mappedKey ? mapping[mappedKey] : '';
    if (!mappedHeader) continue;
    const mappedIndex = normalizedHeaders.indexOf(normalize(mappedHeader));
    if (mappedIndex > -1) return mappedIndex;
  }

  return headers.findIndex((header, index) => matchesHeader(normalizedHeaders[index], index));
}

function getAllDataForCache(deviceId) {
  if (!quickappActivationHasActiveBinding_(deviceId)) {
    throw new Error('ACTIVATION_REQUIRED: WebID chưa được kích hoạt.');
  }
  return getAllDataForCacheInternal_();
}

function getAllDataForCacheInternal_(exportOnly) {
  try {
    // 1. Tìm sheet theo tên ưu tiên từ Master Spreadsheet (hỗ trợ CSDL ngoài theo ID)
    const ss = getMasterSpreadsheet();
    const sheet = exportOnly ? ss.getSheetByName('Export') : getMasterDataSheet_();
    if (exportOnly && (!sheet || sheet.getLastRow() < 2)) {
      throw new Error('Không tìm thấy sheet Export hoặc sheet chưa có dữ liệu.');
    }
    if (!sheet) {
      Logger.log("getAllDataForCache: getMasterDataSheet_ trả về null");
      throw new Error('Không tìm thấy sheet dữ liệu sản phẩm.');
    }

    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 2) {
      Logger.log("getAllDataForCache: Sheet rỗng hoặc chỉ có 1 dòng tiêu đề (" + lastRow + ")");
      return [];
    }

    // 2. Chỉ đọc tối đa 48 cột (đến cột AU - Purchasing Status), tránh tải thừa các cột 49-64
    const readCols = Math.min(lastCol, 48);
    const data = sheet.getRange(1, 1, lastRow, readCols).getValues();
    const headers = data[0].map(h => String(h || '').trim()); 
    const headersLow = headers.map(h => h.toLowerCase());
    const rows = data.slice(1);

    // 3. Lấy Mapping thủ công (nếu có sheet Config) & Schema V2 đa vùng giá / cột tùy chỉnh
    let mapping = {};
    const mapSheet = ss ? ss.getSheetByName("Config_ColumnMapping") : null; 
    if (mapSheet) {
      const mapData = mapSheet.getDataRange().getValues();
      mapData.forEach(r => { if(r[0]) mapping[String(r[0]).trim()] = String(r[1] || ''); });
    }
    let schemaV2 = null;
    if (mapping['_SCHEMA_V2']) {
      try {
        schemaV2 = JSON.parse(mapping['_SCHEMA_V2']);
      } catch (e) {
        schemaV2 = null;
      }
    }

    const resolveMappedHeaderIdx = function(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (let k = 0; k < list.length; k++) {
        const headerName = mapping[list[k]];
        if (!headerName) continue;
        const exactIdx = headers.indexOf(headerName);
        if (exactIdx > -1) return exactIdx;
        const lowIdx = headersLow.indexOf(String(headerName).trim().toLowerCase());
        if (lowIdx > -1) return lowIdx;
      }
      return -1;
    };

    // 4. XÁC ĐỊNH CHÍNH XÁC CỘT ID (Cột B trong Query result: 'Product ID')
    let idIdx = -1;
    idIdx = headersLow.findIndex(h => h === 'product id');
    if (idIdx === -1 && mapping['id']) {
      const mIdx = headers.indexOf(mapping['id']);
      if (mIdx > -1 && !headersLow[mIdx].includes('system')) {
        idIdx = mIdx;
      }
    }
    if (idIdx === -1) {
      idIdx = headersLow.findIndex(h => (h.includes('product id') || h.includes('item number') || h.includes('mã hàng') || h.includes('mã sp') || h.includes('item id') || h.includes('sku') || h === 'id' || h === 'code') && !h.includes('system'));
    }
    if (idIdx === -1 && headers.length > 1) {
      idIdx = 1;
    }

    // 5. CỘT BARCODE (Mã vạch)
    let barcodeIdx = -1;
    if (mapping['barcode']) {
      const bIdx = headers.indexOf(mapping['barcode']);
      if (bIdx > -1) barcodeIdx = bIdx;
    }
    if (barcodeIdx === -1) {
      barcodeIdx = headersLow.findIndex(h => h.includes('barcode') || h.includes('mã vạch'));
    }

    // 6. CÁC CỘT TÊN SẢN PHẨM (Product Name)
    const prodNameCols = [];
    headersLow.forEach((h, i) => {
      if (h.includes('product name') || h.includes('item name') || h.includes('tên hàng') || h.includes('tên sp') || h.includes('english') || h.includes('vietnamese')) {
        prodNameCols.push(i);
      }
    });
    let nameEnIdx = resolveMappedHeaderIdx(['nameEn', 'nameSecondary']);
    if (nameEnIdx === -1) nameEnIdx = prodNameCols.length > 0 ? prodNameCols[0] : -1;
    let nameVnIdx = resolveMappedHeaderIdx(['nameVn', 'namePrimary']);
    if (nameVnIdx === -1) nameVnIdx = prodNameCols.length > 2 ? prodNameCols[2] : (prodNameCols.length > 1 ? prodNameCols[1] : nameEnIdx);

    // 7. CỘT ĐƠN VỊ TÍNH (Inventory Unit)
    let unitIdx = resolveMappedHeaderIdx(['unit', 'uom']);
    if (unitIdx === -1) {
      unitIdx = headersLow.findIndex(h => h.includes('inventory unit') || h === 'unit' || h.includes('unit id') || h.includes('đvt'));
    }

    // 8. CỘT THUẾ VAT (Sales Tax Group)
    let vatIdx = resolveMappedHeaderIdx(['vat', 'taxCode']);
    if (vatIdx === -1) {
      vatIdx = headersLow.findIndex(h => h.includes('sales tax') || h.includes('tax group') || h === 'vat' || h.includes('thuế'));
    }

    // 9. CỘT GIÁ BÁN & GIÁ VỐN ĐA VÙNG GIÁ (Global Price Zones + tương thích ngược pHN/pHCM)
    let dynamicZoneDefs = [];
    if (schemaV2 && Array.isArray(schemaV2.zones) && schemaV2.zones.length) {
      dynamicZoneDefs = schemaV2.zones.map((z, idx) => {
        const code = String(z.code || ('ZONE_' + (idx + 1))).trim().toUpperCase();
        return {
          code: code,
          label: String(z.name || code).trim(),
          salesHeader: String(mapping['price_' + code] || z.salesHeader || '').trim(),
          costHeader: String(mapping['cost_' + code] || z.costHeader || '').trim()
        };
      });
    } else {
      const zoneCodesSeen = {};
      Object.keys(mapping).forEach(k => {
        if (k.indexOf('price_') === 0 || k.indexOf('cost_') === 0) {
          const code = k.replace(/^(price_|cost_)/, '').trim().toUpperCase();
          if (code && !zoneCodesSeen[code]) {
            zoneCodesSeen[code] = true;
            dynamicZoneDefs.push({
              code: code,
              label: code,
              salesHeader: String(mapping['price_' + code] || '').trim(),
              costHeader: String(mapping['cost_' + code] || '').trim()
            });
          }
        }
      });
    }

    const dynamicZoneIndices = dynamicZoneDefs.map(z => {
      const findIdx = headerName => {
        if (!headerName) return -1;
        const exact = headers.indexOf(headerName);
        if (exact > -1) return exact;
        return headersLow.indexOf(String(headerName).trim().toLowerCase());
      };
      return {
        code: z.code,
        label: z.label,
        salesIdx: findIdx(z.salesHeader),
        costIdx: findIdx(z.costHeader)
      };
    });

    const dynamicCustomFields = (schemaV2 && Array.isArray(schemaV2.customFields) ? schemaV2.customFields : []).map(cf => {
      const key = String(cf.key || '').trim();
      const headerName = String(mapping[key] || cf.header || '').trim();
      let idx = headerName ? headers.indexOf(headerName) : -1;
      if (idx === -1 && headerName) idx = headersLow.indexOf(headerName.toLowerCase());
      return {
        key: key,
        type: String(cf.type || 'text'),
        idx: idx
      };
    }).filter(cf => cf.key && cf.idx > -1);

    let pHNIdx = resolveMappedHeaderIdx(['pHN']);
    if (pHNIdx === -1 && dynamicZoneIndices[0] && dynamicZoneIndices[0].salesIdx > -1) {
      pHNIdx = dynamicZoneIndices[0].salesIdx;
    }
    if (pHNIdx === -1) {
      pHNIdx = headersLow.findIndex(h => (h.includes('zone 1') || h.includes('zone_1') || h.includes('hanoi') || h.includes('hn')) && h.includes('price') && !h.includes('exclude') && !h.includes('currency') && !h.includes('unit') && !h.includes('quantity'));
    }
    if (pHNIdx === -1) {
      pHNIdx = headersLow.findIndex(h => (h.includes('zone 1') || h.includes('zone_1') || h.includes('hanoi') || h.includes('hn')) && h.includes('price') && !h.includes('exclude'));
    }

    let wHNIdx = resolveMappedHeaderIdx(['wHN']);
    if (wHNIdx === -1 && dynamicZoneIndices[0] && dynamicZoneIndices[0].costIdx > -1) {
      wHNIdx = dynamicZoneIndices[0].costIdx;
    }
    if (wHNIdx === -1) {
      wHNIdx = headersLow.findIndex(h => (h.includes('zone 1') || h.includes('zone_1') || h.includes('hanoi') || h.includes('hn')) && h.includes('exclude'));
    }

    let pHCMIdx = resolveMappedHeaderIdx(['pHCM']);
    if (pHCMIdx === -1) {
      const z2 = dynamicZoneIndices[1] || dynamicZoneIndices[0];
      if (z2 && z2.salesIdx > -1) pHCMIdx = z2.salesIdx;
    }
    if (pHCMIdx === -1) {
      pHCMIdx = headersLow.findIndex(h => (h.includes('zone 2') || h.includes('zone_2') || h.includes('hcm') || h.includes('saigon') || h.includes('hồ chí minh')) && h.includes('price') && !h.includes('exclude') && !h.includes('currency') && !h.includes('unit') && !h.includes('quantity'));
    }
    if (pHCMIdx === -1) {
      pHCMIdx = headersLow.findIndex(h => (h.includes('zone 2') || h.includes('zone_2') || h.includes('hcm') || h.includes('saigon')) && h.includes('price') && !h.includes('exclude'));
    }

    let wHCMIdx = resolveMappedHeaderIdx(['wHCM']);
    if (wHCMIdx === -1) {
      const z2 = dynamicZoneIndices[1] || dynamicZoneIndices[0];
      if (z2 && z2.costIdx > -1) wHCMIdx = z2.costIdx;
    }
    if (wHCMIdx === -1) {
      wHCMIdx = headersLow.findIndex(h => (h.includes('zone 2') || h.includes('zone_2') || h.includes('hcm') || h.includes('saigon')) && h.includes('exclude'));
    }

    // 10. THƯƠNG HIỆU & XUẤT XỨ & PHÂN LOẠI
    let brandIdx = -1;
    if (mapping['brand']) {
      const bIdx = headers.indexOf(mapping['brand']);
      if (bIdx > -1) brandIdx = bIdx;
    }
    if (brandIdx === -1) {
      brandIdx = headersLow.findIndex(h => h.includes('brand name') || h.includes('thương hiệu'));
    }

    let originIdx = -1;
    if (mapping['origin']) {
      const oIdx = headers.indexOf(mapping['origin']);
      if (oIdx > -1) originIdx = oIdx;
    }
    if (originIdx === -1) {
      originIdx = headersLow.findIndex(h => h.includes('origin country') || h.includes('origin') || h.includes('xuất xứ') || h.includes('quốc gia'));
    }

    const categoryLevelIndices = Array.from({ length: 8 }, (_, index) => {
      const level = index + 1;
      return resolveReleasedProductSourceColumn_(
        headers,
        mapping,
        [`cat${level}`, `category${level}`, `categoryLevel${level}`],
        header => header.includes(`category name level ${level}`) ||
          header.includes(`category level ${level}`) ||
          header.includes(`name level ${level}`) ||
          header.includes(`cat level ${level}`) ||
          header === `category ${level}` ||
          header === `cat ${level}` ||
          header === `danh muc level ${level}` ||
          header === `danh muc ${level}`
      );
    });

    // CỘT TRẠNG THÁI (Cột AU: Purchasing Status)
    let statusIdx = headersLow.findIndex(h => h.includes('purchasing status') || h === 'purchasing' || h.includes('status'));
    if (statusIdx === -1 && headers.length > 46) {
      statusIdx = 46;
    }

    // CỘT NHÀ CUNG CẤP (Vendor ID & Vendor Name)
    let vendorIdIdx = resolveReleasedProductSourceColumn_(
      headers,
      mapping,
      ['vendorId', 'vendor id', 'vid', 'supplierId', 'supplier id', 'ncc'],
      header => (
        header.includes('vendor id') ||
        header.includes('vendor code') ||
        header.includes('vendor account') ||
        header.includes('supplier id') ||
        header.includes('supplier code') ||
        header.includes('ma ncc') ||
        header.includes('ma nha cung cap')
      ) && !header.includes('group') && !header.includes('name')
    );
    if (vendorIdIdx === -1 && headers.length > 37) vendorIdIdx = 37;

    let vendorNameIdx = resolveReleasedProductSourceColumn_(
      headers,
      mapping,
      ['vendorName', 'vendor name', 'vname', 'supplierName', 'supplier name', 'ten ncc'],
      header => header.includes('vendor name') ||
        header.includes('supplier name') ||
        header.includes('ten ncc') ||
        header.includes('ten nha cung cap')
    );
    if (vendorNameIdx === -1 && headers.length > 38) vendorNameIdx = 38;

    let vendorGroupIdx = headersLow.findIndex(h => h.includes('vendor group') || h.includes('nhóm ncc'));
    let shelfLifeIdx = headersLow.findIndex(h => h.includes('shelf life') || h.includes('hạn sử dụng') || h.includes('hsd'));
    let netWeightIdx = headersLow.findIndex(h => h.includes('net weight') || h.includes('trọng lượng'));
    let purchaseUnitIdx = headersLow.findIndex(h => h.includes('purchase unit') || h.includes('đvt mua'));

    // 11. MAP DỮ LIỆU CÓ CHỌN LỌC (TỐI ƯU HÓA BỘ NHỚ & CHỐNG LỖI INTERNAL)
    const results = [];

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const r = rows[rIdx];
      const val = (i) => (i > -1 && r[i] !== undefined) ? r[i] : "";
      const categoryValues = categoryLevelIndices.map(i => {
        const category = String(val(i) || '').trim();
        return /^(?:n\/?a|none|null|undefined)$/i.test(category) ? '' : category;
      });

      // Chỉ loại sản phẩm có trạng thái Cancel; các trạng thái khác vẫn được cache.
      if (statusIdx > -1) {
        const sVal = String(val(statusIdx)).trim().toLowerCase();
        if (sVal === 'cancel') continue;
      }

      // 2. Kiểm tra Mã sản phẩm hợp lệ
      let rawId = String(val(idIdx)).trim();
      if (!rawId) {
        if (idIdx !== 1 && val(1)) rawId = String(val(1)).trim();
        else if (idIdx !== 0 && val(0)) rawId = String(val(0)).trim();
      }
      let cleanId = rawId.replace(/^MS\s+D365\s+FO\s+/i, '').trim();

      let rawBarcode = String(val(barcodeIdx)).trim();
      let cleanBarcode = rawBarcode || cleanId;

      if (!cleanId && !cleanBarcode) continue;

      // Loại bỏ các dòng banner, tiêu đề phụ hoặc thông báo bộ lọc từ Excel/Power BI export
      if (/chưa\s+áp\s+dụng\s+bộ\s+lọc/i.test(cleanId) || /không\s+áp\s+dụng\s+bộ\s+lọc/i.test(cleanId) || /áp\s+dụng\s+bộ\s+lọc/i.test(cleanId) || /^total$/i.test(cleanId) || /^grand\s+total$/i.test(cleanId) || /^tổng\s+cộng$/i.test(cleanId)) {
        continue;
      }

      const num = (i) => {
        let v = val(i);
        if (typeof v === 'number') {
          if (isNaN(v) || v > 1000000000) return 0; 
          return v;
        }
        if (typeof v === 'string') {
          v = v.trim();
          if (!v || v === 'INVALID' || v.toLowerCase() === 'nan') return 0;
          if (v.includes(',') && !v.includes('.')) {
            if (/^\d+,\d{4,}$/.test(v) || /^\d+,\d{1,2}$/.test(v)) {
              v = v.replace(',', '.');
            } else if (/^\d{1,3}(,\d{3})+$/.test(v)) {
              v = v.replace(/,/g, '');
            } else {
              v = v.replace(',', '.');
            }
          } else if (v.includes('.') && !v.includes(',')) {
            if (/^\d{1,3}(\.\d{3})+$/.test(v)) {
              v = v.replace(/\./g, '');
            }
          } else if (v.includes('.') && v.includes(',')) {
            if (v.indexOf('.') < v.indexOf(',')) {
              v = v.replace(/\./g, '').replace(',', '.');
            } else {
              v = v.replace(/,/g, '');
            }
          }
        }
        let n = parseFloat(v) || 0;
        if (isNaN(n) || n > 1000000000) return 0; 
        return n;
      };

      let nameEn = String(val(nameEnIdx)).trim();
      let nameVn = String(val(nameVnIdx)).trim();
      if (!nameVn) nameVn = nameEn;
      if (!nameEn) nameEn = nameVn;

      let unit = String(val(unitIdx)).trim() || "PCS";
      let vat = String(val(vatIdx)).trim() || "VATIT8";

      let priceHN = num(pHNIdx);
      let priceHCM = num(pHCMIdx);

      const brandStr = String(val(brandIdx)).trim();
      const statusStr = String(val(statusIdx)).trim();
      const originStr = String(val(originIdx)).trim();
      const vendorIdStr = String(val(vendorIdIdx)).trim();
      const vendorNameStr = String(val(vendorNameIdx)).trim();
      const vendorGroupStr = String(val(vendorGroupIdx)).trim();
      const shelfLifeVal = num(shelfLifeIdx);
      const netWeightVal = num(netWeightIdx);
      const purchaseUnitStr = String(val(purchaseUnitIdx)).trim();

      const priceZonesMap = {};
      dynamicZoneIndices.forEach(z => {
        priceZonesMap[z.code] = {
          label: z.label,
          sales: num(z.salesIdx),
          cost: num(z.costIdx)
        };
      });
      const customValuesMap = {};
      dynamicCustomFields.forEach(cf => {
        if (cf.type === 'number' || cf.type === 'currency' || cf.type === 'percent') {
          customValuesMap[cf.key] = num(cf.idx);
        } else {
          customValuesMap[cf.key] = String(val(cf.idx) || '').trim();
        }
      });

      results.push({
        i: cleanId,                       // Mã sản phẩm (Cột B: Product ID)
        b: cleanBarcode,                  // Mã Barcode (fallback là cleanId)
        rawId: rawId,                     // Mã gốc đầy đủ
        e: nameEn,                        // Tên Tiếng Anh (Cột C)
        v: nameVn,                        // Tên Tiếng Việt (Cột E)
        u: unit,                          // ĐVT (Cột J: Inventory Unit)
        t: vat,                           // Thuế (Cột N: Sales Tax Group)
        pHN: priceHN,                     // Giá vùng 1 (tương thích ngược)
        wHN: num(wHNIdx),
        pHCM: priceHCM,                   // Giá vùng 2 (tương thích ngược)
        wHCM: num(wHCMIdx),               // Giá vốn vùng 2 (tương thích ngược)
        prices: priceZonesMap,            // Bảng giá động theo Vùng giá toàn cầu
        custom: customValuesMap,          // Các cột mở rộng tùy chỉnh
        c1: categoryValues[0],
        c2: categoryValues[1],             // Danh mục Level 2 (Cột AC)
        c3: categoryValues[2],
        c4: categoryValues[3],
        c5: categoryValues[4],
        c6: categoryValues[5],
        c7: categoryValues[6],
        c8: categoryValues[7],
        br: brandStr,                     // Thương hiệu
        st: statusStr,                    // Trạng thái Purchasing Status
        or: originStr,                    // Xuất xứ
        vid: vendorIdStr,                 // Mã NCC (Cột 37: Vendor ID)
        vname: vendorNameStr,             // Tên NCC (Cột 38: Vendor Name)
        vgrp: vendorGroupStr,             // Nhóm NCC
        sl: shelfLifeVal,                 // Hạn sử dụng (Shelf life days)
        nw: netWeightVal,                 // Trọng lượng tịnh
        pu: purchaseUnitStr               // ĐVT mua hàng
      });

    }

    return results;

  } catch (e) {
    Logger.log("Error getAllDataForCache: " + e.toString());
    console.error("Error getAllDataForCache: " + e.toString());
    throw e;
  }
}

/* ==========================================================================
   2. BILL JOURNAL & INVOICE (SỬA LỖI ĐANG TẢI & TÌM KIẾM)
   ========================================================================== */
/* --- LẤY DANH SÁCH BILL (NHẬT KÝ) - PHÂN QUYỀN ĐA KHO ERP --- */
function getInvoiceJournal(userStore, userRole) {
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName(INVOICE_SHEET);
  
  if (!sheet || sheet.getLastRow() < 2) return [];

  const lastRow = sheet.getLastRow();
  // Lấy tới 200 dòng gần nhất để có đủ dữ liệu theo store
  const startRow = Math.max(2, lastRow - 199);
  
  // Lấy dữ liệu: Cột A..K (ID, Date, Time, Cust, Staff, Store, Count, Total, Disc, Grand, Details)
  const maxCols = Math.max(sheet.getLastColumn(), 11);
  const data = sheet.getRange(startRow, 1, lastRow - startRow + 1, maxCols).getValues();
  
  const isSuperAdmin = (userRole === 'admin' || !userStore || userStore === 'ALL');
  const targetStore = String(userStore || '').trim().toUpperCase();

  const list = [];
  for (let i = data.length - 1; i >= 0; i--) {
    const r = data[i];
    const rowStore = String(r[5] || "").trim().toUpperCase(); // Cột Store (index 5)

    // Multi-store Isolation: Chỉ tài khoản cùng Store mới xem được (trừ Admin/ALL)
    if (!isSuperAdmin && rowStore && rowStore !== targetStore) {
      continue;
    }

    let dateStr = "";
    try {
        if (r[1] instanceof Date) {
            dateStr = Utilities.formatDate(r[1], getSystemTimeZone_(), "dd/MM/yyyy");
        } else {
            dateStr = String(r[1]).replace(/'/g, "").split("-").reverse().join("/");
        }
        if(r[2]) dateStr += " " + String(r[2]).replace(/GMT.*$/, "").trim();
    } catch(e) { dateStr = "N/A"; }

    list.push({
      id: r[0], 
      date: dateStr, 
      customer: r[3], 
      total: r[9], // Grand Total
      staff: r[4],
      store: rowStore
    });
  }
  return list;
}

/* =========================================
   FIXED: GET INVOICE (HỖ TRỢ LINE DISCOUNT)
   ========================================= */
function getInvoiceDetail(invoiceId) {
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName(INVOICE_SHEET);
  if (!sheet) return { success: false, message: "Chưa có dữ liệu!" };

  const data = sheet.getDataRange().getValues();
  const searchKey = String(invoiceId).trim().toUpperCase();

  // Index cột (Đã cập nhật sau khi thêm Store)
  // ID=0, Date=1, Time=2, Cust=3, Staff=4, Store=5, Count=6, Total=7, Disc=8, Grand=9, Details=10
  
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim().toUpperCase() === searchKey) {
      const row = data[i];
      let items = [];
      const rawDetails = row[10]; 

      try {
        if (rawDetails && String(rawDetails).trim().startsWith('[')) {
            const parsed = JSON.parse(rawDetails);
            // Map dữ liệu từ JSON (ngắn gọn) sang chuẩn UI (đầy đủ)
            items = parsed.map(p => ({
                code: p.code,
                name: p.name,
                q: p.q,
                price: p.price || 0,        // Giá gốc
                lineDiscount: p.disc || 0,  // % Giảm giá
                total: p.total
            }));
        } 
        // Fallback cho dữ liệu cũ (dạng text)
        else if (rawDetails) {
            const lines = String(rawDetails).split('\n');
            items = lines.map(line => {
                const match = line.match(/\[(.*?)\]\s+(.*)\s+\(x(\d+)\)\s+:\s+([\d,.]+)/);
                if (match) {
                    return {
                        code: match[1],
                        name: match[2],
                        q: parseInt(match[3]),
                        total: match[4].replace(/,/g, ''),
                        price: 0, 
                        lineDiscount: 0 
                    };
                }
                return null;
            }).filter(item => item !== null);
        }
      } catch (e) { items = []; }

      let d = row[1];
      if (d instanceof Date) d = Utilities.formatDate(d, getSystemTimeZone_(), "dd/MM/yyyy");
      else d = String(d).replace(/'/g,"");

      return {
        success: true,
        data: {
          id: row[0],
          date: d + " " + row[2],
          customer: row[3],
          staff: row[4],
          store: row[5],
          total: row[7],       
          discount: row[8],    
          grandTotal: row[9],  
          items: items 
        }
      };
    }
  }
  return { success: false, message: "Không tìm thấy Bill: " + invoiceId };
}
/* =========================================
   UPDATED: SAVE INVOICE (Triggers Safety Log)
   ========================================= */
function saveInvoiceToSheet(payload) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000); // Wait longer for safety
    const ss = getPurchaseSpreadsheet_();
    let sheet = ss.getSheetByName(INVOICE_SHEET);
    
    if (!sheet) {
      sheet = ss.insertSheet(INVOICE_SHEET);
      sheet.appendRow(["Invoice ID", "Date", "Time", "Customer", "Staff", "Store", "Item Count", "Total", "Discount", "Grand Total", "Details"]);
    } else {
      // Ensure Store column exists (prefer after 'Staff')
      ensureStoreColumn(sheet, 'Staff');
    }

    const lastRow = sheet.getLastRow();
    let newId = "HD000001";
    if (lastRow > 1) {
      const lastId = sheet.getRange(lastRow, 1).getValue();
      const num = parseInt(String(lastId).replace(/\D/g, '')) || 0;
      newId = "HD" + String(num + 1).padStart(6, '0');
    }

    const now = new Date();
    const tz = getSystemTimeZone_();
    const dateStr = Utilities.formatDate(now, tz, "yyyy-MM-dd");
    const timeStr = Utilities.formatDate(now, tz, "HH:mm");

    // Determine store for this user (ưu tiên store gán cho user từ phiên đăng nhập)
    var storeCode = (payload && payload.store) ? String(payload.store).trim().toUpperCase() : (getStoreForActiveUser() || "ALL");

    // Save Invoice (include Store)
    sheet.appendRow([
      newId, "'" + dateStr, timeStr,
      payload.customer, payload.staff, storeCode, payload.itemCount,
      payload.total, payload.discount, payload.grandTotal,
      payload.details
    ]);

    // --- NEW LOGIC: AUTO-SAVE TO FOOD SAFETY LOG ---
    try {
        const items = JSON.parse(payload.details);
        // Prepare items for safety log (need to lookup Category from Master Data if possible, 
        // but here we might only have basic info. We will rely on getAllDataForCache mapping later)
        
        // We need to map the POS items to the Safety Log structure
        const safetyItems = items.map(i => ({
            code: i.code || i.itemNumber || "",
            name: i.name || i.nameVn || i.nameEn || "",
            unit: i.unit || i.u || "Pcs",
            quantity: parseFloat(i.q || i.quantity || 1) || 1,
            cat2: i.cat2 || "", 
            cat3: i.cat3 || "",
            cat5: i.cat5 || "",
            brand: i.brand || "",
            origin: i.origin || ""
        }));
        
        // Call the save function (defined below)
        saveItemsToFoodSafetyLog(safetyItems);
        
    } catch(err) {
        console.error("Auto-save to Safety Log failed: " + err);
    }

    return { success: true, newId: newId, message: "Đã lưu hóa đơn: " + newId };

  } catch (e) {
    return { success: false, message: "Lỗi lưu: " + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

/* ==========================================================================
   3. CÁC HÀM CŨ GIỮ NGUYÊN (USER, STORE CONFIG...)
   ========================================================================== */
function initUsersSheet() {
  const spreadsheet = getPurchaseSpreadsheet_();
  return spreadsheet.getSheetByName(USERS_SHEET_NAME);
}

// 100000 vòng gây đăng nhập chậm trong Apps Script (mỗi vòng là 1 lệnh gọi
// chéo sang dịch vụ Utilities, không phải tính toán thuần JS). 3000 vòng vẫn
// an toàn hơn rất nhiều so với lưu plaintext, nhưng nhanh hơn ~33 lần.
const USER_ACCESS_PASSWORD_ITERATIONS_ = 3000;
const USER_ACCESS_PERMISSION_SHEET_ = 'UserModulePermissions';
const USER_ACCESS_LOGIN_MAX_FAILURES_ = 5;
const USER_ACCESS_LOGIN_LOCKOUT_MS_ = 5 * 60 * 1000;
const USER_ACCESS_TOTP_STEP_SECONDS_ = 30;
const USER_ACCESS_TOTP_WINDOW_STEPS_ = 1;
const USER_ACCESS_TOTP_ENROLLMENT_TTL_MS_ = 10 * 60 * 1000;
const USER_ACCESS_MFA_CHALLENGE_TTL_SECONDS_ = 5 * 60;
const USER_ACCESS_TOTP_SECRET_PREFIX_ = 'USER_TOTP_SECRET_';
const USER_ACCESS_TOTP_PENDING_PREFIX_ = 'USER_TOTP_PENDING_';
const USER_ACCESS_TOTP_COUNTER_PREFIX_ = 'USER_TOTP_COUNTER_';
const USER_ACCESS_TOTP_MANAGE_FAILURE_PREFIX_ = 'USER_TOTP_MANAGE_FAILURE_';
const USER_ACCESS_MFA_CHALLENGE_PREFIX_ = 'USER_MFA_CHALLENGE_';
const USER_ACCESS_PERMISSION_HEADERS_ = [
  'SchemaVersion', 'TargetUser', 'PermissionKey', 'Allowed', 'UpdatedBy', 'UpdatedAt'
];

const USER_ACCESS_SHA256_K_ = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function userAccessHex_(bytes) {
  var hex = '';
  for (var i = 0; i < bytes.length; i++) {
    hex += ('0' + ((bytes[i] + 256) % 256).toString(16)).slice(-2);
  }
  return hex;
}

function userAccessSha256Into_(msgBytes, outBytes, w) {
  var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  var len = msgBytes.length;
  var totalLen = ((len + 9 + 63) & ~63);
  var padded = new Uint8Array(totalLen);
  padded.set(msgBytes, 0);
  padded[len] = 0x80;
  var view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Math.floor((len * 8) / 0x100000000), false);
  view.setUint32(totalLen - 4, (len * 8) >>> 0, false);
  for (var offset = 0; offset < totalLen; offset += 64) {
    for (var j = 0; j < 16; j++) w[j] = view.getInt32(offset + j * 4, false);
    for (var j = 16; j < 64; j++) {
      var v15 = w[j - 15], v2 = w[j - 2];
      var s0 = ((v15 >>> 7) | (v15 << 25)) ^ ((v15 >>> 18) | (v15 << 14)) ^ (v15 >>> 3);
      var s1 = ((v2 >>> 17) | (v2 << 15)) ^ ((v2 >>> 19) | (v2 << 13)) ^ (v2 >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (var j = 0; j < 64; j++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var ch = (e & f) ^ (~e & g);
      var temp1 = (h + S1 + ch + USER_ACCESS_SHA256_K_[j] + w[j]) | 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  var outView = new DataView(outBytes.buffer, outBytes.byteOffset, 32);
  outView.setInt32(0, h0, false); outView.setInt32(4, h1, false);
  outView.setInt32(8, h2, false); outView.setInt32(12, h3, false);
  outView.setInt32(16, h4, false); outView.setInt32(20, h5, false);
  outView.setInt32(24, h6, false); outView.setInt32(28, h7, false);
}

function userAccessPasswordHash_(password, saltHex, iterations) {
  var utf8 = unescape(encodeURIComponent(String(password)));
  var keyBytes = new Uint8Array(utf8.length);
  for (var i = 0; i < utf8.length; i++) keyBytes[i] = utf8.charCodeAt(i);
  var w = new Int32Array(64);
  if (keyBytes.length > 64) {
    var hashedKey = new Uint8Array(32);
    userAccessSha256Into_(keyBytes, hashedKey, w);
    keyBytes = hashedKey;
  }
  var ipad = new Uint8Array(64), opad = new Uint8Array(64);
  for (var i = 0; i < 64; i++) {
    var kb = i < keyBytes.length ? keyBytes[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  var saltLen = saltHex.length >>> 1;
  var innerFirst = new Uint8Array(64 + saltLen + 4);
  innerFirst.set(ipad, 0);
  for (var i = 0; i < saltLen; i++) {
    innerFirst[64 + i] = parseInt(saltHex.substring(i * 2, i * 2 + 2), 16);
  }
  innerFirst[64 + saltLen + 3] = 1;

  var outerBuf = new Uint8Array(64 + 32);
  outerBuf.set(opad, 0);
  var innerLoop = new Uint8Array(64 + 32);
  innerLoop.set(ipad, 0);
  var u = new Uint8Array(32);

  userAccessSha256Into_(innerFirst, outerBuf.subarray(64, 96), w);
  userAccessSha256Into_(outerBuf, u, w);
  var result = new Uint8Array(u);
  for (var round = 1; round < iterations; round++) {
    innerLoop.set(u, 64);
    userAccessSha256Into_(innerLoop, outerBuf.subarray(64, 96), w);
    userAccessSha256Into_(outerBuf, u, w);
    for (var j = 0; j < 32; j++) result[j] ^= u[j];
  }
  return userAccessHex_(result);
}

function userAccessNewPasswordHash_(password) {
  var salt = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var iterations = USER_ACCESS_PASSWORD_ITERATIONS_;
  return 'pbkdf2-sha256$' + iterations + '$' + salt + '$' +
    userAccessPasswordHash_(password, salt, iterations);
}

function userAccessPasswordChangeColumn_(sheet, createIfMissing) {
  var lastColumn = Math.max(1, sheet.getLastColumn());
  var headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  var index = headers.findIndex(function(header) {
    return String(header || '').trim().toLowerCase() === 'mustchangepassword';
  });
  if (index >= 0 || !createIfMissing) return index;
  index = headers.length;
  sheet.getRange(1, index + 1).setValue('MustChangePassword');
  return index;
}

function userAccessMustChangePassword_(headers, row) {
  if (!Array.isArray(headers) || !Array.isArray(row)) return false;
  var index = headers.findIndex(function(header) {
    return String(header || '').trim().toLowerCase() === 'mustchangepassword';
  });
  var value = index >= 0 ? row[index] : false;
  return value === true || ['1', 'true', 'yes', 'required'].includes(String(value || '').trim().toLowerCase());
}

function userAccessVerifyPassword_(stored, password) {
  var value = String(stored || '').trim();
  var supplied = String(password || '');
  var match = value.match(/^pbkdf2-sha256\$(\d{1,7})\$([a-f0-9]{16,128})\$([a-f0-9]{64})$/i);
  if (!match) {
    if (/^[a-f0-9]{64}$/i.test(value)) {
      var utf8 = unescape(encodeURIComponent(supplied));
      var msgBytes = new Uint8Array(utf8.length);
      for (var k = 0; k < utf8.length; k++) msgBytes[k] = utf8.charCodeAt(k);
      var out = new Uint8Array(32);
      userAccessSha256Into_(msgBytes, out, new Int32Array(64));
      var shaHex = userAccessHex_(out).toLowerCase();
      var isShaMatch = shaHex === value.toLowerCase();
      return { valid: isShaMatch, needsUpgrade: isShaMatch };
    }
    return { valid: value === supplied, needsUpgrade: value === supplied };
  }
  var rounds = Number(match[1]);
  var actual = userAccessPasswordHash_(supplied, match[2], rounds);
  var expected = match[3].toLowerCase();
  var diff = actual.length ^ expected.length;
  for (var i = 0; i < Math.min(actual.length, expected.length); i++) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return { valid: diff === 0, needsUpgrade: diff === 0 && rounds > USER_ACCESS_PASSWORD_ITERATIONS_ };
}

function userAccessLoginLockoutKey_(username, tenantId) {
  var tenantScope = String(tenantId || '');
  var normalized = tenantScope
    ? tenantScope + '\u0000' + String(username || '').trim().toLowerCase()
    : String(username || '').trim().toLowerCase();
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    normalized,
    Utilities.Charset.UTF_8
  );
  var hex = '';
  for (var i = 0; i < digest.length; i++) {
    hex += ('0' + (digest[i] & 255).toString(16)).slice(-2);
  }
  return 'LOGIN_LOCKOUT_' + hex;
}

function userAccessPasswordHasDisallowedCharacters_(password) {
  return /[+\-=/{}\[\]()]/.test(String(password || ''));
}

function userAccessLoginLockoutMessage_(lockedUntil, now) {
  var remainingMinutes = Math.max(1, Math.ceil((lockedUntil - now) / 60000));
  return 'Tài khoản tạm khóa do đăng nhập không thành công nhiều lần. Vui lòng thử lại sau ' +
    remainingMinutes + ' phút.';
}

function userAccessTotpPropertyKey_(prefix, username, tenantId) {
  var resolvedTenantId = String(tenantId || '');
  if (!resolvedTenantId && quickappTenantModeEnabled_()) {
    try {
      resolvedTenantId = quickappTenantCurrentSession_().tenantId;
    } catch (error) {
      throw new Error('TENANT_SESSION_REQUIRED: Sign in to the company database again.');
    }
  }
  var normalized = resolvedTenantId
    ? resolvedTenantId + '\u0000' + String(username || '').trim().toLowerCase()
    : String(username || '').trim().toLowerCase();
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    normalized,
    Utilities.Charset.UTF_8
  );
  return prefix + userAccessHex_(digest);
}

function userAccessTotpBase32Encode_(bytes) {
  var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var output = '';
  var buffer = 0;
  var bits = 0;
  bytes.forEach(function(value) {
    buffer = (buffer << 8) | (value & 255);
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(buffer >> (bits - 5)) & 31];
      bits -= 5;
      buffer &= (1 << bits) - 1;
    }
  });
  if (bits > 0) output += alphabet[(buffer << (5 - bits)) & 31];
  return output;
}

function userAccessTotpBase32Decode_(secret) {
  var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var normalized = String(secret || '').toUpperCase().replace(/[\s=]/g, '');
  if (!normalized || !/^[A-Z2-7]+$/.test(normalized)) return null;
  var bytes = [];
  var buffer = 0;
  var bits = 0;
  for (var i = 0; i < normalized.length; i++) {
    buffer = (buffer << 5) | alphabet.indexOf(normalized.charAt(i));
    bits += 5;
    if (bits >= 8) {
      var value = (buffer >> (bits - 8)) & 255;
      bytes.push(value > 127 ? value - 256 : value);
      bits -= 8;
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes.length ? bytes : null;
}

function userAccessTotpGenerateSecret_() {
  var randomHex = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var bytes = [];
  for (var i = 0; i < 40; i += 2) bytes.push(parseInt(randomHex.substr(i, 2), 16));
  return userAccessTotpBase32Encode_(bytes);
}

function userAccessTotpCode_(secret, counter) {
  var keyBytes = userAccessTotpBase32Decode_(secret);
  if (!keyBytes || !isFinite(counter) || counter < 0) return '';
  var value = Math.floor(counter);
  var message = [];
  for (var i = 7; i >= 0; i--) {
    var byte = value % 256;
    message[i] = byte > 127 ? byte - 256 : byte;
    value = Math.floor(value / 256);
  }
  var signature = Utilities.computeHmacSha1Signature(message, keyBytes);
  if (!signature || signature.length < 20) return '';
  var offset = signature[signature.length - 1] & 15;
  var binary = ((signature[offset] & 127) << 24) |
    ((signature[offset + 1] & 255) << 16) |
    ((signature[offset + 2] & 255) << 8) |
    (signature[offset + 3] & 255);
  return ('000000' + (binary % 1000000)).slice(-6);
}

function userAccessConstantTimeEquals_(left, right) {
  var a = String(left || '');
  var b = String(right || '');
  var diff = a.length ^ b.length;
  var length = Math.max(a.length, b.length);
  for (var i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function userAccessTotpMatchingCounter_(secret, code, lastAcceptedCounter) {
  var supplied = String(code || '');
  if (!/^\d{6}$/.test(supplied)) return -1;
  var currentCounter = Math.floor(Date.now() / (USER_ACCESS_TOTP_STEP_SECONDS_ * 1000));
  var lastCounter = isFinite(Number(lastAcceptedCounter)) ? Number(lastAcceptedCounter) : -1;
  for (var offset = -USER_ACCESS_TOTP_WINDOW_STEPS_; offset <= USER_ACCESS_TOTP_WINDOW_STEPS_; offset++) {
    var counter = currentCounter + offset;
    if (counter <= lastCounter) continue;
    if (userAccessConstantTimeEquals_(userAccessTotpCode_(secret, counter), supplied)) return counter;
  }
  return -1;
}

function userAccessTotpEnabled_(value) {
  var normalized = String(value || '').trim().toLowerCase();
  return normalized === 'có' || normalized === 'true' || normalized === '1';
}

function userAccessFindUserRow_(username, tenantId) {
  var spreadsheet = tenantId && quickappTenantModeEnabled_()
    ? quickappTenantSpreadsheetById_(tenantId, false)
    : getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(USERS_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = sheet.getDataRange().getValues();
  var target = String(username || '').trim().toLowerCase();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim().toLowerCase() === target) {
      return { sheet: sheet, row: rows[i], rowNumber: i + 1 };
    }
  }
  return null;
}

function userAccessBeginTotpEnrollment(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var user = userAccessFindUserRow_(actor.username);
    if (!user) throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
    if (userAccessTotpEnabled_(user.row[28])) {
      throw new Error('TWO_FACTOR_ALREADY_ENABLED: Tài khoản đã bật xác thực 2 bước.');
    }
    var properties = PropertiesService.getScriptProperties();
    var activeKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, actor.username);
    if (properties.getProperty(activeKey)) {
      throw new Error('TWO_FACTOR_STATE_MISMATCH: Cấu hình 2FA cần quản trị viên đặt lại.');
    }
    var secret = userAccessTotpGenerateSecret_();
    var pending = {
      secret: secret,
      expiresAt: Date.now() + USER_ACCESS_TOTP_ENROLLMENT_TTL_MS_,
      attempts: 0
    };
    properties.setProperty(
      userAccessTotpPropertyKey_(USER_ACCESS_TOTP_PENDING_PREFIX_, actor.username),
      JSON.stringify(pending)
    );
    var issuer = 'xPods-miniERP';
    var account = encodeURIComponent(issuer + ':' + actor.username);
    var uri = 'otpauth://totp/' + account + '?secret=' + secret +
      '&issuer=' + encodeURIComponent(issuer) + '&algorithm=SHA1&digits=6&period=' +
      USER_ACCESS_TOTP_STEP_SECONDS_;
    return {
      success: true,
      message: 'Quét hoặc nhập khóa vào ứng dụng Authenticator, sau đó xác minh mã.',
      secret: secret,
      provisioningUri: uri,
      expiresAt: pending.expiresAt
    };
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function userAccessConfirmTotpEnrollment(token, code) {
  try {
    var actor = purchaseRequireActor_(token);
    return quickappWithScopedLock_('USER_TOTP', {
      spreadsheet: getPurchaseSpreadsheet_(),
      subKey: actor.username.toLowerCase(),
      timeoutMs: 10000
    }, function() {
      var properties = PropertiesService.getScriptProperties();
      var pendingKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_PENDING_PREFIX_, actor.username);
      var pendingValue = properties.getProperty(pendingKey) || '';
      var pending = pendingValue ? JSON.parse(pendingValue) : null;
      if (!pending || !pending.secret || Number(pending.expiresAt) <= Date.now()) {
        properties.deleteProperty(pendingKey);
        throw new Error('TWO_FACTOR_ENROLLMENT_EXPIRED: Bắt đầu lại quy trình đăng ký 2FA.');
      }
      var user = userAccessFindUserRow_(actor.username);
      if (!user) throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
      if (userAccessTotpEnabled_(user.row[28])) {
        throw new Error('TWO_FACTOR_ALREADY_ENABLED: Tài khoản đã bật xác thực 2 bước.');
      }
      var counter = userAccessTotpMatchingCounter_(pending.secret, code, -1);
      if (counter < 0) {
        pending.attempts = Number(pending.attempts || 0) + 1;
        if (pending.attempts >= USER_ACCESS_LOGIN_MAX_FAILURES_) {
          properties.deleteProperty(pendingKey);
          throw new Error('TWO_FACTOR_ENROLLMENT_LOCKED: Quá nhiều mã không hợp lệ. Hãy bắt đầu đăng ký lại.');
        }
        properties.setProperty(pendingKey, JSON.stringify(pending));
        throw new Error('INVALID_TOTP: Mã xác thực không hợp lệ hoặc đã hết hạn.');
      }
      var secretKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, actor.username);
      var counterKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_COUNTER_PREFIX_, actor.username);
      properties.setProperty(secretKey, pending.secret);
      properties.setProperty(counterKey, String(counter));
      try {
        user.sheet.getRange(user.rowNumber, 29).setValue('Có');
        properties.deleteProperty(pendingKey);
      } catch (writeError) {
        properties.deleteProperty(secretKey);
        properties.deleteProperty(counterKey);
        throw writeError;
      }
      return { success: true, message: 'Đã bật xác thực 2 bước bằng Authenticator.' };
    });
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function userAccessDisableTotp(token, code) {
  try {
    var actor = purchaseRequireActor_(token);
    return quickappWithScopedLock_('USER_TOTP', {
      spreadsheet: getPurchaseSpreadsheet_(),
      subKey: actor.username.toLowerCase(),
      timeoutMs: 10000
    }, function() {
      var properties = PropertiesService.getScriptProperties();
      var secretKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, actor.username);
      var counterKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_COUNTER_PREFIX_, actor.username);
      var secret = properties.getProperty(secretKey) || '';
      if (!secret) throw new Error('TWO_FACTOR_NOT_ENABLED: Tài khoản chưa đăng ký Authenticator.');
      var failureKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_MANAGE_FAILURE_PREFIX_, actor.username);
      var now = Date.now();
      var failureMatch = String(properties.getProperty(failureKey) || '').match(/^(\d+)\|(\d+)$/);
      var failures = failureMatch ? Number(failureMatch[1]) : 0;
      var lockedUntil = failureMatch ? Number(failureMatch[2]) : 0;
      if (lockedUntil > now) {
        throw new Error('TWO_FACTOR_LOCKED: Thao tác 2FA tạm khóa. Vui lòng thử lại sau ' +
          Math.max(1, Math.ceil((lockedUntil - now) / 60000)) + ' phút.');
      }
      if (lockedUntil && lockedUntil <= now) failures = 0;
      var counter = userAccessTotpMatchingCounter_(secret, code, properties.getProperty(counterKey));
      if (counter < 0) {
        failures++;
        lockedUntil = failures >= USER_ACCESS_LOGIN_MAX_FAILURES_
          ? now + USER_ACCESS_LOGIN_LOCKOUT_MS_
          : 0;
        properties.setProperty(failureKey, failures + '|' + lockedUntil);
        if (lockedUntil) {
          throw new Error('TWO_FACTOR_LOCKED: Thao tác 2FA tạm khóa. Vui lòng thử lại sau 5 phút.');
        }
        throw new Error('INVALID_TOTP: Mã xác thực không hợp lệ hoặc đã hết hạn.');
      }
      var user = userAccessFindUserRow_(actor.username);
      if (!user) throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
      properties.deleteProperty(secretKey);
      properties.deleteProperty(counterKey);
      properties.deleteProperty(userAccessTotpPropertyKey_(USER_ACCESS_TOTP_PENDING_PREFIX_, actor.username));
      try {
        user.sheet.getRange(user.rowNumber, 29).setValue('Không');
      } catch (writeError) {
        properties.setProperty(secretKey, secret);
        properties.setProperty(counterKey, String(properties.getProperty(counterKey) || counter));
        throw writeError;
      }
      properties.deleteProperty(failureKey);
      return { success: true, message: 'Đã tắt xác thực 2 bước.' };
    });
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function userAccessAdminResetTotp(token, targetUsername) {
  try {
    userAccessRequireAdmin_(token);
    var username = String(targetUsername || '').trim();
    if (!username) throw new Error('INVALID_USER: Cần chọn tài khoản cần đặt lại 2FA.');
    return quickappWithScopedLock_('USER_TOTP', {
      spreadsheet: getPurchaseSpreadsheet_(),
      subKey: username.toLowerCase(),
      timeoutMs: 10000
    }, function() {
      var user = userAccessFindUserRow_(username);
      if (!user) throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
      var properties = PropertiesService.getScriptProperties();
      properties.deleteProperty(userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, username));
      properties.deleteProperty(userAccessTotpPropertyKey_(USER_ACCESS_TOTP_PENDING_PREFIX_, username));
      properties.deleteProperty(userAccessTotpPropertyKey_(USER_ACCESS_TOTP_COUNTER_PREFIX_, username));
      properties.deleteProperty(userAccessTotpPropertyKey_(USER_ACCESS_TOTP_MANAGE_FAILURE_PREFIX_, username));
      user.sheet.getRange(user.rowNumber, 29).setValue('Không');
      return { success: true, message: 'Đã đặt lại 2FA cho tài khoản ' + username + '.' };
    });
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function userAccessMfaChallengeKey_(challengeId) {
  return USER_ACCESS_MFA_CHALLENGE_PREFIX_ + purchaseHash_(challengeId);
}

function userAccessCreateMfaChallenge_(username, deviceId, tenantId) {
  var challengeId = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var challenge = {
    username: String(username),
    deviceId: String(deviceId),
    tenantId: String(tenantId || ''),
    expiresAt: Date.now() + USER_ACCESS_MFA_CHALLENGE_TTL_SECONDS_ * 1000,
    attempts: 0
  };
  CacheService.getScriptCache().put(
    userAccessMfaChallengeKey_(challengeId),
    JSON.stringify(challenge),
    USER_ACCESS_MFA_CHALLENGE_TTL_SECONDS_
  );
  return challengeId;
}

function userAccessCompleteLogin_(rows, rowIndex, deviceId, properties, failureKey, tenantId, deferStoreName) {
  var row = rows[rowIndex];
  var username = String(row[0]);
  var role = String(row[2] || '').trim().toLowerCase();
  var store = row[4]
    ? String(row[4]).trim().toUpperCase()
    : (['admin', 'superadmin'].includes(role) ? 'ALL' : '');
  if (!role || !store) {
    return { success: false, message: 'Tài khoản chưa được cấu hình vai trò hoặc chi nhánh.' };
  }
  var session;
  try {
    session = createPurchaseSession_(username, deviceId, tenantId);
  } catch (error) {
    Logger.log('Unable to create purchase session: ' + String(error && error.message || error));
    return { success: false, message: 'Không tạo được phiên làm việc an toàn. Vui lòng thử lại.' };
  }
  if (!session) return { success: false, message: 'Không tạo được phiên làm việc an toàn. Vui lòng thử lại.' };
  if (tenantId) {
    var deviceKey = quickappTenantDeviceStoreKey_(tenantId, deviceId);
    if (properties.getProperty(deviceKey) === null) properties.setProperty(deviceKey, 'inherit');
  }
  properties.deleteProperty(failureKey);
  var fullNameColumn = userAccessFullNameColumn_(rows[0]);
  var addressColumn = userAccessAddressColumn_(rows[0]);
  return {
    success: true,
    username: username,
    fullName: fullNameColumn >= 0 ? String(row[fullNameColumn] || '').trim() : '',
    address: addressColumn >= 0 ? String(row[addressColumn] || '').trim() : '',
    role: role,
    store: store,
    storeName: deferStoreName ? '' : resolveStoreName(store, username),
    purchaseSession: session,
    mustChangePassword: userAccessMustChangePassword_(rows[0], row)
  };
}

function verifyUserLoginTotp(challengeId, code) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var id = String(challengeId || '');
    if (!/^[a-f0-9]{64}$/i.test(id)) {
      throw new Error('MFA_CHALLENGE_INVALID: Phiên xác thực 2 bước không hợp lệ.');
    }
    try {
      if (typeof lock.tryLock === 'function') {
        lockAcquired = lock.tryLock(3000);
      } else {
        lock.waitLock(3000);
        lockAcquired = true;
      }
    } catch (lockError) {
      lockAcquired = false;
      Logger.log('Proceeding with TOTP login while ScriptLock is busy: ' + String(lockError && lockError.message || lockError));
    }
    var cache = CacheService.getScriptCache();
    var challengeKey = userAccessMfaChallengeKey_(id);
    var rawChallenge = cache.get(challengeKey) || '';
    var challenge = rawChallenge ? JSON.parse(rawChallenge) : null;
    if (!challenge || Number(challenge.expiresAt) <= Date.now()) {
      cache.remove(challengeKey);
      throw new Error('MFA_CHALLENGE_EXPIRED: Phiên xác thực đã hết hạn; vui lòng đăng nhập lại.');
    }
    var username = String(challenge.username || '');
    var tenantId = String(challenge.tenantId || '');
    if (quickappTenantModeEnabled_() && !tenantId) {
      cache.remove(challengeKey);
      throw new Error('TENANT_SESSION_REQUIRED: Sign in to the company database again.');
    }
    var properties = PropertiesService.getScriptProperties();
    var failureKey = userAccessLoginLockoutKey_(username, tenantId);
    var now = Date.now();
    var failureValue = properties.getProperty(failureKey) || '';
    var failureMatch = failureValue.match(/^(\d+)\|(\d+)$/);
    var failedAttempts = failureMatch ? Number(failureMatch[1]) : 0;
    var lockedUntil = failureMatch ? Number(failureMatch[2]) : 0;
    if (lockedUntil > now) {
      cache.remove(challengeKey);
      throw new Error('LOGIN_LOCKED: ' + userAccessLoginLockoutMessage_(lockedUntil, now));
    }
    if (lockedUntil && lockedUntil <= now) failedAttempts = 0;

    var user = userAccessFindUserRow_(username, tenantId);
    if (!user || !userAccessTotpEnabled_(user.row[28])) {
      cache.remove(challengeKey);
      throw new Error('MFA_CHALLENGE_INVALID: Không thể hoàn tất xác thực 2 bước.');
    }
    var status = String(user.row[14] || '').trim().toLowerCase();
    var workStatus = String(user.row[13] || '').trim().toLowerCase();
    var inactive = ['tạm khóa', 'tạm khoá', 'đã khóa', 'đã khoá', 'inactive', 'disabled',
      'suspended', 'locked', 'khóa', 'khoá', 'tam khoa', 'da khoa', 'nghỉ việc', 'nghi viec', 'thôi việc'];
    if (inactive.some(function(value) { return status.indexOf(value) !== -1 || workStatus.indexOf(value) !== -1; })) {
      cache.remove(challengeKey);
      throw new Error('ACCOUNT_DISABLED: Tài khoản đã bị khóa hoặc ngừng hoạt động.');
    }
    var secretKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, username, tenantId);
    var counterKey = userAccessTotpPropertyKey_(USER_ACCESS_TOTP_COUNTER_PREFIX_, username, tenantId);
    var secret = properties.getProperty(secretKey) || '';
    if (!secret) {
      cache.remove(challengeKey);
      throw new Error('TWO_FACTOR_STATE_MISMATCH: Cấu hình 2FA cần quản trị viên đặt lại.');
    }
    var counter = userAccessTotpMatchingCounter_(secret, code, properties.getProperty(counterKey));
    if (counter < 0) {
      failedAttempts++;
      lockedUntil = failedAttempts >= USER_ACCESS_LOGIN_MAX_FAILURES_
        ? now + USER_ACCESS_LOGIN_LOCKOUT_MS_
        : 0;
      properties.setProperty(failureKey, failedAttempts + '|' + lockedUntil);
      challenge.attempts = Number(challenge.attempts || 0) + 1;
      if (challenge.attempts >= USER_ACCESS_LOGIN_MAX_FAILURES_ || lockedUntil) {
        cache.remove(challengeKey);
      } else {
        cache.put(challengeKey, JSON.stringify(challenge),
          Math.max(1, Math.ceil((Number(challenge.expiresAt) - now) / 1000)));
      }
      if (lockedUntil) {
        throw new Error('LOGIN_LOCKED: ' + userAccessLoginLockoutMessage_(lockedUntil, now));
      }
      throw new Error('INVALID_TOTP: Mã xác thực không hợp lệ hoặc đã hết hạn.');
    }
    var loginStore = quickappActivationLoginStore_(challenge.deviceId, tenantId);
    if (loginStore === null) {
      cache.remove(challengeKey);
      throw new Error('ACTIVATION_REQUIRED: WebID chưa được kích hoạt hoặc key đã hết hạn.');
    }
    properties.setProperty(counterKey, String(counter));
    var loginSpreadsheet = tenantId && quickappTenantModeEnabled_()
      ? quickappTenantSpreadsheetById_(tenantId, false)
      : getPurchaseSpreadsheet_();
    var rows = loginSpreadsheet.getSheetByName(USERS_SHEET_NAME).getDataRange().getValues();
    var rowIndex = -1;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim().toLowerCase() === username.toLowerCase()) {
        rowIndex = i;
        break;
      }
    }
    if (rowIndex < 0) {
      cache.remove(challengeKey);
      throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
    }
    if (loginStore && loginStore !== String(rows[rowIndex][4]).trim().toUpperCase()) {
      cache.remove(challengeKey);
      throw new Error('Tài khoản không thuộc store được gán cho WebID này.');
    }
    if (typeof quickappDeviceIsLoginAccountHidden_ === 'function' &&
        quickappDeviceIsLoginAccountHidden_(tenantId, challenge.deviceId, rows[rowIndex][0])) {
      cache.remove(challengeKey);
      throw new Error('Tài khoản này đang bị tắt hiển thị đăng nhập trên máy (WebID) này.');
    }
    var result = userAccessCompleteLogin_(rows, rowIndex, challenge.deviceId, properties, failureKey, tenantId);
    if (result.success) cache.remove(challengeKey);
    return result;
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  } finally {
    if (lockAcquired) {
      try { lock.releaseLock(); } catch (ignored) {}
    }
  }
}

function userAccessRequireAdmin_(token, options) {
  var resolved = getPurchaseActor_(token, ['admin', 'superadmin'], options);
  if (resolved.error) {
    throw new Error((resolved.error.code || 'FORBIDDEN') + ': ' + (resolved.error.message || 'Không đủ quyền truy cập.'));
  }
  return resolved.actor;
}

function userAccessEnsurePermissionSheet_(createIfMissing) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(USER_ACCESS_PERMISSION_SHEET_);
  if (!sheet) {
    if (!createIfMissing) throw new Error('SCHEMA_MISMATCH: Chưa có sheet phân quyền module; admin cần khởi tạo cấu hình.');
    sheet = spreadsheet.insertSheet(USER_ACCESS_PERMISSION_SHEET_);
    sheet.appendRow(USER_ACCESS_PERMISSION_HEADERS_);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(USER_ACCESS_PERMISSION_HEADERS_);
    sheet.setFrozenRows(1);
    return sheet;
  }
  var headers = sheet.getRange(1, 1, 1, USER_ACCESS_PERMISSION_HEADERS_.length).getValues()[0];
  for (var i = 0; i < USER_ACCESS_PERMISSION_HEADERS_.length; i++) {
    if (String(headers[i] || '') !== USER_ACCESS_PERMISSION_HEADERS_[i]) {
      throw new Error('SCHEMA_MISMATCH: Tiêu đề sheet phân quyền module không đúng.');
    }
  }
  return sheet;
}

function initializeUserModulePermissions(token) {
  try {
    userAccessRequireAdmin_(token);
    userAccessEnsurePermissionSheet_(true);
    return { success: true, message: 'Sheet phân quyền module đã sẵn sàng.' };
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function getUserModulePermissions(token, targetUser) {
  try {
    var resolved = getPurchaseActor_(token);
    if (resolved.error) throw new Error((resolved.error.code || 'UNAUTHENTICATED') + ': ' + (resolved.error.message || 'Phiên đăng nhập không hợp lệ.'));
    var actor = resolved.actor;
    var target = String(targetUser || actor.username).trim();
    if (target.toLowerCase() !== actor.username.toLowerCase() &&
        !['admin', 'superadmin'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Không được xem quyền của tài khoản khác.');
    }
    var spreadsheet = getPurchaseSpreadsheet_();
    var existingSheet = spreadsheet.getSheetByName(USER_ACCESS_PERMISSION_SHEET_);
    if (!existingSheet || existingSheet.getLastRow() === 0) {
      return { success: true, data: { targetUser: target, permissions: {} } };
    }
    var sheet = userAccessEnsurePermissionSheet_(false);
    var rows = sheet.getDataRange().getValues();
    var permissions = {};
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][1] || '').toLowerCase() === target.toLowerCase()) {
        permissions[String(rows[i][2])] = rows[i][3] === true || String(rows[i][3]).toLowerCase() === 'true';
      }
    }
    return { success: true, data: { targetUser: target, permissions: permissions } };
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function saveUserModulePermissions(token, targetUser, permissions) {
  try {
    var actor = userAccessRequireAdmin_(token);
    var target = String(targetUser || '').trim();
    if (!target || !permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
      throw new Error('INVALID_PERMISSION_REQUEST: Dữ liệu quyền không hợp lệ.');
    }
    var ss = getPurchaseSpreadsheet_();
    var userSheet = ss.getSheetByName(USERS_SHEET_NAME);
    var builtInTargets = ['default_staff', 'staff', 'manager'];
    if (builtInTargets.indexOf(target.toLowerCase()) === -1) {
      if (!userSheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
      var users = userSheet.getDataRange().getValues();
      var exists = users.slice(1).some(function(row) {
        return String(row[0] || '').trim().toLowerCase() === target.toLowerCase();
      });
      if (!exists) throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản được phân quyền.');
    }
    var keys = Object.keys(permissions);
    if (keys.length > 300 || keys.some(function(key) {
      return !/^[a-z0-9_-]+:[a-z0-9_-]+$/i.test(key) || typeof permissions[key] !== 'boolean';
    })) {
      throw new Error('INVALID_PERMISSION_REQUEST: Danh sách quyền có định dạng không hợp lệ.');
    }

    return quickappWithScopedLock_('USER_MODULE_PERMISSIONS', {
      spreadsheet: ss,
      timeoutMs: 15000
    }, function() {
      var sheet = userAccessEnsurePermissionSheet_(true);
      var rows = sheet.getDataRange().getValues();
      var now = new Date();
      var requested = new Map(keys.map(function(key) { return [key.toLowerCase(), key]; }));
      var existing = new Set();
      var writes = [];
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][1] || '').toLowerCase() !== target.toLowerCase()) continue;
        var normalized = String(rows[i][2] || '').toLowerCase();
        var key = requested.get(normalized);
        existing.add(normalized);
        writes.push({ row: i + 1, values: [1, target, key || rows[i][2], key ? permissions[key] : false, actor.username, now] });
      }
      var nextRow = rows.length + 1;
      keys.forEach(function(key) {
        if (!existing.has(key.toLowerCase())) {
          writes.push({ row: nextRow++, values: [1, target, key, permissions[key], actor.username, now] });
        }
      });
      for (var start = 0; start < writes.length;) {
        var end = start + 1;
        while (end < writes.length && writes[end].row === writes[end - 1].row + 1) end++;
        var batch = writes.slice(start, end).map(function(write) { return write.values; });
        sheet.getRange(writes[start].row, 1, batch.length, USER_ACCESS_PERMISSION_HEADERS_.length).setValues(batch);
        start = end;
      }
      if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
      return { success: true, message: 'Đã lưu phân quyền vào Google Sheets.' };
    });
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function resolveStoreName(storeCode, username) {
  if (!storeCode || storeCode === "ALL") return "Hệ Thống Tổng (Admin)";
  const cleanCode = String(storeCode).trim().toUpperCase();
  
  // 1. Tra cứu trong Config_Warehouse (Cột A: Tên store, Cột B: Mã store)
  try {
    const ss = getPurchaseSpreadsheet_();
    const configSheet = ss.getSheetByName("Config_Warehouse") || ss.getSheetByName(WAREHOUSE_CONFIG);
    if (configSheet) {
      const configs = configSheet.getDataRange().getValues();
      for (let j = 1; j < configs.length; j++) {
        const cCode = configs[j][1] ? String(configs[j][1]).trim().toUpperCase() : "";
        if (cCode === cleanCode) {
          const cName = String(configs[j][0] || "").trim();
          if (cName) return cName;
        }
      }
    }
  } catch (e) {
    Logger.log("resolveStoreName Config_Warehouse error: " + e);
  }

  // 2. Tra cứu trong StoreConfigs nếu có cấu hình riêng theo username
  try {
    const ss = getPurchaseSpreadsheet_();
    const scSheet = ss.getSheetByName(CONFIG_SHEET);
    if (scSheet && username) {
      const scData = scSheet.getDataRange().getValues();
      for (let k = 1; k < scData.length; k++) {
        if (String(scData[k][0]).trim().toLowerCase() === String(username).trim().toLowerCase()) {
          const branchName = String(scData[k][3] || scData[k][1] || "").trim();
          if (branchName) return branchName;
        }
      }
    }
  } catch (e) {
    Logger.log("resolveStoreName StoreConfigs error: " + e);
  }

  return "";
}

function userAccessFullNameColumn_(headerRow) {
  const fullNameHeaders = [
    'fullname',
    'hoten',
    'hovaten',
    'hotendaydu',
    'hotennhanvien',
    'hovatennhanvien',
    'tennhanvien',
    'employeefullname',
    'employeename',
    'displayname',
    'tendaydu',
    'tenhienthi',
    'tennguoidung',
    'hotenhansu',
    'hotencanbo',
    'userfullname',
    'staffname',
    'nhanvien',
    'hotennv',
    'tennv',
    'name',
    'ten'
  ];
  const fullNameColumn = headerRow.findIndex(function(header) {
    const normalizedHeader = String(header || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]/g, '');
    return fullNameHeaders.includes(normalizedHeader);
  });
  return fullNameColumn >= 0 ? fullNameColumn : EMPLOYEE_COLUMNS.indexOf('FullName');
}

function userAccessAddressColumn_(headerRow) {
  const headers = headerRow.map(function(header) {
    return String(header || '').trim().toLowerCase();
  });
  return headers.findIndex(function(header) {
    return header === 'address' || header === 'store address' ||
      header === 'địa chỉ' || header === 'dia chi';
  });
}

function getUserStoreDetails(token) {
  try {
    var resolved = getPurchaseActor_(token);
    if (resolved.error) throw resolved.error;
    var username = resolved.actor.username;
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Users");
    if (!sheet) return null;
    const data = sheet.getDataRange().getValues();
    const fullNameCol = data.length ? userAccessFullNameColumn_(data[0]) : -1;
    const addressCol = data.length ? userAccessAddressColumn_(data[0]) : -1;
    const cleanUser = String(username || "").trim().toLowerCase();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim().toLowerCase() === cleanUser) {
        const userRole = String(data[i][2] || "").trim();
        const storeCode = data[i][4]
          ? String(data[i][4]).trim().toUpperCase()
          : (['admin', 'superadmin'].includes(String(userRole).toLowerCase()) ? 'ALL' : '');
        if (!storeCode || !userRole) return null;
        const storeName = resolveStoreName(storeCode, data[i][0]);
        return {
          success: true,
          username: String(data[i][0]),
          fullName: fullNameCol >= 0 ? String(data[i][fullNameCol] || '').trim() : '',
          address: addressCol >= 0 ? String(data[i][addressCol] || '').trim() : '',
          role: userRole,
          store: storeCode,
          storeName: storeName
        };
      }
    }
    
    // Nếu không tìm thấy theo username, tìm theo email đăng nhập Google Session (nếu có)
    if (Session && typeof Session.getActiveUser === 'function') {
      const email = Session.getActiveUser().getEmail().toLowerCase().trim();
      if (email) {
        for (let i = 1; i < data.length; i++) {
          if (String(data[i][5] || "").trim().toLowerCase() === email) {
            const storeCode = data[i][4] ? String(data[i][4]).trim().toUpperCase() : "ALL";
            const userRole = data[i][2] || "staff";
            const storeName = resolveStoreName(storeCode, data[i][0]);
            return {
              success: true,
              username: String(data[i][0]),
              fullName: fullNameCol >= 0 ? String(data[i][fullNameCol] || '').trim() : '',
              address: addressCol >= 0 ? String(data[i][addressCol] || '').trim() : '',
              role: userRole,
              store: storeCode,
              storeName: storeName
            };
          }
        }
      }
    }
  } catch (e) {
    Logger.log("getUserStoreDetails error: " + e);
  }
  return null;
}

function getLoginUserOptions(tenantEmail, deviceId) {
  const tenant = quickappTenantModeEnabled_() ? quickappTenantSpreadsheetForEmail_(tenantEmail) : null;
  const tenantId = tenant && tenant.entry.tenantId;
  const loginStore = quickappActivationLoginStore_(deviceId, tenantId);
  if (loginStore === null) return [];
  const hiddenSet = typeof quickappDeviceHiddenLoginAccountsSet_ === 'function'
    ? quickappDeviceHiddenLoginAccountsSet_(tenantId, deviceId)
    : null;
  return quickappLoginAccountsForStore_(tenant ? tenant.spreadsheet : getPurchaseSpreadsheet_(), loginStore, hiddenSet);
}

function quickappActiveUserEntriesForStore_(ss, loginStore) {
  const sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Users");
  if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];

  // Xác định vị trí các cột từ header dòng 1
  const header = data[0].map(function(h) { return String(h || '').trim().toLowerCase(); });
  let userCol = 0;
  const fullNameCol = userAccessFullNameColumn_(data[0]);
  let accountStatusCol = 14; // Mặc định cột 15 (0-indexed 14)
  let workStatusCol = 13;    // Mặc định cột 14 (0-indexed 13)

  for (let c = 0; c < header.length; c++) {
    const colName = header[c];
    if (colName === 'username' || colName === 'tài khoản' || colName === 'tên đăng nhập') {
      userCol = c;
    } else if (colName === 'accountstatus' || colName === 'trạng thái tài khoản' || colName === 'trạng thái') {
      accountStatusCol = c;
    } else if (colName === 'workstatus' || colName === 'trạng thái làm việc') {
      workStatusCol = c;
    }
  }

  const inactiveKeywords = [
    'tạm khóa', 'tạm khoá', 'đã khóa', 'đã khoá', 'inactive', 'disabled', 
    'suspended', 'locked', 'khóa', 'khoá', 'tam khoa', 'da khoa', 
    'nghỉ việc', 'nghi viec', 'nghỉ', 'nghi', 'thôi việc', 'thoi viec', 'false', '0'
  ];
  const activeKeywords = [
    'active', 'enabled', 'đang sử dụng', 'đang làm việc', 'hoạt động', '1', 'true'
  ];

  const entries = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const username = String(row[userCol] || '').trim();
    if (!username || (loginStore && String(row[4]).trim().toUpperCase() !== loginStore)) continue;

    const accStatus = (accountStatusCol < row.length ? String(row[accountStatusCol] || '') : '').trim().toLowerCase();
    const wrkStatus = (workStatusCol < row.length ? String(row[workStatusCol] || '') : '').trim().toLowerCase();

    // 1. Loại bỏ nếu trạng thái tài khoản hoặc trạng thái làm việc chứa từ khóa không hoạt động / tạm khóa
    const isExplicitlyInactive = inactiveKeywords.some(function(k) {
      return accStatus.indexOf(k) !== -1 || wrkStatus.indexOf(k) !== -1;
    });
    if (isExplicitlyInactive) {
      continue;
    }

    // 2. Nếu có giá trị trạng thái tài khoản, bắt buộc phải thuộc danh mục active
    if (accStatus) {
      const isExplicitlyActive = activeKeywords.some(function(k) {
        return accStatus.indexOf(k) !== -1;
      });
      if (!isExplicitlyActive) {
        continue;
      }
    }

    // 3. Nếu trạng thái làm việc là nghỉ việc
    if (wrkStatus && (wrkStatus.indexOf('nghỉ') !== -1 || wrkStatus.indexOf('thôi việc') !== -1)) {
      continue;
    }

    const fullName = fullNameCol >= 0 ? String(row[fullNameCol] || '').trim() : '';
    entries.push({
      username: username,
      fullName: fullName || username,
      role: String(row[2] || '').trim().toLowerCase(),
      store: String(row[4] || '').trim().toUpperCase()
    });
  }
  return entries;
}

function quickappLoginAccountsForStore_(ss, loginStore, hiddenSet) {
  const entries = quickappActiveUserEntriesForStore_(ss, loginStore);
  const options = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (hiddenSet && typeof hiddenSet.has === 'function' && hiddenSet.has(entry.username.toLowerCase())) continue;
    options.push({ username: entry.username, fullName: loginStore ? entry.username : entry.fullName });
  }
  return options;
}

function loginUser(username, password, deviceId, tenantEmail) {
  const cleanUsername = String(username || '').trim();
  const suppliedPassword = String(password || '');
  if (!cleanUsername || !suppliedPassword) return { success: false, message: "Nhập tài khoản và mật khẩu." };
  if (userAccessPasswordHasDisallowedCharacters_(suppliedPassword)) {
    return { success: false, message: "Mật khẩu không được chứa các ký tự + - = / { } [ ] ( )." };
  }

  var tenant = null;
  if (quickappTenantModeEnabled_()) {
    try {
      tenant = quickappTenantSpreadsheetForEmail_(tenantEmail);
      quickappTenantAssertLoginTenant_(tenant.entry.tenantId);
    } catch (tenantError) {
      var tenantCode = String(tenantError.message || tenantError).split(':')[0];
      return { success: false, code: tenantCode, message: String(tenantError.message || tenantError) };
    }
  }
  var loginLock = LockService.getScriptLock();
  var loginLockAcquired = false;
  try {
    if (typeof loginLock.tryLock === 'function') {
      loginLockAcquired = loginLock.tryLock(3000);
    } else {
      loginLock.waitLock(3000);
      loginLockAcquired = true;
    }
  } catch (lockError) {
    loginLockAcquired = false;
    Logger.log("Proceeding with login while ScriptLock is busy: " + String(lockError && lockError.message || lockError));
  }

  var result;
  try {
    const ss = tenant ? tenant.spreadsheet : getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName("Users") || ss.getSheetByName(USERS_SHEET_NAME);
    if (!sheet) return { success: false, message: "Không tìm thấy bảng người dùng." };
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim().toLowerCase() !== cleanUsername.toLowerCase()) continue;

      // Kiểm tra trạng thái tài khoản & trạng thái làm việc (Cột 15 & Cột 14)
      var status = String(data[i][14] || '').trim().toLowerCase();
      var workStatus = String(data[i][13] || '').trim().toLowerCase();
      const inactiveKeywords = [
        'tạm khóa', 'tạm khoá', 'đã khóa', 'đã khoá', 'inactive', 'disabled',
        'suspended', 'locked', 'khóa', 'khoá', 'tam khoa', 'da khoa',
        'nghỉ việc', 'nghi viec', 'thôi việc'
      ];
      if (inactiveKeywords.some(function(k) { return status.indexOf(k) !== -1 || workStatus.indexOf(k) !== -1; })) {
        return { success: false, message: "Tài khoản đã bị tạm khóa hoặc ngừng hoạt động. Vui lòng liên hệ Quản trị viên." };
      }
      if (status && !['active', 'enabled', 'đang sử dụng', 'đang làm việc', 'hoạt động', '1', 'true'].includes(status)) {
        return { success: false, message: "Tài khoản đã bị tạm khóa hoặc ngừng hoạt động." };
      }

      var loginProperties = PropertiesService.getScriptProperties();
      var tenantId = tenant ? tenant.entry.tenantId : '';
      var failureKey = userAccessLoginLockoutKey_(cleanUsername, tenantId);
      var now = Date.now();
      var stateValue = loginProperties.getProperty(failureKey) || '';
      var stateMatch = stateValue.match(/^(\d+)\|(\d+)$/);
      var failedAttempts = stateMatch ? Number(stateMatch[1]) : 0;
      var lockedUntil = stateMatch ? Number(stateMatch[2]) : 0;
      if (lockedUntil > now) {
        return { success: false, message: userAccessLoginLockoutMessage_(lockedUntil, now) };
      }
      if (lockedUntil && lockedUntil <= now) {
        failedAttempts = 0;
      }

      var passwordCheck = userAccessVerifyPassword_(data[i][1], suppliedPassword);
      if (!passwordCheck.valid) {
        failedAttempts++;
        if (failedAttempts >= USER_ACCESS_LOGIN_MAX_FAILURES_) {
          lockedUntil = now + USER_ACCESS_LOGIN_LOCKOUT_MS_;
          loginProperties.setProperty(failureKey, failedAttempts + '|' + lockedUntil);
          return { success: false, message: userAccessLoginLockoutMessage_(lockedUntil, now) };
        }
        loginProperties.setProperty(failureKey, failedAttempts + '|0');
        return { success: false, message: "Sai tài khoản hoặc mật khẩu!" };
      }

      const userRole = String(data[i][2] || "").trim().toLowerCase();
      const storeCode = data[i][4]
        ? String(data[i][4]).trim().toUpperCase()
        : (['admin', 'superadmin'].includes(userRole) ? 'ALL' : '');
      if (!userRole || !storeCode) {
        return { success: false, message: "Tài khoản chưa được cấu hình vai trò hoặc chi nhánh." };
      }
      var activationDeviceId = quickappActivationNormalizeDeviceId_(deviceId);
      const loginStore = quickappActivationLoginStore_(activationDeviceId, tenantId);
      if (loginStore === null) {
        return { success: false, code: 'ACTIVATION_REQUIRED', message: "WebID chưa được kích hoạt hoặc key đã hết hạn. Vui lòng kích hoạt lại." };
      }
      if (loginStore && loginStore !== String(data[i][4]).trim().toUpperCase()) {
        return { success: false, message: 'Tài khoản không thuộc store được gán cho WebID này.' };
      }
      if (typeof quickappDeviceIsLoginAccountHidden_ === 'function' &&
          quickappDeviceIsLoginAccountHidden_(tenantId, activationDeviceId, data[i][0])) {
        return { success: false, message: 'Tài khoản này đang bị tắt hiển thị đăng nhập trên máy (WebID) này.' };
      }
      if (passwordCheck.needsUpgrade) {
        sheet.getRange(i + 1, 2).setNumberFormat('@');
        sheet.getRange(i + 1, 2).setValue(userAccessNewPasswordHash_(suppliedPassword));
      }
      if (userAccessTotpEnabled_(data[i][28])) {
        var activeSecret = loginProperties.getProperty(
          userAccessTotpPropertyKey_(USER_ACCESS_TOTP_SECRET_PREFIX_, data[i][0], tenantId)
        );
        if (!activeSecret) {
          return {
            success: false,
            code: 'TWO_FACTOR_STATE_MISMATCH',
            message: 'Tài khoản đang bật 2FA nhưng chưa có khóa Authenticator. Vui lòng liên hệ quản trị viên.'
          };
        }
        return {
          success: false,
          requiresTwoFactor: true,
          challengeId: userAccessCreateMfaChallenge_(data[i][0], activationDeviceId, tenantId),
          message: 'Nhập mã 6 số từ ứng dụng Authenticator để hoàn tất đăng nhập.'
        };
      }
      result = userAccessCompleteLogin_(data, i, activationDeviceId, loginProperties, failureKey, tenantId, true);
      break;
    }
  } finally {
    if (loginLockAcquired) {
      try { loginLock.releaseLock(); } catch (ignored) {}
    }
  }
  if (result && result.success) result.storeName = resolveStoreName(result.store, result.username);
  return result || { success: false, message: "Sai tài khoản hoặc mật khẩu!" };
}


function getUsersList(token) {
  try {
    userAccessRequireAdmin_(token);
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName("Users");
    
    if (!sheet) {
      Logger.log("Lỗi: Không tìm thấy sheet 'Users'");
      throw new Error("Không tìm thấy sheet Users.");
    }

    const data = sheet.getDataRange().getValues();
    
    // Nếu chỉ có 1 dòng tiêu đề hoặc không có dữ liệu
    if (data.length <= 1) return [];

    // Lấy cột A (Username) từ dòng thứ 2 trở đi
    // Cấu trúc mảng: [ [User, Pass, Role...], ... ]
    // r[0] là cột A
    const users = data.slice(1)
      .filter(r => {
        const status = String(r[14] || '').trim().toLowerCase();
        return !status || ['active', 'enabled', 'đang sử dụng', 'đang làm việc', '1', 'true'].includes(status);
      })
      .map(r => String(r[0] || '').trim())
      .filter(Boolean);
    
    return users;

  } catch (e) {
    Logger.log("Lỗi getUsersList: " + e.toString());
    throw e;
  }
}

function getAllUsers(token) {
  try {
    userAccessRequireAdmin_(token);
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName(USERS_SHEET_NAME);
    if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
    return sheet.getDataRange().getValues().slice(1)
      .filter(function(row) { return String(row[0] || '').trim(); })
      .map(function(row) {
        return {
          username: String(row[0] || ''),
          role: String(row[2] || ''),
          store: String(row[4] || ''),
          email: String(row[5] || ''),
          fullName: String(row[7] || row[0] || ''),
          status: String(row[14] || '')
        };
      });
  } catch (error) {
    Logger.log('getAllUsers failed: ' + String(error && error.message || error));
    throw error;
  }
}

function addNewUser(reqUser, u, p, r, token, store) {
  try {
    var actor = userAccessRequireAdmin_(token);
    var username = String(u || '').trim();
    var password = String(p || '');
    var role = String(r || '').trim().toLowerCase();
    var branch = String(store || (actor.store !== 'ALL' ? actor.store : '')).trim().toUpperCase();
    if (userAccessPasswordHasDisallowedCharacters_(password)) {
      throw new Error('INVALID_PASSWORD: Mật khẩu không được chứa các ký tự + - = / { } [ ] ( ).');
    }
    if (username.length < 2 || username.length > 80 || password.length < 6 ||
        !/^[a-z][a-z0-9_-]{1,39}$/.test(role) || !branch) {
      throw new Error('INVALID_USER: Tài khoản, vai trò, chi nhánh không hợp lệ hoặc mật khẩu dưới 6 ký tự.');
    }
    if (role === 'superadmin' && actor.role !== 'superadmin') {
      throw new Error('FORBIDDEN: Chỉ superadmin được tạo tài khoản superadmin.');
    }
    if (role === 'admin' && !['admin', 'superadmin'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Chỉ quản trị viên được tạo tài khoản quản trị.');
    }
    var allowed = purchaseKnownWarehouses_();
    if (branch !== 'ALL' && allowed.indexOf(branch) === -1) {
      throw new Error('INVALID_BRANCH: Chi nhánh không tồn tại trong Config_Warehouse.');
    }
    if (branch === 'ALL' && !['admin', 'superadmin'].includes(role)) {
      throw new Error('INVALID_BRANCH: Chỉ tài khoản quản trị mới được gán ALL.');
    }
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('USER_ACCOUNTS', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var sheet = ss.getSheetByName(USERS_SHEET_NAME);
      if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
      var data = sheet.getDataRange().getValues();
      if (data.slice(1).some(function(row) { return String(row[0] || '').trim().toLowerCase() === username.toLowerCase(); })) {
        throw new Error('USER_EXISTS: Tài khoản đã tồn tại.');
      }
      var passwordChangeColumn = userAccessPasswordChangeColumn_(sheet, true);
      var row = Array(Math.max(sheet.getLastColumn(), 37, passwordChangeColumn + 1)).fill('');
      row[0] = username;
      row[1] = userAccessNewPasswordHash_(password);
      row[2] = role;
      row[3] = new Date();
      row[4] = branch;
      row[6] = username;
      row[7] = username;
      row[13] = 'Đang làm việc';
      row[14] = 'Đang sử dụng';
      row[36] = branch;
      row[passwordChangeColumn] = true;
      sheet.appendRow(row);
      return { success: true, message: 'Đã tạo tài khoản.' };
    });
  } catch (error) {
    return { success: false, message: String(error.message || error) };
  }
}

function updateUser(u, p, r, token, store, status) {
  try {
    var actor = userAccessRequireAdmin_(token);
    var target = String(u || '').trim();
    if (status !== undefined && status !== null &&
        target.toLowerCase() === actor.username.toLowerCase() && !status) {
      throw new Error('INVALID_STATUS: Không thể tự khóa tài khoản đang sử dụng.');
    }
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('USER_ACCOUNTS', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var sheet = ss.getSheetByName(USERS_SHEET_NAME);
      if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
      var passwordChangeColumn = userAccessPasswordChangeColumn_(sheet, p !== undefined && p !== null && p !== '');
      var rows = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim().toLowerCase() !== target.toLowerCase()) continue;
        var currentRole = String(rows[i][2] || '').toLowerCase();
        var nextRole = r ? String(r).trim().toLowerCase() : currentRole;
        var nextStore = store ? String(store).trim().toUpperCase() : String(rows[i][4] || '').trim().toUpperCase();
        if (!/^[a-z][a-z0-9_-]{1,39}$/.test(nextRole) ||
            (nextStore !== 'ALL' && purchaseKnownWarehouses_().indexOf(nextStore) === -1)) {
          throw new Error('INVALID_USER: Vai trò hoặc chi nhánh không hợp lệ.');
        }
        if (nextRole === 'superadmin' && actor.role !== 'superadmin') {
          throw new Error('FORBIDDEN: Chỉ superadmin được gán vai trò superadmin.');
        }
        if (nextRole === 'admin' && !['admin', 'superadmin'].includes(actor.role)) {
          throw new Error('FORBIDDEN: Chỉ quản trị viên được gán vai trò quản trị.');
        }
        if (nextStore === 'ALL' && !['admin', 'superadmin'].includes(nextRole)) {
          throw new Error('INVALID_BRANCH: Chỉ tài khoản quản trị mới được gán ALL.');
        }
        if (p) {
          if (String(p).length < 6) throw new Error('INVALID_PASSWORD: Mật khẩu phải có ít nhất 6 ký tự.');
          if (userAccessPasswordHasDisallowedCharacters_(p)) {
            throw new Error('INVALID_PASSWORD: Mật khẩu không được chứa các ký tự + - = / { } [ ] ( ).');
          }
          sheet.getRange(i + 1, 2).setNumberFormat('@');
          sheet.getRange(i + 1, 2).setValue(userAccessNewPasswordHash_(String(p)));
          if (passwordChangeColumn >= 0) sheet.getRange(i + 1, passwordChangeColumn + 1).setValue(true);
        }
        sheet.getRange(i + 1, 3).setValue(nextRole);
        sheet.getRange(i + 1, 5).setValue(nextStore);
        sheet.getRange(i + 1, 37).setValue(nextStore);
        if (status !== undefined && status !== null) {
          sheet.getRange(i + 1, 15).setValue(status ? 'Đang sử dụng' : 'Đã khóa');
        }
        return { success: true, message: 'Đã cập nhật tài khoản.' };
      }
      throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
    });
  } catch (error) {
    return { success: false, message: String(error.message || error) };
  }
}

function deleteUser(u, token) {
  try {
    var actor = userAccessRequireAdmin_(token);
    if (String(u || '').trim().toLowerCase() === actor.username.toLowerCase()) {
      throw new Error('INVALID_STATUS: Không thể tự khóa tài khoản đang sử dụng.');
    }
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('USER_ACCOUNTS', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var sheet = ss.getSheetByName(USERS_SHEET_NAME);
      if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
      var rows = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim().toLowerCase() === String(u || '').trim().toLowerCase()) {
          sheet.getRange(i + 1, 15).setValue('Đã khóa');
          return { success: true, message: 'Đã khóa tài khoản; lịch sử được giữ nguyên.' };
        }
      }
      throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
    });
  } catch (error) {
    return { success: false, message: String(error.message || error) };
  }
}

function changePassword(u, oldP, newP, token) {
  try {
    var resolved = getPurchaseActor_(token, null, { allowMustChangePassword: true });
    if (resolved.error) throw resolved.error;
    if (String(u || '').trim().toLowerCase() !== resolved.actor.username.toLowerCase()) {
      throw new Error('FORBIDDEN: Chỉ được đổi mật khẩu của phiên hiện tại.');
    }
    if (String(newP || '').length < 6) {
      throw new Error('INVALID_PASSWORD: Mật khẩu mới phải có ít nhất 6 ký tự.');
    }
    if (userAccessPasswordHasDisallowedCharacters_(newP)) {
      throw new Error('INVALID_PASSWORD: Mật khẩu không được chứa các ký tự + - = / { } [ ] ( ).');
    }
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('USER_ACCOUNTS', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var sheet = ss.getSheetByName(USERS_SHEET_NAME);
      if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
      var passwordChangeColumn = userAccessPasswordChangeColumn_(sheet, true);
      var rows = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim().toLowerCase() !== resolved.actor.username.toLowerCase()) continue;
        if (!userAccessVerifyPassword_(rows[i][1], String(oldP || '')).valid) {
          throw new Error('INVALID_PASSWORD: Mật khẩu hiện tại không đúng.');
        }
        sheet.getRange(i + 1, 2).setNumberFormat('@');
        sheet.getRange(i + 1, 2).setValue(userAccessNewPasswordHash_(String(newP)));
        sheet.getRange(i + 1, passwordChangeColumn + 1).setValue(false);
        return { success: true, message: 'Đã đổi mật khẩu.' };
      }
      throw new Error('USER_NOT_FOUND: Không tìm thấy tài khoản.');
    });
  } catch (error) {
    return { success: false, message: String(error.message || error) };
  }
}

/* ==========================================================================
   MODULE QUẢN LÝ NHÂN VIÊN & PHÂN QUYỀN ERP (EMPLOYEES & RBAC)
   ========================================================================== */

const EMPLOYEE_COLUMNS = [
  "Username", "Password", "Role", "CreatedDate", "Store", "Email",
  "EmpId", "FullName", "Phone", "Department", "Title", "Category",
  "Manager", "WorkStatus", "AccountStatus", "Address", "StartDate",
  "BirthDate", "IdCard", "Gender", "Ethnicity", "BankAccount",
  "BankName", "TaxCode", "Dependents", "BaseSalary", "Allowance",
  "ApprovalLimit", "TwoFactor",   "OvertimeCalc", "Avatar",
  "WorkingDays", "SalesCommission", "KpiBonus", "OtSalary", "Penalty", "AllowedStores",
  "MustChangePassword"
];

function initOrUpgradeUsersSheet_() {
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users; không tự tạo hoặc nạp tài khoản mẫu.');
  return sheet;
}

function employeeObjectToRow_(emp) {
  return [
    emp.username || emp.empId || "",
    emp.password || "",
    emp.role || "staff",
    emp.createdDate || new Date(),
    emp.store || "",
    emp.email || "",
    emp.empId || emp.username || "",
    emp.fullName || emp.username || "",
    emp.phone || "",
    emp.department || "",
    emp.title || "",
    emp.category || "",
    emp.manager || "",
    emp.workStatus || "",
    emp.accountStatus || "",
    emp.address || "",
    emp.startDate || "",
    emp.birthDate || "",
    emp.idCard || "",
    emp.gender || "",
    emp.ethnicity || "",
    emp.bankAccount || "",
    emp.bankName || "",
    emp.taxCode || "",
    emp.dependents === undefined || emp.dependents === '' ? '' : Number(emp.dependents),
    emp.baseSalary === undefined || emp.baseSalary === '' ? '' : Number(emp.baseSalary),
    emp.allowance === undefined || emp.allowance === '' ? '' : Number(emp.allowance),
    Number(emp.approvalLimit) || 0,
    emp.twoFactor || "",
    emp.overtimeCalc || "",
    emp.avatar || "",
    emp.workingDays === undefined || emp.workingDays === '' ? '' : Number(emp.workingDays),
    Number(emp.salesCommission) || 0,
    Number(emp.kpiBonus) || 0,
    Number(emp.otSalary) || 0,
    Number(emp.penalty) || 0,
    emp.allowedStores || emp.store || ""
  ];
}

function rowToEmployeeObject_(row) {
  const username = String(row[0] || "").trim();
  const empId = String(row[6] || "").trim() || username;
  const fullName = String(row[7] || "").trim() || username;
  return {
    username: username,
    role: String(row[2] || "").toLowerCase(),
    createdDate: row[3] ? String(row[3]) : "",
    store: String(row[4] || ""),
    email: String(row[5] || ""),
    empId: empId,
    fullName: fullName,
    phone: String(row[8] || ""),
    department: String(row[9] || ""),
    title: String(row[10] || ""),
    category: String(row[11] || ""),
    manager: String(row[12] || ""),
    workStatus: String(row[13] || ""),
    accountStatus: String(row[14] || ""),
    address: String(row[15] || ""),
    startDate: row[16] ? String(row[16]) : "",
    birthDate: row[17] ? String(row[17]) : "",
    idCard: String(row[18] || ""),
    gender: String(row[19] || ""),
    ethnicity: String(row[20] || ""),
    bankAccount: String(row[21] || ""),
    bankName: String(row[22] || ""),
    taxCode: String(row[23] || ""),
    dependents: Number(row[24]) || 0,
    baseSalary: Number(row[25]) || 0,
    allowance: Number(row[26]) || 0,
    approvalLimit: Number(row[27]) || 0,
    twoFactor: String(row[28] || ""),
    overtimeCalc: String(row[29] || ""),
    avatar: String(row[30] || ""),
    workingDays: Number(row[31]) || 0,
    salesCommission: Number(row[32]) || 0,
    kpiBonus: Number(row[33]) || 0,
    otSalary: Number(row[34]) || 0,
    penalty: Number(row[35]) || 0,
    allowedStores: String(row[36] || "")
  };
}

function employeeStoreIsInActorScope_(store, actor) {
  var storeCode = String(store || '').trim().toUpperCase();
  return !!storeCode && (actor.isGlobal ||
    (storeCode !== 'ALL' && actor.allowedStores.indexOf(storeCode) !== -1));
}

function getEmployeesFullData(token) {
  try {
    const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();
    const employees = [];
    let maxNvNum = 0;

    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r[0] && !r[6]) continue;
      const emp = rowToEmployeeObject_(r);
      const m = emp.empId.match(/^NV(\d+)$/i);
      if (m && m[1]) maxNvNum = Math.max(maxNvNum, parseInt(m[1], 10));
      if (!employeeStoreIsInActorScope_(emp.store, actor)) continue;
      employees.push(emp);
    }

    const nextEmpNum = maxNvNum + 1;
    const nextEmpId = "NV" + String(nextEmpNum).padStart(6, "0");

    const total = employees.length;
    const active = employees.filter(function(e) { 
      return e.accountStatus === "Đang sử dụng" && e.workStatus !== "Nghỉ việc"; 
    }).length;
    const executiveAccounting = employees.filter(function(e) { 
      return e.role === "admin" || e.department === "Ban Giám Đốc" || e.department.toLowerCase().indexOf("kế toán") !== -1; 
    }).length;
    const warehousePos = employees.filter(function(e) { 
      return e.role === "staff" || e.department.indexOf("POS") !== -1 || e.department.indexOf("Kho") !== -1; 
    }).length;
    const suspended = employees.filter(function(e) { 
      return e.accountStatus === "Tạm khóa" || e.workStatus === "Nghỉ việc"; 
    }).length;

    // Load dynamic store list from Config_Warehouse & StoreConfigs
    const allStores = getStoreListFromConfig_();
    if (!allStores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không tải được Config_Warehouse.');
    const storeList = actor.isGlobal ? allStores : allStores.filter(function(store) {
      return actor.allowedStores.indexOf(String(store.code || '').toUpperCase()) !== -1;
    });

    // Build real manager list
    const managers = employees
      .filter(function(e) { return e.role === "admin" || e.role === "manager"; })
      .map(function(e) {
        return {
          username: e.username,
          empId: e.empId,
          fullName: e.fullName,
          title: e.title,
          department: e.department
        };
      });

    const standardDepts = [
      "Ban Giám Đốc",
      "Phòng Kinh Doanh",
      "Phòng Kế Toán",
      "Phòng Kỹ Thuật",
      "Quầy Bán Lẻ POS",
      "Kho Vận & Điều Phối",
      "F&B Lounge & Bakery",
      "Hành chính - Nhân sự"
    ];

    return {
      success: true,
      employees: employees,
      kpis: {
        total: total,
        active: active,
        executiveAccounting: executiveAccounting,
        warehousePos: warehousePos,
        suspended: suspended
      },
      stores: storeList,
      managers: managers,
      departments: standardDepts,
      nextEmpId: nextEmpId
    };
  } catch (err) {
    Logger.log("getEmployeesFullData error: " + err);
    return { 
      success: false, 
      message: err.toString(), 
      employees: [], 
      kpis: { total: 0, active: 0, executiveAccounting: 0, warehousePos: 0, suspended: 0 }, 
      stores: [],
      managers: [],
      departments: [],
      nextEmpId: ""
    };
  }
}

function syncStandardEmployeeConfigToSheet(token) {
  try {
    userAccessRequireAdmin_(token);
    var ss = getPurchaseSpreadsheet_();
    var initialized = [];

    // 1. Standardize / ensure ERP_SCHEMAS_REGISTRY_
    if (typeof ERP_SCHEMAS_REGISTRY_ !== 'undefined') {
      Object.keys(ERP_SCHEMAS_REGISTRY_).forEach(function(key) {
        var def = ERP_SCHEMAS_REGISTRY_[key];
        var sheet = ss.getSheetByName(def.sheetName);
        if (!sheet) {
          sheet = ss.insertSheet(def.sheetName);
          sheet.appendRow(def.headers);
          if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
          initialized.push(def.sheetName);
        } else if (sheet.getLastRow() === 0) {
          sheet.appendRow(def.headers);
          if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
          initialized.push(def.sheetName);
        }
      });
    }

    // 2. Ensure Users sheet
    initOrUpgradeUsersSheet_();
    initialized.push(USERS_SHEET_NAME);

    // 3. Ensure List sheet (Time Shift & Shift)
    employeeEnsureShiftCatalogSheet_();
    initialized.push('List');

    // 4. Ensure Roster sheet
    employeeEnsureRosterSheet_();
    initialized.push('Roster');

    // 5. Ensure Festive Contracts & Appendices sheets
    festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
    festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
    initialized.push(FESTIVE_CONTRACTS_SHEET_NAME);
    initialized.push(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME);

    return {
      success: true,
      message: "Đã chuẩn hóa toàn bộ CSDL và cấu trúc Sheet theo đúng chuẩn nghiệp vụ (" + initialized.join(', ') + ").",
      initialized: initialized
    };
  } catch (error) {
    Logger.log('syncStandardEmployeeConfigToSheet error: ' + error);
    return {
      success: false,
      message: "Lỗi chuẩn hóa CSDL: " + (error && error.message || error)
    };
  }
}

function employeeEnsureShiftCatalogSheet_() {
  var ss = getPurchaseSpreadsheet_();
  var sheet = ss.getSheetByName('List');
  var defaultShifts = [
    ['06:00 - 14:00', 'CA1'],
    ['14:00 - 22:00', 'CA2'],
    ['08:00 - 17:00', 'HC'],
    ['22:00 - 06:00', 'CA3'],
    ['OFF', 'OFF'],
    ['AL', 'AL'],
    ['PH', 'PH'],
    ['CD', 'CD'],
    ['UP', 'UP']
  ];
  if (!sheet) {
    sheet = ss.insertSheet('List');
  }
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 2) {
    sheet.getRange(1, 1, 1, 2).setValues([['Time Shift', 'Shift']]);
    sheet.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#1e293b').setFontColor('#ffffff');
    sheet.getRange(2, 1, defaultShifts.length, 2).setValues(defaultShifts);
    return sheet;
  }
  var headerSearchRows = Math.min(lastRow, 20);
  var headerRows = sheet.getRange(1, 1, headerSearchRows, lastCol).getDisplayValues();
  var found = false;
  for (var r = 0; r < headerRows.length; r++) {
    var hasTime = false, hasCode = false;
    for (var c = 0; c < headerRows[r].length; c++) {
      var val = String(headerRows[r][c] || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (val === 'time shift') hasTime = true;
      if (val === 'shift') hasCode = true;
    }
    if (hasTime && hasCode) {
      found = true;
      break;
    }
  }
  if (!found) {
    var nextCol = lastCol + 1;
    sheet.getRange(1, nextCol, 1, 2).setValues([['Time Shift', 'Shift']]);
    sheet.getRange(1, nextCol, 1, 2).setFontWeight('bold').setBackground('#1e293b').setFontColor('#ffffff');
    sheet.getRange(2, nextCol, defaultShifts.length, 2).setValues(defaultShifts);
  }
  return sheet;
}

function employeeEnsureRosterSheet_() {
  var ss = getPurchaseSpreadsheet_();
  var sheet = ss.getSheetByName('Roster');
  if (!sheet) {
    sheet = ss.insertSheet('Roster');
  }
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow >= 1 && lastCol >= 9) {
    return sheet;
  }

  var now = new Date();
  var year = now.getFullYear();
  var month = now.getMonth();
  var startDate = new Date(year, month, 1);
  var dayOfWeek = startDate.getDay();
  var diffToMonday = (dayOfWeek + 6) % 7;
  startDate.setDate(startDate.getDate() - diffToMonday);

  var dateHeaders = [];
  var dateKeys = [];
  for (var i = 0; i < 42; i++) {
    var d = new Date(startDate.getTime());
    d.setDate(d.getDate() + i);
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dt = String(d.getDate()).padStart(2, '0');
    var key = y + '-' + m + '-' + dt;
    dateKeys.push(key);
    dateHeaders.push(key);
  }

  var headerRow = ['Mã NV', 'Họ và Tên'].concat(dateHeaders);
  if (typeof sheet.clear === 'function') sheet.clear();
  sheet.getRange(1, 1, 1, headerRow.length).setValues([headerRow]);
  try {
    sheet.getRange(1, 1, 1, headerRow.length).setFontWeight('bold').setBackground('#0f172a').setFontColor('#ffffff');
  } catch (e) {}

  var userRows = [];
  try {
    var userSheet = initOrUpgradeUsersSheet_();
    var uData = userSheet.getDataRange().getValues();
    for (var u = 1; u < uData.length; u++) {
      var empId = String(uData[u][1] || '').trim();
      var fullName = String(uData[u][2] || uData[u][0] || '').trim();
      var status = String(uData[u][6] || 'Active').trim().toLowerCase();
      if (empId && status !== 'disabled' && status !== 'inactive') {
        var row = [empId, fullName];
        for (var k = 0; k < dateHeaders.length; k++) {
          var cd = new Date(dateKeys[k] + 'T00:00:00');
          var dow = cd.getDay();
          row.push((dow === 0 || dow === 6) ? 'OFF' : 'CA1');
        }
        userRows.push(row);
      }
    }
  } catch (err) {
    Logger.log('Could not read users for roster: ' + err);
  }

  if (userRows.length > 0) {
    sheet.getRange(2, 1, userRows.length, headerRow.length).setValues(userRows);
  }
  return sheet;
}

function employeeShiftDateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) {
      return Utilities.formatDate(value, getSystemTimeZone_(), 'yyyy-MM-dd');
    }
    return [
      value.getFullYear(),
      String(value.getMonth() + 1).padStart(2, '0'),
      String(value.getDate()).padStart(2, '0')
    ].join('-');
  }
  var text = String(value || '').trim();
  var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    var isoDate = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (isoDate.getUTCFullYear() !== Number(iso[1]) || isoDate.getUTCMonth() !== Number(iso[2]) - 1 ||
        isoDate.getUTCDate() !== Number(iso[3])) return '';
    return iso[1] + '-' + String(iso[2]).padStart(2, '0') + '-' + String(iso[3]).padStart(2, '0');
  }
  var dmy = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
  if (dmy) {
    var dmyDate = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    if (dmyDate.getUTCFullYear() !== Number(dmy[3]) || dmyDate.getUTCMonth() !== Number(dmy[2]) - 1 ||
        dmyDate.getUTCDate() !== Number(dmy[1])) return '';
    return dmy[3] + '-' + String(dmy[2]).padStart(2, '0') + '-' + String(dmy[1]).padStart(2, '0');
  }
  return '';
}

function employeeShiftCatalog_() {
  var spreadsheet = getPurchaseSpreadsheet_();
  var sheetName = 'Data Roster';
  var sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    sheetName = 'List';
    sheet = spreadsheet.getSheetByName(sheetName);
  }
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 2) {
    throw new Error('SCHEMA_MISMATCH:Không tìm thấy danh mục Time Shift/Shift trong sheet Data Roster (hoặc List cũ).');
  }
  var lastRow = sheet.getLastRow(), lastColumn = sheet.getLastColumn();
  var headerSearchRows = Math.min(lastRow, 20);
  var headerRows = sheet.getRange(1, 1, headerSearchRows, lastColumn).getDisplayValues();
  var headerMatches = [];
  headerRows.forEach(function(row, rowIndex) {
    var headers = row.map(function(value) {
      return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    });
    var timeIndexes = [];
    var codeIndexes = [];
    headers.forEach(function(value, columnIndex) {
      if (value === 'time shift') timeIndexes.push(columnIndex);
      if (value === 'shift') codeIndexes.push(columnIndex);
    });
    if (timeIndexes.length === 1 && codeIndexes.length === 1) {
      headerMatches.push({
        row: rowIndex,
        timeIndex: timeIndexes[0],
        codeIndex: codeIndexes[0]
      });
    }
  });
  if (headerMatches.length !== 1) {
    throw new Error('SCHEMA_MISMATCH:Sheet ' + sheetName + ' cần có tiêu đề Time Shift và Shift.');
  }

  var header = headerMatches[0];
  if (header.row + 1 >= lastRow) {
    throw new Error('SCHEMA_MISMATCH:Sheet ' + sheetName + ' chưa có ca làm việc nào.');
  }
  var values = sheet.getRange(header.row + 2, 1, lastRow - header.row - 1, lastColumn).getDisplayValues();
  var seen = Object.create(null);
  var catalog = [];
  values.forEach(function(row, index) {
    var timeShift = String(row[header.timeIndex] || '').trim();
    var shiftCode = String(row[header.codeIndex] || '').trim();
    if (!timeShift && !shiftCode) return;
    if (!timeShift || !shiftCode || !/^[A-Za-z0-9_-]+$/.test(shiftCode)) {
      throw new Error('SCHEMA_MISMATCH:Giá trị Time Shift/Shift không hợp lệ tại ' + sheetName + ' dòng ' + (header.row + index + 2) + '.');
    }
    var key = timeShift.toUpperCase().replace(/\s+/g, '');
    var timeMatch = timeShift.match(/^(\d{1,2})\s*[.:]\s*(\d{1,2})\s*-\s*(\d{1,2})\s*[.:]\s*(\d{1,2})$/);
    var hours = 0;
    if (timeMatch) {
      var startHour = Number(timeMatch[1]), startMinute = Number(timeMatch[2]);
      var endHour = Number(timeMatch[3]), endMinute = Number(timeMatch[4]);
      if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) {
        throw new Error('SCHEMA_MISMATCH:Khung giờ không hợp lệ tại ' + sheetName + ' dòng ' + (header.row + index + 2) + '.');
      }
      var start = startHour * 60 + startMinute;
      var end = endHour * 60 + endMinute;
      hours = (end - start + 1440) % 1440 / 60;
      if (hours === 0) throw new Error('SCHEMA_MISMATCH:Ca có thời lượng bằng 0 tại ' + sheetName + ' dòng ' + (header.row + index + 2) + '.');
    } else if (!/^(OFF|AL|PH|CD|UP)$/i.test(timeShift)) {
      throw new Error('SCHEMA_MISMATCH:Time Shift "' + timeShift + '" không đúng định dạng tại ' + sheetName + ' dòng ' + (header.row + index + 2) + '.');
    }
    if (seen[key]) {
      throw new Error('SCHEMA_MISMATCH:Time Shift bị trùng trong ' + sheetName + ': ' + timeShift + '.');
    }
    seen[key] = true;
    catalog.push({
      value: timeShift,
      shiftCode: shiftCode,
      hours: hours,
      isOff: hours === 0
    });
  });
  if (!catalog.length) throw new Error('SCHEMA_MISMATCH:Sheet ' + sheetName + ' không có ca làm việc hợp lệ.');
  return catalog;
}

function employeeShiftRosterLayout_() {
  var sheet = getPurchaseSpreadsheet_().getSheetByName('Roster');
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 9) {
    sheet = employeeEnsureRosterSheet_();
  }
  var lastRow = sheet.getLastRow(), lastColumn = sheet.getLastColumn();
  if (lastRow < 1 || lastColumn < 9) {
    sheet = employeeEnsureRosterSheet_();
    lastRow = sheet.getLastRow();
    lastColumn = sheet.getLastColumn();
  }
  var rows = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  var best = null;
  var hasReferenceError = false;
  for (var r = 0; r < Math.min(rows.length, 30); r++) {
    var dateColumns = Object.create(null);
    var duplicateDate = false;
    for (var c = 2; c < lastColumn; c++) {
      if (/^#REF!?$/i.test(String(rows[r][c] || '').trim())) hasReferenceError = true;
      var key = employeeShiftDateKey_(rows[r][c]);
      if (key) {
        if (dateColumns[key] !== undefined) duplicateDate = true;
        dateColumns[key] = c;
      }
    }
    var count = Object.keys(dateColumns).length;
    if (count >= 7 && (!best || count > best.dateCount)) {
      best = { headerRow: r, dateColumns: dateColumns, dateCount: count, duplicateDate: duplicateDate };
    }
  }
  if (!best) {
    if (hasReferenceError) {
      throw new Error('SCHEMA_MISMATCH:Tiêu đề ngày trong Roster đang có lỗi #REF!; cần khôi phục công thức ngày trước khi tải lịch.');
    }
    throw new Error('SCHEMA_MISMATCH:Không tìm thấy hàng ngày hợp lệ (cần ít nhất 7 ngày dạng ngày thật hoặc dd/MM/yyyy) trong Roster.');
  }
  if (best.duplicateDate) throw new Error('SCHEMA_MISMATCH:Hàng tiêu đề ngày Roster có ngày bị lặp.');

  var employeeRows = [];
  var seenEmployees = Object.create(null);
  for (var i = best.headerRow + 1; i < rows.length; i++) {
    var id = String(rows[i][0] || '').trim();
    if (/^[A-Za-z]{1,5}\d{4,}$/.test(id)) {
      var idKey = id.toUpperCase();
      if (seenEmployees[idKey]) throw new Error('SCHEMA_MISMATCH:Mã nhân viên ' + id + ' bị lặp trong Roster.');
      seenEmployees[idKey] = true;
      employeeRows.push({
        rowNumber: i + 1,
        employeeId: id,
        fullName: String(rows[i][1] || '').trim() || id,
        values: rows[i]
      });
    }
  }
  return { sheet: sheet, rows: rows, headerRow: best.headerRow, dateColumns: best.dateColumns, employees: employeeRows };
}

function employeeShiftUserMap_(actor) {
  var users = initOrUpgradeUsersSheet_().getDataRange().getValues();
  var byId = Object.create(null);
  for (var i = 1; i < users.length; i++) {
    var row = users[i];
    var username = String(row[0] || '').trim();
    var empId = String(row[6] || '').trim() || username;
    var store = String(row[4] || '').trim();
    if (!username || !employeeStoreIsInActorScope_(store, actor)) continue;
    var employee = {
      username: username,
      empId: empId,
      fullName: String(row[7] || '').trim() || username,
      title: String(row[10] || '').trim(),
      store: store,
      allowedStores: String(row[36] || row[4] || '').trim()
    };
    var key = empId.toUpperCase();
    if (byId[key] && byId[key].username !== username) {
      throw new Error('SCHEMA_MISMATCH:Mã nhân viên ' + empId + ' bị trùng trong Users.');
    }
    byId[key] = employee;
  }
  return { byId: byId };
}

function employeeShiftWeekStart_(value) {
  var key = employeeShiftDateKey_(value);
  if (!key || key !== String(value || '').trim()) {
    throw new Error('VALIDATION_ERROR:Ngày bắt đầu tuần phải có định dạng yyyy-MM-dd.');
  }
  var date = new Date(key + 'T12:00:00Z');
  if (isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key || date.getUTCDay() !== 1) {
    throw new Error('VALIDATION_ERROR:Ngày bắt đầu lịch phải là thứ Hai.');
  }
  return key;
}

function employeeShiftScheduleData_(actor, weekStart) {
  var catalog = employeeShiftCatalog_();
  var layout = employeeShiftRosterLayout_();
  var users = employeeShiftUserMap_(actor);
  var weekDates = [];
  var dateColumns = [];
  for (var d = 0; d < 7; d++) {
    var date = new Date(weekStart + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + d);
    var key = date.toISOString().slice(0, 10);
    weekDates.push(key);
    if (layout.dateColumns[key] !== undefined) dateColumns.push({ key: key, column: layout.dateColumns[key] });
  }
  var catalogByTime = Object.create(null);
  var catalogByCode = Object.create(null);
  catalog.forEach(function(item) {
    catalogByTime[item.value.toUpperCase().replace(/\s+/g, '')] = item.value;
    var codeKey = item.shiftCode.toUpperCase();
    catalogByCode[codeKey] = catalogByCode[codeKey] === undefined ? item.value : null;
  });
  var employees = layout.employees.map(function(row) {
    var user = users.byId[row.employeeId.toUpperCase()];
    if (!user && !actor.isGlobal) return null;
    return {
      employeeId: row.employeeId,
      username: user ? user.username : '',
      fullName: user ? user.fullName : row.fullName,
      title: user ? user.title : '',
      store: user ? user.store : '',
      allowedStores: user ? user.allowedStores : '',
      shifts: dateColumns.reduce(function(result, dateColumn) {
        var value = String(row.values[dateColumn.column] || '').trim();
        var normalized = value.toUpperCase().replace(/\s+/g, '');
        result[dateColumn.key] = catalogByTime[normalized] ||
          (catalogByCode[normalized] ? catalogByCode[normalized] : value);
        return result;
      }, {})
    };
  }).filter(Boolean);
  var accessibleStores = getStoreListFromConfig_();
  if (!accessibleStores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE:Không tải được Config_Warehouse.');
  accessibleStores = accessibleStores.filter(function(store) {
    return employeeStoreIsInActorScope_(store.code, actor);
  });
  return {
    weekStart: weekStart,
    dates: weekDates,
    dateColumns: dateColumns,
    catalog: catalog,
    stores: accessibleStores,
    defaultStore: actor.isGlobal ? '' : actor.store,
    employees: employees
  };
}

function getEmployeeShiftSchedule(token, weekStart) {
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    return purchaseResult_(true, 'OK', 'Đã tải lịch phân ca từ Roster.', employeeShiftScheduleData_(actor, employeeShiftWeekStart_(weekStart)));
  } catch (error) {
    Logger.log('getEmployeeShiftSchedule error: ' + error);
    return error && error.success === false ? error : purchaseResult_(false, 'SHIFT_SCHEDULE_ERROR', String(error.message || error));
  }
}

function saveEmployeeShiftSchedule(token, changes) {
  var lock = null;
  var writesCompleted = 0;
  var writeCount = 0;
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    if (!Array.isArray(changes) || changes.length > 2000) {
      throw new Error('VALIDATION_ERROR:Danh sách thay đổi lịch không hợp lệ.');
    }
    if (!changes.length) return purchaseResult_(true, 'OK', 'Không có thay đổi cần lưu.', { saved: 0 });
    lock = LockService.getScriptLock();
    lock.waitLock(30000);

    var keys = Object.create(null);
    var weeks = Object.create(null);
    changes.forEach(function(change) {
      if (!change || !/^[A-Za-z]{1,5}\d{4,}$/.test(String(change.employeeId || ''))) {
        throw new Error('VALIDATION_ERROR:Mã nhân viên trong lịch không hợp lệ.');
      }
      var dateKey = employeeShiftDateKey_(change.date);
      if (!dateKey || dateKey !== String(change.date || '')) throw new Error('VALIDATION_ERROR:Ngày sửa lịch không hợp lệ.');
      var date = new Date(dateKey + 'T12:00:00Z');
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      weeks[date.toISOString().slice(0, 10)] = true;
      var cellKey = String(change.employeeId).toUpperCase() + '|' + dateKey;
      if (keys[cellKey]) throw new Error('VALIDATION_ERROR:Một ô lịch bị gửi lặp trong cùng lần lưu.');
      keys[cellKey] = true;
    });
    if (Object.keys(weeks).length !== 1) throw new Error('VALIDATION_ERROR:Mỗi lần lưu chỉ được chứa một tuần lịch.');

    var catalog = employeeShiftCatalog_();
    var catalogValues = Object.create(null);
    catalog.forEach(function(item) { catalogValues[item.value.toUpperCase().replace(/\s+/g, '')] = item.value; });
    var layout = employeeShiftRosterLayout_();
    var users = employeeShiftUserMap_(actor);
    var employeesById = Object.create(null);
    layout.employees.forEach(function(employee) { employeesById[employee.employeeId.toUpperCase()] = employee; });
    var writes = changes.map(function(change) {
      var employeeId = String(change.employeeId).toUpperCase();
      var employee = employeesById[employeeId];
      var user = users.byId[employeeId];
      if (!employee || (!user && !actor.isGlobal)) throw new Error('FORBIDDEN:Không có quyền sửa lịch của nhân viên ' + change.employeeId + '.');
      var column = layout.dateColumns[String(change.date)];
      if (column === undefined) throw new Error('SCHEMA_MISMATCH:Không tìm thấy cột ngày ' + change.date + ' trong Roster.');
      var timeShift = String(change.timeShift || '').trim();
      var value = '';
      if (timeShift) {
        var catalogKey = timeShift.toUpperCase().replace(/\s+/g, '');
        if (!catalogValues[catalogKey]) throw new Error('VALIDATION_ERROR:Ca "' + timeShift + '" không có trong danh mục ca.');
        value = catalogValues[catalogKey];
      }
      return { row: employee.rowNumber, column: column + 1, value: value };
    });

    writeCount = writes.length;
    writes.forEach(function(write) {
      layout.sheet.getRange(write.row, write.column).setValue(write.value);
      writesCompleted++;
    });
    SpreadsheetApp.flush();
    return purchaseResult_(true, 'OK', 'Đã lưu lịch phân ca vào Roster.', { saved: writes.length });
  } catch (error) {
    Logger.log('saveEmployeeShiftSchedule error: ' + error);
    if (writesCompleted > 0) {
      var writeCode = writesCompleted < writeCount ? 'PARTIAL_WRITE' : 'WRITE_CONFIRMATION_FAILED';
      return purchaseResult_(false, writeCode, 'Đã ghi ' + writesCompleted + '/' + writeCount + ' ô trước khi phát sinh lỗi: ' + String(error.message || error));
    }
    return error && error.success === false ? error : purchaseResult_(false, 'SHIFT_SCHEDULE_ERROR', String(error.message || error));
  } finally {
    if (lock) lock.releaseLock();
  }
}

var EMPLOYEE_ATTENDANCE_SHEET_ = 'EmployeeAttendance';
var EMPLOYEE_ATTENDANCE_CONFIG_SHEET_ = 'EmployeeAttendanceConfig';
var EMPLOYEE_ATTENDANCE_LOCK_SHEET_ = 'EmployeeAttendanceLocks';
var EMPLOYEE_ATTENDANCE_HEADERS_ = [
  'EmployeeId', 'WorkDate', 'CheckIn', 'CheckOut', 'BreakMinutes',
  'SourceProfile', 'MappingVersion', 'ImportedAt', 'ImportedBy'
];
var EMPLOYEE_ATTENDANCE_CONFIG_HEADERS_ = ['ConfigKey', 'Value', 'UpdatedAt', 'UpdatedBy'];
var EMPLOYEE_ATTENDANCE_LOCK_HEADERS_ = ['Month', 'ClosedAt', 'ClosedBy'];

function employeeAttendanceEnsureSheet_(name, headers) {
  var ss = getPurchaseSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return sheet;
  }
  var row = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (!headers.every(function(header, index) { return String(row[index] || '').trim() === header; })) {
    throw new Error('SCHEMA_MISMATCH: Cấu trúc trang tính ' + name + ' không tương thích.');
  }
  return sheet;
}

function employeeAttendanceMonth_(value) {
  var month = String(value || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error('VALIDATION_ERROR: Tháng chấm công phải có định dạng YYYY-MM.');
  }
  return month;
}

function employeeAttendanceDate_(value) {
  var date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  var parsed = new Date(date + 'T12:00:00Z');
  return !isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function employeeAttendanceTimestamp_(value, workDate) {
  if (!value) return true;
  var match = String(value).match(/^(\d{4}-\d{2}-\d{2}) ([01]\d|2[0-3]):[0-5]\d$/);
  if (!match || !employeeAttendanceDate_(match[1])) return false;
  var next = new Date(workDate + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return match[1] === workDate || match[1] === next.toISOString().slice(0, 10);
}

function employeeAttendanceReadConfig_(sheet) {
  if (sheet.getLastRow() < 2) return null;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, EMPLOYEE_ATTENDANCE_CONFIG_HEADERS_.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '') === 'profiles') {
      try { return JSON.parse(String(values[i][1] || '')); }
      catch (error) { throw new Error('CONFIG_INVALID: Cấu hình adapter chấm công bị lỗi định dạng.'); }
    }
  }
  return null;
}

function initializeEmployeeAttendanceSheets(token) {
  try {
    var actor = userAccessRequireAdmin_(token);
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('ATTENDANCE_CONFIG', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var configSheet = employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_CONFIG_SHEET_, EMPLOYEE_ATTENDANCE_CONFIG_HEADERS_);
      employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_SHEET_, EMPLOYEE_ATTENDANCE_HEADERS_);
      employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_LOCK_SHEET_, EMPLOYEE_ATTENDANCE_LOCK_HEADERS_);
      if (!employeeAttendanceReadConfig_(configSheet)) {
        configSheet.appendRow(['profiles', JSON.stringify({
          version: 1,
          profiles: [{
            id: 'canonical-csv',
            name: 'CSV chuẩn xPods-miniERP',
            adapter: 'canonical_csv',
            enabled: true,
            delimiter: ',',
            headerRow: 1,
            dateFormat: 'yyyy-MM-dd',
            timeFormat: 'datetime',
            mapping: { employeeId: 0, workDate: 1, checkIn: 2, checkOut: 3, breakMinutes: 4 }
          }]
        }), new Date(), actor.username]);
      }
      return { success: true, message: 'Đã khởi tạo các bảng chấm công trống.' };
    });
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  }
}

function getEmployeeAttendanceConfig(token) {
  try {
    userAccessRequireAdmin_(token);
    var sheet = getPurchaseSpreadsheet_().getSheetByName(EMPLOYEE_ATTENDANCE_CONFIG_SHEET_);
    if (!sheet) return { success: true, initialized: false, config: null };
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_CONFIG_SHEET_, EMPLOYEE_ATTENDANCE_CONFIG_HEADERS_);
    return { success: true, initialized: true, config: employeeAttendanceReadConfig_(sheet) };
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  }
}

function saveEmployeeAttendanceConfig(token, input) {
  try {
    var actor = userAccessRequireAdmin_(token);
    if (!input || !Array.isArray(input.profiles) || input.profiles.length < 1 || input.profiles.length > 10) {
      throw new Error('VALIDATION_ERROR: Cần cấu hình từ 1 đến 10 hồ sơ adapter.');
    }
    var seen = Object.create(null);
    var profiles = input.profiles.map(function(profile) {
      if (!profile || !/^[a-z0-9_-]{1,40}$/.test(String(profile.id || '')) ||
          !String(profile.name || '').trim() || String(profile.name).length > 80 ||
          !['canonical_csv', 'mapped_csv'].includes(profile.adapter)) {
        throw new Error('VALIDATION_ERROR: Hồ sơ adapter không hợp lệ.');
      }
      var id = String(profile.id);
      if (seen[id]) throw new Error('VALIDATION_ERROR: Mã hồ sơ adapter bị trùng.');
      seen[id] = true;
      var delimiter = String(profile.delimiter || ',');
      if (![',', ';', '\\t'].includes(delimiter)) throw new Error('VALIDATION_ERROR: Dấu phân cách CSV không được hỗ trợ.');
      var headerRow = Number(profile.headerRow);
      if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > 20) {
        throw new Error('VALIDATION_ERROR: Dòng tiêu đề phải từ 1 đến 20.');
      }
      var mapping = profile.mapping || {};
      ['employeeId', 'workDate', 'checkIn', 'checkOut', 'breakMinutes'].forEach(function(key) {
        if (mapping[key] === undefined || mapping[key] === null ||
            !Number.isInteger(Number(mapping[key])) || Number(mapping[key]) < 0 || Number(mapping[key]) > 100) {
          throw new Error('VALIDATION_ERROR: Ánh xạ cột ' + key + ' không hợp lệ.');
        }
      });
      var mappedColumns = ['employeeId', 'workDate', 'checkIn', 'checkOut', 'breakMinutes']
        .map(function(key) { return Number(mapping[key]); });
      if (new Set(mappedColumns).size !== mappedColumns.length) {
        throw new Error('VALIDATION_ERROR: Mỗi trường phải ánh xạ sang một cột CSV riêng.');
      }
      var timezone = String(profile.timezone || getSystemTimeZone_()).trim();
      if (timezone.toUpperCase() === 'AUTO') timezone = getSystemTimeZone_();
      if (!isValidTimeZone_(timezone)) {
        throw new Error('VALIDATION_ERROR: Múi giờ hồ sơ không được hỗ trợ.');
      }
      var deviceLabel = String(profile.deviceLabel || '').trim();
      if (deviceLabel.length > 80) throw new Error('VALIDATION_ERROR: Nhãn máy/chi nhánh tối đa 80 ký tự.');
      var dateFormat = String(profile.dateFormat || 'yyyy-MM-dd');
      var timeFormat = String(profile.timeFormat || 'datetime');
      if (!['yyyy-MM-dd', 'dd/MM/yyyy'].includes(dateFormat) ||
          !['datetime', 'time'].includes(timeFormat)) {
        throw new Error('VALIDATION_ERROR: Định dạng ngày hoặc giờ không được hỗ trợ.');
      }
      if (profile.adapter === 'canonical_csv' &&
          (delimiter !== ',' || headerRow !== 1 || dateFormat !== 'yyyy-MM-dd' ||
           timeFormat !== 'datetime' || mappedColumns.some(function(column, index) { return column !== index; }))) {
        throw new Error('VALIDATION_ERROR: Adapter CSV chuẩn yêu cầu tiêu đề dòng 1, dấu phẩy và thứ tự cột chuẩn.');
      }
      return {
        id: id,
        name: String(profile.name).trim(),
        adapter: profile.adapter,
        sourceType: 'csv',
        deviceLabel: deviceLabel,
        timezone: timezone,
        dateFormat: dateFormat,
        timeFormat: timeFormat,
        enabled: profile.enabled === true,
        delimiter: delimiter,
        headerRow: headerRow,
        mapping: {
          employeeId: Number(mapping.employeeId),
          workDate: Number(mapping.workDate),
          checkIn: Number(mapping.checkIn),
          checkOut: Number(mapping.checkOut),
          breakMinutes: Number(mapping.breakMinutes)
        }
      };
    });
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('ATTENDANCE_CONFIG', { spreadsheet: ss, timeoutMs: 10000 }, function() {
      var sheet = employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_CONFIG_SHEET_, EMPLOYEE_ATTENDANCE_CONFIG_HEADERS_);
      var current = employeeAttendanceReadConfig_(sheet);
      if (!current) throw new Error('NOT_INITIALIZED: Hãy khởi tạo bảng chấm công trước.');
      var next = { version: Number(current.version || 0) + 1, profiles: profiles };
      var row = -1;
      if (sheet.getLastRow() >= 2) {
        var keys = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < keys.length; i++) if (String(keys[i][0]) === 'profiles') row = i + 2;
      }
      if (row > 0) sheet.getRange(row, 2, 1, 3).setValues([[
        JSON.stringify(next), new Date(), actor.username
      ]]);
      else sheet.appendRow(['profiles', JSON.stringify(next), new Date(), actor.username]);
      return { success: true, config: next, message: 'Đã lưu cấu hình adapter chấm công.' };
    });
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  }
}

function getEmployeeAttendanceMonth(token, requestedMonth) {
  try {
    userAccessRequireAdmin_(token);
    var month = employeeAttendanceMonth_(requestedMonth);
    var ss = getPurchaseSpreadsheet_();
    var sheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_SHEET_);
    var lockSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_LOCK_SHEET_);
    if (!sheet || !lockSheet) throw new Error('NOT_INITIALIZED: Hãy khởi tạo bảng chấm công trước.');
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_SHEET_, EMPLOYEE_ATTENDANCE_HEADERS_);
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_LOCK_SHEET_, EMPLOYEE_ATTENDANCE_LOCK_HEADERS_);
    var records = [];
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, EMPLOYEE_ATTENDANCE_HEADERS_.length).getValues().forEach(function(row) {
        if (String(row[1] || '').slice(0, 7) === month) {
          records.push({
            employeeId: String(row[0] || ''),
            workDate: String(row[1] || ''),
            checkIn: String(row[2] || ''),
            checkOut: String(row[3] || ''),
            breakMinutes: Number(row[4]) || 0,
            sourceProfile: String(row[5] || ''),
            mappingVersion: Number(row[6]) || 0
          });
        }
      });
    }
    var closed = false;
    if (lockSheet.getLastRow() > 1) {
      closed = lockSheet.getRange(2, 1, lockSheet.getLastRow() - 1, 1).getValues()
        .some(function(row) { return String(row[0]) === month; });
    }
    return { success: true, month: month, records: records, closed: closed };
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  }
}

function importEmployeeAttendance(token, requestedMonth, profileId, mappingVersion, records) {
  var lock = null;
  try {
    var actor = userAccessRequireAdmin_(token);
    var month = employeeAttendanceMonth_(requestedMonth);
    if (!Array.isArray(records) || records.length < 1 || records.length > 5000) {
      throw new Error('VALIDATION_ERROR: Tệp phải chứa từ 1 đến 5000 dòng chấm công.');
    }
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
    var ss = getPurchaseSpreadsheet_();
    var configSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_CONFIG_SHEET_);
    var attendanceSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_SHEET_);
    var lockSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_LOCK_SHEET_);
    if (!configSheet || !attendanceSheet || !lockSheet) throw new Error('NOT_INITIALIZED: Hãy khởi tạo bảng chấm công trước.');
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_SHEET_, EMPLOYEE_ATTENDANCE_HEADERS_);
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_LOCK_SHEET_, EMPLOYEE_ATTENDANCE_LOCK_HEADERS_);
    var config = employeeAttendanceReadConfig_(configSheet);
    var profile = config && config.profiles && config.profiles.find(function(item) { return item.id === profileId; });
    if (!profile || !profile.enabled || Number(mappingVersion) !== Number(config.version)) {
      throw new Error('CONFIG_CHANGED: Hồ sơ không hợp lệ hoặc đã thay đổi; tải lại cấu hình và xem trước tệp.');
    }
    var locks = lockSheet.getLastRow() > 1
      ? lockSheet.getRange(2, 1, lockSheet.getLastRow() - 1, 1).getValues()
      : [];
    if (locks.some(function(row) { return String(row[0]) === month; })) {
      throw new Error('MONTH_LOCKED: Tháng chấm công đã khóa.');
    }
    var userSheet = getPurchaseSpreadsheet_().getSheetByName(USERS_SHEET_NAME);
    if (!userSheet) throw new Error('USER_DATA_UNAVAILABLE: Không tìm thấy danh sách nhân viên.');
    var knownIds = Object.create(null);
    if (userSheet.getLastRow() > 1) {
      userSheet.getRange(2, 1, userSheet.getLastRow() - 1, Math.max(7, userSheet.getLastColumn()))
        .getValues().forEach(function(row) { if (row[6]) knownIds[String(row[6]).trim().toUpperCase()] = true; });
    }
    var errors = [];
    var seen = Object.create(null);
    var existing = Object.create(null);
    if (attendanceSheet.getLastRow() > 1) {
      attendanceSheet.getRange(2, 1, attendanceSheet.getLastRow() - 1, EMPLOYEE_ATTENDANCE_HEADERS_.length)
        .getValues().forEach(function(row) {
          existing[String(row[0]).toUpperCase() + '|' + String(row[1])] = {
            employeeId: String(row[0]), workDate: String(row[1]), checkIn: String(row[2] || ''),
            checkOut: String(row[3] || ''), breakMinutes: Number(row[4]) || 0
          };
        });
    }
    var additions = [];
    var skipped = 0;
    var conflicts = [];
    records.forEach(function(record, index) {
      var sourceRow = Number(record && record.sourceRow) || index + 1;
      var employeeId = String(record && record.employeeId || '').trim().toUpperCase();
      var workDate = String(record && record.workDate || '');
      var checkIn = String(record && record.checkIn || '');
      var checkOut = String(record && record.checkOut || '');
      var breakMinutes = record && record.breakMinutes === '' ? 0 : Number(record && record.breakMinutes);
      var key = employeeId + '|' + workDate;
      if (!employeeId || !knownIds[employeeId]) errors.push({ row: sourceRow, message: 'Không tìm thấy mã nhân viên.' });
      if (!employeeAttendanceDate_(workDate) || workDate.slice(0, 7) !== month) errors.push({ row: sourceRow, message: 'Ngày làm việc không hợp lệ hoặc ngoài tháng đang nhập.' });
      if (!employeeAttendanceTimestamp_(checkIn, workDate) || !employeeAttendanceTimestamp_(checkOut, workDate)) errors.push({ row: sourceRow, message: 'Giờ vào/ra phải theo yyyy-MM-dd HH:mm trong ngày làm việc hoặc ngày kế tiếp.' });
      if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 720) errors.push({ row: sourceRow, message: 'Thời gian nghỉ phải là số phút từ 0 đến 720.' });
      var current = { employeeId: employeeId, workDate: workDate, checkIn: checkIn, checkOut: checkOut, breakMinutes: breakMinutes };
      if (seen[key]) {
        var prior = seen[key];
        if (prior.checkIn === checkIn && prior.checkOut === checkOut && prior.breakMinutes === breakMinutes) skipped++;
        else errors.push({ row: sourceRow, message: 'Tệp có nhiều dòng xung đột cho cùng nhân viên/ngày.' });
        return;
      }
      seen[key] = current;
      if (existing[key]) {
        var old = existing[key];
        if (old.checkIn === checkIn && old.checkOut === checkOut && old.breakMinutes === breakMinutes) skipped++;
        else conflicts.push({ row: sourceRow, employeeId: employeeId, workDate: workDate });
        return;
      }
      additions.push([
        employeeId, workDate, checkIn, checkOut, breakMinutes,
        profile.id, Number(config.version), new Date(), actor.username
      ]);
    });
    if (errors.length) return { success: false, code: 'IMPORT_VALIDATION_FAILED', message: 'Tệp chưa được nhập vì có dòng không hợp lệ.', errors: errors };
    if (additions.length) {
      attendanceSheet.getRange(attendanceSheet.getLastRow() + 1, 1, additions.length, EMPLOYEE_ATTENDANCE_HEADERS_.length)
        .setValues(additions);
      SpreadsheetApp.flush();
    }
    return {
      success: true,
      imported: additions.length,
      skipped: skipped,
      conflicts: conflicts,
      message: 'Đã nhập ' + additions.length + ' dòng; bỏ qua ' + skipped + ' dòng trùng chính xác, xung đột ' + conflicts.length + ' dòng.'
    };
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

function lockEmployeeAttendanceMonth(token, requestedMonth) {
  var lock = null;
  try {
    var actor = userAccessRequireAdmin_(token);
    var month = employeeAttendanceMonth_(requestedMonth);
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
    var ss = getPurchaseSpreadsheet_();
    var attendanceSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_SHEET_);
    var lockSheet = ss.getSheetByName(EMPLOYEE_ATTENDANCE_LOCK_SHEET_);
    if (!attendanceSheet || !lockSheet) throw new Error('NOT_INITIALIZED: Hãy khởi tạo bảng chấm công trước.');
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_SHEET_, EMPLOYEE_ATTENDANCE_HEADERS_);
    employeeAttendanceEnsureSheet_(EMPLOYEE_ATTENDANCE_LOCK_SHEET_, EMPLOYEE_ATTENDANCE_LOCK_HEADERS_);
    var hasRecords = attendanceSheet.getLastRow() > 1 && attendanceSheet
      .getRange(2, 2, attendanceSheet.getLastRow() - 1, 1).getValues()
      .some(function(row) { return String(row[0] || '').slice(0, 7) === month; });
    if (!hasRecords) throw new Error('NO_ATTENDANCE_DATA: Không thể khóa tháng chưa có dữ liệu chấm công.');
    var lockedMonths = lockSheet.getLastRow() > 1
      ? lockSheet.getRange(2, 1, lockSheet.getLastRow() - 1, 1).getValues()
      : [];
    if (lockedMonths.some(function(row) { return String(row[0]) === month; })) {
      return { success: true, month: month, message: 'Tháng này đã được khóa trước đó.' };
    }
    lockSheet.appendRow([month, new Date(), actor.username]);
    SpreadsheetApp.flush();
    return { success: true, month: month, message: 'Đã khóa sổ chấm công tháng ' + month + '.' };
  } catch (error) {
    return { success: false, code: String(error.message || error).split(':')[0], message: String(error.message || error) };
  } finally {
    if (lock) lock.releaseLock();
  }
}

function saveEmployeeFullData(empData, operatorUser, token) {
  try {
    if (!empData) return { success: false, message: "Dữ liệu nhân viên không hợp lệ!" };
    const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);

    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();

    let targetRowIndex = -1;
    const cleanId = String(empData.empId || "").trim().toUpperCase();
    const cleanUser = String(empData.username || "").trim().toUpperCase();

    // Check if employee exists by EmpId or Username
    for (let i = 1; i < data.length; i++) {
      const rowUser = String(data[i][0] || "").trim().toUpperCase();
      const rowEmpId = String(data[i][6] || "").trim().toUpperCase();
      if ((cleanId && rowEmpId === cleanId) || (cleanUser && rowUser === cleanUser)) {
        targetRowIndex = i + 1;
        if (!empData.store) empData.store = data[i][4];
        if (!empData.allowedStores) empData.allowedStores = data[i][36];
        break;
      }
    }

    if (targetRowIndex < 0) {
      if (!empData.empId) {
        const maxId = data.slice(1).reduce(function(max, row) {
          const match = String(row[6] || '').match(/^NV(\d+)$/i);
          return match ? Math.max(max, Number(match[1])) : max;
        }, 0);
        empData.empId = 'NV' + String(maxId + 1).padStart(6, '0');
      }
    }
    if (!empData.username || !empData.store) {
      throw new Error('INVALID_USER: Tài khoản và chi nhánh phải được nhập từ dữ liệu thật.');
    }
    if (!['Đang làm việc', 'Thử việc', 'Tạm hoãn', 'Nghỉ việc'].includes(String(empData.workStatus || '')) ||
        !['Đang sử dụng', 'Tạm khóa', 'Đã khóa'].includes(String(empData.accountStatus || ''))) {
      throw new Error('INVALID_USER: Cần chọn trạng thái làm việc và trạng thái tài khoản hợp lệ.');
    }
    const role = String(empData.role || 'staff').toLowerCase();
    const store = String(empData.store || '').trim().toUpperCase();
    const configuredStoreCodes = (getStoreListFromConfig_() || []).map(function(item) {
      return String(item.code || '').toUpperCase();
    });
    if (!configuredStoreCodes.length) {
      throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không có chi nhánh hợp lệ trong Config_Warehouse.');
    }
    if (targetRowIndex > 0 && !employeeStoreIsInActorScope_(data[targetRowIndex - 1][4], actor)) {
      throw new Error('FORBIDDEN: Tài khoản nằm ngoài phạm vi kho được giao.');
    }
    if (!/^[a-z][a-z0-9_-]{1,39}$/.test(role) ||
        (store !== 'ALL' && configuredStoreCodes.indexOf(store) === -1)) {
      throw new Error('INVALID_USER: Vai trò hoặc chi nhánh không có trong cấu hình thật.');
    }
    if (!actor.isGlobal && actor.allowedStores.indexOf(store) === -1) {
      throw new Error('FORBIDDEN: Chi nhánh chính nằm ngoài phạm vi được giao.');
    }
    if (role === 'superadmin' && actor.role !== 'superadmin') {
      throw new Error('FORBIDDEN: Chỉ superadmin được gán vai trò superadmin.');
    }
    if (role === 'admin' && !['admin', 'superadmin'].includes(actor.role)) {
      throw new Error('FORBIDDEN: Chỉ quản trị viên được gán vai trò quản trị.');
    }
    if (store === 'ALL' && !['admin', 'superadmin'].includes(role)) {
      throw new Error('INVALID_BRANCH: Chỉ tài khoản quản trị mới được gán ALL.');
    }
    const suppliedPassword = String(empData.password || '');
    if (userAccessPasswordHasDisallowedCharacters_(suppliedPassword)) {
      throw new Error('INVALID_PASSWORD: Mật khẩu không được chứa các ký tự + - = / { } [ ] ( ).');
    }
    const requestedStores = String(empData.allowedStores || store).split(/[,;|]/)
      .map(function(value) { return value.trim().toUpperCase(); }).filter(Boolean);
    if (!requestedStores.length ||
        (requestedStores.includes('ALL') && !actor.isGlobal) ||
        (!actor.isGlobal && requestedStores.some(function(value) { return actor.allowedStores.indexOf(value) === -1; })) ||
        requestedStores.some(function(value) { return value !== 'ALL' && configuredStoreCodes.indexOf(value) === -1; })) {
      throw new Error('FORBIDDEN: Không thể cấp phạm vi kho ngoài quyền được giao.');
    }
    if (actor.role === 'manager' && (['admin', 'superadmin', 'manager'].includes(role) ||
        (targetRowIndex > 0 && String(data[targetRowIndex - 1][2] || '').toLowerCase() !== 'staff'))) {
      throw new Error('FORBIDDEN: Quản lý chỉ được tạo hoặc cập nhật tài khoản nhân viên trong phạm vi được giao.');
    }
    if (targetRowIndex < 0 && suppliedPassword.length < 6) {
      throw new Error('INVALID_PASSWORD: Tài khoản mới cần mật khẩu tối thiểu 6 ký tự.');
    }
    if (suppliedPassword && suppliedPassword.length < 6) {
      throw new Error('INVALID_PASSWORD: Mật khẩu phải có ít nhất 6 ký tự.');
    }

    // TwoFactor is controlled only by verified TOTP enrollment/disable or admin reset APIs.
    empData.twoFactor = targetRowIndex > 0 ? (data[targetRowIndex - 1][28] || 'Không') : 'Không';
    const newRow = employeeObjectToRow_(empData);
    if (targetRowIndex > 0 && !suppliedPassword) newRow[1] = data[targetRowIndex - 1][1];
    else newRow[1] = userAccessNewPasswordHash_(suppliedPassword);

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, newRow.length).setValues([newRow]);
      return { 
        success: true, 
        message: "Cập nhật nhân viên " + (empData.fullName || empData.empId) + " thành công!", 
        empId: empData.empId 
      };
    } else {
      sheet.appendRow(newRow);
      return { 
        success: true, 
        message: "Thêm mới nhân viên " + (empData.fullName || empData.empId) + " thành công!", 
        empId: empData.empId 
      };
    }
  } catch (err) {
    Logger.log("saveEmployeeFullData error: " + err);
    return { success: false, message: "Lỗi lưu nhân sự: " + err.toString() };
  }
}

function quickToggleEmployeeAccountStatus(empId, targetStatus, token) {
  try {
    const actor = purchaseRequireActor_(token, ['admin', 'superadmin']);
    const cleanId = String(empId || '').trim().toUpperCase();
    if (!cleanId) return { success: false, message: "Mã nhân viên không hợp lệ." };

    const validStatus = (targetStatus === true || targetStatus === 'Đang sử dụng' || targetStatus === 'active')
      ? 'Đang sử dụng'
      : 'Tạm khóa';

    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();
    let targetRowIndex = -1;
    let username = '';

    for (let i = 1; i < data.length; i++) {
      const rowEmpId = String(data[i][6] || '').trim().toUpperCase();
      const rowUser = String(data[i][0] || '').trim().toUpperCase();
      if ((cleanId && rowEmpId === cleanId) || (cleanId && rowUser === cleanId)) {
        targetRowIndex = i + 1;
        username = String(data[i][0] || '');
        break;
      }
    }

    if (targetRowIndex < 0) {
      return { success: false, message: "Không tìm thấy nhân sự " + cleanId };
    }

    if (username.toLowerCase() === actor.username.toLowerCase() && validStatus === 'Tạm khóa') {
      return { success: false, message: "Không thể tự khóa tài khoản Admin đang đăng nhập!" };
    }

    sheet.getRange(targetRowIndex, 15).setValue(validStatus);
    return {
      success: true,
      message: "Đã " + (validStatus === 'Đang sử dụng' ? "kích hoạt (Active)" : "tạm khóa (Inactive)") + " tài khoản " + (username || cleanId) + "!",
      empId: cleanId,
      accountStatus: validStatus
    };
  } catch (err) {
    Logger.log("quickToggleEmployeeAccountStatus error: " + err);
    return { success: false, message: "Lỗi cập nhật trạng thái: " + err.toString() };
  }
}

function deleteEmployeeData(empIdOrUser, operatorUser, token) {
  try {
    if (!empIdOrUser) return { success: false, message: "Mã nhân viên không hợp lệ!" };
    const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);

    const clean = String(empIdOrUser).trim().toUpperCase();

    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      const rowUser = String(data[i][0] || "").trim().toUpperCase();
      const rowEmpId = String(data[i][6] || "").trim().toUpperCase();
      if (rowEmpId === clean || rowUser === clean) {
        if (!employeeStoreIsInActorScope_(data[i][4], actor)) {
          throw new Error('FORBIDDEN: Tài khoản nằm ngoài phạm vi kho được giao.');
        }
        if (actor.role === 'manager' && String(data[i][2] || '').trim().toLowerCase() !== 'staff') {
          throw new Error('FORBIDDEN: Quản lý chỉ được khóa tài khoản nhân viên trong phạm vi được giao.');
        }
        if (rowUser.toLowerCase() === actor.username.toLowerCase()) {
          throw new Error('INVALID_STATUS: Không thể tự khóa tài khoản đang sử dụng.');
        }
        sheet.getRange(i + 1, 15).setValue('Đã khóa');
        return { success: true, message: "Đã khóa tài khoản [" + clean + "]; dữ liệu và lịch sử được giữ nguyên." };
      }
    }
    return { success: false, message: "Không tìm thấy nhân viên [" + clean + "] để xóa!" };
  } catch (err) {
    Logger.log("deleteEmployeeData error: " + err);
    return { success: false, message: "Lỗi khi xóa nhân viên: " + err.toString() };
  }
}

function getPayrollSummaryDataLegacy_(token, monthStr) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    return {
      success: false,
      message: "Nguồn dữ liệu chấm công và bảng lương theo kỳ chưa được cấu hình; không tính lương từ giá trị mặc định.",
      month: monthStr || "",
      items: [],
      commissionItems: [],
      timesheetDetails: [],
      timesheetSummary: [],
      kpis: {}
    };
    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      return { 
        success: true, 
        month: monthStr || "October 2026", 
        items: [], 
        commissionItems: [], 
        timesheetDetails: [], 
        timesheetSummary: [], 
        kpis: {} 
      };
    }

    const items = [];
    const commissionItems = [];
    const timesheetDetails = [];
    const timesheetSummary = [];
    const standardDays = 26;
    let sumThucLinh = 0;
    let sumGross = 0;
    let sumOT = 0;
    let sumCommission = 0;
    let sumKPI = 0;
    let sumInsurance = 0;
    let sumTax = 0;

    let stt = 1;
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r[0] && !r[6]) continue;
      const emp = rowToEmployeeObject_(r);
      if (emp.workStatus === "Nghỉ việc") continue;

      const baseSalary = Number(emp.baseSalary) || 12000000;
      const allowance = Number(emp.allowance) || 1500000;
      const actualDays = Number(emp.workingDays) || 27.0;

      const luongCong = Math.round((baseSalary * actualDays) / standardDays);
      const hoaHongSale = Number(emp.salesCommission) || 0;
      const thuongKPI = Number(emp.kpiBonus) || 0;
      const otPay = Number(emp.otSalary) || 0;
      const phatTru = Number(emp.penalty) || 0;

      const tongGross = luongCong + allowance + hoaHongSale + thuongKPI + otPay + phatTru;

      const luongDongBH = Math.min(baseSalary, 36000000);
      const baoHiem = Math.round(luongDongBH * 0.105);

      const giamTru = 11000000 + (emp.dependents * 4400000) + baoHiem;
      const thuNhapTinhThue = Math.max(0, tongGross - giamTru);

      let thueTNCN = 0;
      if (thuNhapTinhThue > 0) {
        if (thuNhapTinhThue <= 5000000) {
          thueTNCN = Math.round(thuNhapTinhThue * 0.05);
        } else if (thuNhapTinhThue <= 10000000) {
          thueTNCN = Math.round(thuNhapTinhThue * 0.10 - 250000);
        } else if (thuNhapTinhThue <= 18000000) {
          thueTNCN = Math.round(thuNhapTinhThue * 0.15 - 750000);
        } else if (thuNhapTinhThue <= 32000000) {
          thueTNCN = Math.round(thuNhapTinhThue * 0.20 - 1650000);
        } else if (thuNhapTinhThue <= 52000000) {
          thueTNCN = Math.round(thuNhapTinhThue * 0.25 - 3250000);
        } else {
          thueTNCN = Math.round(thuNhapTinhThue * 0.30 - 5850000);
        }
      }

      const thucLinh = tongGross - baoHiem - thueTNCN;

      sumThucLinh += thucLinh;
      sumGross += tongGross;
      sumOT += otPay;
      sumCommission += hoaHongSale;
      sumKPI += thuongKPI;
      sumInsurance += baoHiem;
      sumTax += thueTNCN;

      // Item 1: Bảng tính lương
      items.push({
        stt: stt++,
        empId: emp.empId,
        username: emp.username,
        fullName: emp.fullName,
        title: emp.title,
        department: emp.department,
        baseSalary: baseSalary,
        standardDays: standardDays,
        actualDays: actualDays,
        luongCong: luongCong,
        allowance: allowance,
        hoaHongSale: hoaHongSale,
        thuongKPI: thuongKPI,
        otPay: otPay,
        phatTru: phatTru,
        tongGross: tongGross,
        baoHiem: baoHiem,
        thueTNCN: thueTNCN,
        thucLinh: thucLinh,
        bankAccount: emp.bankAccount,
        bankName: emp.bankName
      });

      // Item 2: Hoa hồng & Thưởng phạt Sale
      const posSalesEst = hoaHongSale > 0 ? Math.round(hoaHongSale / 0.015) : 0;
      commissionItems.push({
        stt: items.length,
        empId: emp.empId,
        fullName: emp.fullName,
        department: emp.department,
        title: emp.title,
        posSales: posSalesEst,
        commissionRate: hoaHongSale > 0 ? "1.5%" : "0%",
        commissionAmount: hoaHongSale,
        kpiBonus: thuongKPI,
        penalty: phatTru,
        totalBonus: hoaHongSale + thuongKPI + phatTru,
        status: hoaHongSale > 0 || thuongKPI > 0 ? "Đạt chỉ tiêu" : "Chưa phát sinh"
      });

      // Item 3: Chấm công chi tiết 31 ngày
      const daysMatrix = [];
      for (let d = 1; d <= 31; d++) {
        if (d % 7 === 4) daysMatrix.push("OFF");
        else if (d <= 27) daysMatrix.push(otPay > 0 && d === 15 ? "OT" : "X");
        else daysMatrix.push("P");
      }
      timesheetDetails.push({
        stt: items.length,
        empId: emp.empId,
        fullName: emp.fullName,
        department: emp.department,
        days: daysMatrix,
        actualDays: actualDays,
        paidLeaves: 31 - actualDays - 4 > 0 ? (31 - actualDays - 4) : 0,
        otHours: otPay > 0 ? 8 : 0
      });

      // Item 4: Tổng hợp công
      timesheetSummary.push({
        stt: items.length,
        empId: emp.empId,
        fullName: emp.fullName,
        department: emp.department,
        standardDays: standardDays,
        actualDays: actualDays,
        paidLeaves: 1,
        holidayLeaves: 0,
        otHours: otPay > 0 ? 8 : 0,
        payDays: actualDays,
        completionRate: Math.round((actualDays / standardDays) * 100) + "%"
      });
    }

    return {
      success: true,
      month: monthStr || "October 2026",
      items: items,
      commissionItems: commissionItems,
      timesheetDetails: timesheetDetails,
      timesheetSummary: timesheetSummary,
      kpis: {
        sumThucLinh: sumThucLinh,
        sumGross: sumGross,
        sumOT: sumOT,
        sumCommission: sumCommission,
        sumKPI: sumKPI,
        sumInsurance: sumInsurance,
        sumTax: sumTax
      }
    };
  } catch (err) {
    Logger.log("getPayrollSummaryData error: " + err);
    return { success: false, message: err.toString(), month: monthStr, items: [], commissionItems: [], timesheetDetails: [], timesheetSummary: [], kpis: {} };
  }
}

function postPayrollToGeneralLedgerLegacy_(token, monthStr) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    return { success: false, message: "Chưa thể hạch toán: nguồn bảng lương theo kỳ chưa được cấu hình." };
    if (token) {
      const opDetails = getUserStoreDetails(token);
      if (opDetails && opDetails.role !== "admin" && opDetails.role !== "manager") {
        return { success: false, message: "⚠️ Chỉ có Quản trị viên (Admin) hoặc Quản lý mới có quyền hạch toán sổ cái!" };
      }
    }
    const payrollRes = getPayrollSummaryData(monthStr);
    if (!payrollRes.success || !payrollRes.items || payrollRes.items.length === 0) {
      return { success: false, message: "Không có dữ liệu bảng lương để hạch toán!" };
    }

    const ss = getPurchaseSpreadsheet_();
    let ledgerSheet = ss.getSheetByName("PayrollLog");
    if (!ledgerSheet) {
      ledgerSheet = ss.insertSheet("PayrollLog");
      ledgerSheet.appendRow(["VoucherNo", "PostingDate", "Month", "TotalGross", "TotalInsurance", "TotalTax", "TotalNetPay", "Operator", "Status"]);
    }
    const voucherNo = "PKT-LUONG-" + (monthStr || "10-2026").replace(/[^0-9a-zA-Z]/g, "");
    ledgerSheet.appendRow([
      voucherNo,
      new Date(),
      monthStr || "October 2026",
      payrollRes.kpis.sumGross || 0,
      payrollRes.kpis.sumInsurance || 0,
      payrollRes.kpis.sumTax || 0,
      payrollRes.kpis.sumThucLinh || 0,
      token || "",
      "Đã hạch toán sổ cái"
    ]);

    return { 
      success: true, 
      message: "Hạch toán sổ cái thành công chứng từ [" + voucherNo + "] tổng chi lương: " + (payrollRes.kpis.sumThucLinh || 0).toLocaleString("vi-VN") + " ₫!" 
    };
  } catch (err) {
    Logger.log("postPayrollToGeneralLedger error: " + err);
    return { success: false, message: "Lỗi hạch toán sổ cái: " + err.toString() };
  }
}

function getPayrollSummaryData(token, monthStr) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    return {
      success: false,
      message: "Nguồn dữ liệu chấm công và bảng lương theo kỳ chưa được cấu hình; không tính lương từ giá trị mặc định.",
      month: monthStr || "",
      items: [],
      commissionItems: [],
      timesheetDetails: [],
      timesheetSummary: [],
      kpis: {}
    };
  } catch (err) {
    Logger.log("getPayrollSummaryData error: " + err);
    return { success: false, message: err.message || String(err), month: monthStr || "", items: [], commissionItems: [], timesheetDetails: [], timesheetSummary: [], kpis: {} };
  }
}

function postPayrollToGeneralLedger(token, monthStr) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    return { success: false, message: "Chưa thể hạch toán: nguồn bảng lương theo kỳ chưa được cấu hình." };
  } catch (err) {
    Logger.log("postPayrollToGeneralLedger error: " + err);
    return { success: false, message: err.message || String(err) };
  }
}

// --- 2. HÀM LỌC DỮ LIỆU CHUNG (HELPER) ---
function filterDataByStore(dataArray, userStore, storeColumnIndex) {
  // Nếu là Admin hoặc gán 'ALL' thì lấy hết
  if (!userStore || userStore === 'ALL') return dataArray;
  
  // Lọc dữ liệu theo cột Store
  return dataArray.filter(row => {
    const rowStore = String(row[storeColumnIndex]).trim(); // Lấy mã kho của dòng
    return rowStore === userStore; // Chỉ lấy dòng khớp mã kho
  });
}

function ensureSystemConfigSheet_() {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName(SYSTEM_CONFIG_SHEET);
  if (!sheet) sheet = ss.insertSheet(SYSTEM_CONFIG_SHEET);

  const headers = ['Category', 'ConfigKey', 'ConfigValue', 'Description', 'UpdatedAt', 'UpdatedBy'];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    return sheet;
  }

  const width = Math.max(sheet.getLastColumn(), headers.length);
  const data = sheet.getRange(1, 1, sheet.getLastRow(), width).getValues();
  const header = data[0].map(value => String(value || '').trim().toLowerCase());
  const isCanonical = header[0] === 'category' &&
    header[1] === 'configkey' &&
    header[2] === 'configvalue' &&
    header[3] === 'description' &&
    header[4] === 'updatedat';
  const isLegacy = header[0] === 'configkey' &&
    header[1] === 'configvalue' &&
    header[2] === 'group' &&
    header[3] === 'description' &&
    header[4] === 'updatedat';

  if (isCanonical) {
    if (header[5] && header[5] !== 'updatedby') {
      throw new Error('Schema Config_System không hợp lệ: cột thứ sáu phải là UpdatedBy.');
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    return sheet;
  }

  if (isLegacy) {
    const migrated = [headers];
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      migrated.push([row[2], row[0], row[1], row[3], row[4], row[5] || '']);
    }
    sheet.getRange(1, 1, migrated.length, headers.length).setValues(migrated);
    return sheet;
  }

  throw new Error('Schema Config_System không được nhận diện; không thể đọc hoặc ghi cấu hình an toàn.');
}

/* --------------------------------------------------------------------------
   SECURITY: Bí mật cấu hình (mật khẩu HĐĐT, PIN quản lý...) KHÔNG lưu dạng rõ
   trong Google Sheet và KHÔNG bao giờ trả về trình duyệt. Giá trị thật nằm ở
   Script Properties; Sheet chỉ giữ dấu che SYSTEM_CONFIG_SECRET_MASK_.
   -------------------------------------------------------------------------- */
var SYSTEM_CONFIG_SECRET_KEYS_ = ['vatPassword', 'posPin'];
var SYSTEM_CONFIG_SECRET_MASK_ = '********';
var SYSTEM_CONFIG_SECRET_PROP_PREFIX_ = 'SYSCFG_SECRET_';

function systemConfigIsSecretKey_(key) {
  return SYSTEM_CONFIG_SECRET_KEYS_.indexOf(key) !== -1;
}

function systemConfigSetSecret_(key, value) {
  PropertiesService.getScriptProperties().setProperty(SYSTEM_CONFIG_SECRET_PROP_PREFIX_ + key, String(value));
}

/** Đọc bí mật cấu hình — CHỈ dùng nội bộ phía máy chủ (vd: gọi API HĐĐT). */
function systemConfigGetSecret_(key) {
  try {
    return PropertiesService.getScriptProperties().getProperty(SYSTEM_CONFIG_SECRET_PROP_PREFIX_ + key) || '';
  } catch (e) {
    return '';
  }
}

/**
 * Che bí mật trước khi trả cấu hình về client; đồng thời di chuyển giá trị
 * rõ (dữ liệu cũ) từ Sheet sang Script Properties.
 */
function systemConfigRedactSecrets_(config, sheet, rowByKey) {
  SYSTEM_CONFIG_SECRET_KEYS_.forEach(function(key) {
    const raw = config[key] === undefined || config[key] === null ? '' : String(config[key]).trim();
    if (raw && raw !== SYSTEM_CONFIG_SECRET_MASK_) {
      try {
        systemConfigSetSecret_(key, raw);
        if (sheet && rowByKey[key]) sheet.getRange(rowByKey[key], 3).setValue(SYSTEM_CONFIG_SECRET_MASK_);
      } catch (e) {
        Logger.log('systemConfigRedactSecrets_ migrate failed for ' + key + ': ' + String(e && e.message || e));
      }
    }
    config[key] = '';
    config[key + 'Configured'] = !!(raw || systemConfigGetSecret_(key));
  });
  return config;
}

function getSystemConfig() {
  try {
    const sheet = ensureSystemConfigSheet_();
    if (sheet.getLastRow() <= 1) {
      // Bảng Config_System chưa có dữ liệu thật: chỉ giữ dòng tiêu đề, không seed dữ liệu doanh nghiệp cố định.
      return {
        companyName: "",
        englishName: "",
        tradeName: "",
        taxCode: "",
        mst: "",
        entityType: "",
        address: "",
        phone: "",
        hotline: "",
        email: "",
        website: "",
        industrySector: "",
        estDate: "",
        operatingStatus: "",
        legalRep: "",
        repTitle: "",
        repId: "",
        bankAccount: "",
        bankName: "",
        accountHolder: "",
        bankBin: "",
        branchName: "",
        functionalCurrency: "",
        reportingCurrency: "",
        country: "",
        accStandard: "",
        printSlogan: "",
        printFooter: "",
        footerText: "",
        vatPassword: "",
        vatPasswordConfigured: !!systemConfigGetSecret_('vatPassword'),
        posPin: "",
        posPinConfigured: !!systemConfigGetSecret_('posPin'),
        overtimeMultiplier: "1.5"
      };
    }

    const formatConfigCellValue = function(raw) {
      if (raw instanceof Date && !isNaN(raw.getTime())) {
        if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
          const tz = (typeof Session !== 'undefined' && Session && typeof Session.getScriptTimeZone === 'function' && Session.getScriptTimeZone()) || 'Asia/Ho_Chi_Minh';
          const formatted = String(Utilities.formatDate(raw, tz, 'yyyy-MM-dd') || '');
          if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
        }
        return raw.getFullYear() + '-' + String(raw.getMonth() + 1).padStart(2, '0') + '-' + String(raw.getDate()).padStart(2, '0');
      }
      if (typeof raw === 'number') return String(raw);
      return raw;
    };

    const data = sheet.getDataRange().getValues();
    const config = {};
    const rowByKey = {};
    for (let i = 1; i < data.length; i++) {
      const key = String(data[i][1] || '').trim();
      const val = formatConfigCellValue(data[i][2]);
      if (key) {
        config[key] = val;
        rowByKey[key] = i + 1;
      }
    }
    systemConfigRedactSecrets_(config, sheet, rowByKey);

    // Aliases & fallback normalizations (chỉ ánh xạ từ dữ liệu thật trong Sheet)
    config.mst = config.taxCode || config.mst || "";
    config.hotline = config.phone || config.hotline || "";
    config.branchName = config.tradeName || config.branchName || "";
    config.footerText = config.printFooter || config.footerText || "";
    if (config.overtimeMultiplier === undefined || config.overtimeMultiplier === '') config.overtimeMultiplier = '1.5';

    // Type boolean conversions for boolean keys
    ['autoFxSync', 'accCreditStrict', 'signInvoice', 'signDelivery', 'signReceipt', 'signFinancial', 'vatAutoIssue', 'vatAutoEmail', 'printShowQR'].forEach(function(k) {
      if (config[k] !== undefined) {
        config[k] = config[k] === true || String(config[k]).toLowerCase() === 'true';
      }
    });

    // Deserialize JSON array for global priceRegions
    if (typeof config.priceRegions === 'string') {
      const trimmedRegions = config.priceRegions.trim();
      if (trimmedRegions.startsWith('[')) {
        try {
          const parsedRegions = JSON.parse(trimmedRegions);
          if (Array.isArray(parsedRegions)) {
            config.priceRegions = parsedRegions;
          }
        } catch (parseErr) {}
      }
    }

    return config;
  } catch (e) {
    Logger.log("getSystemConfig error: " + e.toString());
    return {
      companyName: "",
      englishName: "",
      tradeName: "",
      taxCode: "",
      mst: "",
      entityType: "",
      address: "",
      phone: "",
      hotline: "",
      email: "",
      website: "",
      industrySector: "",
      estDate: "",
      operatingStatus: "",
      legalRep: "",
      repTitle: "",
      repId: "",
      bankAccount: "",
      bankName: "",
      accountHolder: "",
      bankBin: "",
      branchName: "",
      functionalCurrency: "",
      reportingCurrency: "",
      country: "",
      accStandard: "",
      printSlogan: "",
      printFooter: "",
      footerText: "",
      overtimeMultiplier: "1.5"
    };
  }
}

function saveSystemConfig(config, token) {
  try {
    if (!securityResolveActor_(token, ['admin', 'superadmin'])) {
      return { success: false, message: "Quyền truy cập bị từ chối! Chỉ Quản trị viên mới được thay đổi cấu hình hệ thống." };
    }
    if (!config || typeof config !== 'object') {
      return { success: false, message: "Dữ liệu cấu hình không hợp lệ!" };
    }
    const ss = getPurchaseSpreadsheet_();
    const runSaveSystemConfig_ = function() {
      const sheet = ensureSystemConfigSheet_();

      const data = sheet.getDataRange().getValues();
      const keyMap = {};
      for (let i = 1; i < data.length; i++) {
        const key = String(data[i][1] || '').trim();
        if (key) keyMap[key] = i + 1; // 1-indexed row number
      }

      const now = new Date();
      const updates = [];
      const inserts = [];

      const meta = {
        companyName: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Tên doanh nghiệp đầy đủ tiếng Việt trên ĐKKD" },
        englishName: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Tên bằng tiếng nước ngoài (English Name)" },
        tradeName: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Tên viết tắt (Trade Name / Brand)" },
        brandShortName: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Tên viết tắt thương hiệu ứng dụng" },
        brandLogoDataUrl: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Logo thương hiệu doanh nghiệp" },
        businessIndustry: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Ngành nghề vận hành ERP" },
        priceRegions: { cat: "CHI_NHANH_KHO", desc: "Danh sách vùng bảng giá toàn cầu" },
        fiscalYear: { cat: "KE_TOAN_VAN_HANH", desc: "Năm tài chính bắt đầu" },
        storeName: { cat: "CHI_NHANH_KHO", desc: "Tên chi nhánh / cửa hàng chính" },
        deptCode: { cat: "CHI_NHANH_KHO", desc: "Mã phòng ban mặc định" },
        warehouseCode: { cat: "CHI_NHANH_KHO", desc: "Mã kho chính" },
        siteCode: { cat: "CHI_NHANH_KHO", desc: "Mã điểm bán / Site Code" },
        priceRegion: { cat: "CHI_NHANH_KHO", desc: "Vùng giá mặc định" },
        taxCode: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Mã số doanh nghiệp, Mã số thuế, Mã định danh điện tử" },
        mst: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Mã số thuế (alias)" },
        entityType: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Loại hình pháp lý - Hình thức doanh nghiệp" },
        address: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Địa chỉ trụ sở chính theo ĐKKD" },
        phone: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Số điện thoại liên hệ chính thức" },
        hotline: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Hotline liên hệ chính thức" },
        email: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Email liên hệ chính thức" },
        website: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Website doanh nghiệp" },
        industrySector: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Ngành nghề kinh doanh đăng ký" },
        estDate: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Ngày thành lập - Ngày đăng ký lần đầu" },
        operatingStatus: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Tình trạng hoạt động" },

        legalRep: { cat: "DAI_DIEN_NGAN_HANG", desc: "Họ và tên người đại diện pháp luật" },
        authorizationText: { cat: "DAI_DIEN_NGAN_HANG", desc: "Giấy ủy quyền ký hợp đồng" },
        repTitle: { cat: "DAI_DIEN_NGAN_HANG", desc: "Chức danh / Chức vụ người đại diện" },
        repId: { cat: "DAI_DIEN_NGAN_HANG", desc: "Số CCCD / Hộ chiếu người đại diện" },
        bankAccount: { cat: "DAI_DIEN_NGAN_HANG", desc: "Số tài khoản ngân hàng chính" },
        bankName: { cat: "DAI_DIEN_NGAN_HANG", desc: "Ngân hàng & Chi nhánh" },
        accountHolder: { cat: "DAI_DIEN_NGAN_HANG", desc: "Chủ tài khoản ngân hàng" },
        bankBin: { cat: "DAI_DIEN_NGAN_HANG", desc: "Mã BIN VietQR ngân hàng" },

        country: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Quốc gia pháp nhân" },
        timezone: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Múi giờ hệ thống" },
        functionalCurrency: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Đồng tiền hạch toán chính" },
        reportingCurrency: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Đồng tiền báo cáo" },
        fxSource: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Nguồn cấp tỷ giá" },
        dateFormat: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Định dạng ngày tháng" },
        autoFxSync: { cat: "DA_QUOC_GIA_TIEN_TE", desc: "Tự động đồng bộ tỷ giá" },

        acn: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Australian Company Number (ACN 9 chữ số)" },
        isGstRegistered: { cat: "KE_TOAN_VAN_HANH", desc: "Trạng thái đăng ký GST (Úc)" },
        accountingBasis: { cat: "KE_TOAN_VAN_HANH", desc: "Phương pháp ghi nhận thuế BAS (CASH / ACCRUAL)" },
        reportingFrequency: { cat: "KE_TOAN_VAN_HANH", desc: "Kỳ kê khai BAS (MONTHLY / QUARTERLY / ANNUALLY)" },
        basMethod: { cat: "KE_TOAN_VAN_HANH", desc: "Phương pháp tờ khai BAS (SIMPLER / FULL)" },
        fiscalYearStartMonth: { cat: "KE_TOAN_VAN_HANH", desc: "Tháng bắt đầu năm tài chính (VN: 1, AU: 7)" },
        peppolParticipantId: { cat: "HOA_DON_DIEN_TU", desc: "Mã định danh Peppol PINT A-NZ (VD: 0151:ABN)" },
        peppolApProvider: { cat: "HOA_DON_DIEN_TU", desc: "Nhà cung cấp Access Point Peppol" },
        statutoryProfile: { cat: "THONG_TIN_DOANH_NGHIEP", desc: "Cấu hình thuế & pháp lý động theo quốc gia (JSON)" },

        accStandard: { cat: "KE_TOAN_VAN_HANH", desc: "Chế độ kế toán áp dụng" },
        invMethod: { cat: "KE_TOAN_VAN_HANH", desc: "Phương pháp tính giá xuất kho" },
        vatRate: { cat: "KE_TOAN_VAN_HANH", desc: "Thuế suất GTGT mặc định (%)" },
        accDecentralization: { cat: "KE_TOAN_VAN_HANH", desc: "Phân cấp hạch toán đơn vị trực thuộc" },
        accInternalCapital: { cat: "KE_TOAN_VAN_HANH", desc: "Ghi nhận vốn cấp nội bộ" },
        accInternalTransfer: { cat: "KE_TOAN_VAN_HANH", desc: "Giao dịch luân chuyển nội bộ" },
        accCreditStrict: { cat: "KE_TOAN_VAN_HANH", desc: "Kiểm soát nghiêm ngặt hạn mức công nợ" },

        sigMode: { cat: "CHU_KY_SO", desc: "Chế độ ký số" },
        certProvider: { cat: "CHU_KY_SO", desc: "Nhà cung cấp chứng thư số" },
        certSerial: { cat: "CHU_KY_SO", desc: "Số Serial chứng thư số" },
        certSubject: { cat: "CHU_KY_SO", desc: "Chủ thể chứng thư" },
        signInvoice: { cat: "CHU_KY_SO", desc: "Ký số hóa đơn điện tử" },
        signDelivery: { cat: "CHU_KY_SO", desc: "Ký số phiếu giao hàng" },
        signReceipt: { cat: "CHU_KY_SO", desc: "Ký số phiếu thu" },
        signFinancial: { cat: "CHU_KY_SO", desc: "Ký số báo cáo tài chính" },

        vatProvider: { cat: "HOA_DON_DIEN_TU", desc: "Nhà cung cấp HĐĐT" },
        vatEnv: { cat: "HOA_DON_DIEN_TU", desc: "Môi trường HĐĐT" },
        vatApiUrl: { cat: "HOA_DON_DIEN_TU", desc: "API endpoint phát hành" },
        vatInvoiceForm: { cat: "HOA_DON_DIEN_TU", desc: "Mẫu số hóa đơn" },
        vatInvoiceSeries: { cat: "HOA_DON_DIEN_TU", desc: "Ký hiệu hóa đơn" },
        vatAccount: { cat: "HOA_DON_DIEN_TU", desc: "Tài khoản kết nối HĐĐT" },
        vatPassword: { cat: "HOA_DON_DIEN_TU", desc: "Mật khẩu kết nối HĐĐT" },
        vatAutoIssue: { cat: "HOA_DON_DIEN_TU", desc: "Tự động phát hành HĐĐT" },
        vatAutoEmail: { cat: "HOA_DON_DIEN_TU", desc: "Tự động gửi email khách hàng" },

        dbEngine: { cat: "CSDL_ONLINE", desc: "Engine CSDL" },
        dbSyncMode: { cat: "CSDL_ONLINE", desc: "Chế độ đồng bộ CSDL" },
        dbConnStr: { cat: "CSDL_ONLINE", desc: "Chuỗi kết nối CSDL" },

        printSlogan: { cat: "GIAO_DIEN_IN_AN", desc: "Slogan thương hiệu" },
        printFooter: { cat: "GIAO_DIEN_IN_AN", desc: "Lời chúc chân trang in" },
        themeColor: { cat: "GIAO_DIEN_IN_AN", desc: "Màu sắc giao diện chủ đạo" },
        printShowQR: { cat: "GIAO_DIEN_IN_AN", desc: "Hiển thị QR VietQR trên hóa đơn" },

        posPin: { cat: "BAO_MAT_POS", desc: "Mã PIN bảo mật quản lý POS" },
        overtimeMultiplier: { cat: "NHAN_SU_CHAM_CONG", desc: "Hệ số nhân giờ làm thêm" }
      };

      Object.keys(config).forEach(function(k) {
        if (k === 'ALL_CONFIG_JSON' || typeof config[k] === 'function') return;
        if (/Configured$/.test(k)) return; // cờ hiển thị phía client, không lưu
        const rawVal = config[k];
        let valStr = (rawVal !== undefined && rawVal !== null && typeof rawVal === 'object' && !(rawVal instanceof Date))
          ? JSON.stringify(rawVal)
          : String(rawVal !== undefined && rawVal !== null ? rawVal : "");
        if (k === 'overtimeMultiplier' && !['1', '1.5', '2', '3'].includes(valStr)) {
          throw new Error('VALIDATION_ERROR: Hệ số OT phải là 1, 1.5, 2 hoặc 3.');
        }
        if (systemConfigIsSecretKey_(k)) {
          const secret = valStr.trim();
          // Để trống hoặc gửi lại dấu che => giữ nguyên bí mật hiện có
          if (!secret || secret === SYSTEM_CONFIG_SECRET_MASK_) return;
          systemConfigSetSecret_(k, secret);
          valStr = SYSTEM_CONFIG_SECRET_MASK_;
        }
        const info = meta[k] || { cat: "HE_THONG_KHAC", desc: k };
        if (keyMap[k]) {
          sheet.getRange(keyMap[k], 3, 1, 3).setValues([[valStr, info.desc, now]]);
        } else {
          inserts.push([info.cat, k, valStr, info.desc, now]);
        }
      });

      if (inserts.length > 0) {
        sheet.getRange(sheet.getLastRow() + 1, 1, inserts.length, 5).setValues(inserts);
      }

      return { success: true, message: "Đã lưu toàn bộ cấu hình hệ thống vào bảng Config_System thành công!" };
    };
    if (typeof quickappWithScopedLock_ === 'function') {
      return quickappWithScopedLock_('SYSTEM_CONFIG', { spreadsheet: ss, timeoutMs: 10000 }, runSaveSystemConfig_);
    }
    return runSaveSystemConfig_();
  } catch (e) {
    Logger.log("saveSystemConfig error: " + e.toString());
    return { success: false, error: e.toString() };
  }
}

function savePosManagerPin(token, pin) {
  try {
    userAccessRequireAdmin_(token);
    var secret = String(pin || '').trim();
    if (!/^\d{4,6}$/.test(secret)) {
      throw new Error('VALIDATION_ERROR:PIN quản lý POS phải gồm 4 đến 6 chữ số.');
    }
    var result = saveSystemConfig({ posPin: secret }, token);
    if (!result || !result.success) {
      throw new Error(result && (result.message || result.error) || 'Không lưu được PIN quản lý POS.');
    }
    return { success: true, message: 'Đã lưu PIN phê duyệt quản lý POS.' };
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function verifyPosManagerPin(token, pin) {
  try {
    var actor = purchaseRequireActor_(token);
    return quickappWithScopedLock_('POS_MANAGER_PIN', {
      spreadsheet: getPurchaseSpreadsheet_(),
      subKey: actor.username.toLowerCase(),
      timeoutMs: 10000
    }, function() {
      var properties = PropertiesService.getScriptProperties();
      var failureKey = userAccessTotpPropertyKey_('POS_PIN_LOCKOUT_', actor.username);
      var now = Date.now();
      var state = String(properties.getProperty(failureKey) || '');
      var match = state.match(/^(\d+)\|(\d+)$/);
      var failures = match ? Number(match[1]) : 0;
      var lockedUntil = match ? Number(match[2]) : 0;
      if (lockedUntil > now) {
        throw new Error('PIN_LOCKED: PIN xác thực tạm khóa. Vui lòng thử lại sau ' +
          Math.max(1, Math.ceil((lockedUntil - now) / 60000)) + ' phút.');
      }
      if (lockedUntil && lockedUntil <= now) failures = 0;

      var secret = systemConfigGetSecret_('posPin');
      if (!secret) throw new Error('PIN_NOT_CONFIGURED: Quản trị viên chưa cấu hình PIN phê duyệt POS.');
      var supplied = String(pin || '');
      var validFormat = /^\d{4,6}$/.test(supplied);
      if (!validFormat || !userAccessConstantTimeEquals_(secret, supplied)) {
        failures++;
        lockedUntil = failures >= USER_ACCESS_LOGIN_MAX_FAILURES_
          ? now + USER_ACCESS_LOGIN_LOCKOUT_MS_
          : 0;
        properties.setProperty(failureKey, failures + '|' + lockedUntil);
        if (lockedUntil) {
          throw new Error('PIN_LOCKED: PIN xác thực tạm khóa. Vui lòng thử lại sau 5 phút.');
        }
        throw new Error('INVALID_PIN: PIN phê duyệt không chính xác.');
      }
      properties.deleteProperty(failureKey);
      return { success: true, message: 'PIN phê duyệt hợp lệ.' };
    });
  } catch (error) {
    return {
      success: false,
      code: String(error.message || error).split(':')[0],
      message: String(error.message || error)
    };
  }
}

function getStoreConfig(username, requestedStore) {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG_SHEET);
    sheet.appendRow(["Username", "CompanyName", "Address", "BranchName", "MST", "Hotline", "FooterText", "BankName", "BankAccount", "AccountHolder", "BankBin"]);
  }
  return resolveStoreConfigForAccount_(
    {
      username: String(username || '').trim(),
      store: String(requestedStore || '').trim()
    },
    requestedStore || '',
    ss
  );
}

function saveStoreConfig(token, config) {
  try {
    const actor = securityResolveActor_(token);
    if (!actor) {
      return { success: false, message: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại." };
    }
    if (!config || typeof config !== 'object') {
      return { success: false, message: "Dữ liệu cấu hình không hợp lệ!" };
    }
    const username = actor.username; // Chỉ ghi vào dòng cấu hình của chính người đang đăng nhập
    const ss = getPurchaseSpreadsheet_();
    const runSaveStoreConfig_ = function() {
      let sheet = ss.getSheetByName(CONFIG_SHEET);
      if (!sheet) {
        sheet = ss.insertSheet(CONFIG_SHEET);
        sheet.appendRow(["Username", "CompanyName", "Address", "BranchName", "MST", "Hotline", "FooterText", "BankName", "BankAccount", "AccountHolder", "BankBin"]);
      }
      const data = sheet.getDataRange().getValues();
      let rowIndex = -1;
      for (let i = 1; i < data.length; i++) {
        if (data[i][0] === username) { rowIndex = i + 1; break; }
      }
      const rowData = [
        username,
        config.companyName || "",
        config.address || "",
        config.branchName || "",
        config.mst || "",
        config.hotline || "",
        config.footerText || "",
        config.bankName || "",
        config.bankAccount || "",
        config.accountHolder || "",
        config.bankBin || ""
      ];
      if (rowIndex > 0) sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
      else sheet.appendRow(rowData);
      return { success: true, message: "Đã lưu cấu hình!" };
    };
    if (typeof quickappWithScopedLock_ === 'function') {
      return quickappWithScopedLock_('STORE_CONFIG', {
        spreadsheet: ss,
        subKey: String(username || '').trim().toLowerCase(),
        timeoutMs: 10000
      }, runSaveStoreConfig_);
    }
    return runSaveStoreConfig_();
  } catch (e) {
    return { success: false, message: String(e && e.message || e) };
  }
}

/* ==========================================================================
   MULTI-BRANCH ERP & WAREHOUSE CONFIGURATION API (Config_Warehouse & StoreConfigs)
   Tham chiếu, Thêm, Sửa, Xóa Chi Nhánh & Kho Hàng theo cấu hình Google Sheets
   ========================================================================== */

function getBranchNetworkFullData(token) {
  try {
    var actor = null;
    try {
      if (token) {
        var resolved = getPurchaseActor_(token);
        if (resolved && !resolved.error) actor = resolved.actor;
      }
    } catch(e) {}

    var ss = getPurchaseSpreadsheet_();
    var branches = [];
    var reasonCodes = [];

    // 1. Đọc sheet Config_Warehouse; Festive Warehouse là cột tùy chọn theo tiêu đề.
    var whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    var whRows = [];
    if (whSheet && whSheet.getLastRow() > 1) {
      whRows = whSheet.getDataRange().getValues();
    }
    var festiveWarehouseColumn = whRows.length
      ? whRows[0].map(function(value) { return String(value || '').trim().toUpperCase(); }).indexOf('FESTIVE WAREHOUSE')
      : -1;
    if (festiveWarehouseColumn < 0 && whRows.length && whRows[0].length >= 8) festiveWarehouseColumn = 7;

    // 2. Đọc sheet StoreConfigs (Cột A: Username, B: CompanyName, C: Address, D: BranchName, E: MST, F: Hotline, G: FooterText, H: BankName, I: BankAccount, J: AccountHolder, K: BankBin)
    var cfgSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    var cfgRows = [];
    if (cfgSheet && cfgSheet.getLastRow() > 1) {
      cfgRows = cfgSheet.getDataRange().getValues();
    }

    // Map nhanh StoreConfigs theo Username (hoặc BranchName viết thường)
    var storeConfigMap = {};
    for (var c = 1; c < cfgRows.length; c++) {
      var cUser = String(cfgRows[c][0] || '').trim();
      var cBranch = String(cfgRows[c][3] || '').trim();
      if (cUser) storeConfigMap[cUser.toLowerCase()] = cfgRows[c];
      if (cBranch) storeConfigMap[cBranch.toLowerCase()] = cfgRows[c];
    }

    // Duyệt qua Config_Warehouse
    for (var i = 1; i < whRows.length; i++) {
      var detailsStore = String(whRows[i][0] || '').trim();
      var deptCode = String(whRows[i][1] || '').trim().toUpperCase();
      var whCode = String(whRows[i][2] || '').trim();
      var siteCode = String(whRows[i][3] || '').trim();
      var reason = String(whRows[i][4] || '').trim();
      var rCode = String(whRows[i][5] || '').trim();
      var whMJ = String(whRows[i][6] || '').trim();
      var festiveWarehouse = festiveWarehouseColumn >= 0
        ? String(whRows[i][festiveWarehouseColumn] || '').trim()
        : '';

      if (reason && rCode && !reasonCodes.some(function(r) { return r.code === rCode; })) {
        reasonCodes.push({ name: reason, code: rCode });
      }

      if (!deptCode && !detailsStore) continue;

      // Tìm thông tin chi tiết trong StoreConfigs
      var scRow = storeConfigMap[detailsStore.toLowerCase()] || 
                  storeConfigMap[deptCode.toLowerCase()] || 
                  null;

      // Phân loại hình hoạt động
      var type = 'POS_RETAIL';
      var uDept = deptCode.toUpperCase();
      var uName = (detailsStore + ' ' + (scRow ? scRow[3] : '')).toUpperCase();
      if (uDept.indexOf('KIT-') === 0 || uName.indexOf('LOUNGE') !== -1 || uName.indexOf('BAKERY') !== -1) {
        type = 'LOUNGE';
      } else if (uDept.indexOf('WH-MB') === 0 || uDept.indexOf('WH-MN') === 0 || uDept === 'S01_17' || uDept === 'S02_14' || uName.indexOf('KHO TỔNG') !== -1 || uName.indexOf('CENTRAL') !== -1) {
        type = 'CENTRAL_WH';
      } else if (uDept.indexOf('COLD') !== -1 || uName.indexOf('KHO LẠNH') !== -1) {
        type = 'COLD_STORAGE';
      } else if (uDept.indexOf('HOF') !== -1 || uName.indexOf('HEAD OFFICE') !== -1 || uName.indexOf('TRỤ SỞ') !== -1) {
        type = 'HEAD_OFFICE';
      } else if (uDept.indexOf('TRANSIT') !== -1 || uName.indexOf('TRUNG CHUYỂN') !== -1) {
        type = 'TRANSIT_WH';
      }

      var address = scRow ? String(scRow[2] || '').trim() : '';
      var city = '';
      var testStr = (address + ' ' + detailsStore + ' ' + siteCode + ' ' + deptCode).toUpperCase();
      if (testStr.indexOf('HÀ NỘI') !== -1 || testStr.indexOf('HANOI') !== -1 || siteCode.indexOf('HANA') === 0 || testStr.indexOf('XUÂN DIỆU') !== -1 || testStr.indexOf('LONG BIÊN') !== -1) {
        city = 'Hà Nội';
      } else if (testStr.indexOf('HỒ CHÍ MINH') !== -1 || testStr.indexOf('HCM') !== -1 || siteCode.indexOf('SGNA') === 0 || testStr.indexOf('THẢO ĐIỀN') !== -1 || testStr.indexOf('PHÚ MỸ HƯNG') !== -1) {
        city = 'TP. Hồ Chí Minh';
      }

      var bObj = {
        code: deptCode || detailsStore,
        detailsStore: detailsStore,
        warehouseCode: whCode || '',
        site: siteCode,
        warehouseMJ: whMJ,
        festiveWarehouse: festiveWarehouse,
        name: scRow ? String(scRow[3] || detailsStore) : detailsStore,
        companyName: scRow ? String(scRow[1] || '') : '',
        type: type,
        address: address,
        city: city,
        taxCode: scRow ? String(scRow[4] || '') : '',
        phone: scRow ? String(scRow[5] || '') : '',
        manager: '',
        footerText: scRow ? String(scRow[6] || '') : '',
        bankCode: scRow && scRow[7] ? String(scRow[7]) : '',
        bankAccount: scRow && scRow[8] ? String(scRow[8]) : '',
        accountHolder: scRow && scRow[9] ? String(scRow[9]) : '',
        bankBin: scRow && scRow[10] ? String(scRow[10]) : '',
        minStock: 0,
        maxStock: 0,
        isActive: false
      };

      branches.push(bObj);
    }

    // Đọc thêm các dòng StoreConfigs chưa có trong Config_Warehouse (nếu có)
    for (var k = 1; k < cfgRows.length; k++) {
      var uStore = String(cfgRows[k][0] || '').trim();
      var bName = String(cfgRows[k][3] || uStore).trim();
      if (!uStore) continue;
      var already = branches.some(function(b) {
        return b.detailsStore.toLowerCase() === uStore.toLowerCase() ||
               b.name.toLowerCase() === bName.toLowerCase();
      });
      if (!already) {
        var extraAddress = String(cfgRows[k][2] || '');
        var extraAddrUpper = extraAddress.toUpperCase();
        var extraCity = '';
        if (extraAddrUpper.indexOf('HÀ NỘI') !== -1 || extraAddrUpper.indexOf('HANOI') !== -1) {
          extraCity = 'Hà Nội';
        } else if (extraAddrUpper.indexOf('HỒ CHÍ MINH') !== -1 || extraAddrUpper.indexOf('HCM') !== -1) {
          extraCity = 'TP. Hồ Chí Minh';
        }
        branches.push({
          code: uStore,
          detailsStore: uStore,
          warehouseCode: '',
          site: '',
          warehouseMJ: '',
          festiveWarehouse: '',
          name: bName,
          companyName: String(cfgRows[k][1] || ''),
          type: uStore.toLowerCase().indexOf('office') !== -1 ? 'HEAD_OFFICE' : 'POS_RETAIL',
          address: extraAddress,
          city: extraCity,
          taxCode: String(cfgRows[k][4] || ''),
          phone: String(cfgRows[k][5] || ''),
          manager: '',
          footerText: String(cfgRows[k][6] || ''),
          bankCode: String(cfgRows[k][7] || ''),
          bankAccount: String(cfgRows[k][8] || ''),
          accountHolder: String(cfgRows[k][9] || ''),
          bankBin: String(cfgRows[k][10] || ''),
          minStock: 0,
          maxStock: 0,
          isActive: false
        });
      }
    }

    if (branches.length > 0) branches[0].isActive = true;

    return {
      success: true,
      branches: branches,
      reasonCodes: reasonCodes
    };
  } catch (err) {
    Logger.log("getBranchNetworkFullData error: " + err.toString());
    return { success: false, error: err.toString(), branches: [] };
  }
}

function saveBranchNetworkItem(token, branch) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    if (!branch || !branch.code) {
      throw new Error('VALIDATION: Mã chi nhánh (Dept) không được để trống.');
    }
    var ss = getPurchaseSpreadsheet_();

    var deptCode = String(branch.code || '').trim().toUpperCase();
    var detailsStore = String(branch.detailsStore || branch.name || deptCode).trim();
    var warehouse = String(branch.warehouseCode || '').trim();
    var site = String(branch.site || '').trim();
    var warehouseMJ = String(branch.warehouseMJ || '').trim();
    var festiveWarehouse = String(branch.festiveWarehouse || '').trim().toUpperCase();
    var oldCode = branch.oldCode ? String(branch.oldCode).trim().toUpperCase() : null;
    var oldDetailsStore = branch.oldDetailsStore ? String(branch.oldDetailsStore).trim() : null;

    // 1. Cập nhật Sheet Config_Warehouse
    var whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    if (!whSheet) {
      whSheet = ss.insertSheet(WAREHOUSE_CONFIG);
      whSheet.appendRow(["Details Store", "Dept", "Warehouse", "Site", "Details", "Reason Code", "Warehouse_MJ", "Festive Warehouse"]);
    }

    var whData = whSheet.getDataRange().getValues();
    var whHeaders = whData.length ? whData[0].map(function(value) { return String(value || '').trim(); }) : [];
    var festiveWarehouseColumn = whHeaders.findIndex(function(value) {
      return value.toUpperCase() === 'FESTIVE WAREHOUSE';
    });
    if (festiveWarehouseColumn < 0) {
      if (whSheet.getLastColumn() >= 8 && whHeaders[7]) {
        throw new Error('SCHEMA_MISMATCH: Cột H đã được sử dụng; không thể thêm Festive Warehouse.');
      }
      festiveWarehouseColumn = 7;
      whSheet.getRange(1, festiveWarehouseColumn + 1).setValue("Festive Warehouse");
    }

    var whTargetRow = -1;
    for (var i = 1; i < whData.length; i++) {
      var rDept = String(whData[i][1] || '').trim().toUpperCase();
      var rStore = String(whData[i][0] || '').trim();
      if ((oldCode && rDept === oldCode) || 
          (oldDetailsStore && rStore.toLowerCase() === oldDetailsStore.toLowerCase()) ||
          rDept === deptCode || 
          rStore.toLowerCase() === detailsStore.toLowerCase()) {
        whTargetRow = i + 1;
        break;
      }
    }

    if (whTargetRow > 0) {
      // Cập nhật dòng: nếu dòng <= 9 giữ nguyên cột E (Details) và F (Reason Code)
      whSheet.getRange(whTargetRow, 1).setValue(detailsStore);
      whSheet.getRange(whTargetRow, 2).setValue(deptCode);
      whSheet.getRange(whTargetRow, 3).setValue(warehouse);
      whSheet.getRange(whTargetRow, 4).setValue(site);
      whSheet.getRange(whTargetRow, 7).setValue(warehouseMJ);
      whSheet.getRange(whTargetRow, festiveWarehouseColumn + 1).setValue(festiveWarehouse);
    } else {
      // Thêm dòng mới
      var newWarehouseRow = [detailsStore, deptCode, warehouse, site, "", "", warehouseMJ];
      newWarehouseRow[festiveWarehouseColumn] = festiveWarehouse;
      whSheet.appendRow(newWarehouseRow);
    }

    // 2. Cập nhật Sheet StoreConfigs
    var cfgSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    if (!cfgSheet) {
      cfgSheet = ss.insertSheet(CONFIG_SHEET);
      cfgSheet.appendRow(["Username", "CompanyName", "Address", "BranchName", "MST", "Hotline", "FooterText", "BankName", "BankAccount", "AccountHolder", "BankBin"]);
    }

    var cfgData = cfgSheet.getDataRange().getValues();
    var cfgTargetRow = -1;
    for (var j = 1; j < cfgData.length; j++) {
      var cUser = String(cfgData[j][0] || '').trim();
      if ((oldDetailsStore && cUser.toLowerCase() === oldDetailsStore.toLowerCase()) ||
          cUser.toLowerCase() === detailsStore.toLowerCase() ||
          cUser.toUpperCase() === deptCode) {
        cfgTargetRow = j + 1;
        break;
      }
    }

    var storeRowData = [
      detailsStore,
      branch.companyName || "",
      branch.address || "",
      branch.name || branch.branchName || detailsStore,
      branch.taxCode || branch.mst || "",
      branch.phone || branch.hotline || "",
      branch.footerText || "",
      branch.bankCode || branch.bankName || "",
      branch.bankAccount || "",
      branch.accountHolder || "",
      branch.bankBin || ""
    ];

    if (cfgTargetRow > 0) {
      cfgSheet.getRange(cfgTargetRow, 1, 1, storeRowData.length).setValues([storeRowData]);
    } else {
      cfgSheet.appendRow(storeRowData);
    }

    return { 
      success: true, 
      message: "✓ Đã lưu thành công chi nhánh [" + (branch.name || detailsStore) + "] vào Config_Warehouse & StoreConfigs!"
    };
  } catch (err) {
    Logger.log("saveBranchNetworkItem error: " + err.toString());
    return { success: false, error: err.toString() };
  }
}

function deleteBranchNetworkItem(token, branchCode, detailsStore) {
  try {
    purchaseRequireActor_(token, ['admin', 'superadmin']);
    var ss = getPurchaseSpreadsheet_();
    var bCode = String(branchCode || '').trim().toUpperCase();
    var bStore = String(detailsStore || '').trim().toLowerCase();

    // 1. Xóa khỏi Config_Warehouse
    var whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    if (whSheet && whSheet.getLastRow() > 1) {
      var whData = whSheet.getDataRange().getValues();
      for (var i = whData.length - 1; i >= 1; i--) {
        var rDept = String(whData[i][1] || '').trim().toUpperCase();
        var rStore = String(whData[i][0] || '').trim().toLowerCase();
        if ((bCode && rDept === bCode) || (bStore && rStore === bStore)) {
          var rowNum = i + 1;
          // Nếu dòng <= 9 có Reason Code ở cột E, F thì chỉ xóa nội dung kho ở A, B, C, D, G
          if (rowNum <= 9 && (whData[i][4] || whData[i][5])) {
            whSheet.getRange(rowNum, 1, 1, 4).setValues([["", "", "", ""]]);
            whSheet.getRange(rowNum, 7).setValue("");
            if (whSheet.getLastColumn() >= 8) whSheet.getRange(rowNum, 8).setValue("");
          } else {
            whSheet.deleteRow(rowNum);
          }
          break;
        }
      }
    }

    // 2. Xóa khỏi StoreConfigs
    var cfgSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    if (cfgSheet && cfgSheet.getLastRow() > 1) {
      var cfgData = cfgSheet.getDataRange().getValues();
      for (var j = cfgData.length - 1; j >= 1; j--) {
        var cUser = String(cfgData[j][0] || '').trim().toLowerCase();
        if ((bStore && cUser === bStore) || (bCode && cUser === bCode.toLowerCase())) {
          cfgSheet.deleteRow(j + 1);
          break;
        }
      }
    }

    return { success: true, message: "✓ Đã xóa chi nhánh khỏi Google Sheets thành công!" };
  } catch (err) {
    Logger.log("deleteBranchNetworkItem error: " + err.toString());
    return { success: false, error: err.toString() };
  }
}

/* ==========================================================================
   4. IMPORT EXCEL CHUNKING (GIỮ NGUYÊN)
   ========================================================================== */
function importDataChunk(data, isFirstChunk) {
  const ss = getMasterSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME) || ss.getSheetByName("Query result") || ss.getSheetByName("Master Data");
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (isFirstChunk) sheet.clearContents();
  
  if (data && data.length > 0) {
    const startRow = isFirstChunk ? 1 : sheet.getLastRow() + 1;
    const maxCols = Math.max(...data.map(r => r.length));
    const uniformData = data.map(r => {
        const row = new Array(maxCols).fill("");
        r.forEach((val, i) => row[i] = val);
        return row;
    });
    sheet.getRange(startRow, 1, uniformData.length, maxCols).setValues(uniformData);
  }
  return "OK";
}

/* =========================================
   DELIVERY NOTE MANAGEMENT (JSON SUPPORT)
   ========================================= */

function deliveryResolveWarehouse_(actor, requestedCode, requireFestive) {
  var code = String(requestedCode || '').trim().toUpperCase();
  if (!code || code === 'ALL') throw new Error('INVALID_BRANCH: Cần chọn một mã kho cụ thể.');
  var mappings = warehouseFestiveMappingsOrEmpty_();
  var festiveMapping = mappings.find(function(item) { return item.code === code; });
  if (requireFestive && !festiveMapping) {
    throw new Error('INVALID_BRANCH: Mã kho không phải kho Festive.');
  }
  return warehouseResolveAuthorizedWarehouse_(actor, code, mappings);
}

function deliveryAuthorizedWarehouseOptions_(actor) {
  var options = [];
  var seen = {};
  getAuthorizedStoreListForActor_(actor).forEach(function(store) {
    var code = String(store.code || '').trim().toUpperCase();
    if (!code || seen[code]) return;
    seen[code] = true;
    options.push({ code: code, name: String(store.fullName || store.name || code), isFestive: false });
  });
  warehouseFestiveMappingsOrEmpty_().forEach(function(mapping) {
    var code = String(mapping.code || '').trim().toUpperCase();
    if (!code || seen[code] || !purchaseBranchAllowed_(actor, mapping.branch)) return;
    seen[code] = true;
    options.push({ code: code, name: String(mapping.name || code) + ' (Festive)', isFestive: true });
  });
  return options;
}

function getDeliveryWarehouseOptions(token) {
  var actor = purchaseRequireActor_(token);
  return { warehouses: deliveryAuthorizedWarehouseOptions_(actor) };
}

function deliveryEnsureSheet_(spreadsheet) {
  var sheet = spreadsheet.getSheetByName(DELIVERY_SHEET);
  if (!sheet) sheet = spreadsheet.insertSheet(DELIVERY_SHEET);
  if (sheet.getLastRow() < 1) {
    sheet.appendRow(["Date", "ID", "Customer", "Total", "Deposit", "CreatedBy", "Contact", "Discount", "Detail Items (JSON)", "Store", "IdempotencyKey", "Metadata"]);
  } else {
    ensureStoreColumn(sheet);
    if (sheet.getLastColumn() < 11) {
      sheet.getRange(1, 11, 1, 1).setValue("IdempotencyKey");
    }
    if (sheet.getLastColumn() < 12) {
      sheet.getRange(1, 12, 1, 1).setValue("Metadata");
    }
  }
  return sheet;
}

function deliverySerializeMetadata_(data) {
  var payload = {
    address: String((data && data.address) || ''),
    shipping: String((data && data.shipping) || '0'),
    isCompany: Boolean(data && data.isCompany),
    compName: String((data && data.compName) || ''),
    compTax: String((data && data.compTax) || ''),
    compAddr: String((data && data.compAddr) || ''),
    payMethod: String((data && data.payMethod) || 'cash'),
    bankRef: String((data && data.bankRef) || ''),
    poRef: String((data && data.poRef) || ''),
    datePay: String((data && data.datePay) || ''),
    mode: String((data && data.mode) || 'cart'),
    manDesc: String((data && data.manDesc) || ''),
    manQty: String((data && data.manQty) || '1'),
    manAmount: String((data && data.manAmount) || '0')
  };
  return JSON.stringify(payload);
}

function deliveryParseMetadata_(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  var text = String(raw || '').trim();
  if (!text || text.charAt(0) !== '{') return {};
  try {
    var parsed = JSON.parse(text);
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (ignored) {
    return {};
  }
}

function deliveryBuildItemsJson_(data) {
  return Array.isArray(data && data.items) ? JSON.stringify(data.items) : JSON.stringify([{
    name: (data && data.manDesc) || "Manual Item",
    qty: (data && data.manQty) || 1,
    unit: "Lô",
    price: (data && data.manAmount) || 0,
    total: (data && data.manAmount) || 0
  }]);
}

function deliveryNextIdForWarehouse_(sheet, warehouseCode) {
  var prefix = String(warehouseCode || '').trim().toUpperCase() + '-DN';
  var highest = 0;
  if (!sheet) return prefix + '00001';
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 2, lastRow - 1, 1).getValues().forEach(function(row) {
      var id = String(row[0] || '').trim().toUpperCase();
      if (id.indexOf(prefix) !== 0) return;
      var suffix = id.slice(prefix.length);
      if (!/^\d+$/.test(suffix)) return;
      var value = Number(suffix);
      if (isFinite(value) && value > highest) highest = value;
    });
  }
  return prefix + String(highest + 1).padStart(5, '0');
}

function deliveryPreviewNextId_(warehouseCode) {
  var sheet = getPurchaseSpreadsheet_().getSheetByName(DELIVERY_SHEET);
  return deliveryNextIdForWarehouse_(sheet, warehouseCode);
}

function getNextDeliveryId(token, warehouseCode) {
  var actor = purchaseRequireActor_(token);
  var warehouse = deliveryResolveWarehouse_(actor, warehouseCode, false);
  return deliveryPreviewNextId_(warehouse.code);
}

function getNextFestiveDeliveryId(token, festiveWarehouse) {
  var actor = purchaseRequireActor_(token);
  var warehouse = deliveryResolveWarehouse_(actor, festiveWarehouse, true);
  return deliveryPreviewNextId_(warehouse.code);
}

function saveDeliveryNote(token, data) {
  try {
    var actor = purchaseRequireActor_(token);
    if (!data || typeof data !== 'object') throw new Error('VALIDATION: Thiếu dữ liệu phiếu giao hàng.');
    var warehouse = deliveryResolveWarehouse_(actor, data.store, false);
    return saveDeliveryNote_(data, warehouse);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

function saveFestiveDeliveryNote(token, data) {
  try {
    var actor = purchaseRequireActor_(token);
    if (!data || typeof data !== 'object') throw new Error('VALIDATION: Thiếu dữ liệu phiếu giao hàng.');
    var warehouse = deliveryResolveWarehouse_(actor, data.store || data.festiveWarehouse, true);
    return saveDeliveryNote_(data, warehouse);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

function deliveryWriteLockKey_(spreadsheet, warehouseCode) {
  var ssId = (spreadsheet && typeof spreadsheet.getId === 'function' && spreadsheet.getId()) || 'ACTIVE';
  var wh = String(warehouseCode || '').trim().toUpperCase() || 'DEFAULT';
  return 'DELIVERY_WRITE_LOCK:' + ssId + ':' + wh;
}

function deliveryAcquireCacheLock_(lockKey, timeoutMs) {
  var cache;
  try {
    if (typeof CacheService === 'undefined' || typeof CacheService.getScriptCache !== 'function') {
      return { available: false, acquired: false };
    }
    cache = CacheService.getScriptCache();
    if (!cache || typeof cache.get !== 'function' || typeof cache.put !== 'function') {
      return { available: false, acquired: false };
    }
  } catch (cacheError) {
    return { available: false, acquired: false };
  }

  var ownerToken = (typeof Utilities !== 'undefined' && typeof Utilities.getUuid === 'function')
    ? Utilities.getUuid()
    : (String(Date.now()) + '-' + String(Math.random()).slice(2));
  var canSleep = typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function';
  var deadline = Date.now() + (Number(timeoutMs) || 15000);

  while (true) {
    if (!cache.get(lockKey)) {
      cache.put(lockKey, ownerToken, 45);
      if (canSleep) Utilities.sleep(40);
      if (cache.get(lockKey) === ownerToken) {
        return { available: true, acquired: true, cache: cache, key: lockKey, owner: ownerToken };
      }
    }
    if (!canSleep || Date.now() >= deadline) break;
    Utilities.sleep(120 + Math.floor(Math.random() * 120));
  }
  return { available: true, acquired: false, cache: cache, key: lockKey, owner: ownerToken };
}

function deliveryReleaseCacheLock_(lease) {
  if (!lease || !lease.acquired || !lease.cache) return;
  try {
    if (lease.cache.get(lease.key) === lease.owner) {
      lease.cache.remove(lease.key);
    }
  } catch (ignored) {}
}

function deliveryVerifyOrRepairAppendedId_(sheet, warehouseCode, assignedId, idempotencyKey) {
  var currentId = String(assignedId || '').trim().toUpperCase();
  for (var attempt = 0; attempt < 3; attempt++) {
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return currentId;
    var rows = sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), 11)).getValues();
    var matches = [];
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][1] || '').trim().toUpperCase() === currentId) {
        matches.push(i + 2);
      }
    }
    if (matches.length <= 1) return currentId;

    var ourRowNumber = -1;
    if (idempotencyKey) {
      for (var j = matches.length - 1; j >= 0; j--) {
        if (String(rows[matches[j] - 2][10] || '').trim() === idempotencyKey) {
          ourRowNumber = matches[j];
          break;
        }
      }
    }
    if (ourRowNumber < 0) ourRowNumber = matches[matches.length - 1];
    if (ourRowNumber === matches[0]) return currentId;

    currentId = deliveryNextIdForWarehouse_(sheet, warehouseCode);
    sheet.getRange(ourRowNumber, 2, 1, 1).setValue(currentId);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
  }
  return currentId;
}

function deliveryAcquireWriteLock_(spreadsheet, warehouseCode) {
  var lockKey = deliveryWriteLockKey_(spreadsheet, warehouseCode);
  var scriptLock = typeof LockService !== 'undefined' ? LockService.getScriptLock() : null;
  var scriptLockAcquired = false;
  if (scriptLock) {
    try {
      if (typeof scriptLock.tryLock === 'function') {
        scriptLockAcquired = scriptLock.tryLock(1500);
      } else if (typeof scriptLock.waitLock === 'function') {
        scriptLock.waitLock(1500);
        scriptLockAcquired = true;
      }
    } catch (scriptLockError) {
      scriptLockAcquired = false;
      if (typeof Logger !== 'undefined' && typeof Logger.log === 'function') {
        Logger.log('Proceeding with delivery cache lock while ScriptLock is busy: ' + String(scriptLockError && scriptLockError.message || scriptLockError));
      }
    }
  }
  var cacheLock = deliveryAcquireCacheLock_(lockKey, 15000);
  if ((cacheLock.available && !cacheLock.acquired) || (!cacheLock.available && !scriptLockAcquired)) {
    throw new Error('Delivery lock timeout: Hệ thống đang bận, vui lòng thử lại sau giây lát.');
  }
  return { scriptLock: scriptLock, scriptLockAcquired: scriptLockAcquired, cacheLock: cacheLock };
}

function deliveryReleaseWriteLock_(lockCtx) {
  if (!lockCtx) return;
  deliveryReleaseCacheLock_(lockCtx.cacheLock);
  if (lockCtx.scriptLockAcquired && lockCtx.scriptLock && typeof lockCtx.scriptLock.releaseLock === 'function') {
    try { lockCtx.scriptLock.releaseLock(); } catch (ignored) {}
  }
}

function saveDeliveryNote_(data, warehouse) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var lockCtx = null;
  try {
    lockCtx = deliveryAcquireWriteLock_(spreadsheet, warehouse.code);

    var sheet = deliveryEnsureSheet_(spreadsheet);
    var idempotencyKey = String(data.idempotencyKey || '').trim();
    if (idempotencyKey) {
      var existingRows = sheet.getLastRow() > 1
        ? sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 11)).getValues()
        : [];
      for (var i = existingRows.length - 1; i >= 0; i--) {
        if (String(existingRows[i][10] || '').trim() === idempotencyKey &&
            String(existingRows[i][9] || '').trim().toUpperCase() === warehouse.code) {
          return { success: true, newId: String(existingRows[i][1] || ''), duplicate: true };
        }
      }
    }
    var newId = deliveryNextIdForWarehouse_(sheet, warehouse.code);
    var now = new Date();
    var dateStr = Utilities.formatDate(now, getSystemTimeZone_(), "yyyy-MM-dd HH:mm");
    var itemsJSON = deliveryBuildItemsJson_(data);
    var metadataJSON = deliverySerializeMetadata_(data);

    sheet.appendRow([
      "'" + dateStr,
      newId,
      data.customerName,
      data.grandTotal,
      data.deposit,
      data.deliverer,
      "'" + (data.contact || ''),
      data.discPercent,
      itemsJSON,
      warehouse.code,
      idempotencyKey,
      metadataJSON
    ]);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    if (!lockCtx.scriptLockAcquired) {
      newId = deliveryVerifyOrRepairAppendedId_(sheet, warehouse.code, newId, idempotencyKey);
    }
    return { success: true, newId: newId };
  } catch (error) {
    var message = String(error && error.message || error);
    if (/lock|kh\u00f3a|timeout|qu\u00e1 l\u00e2u/i.test(message)) {
      message = 'Delivery lock timeout: H\u1ec7 th\u1ed1ng \u0111ang b\u1eadn, vui l\u00f2ng th\u1eed l\u1ea1i sau gi\u00e2y l\u00e1t.';
    }
    return { success: false, error: message };
  } finally {
    deliveryReleaseWriteLock_(lockCtx);
  }
}

function deliveryFormatDateValue_(val) {
  if (val instanceof Date && !isNaN(val.getTime()) && typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
    return Utilities.formatDate(val, getSystemTimeZone_(), 'yyyy-MM-dd HH:mm');
  }
  return String(val || '').replace(/^'/, '');
}

function deliveryListForWarehouses_(warehouseCodes, includeUnscoped) {
  var sheet = getPurchaseSpreadsheet_().getSheetByName(DELIVERY_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 12)).getValues();
  var allowed = {};
  warehouseCodes.forEach(function(code) { allowed[String(code).toUpperCase()] = true; });
  var result = [];
  for (var i = values.length - 1; i >= 0; i--) {
    var row = values[i];
    var rowStore = String(row[9] || '').trim().toUpperCase();
    if (rowStore ? !allowed[rowStore] : !includeUnscoped) continue;
    var meta = deliveryParseMetadata_(row[11]);
    var itemCount = 0;
    if (row[8] && String(row[8]).charAt(0) === '[') {
      try {
        var parsedItems = JSON.parse(String(row[8]));
        if (Array.isArray(parsedItems)) itemCount = parsedItems.length;
      } catch (ignored) {}
    }
    result.push({
      date: deliveryFormatDateValue_(row[0]),
      id: row[1],
      customer: row[2],
      total: row[3],
      deposit: row[4],
      createdBy: row[5],
      contact: String(row[6] || '').replace(/^'/, ''),
      discount: row[7],
      store: rowStore,
      address: meta.address || '',
      shipping: meta.shipping || '0',
      payMethod: meta.payMethod || 'cash',
      isCompany: Boolean(meta.isCompany),
      itemCount: itemCount
    });
    if (result.length >= 200) break;
  }
  return result;
}

function getDeliveryList(token, warehouseCode) {
  var actor = purchaseRequireActor_(token);
  var warehouseCodes;
  if (warehouseCode && String(warehouseCode).trim().toUpperCase() !== 'ALL') {
    warehouseCodes = [deliveryResolveWarehouse_(actor, warehouseCode, false).code];
  } else if (String(warehouseCode || '').trim().toUpperCase() === 'ALL' && !actor.isGlobal) {
    throw new Error('FORBIDDEN: Không có quyền xem phiếu giao hàng của tất cả kho.');
  } else {
    warehouseCodes = deliveryAuthorizedWarehouseOptions_(actor).map(function(item) { return item.code; });
  }
  return deliveryListForWarehouses_(warehouseCodes, actor.isGlobal);
}

function getDeliveryNoteDetail(dnId, token) {
  var actor = purchaseRequireActor_(token);
  var sheet = getPurchaseSpreadsheet_().getSheetByName(DELIVERY_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return { success: false, message: 'Không tìm thấy phiếu: ' + dnId };
  var values = sheet.getDataRange().getValues();
  var target = String(dnId || '').trim().toUpperCase();
  for (var i = values.length - 1; i >= 1; i--) {
    var row = values[i];
    if (String(row[1] || '').trim().toUpperCase() !== target) continue;
    var rowStore = String(row[9] || '').trim().toUpperCase();
    if (!rowStore && !actor.isGlobal) return { success: false, message: 'Không tìm thấy phiếu: ' + dnId };
    if (rowStore) {
      try {
        deliveryResolveWarehouse_(actor, rowStore, false);
      } catch (error) {
        var errorMessage = String(error && error.message || error);
        if (errorMessage.indexOf('FORBIDDEN:') === 0 || errorMessage.indexOf('INVALID_BRANCH:') === 0) {
          return { success: false, message: 'Không tìm thấy phiếu: ' + dnId };
        }
        throw error;
      }
    }

    var items = [];
    if (row[8] && String(row[8]).charAt(0) === '[') {
      try {
        items = JSON.parse(String(row[8]));
      } catch (error) {
        return { success: false, message: 'Dữ liệu chi tiết phiếu giao hàng không hợp lệ.' };
      }
      if (!Array.isArray(items)) return { success: false, message: 'Dữ liệu chi tiết phiếu giao hàng không hợp lệ.' };
    }
    var meta = deliveryParseMetadata_(row[11]);
    return {
      success: true,
      data: {
        date: deliveryFormatDateValue_(row[0]),
        id: row[1],
        customerName: row[2],
        grandTotal: row[3],
        deposit: row[4],
        deliverer: row[5],
        contact: String(row[6] || '').replace(/^'/, ''),
        discPercent: row[7],
        items: items,
        store: rowStore,
        address: meta.address || '',
        shipping: meta.shipping || '0',
        isCompany: Boolean(meta.isCompany),
        compName: meta.compName || '',
        compTax: meta.compTax || '',
        compAddr: meta.compAddr || '',
        payMethod: meta.payMethod || 'cash',
        bankRef: meta.bankRef || '',
        poRef: meta.poRef || '',
        datePay: meta.datePay || '',
        mode: meta.mode || 'cart',
        manDesc: meta.manDesc || '',
        manQty: meta.manQty || '1',
        manAmount: meta.manAmount || '0'
      }
    };
  }
  return { success: false, message: 'Không tìm thấy phiếu: ' + dnId };
}

function getFestiveDeliveryList(token, festiveWarehouse) {
  var actor = purchaseRequireActor_(token);
  var requested = String(festiveWarehouse || '').trim().toUpperCase();
  if (!requested || requested === 'ALL') {
    var festiveCodes = deliveryAuthorizedWarehouseOptions_(actor)
      .filter(function(item) { return item.isFestive === true; })
      .map(function(item) { return item.code; });
    return deliveryListForWarehouses_(festiveCodes, false);
  }
  var warehouse = deliveryResolveWarehouse_(actor, festiveWarehouse, true);
  return deliveryListForWarehouses_([warehouse.code], false);
}

function getFestiveDeliveryNoteDetail(token, dnId) {
  var result = getDeliveryNoteDetail(dnId, token);
  if (!result.success || !warehouseIsFestiveWarehouseCode_(result.data.store)) {
    return { success: false, message: 'Không tìm thấy phiếu: ' + dnId };
  }
  return result;
}

function deliveryFindRowIndexById_(sheet, targetId) {
  var lastRow = sheet ? sheet.getLastRow() : 0;
  if (lastRow < 2) return -1;
  var cols = Math.max(sheet.getLastColumn(), 12);
  var values = sheet.getRange(2, 1, lastRow - 1, cols).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][1] || '').trim().toUpperCase() === targetId) {
      return { rowNumber: i + 2, row: values[i] };
    }
  }
  return -1;
}

function updateDeliveryNote_(actor, data, requireFestive) {
  if (!data || typeof data !== 'object') throw new Error('VALIDATION: Thiếu dữ liệu phiếu giao hàng.');
  var targetId = String(data.id || '').trim().toUpperCase();
  if (!targetId) throw new Error('VALIDATION: Thiếu mã số phiếu giao hàng cần cập nhật.');

  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = deliveryEnsureSheet_(spreadsheet);
  var match = deliveryFindRowIndexById_(sheet, targetId);
  if (match === -1) {
    return { success: false, error: 'Không tìm thấy phiếu giao hàng: ' + targetId };
  }

  var rowStore = String(match.row[9] || '').trim().toUpperCase();
  if (!rowStore) {
    if (requireFestive || !actor.isGlobal) {
      throw new Error('FORBIDDEN: Không có quyền chỉnh sửa phiếu giao hàng này.');
    }
  } else {
    deliveryResolveWarehouse_(actor, rowStore, requireFestive);
  }

  var lockCtx = null;
  try {
    lockCtx = deliveryAcquireWriteLock_(spreadsheet, rowStore || 'LEGACY');
    var lockedMatch = deliveryFindRowIndexById_(sheet, targetId);
    if (lockedMatch === -1) {
      return { success: false, error: 'Không tìm thấy phiếu giao hàng: ' + targetId };
    }
    var rowNumber = lockedMatch.rowNumber;
    var preservedId = String(lockedMatch.row[1] || targetId);
    var itemsJSON = deliveryBuildItemsJson_(data);
    var metadataJSON = deliverySerializeMetadata_(data);

    sheet.getRange(rowNumber, 3, 1, 7).setValues([[
      data.customerName,
      data.grandTotal,
      data.deposit,
      data.deliverer,
      "'" + (data.contact || ''),
      data.discPercent,
      itemsJSON
    ]]);
    sheet.getRange(rowNumber, 12, 1, 1).setValue(metadataJSON);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    return { success: true, newId: preservedId, updated: true };
  } catch (error) {
    var message = String(error && error.message || error);
    if (/lock|kh\u00f3a|timeout|qu\u00e1 l\u00e2u/i.test(message)) {
      message = 'Delivery lock timeout: H\u1ec7 th\u1ed1ng \u0111ang b\u1eadn, vui l\u00f2ng th\u1eed l\u1ea1i sau gi\u00e2y l\u00e1t.';
    }
    return { success: false, error: message };
  } finally {
    deliveryReleaseWriteLock_(lockCtx);
  }
}

function updateDeliveryNote(token, data) {
  try {
    var actor = purchaseRequireActor_(token);
    return updateDeliveryNote_(actor, data, false);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

function updateFestiveDeliveryNote(token, data) {
  try {
    var actor = purchaseRequireActor_(token);
    return updateDeliveryNote_(actor, data, true);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

function deleteDeliveryNote_(actor, dnId, requireFestive) {
  var targetId = String(dnId || '').trim().toUpperCase();
  if (!targetId) throw new Error('VALIDATION: Thiếu mã số phiếu giao hàng cần xóa.');

  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(DELIVERY_SHEET);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: false, error: 'Không tìm thấy phiếu giao hàng: ' + targetId };
  }
  var match = deliveryFindRowIndexById_(sheet, targetId);
  if (match === -1) {
    return { success: false, error: 'Không tìm thấy phiếu giao hàng: ' + targetId };
  }

  var rowStore = String(match.row[9] || '').trim().toUpperCase();
  if (!rowStore) {
    if (requireFestive || !actor.isGlobal) {
      throw new Error('FORBIDDEN: Không có quyền xóa phiếu giao hàng này.');
    }
  } else {
    deliveryResolveWarehouse_(actor, rowStore, requireFestive);
  }

  var lockCtx = null;
  try {
    lockCtx = deliveryAcquireWriteLock_(spreadsheet, rowStore || 'LEGACY');
    var lockedMatch = deliveryFindRowIndexById_(sheet, targetId);
    if (lockedMatch === -1) {
      return { success: false, error: 'Không tìm thấy phiếu giao hàng: ' + targetId };
    }
    var deletedId = String(lockedMatch.row[1] || targetId);
    sheet.deleteRow(lockedMatch.rowNumber);
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    return { success: true, deletedId: deletedId };
  } catch (error) {
    var message = String(error && error.message || error);
    if (/lock|kh\u00f3a|timeout|qu\u00e1 l\u00e2u/i.test(message)) {
      message = 'Delivery lock timeout: H\u1ec7 th\u1ed1ng \u0111ang b\u1eadn, vui l\u00f2ng th\u1eed l\u1ea1i sau gi\u00e2y l\u00e1t.';
    }
    return { success: false, error: message };
  } finally {
    deliveryReleaseWriteLock_(lockCtx);
  }
}

function deleteDeliveryNote(token, dnId) {
  try {
    var actor = purchaseRequireActor_(token);
    return deleteDeliveryNote_(actor, dnId, false);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

function deleteFestiveDeliveryNote(token, dnId) {
  try {
    var actor = purchaseRequireActor_(token);
    return deleteDeliveryNote_(actor, dnId, true);
  } catch (error) {
    return { success: false, error: String(error && error.message || error) };
  }
}

/* =========================================
   BACKEND: XỬ LÝ SỔ 3 BƯỚC (OPTIMIZED)
   ========================================= */

/* =========================================
   2. LƯU VÀO SỔ LOG & LẤY DỮ LIỆU SỔ 3 BƯỚC
   ========================================= */

// getMasterDataSheet_() đã được khai báo ở phần Cấu hình Master Data phía trên (hỗ trợ CSDL ngoài theo ID)

// Helper: Xây dựng bản đồ Master Data để bổ sung thông tin (Brand, Origin, Cat2, Cat3, Cat5, Unit)
function buildMasterDataLookupMap_() {
  const map = {};
  try {
    const sheet = getMasterDataSheet_();
    if (!sheet || sheet.getLastRow() < 2) return map;
    
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(h => String(h || '').trim());
    const headersLow = headers.map(h => h.toLowerCase());
    
    // Tìm index cột linh hoạt
    const findCol = (keywords) => headersLow.findIndex(h => keywords.some(k => h.includes(k)));
    
    const idx = {
      id: findCol(['product id', 'item number', 'mã hàng']),
      barcode: findCol(['product barcode', 'barcode', 'mã vạch']),
      nameEn: findCol(['product name price tag', 'english name', 'product name']),
      nameVn: findCol(['product name vi price tag', 'vietnamese name', 'item name', 'tên hàng']),
      unit: findCol(['inventory unit id', 'unit', 'đvt']),
      brand: findCol(['brand name', 'thương hiệu', 'nhà sản xuất']),
      origin: findCol(['origin country region id', 'origin country', 'origin', 'xuất xứ', 'địa chỉ']),
      cat2: findCol(['category name level 2', 'category level 2', 'name level 2', 'level 2', 'cat 2', 'category 2']),
      cat3: findCol(['category name level 3', 'category level 3', 'name level 3', 'level 3', 'cat 3', 'category 3']),
      cat5: findCol(['category name level 5', 'category level 5', 'name level 5', 'level 5', 'cat 5', 'category 5'])
    };
    if (idx.cat2 === -1 && headers.length > 28) idx.cat2 = 28; // Fallback Cột AC
    if (idx.cat3 === -1 && headers.length > 29) idx.cat3 = 29; // Fallback Cột AD
    if (idx.cat5 === -1 && headers.length > 31) idx.cat5 = 31; // Fallback Cột AF
    
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const pid = String(idx.id > -1 ? row[idx.id] : '').trim().toUpperCase();
      const barcode = String(idx.barcode > -1 ? row[idx.barcode] : '').trim().toUpperCase();
      if (!pid && !barcode) continue;
      
      const info = {
        nameEn: String(idx.nameEn > -1 ? row[idx.nameEn] || '' : '').trim(),
        nameVn: String(idx.nameVn > -1 ? row[idx.nameVn] || '' : '').trim(),
        unit: String(idx.unit > -1 ? row[idx.unit] || '' : '').trim(),
        brand: String(idx.brand > -1 ? row[idx.brand] || '' : '').trim(),
        origin: String(idx.origin > -1 ? row[idx.origin] || '' : '').trim(),
        cat2: String(idx.cat2 > -1 ? row[idx.cat2] || '' : '').trim(),
        cat3: String(idx.cat3 > -1 ? row[idx.cat3] || '' : '').trim(),
        cat5: String(idx.cat5 > -1 ? row[idx.cat5] || '' : '').trim()
      };
      
      if (pid) map[pid] = info;
      if (barcode) map[barcode] = info;
    }
  } catch (err) {
    Logger.log("buildMasterDataLookupMap_ error: " + err.toString());
  }
  return map;
}

// Helper: Chuẩn hóa ngày về dạng YYYYMMDD
function normalizeDateToYMD_(val, tz) {
  if (!val) return "";
  const timeZone = tz || getSystemTimeZone_();
  if (val instanceof Date || (val && typeof val.getTime === 'function')) {
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      return Utilities.formatDate(val, timeZone, "yyyyMMdd");
    }
    return String(val.getFullYear()) +
      String(val.getMonth() + 1).padStart(2, '0') +
      String(val.getDate()).padStart(2, '0');
  }
  const s = String(val).trim().replace(/'/g, '');
  // DD/MM/YYYY hoặc DD-MM-YYYY
  const m1 = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (m1) {
    return m1[3] + m1[2].padStart(2, '0') + m1[1].padStart(2, '0');
  }
  // YYYY-MM-DD hoặc YYYY/MM/DD
  const m2 = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m2) {
    return m2[1] + m2[2].padStart(2, '0') + m2[3].padStart(2, '0');
  }
  try {
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
        return Utilities.formatDate(d, timeZone, "yyyyMMdd");
      }
      return String(d.getFullYear()) +
        String(d.getMonth() + 1).padStart(2, '0') +
        String(d.getDate()).padStart(2, '0');
    }
  } catch(e) {}
  return "";
}

// Helper: So khớp ngày linh hoạt (hỗ trợ cả trường hợp Google Sheet US-locale đổi dd/MM/yyyy thành Date(yyyy, dd-1, MM))
function doesRowDateMatch_(rawDateVal, targetComp, tz, displayDateVal) {
  if (!targetComp) return false;
  const timeZone = tz || getSystemTimeZone_();
  if (displayDateVal !== undefined && displayDateVal !== null && String(displayDateVal).trim() !== '') {
    const dispComp = normalizeDateToYMD_(displayDateVal, timeZone);
    if (dispComp === targetComp) return true;
  }
  const rawComp = normalizeDateToYMD_(rawDateVal, timeZone);
  if (rawComp === targetComp) return true;
  if ((rawDateVal instanceof Date || (rawDateVal && typeof rawDateVal.getTime === 'function')) && !isNaN(rawDateVal.getTime())) {
    let swappedComp = "";
    if (typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
      const dayNum = parseInt(Utilities.formatDate(rawDateVal, timeZone, "dd"), 10);
      if (dayNum <= 12) {
        swappedComp = Utilities.formatDate(rawDateVal, timeZone, "yyyyddMM");
      }
    } else if (rawDateVal.getDate() <= 12) {
      swappedComp = String(rawDateVal.getFullYear()) +
        String(rawDateVal.getDate()).padStart(2, '0') +
        String(rawDateVal.getMonth() + 1).padStart(2, '0');
    }
    if (swappedComp === targetComp) return true;
  }
  return false;
}

// Helper: Chuẩn hóa giờ về dạng HH:mm (ưu tiên chuỗi hiển thị từ getDisplayValues để tránh lệch ~17 phút do múi giờ lịch sử 1899-12-30 trên Google Sheet)
function normalizeTimeToHHMM_(rawTimeVal, displayTimeVal) {
  if (displayTimeVal !== undefined && displayTimeVal !== null && String(displayTimeVal).trim() !== '') {
    const dispStr = String(displayTimeVal).trim().replace(/^'/, '');
    const mDisp = dispStr.match(/^(\d{1,2}):(\d{2})/);
    if (mDisp) {
      return mDisp[1].padStart(2, '0') + ':' + mDisp[2];
    }
  }
  if (rawTimeVal instanceof Date || (rawTimeVal && typeof rawTimeVal.getTime === 'function')) {
    if (!isNaN(rawTimeVal.getTime())) {
      try {
        if (typeof SpreadsheetApp !== 'undefined' && SpreadsheetApp && typeof Utilities !== 'undefined' && Utilities && typeof Utilities.formatDate === 'function') {
          const actSs = getPurchaseSpreadsheet_();
          const sheetTz = actSs && typeof actSs.getSpreadsheetTimeZone === 'function' ? actSs.getSpreadsheetTimeZone() : '';
          if (sheetTz) {
            return Utilities.formatDate(rawTimeVal, sheetTz, "HH:mm");
          }
        }
      } catch (eTz) {}
      return `${String(rawTimeVal.getHours()).padStart(2, '0')}:${String(rawTimeVal.getMinutes()).padStart(2, '0')}`;
    }
  }
  const rawStr = String(rawTimeVal || '').trim().replace(/^'/, '');
  const mRaw = rawStr.match(/^(\d{1,2}):(\d{2})/);
  if (mRaw) {
    return mRaw[1].padStart(2, '0') + ':' + mRaw[2];
  }
  return rawStr.substring(0, 5);
}

// Helper: Phân loại thực phẩm tươi sống vs thực phẩm khô
function isFreshFood_(cat2, cat3, name) {
  const c2 = String(cat2 || '').toUpperCase();
  const c3 = String(cat3 || '').toUpperCase();
  const nm = String(name || '').toLowerCase();
  
  if (c2.includes('101') || c3.includes('101') || c2.includes('DRY') || c3.includes('DRY') || c3.includes('GROCERY')) {
    return false;
  }
  if (c2.includes('102') || c3.includes('102')) return true;
  if (c2.includes('FRESH') || c3.includes('FRESH')) return true;
  if (c3.includes('BAKERY') || c3.includes('PASTRY') || c3.includes('BUTCHERY') || 
      c3.includes('SEAFOOD') || c3.includes('PRODUCE') || c3.includes('DAIRY') || 
      c3.includes('CHEESE') || c3.includes('MEAT') || c3.includes('POULTRY') ||
      c3.includes('CHARCUTERIE') || c3.includes('CHILLED')) {
    return true;
  }
  
  const freshKws = [
    'bánh', 'croque', 'panini', 'baguette', 'quiche', 'éclair', 'cannele', 'donut',
    'thịt', 'bò', 'heo', 'gà', 'vịt', 'cá', 'tôm', 'hải sản', 'fillet', 'xúc xích', 
    'rau', 'cải', 'xà lách', 'ổi', 'thanh long', 'cam', 'đu đủ', 'trái cây',
    'phô mai', 'cheese', 'sữa nguyên chất', 'sữa tươi', 'sữa chua', 'chilled', 'salad'
  ];
  return freshKws.some(k => nm.includes(k));
}

// Helper: Kiểm tra giấy kiểm dịch (Thịt gia súc, gia cầm, thủy hải sản)
function isQuarantineCertRequired_(cat2, cat3, name) {
  const c3 = String(cat3 || '').toUpperCase();
  const nm = String(name || '').toLowerCase();
  if (c3.includes('10207') || c3.includes('BUTCHERY') || c3.includes('MEAT') || c3.includes('POULTRY')) return true;
  if (c3.includes('10208') || c3.includes('SEAFOOD') || c3.includes('FISH')) return true;
  const certKeywords = ['gà', 'cá', 'bò', 'heo', 'thịt', 'xúc xích', 'pork', 'beef', 'chicken', 'salmon', 'fillet', 'sausage', 'frankfurter'];
  return certKeywords.some(k => nm.includes(k));
}

// Helper: Xác định hạn sử dụng chuẩn cho Mẫu 1
function getExpiryDisplay_(isFresh, name, customExp) {
  if (customExp && String(customExp).trim() !== '') return String(customExp).trim();
  if (!isFresh) return 'HSD xem trên bao bì sản phẩm';
  
  const nm = String(name || '').toLowerCase();
  if (nm.includes('sữa nguyên chất') || nm.includes('sữa tươi') || nm.includes('tiệt trùng nguyên kem')) {
    return 'Sử dụng trong 2 ngày';
  }
  if (nm.includes('baguette') || nm.includes('panini') || nm.includes('sừng trâu') || nm.includes('bánh mì')) {
    return 'Sử dụng trong ngày';
  }
  return 'Trong ngày';
}

function saveItemsToFoodSafetyLog(token, items, logOptions) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!items || !Array.isArray(items) || items.length === 0) {
      return { success: false, message: "Dữ liệu rỗng" };
    }

    const sheetLog = getPurchaseSpreadsheet_().getSheetByName("FoodSafetyLog");
    if (!sheetLog || sheetLog.getLastColumn() < 12) throw new Error('SCHEMA_MISMATCH: FoodSafetyLog chưa được cấu hình đủ cột.');

    const now = new Date();
    const tz = getSystemTimeZone_();
    const defaultTimeStr = Utilities.formatDate(now, tz, "HH:mm");

    const opts = logOptions || {};
    let storeCode = String(opts.store || actor.store || '').trim().toUpperCase();
    warehouseResolveAuthorizedBranch_(actor, storeCode);

    // Xử lý ngày (Date) - Định dạng dd/MM/yyyy chuẩn theo ảnh
    let defaultDateStr = Utilities.formatDate(now, tz, "dd/MM/yyyy");
    if (opts.date) {
      try {
        if (typeof opts.date === 'string') {
          const s = opts.date.trim();
          if (s.includes('-')) {
            const parts = s.split('-');
            if (parts.length === 3) {
              const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
              defaultDateStr = Utilities.formatDate(d, tz, "dd/MM/yyyy");
            }
          } else if (s.includes('/')) {
            defaultDateStr = s;
          }
        } else if (opts.date instanceof Date) {
          defaultDateStr = Utilities.formatDate(opts.date, tz, "dd/MM/yyyy");
        }
      } catch (e) {}
    }

    // Xử lý giờ (Time) - Nếu không chọn giờ sẽ tự động lấy giờ hiện tại (HH:mm)
    const customTimeStr = (opts.time && String(opts.time).trim()) ? String(opts.time).trim() : defaultTimeStr;

    // Tải master lookup nếu có dòng nào thiếu thông tin Cat 2, Cat 3, Brand, Origin, Cat 5
    let masterMap = null;
    const needLookup = items.some(it => !it.cat2 || !it.cat3 || !it.brand || !it.origin || !it.cat5);
    if (needLookup) {
      try {
        masterMap = buildMasterDataLookupMap_();
      } catch(e) {
        Logger.log("buildMasterDataLookupMap_ error: " + e.toString());
      }
    }

    const rows = items.map(item => {
      const codeKey = String(item.code || item.itemNumber || item.sku || '').trim().toUpperCase();
      const lookup = (masterMap && masterMap[codeKey]) ? masterMap[codeKey] : null;

      if (!codeKey) throw new Error('VALIDATION: Dòng kiểm thực thiếu mã hàng.');
      const name = item.name || item.nameVn || (lookup && lookup.nameVn) || (lookup && lookup.nameEn) || "";
      const unit = item.unit || (lookup && lookup.unit) || "";
      const cat2 = item.cat2 || (lookup && lookup.cat2) || "";
      const cat3 = item.cat3 || (lookup && lookup.cat3) || "";
      const brand = item.brand || (lookup && lookup.brand) || "";
      const origin = item.origin || (lookup && lookup.origin) || "";
      const cat5 = item.cat5 || (lookup && lookup.cat5) || "";
      const store = String(item.store || storeCode).trim().toUpperCase();
      warehouseResolveAuthorizedBranch_(actor, store);

      let rowDate = defaultDateStr;
      if (item.date) {
        try {
          if (typeof item.date === 'string' && item.date.includes('-')) {
            const p = item.date.split('-');
            rowDate = Utilities.formatDate(new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)), tz, "dd/MM/yyyy");
          } else {
            rowDate = item.date;
          }
        } catch(e) {}
      }

      const rowTime = (item.time && String(item.time).trim()) ? String(item.time).trim() : customTimeStr;

      return [
        rowDate,
        rowTime,
        codeKey, 
        name, 
        unit, 
        parseFloat(item.quantity || item.qty) || 0,
        cat2, 
        cat3, 
        brand, 
        origin,
        cat5,
        store
      ];
    });

    if (rows.length > 0) {
      const lastRow = sheetLog.getLastRow();
      const targetRange = sheetLog.getRange(lastRow + 1, 1, rows.length, rows[0].length);
      try {
        sheetLog.getRange(lastRow + 1, 1, rows.length, 2).setNumberFormat('@');
      } catch (eFmt) {}
      targetRange.setValues(rows);
      SpreadsheetApp.flush();
      return { success: true, count: rows.length };
    }
    return { success: false, message: "Dữ liệu rỗng" };
  } catch (err) {
    Logger.log("saveItemsToFoodSafetyLog error: " + err.toString());
    return { success: false, message: String(err.message || err) };
  }
}

function saveMovementToFoodSafetyLog(token, items, logOptions) {
  return saveItemsToFoodSafetyLog(token, items, logOptions);
}

function loungeFoodSafetyInventoryDateKey_(value, timeZone) {
  const key = normalizeDateToYMD_(value, timeZone);
  if (!key || !/^\d{8}$/.test(key)) return '';
  const year = parseInt(key.slice(0, 4), 10);
  const month = parseInt(key.slice(4, 6), 10);
  const day = parseInt(key.slice(6, 8), 10);
  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) return '';
  return key;
}

function loungeFoodSafetyInventoryContext_(token, options) {
  const actor = purchaseRequireActor_(token);
  const branches = warehouseConfiguredBranches_().filter(function(branch) {
    return purchaseBranchAllowed_(actor, branch.code);
  });
  const warehouses = branches.map(function(branch) {
    return { code: branch.code, name: branch.name, warehouse: branch.warehouse, site: branch.site };
  });
  const opts = options || {};
  const requestedStore = String(opts.store || '').trim().toUpperCase();
  let store = requestedStore;
  if (!store) {
    store = actor.isGlobal ? 'ALL' : String(actor.store || '').trim().toUpperCase();
  }
  if (store === 'ALL') {
    if (!actor.isGlobal) throw new Error('FORBIDDEN: Bạn không có quyền xem dữ liệu tất cả kho.');
  } else {
    warehouseResolveAuthorizedBranch_(actor, store);
    if (!warehouses.some(function(branch) { return branch.code === store; })) {
      throw new Error('INVALID_BRANCH: Kho không có trong cấu hình kho.');
    }
  }
  if (!actor.isGlobal && !warehouses.some(function(branch) { return branch.code === store; })) {
    throw new Error('FORBIDDEN: Kho không nằm trong danh sách được cấp quyền.');
  }
  return { actor: actor, warehouses: warehouses, store: store };
}

function loungeFoodSafetyInventoryMatches_(row, displayRow, startKey, endKey, store) {
  const rowStore = String(row[11] || '').trim().toUpperCase();
  if (store !== 'ALL' && rowStore !== store) return false;
  const shownDate = displayRow && displayRow[0] ? displayRow[0] : row[0];
  const dateKey = loungeFoodSafetyInventoryDateKey_(shownDate, getSystemTimeZone_());
  return !!dateKey && dateKey >= startKey && dateKey <= endKey;
}

function getLoungeFoodSafetyInventoryPage(token, options) {
  try {
    const opts = options || {};
    const tz = getSystemTimeZone_();
    const startKey = loungeFoodSafetyInventoryDateKey_(opts.startDate, tz);
    const endKey = loungeFoodSafetyInventoryDateKey_(opts.endDate, tz);
    if (!startKey || !endKey) throw new Error('VALIDATION: Khoảng ngày không hợp lệ.');
    if (startKey > endKey) throw new Error('VALIDATION: Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
    const context = loungeFoodSafetyInventoryContext_(token, opts);
    const searchQuery = String(opts.search || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(opts.page, 10) || 1);
    const rawPageSize = opts.pageSize === undefined || opts.pageSize === null || opts.pageSize === '' ? 25 : Number(opts.pageSize);
    if (!Number.isInteger(rawPageSize) || rawPageSize < 10 || rawPageSize > 100) {
      throw new Error('VALIDATION: Số dòng mỗi trang phải từ 10 đến 100.');
    }
    const pageSize = rawPageSize;
    const sheet = getPurchaseSpreadsheet_().getSheetByName('FoodSafetyLog');
    if (!sheet) throw new Error('Không tìm thấy sheet FoodSafetyLog.');
    if (sheet.getLastColumn() < 12) throw new Error('SCHEMA_MISMATCH: FoodSafetyLog chưa được cấu hình đủ 12 cột.');

    const lastRow = sheet.getLastRow();
    const dataRange = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 12) : null;
    const values = dataRange ? dataRange.getValues() : [];
    const displayValues = dataRange && typeof dataRange.getDisplayValues === 'function'
      ? dataRange.getDisplayValues()
      : values;
    const matches = [];
    for (let i = 0; i < values.length; i++) {
      const row = values[i] || [];
      const displayRow = displayValues[i] || row;
      if (!loungeFoodSafetyInventoryMatches_(row, displayRow, startKey, endKey, context.store)) continue;
      const displayed = Array.from({ length: 12 }, function(_, column) {
        const value = displayRow[column] !== undefined && displayRow[column] !== null
          ? displayRow[column]
          : row[column];
        if (value instanceof Date) return Utilities.formatDate(value, tz, column === 0 ? 'dd/MM/yyyy' : 'HH:mm');
        return value === 0 ? '0' : String(value || '');
      });
      if (searchQuery) {
        const haystack = [
          displayed[2], displayed[3], displayed[4],
          displayed[6], displayed[7], displayed[8],
          displayed[9], displayed[10], displayed[11]
        ].join(' ').toLowerCase();
        if (haystack.indexOf(searchQuery) === -1) continue;
      }
      matches.push({
        rowNumber: i + 2,
        version: JSON.stringify(displayed),
        date: displayed[0],
        time: displayed[1],
        code: displayed[2],
        name: displayed[3],
        unit: displayed[4],
        quantity: Number.isFinite(Number(row[5])) ? Number(row[5]) : displayed[5],
        cat2: displayed[6],
        cat3: displayed[7],
        brand: displayed[8],
        origin: displayed[9],
        cat5: displayed[10],
        store: displayed[11]
      });
    }

    const total = matches.length;
    const startIndex = (page - 1) * pageSize;
    return {
      success: true,
      rows: matches.slice(startIndex, startIndex + pageSize),
      total: total,
      page: page,
      pageSize: pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      store: context.store,
      canViewAll: Boolean(context.actor && context.actor.isGlobal),
      warehouses: context.warehouses
    };
  } catch (error) {
    Logger.log('getLoungeFoodSafetyInventoryPage error: ' + error);
    return { success: false, message: String(error.message || error) };
  }
}

function mutateLoungeFoodSafetyInventoryRow_(token, rowNumber, expectedVersion, update) {
  try {
    const actor = purchaseRequireActor_(token);
    const rowIndex = parseInt(rowNumber, 10);
    if (!Number.isInteger(rowIndex) || rowIndex < 2) throw new Error('VALIDATION: Dòng dữ liệu không hợp lệ.');
    const ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('FOOD_SAFETY_LOG', {
      spreadsheet: ss,
      timeoutMs: 30000,
      scriptLockTimeoutMs: 300000,
      useWaitLockFallback: true
    }, function() {
      const sheet = ss.getSheetByName('FoodSafetyLog');
      if (!sheet || rowIndex > sheet.getLastRow()) throw new Error('NOT_FOUND: Dòng dữ liệu không còn tồn tại.');
      const range = sheet.getRange(rowIndex, 1, 1, 12);
      const values = range.getValues()[0];
      const display = typeof range.getDisplayValues === 'function' ? range.getDisplayValues()[0] : values.map(String);
      if (JSON.stringify(display.map(function(value) {
        return value === 0 ? '0' : String(value || '');
      })) !== String(expectedVersion || '')) {
        throw new Error('CONFLICT: Dòng dữ liệu đã thay đổi. Vui lòng tải lại trước khi thao tác.');
      }
      const currentStore = String(values[11] || '').trim().toUpperCase();
      warehouseResolveAuthorizedBranch_(actor, currentStore);
      if (!warehouseConfiguredBranches_().some(function(branch) { return branch.code === currentStore; })) {
        throw new Error('INVALID_BRANCH: Kho của dòng dữ liệu không có trong cấu hình.');
      }

      if (update === null) {
        sheet.deleteRow(rowIndex);
        return { success: true };
      }

      const payload = update || {};
      const activeTz = getSystemTimeZone_();
      const dateKey = loungeFoodSafetyInventoryDateKey_(payload.date, activeTz);
      if (!dateKey) throw new Error('VALIDATION: Ngày không hợp lệ.');
      const parsedDate = new Date(Number(dateKey.slice(0, 4)), Number(dateKey.slice(4, 6)) - 1, Number(dateKey.slice(6, 8)));
      const dateText = Utilities.formatDate(parsedDate, activeTz, 'dd/MM/yyyy');
      const code = String(payload.code || '').trim().toUpperCase();
      const time = String(payload.time || '').trim();
      const quantity = Number(payload.quantity);
      const store = String(payload.store || currentStore).trim().toUpperCase();
      if (!code) throw new Error('VALIDATION: Mã nguyên vật liệu không được để trống.');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('VALIDATION: Giờ không hợp lệ.');
      if (!String(payload.quantity === undefined || payload.quantity === null ? '' : payload.quantity).trim() || !Number.isFinite(quantity)) {
        throw new Error('VALIDATION: Số lượng phải là một giá trị số.');
      }
      warehouseResolveAuthorizedBranch_(actor, store);
      if (!warehouseConfiguredBranches_().some(function(branch) { return branch.code === store; })) {
        throw new Error('INVALID_BRANCH: Kho mới không có trong cấu hình.');
      }

      const next = [
        dateText,
        time,
        code,
        String(payload.name || '').trim(),
        String(payload.unit || '').trim(),
        quantity,
        String(payload.cat2 || '').trim(),
        String(payload.cat3 || '').trim(),
        String(payload.brand || '').trim(),
        String(payload.origin || '').trim(),
        String(payload.cat5 || '').trim(),
        store
      ];
      sheet.getRange(rowIndex, 1, 1, 2).setNumberFormat('@');
      sheet.getRange(rowIndex, 1, 1, 12).setValues([next]);
      if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
      return { success: true };
    });
  } catch (error) {
    const errorMessage = String(error.message || error);
    Logger.log('mutateLoungeFoodSafetyInventoryRow_ error: ' + errorMessage);
    if (/lock|khóa|timeout/i.test(errorMessage)) {
      return { success: false, message: 'Dữ liệu đang được xử lý bởi một tác vụ khác. Vui lòng đợi một chút rồi thử lại.' };
    }
    return { success: false, message: errorMessage };
  }
}

function updateLoungeFoodSafetyInventoryRow(token, rowNumber, expectedVersion, update) {
  return mutateLoungeFoodSafetyInventoryRow_(token, rowNumber, expectedVersion, update);
}

function deleteLoungeFoodSafetyInventoryRow(token, rowNumber, expectedVersion) {
  return mutateLoungeFoodSafetyInventoryRow_(token, rowNumber, expectedVersion, null);
}

function deleteLoungeFoodSafetyInventoryRows(token, targets) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!Array.isArray(targets) || targets.length === 0) {
      throw new Error('VALIDATION: Chưa chọn dòng dữ liệu để xóa.');
    }
    if (targets.length > 100) {
      throw new Error('VALIDATION: Chỉ có thể xóa tối đa 100 dòng mỗi lần.');
    }

    const uniqueTargets = [];
    const seen = {};
    targets.forEach(function(target) {
      const rowNumber = parseInt(target && target.rowNumber, 10);
      if (!Number.isInteger(rowNumber) || rowNumber < 2) {
        throw new Error('VALIDATION: Dòng dữ liệu không hợp lệ.');
      }
      const key = String(rowNumber);
      if (!seen[key]) {
        seen[key] = true;
        uniqueTargets.push({
          rowNumber: rowNumber,
          version: String(target && target.version || '')
        });
      }
    });

    const ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('FOOD_SAFETY_LOG', {
      spreadsheet: ss,
      timeoutMs: 30000,
      scriptLockTimeoutMs: 300000,
      useWaitLockFallback: true
    }, function() {
      const sheet = ss.getSheetByName('FoodSafetyLog');
      if (!sheet) throw new Error('Không tìm thấy sheet FoodSafetyLog.');

      const lastRow = sheet.getLastRow();
      const firstDataRow = 2;
      const dataRows = lastRow >= firstDataRow
        ? sheet.getRange(firstDataRow, 1, lastRow - firstDataRow + 1, 12)
        : null;
      const values = dataRows ? dataRows.getValues() : [];
      const displayValues = dataRows && typeof dataRows.getDisplayValues === 'function'
        ? dataRows.getDisplayValues()
        : values;
      const rowsToDelete = uniqueTargets.map(function(target) {
        if (target.rowNumber > lastRow) {
          throw new Error('NOT_FOUND: Một dòng dữ liệu không còn tồn tại.');
        }
        const offset = target.rowNumber - firstDataRow;
        const rowValues = values[offset] || [];
        const display = displayValues[offset] || rowValues;
        const version = JSON.stringify(display.map(function(value) {
          return value === 0 ? '0' : String(value || '');
        }));
        if (version !== target.version) {
          throw new Error('CONFLICT: Dữ liệu đã thay đổi. Vui lòng tải lại trước khi thao tác.');
        }
        const currentStore = String(rowValues[11] || '').trim().toUpperCase();
        warehouseResolveAuthorizedBranch_(actor, currentStore);
        if (!warehouseConfiguredBranches_().some(function(branch) { return branch.code === currentStore; })) {
          throw new Error('INVALID_BRANCH: Kho của dòng dữ liệu không có trong cấu hình.');
        }
        return target.rowNumber;
      });

      rowsToDelete.sort(function(a, b) { return b - a; });
      let rangeEnd = rowsToDelete[0];
      let rangeStart = rangeEnd;
      for (let i = 1; i < rowsToDelete.length; i++) {
        const rowNumber = rowsToDelete[i];
        if (rowNumber === rangeStart - 1) {
          rangeStart = rowNumber;
          continue;
        }
        sheet.deleteRows(rangeStart, rangeEnd - rangeStart + 1);
        rangeEnd = rowNumber;
        rangeStart = rowNumber;
      }
      if (rowsToDelete.length) {
        sheet.deleteRows(rangeStart, rangeEnd - rangeStart + 1);
      }
      if (typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush();
      return { success: true, deleted: rowsToDelete.length };
    });
  } catch (error) {
    const errorMessage = String(error.message || error);
    Logger.log('deleteLoungeFoodSafetyInventoryRows error: ' + errorMessage);
    if (/lock|khóa|timeout/i.test(errorMessage)) {
      return { success: false, message: 'Dữ liệu đang được xử lý bởi một tác vụ khác. Vui lòng đợi một chút rồi thử xóa lại.' };
    }
    return { success: false, message: errorMessage };
  }
}

function saveBatchFoodSafetyLog(token, posItems) {
  try {
    if (!posItems || !Array.isArray(posItems) || posItems.length === 0) {
      return { success: false, message: 'No items to save' };
    }

    const mapped = posItems.map(it => ({
      code: it.itemNumber || it.code || it.item || '',
      name: it.nameVn || it.name || it.nameEn || '',
      unit: it.unit || it.u || '',
      quantity: parseFloat(it.quantity || it.qty) || 0,
      cat2: it.cat2 || it.cat1 || '',
      cat3: it.cat3 || it.cat2 || '',
      cat5: it.cat5 || it.cat3 || '',
      brand: it.brand || it.vendor || '',
      origin: it.origin || '',
      store: it.store || ''
    }));

    return saveItemsToFoodSafetyLog(token, mapped);
  } catch (e) {
    Logger.log('Error saveBatchFoodSafetyLog: ' + e.toString());
    return { success: false, message: e.toString() };
  }
}

function updateDailyFoodSafetyLog(token, dateStr, items, options) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!items || !Array.isArray(items)) {
      return { success: false, message: "Dữ liệu rỗng" };
    }
    const ss = getPurchaseSpreadsheet_();
    const sheetLog = ss.getSheetByName("FoodSafetyLog");
    if (!sheetLog || sheetLog.getLastColumn() < 12) throw new Error('SCHEMA_MISMATCH: FoodSafetyLog chưa được cấu hình đủ cột.');

    const tz = VN_TIMEZONE || Session.getScriptTimeZone() || "GMT+7";
    const targetComp = normalizeDateToYMD_(dateStr, tz);
    if (!targetComp) {
      return { success: false, message: "Ngày không hợp lệ" };
    }

    const opts = options || {};
    let storeCode = String(opts.store || actor.store || '').trim().toUpperCase();
    if (storeCode && storeCode !== 'ALL') {
      warehouseResolveAuthorizedBranch_(actor, storeCode);
    }

    const lastRow = sheetLog.getLastRow();
    if (lastRow > 1) {
      const logRange = sheetLog.getRange(2, 1, lastRow - 1, 12);
      const data = logRange.getValues();
      const displayData = (typeof logRange.getDisplayValues === 'function') ? logRange.getDisplayValues() : null;
      const remainingRows = [];
      for (let i = 0; i < data.length; i++) {
        const dispDateVal = (displayData && displayData[i]) ? displayData[i][0] : '';
        const rowStore = String(data[i][11] || '').trim().toUpperCase();

        // CHỈ XÓA DÒNG CỦA CHÍNH STORE NÀY TRONG NGÀY ĐÓ ĐỂ CẬP NHẬT LẠI
        // Giữ nguyên 100% dữ liệu của các Store khác cùng ngày
        const isSameDate = doesRowDateMatch_(data[i][0], targetComp, tz, dispDateVal);
        const isSameStore = (!storeCode || storeCode === 'ALL' || rowStore === storeCode);

        if (!(isSameDate && isSameStore)) {
          const preservedRow = data[i].slice();
          if (displayData && displayData[i]) {
            if (displayData[i][0]) preservedRow[0] = displayData[i][0];
            if (displayData[i][1]) preservedRow[1] = normalizeTimeToHHMM_(data[i][1], displayData[i][1]);
          }
          remainingRows.push(preservedRow);
        }
      }
      logRange.clearContent();
      if (remainingRows.length > 0) {
        try {
          sheetLog.getRange(2, 1, remainingRows.length, 2).setNumberFormat('@');
        } catch (eFmtRem) {}
        sheetLog.getRange(2, 1, remainingRows.length, 12).setValues(remainingRows);
      }
    }

    if (items.length > 0) {
      return saveItemsToFoodSafetyLog(token, items, Object.assign({}, opts, { date: dateStr, store: storeCode }));
    }
    return { success: true, count: 0 };
  } catch (err) {
    Logger.log("updateDailyFoodSafetyLog error: " + err.toString());
    return { success: false, message: String(err.message || err) };
  }
}

// Helper: Tra cứu cấu hình StoreConfigs động theo Account người dùng và phân quyền Store (KHÔNG đọc Config_System)
function resolveStoreConfigForAccount_(actor, requestedStore, ss) {
  const storeSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
  let storeConfig = {
    storeCode: String(requestedStore || (actor ? actor.store : '') || '').trim().toUpperCase(),
    branchName: "",
    address: "",
    companyName: "",
    mst: "",
    hotline: "",
    footerText: "",
    bankName: "",
    bankAccount: "",
    accountHolder: "",
    bankBin: "",
    checker: "Bếp Trưởng/Quản Lý"
  };

  let targetUser = actor ? String(actor.username || '').trim().toLowerCase() : '';
  const explicitRequestedStore = String(requestedStore || '').trim().toUpperCase();
  let targetStoreCode = String(explicitRequestedStore || (actor ? actor.store : '') || '').trim().toUpperCase();
  let userRowAddress = '';
  let userRowStore = '';

  // 1. Tra cứu Users để lấy Store mặc định & Địa chỉ tài khoản (Users col Address)
  try {
    const usersSheet = ss.getSheetByName("Users");
    if (usersSheet && usersSheet.getLastRow() > 1) {
      const uRows = usersSheet.getDataRange().getValues();
      const addrCol = typeof userAccessAddressColumn_ === 'function' ? userAccessAddressColumn_(uRows[0]) : -1;
      for (let u = 1; u < uRows.length; u++) {
        const uName = String(uRows[u][0] || '').trim().toLowerCase();
        const uStore = String(uRows[u][4] || '').trim().toUpperCase();
        const uAddr = addrCol >= 0 ? String(uRows[u][addrCol] || '').trim() : '';
        if (targetUser && uName === targetUser) {
          userRowStore = uStore;
          if (!targetStoreCode) targetStoreCode = uStore;
          if (uAddr && (!explicitRequestedStore || explicitRequestedStore === 'ALL' || explicitRequestedStore === uStore)) {
            userRowAddress = uAddr;
          }
          break;
        }
        if (!targetUser && targetStoreCode && targetStoreCode !== 'ALL' && uStore === targetStoreCode) {
          targetUser = uName;
          userRowStore = uStore;
          if (!userRowAddress && uAddr) userRowAddress = uAddr;
          break;
        }
      }
      if (!userRowAddress && targetStoreCode && targetStoreCode !== 'ALL') {
        for (let u2 = 1; u2 < uRows.length; u2++) {
          const uStore2 = String(uRows[u2][4] || '').trim().toUpperCase();
          if (uStore2 === targetStoreCode && addrCol >= 0) {
            const addr2 = String(uRows[u2][addrCol] || '').trim();
            if (addr2) { userRowAddress = addr2; break; }
          }
        }
      }
    }
  } catch (eU) {}

  // 2. Tra cứu tên Store từ Config_Warehouse nếu có targetStoreCode
  let warehouseBranchNameRaw = '';
  let warehouseBranchName = '';
  try {
    const whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    if (whSheet && whSheet.getLastRow() > 1 && targetStoreCode && targetStoreCode !== 'ALL') {
      const whRows = whSheet.getDataRange().getValues();
      for (let w = 1; w < whRows.length; w++) {
        const cCode = String(whRows[w][1] || '').trim().toUpperCase();
        if (cCode === targetStoreCode) {
          warehouseBranchNameRaw = String(whRows[w][0] || '').trim();
          warehouseBranchName = warehouseBranchNameRaw.toLowerCase();
          break;
        }
      }
    }
  } catch (eWh) {
    Logger.log("resolveStoreConfig Config_Warehouse lookup error: " + eWh);
  }

  if (targetStoreCode) storeConfig.storeCode = targetStoreCode;
  if (warehouseBranchNameRaw) {
    storeConfig.branchName = warehouseBranchNameRaw;
    storeConfig.companyName = warehouseBranchNameRaw;
  }
  if (userRowAddress) storeConfig.address = userRowAddress;

  if (!storeSheet || storeSheet.getLastRow() < 2) {
    if (!storeConfig.address) storeConfig.address = "Quầy chế biến";
    return storeConfig;
  }

  const storeRows = storeSheet.getDataRange().getValues();
  const header = storeRows[0] || [];
  const isStoreCodeSchema = String(header[0] || '').trim().toLowerCase() === 'storecode';
  const readCols = (row) => isStoreCodeSchema ? {
    key: String(row[0] || '').trim(),
    companyName: String(row[1] || '').trim(),
    address: String(row[2] || '').trim(),
    branchName: String(row[1] || row[0] || '').trim(),
    mst: String(row[4] || '').trim(),
    hotline: String(row[3] || '').trim(),
    footerText: '',
    bankBin: String(row[5] || '').trim(),
    bankName: String(row[6] || '').trim(),
    bankAccount: String(row[7] || '').trim(),
    accountHolder: String(row[8] || '').trim()
  } : {
    key: String(row[0] || '').trim(),
    companyName: String(row[1] || '').trim(),
    address: String(row[2] || '').trim(),
    branchName: String(row[3] || '').trim(),
    mst: String(row[4] || '').trim(),
    hotline: String(row[5] || '').trim(),
    footerText: String(row[6] || '').trim(),
    bankName: String(row[7] || '').trim(),
    bankAccount: String(row[8] || '').trim(),
    accountHolder: String(row[9] || '').trim(),
    bankBin: String(row[10] || '').trim()
  };

  // 3. Tìm dòng khớp trong StoreConfigs (ưu tiên đúng mã Store nếu đã chọn hoặc có StoreCode cụ thể)
  const dataRows = storeRows.slice(1);
  let matchedRow = null;
  const hasSpecificStore = !!(targetStoreCode && targetStoreCode !== 'ALL');
  const explicitDiffersFromUser = !!(explicitRequestedStore && explicitRequestedStore !== 'ALL' && userRowStore && explicitRequestedStore !== userRowStore);

  const matchByStoreCode = () => {
    if (!hasSpecificStore) return null;
    const scLower = targetStoreCode.toLowerCase();
    return dataRows.find(r => {
      const cols = readCols(r);
      const kCol = cols.key.toLowerCase();
      const bCol = cols.branchName.toLowerCase();
      const aCol = cols.address.toLowerCase();
      return kCol === scLower || kCol.includes(scLower) || bCol.includes(scLower) || aCol.includes(scLower);
    }) || null;
  };

  const matchByWarehouseName = () => {
    if (!warehouseBranchName) return null;
    return dataRows.find(r => {
      const cols = readCols(r);
      const kCol = cols.key.toLowerCase();
      const bCol = cols.branchName.toLowerCase();
      const cCol = cols.companyName.toLowerCase();
      return kCol === warehouseBranchName || bCol === warehouseBranchName || cCol === warehouseBranchName ||
             (kCol && (kCol.includes(warehouseBranchName) || warehouseBranchName.includes(kCol))) ||
             (bCol && (bCol.includes(warehouseBranchName) || warehouseBranchName.includes(bCol)));
    }) || null;
  };

  const matchByUserExact = () => {
    if (!targetUser) return null;
    return dataRows.find(r => String(r[0] || '').trim().toLowerCase() === targetUser) || null;
  };

  if (explicitRequestedStore && explicitRequestedStore !== 'ALL') {
    matchedRow = matchByStoreCode() || matchByWarehouseName();
    if (!matchedRow && !explicitDiffersFromUser && targetUser) {
      matchedRow = matchByUserExact();
    }
  } else {
    matchedRow = matchByUserExact() || matchByWarehouseName() || matchByStoreCode();
    if (!matchedRow && targetUser) {
      matchedRow = dataRows.find(r => {
        const cols = readCols(r);
        const kCol = cols.key.toLowerCase();
        const bCol = cols.branchName.toLowerCase();
        return (kCol && (targetUser.includes(kCol) || kCol.includes(targetUser))) ||
               (bCol && (targetUser.includes(bCol) || bCol.includes(targetUser)));
      }) || null;
    }
    if (!matchedRow && !hasSpecificStore && dataRows.length > 0) {
      matchedRow = dataRows[0];
    }
  }

  if (matchedRow) {
    const m = readCols(matchedRow);
    storeConfig = {
      storeCode: targetStoreCode || m.key || storeConfig.storeCode,
      companyName: m.companyName || storeConfig.companyName,
      address: m.address || storeConfig.address || "Quầy chế biến",
      branchName: m.branchName || warehouseBranchNameRaw || m.key || storeConfig.branchName,
      mst: m.mst || "",
      hotline: m.hotline || "",
      footerText: m.footerText || "",
      bankName: m.bankName || "",
      bankAccount: m.bankAccount || "",
      accountHolder: m.accountHolder || "",
      bankBin: m.bankBin || "",
      checker: "Bếp Trưởng/Quản Lý"
    };
  } else if (!storeConfig.address) {
    storeConfig.address = "Quầy chế biến";
  }

  return storeConfig;
}

const FOOD_SAFETY_CHEF_ROLES_ = ['Head chef', 'Chef', 'Sous Chef', 'Kitchen helper'];

function normalizeFoodSafetyChefRole_(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return FOOD_SAFETY_CHEF_ROLES_.find(role => role.toLowerCase() === normalized) || '';
}

function resolveFoodSafetyChefStore_(actor, requestedStore) {
  if (!actor) throw new Error('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');

  const allowedStores = Array.isArray(actor.allowedStores)
    ? actor.allowedStores.map(store => String(store || '').trim().toUpperCase()).filter(Boolean)
    : [];
  const actorStore = String(actor.store || '').trim().toUpperCase();
  const requested = String(requestedStore || '').trim().toUpperCase();
  const isGlobal = actor.isGlobal || actorStore === 'ALL' || allowedStores.includes('ALL');

  if (requested && requested !== 'ALL') {
    if (isGlobal || actorStore === requested || allowedStores.includes(requested)) return requested;
    throw new Error('Bạn không có quyền cấu hình chef cho kho này.');
  }
  if (actorStore && actorStore !== 'ALL') return actorStore;
  const assignedStore = allowedStores.find(store => store !== 'ALL');
  if (assignedStore) return assignedStore;
  throw new Error('Vui lòng chọn kho cụ thể để cấu hình chef.');
}

function getFoodSafetyChefRecords_(configRows, storeCode) {
  const targetStore = String(storeCode || '').trim().toUpperCase();
  const records = [];
  for (let i = 1; i < (configRows || []).length; i++) {
    const row = configRows[i] || [];
    const role = normalizeFoodSafetyChefRole_(row[9]);
    const name = String(row[10] || '').trim();
    const rowStore = String(row[11] || '').trim().toUpperCase();
    if (!role || !name || (targetStore && rowStore !== targetStore)) continue;
    records.push({ rowNumber: i + 1, role: role, name: name, storeCode: rowStore });
  }
  return records;
}

function getFoodSafetyChefContext_(token, requestedStore) {
  const auth = getPurchaseActor_(String(token || '').trim());
  if (!auth || auth.error || !auth.actor) {
    throw (auth && auth.error) || new Error('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');
  }
  return {
    actor: auth.actor,
    storeCode: resolveFoodSafetyChefStore_(auth.actor, requestedStore)
  };
}

function getFoodSafetyChefs(token, requestedStore) {
  try {
    const context = getFoodSafetyChefContext_(token, requestedStore);
    const sheet = getPurchaseSpreadsheet_().getSheetByName('AutomateConfig');
    if (!sheet) throw new Error('Không tìm thấy sheet AutomateConfig.');
    const rows = sheet.getLastRow() > 0 ? sheet.getDataRange().getValues() : [];
    return {
      success: true,
      storeCode: context.storeCode,
      chefs: getFoodSafetyChefRecords_(rows, context.storeCode)
    };
  } catch (error) {
    Logger.log('getFoodSafetyChefs error: ' + error);
    return { success: false, message: String(error.message || error) };
  }
}

function saveFoodSafetyChef(token, chef) {
  try {
    const item = chef && typeof chef === 'object' ? chef : {};
    const context = getFoodSafetyChefContext_(token, item.storeCode);
    const role = normalizeFoodSafetyChefRole_(item.role);
    const name = String(item.name || '').trim();
    const requestedRow = item.rowNumber === undefined || item.rowNumber === null || item.rowNumber === ''
      ? 0
      : Number(item.rowNumber);
    if (!role) throw new Error('Chức vụ chef không hợp lệ.');
    if (!name) throw new Error('Vui lòng nhập tên chef.');
    if (name.length > 100) throw new Error('Tên chef không được vượt quá 100 ký tự.');
    const hasRequestedRow = item.rowNumber !== undefined && item.rowNumber !== null && item.rowNumber !== '';
    if (hasRequestedRow && (!Number.isInteger(requestedRow) || requestedRow < 2)) {
      throw new Error('Dòng chef cần cập nhật không hợp lệ.');
    }

    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName('AutomateConfig');
    if (!sheet) throw new Error('Không tìm thấy sheet AutomateConfig.');
    return quickappWithScopedLock_('FOOD_SAFETY_CHEF', {
      spreadsheet: ss,
      subKey: context.storeCode,
      timeoutMs: 10000
    }, function() {
      if (hasRequestedRow) {
        if (requestedRow > sheet.getLastRow()) throw new Error('Chef cần cập nhật không còn tồn tại.');
        const current = sheet.getRange(requestedRow, 10, 1, 3).getValues()[0];
        if (!normalizeFoodSafetyChefRole_(current[0]) ||
            String(current[2] || '').trim().toUpperCase() !== context.storeCode) {
          throw new Error('Chef cần cập nhật không thuộc kho của tài khoản.');
        }
      }

      const allRows = sheet.getLastRow() > 0 ? sheet.getDataRange().getValues() : [];
      const duplicate = getFoodSafetyChefRecords_(allRows, context.storeCode).find(record =>
        record.rowNumber !== requestedRow &&
        record.name.toLowerCase() === name.toLowerCase()
      );
      if (duplicate) throw new Error('Tên chef này đã có trong danh sách của kho.');

      const targetRow = requestedRow || Math.max(sheet.getLastRow() + 1, 2);
      sheet.getRange(targetRow, 10, 1, 3).setValues([[role, name, context.storeCode]]);
      return {
        success: true,
        chef: { rowNumber: targetRow, role: role, name: name, storeCode: context.storeCode }
      };
    });
  } catch (error) {
    Logger.log('saveFoodSafetyChef error: ' + error);
    return { success: false, message: String(error.message || error) };
  }
}

function deleteFoodSafetyChef(token, rowNumber, requestedStore) {
  try {
    const context = getFoodSafetyChefContext_(token, requestedStore);
    const targetRow = Number(rowNumber);
    if (!Number.isInteger(targetRow) || targetRow < 2) throw new Error('Dòng chef cần xóa không hợp lệ.');
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName('AutomateConfig');
    if (!sheet) throw new Error('Không tìm thấy sheet AutomateConfig.');

    return quickappWithScopedLock_('FOOD_SAFETY_CHEF', {
      spreadsheet: ss,
      subKey: context.storeCode,
      timeoutMs: 10000
    }, function() {
      if (targetRow > sheet.getLastRow()) throw new Error('Chef cần xóa không còn tồn tại.');
      const current = sheet.getRange(targetRow, 10, 1, 3).getValues()[0];
      if (!normalizeFoodSafetyChefRole_(current[0]) ||
          String(current[2] || '').trim().toUpperCase() !== context.storeCode) {
        throw new Error('Chef cần xóa không thuộc kho của tài khoản.');
      }
      sheet.getRange(targetRow, 10, 1, 3).clearContent();
      return { success: true };
    });
  } catch (error) {
    Logger.log('deleteFoodSafetyChef error: ' + error);
    return { success: false, message: String(error.message || error) };
  }
}

/* =========================================
   BACKEND: LẤY DỮ LIỆU IN SỔ 3 BƯỚC ĐẦY ĐỦ DỮ LIỆU THẬT
   TỰ ĐỘNG BẮT ACCOUNT & STORE ĐƯỢC PHÂN QUYỀN
   ========================================= */
function getDailyFoodSafetyData(dateStr, tokenOrOptions, optionalStoreCode) {
  try {
    const ss = getPurchaseSpreadsheet_();
    const tz = getSystemTimeZone_();

    // 0. BÓC TÁCH TOKEN & STORE CODE TỪ CLIENT
    let token = '';
    let requestedStore = '';
    let endDateStr = '';
    if (typeof tokenOrOptions === 'string') {
      if (/^[a-f0-9]{64}$/i.test(tokenOrOptions.trim())) {
        token = tokenOrOptions.trim();
        if (optionalStoreCode) requestedStore = String(optionalStoreCode).trim().toUpperCase();
      } else {
        requestedStore = tokenOrOptions.trim().toUpperCase();
      }
    } else if (tokenOrOptions && typeof tokenOrOptions === 'object') {
      token = String(tokenOrOptions.token || '').trim();
      requestedStore = String(tokenOrOptions.store || tokenOrOptions.storeCode || '').trim().toUpperCase();
      endDateStr = String(tokenOrOptions.endDate || tokenOrOptions.toDate || '').trim();
    }

    let actor = null;
    if (token) {
      try {
        const resolved = getPurchaseActor_(token);
        if (resolved && resolved.actor) {
          actor = resolved.actor;
        }
      } catch (errActor) {
        Logger.log("getDailyFoodSafetyData actor lookup err: " + errActor);
      }
    }

    // Xác định storeCode mục tiêu
    let targetStoreCode = '';
    if (actor) {
      const allowed = Array.isArray(actor.allowedStores)
        ? actor.allowedStores.map(s => String(s || '').trim().toUpperCase()).filter(Boolean)
        : [];
      const actorStoreUpper = String(actor.store || '').trim().toUpperCase();
      if (actor.isGlobal || actorStoreUpper === 'ALL' || allowed.includes('ALL')) {
        targetStoreCode = (requestedStore && requestedStore !== 'ALL') ? requestedStore : '';
      } else if (requestedStore && requestedStore !== 'ALL' && (actorStoreUpper === requestedStore || allowed.includes(requestedStore) || !actorStoreUpper)) {
        targetStoreCode = requestedStore;
      } else {
        targetStoreCode = actorStoreUpper || allowed[0] || ((requestedStore && requestedStore !== 'ALL') ? requestedStore : '');
      }
    } else if (requestedStore && requestedStore !== 'ALL') {
      targetStoreCode = requestedStore;
    }
    
    // 1. XỬ LÝ NGÀY AN TOÀN (HỖ TRỢ 1 NGÀY HOẶC KHOẢNG NGÀY)
    const parseSafeDate_ = (dInput, fallback) => {
      let d = fallback || new Date();
      if (!dInput) return d;
      const s = String(dInput).trim().replace(/'/g, '');
      const ddmmyyyy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      const yyyymmdd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
      if (ddmmyyyy) {
        return new Date(parseInt(ddmmyyyy[3]), parseInt(ddmmyyyy[2]) - 1, parseInt(ddmmyyyy[1]), 8, 0, 0);
      } else if (yyyymmdd) {
        return new Date(parseInt(yyyymmdd[1]), parseInt(yyyymmdd[2]) - 1, parseInt(yyyymmdd[3]), 8, 0, 0);
      } else {
        const tryD = new Date(s);
        if (!isNaN(tryD.getTime())) return tryD;
      }
      return d;
    };

    let startDate = parseSafeDate_(dateStr, new Date());
    let endDate = endDateStr ? parseSafeDate_(endDateStr, startDate) : startDate;
    if (startDate.getTime() > endDate.getTime()) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }

    const dateList = [];
    const curD = new Date(startDate.getTime());
    curD.setHours(8, 0, 0, 0);
    const endLimit = new Date(endDate.getTime());
    endLimit.setHours(23, 59, 59, 999);
    while (curD.getTime() <= endLimit.getTime() && dateList.length < 31) {
      dateList.push(new Date(curD.getTime()));
      curD.setDate(curD.getDate() + 1);
    }
    if (dateList.length === 0) dateList.push(startDate);

    // 2. TÌM THÔNG TIN CỬA HÀNG (Store Config) CHUẨN XÁC THEO ACCOUNT / STORE
    const storeConfig = resolveStoreConfigForAccount_(actor, targetStoreCode, ss);

    // 3. TẢI MASTER DATA LOOKUP (Lazy load - chỉ tải nếu dòng trong FoodSafetyLog bị thiếu thông tin)
    let masterMap = null;
    const getMaster = (code) => {
      if (!masterMap) {
        masterMap = buildMasterDataLookupMap_();
      }
      return masterMap[code] || {};
    };

    // 4. TẢI DỮ LIỆU TỪ SHEET FoodSafetyLog VÀ AutomateConfig (TẢI 1 LẦN CHO CẢ KHOẢNG NGÀY)
    const sheetLog = ss.getSheetByName("FoodSafetyLog");
    const logDataRange = (sheetLog && sheetLog.getLastRow() > 1) ? sheetLog.getDataRange() : null;
    const dataLog = logDataRange ? logDataRange.getValues() : [];
    const displayLog = (logDataRange && typeof logDataRange.getDisplayValues === 'function') ? logDataRange.getDisplayValues() : null;

    const sheetConfig = ss.getSheetByName("AutomateConfig");
    const cfgData = (sheetConfig && sheetConfig.getLastRow() > 1) ? sheetConfig.getDataRange().getValues() : [];

    const chefList = getFoodSafetyChefRecords_(cfgData, targetStoreCode);
    const staffList = chefList.map(chef => chef.name);

    // 5. TRÍCH XUẤT DỮ LIỆU CHO TỪNG NGÀY TRONG KHOẢNG
    const daysArray = [];
    dateList.forEach(tDate => {
      const tComp = Utilities.formatDate(tDate, tz, "yyyyMMdd");
      const dispDate = Utilities.formatDate(tDate, tz, "dd/MM/yyyy");
      const isoDate = Utilities.formatDate(tDate, tz, "yyyy-MM-dd");
      const dayData = buildSingleDayFoodSafetyData_(tComp, dispDate, targetStoreCode, dataLog, cfgData, getMaster, tz, displayLog);
      daysArray.push({
        displayDate: dispDate,
        dateStr: isoDate,
        data: dayData
      });
    });

    const isRange = daysArray.length > 1;
    const finalDisplayDate = isRange ? `${daysArray[0].displayDate} - ${daysArray[daysArray.length - 1].displayDate}` : daysArray[0].displayDate;

    return {
      success: true,
      isRange: isRange,
      displayDate: finalDisplayDate,
      startDate: daysArray[0].displayDate,
      endDate: daysArray[daysArray.length - 1].displayDate,
      days: daysArray,
      data: (daysArray[0] && daysArray[0].data) ? daysArray[0].data : [],
      staffList: staffList,
      chefList: chefList,
      storeConfig: storeConfig,
      storeCode: targetStoreCode
    };

  } catch (e) {
    Logger.log("getDailyFoodSafetyData error: " + e.toString());
    return { error: "Lỗi Server: " + e.toString() };
  }
}

// Helper: Trích xuất dữ liệu Sổ 3 bước cho 1 ngày cụ thể
function buildSingleDayFoodSafetyData_(targetComp, displayDateStr, targetStoreCode, dataLog, cfgData, getMaster, tz, displayLog) {
  const logFreshItems = [];
  const logDryItems = [];

  if (dataLog && dataLog.length > 1) {
    for (let i = 1; i < dataLog.length; i++) {
      const row = dataLog[i];
      if (!row[0] && !row[2]) continue;

      const dispDateVal = (displayLog && displayLog[i]) ? displayLog[i][0] : '';
      if (doesRowDateMatch_(row[0], targetComp, tz, dispDateVal)) {
        // LỌC CHUẨN XÁC THEO STORE ĐƯỢC PHÂN QUYỀN
        const rowStore = String(row[11] || '').trim().toUpperCase();
        if (targetStoreCode && targetStoreCode !== 'ALL') {
          if (rowStore && rowStore !== targetStoreCode) {
            continue; // Bỏ qua dữ liệu của Store khác để không bị chồng chéo
          }
        }

        const dispTimeVal = (displayLog && displayLog[i]) ? displayLog[i][1] : '';
        let timeStr = normalizeTimeToHHMM_(row[1], dispTimeVal);
        if (!timeStr || timeStr === "") timeStr = "08:03";

        const rawCode = String(row[2] || "").trim();
        const codeUpper = rawCode.toUpperCase();
        
        let rawName = String(row[3] || "").trim();
        let unit = String(row[4] || "").trim();
        const qty = parseFloat(row[5]) || 0;

        let cat2 = String(row[6] || "").trim().toUpperCase();
        let cat3 = String(row[7] || "").trim().toUpperCase();
        let brand = String(row[8] || "").trim();
        let origin = String(row[9] || "").trim();
        let cat5 = String(row[10] || "").trim().toUpperCase();

        if (!rawName || !cat2) {
          const master = getMaster(codeUpper);
          if (!rawName) rawName = master.nameVn || master.nameEn || rawCode;
          if (!unit) unit = master.unit || "g";
          if (!cat2) cat2 = (master.cat2 || "").toUpperCase();
          if (!cat3) cat3 = (master.cat3 || "").toUpperCase();
          if (!cat5) cat5 = (master.cat5 || "").toUpperCase();
          if (!brand) brand = master.brand || "";
          if (!origin) origin = master.origin || "";
        }

        const isFresh = isFreshFood_(cat2, cat3, rawName);
        const isCert = isQuarantineCertRequired_(cat2, cat3, rawName);
        const expiryStr = getExpiryDisplay_(isFresh, rawName);

        // Chuẩn hóa đơn vị tránh hiển thị 'vnd'
        if (unit.toLowerCase() === 'vnd' || !unit) {
          unit = (qty > 10 || isFresh) ? "g" : "Pcs";
        }

        const itemObj = {
          code: rawCode,
          name: rawName,
          unit: unit,
          qty: qty,
          time: timeStr,
          cat2: cat2,
          cat3: cat3,
          cat5: cat5,
          brand: brand,
          origin: origin,
          expiry: expiryStr,
          isCert: isCert,
          type: isFresh ? "FRESH" : "DRY",
          store: rowStore || targetStoreCode
        };

        if (isFresh) {
          logFreshItems.push(itemObj);
        } else {
          logDryItems.push(itemObj);
        }
      }
    }
  }

  // Lấy danh mục cấu hình từ AutomateConfig
  const configFreshItems = [];
  const configDryItems = [];
  const rawStep2Dishes = [];

  if (cfgData && cfgData.length > 0) {
    let currentSection = "";
    for (let r = 0; r < cfgData.length; r++) {
      const row = cfgData[r];
      const col0 = String(row[0] || "").trim();
      const col0Low = col0.toLowerCase();

      if (col0Low.includes("bước 1.1") || col0Low.includes("tươi sống")) {
        currentSection = "STEP_1_1";
        continue;
      } else if (col0Low.includes("bước 1.2") || col0Low.includes("đồ khô")) {
        currentSection = "STEP_1_2";
        continue;
      } else if (col0Low.includes("bước 2") || col0Low.includes("chế biến")) {
        currentSection = "STEP_2";
        continue;
      }

      if (col0Low.includes("product id") || col0Low.includes("mã hàng") || !col0) {
        continue;
      }

      const code = col0;
      const name = String(row[1] || "").trim();
      const qtyRaw = row[2];
      const unit = String(row[3] || "g").trim();
      const cat2 = String(row[4] || "").trim();
      const cat3 = String(row[5] || "").trim();
      const brand = String(row[6] || "").trim();
      const origin = String(row[7] || "").trim();
      const expDate = String(row[8] || "").trim();
      const details = String(row[4] || "").trim();

      if (currentSection === "STEP_1_1") {
        const qty = parseRandomQty(qtyRaw);
        configFreshItems.push({
          code: code,
          name: name,
          unit: unit,
          qty: qty,
          time: randomTime(8, 9),
          cat2: cat2,
          cat3: cat3,
          brand: brand,
          origin: origin,
          expiry: expDate || getExpiryDisplay_(true, name),
          isCert: isQuarantineCertRequired_(cat2, cat3, name),
          type: "FRESH"
        });
      } else if (currentSection === "STEP_1_2") {
        const qty = parseRandomQty(qtyRaw);
        configDryItems.push({
          code: code,
          name: name,
          unit: unit,
          qty: qty,
          time: randomTime(8, 10),
          cat2: cat2,
          cat3: cat3,
          brand: brand,
          origin: origin,
          expiry: expDate || "Xem trên bao bì sản phẩm",
          isCert: false,
          type: "DRY"
        });
      } else if (currentSection === "STEP_2") {
        rawStep2Dishes.push({
          code: code,
          name: name,
          qtyRaw: qtyRaw,
          unit: unit,
          brand: brand,
          origin: origin,
          details: details,
          expiry: expDate || "Sử dụng trong ngày"
        });
      }
    }
  }

  const seenStep1Codes = new Set(
    logFreshItems.concat(logDryItems)
      .map(item => String(item.code || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const appendOnlyMissingStep1Codes = items => items.filter(item => {
    const code = String(item.code || '').trim().toUpperCase();
    if (!code || seenStep1Codes.has(code)) return false;
    seenStep1Codes.add(code);
    return true;
  });

  // Giữ nguyên thứ tự các dòng từ FoodSafetyLog và bổ sung các mã cấu hình còn thiếu từ AutomateConfig (Bước 1.1 & Bước 1.2)
  const finalFresh = logFreshItems.concat(appendOnlyMissingStep1Codes(configFreshItems));
  const finalDry = logDryItems.concat(appendOnlyMissingStep1Codes(configDryItems));

  // Tính tổng số lượng Bước 1 chính xác theo các dòng thực tế xuất hiện ở Bước 1.1 & 1.2
  const step1Stats = {};
  finalFresh.concat(finalDry).forEach(it => {
    const c = String(it.code || '').trim().toUpperCase();
    if (c) step1Stats[c] = (step1Stats[c] || 0) + (parseFloat(it.qty) || 0);
  });

  const finalGroupTotals = {
    chicken_parts: 0,
    chicken_whole: 0,
    pork: 0,
    beef: 0,
    sausage: 0,
    salmon: 0,
    fish_other: 0,
    seafood: 0,
    bread_baguette: 0,
    bread_croissant: 0,
    bread_panini: 0
  };
  finalFresh.forEach(it => {
    const g = classifyRawIngredientGroup_(it.name, it.cat2, it.cat3, it.cat5, it.code);
    if (finalGroupTotals.hasOwnProperty(g)) finalGroupTotals[g] += (parseFloat(it.qty) || 0);
  });

  const cookingDishes = [];
  rawStep2Dishes.forEach(d => {
    let finalQty = 1;
    const linkedTargetCode = resolveStep1LinkedTargetCode_(d.code, d.name, d.qtyRaw);
    const isLinkedStep1 = Boolean(linkedTargetCode) ||
                          String(d.qtyRaw || '').toLowerCase().includes("bước 1") || 
                          String(d.qtyRaw || '').toLowerCase().includes("step 1");
    const codeKey = String(d.code || '').toUpperCase().trim();

    if (isLinkedStep1) {
      if (linkedTargetCode && step1Stats[linkedTargetCode] !== undefined && step1Stats[linkedTargetCode] > 0) {
        finalQty = step1Stats[linkedTargetCode];
      } else {
        finalQty = getStep1LinkedQty_(d.code, d.name, finalGroupTotals) || step1Stats[codeKey] || 0;
      }
      if (!finalQty || finalQty <= 0) {
        return; // Không có nguyên liệu tương ứng ở Bước 1 trong ngày
      }
      finalQty = Math.round(finalQty);
    } else if (step1Stats[codeKey] && step1Stats[codeKey] > 0) {
      finalQty = Math.round(step1Stats[codeKey]);
    } else {
      finalQty = Math.round(parseRandomQty(d.qtyRaw));
    }

    cookingDishes.push({
      code: d.code,
      name: d.name,
      unit: d.unit,
      qty: finalQty,
      brand: d.brand,
      origin: d.origin,
      details: d.details,
      expiry: d.expiry || "Sử dụng trong ngày",
      isLinkedStep1: isLinkedStep1,
      linkedStep1Code: linkedTargetCode || '',
      type: "COOKING"
    });
  });

  return finalFresh.concat(finalDry).concat(cookingDishes);
}

// Trích xuất mã hàng Bước 1 được liên kết trực tiếp cho món Bước 2 (VD: "Theo số lượng bước 1 của mã F160001" hoặc nhóm Combo bánh mì, bánh kẹp, sừng trâu/sừng bò)
function resolveStep1LinkedTargetCode_(dishCode, dishName, qtyRaw) {
  const rawStr = String(qtyRaw || '').trim();
  const mExplicit = rawStr.match(/(?:của\s+mã|mã|code|sku)\s*[:#-]?\s*([A-Za-z0-9_-]+)/i);
  if (mExplicit && mExplicit[1]) {
    return mExplicit[1].trim().toUpperCase();
  }
  if (/bước\s*1|step\s*1/i.test(rawStr)) {
    const mSku = rawStr.match(/\b(F\d{4,}|\d{5,})\b/i);
    if (mSku && mSku[1]) return mSku[1].trim().toUpperCase();
  }

  const code = String(dishCode || '').trim().toUpperCase();
  const name = String(dishName || '').trim().toLowerCase();

  // Combo bánh mì nguội kẹp (F167398) -> khớp với Bánh Mì Baguette Artisane Nửa Ổ (F160001) ở Bước 1
  if (code === 'F167398' || name.includes('bánh mì nguội kẹp')) {
    return 'F160001';
  }
  // Combo bánh sừng trâu lạnh (F202375) -> khớp với Bánh Sừng Trâu (F205705) ở Bước 1
  if (code === 'F202375' || name.includes('sừng trâu') || name.includes('sừng bò')) {
    return 'F205705';
  }
  // Combo bánh mì kẹp nướng (F169024) -> khớp với Bánh Panini (F142349) ở Bước 1
  if (code === 'F169024' || name.includes('bánh mì kẹp nướng') || (name.includes('combo') && name.includes('panini'))) {
    return 'F142349';
  }
  return '';
}

// Phân loại nhóm nguyên liệu tươi sống ở Bước 1
function classifyRawIngredientGroup_(name, cat2, cat3, cat5, code) {
  const n = String(name || '').toLowerCase();
  const c2 = String(cat2 || '').toLowerCase();
  const c3 = String(cat3 || '').toLowerCase();
  const c5 = String(cat5 || '').toLowerCase();
  const cd = String(code || '').trim().toUpperCase();

  // Nhóm bánh Bước 1.1 liên kết sang Combo Bước 2
  if (cd === 'F160001' || n.includes('baguette')) return 'bread_baguette';
  if (cd === 'F205705' || n.includes('sừng trâu') || n.includes('sừng bò') || n.includes('croissant')) return 'bread_croissant';
  if (cd === 'F142349' || n.includes('panini')) return 'bread_panini';

  // Trứng -> không gộp vào thịt gà
  if (n.includes('trứng') || n.includes('egg') || c5.includes('102011001')) return 'egg';

  // Xúc xích (Kiểm tra trước thịt gà/heo vì có "MTC xúc xích cà ri gà", "MTC xúc xích vịt"...)
  if (n.includes('xúc xích') || n.includes('sausage') || n.includes('merguez') ||
      n.includes('chorizo') || n.includes('frankfurter') ||
      c5.includes('102070104') || c5.includes('102070111') || c5.includes('sausage')) {
    return 'sausage';
  }

  // Gà
  if (n.includes('gà') || n.includes('chicken') || n.includes('ogari') ||
      c3.includes('chicken') || c5.includes('102070107') ||
      (c5.includes('chicken') && !c3.includes('10201'))) {
    if (n.includes('nguyên con') || n.includes('bỏ đầu chân') || n.includes('sạch nguyên con')) {
      return 'chicken_whole';
    }
    return 'chicken_parts';
  }

  // Heo
  if (n.includes('heo') || n.includes('lợn') || n.includes('pork') || n.includes('ba rọi') ||
      n.includes('sườn') || n.includes('nạc dăm') || n.includes('nạc nọng') ||
      n.includes('thịt vai') || n.includes('thịt xay') || n.includes('dăm bông') ||
      n.includes('torcho') || c5.includes('102070103') || c5.includes('pork')) {
    return 'pork';
  }

  // Bò
  if (n.includes('bò') || n.includes('beef') || n.includes('pastrami') ||
      c5.includes('102070101') || c5.includes('102070102') || c5.includes('beef')) {
    return 'beef';
  }

  // Cá hồi (chỉ tính cá hồi tươi/fillet chế biến, loại trừ cá hồi xông khói đóng gói ăn liền thuộc Delicatessen 10203)
  if ((n.includes('cá hồi') || n.includes('salmon')) &&
      !c3.includes('10203') && !c3.includes('delicatessen') &&
      !c5.includes('ready to eat') && !n.includes('xông khói')) {
    return 'salmon';
  }

  // Cá khác / basa
  if (n.includes('cá basa') || n.includes('basa') || n.includes('cá phi lê') ||
      n.includes('cá biển') || n.includes('cá ngừ') ||
      (c5.includes('102080101') && !n.includes('cá hồi') && !n.includes('salmon'))) {
    return 'fish_other';
  }

  // Hải sản / Tôm
  if (n.includes('tôm') || n.includes('hải sản') || n.includes('seafood') ||
      n.includes('shrimp') || n.includes('mực') || n.includes('ngao') || n.includes('sò') ||
      c5.includes('102080102') || c5.includes('102080103')) {
    return 'seafood';
  }

  return 'other';
}

// Link số lượng món chế biến Bước 2 với tổng số lượng nguyên liệu tương ứng ở Bước 1
function getStep1LinkedQty_(dishCode, dishName, groupTotals) {
  const code = String(dishCode || '').toUpperCase().trim();
  const name = String(dishName || '').toLowerCase().trim();

  // Combo bánh mì nguội kẹp -> khớp với Bánh Mì Baguette (F160001) ở Bước 1
  if (code === 'F167398' || name.includes('bánh mì nguội kẹp')) {
    return groupTotals['bread_baguette'] || 0;
  }
  // Combo bánh sừng trâu lạnh -> khớp với Bánh Sừng Trâu (F205705) ở Bước 1
  if (code === 'F202375' || name.includes('sừng trâu') || name.includes('sừng bò')) {
    return groupTotals['bread_croissant'] || 0;
  }
  // Combo bánh mì kẹp nướng -> khớp với Bánh Panini (F142349) ở Bước 1
  if (code === 'F169024' || name.includes('bánh mì kẹp nướng') || (name.includes('combo') && name.includes('panini'))) {
    return groupTotals['bread_panini'] || 0;
  }
  // Món thịt gà (tất cả gà nướng) -> link với tổng số gram gà sống ở Bước 1
  if (code === 'F166135' || (name.includes('gà') && !name.includes('nguyên con'))) {
    return groupTotals['chicken_parts'] || 0;
  }
  // Gà quay nguyên con -> link với số gram gà nguyên con ở Bước 1
  if (code === 'F166148' || name.includes('nguyên con')) {
    return groupTotals['chicken_whole'] || 0;
  }
  // Món thịt heo -> link với tổng gram thịt heo ở Bước 1
  if (code === 'F166141' || name.includes('thịt heo') || name.includes('heo')) {
    return groupTotals['pork'] || 0;
  }
  // Món thịt bò -> link với thịt bò ở Bước 1
  if (code === 'F166132' || (name.includes('thịt bò') && !name.includes('lasagna'))) {
    return groupTotals['beef'] || 0;
  }
  // Xúc xích -> link với xúc xích ở Bước 1
  if (code === 'F166139' || name.includes('xúc xích')) {
    return groupTotals['sausage'] || 0;
  }
  // Cá phi lê đặc biệt (cá hồi) -> link với cá hồi ở Bước 1
  if (code === 'F205747' || name.includes('đặc biệt') || name.includes('cá hồi')) {
    return groupTotals['salmon'] || 0;
  }
  // Món cá phi lê khác -> link với cá phi lê khác ở Bước 1
  if (code === 'F205748' || (name.includes('cá phi lê') && !name.includes('đặc biệt')) || name.includes('basa')) {
    return groupTotals['fish_other'] || 0;
  }
  // Hải sản -> link với hải sản ở Bước 1
  if (code === 'F166144' || name.includes('hải sản') || name.includes('tôm')) {
    return groupTotals['seafood'] || 0;
  }
  return 0;
}

// Hàm xáo trộn mảng ngẫu nhiên
function shuffleArray_(arr) {
  if (!arr || !Array.isArray(arr)) return [];
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Xử lý khoảng số lượng ngẫu nhiên: (3-6), (1-4), (1 -> 4), (500 - 1000)...
function parseRandomQty(str) {
  if (typeof str === 'number') return str;
  if (!str) return 1;
  const s = String(str).trim();
  const match = s.match(/(\d+(?:\.\d+)?)\s*(?:-|->|đến|to)\s*(\d+(?:\.\d+)?)/);
  if (match) {
    const min = parseFloat(match[1]);
    const max = parseFloat(match[2]);
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  const single = s.match(/(\d+(?:\.\d+)?)/);
  if (single) return parseFloat(single[1]);
  return 1;
}

function randomTime(startH, endH) {
  const h = Math.floor(Math.random() * (endH - startH + 1) + startH);
  const m = Math.floor(Math.random() * 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}
function formatDateVN(date) { return Utilities.formatDate(date, Session.getScriptTimeZone(), "dd/MM/yyyy"); }
function getYesterdayStatsByCat5(ss, today) {
    const sheetLog = ss.getSheetByName("FoodSafetyLog");
    if (!sheetLog) return {};
    const tz = getSystemTimeZone_();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const yComp = Utilities.formatDate(yesterday, tz, "yyyyMMdd");
    const data = sheetLog.getDataRange().getValues();
    const stats = {};
    for (let i = 1; i < data.length; i++) {
        const row = data[i];
        const rowComp = normalizeDateToYMD_(row[0], tz);
        if (rowComp === yComp) {
            const timeVal = row[1];
            let h = 0;
            if (timeVal instanceof Date) h = timeVal.getHours();
            else if (typeof timeVal === 'string') h = parseInt(timeVal.split(':')[0]) || 0;
            if (h >= 12) {
                const cat5 = String(row[10] || "").toUpperCase().trim();
                const qty = parseFloat(row[5]) || 0;
                if (cat5) { if (!stats[cat5]) stats[cat5] = 0; stats[cat5] += qty; }
            }
        }
    }
    return stats;
}
//=========================================================

function warehouseConfiguredBranches_() {
  const sheet = getPurchaseSpreadsheet_().getSheetByName(WAREHOUSE_CONFIG);
  if (!sheet || sheet.getLastRow() < 2) throw new Error('SCHEMA_MISMATCH: Config_Warehouse chưa có dữ liệu kho.');
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  });
  var deptCol = headers.indexOf('DEPT');
  var nameCol = headers.indexOf('DETAILSSTORE');
  if (nameCol < 0) nameCol = headers.indexOf('NAME');
  if (nameCol < 0) nameCol = headers.indexOf('STORE');
  var whCol = headers.indexOf('WAREHOUSE');
  var siteCol = headers.indexOf('SITE');

  return values.slice(1).map(function(row) {
    var code = String((deptCol >= 0 ? row[deptCol] : row[1]) || '').trim().toUpperCase();
    var name = String((nameCol >= 0 ? row[nameCol] : row[0]) || '').trim();
    var warehouse = String((whCol >= 0 ? row[whCol] : row[2]) || '').trim();
    var site = String((siteCol >= 0 ? row[siteCol] : row[3]) || '').trim();
    return {
      name: name || code,
      code: code || name.toUpperCase(),
      warehouse: warehouse,
      site: site
    };
  }).filter(function(branch) { return branch.name && branch.code; });
}

function warehouseResolveAuthorizedBranch_(actor, requestedCode) {
  const code = String(requestedCode || '').trim().toUpperCase();
  if (!code || code === 'ALL') throw new Error('INVALID_BRANCH: Cần chọn một mã chi nhánh/kho cụ thể.');
  if (!purchaseBranchAllowed_(actor, code)) throw new Error('FORBIDDEN: Không có quyền thao tác tại chi nhánh/kho này.');
  var configured = [];
  try {
    configured = warehouseConfiguredBranches_();
  } catch (e) {
    if (actor && actor.isGlobal) {
      return { code: code, name: code, warehouse: code, site: '' };
    }
    throw e;
  }
  const branch = configured.find(function(item) {
    return item.code === code || item.name.toUpperCase() === code || item.warehouse.toUpperCase() === code;
  });
  if (!branch) {
    if (actor && actor.isGlobal) {
      return { code: code, name: code, warehouse: code, site: '' };
    }
    throw new Error('INVALID_BRANCH: Mã chi nhánh không có trong Config_Warehouse.');
  }
  return branch;
}

function warehouseEnsureFestiveColumn_(sheet, values, headers, branchColumn) {
  var lastColumn = typeof sheet.getLastColumn === 'function' ? Number(sheet.getLastColumn()) || 0 : headers.length;
  var targetColIndex = lastColumn < 8 ? 8 : (lastColumn + 1);
  sheet.getRange(1, targetColIndex).setValue('Festive Warehouse');

  var siteColumn = headers.indexOf('SITE');
  var usedCodes = {};
  var rowValues = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i] || [];
    var branch = String(row[branchColumn] || '').trim().toUpperCase();
    if (!branch) {
      rowValues.push(['']);
      continue;
    }
    var base = String((siteColumn >= 0 ? row[siteColumn] : '') || branch)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || branch;
    var candidate = /_FESTIVE$/i.test(base) ? base : (base + '_FESTIVE');
    if (usedCodes[candidate]) {
      var branchBase = /_FESTIVE$/i.test(branch) ? branch : (branch + '_FESTIVE');
      candidate = branchBase;
      var seq = 2;
      while (usedCodes[candidate]) {
        candidate = branchBase + '_' + seq;
        seq++;
      }
    }
    usedCodes[candidate] = true;
    rowValues.push([candidate]);
  }
  if (rowValues.length) {
    sheet.getRange(2, targetColIndex, rowValues.length, 1).setValues(rowValues);
  }
  var ss = (typeof sheet.getParent === 'function' ? sheet.getParent() : null) || getPurchaseSpreadsheet_();
  if (ss && !ss.getSheetByName('FestiveWarehouseLog')) {
    var festiveLog = ss.insertSheet('FestiveWarehouseLog');
    if (typeof warehouseVoucherEnsureLedgerMetadataForSheet_ === 'function') {
      warehouseVoucherEnsureLedgerMetadataForSheet_(festiveLog, 'FestiveWarehouseLog', true);
    } else {
      festiveLog.appendRow([
        'Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity',
        'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Nhà Cung Cấp',
        'VoucherId', 'OperationId', 'LedgerLineId'
      ]);
    }
  }
  return sheet.getDataRange().getValues();
}

function warehouseFestiveMappings_(allowAutoProvision) {
  var sheet = getPurchaseSpreadsheet_().getSheetByName('Config_Warehouse');
  if (!sheet || sheet.getLastRow() < 2) {
    throw new Error('FESTIVE_CONFIG_MISSING: Chưa có dữ liệu chi nhánh trong Config_Warehouse.');
  }
  var values = sheet.getDataRange().getValues();
  var normalizeHeader = function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  };
  var headers = values[0].map(normalizeHeader);
  var branchColumn = headers.indexOf('DEPT');
  var festiveColumn = headers.indexOf('FESTIVEWAREHOUSE');
  if (branchColumn < 0) {
    throw new Error('FESTIVE_CONFIG_MISSING: Cần có cột Dept và Festive Warehouse trong Config_Warehouse.');
  }
  if (festiveColumn < 0 && allowAutoProvision === true) {
    values = warehouseEnsureFestiveColumn_(sheet, values, headers, branchColumn);
    headers = values[0].map(normalizeHeader);
    branchColumn = headers.indexOf('DEPT');
    festiveColumn = headers.indexOf('FESTIVEWAREHOUSE');
  }
  var nameColumn = headers.indexOf('DETAILSSTORE');
  if (branchColumn < 0 || festiveColumn < 0) {
    throw new Error('FESTIVE_CONFIG_MISSING: Cần có cột Dept và Festive Warehouse trong Config_Warehouse.');
  }
  var byCode = {};
  var mappings = [];
  values.slice(1).forEach(function(row) {
    var branch = String(row[branchColumn] || '').trim().toUpperCase();
    var code = String(row[festiveColumn] || '').trim().toUpperCase();
    if (!branch || !code) return;
    if (byCode[code] && byCode[code].branch !== branch) {
      throw new Error('FESTIVE_CONFIG_AMBIGUOUS: Mã kho Festive ' + code + ' được gán cho nhiều chi nhánh.');
    }
    if (byCode[code]) return;
    var mapping = {
      code: code,
      branch: branch,
      name: String(nameColumn < 0 ? branch : row[nameColumn] || branch).trim()
    };
    byCode[code] = mapping;
    mappings.push(mapping);
  });
  return mappings;
}

function warehouseFestiveMappingsOrEmpty_() {
  try {
    return warehouseFestiveMappings_(false);
  } catch (error) {
    if (String(error && error.message || error).indexOf('FESTIVE_CONFIG_MISSING:') === 0) return [];
    throw error;
  }
}

function warehouseResolveAuthorizedFestiveWarehouse_(actor, requestedCode) {
  var code = String(requestedCode || '').trim().toUpperCase();
  var mappings = warehouseFestiveMappings_(true);
  var authorized = mappings.filter(function(item) {
    return purchaseBranchAllowed_(actor, item.branch);
  });
  if (!authorized.length) throw new Error('FORBIDDEN: Bạn chưa được phân quyền kho Festive nào.');
  if (!code || code === 'ALL') {
    return authorized[0];
  }
  var mapping = authorized.find(function(item) { return item.code === code; });
  if (!mapping) {
    var anyMapping = mappings.find(function(item) { return item.code === code; });
    if (anyMapping) throw new Error('FORBIDDEN: Không có quyền thao tác tại kho Festive này.');
    return authorized[0];
  }
  return mapping;
}

function warehouseIsFestiveWarehouseCode_(warehouseCode) {
  var code = String(warehouseCode || '').trim().toUpperCase();
  if (!code) return false;
  try {
    return warehouseFestiveMappings_().some(function(item) { return item.code === code; });
  } catch (error) {
    if (String(error && error.message || error).indexOf('FESTIVE_CONFIG_MISSING:') === 0) return false;
    throw error;
  }
}

function warehouseResolveAuthorizedWarehouse_(actor, requestedCode, knownFestiveMappings) {
  var code = String(requestedCode || '').trim().toUpperCase();
  if (!code || code === 'ALL') throw new Error('INVALID_BRANCH: Cần chọn một mã chi nhánh/kho cụ thể.');
  var mappings = knownFestiveMappings || warehouseFestiveMappingsOrEmpty_();
  var festiveMapping = mappings.find(function(item) { return item.code === code; });
  if (festiveMapping) {
    if (!purchaseBranchAllowed_(actor, festiveMapping.branch)) {
      throw new Error('FORBIDDEN: Không có quyền thao tác tại kho Festive này.');
    }
    return {
      code: festiveMapping.code,
      branchCode: festiveMapping.branch,
      name: festiveMapping.name,
      isFestive: true
    };
  }
  var branch = warehouseResolveAuthorizedBranch_(actor, code);
  return {
    code: branch.code,
    branchCode: branch.code,
    name: branch.name,
    isFestive: false
  };
}

function warehouseActorCanAccessWarehouse_(actor, warehouseCode, knownFestiveMappings) {
  var code = String(warehouseCode || '').trim().toUpperCase();
  if (!code) return false;
  if (actor && actor.isGlobal) return true;
  if (actor && Array.isArray(actor.allowedStores) && (actor.allowedStores.includes('ALL') || actor.allowedStores.includes(code))) {
    return true;
  }
  try {
    warehouseResolveAuthorizedWarehouse_(actor, warehouseCode, knownFestiveMappings);
    return true;
  } catch (error) {
    if (String(error && error.message || error).indexOf('FESTIVE_CONFIG_AMBIGUOUS:') === 0) throw error;
    return false;
  }
}

function warehouseLedgerSheetForCode_(spreadsheet, warehouseCode, knownFestiveMappings) {
  var code = String(warehouseCode || '').trim().toUpperCase();
  var mappings = knownFestiveMappings || warehouseFestiveMappingsOrEmpty_();
  var isFestive = mappings.some(function(mapping) { return mapping.code === code; });
  var sheetName = isFestive ? 'FestiveWarehouseLog' : 'WarehouseLog';
  var sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    throw new Error('SCHEMA_NOT_INITIALIZED: Không tìm thấy ' + sheetName + '. Admin cần chạy setupWarehouseVoucherBackend.');
  }
  return sheet;
}

function warehouseLedgerSheetsForScope_(spreadsheet, warehouseCode) {
  var code = String(warehouseCode || '').trim().toUpperCase();
  if (code && code !== 'ALL') {
    return [warehouseLedgerSheetForCode_(spreadsheet, code)];
  }
  var regular = spreadsheet.getSheetByName('WarehouseLog');
  if (!regular) throw new Error('SCHEMA_MISMATCH: Không tìm thấy WarehouseLog.');
  var sheets = [regular];
  if (warehouseFestiveMappingsOrEmpty_().length) {
    var festive = spreadsheet.getSheetByName('FestiveWarehouseLog');
    if (!festive) {
      throw new Error('SCHEMA_NOT_INITIALIZED: Không tìm thấy FestiveWarehouseLog. Admin cần chạy setupWarehouseVoucherBackend.');
    }
    sheets.push(festive);
  }
  return sheets;
}

function warehouseLedgerRowsForScope_(spreadsheet, warehouseCode) {
  var rows = [];
  warehouseLedgerSheetsForScope_(spreadsheet, warehouseCode).forEach(function(sheet) {
    var data = warehouseLedgerReadSheetData_(sheet);
    if (data.length > 1) Array.prototype.push.apply(rows, data.slice(1));
  });
  return rows;
}

function warehouseLedgerReadSheetData_(sheet) {
  return sheet.getDataRange().getValues().map(function(row) {
    var normalized = row.slice(0, 16);
    while (normalized.length < 16) normalized.push('');
    return normalized;
  });
}

function warehouseLedgerDataForScope_(spreadsheet, warehouseCode) {
  var sheets = warehouseLedgerSheetsForScope_(spreadsheet, warehouseCode);
  var firstSheetData = warehouseLedgerReadSheetData_(sheets[0]);
  var data = firstSheetData.length ? [firstSheetData[0]] : [Array(16).fill('')];
  sheets.forEach(function(sheet) {
    var sheetData = sheet === sheets[0] ? firstSheetData : warehouseLedgerReadSheetData_(sheet);
    if (sheetData.length > 1) Array.prototype.push.apply(data, sheetData.slice(1));
  });
  return data;
}

function getFestiveMovementConfig(token) {
  var actor = purchaseRequireActor_(token);
  var warehouses = warehouseFestiveMappings_(true).filter(function(item) {
    return purchaseBranchAllowed_(actor, item.branch);
  }).map(function(item) {
    return { label: item.name, code: item.code, branchCode: item.branch, festiveWarehouse: item.code };
  });
  return { warehouses: warehouses, reasons: [] };
}

function getMovementConfig(token) {
  const actor = purchaseRequireActor_(token);
  const branches = warehouseConfiguredBranches_().filter(function(branch) {
    return actor.isGlobal || actor.allowedStores.includes(branch.code);
  });
  const sheet = getPurchaseSpreadsheet_().getSheetByName(WAREHOUSE_CONFIG);
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(function(value) { return String(value).toLowerCase().trim(); });
  const idxReason = headers.indexOf('reason code');
  const reasons = [];
  if (idxReason >= 0) {
    for (let i = 1; i < data.length; i++) {
      if (data[i][idxReason]) reasons.push({ label: data[i][idxReason - 1] || data[i][idxReason], code: data[i][idxReason] });
    }
  }
  return {
    warehouses: branches.map(function(branch) {
      return { label: branch.name, code: branch.code, wh: branch.warehouse, site: branch.site };
    }),
    reasons: reasons
  };
}

function getWarehouseVoucherMovementConfig(token) {
  var actor = purchaseRequireActor_(token);
  var config = getMovementConfig(token);
  var festiveWarehouses = warehouseFestiveMappingsOrEmpty_().filter(function(item) {
    return purchaseBranchAllowed_(actor, item.branch);
  }).map(function(item) {
    return { label: item.name + ' (Festive)', code: item.code, festiveWarehouse: item.code };
  });
  config.warehouses = config.warehouses.concat(festiveWarehouses);
  return config;
}

/* =========================================================
   BACKEND: XỬ LÝ KHO (WAREHOUSE) - UPDATED VENDOR
   ========================================================= */
function handleWarehouseTransaction(token, payload) {
  if (!payload) return { success: false, error: 'Dữ liệu rỗng.' };
  return processWarehouseAction_Dyn(token, {
    action: payload.action,
    voucherNumber: payload.voucherNumber,
    warehouse: payload.branch,
    date: payload.deliveryDate,
    partner: payload.buyer,
    reason: payload.note,
    status: payload.status,
    items: payload.items
  });
}

/* =========================================================
   API: XỬ LÝ CHỨNG TỪ KHO ĐA NGÀNH HÀNG (GRN / GIN / TRN / RET)
   ========================================================= */
function processWarehouseAction_Dyn(token, payload) {
  try {
    var actor = purchaseRequireActor_(token);
    var requestedAction = String(payload && payload.action || '').trim().toUpperCase();
    if (requestedAction !== 'ASSEMBLY') {
      return purchaseResult_(false, 'WORKFLOW_REQUIRED', 'Nghiệp vụ kho cần sử dụng vòng đời chứng từ mới.');
    }
    if (!payload || !Array.isArray(payload.items) || !payload.items.length) throw new Error('VALIDATION: Chứng từ phải có ít nhất một dòng hàng.');
    var vNum = String(payload.voucherNumber || '').trim();
    var action = String(payload.action || '').trim().toUpperCase();
    var supportedActions = ['IMPORT', 'EXPORT', 'TRANSFER', 'RETURN', 'ASSEMBLY', 'ADJUSTMENT', 'MOVEMENT_JOURNAL', 'MJ', 'PNK', 'PXK', 'PCK', 'PRT'];
    if (!/^[A-Za-z0-9_-]{3,50}$/.test(vNum) || !supportedActions.includes(action)) {
      throw new Error('VALIDATION: Mã chứng từ hoặc nghiệp vụ kho không hợp lệ.');
    }
    var spreadsheet = getPurchaseSpreadsheet_();
    var requestedWarehouse = payload && (payload.warehouse || payload.branch) || actor.store;
    var warehouse = warehouseResolveAuthorizedWarehouse_(actor, requestedWarehouse);
    var sheet = warehouseLedgerSheetForCode_(spreadsheet, warehouse.code);
    if (!sheet || sheet.getLastColumn() < 13) throw new Error('SCHEMA_MISMATCH: WarehouseLog chưa được cấu hình đủ cột.');
    var transfer = action === 'TRANSFER' || action === 'PCK';
    var sourceBranch;
    var destinationBranch;
    var branch;
    if (transfer) {
      sourceBranch = warehouseResolveAuthorizedWarehouse_(actor, payload.sourceWarehouse);
      destinationBranch = warehouseResolveAuthorizedWarehouse_(actor, payload.destinationWarehouse);
      if (sourceBranch.code === destinationBranch.code) throw new Error('VALIDATION: Kho đi và kho nhận phải khác nhau.');
    } else {
      branch = warehouse;
    }

    var timestamp = new Date();
    var partner = String(payload.partner || payload.buyer || '').trim();
    var date = String(payload.date || payload.deliveryDate || Utilities.formatDate(timestamp, getSystemTimeZone_(), 'yyyy-MM-dd'));
    var note = String(payload.reason || payload.note || '');
    var status = String(payload.status || 'COMPLETED');
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var existingRows = sheet.getDataRange().getValues();
      if (existingRows.slice(1).some(function(row) { return String(row[9] || '').indexOf('[' + vNum + ']') !== -1; })) {
        throw new Error('DUPLICATE_VOUCHER: Số chứng từ đã tồn tại trong sổ kho.');
      }
      var rows = [];
      payload.items.forEach(function(item) {
        var quantity = Number(item && (item.quantity !== undefined ? item.quantity : item.qty));
        var code = String(item && (item.code || item.itemNumber) || '').trim();
        var name = String(item && (item.name || item.nameVn) || '').trim();
        if (!code || !name || !isFinite(quantity) || quantity === 0 ||
            (action !== 'ASSEMBLY' && quantity < 0)) {
          throw new Error('VALIDATION: Dòng hàng thiếu mã/tên hoặc số lượng không hợp lệ.');
        }
        var itemNote = '[' + vNum + '] ' + note + (item.note ? ' | ' + String(item.note) : '');
        var vendor = String(item.vendor || item.supplier || partner || '');
        if (transfer) {
          var absoluteQty = Math.abs(quantity);
          rows.push([timestamp, 'TRANSFER_OUT', code, name, item.unit || 'Cái', absoluteQty, actor.username, sourceBranch.code, partner, itemNote + ' | Đến kho: ' + destinationBranch.code, date, status, vendor]);
          rows.push([timestamp, 'TRANSFER_IN', code, name, item.unit || 'Cái', absoluteQty, actor.username, destinationBranch.code, partner, itemNote + ' | Từ kho: ' + sourceBranch.code, date, status, vendor]);
        } else {
          rows.push([timestamp, action, code, name, item.unit || 'Cái', quantity, actor.username, branch.code, partner, itemNote, date, status, vendor]);
        }
      });
      if (!rows.length) throw new Error('VALIDATION: Không có dòng hàng hợp lệ.');
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 13).setValues(rows);
      return { success: true, message: 'Đã ghi chứng từ kho ' + vNum + '.', rowCount: rows.length };
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    Logger.log("processWarehouseAction_Dyn error: " + err.toString());
    return { success: false, error: String(err.message || err) };
  }
}

/**
 * API: LẤY DANH SÁCH CHỨNG TỪ KHO ĐÃ TẠO (PNK / PXK / PCK / ALL)
 */
function getWarehouseVouchersList(token, mode, branchFilter) {
  var actor = purchaseRequireActor_(token);
  try {
    var ss = getPurchaseSpreadsheet_();
    var requestedBranch = String(branchFilter || 'ALL').trim().toUpperCase();
    var festiveMappings = warehouseFestiveMappingsOrEmpty_();
    if (requestedBranch !== 'ALL' && !(actor && actor.isGlobal)) {
      warehouseResolveAuthorizedWarehouse_(actor, requestedBranch, festiveMappings);
    }
    var targetMode = (mode || 'ALL').toUpperCase();

    // 1. Fetch ERP workflow vouchers from WarehouseVouchers
    var workflowList = [];
    try {
      if (typeof warehouseVoucherListForActor_ === 'function') {
        workflowList = warehouseVoucherListForActor_(actor, targetMode, requestedBranch) || [];
      }
    } catch (wfErr) {
      Logger.log("getWarehouseVouchersList workflow error: " + wfErr.toString());
      var errStr = String(wfErr && wfErr.message || wfErr);
      if (errStr.indexOf('SCHEMA_NOT_INITIALIZED') !== -1 || errStr.indexOf('setupWarehouseVoucherBackend') !== -1) {
        throw wfErr;
      }
    }

    // 2. Fetch legacy vouchers from WarehouseLog / FestiveWarehouseLog
    var list = [];
    try {
      var data = warehouseLedgerRowsForScope_(ss, requestedBranch);
      var vouchersMap = {};

      for (var i = data.length - 1; i >= 0; i--) {
        var row = data[i];
        if (String(row[13] || '').trim()) continue; // Skip lines linked to ERP workflow
        var rawAction = String(row[1] || '').trim().toUpperCase();
        
        if (targetMode !== 'ALL') {
          if (targetMode === 'IMPORT' && rawAction !== 'IMPORT' && rawAction !== 'PNK') continue;
          if (targetMode === 'EXPORT' && rawAction !== 'EXPORT' && rawAction !== 'PXK') continue;
          if (targetMode === 'TRANSFER' && rawAction !== 'TRANSFER' && rawAction !== 'PCK' && rawAction !== 'PDC' && rawAction !== 'TRANSFER_OUT' && rawAction !== 'TRANSFER_IN') continue;
          if (targetMode === 'RETURN' && rawAction !== 'RETURN' && rawAction !== 'PRT') continue;
        }
        var rowBranch = String(row[7] || '').trim().toUpperCase();
        if (!(actor && actor.isGlobal) && !warehouseActorCanAccessWarehouse_(actor, rowBranch, festiveMappings)) continue;
        if (requestedBranch !== 'ALL' && rowBranch !== requestedBranch) continue;

        var note = String(row[9] || '');
        var transferDestination = note.match(/\|\s*Đến kho:\s*([^|]+)/i);
        var transferSource = note.match(/\|\s*Từ kho:\s*([^|]+)/i);
        var isTransferIn = rawAction === 'TRANSFER_IN';
        if (isTransferIn && requestedBranch === 'ALL' && transferSource &&
            !(actor && actor.isGlobal) && warehouseActorCanAccessWarehouse_(actor, transferSource[1].trim(), festiveMappings)) continue;
        var vNum = "";
        var m = note.match(/^\[([^\]]+)\]/);
        if (m && m[1]) {
          vNum = m[1].trim();
        } else {
          vNum = (rawAction === 'EXPORT' || rawAction === 'PXK' ? 'PXK' : (rawAction.indexOf('TRANSFER') === 0 || rawAction === 'PCK' ? 'PCK' : 'PNK')) + (row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "yyMMdd") : "");
        }

        var ts = row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm") : "";
        var dateStr = row[10] ? (row[10] instanceof Date ? Utilities.formatDate(row[10], Session.getScriptTimeZone(), "dd/MM/yyyy") : String(row[10])) : (row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "dd/MM/yyyy") : "");

        var qty = Number(row[5]) || 0;
        var itemPrice = 0;
        var amount = qty * itemPrice;

        if (!vouchersMap[vNum]) {
          vouchersMap[vNum] = {
            voucherNumber: vNum,
            code: vNum,
            action: isTransferIn ? 'TRANSFER' : rawAction,
            type: rawAction === 'EXPORT' || rawAction === 'PXK' ? 'PXK' : (rawAction.indexOf('TRANSFER') === 0 || rawAction === 'TRANSFER' || rawAction === 'PCK' ? 'PCK' : 'PNK'),
            date: dateStr,
            postingDate: dateStr,
            timestamp: ts,
            partner: String(row[8] || ''),
            warehouse: rowBranch,
            sourceWarehouse: isTransferIn && transferSource ? transferSource[1].trim() : rowBranch,
            destWarehouse: isTransferIn ? rowBranch : (transferDestination ? transferDestination[1].trim() : ''),
            reason: note.replace(/^\[[^\]]+\]\s*/, ''),
            status: String(row[11] || 'Đã ghi sổ'),
            user: String(row[6] || ''),
            industryProfile: '',
            items: [],
            itemsCount: 0,
            totalQuantity: 0,
            grandTotal: 0
          };
        }

        vouchersMap[vNum].items.push({
          code: String(row[2] || ''),
          name: String(row[3] || ''),
          unit: String(row[4] || 'Cái'),
          quantity: qty,
          price: itemPrice,
          amount: amount,
          vendor: String(row[12] || '')
        });
        vouchersMap[vNum].itemsCount++;
        vouchersMap[vNum].totalQuantity += qty;
        vouchersMap[vNum].grandTotal += amount;
      }

      for (var key in vouchersMap) {
        list.push(vouchersMap[key]);
      }
    } catch (legacyErr) {
      Logger.log("getWarehouseVouchersList legacy error: " + legacyErr.toString());
    }

    return workflowList.concat(list);
  } catch (err) {
    Logger.log("getWarehouseVouchersList error: " + err.toString());
    throw err;
  }
}

/* =========================================================
   API: LẤY DANH SÁCH SẢN PHẨM LOUNGE & BAKERY TỪ MASTER DATA
   - Lọc theo Cột AD (Category 50xxx, loại trừ 50801, 50802, 50901)
   - Lọc trạng thái Cột AU: Purchasing Status == 'None'
   - Phân loại theo từng Category riêng như trong Cột AD
   ========================================================= */
function getLoungeProducts(userStore) {
  try {
    const sheet = getMasterDataSheet_();
    if (!sheet || sheet.getLastRow() < 2) {
      return { success: false, items: [], categories: [], message: "Không tìm thấy sheet dữ liệu hàng hóa" };
    }

    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(h => String(h || '').trim());
    const headersLow = headers.map(h => h.toLowerCase());

    // 1. Xác định vị trí cột linh hoạt
    // Cột B: Product ID
    let idIdx = headersLow.findIndex(h => h === 'product id' || h.includes('item number') || h.includes('mã hàng') || h === 'id');
    if (idIdx === -1 && headers.length > 1) idIdx = 1;

    // Cột Barcode
    let barcodeIdx = headersLow.findIndex(h => h.includes('barcode') || h.includes('mã vạch'));
    if (barcodeIdx === -1) barcodeIdx = idIdx;

    // Tên tiếng Anh & tiếng Việt
    let nameEnIdx = headersLow.findIndex(h => h.includes('product name price tag') || h.includes('english name') || (h.includes('product name') && !h.includes('vi')));
    if (nameEnIdx === -1 && headers.length > 2) nameEnIdx = 2;

    let nameVnIdx = headersLow.findIndex(h => h.includes('product name vi price tag') || h.includes('vietnamese name') || h.includes('tên hàng') || h.includes('tên sp'));
    if (nameVnIdx === -1 && headers.length > 4) nameVnIdx = 4;

    // ĐVT
    let unitIdx = headersLow.findIndex(h => h.includes('inventory unit') || h.includes('unit') || h.includes('đvt'));
    if (unitIdx === -1 && headers.length > 9) unitIdx = 9;

    // Giá HN & HCM
    let pHNIdx = headersLow.findIndex(h => (h.includes('hanoi') || h.includes('hn')) && h.includes('price') && !h.includes('exclude'));
    if (pHNIdx === -1 && headers.length > 14) pHNIdx = 14;

    let pHCMIdx = headersLow.findIndex(h => (h.includes('hcm') || h.includes('saigon')) && h.includes('price') && !h.includes('exclude'));
    if (pHCMIdx === -1 && headers.length > 19) pHCMIdx = 19;

    // Cột AD: Category Level 3
    let cat3Idx = headersLow.findIndex(h => h.includes('category name level 3') || h.includes('category level 3') || h.includes('name level 3') || h.includes('level 3') || h.includes('cat 3'));
    if (cat3Idx === -1 && headers.length > 29) cat3Idx = 29;

    // Cột AU: Purchasing Status
    let statusIdx = headersLow.findIndex(h => h.includes('purchasing status') || h === 'purchasing' || h.includes('status'));
    if (statusIdx === -1 && headers.length > 46) statusIdx = 46;

    // Các category loại trừ theo yêu cầu
    const EXCLUDED_CATS = ['50801', '50802', '50901'];

    const items = [];
    const catMap = {};

    const parseNum = function(v) {
      if (typeof v === 'number') return (isNaN(v) || v > 1000000000) ? 0 : v;
      if (!v) return 0;
      let s = String(v).trim();
      if (s.includes('.') && !s.includes(',')) {
        if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
      } else if (s.includes(',') && !s.includes('.')) {
        if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
        else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
        else s = s.replace(',', '.');
      }
      let n = parseFloat(s) || 0;
      return (isNaN(n) || n > 1000000000) ? 0 : n;
    };

    const isStoreHcm = String(userStore || '').toUpperCase().includes('HCM') || String(userStore || '').toUpperCase().includes('SAIGON');

    for (let r = 1; r < data.length; r++) {
      const row = data[r];

      // 1. Kiểm tra Cột AD: Category 50xxx
      const rawCat = String(cat3Idx > -1 ? row[cat3Idx] || '' : '').trim();
      if (!rawCat) continue;

      // Phải thuộc 50xxx (bắt đầu bằng 50 hoặc chứa mã 50xxx)
      const is50xxx = /^50\d{3}/.test(rawCat) || rawCat.startsWith('50') || /(?:^|\D)50\d{3}(?:\D|$)/.test(rawCat);
      if (!is50xxx) continue;

      // Loại trừ 50801, 50802, 50901
      const isExcluded = EXCLUDED_CATS.some(ex => rawCat.includes(ex));
      if (isExcluded) continue;

      // 2. Kiểm tra Cột AU: Trạng thái 'None'
      const rawStatus = String(statusIdx > -1 ? row[statusIdx] || '' : '').trim().toLowerCase();
      if (rawStatus !== 'none') continue;

      // 3. Trích xuất thông tin sản phẩm
      const rawId = String(idIdx > -1 ? row[idIdx] || '' : '').trim();
      const cleanId = rawId.replace(/^MS\s+D365\s+FO\s+/i, '').trim();
      if (!cleanId) continue;

      const barcode = String(barcodeIdx > -1 ? row[barcodeIdx] || '' : '').trim() || cleanId;
      let nameEn = String(nameEnIdx > -1 ? row[nameEnIdx] || '' : '').trim();
      let nameVn = String(nameVnIdx > -1 ? row[nameVnIdx] || '' : '').trim();
      if (!nameVn) nameVn = nameEn || cleanId;
      if (!nameEn) nameEn = nameVn;

      const unit = String(unitIdx > -1 ? row[unitIdx] || '' : '').trim() || 'Phần';
      const priceHN = parseNum(pHNIdx > -1 ? row[pHNIdx] : 0);
      const priceHCM = parseNum(pHCMIdx > -1 ? row[pHCMIdx] : 0);
      const price = (isStoreHcm && priceHCM > 0) ? priceHCM : (priceHN > 0 ? priceHN : (priceHCM > 0 ? priceHCM : 45000));

      // Nhóm Category riêng theo từng giá trị trong Cột AD
      if (!catMap[rawCat]) {
        catMap[rawCat] = {
          id: rawCat,
          name: rawCat,
          count: 0
        };
      }
      catMap[rawCat].count++;

      items.push({
        id: cleanId,
        code: cleanId,
        barcode: barcode,
        nameVn: nameVn,
        nameEn: nameEn,
        category: rawCat,
        categoryCode: rawCat,
        price: price,
        priceHN: priceHN,
        priceHCM: priceHCM,
        unit: unit,
        status: 'None',
        prepTime: '3-5 phút',
        badge: '',
        icon: getLoungeItemIcon_(rawCat, nameVn),
        recipeId: '',
        inStock: true,
        desc: `${nameVn} - Phân loại ${rawCat}`
      });
    }

    const categories = Object.keys(catMap).map(k => catMap[k]);

    return {
      success: true,
      items: items,
      categories: categories,
      totalCount: items.length
    };
  } catch (err) {
    Logger.log("getLoungeProducts error: " + err.toString());
    return { success: false, items: [], categories: [], error: err.toString() };
  }
}

// Helper chọn icon tự động theo tên / category món Lounge
function getLoungeItemIcon_(cat, name) {
  const n = (name + ' ' + cat).toLowerCase();
  if (n.includes('espresso') || n.includes('cà phê') || n.includes('coffee') || n.includes('latte') || n.includes('cappuccino') || n.includes('americano') || n.includes('macchiato')) return 'fa-mug-hot';
  if (n.includes('trà') || n.includes('tea') || n.includes('matcha')) return 'fa-leaf';
  if (n.includes('nước ép') || n.includes('juice') || n.includes('sinh tố') || n.includes('smoothie')) return 'fa-blender';
  if (n.includes('croissant') || n.includes('bánh mì') || n.includes('pastry') || n.includes('bread') || n.includes('danish') || n.includes('sourdough')) return 'fa-bread-slice';
  if (n.includes('tiramisu') || n.includes('cake') || n.includes('bánh ngọt') || n.includes('cheesecake') || n.includes('dessert') || n.includes('macaron')) return 'fa-cake-candles';
  if (n.includes('sandwich') || n.includes('salad') || n.includes('burger') || n.includes('brunch') || n.includes('thịt')) return 'fa-burger';
  if (n.includes('kem') || n.includes('gelato') || n.includes('ice cream')) return 'fa-ice-cream';
  return 'fa-utensils';
}

/* =========================================================
   API: LẤY CẤU HÌNH KHO & CÔNG TY CHUẨN (StoreConfigs & Config_Warehouse)
   ========================================================= */
function getWarehouseMasterData(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var warehouses = [];
    var reasonCodes = [];
    var companyInfo = {
      companyName: "",
      address: "",
      mst: "",
      hotline: "",
      branchName: ""
    };

    // 1. Đọc Config_Warehouse
    var whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    if (!whSheet || whSheet.getLastRow() < 2) {
      throw new Error('SCHEMA_MISMATCH: Config_Warehouse chưa có dữ liệu kho.');
    }
    if (whSheet.getLastRow() > 1) {
      var whRows = whSheet.getDataRange().getValues();
      for (var i = 1; i < whRows.length; i++) {
        var storeLabel = String(whRows[i][0] || '').trim();
        var dept = String(whRows[i][1] || '').trim();
        var whCode = String(whRows[i][2] || '').trim();
        var site = String(whRows[i][3] || '').trim();
        var reason = String(whRows[i][4] || '').trim();
        var rCode = String(whRows[i][5] || '').trim();

        if (storeLabel && (actor.isGlobal || actor.allowedStores.indexOf(dept.toUpperCase()) !== -1) &&
            !warehouses.some(function(w) { return w.label === storeLabel && w.dept === dept; })) {
          warehouses.push({
            label: storeLabel,
            dept: dept,
            warehouse: whCode,
            site: site
          });
        }

        if (reason && rCode && !reasonCodes.some(function(r) { return r.code === rCode; })) {
          reasonCodes.push({
            name: reason,
            code: rCode
          });
        }
      }
    }

    // Keep legacy central-warehouse entries visible only to global administrators.
    if (actor.isGlobal && !warehouses.some(function(w) { return w.warehouse === 'S01_17' && w.label.includes('Kho Tổng'); })) {
      warehouses.unshift({ label: 'S01_17 Kho Tổng Miền Bắc (Hà Nội)', dept: 'WH-MB', warehouse: 'S01_17', site: 'HANATBP' });
    }
    if (actor.isGlobal && !warehouses.some(function(w) { return w.warehouse === 'S02_14' && w.label.includes('Kho Tổng'); })) {
      warehouses.splice(1, 0, { label: 'S02_14 Kho Tổng Miền Nam (Phú Mỹ Hưng - HCM)', dept: 'WH-MN', warehouse: 'S02_14', site: 'SGNAPMH' });
    }

    // 2. Đọc StoreConfigs, fallback sang Config_System nếu chưa có StoreConfigs
    var cfgSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    var matchedRow = null;
    if (cfgSheet && cfgSheet.getLastRow() > 1) {
      var cfgRows = cfgSheet.getDataRange().getValues();
      var targetStore = String(actor.username || '').toLowerCase().trim();
      if (targetStore) {
        matchedRow = cfgRows.slice(1).find(function(r) {
          return String(r[0] || '').toLowerCase().trim() === targetStore;
        });
      }
      if (matchedRow) {
        companyInfo = {
          companyName: matchedRow[1] || "",
          address: matchedRow[2] || "",
          branchName: matchedRow[3] || "",
          mst: matchedRow[4] || "",
          hotline: matchedRow[5] || ""
        };
      }
    }
    if (!matchedRow && ss.getSheetByName(SYSTEM_CONFIG_SHEET) && typeof getSystemConfig === 'function') {
      var sysCfg = getSystemConfig() || {};
      companyInfo = {
        companyName: String(sysCfg.companyName || ''),
        address: String(sysCfg.address || ''),
        branchName: String(sysCfg.branchName || sysCfg.tradeName || ''),
        mst: String(sysCfg.taxCode || sysCfg.mst || ''),
        hotline: String(sysCfg.phone || sysCfg.hotline || '')
      };
    }

    return {
      success: true,
      warehouses: warehouses,
      reasonCodes: reasonCodes,
      companyInfo: companyInfo
    };
  } catch (err) {
    Logger.log("getWarehouseMasterData error: " + err.toString());
    throw err;
  }
}


/* =========================================================
   TÍNH NĂNG: KIỂM KÊ VÀ CÂN BẰNG KHO
   ========================================================= */
/**
 * Xử lý việc cân bằng kho sau khi kiểm kê.
 * Hàm này nhận vào một danh sách các sản phẩm đã được kiểm kê, so sánh
 * tồn thực tế với tồn trên hệ thống (tính từ log) và tạo ra các
 * giao dịch (IMPORT/EXPORT) để điều chỉnh cho khớp.
 *
 * @param {object} payload - Dữ liệu từ client, có cấu trúc:
 *   {
 *     user: string,          // User thực hiện
 *     branch: string,        // Mã kho đang kiểm kê
 *     items: [
 *       {
 *         code: string,      // Mã sản phẩm
 *         name: string,      // Tên sản phẩm
 *         unit: string,      // Đơn vị tính
 *         calculatedQty: number, // Tồn hệ thống
 *         actualQty: number  // Tồn thực tế
 *       }, ...
 *     ]
 *   }
 * @returns {object} - Kết quả { success: boolean, message: string }
 */
function performStockAdjustment(token, payload) {
  purchaseRequireActor_(token);
  return purchaseResult_(false, 'WORKFLOW_REQUIRED', 'Kiểm kê cần được tạo thành phiếu, chụp snapshot và gửi duyệt.');
}

function warehouseApplyStockTake_(token, payload) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
    if (!payload || !Array.isArray(payload.items) || !payload.items.length || payload.items.length > 1000) {
      throw new Error('VALIDATION: Dữ liệu kiểm kê không hợp lệ.');
    }
    var branch = warehouseResolveAuthorizedWarehouse_(actor, payload.branch || actor.store);
    var sheet = warehouseLedgerSheetForCode_(getPurchaseSpreadsheet_(), branch.code);
    if (!sheet || sheet.getLastColumn() < 13) {
      throw new Error('SCHEMA_MISMATCH: Sổ kho chưa được cấu hình đủ cột.');
    }

    lock.waitLock(15000);
    lockAcquired = true;
    var currentStock = getInventoryForStockTake(token, branch.code);
    var stockByCode = {};
    currentStock.forEach(function(entry) {
      stockByCode[String(entry.code || '').trim().toUpperCase()] = entry;
    });

    var seen = {};
    var timestamp = new Date();
    var voucherNumber = 'STK-' + Utilities.getUuid().replace(/-/g, '').substring(0, 24).toUpperCase();
    var rows = [];
    payload.items.forEach(function(item) {
      var code = String(item && item.code || '').trim().toUpperCase();
      if (!code || !item || item.actualQty === undefined || item.actualQty === null || item.actualQty === '') {
        throw new Error('VALIDATION: Mã hàng hoặc số lượng kiểm kê không hợp lệ.');
      }
      var actualQty = Number(item.actualQty);
      if (!isFinite(actualQty) || actualQty < 0 || seen[code]) {
        throw new Error('VALIDATION: Mã hàng hoặc số lượng kiểm kê không hợp lệ.');
      }
      seen[code] = true;
      var current = stockByCode[code];
      if (!current) throw new Error('INVALID_ITEM: Mã hàng không có tồn kho tại chi nhánh được chọn.');

      var systemQty = Number(current.realQty) || 0;
      var variance = actualQty - systemQty;
      if (variance === 0) return;
      var note = '[' + voucherNumber + '] KIỂM KÊ KHO. Điều chỉnh từ ' +
        systemQty + ' về ' + actualQty + '. Chênh lệch ' + (variance > 0 ? '+' : '') + variance;
      rows.push([
        timestamp, variance > 0 ? 'IMPORT' : 'EXPORT', current.code,
        current.name || '', current.unit || '', Math.abs(variance), actor.username,
        branch.code, 'KIỂM KÊ KHO', note,
        Utilities.formatDate(timestamp, getSystemTimeZone_(), 'yyyy-MM-dd'),
        'DONE', ''
      ]);
    });

    if (rows.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 13).setValues(rows);
    }
    return {
      success: true,
      message: rows.length ? 'Đã thực hiện ' + rows.length + ' điều chỉnh kiểm kê.' : 'Không có chênh lệch nào cần điều chỉnh.',
      rowCount: rows.length,
      voucherNumber: voucherNumber
    };
  } catch (error) {
    Logger.log('warehouseApplyStockTake_ error: ' + String(error && error.message || error));
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}


/* =========================================================
   TÍNH NĂNG: LƯU KẾT QUẢ KIỂM KÊ (SAVE STOCK TAKE)
   ========================================================= */
function saveStockTakeResult(token, payload) {
  purchaseRequireActor_(token);
  return purchaseResult_(false, 'WORKFLOW_REQUIRED', 'Kiểm kê cần được tạo thành phiếu, chụp snapshot và gửi duyệt.');
}

/* =========================================================
   BACKEND: LẤY BÁO CÁO TỒN KHO
   ========================================================= */

function getInventoryReport(token, requestUserStore) {
  try {
    purchaseRequireActor_(token);
    var inventory = getSimpleInventoryFromLog(token, requestUserStore);
    var sheet = getPurchaseSpreadsheet_().getSheetByName("MasterData");
    if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy MasterData.');
    var data = sheet.getDataRange().getValues();
    var suppliers = {};
    for (var i = 1; i < data.length; i++) {
      var code = String(data[i][0] || '').trim().toUpperCase();
      if (code) suppliers[code] = String(data[i][11] || '');
    }
    return inventory.map(function(item) {
      return {
        code: item.code,
        name: item.name,
        unit: item.unit,
        qty: item.qty,
        supplier: suppliers[String(item.code || '').trim().toUpperCase()] || ''
      };
    });
  } catch (e) {
    Logger.log("Lỗi tại getInventoryReport: " + e.toString());
    throw e;
  }
}

/* =========================================================
   BACKEND: TIMELINE & STOCK LOGIC
   ========================================================= */

// CẬP NHẬT TRẠNG THÁI ĐƠN HÀNG (TIMELINE STATUS)
function updateOrderStatus(token, payload) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    const actor = purchaseRequireActor_(token);
    if (!payload) throw new Error('VALIDATION: Thiếu dữ liệu cập nhật trạng thái.');
    const branch = warehouseResolveAuthorizedWarehouse_(actor, payload.branch);
    const status = String(payload.status || '').trim().toUpperCase();
    if (!['DONE', 'DELIVERED', 'COMPLETED'].includes(status)) {
      throw new Error('VALIDATION: Trạng thái đơn hàng không hợp lệ.');
    }
    lock.waitLock(10000);
    lockAcquired = true;
    const ss = getPurchaseSpreadsheet_();
    const sheet = warehouseLedgerSheetForCode_(ss, branch.code);

    const data = sheet.getDataRange().getValues();
    // Giả sử: Col 8=Partner, Col 10=DeliveryDate, Col 11=Status (Cột Mới - Index 11)
    // Nếu chưa có cột Status, code sẽ tự ghi vào cột L (index 11)
    
    // Convert date từ client về string chuẩn để so sánh
    const targetDateStr = String(payload.date || '').trim();
    if (!targetDateStr || !String(payload.customer || '').trim()) {
      throw new Error('VALIDATION: Thiếu khách hàng hoặc ngày giao.');
    }

    var updatedCount = 0;
    // Duyệt qua log để tìm các dòng khớp Customer & Date -> Update cột Status
    for (let i = 1; i < data.length; i++) {
        if (String(data[i][13] || '').trim()) continue;
        const rowPartner = String(data[i][8]);
        const rowBranch = String(data[i][7] || '').trim().toUpperCase();
        let rowDate = data[i][10];
        
        // Format ngày trong sheet để so sánh
        if (rowDate instanceof Date) {
            rowDate = Utilities.formatDate(rowDate, Session.getScriptTimeZone(), "yyyy-MM-dd");
        }

        if (rowBranch === branch.code && rowPartner === payload.customer && rowDate === targetDateStr &&
            String(data[i][1] || '').trim().toUpperCase() === 'EXPORT') {
            // Ghi trạng thái vào cột 12 (Index 11 - Cột L)
            sheet.getRange(i + 1, 12).setValue(status);
            updatedCount++;
        }
    }
    if (!updatedCount) return { success: false, error: 'Không tìm thấy đơn hàng phù hợp tại chi nhánh được phép.' };
    return { success: true, updatedCount: updatedCount };
  } catch (e) {
    Logger.log('updateOrderStatus error: ' + String(e && e.message || e));
    return { success: false, error: String(e && e.message || e) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}

/* =========================================================
   BACKEND: LẤY DỮ LIỆU TIMELINE (RAW DATA)
   ========================================================= */
function getOrderTimelineData(token, requestUserStore) {
  var actor = purchaseRequireActor_(token);
  var requestedStore = String(requestUserStore || actor.store || '').trim().toUpperCase();
  if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
  var ss = getPurchaseSpreadsheet_();
  var data = warehouseLedgerDataForScope_(ss, requestedStore);
  if (data.length < 2) return { stock: {}, orders: [] };

  var stockMap = {};
  var pendingGroups = {};

  // Cấu hình cột
  const IDX_ACTION   = 1; const IDX_CODE = 2; const IDX_NAME = 3; 
  const IDX_QTY      = 5; const IDX_BRANCH = 7; const IDX_PARTNER = 8; 
  const IDX_DELIVERY = 10; const IDX_STATUS = 11;

  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    var branch = String(row[IDX_BRANCH] || "").trim();

    if (requestedStore === 'ALL'
      ? warehouseActorCanAccessWarehouse_(actor, branch)
      : branch.toUpperCase() === requestedStore) {
      
      var action = String(row[IDX_ACTION]).toUpperCase().trim();
      var code   = String(row[IDX_CODE]).trim();
      var name   = String(row[IDX_NAME]).trim();
      var qty    = Number(row[IDX_QTY]) || 0;
      var status = String(row[IDX_STATUS] || "PENDING").toUpperCase().trim();
      
      if (!code) continue;

      // 1. TÍNH TỒN KHO VẬT LÝ (Physical Stock)
      // Tồn = Tổng Nhập - Tổng Xuất (Chỉ trừ những đơn đã DONE)
      if (!stockMap[code]) stockMap[code] = { qty: 0, name: name };

      if (action === 'IMPORT' || action === 'RETURN' || action === 'TRANSFER_IN') {
        stockMap[code].qty += qty;
      } 
      else if (action === 'EXPORT' || action === 'TRANSFER_OUT') {
        if (status === 'DONE' || status === 'COMPLETED') {
           stockMap[code].qty -= qty; // Trừ kho thật
        } else {
           // Đơn chưa xong -> Đưa vào danh sách để Frontend tính toán
           var dDate = row[IDX_DELIVERY];
           // Normalize delivery date to ISO yyyy-MM-dd when possible. Keep empty string if no valid date.
           var dateKey = "";
           try {
             if (dDate instanceof Date) {
               dateKey = Utilities.formatDate(dDate, Session.getScriptTimeZone(), "yyyy-MM-dd");
             } else {
               var s = String(dDate || "").trim();
               if (!s) dateKey = "";
               else if (/^\d{4}-\d{2}-\d{2}/.test(s)) dateKey = s.substring(0, 10);
               else if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
                 var p = s.split('/'); dateKey = p[2] + '-' + p[1] + '-' + p[0];
               } else {
                 // Fallback: try Date parse
                 var tryD = new Date(s);
                 if (!isNaN(tryD.getTime())) dateKey = Utilities.formatDate(tryD, Session.getScriptTimeZone(), "yyyy-MM-dd");
                 else dateKey = s; // leave as-is (frontend will handle invalid formats)
               }
             }
           } catch (e) { dateKey = String(dDate || "").trim(); }
           var partner = String(row[IDX_PARTNER] || "Khách lẻ");
           var groupKey = partner + "_" + dateKey + "_" + i; // Unique Key từng dòng để gom sau

           // Gom nhóm đơn giản (Frontend sẽ gom kỹ hơn)
           if (!pendingGroups[groupKey]) {
             pendingGroups[groupKey] = {
               id: "ORD_" + i,
               customer: partner,
               date: dateKey,
               branch: branch.toUpperCase(),
               status: status,
               items: []
             };
           }
           pendingGroups[groupKey].items.push({ code: code, name: name, qty: qty });
        }
      }
    }
  }

  // Gom các dòng lẻ tẻ thành đơn hàng hoàn chỉnh hơn
  var consolidatedOrders = [];
  // Logic gom nhóm đơn giản tại server để giảm tải truyền tải
  var tempMap = {};
  
  for (var k in pendingGroups) {
      var pg = pendingGroups[k];
      var mainKey = pg.customer + "_" + pg.date + "_" + pg.branch;
      if (!tempMap[mainKey]) {
          tempMap[mainKey] = {
              id: pg.id, // ID đại diện
              customer: pg.customer,
              date: pg.date,
              branch: pg.branch,
              status: pg.status,
              items: []
          };
      }
      // Merge items
      pg.items.forEach(function(it){
          // Check trùng mã trong cùng 1 ngày khách -> cộng dồn
          var exist = tempMap[mainKey].items.find(x => x.code === it.code);
          if(exist) exist.qty += it.qty;
          else tempMap[mainKey].items.push(it);
      });
  }

  return { 
      stock: stockMap, // Tồn kho vật lý hiện tại
      orders: Object.values(tempMap) // Danh sách đơn chờ
  };
}

function getDeptListFromConfig(token) {
  const actor = purchaseRequireActor_(token);
  const stores = getStoreListFromConfig_();
  if (!stores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không tải được Config_Warehouse.');
  return stores
    .filter(function(store) {
      return actor.isGlobal || actor.allowedStores.indexOf(String(store.code || '').toUpperCase()) !== -1;
    })
    .map(function(store) { return store.code; });
}

/**
 * Lấy danh sách đầy đủ các Store & Lounge từ sheet Config_Warehouse
 * Cột A: Tên store (Details Store)
 * Cột B: Mã store (Dept)
 * Cột C: Warehouse
 * Cột D: Site
 */
function getStoreListFromConfig_() {
  try {
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName("Config_Warehouse") || ss.getSheetByName(WAREHOUSE_CONFIG);
    if (!sheet) return null;

    const data = sheet.getDataRange().getValues();
    const stores = [];

    // Header ở dòng 0: Details Store | Dept | Warehouse | Site ...
    for (let i = 1; i < data.length; i++) {
      const name = String(data[i][0] || '').trim();
      const code = String(data[i][1] || '').trim().toUpperCase();
      const warehouse = String(data[i][2] || '').trim();
      const site = String(data[i][3] || '').trim();

      if (name && code && code !== "ALL") {
        if (!stores.some(s => s.code === code)) {
          stores.push({
            name: name,
            code: code,
            dept: code,
            warehouse: warehouse,
            site: site,
            fullName: name + " (" + code + ")"
          });
        }

      }
    }

    return stores;
  } catch (e) {
    Logger.log("Lỗi getStoreListFromConfig: " + e.message);
    return null;
  }
}

function getAuthorizedStoreListForActor_(actor) {
  const stores = getStoreListFromConfig_();
  if (!stores) throw new Error('STORE_CONFIGURATION_UNAVAILABLE: Không tải được Config_Warehouse.');
  const festiveMappings = warehouseFestiveMappingsOrEmpty_();
  return stores.filter(function(store) {
    return actor.isGlobal || actor.allowedStores.indexOf(String(store.code || '').toUpperCase()) !== -1;
  }).map(function(store) {
    const mapping = festiveMappings.find(function(item) {
      return item.branch === String(store.code || '').trim().toUpperCase();
    });
    return {
      name: store.name,
      code: store.code,
      dept: store.dept,
      warehouse: store.warehouse,
      site: store.site,
      fullName: store.fullName,
      branchCode: store.code,
      festiveWarehouse: mapping ? mapping.code : ''
    };
  });
}

function getStoreListFromConfig(token) {
  return getAuthorizedStoreListForActor_(purchaseRequireActor_(token));
}

function getAuthorizedWarehouseOptions(token) {
  const actor = purchaseRequireActor_(token);
  return {
    stores: getAuthorizedStoreListForActor_(actor),
    canSelectAll: actor.isGlobal,
    defaultStore: actor.store
  };
}

/**
 * Lấy danh sách Store & Account động từ Config_Warehouse (Cột A: Details Store, Cột B: Dept)
 * kết hợp với sheet Users (Cột A: Username, Cột E: Store/Dept, Cột C: Role)
 * phục vụ cho bảng phân quyền & mở khóa module
 */
function getStoreAccountsForPermissions(token) {
  userAccessRequireAdmin_(token);
  try {
    const sheet = getPurchaseSpreadsheet_().getSheetByName(USERS_SHEET_NAME);
    if (!sheet) throw new Error('SCHEMA_MISMATCH: Không tìm thấy sheet Users.');
    return sheet.getDataRange().getValues().slice(1)
      .filter(function(row) {
        const username = String(row[0] || '').trim();
        const status = String(row[14] || '').trim().toLowerCase();
        return username && (!status || ['active', 'enabled', 'đang sử dụng', 'đang làm việc', '1', 'true'].includes(status));
      })
      .map(function(row) {
        return {
          username: String(row[0]).trim(),
          name: String(row[7] || row[0]).trim(),
          role: String(row[2] || '').trim(),
          dept: String(row[4] || '').trim()
        };
      });
  } catch (e) {
    Logger.log("Lỗi getStoreAccountsForPermissions: " + e.message);
    throw e;
  }
}

// --- XỬ LÝ SUSPEND & RECALL BILL ---

function getSuspendedSheet() {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName("SuspendedBills");
  if (!sheet) {
    sheet = ss.insertSheet("SuspendedBills");
    sheet.appendRow(["ID", "Timestamp", "Customer", "Total", "Items_JSON", "Meta_JSON", "Store", "CreatedBy"]);
    // Định dạng header
    sheet.getRange(1, 1, 1, 8).setFontWeight("bold").setBackground("#cfe2f3");
  } else {
    // Đảm bảo có cột Store và CreatedBy nếu sheet cũ chưa có
    const lastCol = sheet.getLastColumn();
    if (lastCol < 7) {
      sheet.getRange(1, 7).setValue("Store").setFontWeight("bold").setBackground("#cfe2f3");
    }
    if (lastCol < 8) {
      sheet.getRange(1, 8).setValue("CreatedBy").setFontWeight("bold").setBackground("#cfe2f3");
    }
  }
  return sheet;
}

function saveSuspendedBill(data) {
  try {
    const sheet = getSuspendedSheet();
    const id = "SUS-" + new Date().getTime(); // Tạo ID duy nhất
    const timestamp = new Date();
    
    // Lưu các thông tin phụ (Discount, Phone, Address...) vào Meta_JSON
    const meta = {
      discount: data.discount,
      phone: data.phone,
      address: data.address,
      email: data.email,
      card: data.card
    };

    const storeCode = (data && data.store) ? String(data.store).trim().toUpperCase() : (getStoreForActiveUser() || "ALL");
    const createdBy = (data && (data.createdBy || data.staff)) ? String(data.createdBy || data.staff).trim() : "Staff";

    sheet.appendRow([
      id,
      timestamp,
      data.customerName,
      data.grandTotal, // Lưu số tiền để hiển thị cho dễ nhìn
      JSON.stringify(data.items),
      JSON.stringify(meta),
      storeCode,
      createdBy
    ]);

    return { success: true, message: "Đã lưu đơn hàng tạm cho kho " + (storeCode || "hiện tại") + "!" };
  } catch (e) {
    return { success: false, message: "Lỗi: " + e.message };
  }
}

function getSuspendedList(userStore, userRole) {
  var list = [];
  try {
    var ss = getPurchaseSpreadsheet_();
    var sheet = ss.getSheetByName("SuspendedBills");
    
    // Nếu chưa có sheet -> Trả về mảng rỗng ngay
    if (!sheet) {
       return []; 
    }

    var lastRow = sheet.getLastRow();
    // Nếu sheet chỉ có header hoặc trống -> Trả về mảng rỗng
    if (lastRow < 2) return []; 

    // Lấy dữ liệu từ dòng 2 đến dòng cuối
    // Cấu trúc cột: ID(A), Time(B), Customer(C), Total(D), Items_JSON(E), Meta_JSON(F), Store(G), CreatedBy(H)
    var maxCols = Math.max(sheet.getLastColumn(), 8);
    var data = sheet.getRange(2, 1, lastRow - 1, maxCols).getValues();

    var isSuperAdmin = (userRole === 'admin' || !userStore || userStore === 'ALL');
    var targetStore = String(userStore || '').trim().toUpperCase();

    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      var rowStore = String(row[6] || "").trim().toUpperCase(); // Cột Store (index 6)
      var createdBy = String(row[7] || "").trim();              // Cột CreatedBy (index 7)

      // Multi-store Isolation: Chỉ tài khoản cùng Store mới thấy đơn treo của kho mình (trừ Admin)
      if (!isSuperAdmin && rowStore && rowStore !== targetStore) {
        continue;
      }

      // Xử lý Ngày tháng an toàn (Chuyển sang String để tránh lỗi truyền tải)
      var dateStr = row[1];
      if (row[1] instanceof Date) {
        dateStr = row[1].toISOString();
      }

      list.push({
        id: row[0],
        date: dateStr, 
        customer: row[2],
        total: row[3],
        store: rowStore,
        createdBy: createdBy
      });
    }
    
    // Đảo ngược để đơn mới nhất lên đầu
    return list.reverse(); 

  } catch (e) {
    // Ghi log lỗi vào Stackdriver Logging của Google để kiểm tra nếu cần
    console.error("Lỗi getSuspendedList: " + e.toString());
    // Dù lỗi cũng trả về mảng rỗng để Client không bị treo
    return []; 
  }
}

function recallAndDeleteBill(billId) {
  try {
    const sheet = getSuspendedSheet();
    const data = sheet.getDataRange().getValues();
    
    // Convert billId từ Client sang string và xóa khoảng trắng
    const targetId = String(billId).trim();

    for (let i = 1; i < data.length; i++) {
      // Convert ID trong Sheet sang string
      const rowId = String(data[i][0]).trim();
      
      if (rowId === targetId) {
        // ... Logic parse JSON giữ nguyên như cũ ...
        let items = [];
        try { items = JSON.parse(data[i][4]); } catch(e) { items = []; }
        
        let meta = {};
        try { meta = JSON.parse(data[i][5]); } catch(e) { meta = {}; }

        const result = {
            items: items,
            meta: meta,
            customer: data[i][2]
        };

        // Xóa dòng sau khi lấy
        sheet.deleteRow(i + 1);
        return { success: true, data: result };
      }
    }
    return { success: false, message: "Không tìm thấy đơn hàng này (có thể đã được xử lý)." };
  } catch (e) {
    return { success: false, message: "Lỗi Server: " + e.message };
  }
}

// --- QUẢN LÝ BOM (ĐỊNH MỨC NGUYÊN VẬT LIỆU) ---

function getBOMSheet_() {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName("BOM_Config");
  if (!sheet) {
    sheet = ss.insertSheet("BOM_Config");
    sheet.appendRow(["ParentCode", "ChildCode", "Quantity"]); // Header
    sheet.getRange("A1:C1").setFontWeight("bold").setBackground("#d9d2e9");
  } else {
    if (sheet.getLastColumn() < 3) throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
    var headers = sheet.getRange(1, 1, 1, 3).getValues()[0];
    if (headers[0] !== 'ParentCode' || headers[1] !== 'ChildCode' || headers[2] !== 'Quantity') {
      throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
    }
  }
  return sheet;
}

function getBOMList(token) {
  purchaseRequireActor_(token);
  const sheet = getPurchaseSpreadsheet_().getSheetByName("BOM_Config");
  if (!sheet) return [];
  if (sheet.getLastColumn() < 3) throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
  var headers = sheet.getRange(1, 1, 1, 3).getValues()[0];
  if (headers[0] !== 'ParentCode' || headers[1] !== 'ChildCode' || headers[2] !== 'Quantity') {
    throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
  }
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  var headers = data[0].map(function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  });
  var festiveColumn = headers.indexOf('FESTIVEWAREHOUSE');
  
  // Trả về dạng mảng object
  let list = [];
  for (let i = 1; i < data.length; i++) {
    if (festiveColumn >= 0 && String(data[i][festiveColumn] || '').trim()) continue;
    list.push({
      parent: data[i][0],
      child: data[i][1],
      qty: Number(data[i][2])
    });
  }
  return list;
}

function getFestiveBOMList(token, festiveWarehouse) {
  var actor = purchaseRequireActor_(token);
  var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, festiveWarehouse);
  var sheet = getBOMSheet_();
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var warehouseColumn = headers.findIndex(function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '') === 'FESTIVEWAREHOUSE';
  });
  if (warehouseColumn < 0) {
    if (sheet.getLastColumn() >= 4) {
      throw new Error('SCHEMA_MISMATCH: Cột D của BOM_Config đã được sử dụng.');
    }
    sheet.getRange(1, 4).setValue('Festive Warehouse');
    warehouseColumn = 3;
  }
  if (sheet.getLastRow() < 2) return [];
  return sheet.getDataRange().getValues().slice(1).filter(function(row) {
    return String(row[warehouseColumn] || '').trim().toUpperCase() === warehouse.code;
  }).map(function(row) {
    return { parent: row[0], child: row[1], qty: Number(row[2]), festiveWarehouse: warehouse.code };
  });
}

function saveFestiveBOMItem(token, festiveWarehouse, parent, child, qty) {
  var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, festiveWarehouse);
  var quantity = Number(qty);
  if (!String(parent || '').trim() || !String(child || '').trim() || !isFinite(quantity) || quantity <= 0) {
    throw new Error('VALIDATION: Mã BOM và định mức phải hợp lệ.');
  }
  getFestiveBOMList(token, warehouse.code);
  var sheet = getBOMSheet_();
  sheet.appendRow([String(parent).trim(), String(child).trim(), quantity, warehouse.code]);
  return getFestiveBOMList(token, warehouse.code);
}

function deleteFestiveBOMItem(token, festiveWarehouse, parent, child) {
  var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, festiveWarehouse);
  var sheet = getBOMSheet_();
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  });
  var warehouseColumn = headers.indexOf('FESTIVEWAREHOUSE');
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(parent) && String(values[i][1]) === String(child) &&
        String(values[i][warehouseColumn] || '').trim().toUpperCase() === warehouse.code) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return getFestiveBOMList(token, warehouse.code);
}

function saveBOMItem(token, parent, child, qty) {
  purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  const sheet = getBOMSheet_();
  // Kiểm tra trùng lặp đơn giản (nếu cần logic phức tạp hơn thì xử lý thêm)
  sheet.appendRow([parent, child, qty]);
  return getBOMList(token);
}

function deleteBOMItem(token, parent, child) {
  purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  const sheet = getBOMSheet_();
  const data = sheet.getDataRange().getValues();
  var headers = data[0].map(function(value) {
    return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
  });
  var festiveColumn = headers.indexOf('FESTIVEWAREHOUSE');
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == parent && data[i][1] == child &&
        (festiveColumn < 0 || !String(data[i][festiveColumn] || '').trim())) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return getBOMList(token);
}

function getRecipeCatalogSheet_() {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName('Recipe_Catalog');
  const headers = [
    'ParentCode', 'Category', 'ProductName', 'PrepTime', 'Yield',
    'ImageUrl', 'IngredientsJson', 'StepsJson', 'TranslationsJson',
    'UpdatedAt', 'UpdatedBy'
  ];
  if (!sheet) {
    sheet = ss.insertSheet('Recipe_Catalog');
    sheet.appendRow(headers);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  } else {
    const currentHeaders = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (headers.some(function(header, index) {
      return String(currentHeaders[index] || '').trim() !== header;
    })) {
      throw new Error('SCHEMA_MISMATCH: Recipe_Catalog chưa đúng cấu trúc.');
    }
  }
  return sheet;
}

function recipeTranslateFields_(fields, sourceLanguage) {
  const languages = ['vi', 'en', 'fr'];
  const source = String(sourceLanguage || 'vi').trim().toLowerCase();
  if (languages.indexOf(source) < 0) throw new Error('Ngôn ngữ nguồn Recipe không hợp lệ.');

  const translations = {};
  languages.forEach(function(language) {
    translations[language] = {};
    Object.keys(fields).forEach(function(key) {
      const value = fields[key];
      if (Array.isArray(value)) {
        translations[language][key] = value.map(function(text) {
          const cleanText = String(text || '').trim();
          if (!cleanText || language === source) return cleanText;
          return LanguageApp.translate(cleanText, source, language);
        });
      } else {
        const cleanText = String(value || '').trim();
        if (!cleanText || language === source) {
          translations[language][key] = cleanText;
        } else {
          translations[language][key] = LanguageApp.translate(cleanText, source, language);
        }
      }
    });
  });
  return translations;
}

function recipeValidateText_(value, fieldName, maxLength) {
  const text = String(value || '').trim();
  if (text.length > maxLength) throw new Error(fieldName + ' vượt quá ' + maxLength + ' ký tự.');
  if (/^=/.test(text)) throw new Error(fieldName + ' không được bắt đầu bằng dấu công thức.');
  return text;
}

function getLoungeRecipeLibrary(token) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const bomSheet = ss.getSheetByName('BOM_Config');
  const catalogSheet = ss.getSheetByName('Recipe_Catalog');
  const grouped = {};

  if (bomSheet) {
    if (bomSheet.getLastColumn() < 3) throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
    const headers = bomSheet.getRange(1, 1, 1, 3).getValues()[0];
    if (headers[0] !== 'ParentCode' || headers[1] !== 'ChildCode' || headers[2] !== 'Quantity') {
      throw new Error('SCHEMA_MISMATCH: BOM_Config chưa đúng cấu trúc.');
    }
    const data = bomSheet.getDataRange().getValues();
    const normalizedHeaders = data[0].map(function(value) {
      return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
    });
    const festiveColumn = normalizedHeaders.indexOf('FESTIVEWAREHOUSE');
    for (let i = 1; i < data.length; i++) {
      if (festiveColumn >= 0 && String(data[i][festiveColumn] || '').trim()) continue;
      const parentCode = String(data[i][0] || '').trim();
      const materialSku = String(data[i][1] || '').trim();
      if (!parentCode || !materialSku) continue;
      if (!grouped[parentCode]) grouped[parentCode] = [];
      grouped[parentCode].push({
        materialSku: materialSku,
        materialName: materialSku,
        materialQty: Number(data[i][2] || 0),
        unit: 'PCS'
      });
    }
  }

  const recipes = {};
  Object.keys(grouped).forEach(function(parentCode) {
    recipes[parentCode] = {
      parentCode: parentCode,
      category: 'RETAIL',
      productName: parentCode,
      prepTime: '3-5 phút',
      yield: '1 phần',
      imageUrl: '',
      ingredients: grouped[parentCode],
      steps: [
        'Kiểm tra định lượng nguyên liệu theo bảng BOM chi tiết.',
        'Thực hiện pha chế / chế biến theo quy trình kỹ thuật tiêu chuẩn.',
        'Trang trí và phục vụ theo tiêu chuẩn vệ sinh ATTP.'
      ],
      translations: {}
    };
  });

  if (catalogSheet && catalogSheet.getLastRow() > 1) {
    const headers = [
      'ParentCode', 'Category', 'ProductName', 'PrepTime', 'Yield',
      'ImageUrl', 'IngredientsJson', 'StepsJson', 'TranslationsJson',
      'UpdatedAt', 'UpdatedBy'
    ];
    const currentHeaders = catalogSheet.getRange(1, 1, 1, headers.length).getValues()[0];
    if (headers.some(function(header, index) {
      return String(currentHeaders[index] || '').trim() !== header;
    })) {
      throw new Error('SCHEMA_MISMATCH: Recipe_Catalog chưa đúng cấu trúc.');
    }
    const rows = catalogSheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const parentCode = String(rows[i][0] || '').trim();
      if (!parentCode) continue;
      let ingredients = [];
      let steps = [];
      let translations = {};
      try {
        ingredients = JSON.parse(String(rows[i][6] || '[]'));
        steps = JSON.parse(String(rows[i][7] || '[]'));
        translations = JSON.parse(String(rows[i][8] || '{}'));
      } catch (error) {
        throw new Error('Dữ liệu Recipe không hợp lệ cho mã ' + parentCode + ': ' + error.message);
      }
      if (!Array.isArray(ingredients) || !Array.isArray(steps) || !translations || typeof translations !== 'object') {
        throw new Error('Dữ liệu Recipe không hợp lệ cho mã ' + parentCode + '.');
      }
      const existing = recipes[parentCode] || { parentCode: parentCode, ingredients: [], translations: {} };
      const savedIngredientsBySku = {};
      ingredients.forEach(function(ingredient) {
        const sku = String(ingredient && ingredient.materialSku || '').trim();
        if (sku) savedIngredientsBySku[sku] = ingredient;
      });
      const currentBomIngredients = existing.ingredients || [];
      const mergedIngredients = currentBomIngredients.length
        ? currentBomIngredients.map(function(ingredient) {
          const saved = savedIngredientsBySku[ingredient.materialSku];
          return {
            materialSku: ingredient.materialSku,
            materialName: saved ? saved.materialName : ingredient.materialName,
            materialQty: ingredient.materialQty,
            unit: saved ? saved.unit : ingredient.unit
          };
        })
        : ingredients;
      recipes[parentCode] = Object.assign(existing, {
        category: String(rows[i][1] || 'RETAIL').trim().toUpperCase(),
        productName: String(rows[i][2] || parentCode).trim(),
        prepTime: String(rows[i][3] || '').trim(),
        yield: String(rows[i][4] || '').trim(),
        imageUrl: String(rows[i][5] || '').trim(),
        ingredients: mergedIngredients,
        steps: steps,
        translations: translations
      });
    }
  }

  return { success: true, data: Object.keys(recipes).map(function(parentCode) { return recipes[parentCode]; }) };
}

function saveLoungeRecipe(token, recipeData) {
  const actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager', 'production']);
  if (!recipeData || typeof recipeData !== 'object') throw new Error('Thiếu dữ liệu Recipe.');

  const parentCode = recipeValidateText_(recipeData.parentCode, 'Mã thành phẩm', 100);
  const productName = recipeValidateText_(recipeData.productName, 'Tên Recipe', 200);
  const category = String(recipeData.category || '').trim().toUpperCase();
  const prepTime = recipeValidateText_(recipeData.prepTime, 'Thời gian chuẩn bị', 80);
  const yieldText = recipeValidateText_(recipeData.yield, 'Khẩu phần', 80);
  const imageUrl = recipeValidateText_(recipeData.imageUrl, 'Đường dẫn hình ảnh', 1000);
  const sourceLanguage = String(recipeData.sourceLanguage || 'vi').trim().toLowerCase();
  const ingredients = Array.isArray(recipeData.ingredients) ? recipeData.ingredients : [];
  const steps = Array.isArray(recipeData.steps) ? recipeData.steps : [];
  const allowedCategories = ['RETAIL', 'DRINK', 'FOOD'];

  if (!parentCode || !productName) throw new Error('Vui lòng nhập mã và tên thành phẩm Recipe.');
  if (allowedCategories.indexOf(category) < 0) throw new Error('Nhóm Recipe không hợp lệ.');
  if (imageUrl && !/^https?:\/\/\S+$/i.test(imageUrl)) throw new Error('Ảnh Recipe phải dùng đường dẫn HTTP hoặc HTTPS.');
  if (ingredients.length < 1 || ingredients.length > 100) throw new Error('Recipe cần có từ 1 đến 100 nguyên liệu.');
  if (steps.length > 50) throw new Error('Recipe không được vượt quá 50 bước chế biến.');

  const cleanIngredients = ingredients.map(function(ingredient) {
    const materialSku = recipeValidateText_(ingredient && ingredient.materialSku, 'Mã nguyên liệu', 100);
    const materialName = recipeValidateText_(ingredient && ingredient.materialName || materialSku, 'Tên nguyên liệu', 200);
    const quantity = Number(ingredient && (ingredient.materialQty || ingredient.qty));
    const unit = recipeValidateText_(ingredient && ingredient.unit || 'PCS', 'Đơn vị', 30);
    if (!materialSku || !materialName || !isFinite(quantity) || quantity <= 0 || !unit) {
      throw new Error('Mã, tên, đơn vị và định lượng nguyên liệu phải hợp lệ.');
    }
    return {
      materialSku: materialSku,
      materialName: materialName,
      materialQty: quantity,
      unit: unit
    };
  });
  const cleanSteps = steps.map(function(step) {
    return recipeValidateText_(step, 'Bước chế biến', 1000);
  }).filter(Boolean);

  const translations = recipeTranslateFields_({
    title: productName,
    prepTime: prepTime,
    yield: yieldText,
    steps: cleanSteps
  }, sourceLanguage);
  const translatedIngredients = recipeTranslateFields_({
    ingredients: cleanIngredients.map(function(ingredient) { return ingredient.materialName; })
  }, 'vi');
  ['vi', 'en', 'fr'].forEach(function(language) {
    translations[language].ingredients = cleanIngredients.map(function(ingredient, index) {
      return {
        materialSku: ingredient.materialSku,
        name: translatedIngredients[language].ingredients[index]
      };
    });
  });

  const ss = getPurchaseSpreadsheet_();
  const bomSheet = getBOMSheet_();
  const catalogSheet = getRecipeCatalogSheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const bomRows = bomSheet.getDataRange().getValues();
    const festiveColumn = bomRows.length
      ? bomRows[0].map(function(value) {
        return String(value || '').trim().toUpperCase().replace(/[\s_]+/g, '');
      }).indexOf('FESTIVEWAREHOUSE')
      : -1;
    for (let i = bomRows.length - 1; i >= 1; i--) {
      if (String(bomRows[i][0] || '').trim() === parentCode &&
          (festiveColumn < 0 || !String(bomRows[i][festiveColumn] || '').trim())) {
        bomSheet.deleteRow(i + 1);
      }
    }
    cleanIngredients.forEach(function(ingredient) {
      bomSheet.appendRow([parentCode, ingredient.materialSku, ingredient.materialQty]);
    });

    const catalogRows = catalogSheet.getDataRange().getValues();
    let existingRow = -1;
    for (let i = 1; i < catalogRows.length; i++) {
      if (String(catalogRows[i][0] || '').trim() === parentCode) {
        existingRow = i + 1;
        break;
      }
    }
    const row = [
      parentCode, category, productName, prepTime, yieldText, imageUrl,
      JSON.stringify(cleanIngredients), JSON.stringify(cleanSteps), JSON.stringify(translations),
      new Date().toISOString(), actor.name || actor.email || 'Admin'
    ];
    if (existingRow > 0) {
      catalogSheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
    } else {
      catalogSheet.appendRow(row);
    }
  } finally {
    lock.releaseLock();
  }

  return { success: true, data: { parentCode: parentCode, category: category, translations: translations } };
}
/**
 * TÍNH TỒN KHO VỚI LOGIC CUỐN CHIẾU (ROLLING DEDUCTION)
 * 
 * 1. Tính tồn kho vật lý (Physical Stock) từ các giao dịch NHẬP và XUẤT ĐÃ HOÀN THÀNH.
 * 2. Gom tất cả các đơn hàng EXPORT đang chờ (PENDING) lại.
 * 3. Sắp xếp các đơn hàng đang chờ theo ngày giao hàng (ưu tiên ngày sớm nhất).
 * 4. Bắt đầu từ tồn kho vật lý, trừ lần lượt (cuốn chiếu) số lượng của các đơn hàng đã sắp xếp.
 * 5. Kết quả cuối cùng là Tồn kho có thể bán (Available to Promise), phản ánh đúng thứ tự ưu tiên.
 */
function getInventoryOnlyLog(token, requestUserStore, forStockTake) {
  var actor = purchaseRequireActor_(token);
  var requestedStore = String(requestUserStore || actor.store || '').trim().toUpperCase();
  if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
  var ss = getPurchaseSpreadsheet_();
  var sheetLog = warehouseLedgerSheetsForScope_(ss, requestedStore)[0];
  var logData = warehouseLedgerDataForScope_(ss, requestedStore);
  
  // Map chính để tính toán
  var stockMap = {};      // { code: { name, unit, totalImport, totalExportDone } }
  var pendingOrders = {}; // { orderKey: { deliveryDate, items: {code: qty} } }

  if (sheetLog) {
    
    if (logData.length > 1) {
      // --- Cấu hình cột ---
      const IDX_ACTION = 1, IDX_CODE = 2, IDX_NAME = 3, IDX_UNIT = 4, 
            IDX_QTY = 5, IDX_BRANCH = 7, IDX_PARTNER = 8, 
            IDX_DELIVERY = 10, IDX_STATUS = 11;

      // === BƯỚC 1: Quét Log để tính tồn vật lý và gom đơn hàng chờ ===
      for (var i = 1; i < logData.length; i++) {
        var row = logData[i];
        var rowBranch = String(row[IDX_BRANCH] || "").trim();
        
        // Lọc theo kho người dùng yêu cầu
        if (requestedStore === 'ALL'
          ? warehouseActorCanAccessWarehouse_(actor, rowBranch)
          : rowBranch.toUpperCase() === requestedStore) {
           var code = String(row[IDX_CODE]).trim();
           if (!code) continue;

           var action = String(row[IDX_ACTION]).toUpperCase().trim();
           var qty = parseFloat(String(row[IDX_QTY]).replace(/[^0-9.-]/g, '')) || 0;
           var status = String(row[IDX_STATUS] || "PENDING").toUpperCase().trim(); 

           // Khởi tạo mã hàng nếu chưa có
           if (!stockMap[code]) {
             stockMap[code] = {
               code: code, name: row[IDX_NAME] || "", unit: row[IDX_UNIT] || "",
               totalImport: 0, totalExportDone: 0
             };
           }

           // --- Tính Tồn Kho Vật Lý ---
           if (action === 'IMPORT' || action === 'RETURN' || action === 'NHẬP' || action === 'TRANSFER_IN') {
              stockMap[code].totalImport += qty;
           } 
           else if (action === 'EXPORT' || action === 'XUẤT' || action === 'PXK' || action === 'TRANSFER_OUT') {
              // Nếu đã DONE -> Trừ vào tồn vật lý
              if (status === 'DONE' || status === 'HOÀN THÀNH' || status === 'COMPLETED' || status === 'POSTED') {
                  stockMap[code].totalExportDone += qty;
              } 
              // Nếu PENDING -> Gom vào danh sách chờ xử lý
              else if (!['CANCELLED','CANCELED','VOID'].includes(status)) {
                  var partner = String(row[IDX_PARTNER] || 'Unknown').trim();
                  var dDate = row[IDX_DELIVERY];
                  var deliveryDateStr = "";
                  var deliveryTimestamp = 9999999999999; // Ngày xa trong tương lai cho đơn ko có ngày
                  
                  try {
                    var activeTz = getSystemTimeZone_();
                    if (dDate instanceof Date) {
                       deliveryTimestamp = dDate.getTime();
                       deliveryDateStr = Utilities.formatDate(dDate, activeTz, "yyyy-MM-dd");
                    } else if (dDate) {
                       var parsed = new Date(dDate);
                       if(!isNaN(parsed)) {
                         deliveryTimestamp = parsed.getTime();
                         deliveryDateStr = Utilities.formatDate(parsed, activeTz, "yyyy-MM-dd");
                       }
                    }
                  } catch(e) { /* Bỏ qua nếu ngày không hợp lệ */ }

                  var orderKey = partner + " | " + deliveryDateStr;
                  
                  if (!pendingOrders[orderKey]) {
                    pendingOrders[orderKey] = { 
                      deliveryTimestamp: deliveryTimestamp,
                      items: {} 
                    };
                  }
                  
                  if (!pendingOrders[orderKey].items[code]) {
                    pendingOrders[orderKey].items[code] = 0;
                  }
                  pendingOrders[orderKey].items[code] += qty;
              }
           }
        }
      }
    }
  }

  // === BƯỚC 2: Chuyển đổi và sắp xếp các đơn hàng đang chờ ===
  var sortedPendingOrders = Object.values(pendingOrders);
  sortedPendingOrders.sort(function(a, b) {
    return a.deliveryTimestamp - b.deliveryTimestamp;
  });

  // === BƯỚC 3: Xây dựng danh sách tồn kho cuối cùng ===
  var stockList = [];
  var availableQtyMap = {}; // Map để trừ dần theo logic cuốn chiếu

  // Khởi tạo Tồn vật lý và Tồn có thể bán ban đầu
  for (var key in stockMap) {
    var item = stockMap[key];
    item.realQty = item.totalImport - item.totalExportDone;
    item.reservedQty = 0; // Sẽ tính tổng ở dưới
    
    // Tồn có thể bán ban đầu bằng tồn vật lý
    availableQtyMap[key] = item.realQty;
    
    stockList.push(item);
  }

  // === BƯỚC 4: Thực hiện trừ lùi (cuốn chiếu) và tính tổng đặt trước ===
  sortedPendingOrders.forEach(function(order) {
    for (var code in order.items) {
      var qty = order.items[code];
      
      // Cập nhật tổng số lượng đang giữ chỗ
      stockMap[code].reservedQty += qty;

      // Trừ lùi vào tồn có thể bán
      if (availableQtyMap[code] !== undefined) {
        availableQtyMap[code] -= qty;
      }
    }
  });

  if (ss.getSheetByName('FESTIVE_ORDERS') &&
      (requestedStore === 'ALL' || warehouseIsFestiveWarehouseCode_(requestedStore))) {
    var stockBySku = new Map(stockList.map(function(item) { return [item.code.toUpperCase(), item]; }));
    festiveReadReconciledOrders_(actor, requestedStore, logData.slice(1)).forEach(function(order) {
      Object.keys(order.fulfillment).forEach(function(sku) {
        var held = order.fulfillment[sku].holdAdjustment;
        if (!held) return;
        var item = stockBySku.get(sku);
        if (!item) {
          item = { code: sku, name: '', unit: '', totalImport: 0, totalExportDone: 0, realQty: 0, reservedQty: 0 };
          stockList.push(item);
          stockBySku.set(sku, item);
          availableQtyMap[sku] = 0;
        }
        item.reservedQty += held;
        availableQtyMap[item.code] -= held;
      });
    });
  }

  // === BƯỚC 5: Gán giá trị tồn cuối cùng (finalQty) vào danh sách ===
  stockList.forEach(function(item) {
    if (forStockTake) { // Sửa: Kiểm tra lỏng hơn (truthy) để đảm bảo nhận được flag
      // Nếu là KIỂM KÊ: Lấy tồn thực tế (Physical Stock) để đi đếm
      item.finalQty = item.realQty;
    } else {
      // Nếu là TRA TỒN/BÁN HÀNG: Lấy tồn khả dụng (Available Stock) đã trừ đơn chờ
      item.finalQty = availableQtyMap[item.code] !== undefined ? availableQtyMap[item.code] : item.realQty;
    }
  });
  
  return stockList;
}

/**
 * HÀM MỚI: Dùng riêng cho chức năng Kiểm Kê
 * Đảm bảo luôn lấy tồn thực tế (chưa trừ đơn chờ)
 */
function getInventoryForStockTake(token, requestUserStore) {
  return getInventoryOnlyLog(token, requestUserStore, true);
}

// Hàm cập nhật trạng thái đơn (Hoàn thành đơn xuất)
function completeExportTransaction(token, itemCode, qty, branch) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var authorizedBranch = warehouseResolveAuthorizedWarehouse_(actor, branch);
    var code = String(itemCode || '').trim();
    var quantity = Number(qty);
    if (!code || !isFinite(quantity) || quantity <= 0) {
      throw new Error('VALIDATION: Mã hàng hoặc số lượng không hợp lệ.');
    }
    var sheet = warehouseLedgerSheetForCode_(getPurchaseSpreadsheet_(), authorizedBranch.code);

    lock.waitLock(10000);
    lockAcquired = true;
    var data = sheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      if (String(row[13] || '').trim()) continue;
      var status = String(row[11] || '').trim().toUpperCase();
      if (String(row[1] || '').trim().toUpperCase() === 'EXPORT' &&
          String(row[2] || '').trim() === code &&
          String(row[7] || '').trim().toUpperCase() === authorizedBranch.code &&
          Number(row[5]) === quantity &&
          status !== 'DONE' && status !== 'HOÀN THÀNH' && status !== 'COMPLETED') {
        sheet.getRange(i + 1, 12).setValue('DONE');
        return { success: true };
      }
    }
    return { success: false, message: 'Không tìm thấy đơn khớp hoặc đã hoàn thành.' };
  } catch (error) {
    Logger.log('completeExportTransaction error: ' + String(error && error.message || error));
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}

function getInventoryDataWithBOM(token, requestUserStore) {
  var actor = purchaseRequireActor_(token);
  var requestedStore = String(requestUserStore || actor.store || '').trim().toUpperCase();
  if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
  var ss = getPurchaseSpreadsheet_();
  
  // ---------------------------------------------------------
  // 1. LẤY CẤU HÌNH BOM (Không lọc)
  // ---------------------------------------------------------
  var sheetBOM = ss.getSheetByName("BOM_Config");
  var bomData = [];
  if (warehouseIsFestiveWarehouseCode_(requestedStore)) {
    bomData = getFestiveBOMList(token, requestedStore);
  } else if (sheetBOM) {
    var rawBOM = sheetBOM.getDataRange().getValues();
    if (rawBOM.length > 1) {
      for (var i = 1; i < rawBOM.length; i++) {
        bomData.push({ 
          parent: rawBOM[i][0], 
          child: rawBOM[i][1], 
          qty: Number(rawBOM[i][2]) 
        });
      }
    }
  }

  // ---------------------------------------------------------
  // 2. TÍNH TỒN KHO TỪ LOG (QUAN TRỌNG: LỌC THEO MÃ KHO)
  // ---------------------------------------------------------
  var sheetLog = warehouseLedgerSheetsForScope_(ss, requestedStore)[0];
  if (!sheetLog) throw new Error('SCHEMA_MISMATCH: Không tìm thấy WarehouseLog.');
  var stockMap = {};

  if (sheetLog) {
    var logData = warehouseLedgerDataForScope_(ss, requestedStore);
    if (logData.length > 1) {
      
      // === CẤU HÌNH CỘT (Theo ảnh image_923dcb.jpg) ===
      const IDX_ACTION = 1; // Cột B: Action Type
      const IDX_CODE   = 2; // Cột C: Item Code
      const IDX_NAME   = 3; // Cột D: Item Name
      const IDX_UNIT   = 4; // Cột E: Unit
      const IDX_QTY    = 5; // Cột F: Quantity
      const IDX_BRANCH = 7; // Cột H: Branch (Chứa mã kho: RGSHN, RGSTB...)

      for (var i = 1; i < logData.length; i++) {
        var row = logData[i];
        var rowBranch = String(row[IDX_BRANCH] || "").trim(); 

        // ==> LOGIC LỌC: So sánh mã kho
        if (requestedStore === 'ALL'
          ? warehouseActorCanAccessWarehouse_(actor, rowBranch)
          : rowBranch.toUpperCase() === requestedStore) {
           
           var code = String(row[IDX_CODE]).trim();
           var action = String(row[IDX_ACTION]).toUpperCase().trim();
           var qty = Number(row[IDX_QTY]) || 0;

           if (code) {
             if (!stockMap[code]) {
               stockMap[code] = {
                 code: code,
                 name: row[IDX_NAME],
                 unit: row[IDX_UNIT],
                 qty: 0
               };
             }
             if (action === 'IMPORT' || action === 'RETURN' || action === 'TRANSFER_IN') {
                stockMap[code].qty += qty;
             } else if (action === 'EXPORT' || action === 'TRANSFER_OUT') {
                stockMap[code].qty -= qty;
             }
           }
        }
      }
    }
  }

  // ---------------------------------------------------------
  // 3. LẤY ĐƠN HÀNG TREO (Cần thêm cột Branch vào Sheet này)
  // ---------------------------------------------------------
  var sheetOrders = ss.getSheetByName("SuspendedBills");
  var ordersList = [];

  if (sheetOrders) {
    var rawOrders = sheetOrders.getDataRange().getValues();
    // Giả sử bạn đã thêm cột Branch vào Cột J (Index 9) của SuspendedBills
    const IDX_ORDER_BRANCH = 9; 

    if (rawOrders.length > 1) {
      for (var j = 1; j < rawOrders.length; j++) {
         var r = rawOrders[j];
         var orderBranch = String(r[IDX_ORDER_BRANCH] || "").trim();
         
         if ((requestedStore === 'ALL' ? purchaseBranchAllowed_(actor, orderBranch) : orderBranch.toUpperCase() === requestedStore) &&
             (actor.isGlobal || orderBranch)) {
           var items = [];
           try { items = JSON.parse(r[1]); } catch(e) {} 
           ordersList.push({
             id: r[0],
             date: r[3],
             customer: r[4],
             items: items,
             status: r[8] 
           });
         }
      }
    }
  }

  return { stock: stockMap, bom: bomData, orders: ordersList };
}

function getFestiveInventoryData(token, festiveWarehouse) {
  try {
    var actor = purchaseRequireActor_(token);
    var code = String(festiveWarehouse || '').trim().toUpperCase();
    var authorizedMappings = warehouseFestiveMappingsOrEmpty_().filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });

    if (!code || code === 'ALL') {
      if (!authorizedMappings.length) {
        throw new Error('FORBIDDEN: Tài khoản hiện tại không có kho Festive được cấp quyền.');
      }
      var allStock = [];
      var allBom = [];
      var bomErrors = [];
      var seenStock = {};
      authorizedMappings.forEach(function(m) {
        var s = getSimpleInventoryFromLog(token, m.code);
        if (Array.isArray(s)) {
          s.forEach(function(item) {
            var itemCode = String(item.code || '').trim().toUpperCase();
            if (!itemCode) return;
            if (!seenStock[itemCode]) {
              seenStock[itemCode] = { code: item.code, name: item.name, unit: item.unit, qty: 0, pendingExportQty: 0 };
              allStock.push(seenStock[itemCode]);
            }
            seenStock[itemCode].pendingExportQty += Number(item.pendingExportQty) || 0;
            seenStock[itemCode].qty = (Number(seenStock[itemCode].qty) || 0) + (Number(item.qty) || 0);
          });
        }
        try {
          var b = getFestiveBOMList(token, m.code);
          if (Array.isArray(b)) {
            b.forEach(function(bomItem) {
              if (!allBom.some(function(existing) { return existing.productSku === bomItem.productSku; })) {
                allBom.push(bomItem);
              }
            });
          }
        } catch (bomError) {
          bomErrors.push(String(m.code) + ': ' + String(bomError && bomError.message || bomError));
          Logger.log('getFestiveInventoryData BOM read error for ' + m.code + ': ' + bomError);
        }
      });
      return {
        warehouse: 'ALL',
        stock: allStock,
        bom: allBom,
        bomError: bomErrors.length ? bomErrors.join('; ') : ''
      };
    }

    var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, code);
    var stock = getSimpleInventoryFromLog(token, warehouse.code);
    var bom = [];
    var bomError = '';
    try {
      bom = getFestiveBOMList(token, warehouse.code);
    } catch (error) {
      bomError = String(error && error.message || error);
      Logger.log('getFestiveInventoryData BOM read error for ' + warehouse.code + ': ' + error);
    }
    return {
      warehouse: warehouse.code,
      stock: stock,
      bom: bom,
      bomError: bomError
    };
  } catch (error) {
    Logger.log('getFestiveInventoryData error: ' + error);
    return {
      warehouse: String(festiveWarehouse || 'ALL').toUpperCase(),
      stock: [],
      bom: [],
      error: String(error && error.message || error)
    };
  }
}

/* ==========================================================================
   FESTIVE ORDERS & HAMPER RESERVATION LEDGER (FESTIVE_ORDERS Sheet)
   Quản lý phân bổ, giữ chỗ, khấu trừ tồn và đơn hàng Hamper Tết
   ========================================================================== */

const FESTIVE_ORDERS_SHEET_NAME = 'FESTIVE_ORDERS';

function getFestiveOrdersSheet_() {
  var ss = getPurchaseSpreadsheet_();
  var sheet = ss.getSheetByName(FESTIVE_ORDERS_SHEET_NAME);
  var standardHeaders = [
    "Mã đơn hàng", "Ngày đặt", "Khách hàng", "Số điện thoại", "Kho Festive",
    "Số lượng mặt hàng", "Tiền cọc (VNĐ)",
    "Khả dụng kho", "Trạng thái tồn", "Danh sách sản phẩm (JSON)", "Ghi chú", "Cập nhật lúc",
    "Mã số thuế", "Email", "Địa chỉ",
    "Tổng tiền trước chiết khấu (VNĐ)", "Chiết khấu (VNĐ)", "Thực thu sau chiết khấu (VNĐ)", "Còn lại phải thu (VNĐ)",
    "Ngày giao dự kiến", "Ca giao dự kiến"
  ];

  if (!sheet) {
    sheet = ss.insertSheet(FESTIVE_ORDERS_SHEET_NAME);
    sheet.appendRow(standardHeaders);
    sheet.getRange(1, 1, 1, standardHeaders.length).setFontWeight("bold").setBackground("#059669").setFontColor("white");
    return sheet;
  }

  if (typeof sheet.getMaxColumns === 'function' && sheet.getMaxColumns() < standardHeaders.length &&
      typeof sheet.insertColumnsAfter === 'function') {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), standardHeaders.length - sheet.getMaxColumns());
  }

  // Ensure all standard header columns are present and properly titled
  var lastCol = Math.max(sheet.getLastColumn(), standardHeaders.length);
  var currentHeaders = sheet.getLastRow() >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0]
    : [];

  var headersUpdated = false;
  for (var i = 0; i < standardHeaders.length; i++) {
    var existingVal = String(currentHeaders[i] || '').trim();
    if (!existingVal) {
      sheet.getRange(1, i + 1).setValue(standardHeaders[i]);
      headersUpdated = true;
    }
  }

  if (headersUpdated || sheet.getLastRow() === 1) {
    sheet.getRange(1, 1, 1, standardHeaders.length)
      .setFontWeight("bold")
      .setBackground("#059669")
      .setFontColor("white");
  }

  return sheet;
}

const FESTIVE_ORDER_ITEMS_SHEET_NAME = 'FESTIVE_ORDER_ITEMS';
const FESTIVE_ORDER_ITEMS_HEADERS_ = [
  "Mã đơn hàng", "Ngày đặt", "Khách hàng", "Số điện thoại", "Kho Festive",
  "Mã SKU / Barcode", "Tên sản phẩm / Linh kiện", "ĐVT",
  "Số lượng đặt", "Đơn giá (VNĐ)", "CK (%)", "Số tiền giảm giá (VNĐ)", "Thành tiền (VNĐ)",
  "Tình trạng tồn", "Ghi chú", "Cập nhật lúc", "Mã Option"
];

function getFestiveOrderItemsSheet_() {
  var ss = getPurchaseSpreadsheet_();
  var sheet = ss.getSheetByName(FESTIVE_ORDER_ITEMS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(FESTIVE_ORDER_ITEMS_SHEET_NAME);
    sheet.appendRow(FESTIVE_ORDER_ITEMS_HEADERS_);
    sheet.getRange(1, 1, 1, FESTIVE_ORDER_ITEMS_HEADERS_.length)
      .setFontWeight("bold")
      .setBackground("#4338ca")
      .setFontColor("white");
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    return sheet;
  }

  if (typeof sheet.getMaxColumns === 'function' && sheet.getMaxColumns() < FESTIVE_ORDER_ITEMS_HEADERS_.length &&
      typeof sheet.insertColumnsAfter === 'function') {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), FESTIVE_ORDER_ITEMS_HEADERS_.length - sheet.getMaxColumns());
  }

  var lastCol = Math.max(sheet.getLastColumn(), FESTIVE_ORDER_ITEMS_HEADERS_.length);
  var currentHeaders = sheet.getLastRow() >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0]
    : [];

  var headersUpdated = false;
  for (var i = 0; i < FESTIVE_ORDER_ITEMS_HEADERS_.length; i++) {
    var existingVal = String(currentHeaders[i] || '').trim();
    if (!existingVal) {
      sheet.getRange(1, i + 1).setValue(FESTIVE_ORDER_ITEMS_HEADERS_[i]);
      headersUpdated = true;
    }
  }

  if (headersUpdated || sheet.getLastRow() === 1) {
    sheet.getRange(1, 1, 1, FESTIVE_ORDER_ITEMS_HEADERS_.length)
      .setFontWeight("bold")
      .setBackground("#4338ca")
      .setFontColor("white");
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  }

  return sheet;
}

function generateNextFestiveOrderNumberFromSheet_(sheet, warehouseCode) {
  var cleanWh = String(warehouseCode || 'FESTIVE').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanWh || cleanWh === 'ALL') cleanWh = 'FESTIVE';
  var prefix = 'SO-' + cleanWh + '-';
  var maxSeq = 0;
  var orderCountForWh = 0;
  if (sheet && sheet.getLastRow() > 1) {
    var lastCol = Math.min(sheet.getLastColumn(), 5);
    var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
    for (var j = 0; j < data.length; j++) {
      var rowOrderNum = String(data[j][0] || '').trim().toUpperCase();
      var rowWh = lastCol >= 5 ? String(data[j][4] || '').trim().toUpperCase() : '';
      if (rowOrderNum.indexOf(prefix) === 0 || (rowWh && rowWh === cleanWh)) {
        orderCountForWh++;
      }
    }
    for (var i = 0; i < data.length; i++) {
      var val = String(data[i][0] || '').trim().toUpperCase();
      if (val.indexOf(prefix) === 0) {
        var seqPart = val.substring(prefix.length);
        var seqNum = parseInt(seqPart, 10);
        if (!isNaN(seqNum) && seqNum > 0) {
          var isAnomalous = seqNum >= 1000 && seqNum > (orderCountForWh + 50);
          if (!isAnomalous && seqNum > maxSeq) {
            maxSeq = seqNum;
          }
        }
      }
    }
  }
  var nextSeq = maxSeq + 1;
  var padded = ('000000' + nextSeq).slice(-6);
  return prefix + padded;
}

function getFestiveOrders(token, festiveWarehouse) {
  try {
    var actor = purchaseRequireActor_(token);
    return { success: true, orders: festiveReadReconciledOrders_(actor, festiveWarehouse) };
  } catch (error) {
    return { success: false, message: String(error && error.message || error) };
  }
}

function getFestiveReservationSnapshot(token, festiveWarehouse) {
  var lock = null;
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var scope = String(festiveWarehouse || 'ALL').trim().toUpperCase();
    var warehouses = scope === 'ALL' ? warehouseFestiveMappingsOrEmpty_().filter(function(mapping) {
      return purchaseBranchAllowed_(actor, mapping.branch);
    }).map(function(mapping) { return mapping.code; }) : [warehouseResolveAuthorizedFestiveWarehouse_(actor, scope).code];
    try {
      lock = LockService.getScriptLock();
      lockAcquired = lock.tryLock(10000);
    } catch (lockErr) {
      lockAcquired = false;
    }
    var stocks = {};
    Array.from(new Set(warehouses)).forEach(function(code) {
      var list = getSimpleInventoryFromLog(token, code);
      stocks[code] = Array.isArray(list) ? list : [];
    });
    var orders = festiveReadReconciledOrders_(actor, scope);
    return { success: true, orders: Array.isArray(orders) ? orders : [], stocks: stocks };
  } catch (err) {
    Logger.log('getFestiveReservationSnapshot error: ' + err);
    return { success: false, message: String(err && err.message || err || 'Không tải được dữ liệu tồn kho Festive.') };
  } finally {
    if (lockAcquired && lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

function festiveReadReconciledOrders_(actor, festiveWarehouse, ledgerRows) {
    var code = String(festiveWarehouse || '').trim().toUpperCase();
    var authorizedMappings = warehouseFestiveMappingsOrEmpty_().filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });
    var authorizedCodes = authorizedMappings.map(function(item) { return item.code; });

    var targetWarehouseCode = 'ALL';
    if (code && code !== 'ALL') {
      var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, code);
      targetWarehouseCode = warehouse.code;
    }

    var sheet = getFestiveOrdersSheet_();
    var data = sheet.getDataRange().getValues();
    var orders = [];
    var orderIndexByNum = {};
    var parseUpdatedTs_ = function(val) {
      var str = String(val || '').trim();
      if (!str) return NaN;
      var parsed = Date.parse(str);
      return isFinite(parsed) ? parsed : NaN;
    };
    if (data.length > 1) {
      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        if (!String(row[0] || '').trim()) continue;
        var orderWarehouse = String(row[4] || '').trim().toUpperCase();
        if (targetWarehouseCode !== 'ALL') {
          if (orderWarehouse !== 'ALL' && orderWarehouse !== targetWarehouseCode) {
            continue;
          }
        } else {
          if (!actor.isGlobal && orderWarehouse && orderWarehouse !== 'ALL' && authorizedCodes.indexOf(orderWarehouse) === -1) {
            continue;
          }
        }
        var itemsJson = [];
        try { 
          // Column index 9 is "Danh sách sản phẩm (JSON)"
          itemsJson = JSON.parse(row[9] || '[]'); 
        } catch(e) {
          try { itemsJson = JSON.parse(row[11] || '[]'); } catch(e2) {}
        }
        var orderObj = {
          id: 'DH-' + String(row[0] || '').replace(/[^a-zA-Z0-9]/g, ''),
          orderNumber: String(row[0] || ''),
          date: String(row[1] || ''),
          customer: String(row[2] || ''),
          phone: String(row[3] || ''),
          festiveWarehouse: orderWarehouse,
          qty: Number(row[5]) || (Array.isArray(itemsJson) ? itemsJson.reduce(function(sum, it) { return sum + (Number(it.qty) || 1); }, 0) : 0),
          deposit: Number(row[6]) || 0,
          stockAvailable: String(row[7] || '').toUpperCase() === 'AVAILABLE',
          status: String(row[8] || 'UNALLOCATED').toUpperCase(),
          items: itemsJson,
          components: itemsJson,
          componentsCount: Array.isArray(itemsJson) ? itemsJson.length : 0,
          notes: String(row[10] || ''),
          updatedAt: String(row[11] || ''),
          taxCode: String(row[12] || ''),
          email: String(row[13] || ''),
          address: String(row[14] || ''),
          grossAmount: row[15] === '' || row[15] === undefined ? null : Number(row[15]),
          discountAmount: row[16] === '' || row[16] === undefined ? null : Number(row[16]),
          netAmount: row[17] !== '' && row[17] !== undefined ? Number(row[17]) : (row[15] === '' || row[15] === undefined ? null : Number(row[15]) - (Number(row[16]) || 0)),
          balanceAmount: row[18] !== '' && row[18] !== undefined ? Number(row[18]) : ((row[15] === '' || row[15] === undefined ? 0 : Number(row[15]) - (Number(row[16]) || 0)) - (Number(row[6]) || 0)),
          deliveryDate: String(row[19] || row[1] || ''),
          deliveryShift: String(row[20] || '')
        };
        var normOrderNum = orderWarehouse + '|' + String(orderObj.orderNumber || '').trim().toUpperCase();
        if (!normOrderNum) {
          orders.push(orderObj);
        } else if (orderIndexByNum[normOrderNum] === undefined) {
          orderIndexByNum[normOrderNum] = orders.length;
          orders.push(orderObj);
        } else {
          var existingIdx = orderIndexByNum[normOrderNum];
          var existingObj = orders[existingIdx];
          var prevTs = parseUpdatedTs_(existingObj && existingObj.updatedAt);
          var nextTs = parseUpdatedTs_(orderObj.updatedAt);
          var shouldReplace = true;
          if (!isNaN(prevTs) && !isNaN(nextTs)) {
            shouldReplace = nextTs >= prevTs;
          } else if (!isNaN(prevTs) && isNaN(nextTs)) {
            shouldReplace = false;
          } else if (existingObj && existingObj.updatedAt && orderObj.updatedAt) {
            shouldReplace = String(orderObj.updatedAt) >= String(existingObj.updatedAt);
          } else if (existingObj && existingObj.updatedAt && !orderObj.updatedAt) {
            shouldReplace = false;
          }
          if (shouldReplace) {
            orders[existingIdx] = orderObj;
          }
        }
      }
    }
    var ids = new Set();
    orders.forEach(function(order) {
      if (ids.has(order.id)) order.id += '-' + order.festiveWarehouse;
      ids.add(order.id);
    });
    var missingItems = new Map();
    orders.forEach(function(order) {
      if (!Array.isArray(order.items) || !order.items.length) {
        order.items = order.components = [];
        missingItems.set(order.festiveWarehouse + '|' + order.orderNumber.trim().toUpperCase(), order);
      }
    });
    var details = missingItems.size && getPurchaseSpreadsheet_().getSheetByName('FESTIVE_ORDER_ITEMS');
    if (details) details.getDataRange().getValues().slice(1).forEach(function(row) {
      var order = missingItems.get(String(row[4]).trim().toUpperCase() + '|' + String(row[0]).trim().toUpperCase());
      if (!order || !row[5]) return;
      order.items.push({ code: String(row[5]), name: String(row[6]), unit: String(row[7]),
        qty: Number(row[8]), unitPrice: Number(row[9]), optionCode: String(row[16] || '') });
      order.componentsCount = order.items.length;
    });
    var ledger = getPurchaseSpreadsheet_().getSheetByName('FestiveWarehouseLog');
    festiveReconcileOrderExports_(orders, ledgerRows || (ledger ? ledger.getDataRange().getValues().slice(1) : []));
    return orders;
}

// Aggregate by warehouse, exact order reference and SKU. An order may contain
// several options with the same SKU, and several vouchers may fulfil one order.
function festiveReconcileOrderExports_(orders, rows) {
  var refs = new Map();
  var byVoucherLine = new Map();
  function reference(warehouse, ref, order) {
    if (!ref) return;
    var key = warehouse + '|' + String(ref).trim().toUpperCase();
    if (refs.has(key) && refs.get(key) !== order) refs.set(key, null);
    else refs.set(key, order);
  }
  orders.forEach(function(order) {
    order.fulfillment = {};
    reference(order.festiveWarehouse, order.orderNumber, order);
    (Array.isArray(order.items) ? order.items : []).forEach(function(item) {
      var sku = String(item.code || '').trim().toUpperCase();
      if (!sku) return;
      reference(order.festiveWarehouse, item.optionCode, order);
      var line = order.fulfillment[sku] || (order.fulfillment[sku] = { ordered: 0, posted: 0, pending: 0 });
      line.ordered += Number(item.qty || item.reqQty) || 0;
    });
  });
  var reversals = [];
  rows.forEach(function(row) {
    var warehouse = String(row[7] || '').trim().toUpperCase();
    var sku = String(row[2] || '').trim().toUpperCase();
    var action = String(row[1] || '').trim().toUpperCase();
    var note = String(row[9] || '').trim();
    var qty = Number(row[5]);
    if (!(qty > 0)) return;
    var status = String(row[11] || '').trim().toUpperCase();
    var done = ['DONE', 'POSTED', 'COMPLETED', 'HOÀN THÀNH'].includes(status);
    if (action === 'IMPORT' && done && row[13]) {
      var original = note.match(/\| Đảo chứng từ: ([^|]+?)(?: \||$)/);
      if (original) reversals.push([warehouse + '|' + original[1].trim() + '|' + sku, qty]);
    }
    if (!['EXPORT', 'XUẤT', 'PXK'].includes(action) || ['CANCELLED','CANCELED','VOID'].includes(status)) return;
    function apply(line, quantity) {
      if (done) {
        line.posted += quantity;
        if (row[13]) {
          var key = warehouse + '|' + row[13] + '|' + sku;
          var shares = byVoucherLine.get(key) || [];
          shares.push({ line: line, quantity: quantity });
          byVoucherLine.set(key, shares);
        }
      } else line.pending += quantity;
    }
    // Older FEFO vouchers can allocate one ledger line across multiple lots or orders.
    var batches = [];
    var total = 0;
    var tokens = note.matchAll(/\[\[FEFO:([^\]]+)\]\]/g);
    for (var token of tokens) {
      try {
        var allocation = JSON.parse(decodeURIComponent(token[1]));
        var source = refs.get(warehouse + '|' + String(allocation.orderNumber).trim().toUpperCase());
        var amount = Number(allocation.quantity);
        if (String(allocation.sku).trim().toUpperCase() !== sku ||
            String(allocation.branch).trim().toUpperCase() !== warehouse || !(amount > 0)) continue;
        total += amount;
        if (source && source.fulfillment[sku]) batches.push([source.fulfillment[sku], amount]);
      } catch (_) {}
    }
    if (total > 0 && Math.abs(total - qty) < 0.000001) {
      batches.forEach(function(batch) { apply(batch[0], batch[1]); });
      return;
    }
    var marker = note.match(/\[\[SO:([^\]]+)\]\]/i);
    var order;
    if (marker) {
      try { order = refs.get(warehouse + '|' + decodeURIComponent(marker[1]).toUpperCase()); } catch (_) {}
    } else {
      var parts = note.replace(/^\[[^\]]+\]\s*/, '').split(/\s*\|\s*/);
      var bracket = note.match(/^\[([^\]]+)\]/);
      var candidates = [parts[0].split(' - ').pop(), bracket && bracket[1]].concat(parts.slice(1));
      var matches = new Set();
      candidates.forEach(function(ref) {
        var match = ref && refs.get(warehouse + '|' + ref.trim().toUpperCase());
        if (match) matches.add(match);
      });
      if (matches.size === 1) order = matches.values().next().value;
    }
    var line = order && order.fulfillment[sku];
    if (!line) return;
    apply(line, qty);
  });
  reversals.forEach(function(entry) {
    var shares = byVoucherLine.get(entry[0]) || [];
    var remaining = entry[1];
    shares.forEach(function(share) {
      var restored = Math.min(remaining, share.quantity);
      if (!restored) return;
      share.line.reversed = true;
      share.line.posted -= restored;
      share.quantity -= restored;
      remaining -= restored;
    });
  });
  orders.forEach(function(order) {
    var lines = Object.values(order.fulfillment);
    var linked = lines.some(function(l) { return l.posted || l.pending || l.reversed; });
    if (linked && ['RESERVED', 'DEDUCTED'].includes(order.status)) {
      order.status = lines.every(function(l) { return l.posted >= l.ordered; }) ? 'DEDUCTED' : 'RESERVED';
    }
    lines.forEach(function(l) {
      l.remaining = Math.max(0, l.ordered - l.posted);
      // The ledger balance already includes pending exports. Replace the linked
      // pending amount with the unshipped reservation, even for a stale pending row.
      l.holdAdjustment = ['RESERVED', 'DEDUCTED'].includes(order.status)
        ? (order.status === 'RESERVED' ? l.remaining : 0) - l.pending : 0;
    });
  });
}

function getFestiveOrderItems(token, orderNumber) {
  try {
    var actor = purchaseRequireActor_(token);
    var sheet = getFestiveOrderItemsSheet_();
    var data = sheet.getDataRange().getValues();
    var targetNum = String(orderNumber || '').trim().toUpperCase();
    var lines = [];
    if (data.length > 1) {
      for (var i = 1; i < data.length; i++) {
        var row = data[i];
        var rowOrder = String(row[0] || '').trim().toUpperCase();
        if (targetNum && rowOrder !== targetNum) continue;
        var baseOrderNum = String(row[0] || '').trim();
        var optionCodeVal = String(row[16] || '').trim();
        var optionKeyVal = 'A';
        if (optionCodeVal && baseOrderNum && optionCodeVal.toUpperCase().indexOf(baseOrderNum.toUpperCase()) === 0) {
          var suffix = optionCodeVal.substring(baseOrderNum.length).trim().toUpperCase();
          if (suffix) optionKeyVal = suffix;
        }
        lines.push({
          orderNumber: baseOrderNum,
          date: String(row[1] || ''),
          customer: String(row[2] || ''),
          phone: String(row[3] || ''),
          festiveWarehouse: String(row[4] || ''),
          code: String(row[5] || ''),
          name: String(row[6] || ''),
          unit: String(row[7] || ''),
          qty: Number(row[8]) || 0,
          unitPrice: Number(row[9]) || 0,
          discountPercent: Number(row[10]) || 0,
          discountAmount: Number(row[11]) || 0,
          totalAmount: Number(row[12]) || 0,
          stockStatus: String(row[13] || ''),
          notes: String(row[14] || ''),
          updatedAt: String(row[15] || ''),
          optionCode: optionCodeVal || (baseOrderNum ? (baseOrderNum + optionKeyVal) : ''),
          optionKey: optionKeyVal
        });
      }
    }
    return { success: true, items: lines };
  } catch(error) {
    Logger.log('getFestiveOrderItems error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function getFestiveWarehouseAnalytics(token, festiveWarehouse, startDate, endDate, leadTimeDays, reportType) {
  try {
    var actor = purchaseRequireActor_(token);
    var requestedWarehouse = String(festiveWarehouse || 'ALL').trim().toUpperCase();
    var authorizedWarehouses = warehouseFestiveMappingsOrEmpty_().filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });
    if (requestedWarehouse !== 'ALL') {
      authorizedWarehouses = [warehouseResolveAuthorizedFestiveWarehouse_(actor, requestedWarehouse)];
    }
    if (!authorizedWarehouses.length) {
      throw new Error('FORBIDDEN: Tài khoản hiện tại chưa được cấp quyền kho Festive.');
    }
    var type = String(reportType || 'ALL').trim().toUpperCase();
    var validTypes = ['ALL', 'INVENTORY', 'REVENUE', 'SHORTAGES', 'REPLENISHMENT', 'MIN_MAX', 'TOP_PRODUCTS', 'HAMPER_REVENUE_STATUS'];
    if (validTypes.indexOf(type) < 0) throw new Error('VALIDATION: Loại báo cáo không hợp lệ.');
    var needsOrders = type !== 'INVENTORY';
    var needsStock = ['ALL', 'INVENTORY', 'SHORTAGES', 'REPLENISHMENT', 'MIN_MAX'].indexOf(type) !== -1;
    var needsBom = ['ALL', 'SHORTAGES', 'REPLENISHMENT', 'MIN_MAX'].indexOf(type) !== -1;

    var timezone = getSystemTimeZone_();
    var today = Utilities.formatDate(new Date(), timezone, 'yyyy-MM-dd');
    var reportEnd = String(endDate || today).trim();
    var endDay = new Date(reportEnd + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportEnd) || !isFinite(endDay.getTime()) ||
        endDay.toISOString().slice(0, 10) !== reportEnd) {
      throw new Error('VALIDATION: Ngày kết thúc báo cáo không hợp lệ.');
    }
    var defaultStart = new Date(endDay.getTime());
    defaultStart.setDate(defaultStart.getDate() - 29);
    var reportStart = String(startDate || Utilities.formatDate(defaultStart, timezone, 'yyyy-MM-dd')).trim();
    var startDay = new Date(reportStart + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportStart) || !isFinite(startDay.getTime()) ||
        startDay.toISOString().slice(0, 10) !== reportStart || reportStart > reportEnd) {
      throw new Error('VALIDATION: Khoảng ngày báo cáo không hợp lệ.');
    }
    var leadDays = Number(leadTimeDays);
    if (!isFinite(leadDays)) leadDays = 7;
    leadDays = Math.max(1, Math.min(365, Math.floor(leadDays)));
    var startKey = reportStart.replace(/-/g, '');
    var endKey = reportEnd.replace(/-/g, '');

    var warehouseCodes = authorizedWarehouses.map(function(item) { return item.code; });
    var selectedCode = requestedWarehouse === 'ALL' ? 'ALL' : authorizedWarehouses[0].code;
    var allOrders = [];
    if (needsOrders) {
      var orderResult = getFestiveOrders(token, selectedCode);
      if (!orderResult || orderResult.success !== true || !Array.isArray(orderResult.orders)) {
        throw new Error(orderResult && orderResult.message || 'FESTIVE_REPORT_FAILED: Không tải được đơn hàng Hamper.');
      }
      allOrders = orderResult.orders;
    }

    var stockByWarehouse = {};
    var bomByWarehouse = {};
    var stockRows = [];
    authorizedWarehouses.forEach(function(warehouse) {
      var stock = needsStock ? getSimpleInventoryFromLog(token, warehouse.code) : [];
      var bom = needsBom ? getFestiveBOMList(token, warehouse.code) : [];
      var stockMap = {};
      stock.forEach(function(item) {
        var key = String(item.code || '').trim().toUpperCase();
        if (!key) return;
        stockMap[key] = {
          code: String(item.code || ''),
          name: String(item.name || item.code || ''),
          unit: String(item.unit || ''),
          onHand: Number(item.qty) || 0
        };
        stockRows.push({
          warehouse: warehouse.code,
          code: stockMap[key].code,
          name: stockMap[key].name,
          unit: stockMap[key].unit,
          onHand: stockMap[key].onHand
        });
      });
      stockByWarehouse[warehouse.code] = stockMap;
      bomByWarehouse[warehouse.code] = {};
      bom.forEach(function(line) {
        var parent = String(line.parent || '').trim().toUpperCase();
        if (!parent || !String(line.child || '').trim()) return;
        if (!bomByWarehouse[warehouse.code][parent]) bomByWarehouse[warehouse.code][parent] = [];
        bomByWarehouse[warehouse.code][parent].push(line);
      });
    });
    if (authorizedWarehouses.length > 1) {
      stockByWarehouse.ALL = {};
      bomByWarehouse.ALL = {};
      authorizedWarehouses.forEach(function(warehouse) {
        Object.keys(stockByWarehouse[warehouse.code]).forEach(function(key) {
          var item = stockByWarehouse[warehouse.code][key];
          if (!stockByWarehouse.ALL[key]) {
            stockByWarehouse.ALL[key] = {
              code: item.code,
              name: item.name,
              unit: item.unit,
              onHand: 0
            };
          }
          stockByWarehouse.ALL[key].onHand += item.onHand;
        });
        Object.keys(bomByWarehouse[warehouse.code]).forEach(function(parent) {
          if (!bomByWarehouse.ALL[parent]) bomByWarehouse.ALL[parent] = [];
          bomByWarehouse[warehouse.code][parent].forEach(function(line) {
            var duplicate = bomByWarehouse.ALL[parent].some(function(existing) {
              return String(existing.child).toUpperCase() === String(line.child).toUpperCase() &&
                Number(existing.qty) === Number(line.qty);
            });
            if (!duplicate) bomByWarehouse.ALL[parent].push(line);
          });
        });
      });
    }

    function orderDayKey(value) {
      var text = String(value || '').trim();
      var match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (match) return match[1] + match[2] + match[3];
      match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (match) return match[3] + ('0' + match[2]).slice(-2) + ('0' + match[1]).slice(-2);
      var parsed = new Date(text);
      if (!isFinite(parsed.getTime())) return '';
      return Utilities.formatDate(parsed, timezone, 'yyyyMMdd');
    }

    function isSold(order) {
      return ['DEDUCTED', 'SHIPPED', 'SOLD', 'COMPLETED'].indexOf(String(order.status || '').toUpperCase()) !== -1;
    }

    function isClosedWithoutSale(order) {
      var note = String(order.notes || '').toLowerCase();
      var status = String(order.status || '').toUpperCase();
      return ['CANCELLED', 'CANCELED', 'VOID'].indexOf(status) !== -1 ||
        note.indexOf('khách bỏ đơn') !== -1 || note.indexOf('đã chuyển tồn sang đơn') !== -1;
    }

    function reportWarehouse(order) {
      var code = String(order.festiveWarehouse || '').trim().toUpperCase();
      if (code === 'ALL' || !code) {
        if (selectedCode !== 'ALL') return selectedCode;
        return authorizedWarehouses.length === 1 ? authorizedWarehouses[0].code : 'ALL';
      }
      return warehouseCodes.indexOf(code) !== -1 ? code : '';
    }

    function orderComponents(order, warehouseCode) {
      var lines = Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []);
      var bomMap = bomByWarehouse[warehouseCode] || {};
      var expanded = [];
      lines.forEach(function(line) {
        var code = String(line.code || line.productSku || '').trim();
        if (!code) return;
        var rawQty = line.qty !== undefined ? line.qty : (line.reqQty !== undefined ? line.reqQty : line.quantity);
        var qty = Number(rawQty);
        if (!isFinite(qty) || qty <= 0) return;
        var children = bomMap[code.toUpperCase()];
        if (children && children.length) {
          children.forEach(function(child) {
            expanded.push({
              code: String(child.child || ''),
              name: String(child.child || ''),
              unit: '',
              qty: qty * (Number(child.qty) || 0)
            });
          });
        } else {
          expanded.push({
            code: code,
            name: String(line.name || code),
            unit: String(line.unit || ''),
            qty: qty
          });
        }
      });
      return expanded;
    }

    var salesOrders = allOrders.filter(function(order) {
      var key = orderDayKey(order.updatedAt || order.date);
      return isSold(order) && key >= startKey && key <= endKey && reportWarehouse(order);
    });
    var revenueByWarehouse = {};
    var topProducts = {};
    var soldQuantityByWarehouse = {};
    var summary = {
      soldOrderCount: salesOrders.length,
      totalRevenue: 0,
      ordersWithoutAmount: 0,
      shortageOrderCount: 0,
      leadTimeDays: leadDays
    };
    salesOrders.forEach(function(order) {
      var warehouseCode = reportWarehouse(order);
      if (!revenueByWarehouse[warehouseCode]) {
        revenueByWarehouse[warehouseCode] = { warehouse: warehouseCode, orders: 0, revenue: 0, ordersWithoutAmount: 0 };
      }
      var revenue = Number(order.netAmount);
      if (order.netAmount === null || order.netAmount === undefined || order.netAmount === '' || !isFinite(revenue)) {
        summary.ordersWithoutAmount++;
        revenueByWarehouse[warehouseCode].ordersWithoutAmount++;
      } else {
        revenueByWarehouse[warehouseCode].revenue += revenue;
        summary.totalRevenue += revenue;
      }
      revenueByWarehouse[warehouseCode].orders++;

      var sourceLines = Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []);
      sourceLines.forEach(function(line) {
        var code = String(line.code || line.productSku || '').trim();
        if (!code) return;
        var key = code.toUpperCase();
        var rawQty = line.qty !== undefined ? line.qty : (line.reqQty !== undefined ? line.reqQty : line.quantity);
        var qty = Number(rawQty);
        if (!isFinite(qty) || qty <= 0) return;
        var stockItem = (stockByWarehouse[warehouseCode] || {})[key] || {};
        if (!topProducts[key]) {
          topProducts[key] = {
            warehouse: selectedCode,
            code: code,
            name: stockItem.name || String(line.name || code),
            unit: stockItem.unit || String(line.unit || ''),
            soldQuantity: 0
          };
        }
        topProducts[key].soldQuantity += qty;
      });

      orderComponents(order, warehouseCode).forEach(function(line) {
        var key = line.code.toUpperCase();
        var aggregateKey = warehouseCode + '|' + key;
        soldQuantityByWarehouse[aggregateKey] = (soldQuantityByWarehouse[aggregateKey] || 0) + line.qty;
      });
    });

    var availabilityByWarehouse = {};
    authorizedWarehouses.forEach(function(warehouse) {
      availabilityByWarehouse[warehouse.code] = {};
      Object.keys(stockByWarehouse[warehouse.code]).forEach(function(key) {
        availabilityByWarehouse[warehouse.code][key] = stockByWarehouse[warehouse.code][key].onHand;
      });
    });
    if (stockByWarehouse.ALL) {
      availabilityByWarehouse.ALL = {};
      Object.keys(stockByWarehouse.ALL).forEach(function(key) {
        availabilityByWarehouse.ALL[key] = stockByWarehouse.ALL[key].onHand;
      });
    }
    var pendingOrders = allOrders.filter(function(order) {
      return !isSold(order) && !isClosedWithoutSale(order) &&
        String(order.status || '').toUpperCase() !== 'RESERVED' &&
        (!order.stockAvailable || String(order.status || '').toUpperCase() === 'UNALLOCATED');
    }).sort(function(left, right) {
      return orderDayKey(left.date).localeCompare(orderDayKey(right.date));
    });

    allOrders.filter(function(order) {
      return String(order.status || '').toUpperCase() === 'RESERVED' && !isClosedWithoutSale(order);
    }).forEach(function(order) {
      var warehouseCode = reportWarehouse(order);
      if (!availabilityByWarehouse[warehouseCode]) return;
      orderComponents(order, warehouseCode).forEach(function(line) {
        var key = line.code.toUpperCase();
        availabilityByWarehouse[warehouseCode][key] =
          (availabilityByWarehouse[warehouseCode][key] || 0) - line.qty;
        if (warehouseCode !== 'ALL' && availabilityByWarehouse.ALL) {
          availabilityByWarehouse.ALL[key] = (availabilityByWarehouse.ALL[key] || 0) - line.qty;
        }
      });
    });

    var freeStockByWarehouse = {};
    Object.keys(availabilityByWarehouse).forEach(function(warehouseCode) {
      freeStockByWarehouse[warehouseCode] = {};
      Object.keys(availabilityByWarehouse[warehouseCode]).forEach(function(key) {
        freeStockByWarehouse[warehouseCode][key] = availabilityByWarehouse[warehouseCode][key];
      });
    });

    var shortages = {};
    var shortageOrders = [];
    pendingOrders.forEach(function(order) {
      var warehouseCode = reportWarehouse(order);
      if (!warehouseCode) return;
      var orderShortages = [];
      orderComponents(order, warehouseCode).forEach(function(line) {
        var key = line.code.toUpperCase();
        if (!availabilityByWarehouse[warehouseCode]) availabilityByWarehouse[warehouseCode] = {};
        var available = availabilityByWarehouse[warehouseCode][key] || 0;
        var missing = Math.max(0, line.qty - available);
        availabilityByWarehouse[warehouseCode][key] = Math.max(0, available - line.qty);
        if (!missing) return;
        var stockItem = (stockByWarehouse[warehouseCode] || {})[key] || {};
        orderShortages.push({
          code: line.code,
          name: stockItem.name || line.name,
          unit: stockItem.unit || line.unit,
          quantity: missing
        });
        var aggregateKey = warehouseCode + '|' + key;
        if (!shortages[aggregateKey]) {
          shortages[aggregateKey] = {
            warehouse: warehouseCode,
            code: line.code,
            name: stockItem.name || line.name,
            unit: stockItem.unit || line.unit,
            quantity: 0,
            orders: 0
          };
        }
        shortages[aggregateKey].quantity += missing;
        shortages[aggregateKey].orders++;
      });
      if (orderShortages.length) {
        summary.shortageOrderCount++;
        shortageOrders.push({
          orderNumber: order.orderNumber,
          date: order.date,
          customer: order.customer,
          warehouse: warehouseCode,
          status: order.status,
          shortages: orderShortages
        });
      }
    });

    var minMax = Object.keys(soldQuantityByWarehouse).map(function(aggregateKey) {
      var parts = aggregateKey.split('|');
      var warehouseCode = parts[0];
      var code = parts[1];
      var stockItem = (stockByWarehouse[warehouseCode] || {})[code] || {};
      var soldPerDay = soldQuantityByWarehouse[aggregateKey] / Math.max(1, Math.round((endDay.getTime() - startDay.getTime()) / 86400000) + 1);
      var minimum = Math.ceil(soldPerDay * leadDays);
      var maximum = Math.ceil(soldPerDay * (leadDays + 7));
      var available = freeStockByWarehouse[warehouseCode] && freeStockByWarehouse[warehouseCode][code] || 0;
      return {
        warehouse: warehouseCode,
        code: stockItem.code || code,
        name: stockItem.name || topProducts[code] && topProducts[code].name || code,
        unit: stockItem.unit || topProducts[code] && topProducts[code].unit || '',
        soldQuantity: soldQuantityByWarehouse[aggregateKey],
        averageDailySales: soldPerDay,
        onHand: stockItem.onHand || 0,
        available: available,
        minimum: minimum,
        maximum: maximum,
        suggestedOrderQuantity: Math.max(0, maximum - available)
      };
    }).sort(function(a, b) {
      return b.suggestedOrderQuantity - a.suggestedOrderQuantity || b.soldQuantity - a.soldQuantity;
    });

    // TÍNH TOÁN BÁO CÁO DOANH THU ĐƠN HÀNG HAMPER THEO TỪNG TRẠNG THÁI
    var statusSummaryMap = {};
    var statusDetailedOrders = [];
    var totalHamperRevenue = 0;
    var totalHamperDeposit = 0;
    var totalHamperRemaining = 0;
    var totalHamperOrderCount = 0;
    var totalHamperItemsCount = 0;

    var statusDefinitions = {
      PENDING: { label: 'Chưa giữ chỗ / Đơn mới', color: 'slate' },
      RESERVED: { label: 'Đã giữ chỗ / Đang đóng gói', color: 'amber' },
      DEDUCTED: { label: 'Đã xuất kho / Đã giao', color: 'emerald' },
      CANCELLED: { label: 'Đã hủy / Bỏ đơn', color: 'rose' }
    };

    allOrders.forEach(function(order) {
      var wCode = reportWarehouse(order);
      if (!wCode) return;
      var oDay = orderDayKey(order.updatedAt || order.date);
      if (startKey && endKey && oDay && (oDay < startKey || oDay > endKey)) return;

      var rawStatus = String(order.status || 'PENDING').trim().toUpperCase();
      if (!rawStatus) rawStatus = 'PENDING';
      var normStatus = rawStatus;
      if (['DEDUCTED', 'SHIPPED', 'COMPLETED', 'SOLD'].indexOf(rawStatus) !== -1) normStatus = 'DEDUCTED';
      else if (rawStatus === 'RESERVED') normStatus = 'RESERVED';
      else if (['CANCELLED', 'CANCELED', 'VOID'].indexOf(rawStatus) !== -1 || isClosedWithoutSale(order)) normStatus = 'CANCELLED';
      else normStatus = 'PENDING';

      var rev = Number(order.netAmount || order.totalAmount);
      if (!isFinite(rev) || rev <= 0) {
        var lines = Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []);
        rev = lines.reduce(function(acc, it) {
          var pr = Number(it.price || it.priceWithVat || it.unitPrice || 0);
          var q = Number(it.qty || it.reqQty || it.quantity || 1);
          return acc + (pr * q);
        }, 0);
      }
      if (!isFinite(rev)) rev = 0;

      var dep = Number(order.deposit || order.depositedAmount || 0);
      if (!isFinite(dep)) dep = 0;
      var rem = Math.max(0, rev - dep);

      var qHamper = Number(order.qty || 0);
      if (!qHamper) {
        var lines = Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []);
        qHamper = lines.reduce(function(acc, it) { return acc + (Number(it.qty || it.reqQty || it.quantity) || 1); }, 0);
      }
      if (!qHamper) qHamper = 1;

      if (!statusSummaryMap[normStatus]) {
        var def = statusDefinitions[normStatus] || { label: normStatus, color: 'blue' };
        statusSummaryMap[normStatus] = {
          statusCode: normStatus,
          statusLabel: def.label,
          color: def.color,
          orderCount: 0,
          totalHampers: 0,
          totalRevenue: 0,
          depositAmount: 0,
          remainingAmount: 0,
          percentage: 0
        };
      }

      statusSummaryMap[normStatus].orderCount += 1;
      statusSummaryMap[normStatus].totalHampers += qHamper;
      statusSummaryMap[normStatus].totalRevenue += rev;
      statusSummaryMap[normStatus].depositAmount += dep;
      statusSummaryMap[normStatus].remainingAmount += rem;

      totalHamperRevenue += rev;
      totalHamperDeposit += dep;
      totalHamperRemaining += rem;
      totalHamperOrderCount += 1;
      totalHamperItemsCount += qHamper;

      var itemsDesc = (Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []))
        .map(function(it) { return (it.qty || 1) + ' ' + (it.name || it.code || ''); }).slice(0, 3).join(', ');

      statusDetailedOrders.push({
        id: String(order.id || order.orderNumber || ''),
        orderNumber: String(order.orderNumber || order.id || ''),
        date: String(order.date || ''),
        deliveryDate: String(order.deliveryDate || ''),
        customer: String(order.customer || 'Khách hàng'),
        phone: String(order.phone || ''),
        address: String(order.address || ''),
        warehouse: wCode,
        itemsSummary: itemsDesc || String(order.hamperCombo || 'Giỏ quà Festive'),
        items: Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []),
        qty: qHamper,
        status: normStatus,
        statusRaw: rawStatus,
        grossAmount: Number(order.grossAmount) || rev,
        discountAmount: Number(order.discountAmount) || 0,
        revenue: rev,
        deposit: dep,
        remaining: rem
      });
    });

    var statusGroups = Object.keys(statusSummaryMap).map(function(k) {
      var item = statusSummaryMap[k];
      item.percentage = totalHamperRevenue > 0 ? Math.round((item.totalRevenue / totalHamperRevenue) * 1000) / 10 : 0;
      return item;
    }).sort(function(a, b) {
      var orderSort = { DEDUCTED: 1, RESERVED: 2, PENDING: 3, CANCELLED: 4 };
      return (orderSort[a.statusCode] || 9) - (orderSort[b.statusCode] || 9);
    });

    var hamperRevenueReport = {
      summary: {
        totalRevenue: totalHamperRevenue,
        totalDeposit: totalHamperDeposit,
        totalRemaining: totalHamperRemaining,
        totalOrders: totalHamperOrderCount,
        totalHampers: totalHamperItemsCount
      },
      statusGroups: statusGroups,
      detailedOrders: statusDetailedOrders.sort(function(a, b) {
        return b.revenue - a.revenue;
      })
    };

    var result = {
      success: true,
      reportType: type,
      warehouse: selectedCode,
      startDate: reportStart,
      endDate: reportEnd,
      summary: summary,
      stock: stockRows,
      revenueByWarehouse: Object.keys(revenueByWarehouse).map(function(key) { return revenueByWarehouse[key]; }),
      shortageOrders: shortageOrders,
      replenishment: Object.keys(shortages).map(function(key) { return shortages[key]; }),
      minMax: minMax,
      topProducts: Object.keys(topProducts).map(function(key) { return topProducts[key]; })
        .sort(function(a, b) { return b.soldQuantity - a.soldQuantity; }).slice(0, 20),
      hamperRevenueByStatus: hamperRevenueReport,
      authorizedWarehouses: authorizedWarehouses.map(function(warehouse) {
        return {
          code: warehouse.code,
          branch: warehouse.branch,
          name: warehouse.name
        };
      })
    };
    if (type !== 'ALL') {
      var dataKey = {
        INVENTORY: 'stock',
        REVENUE: 'revenueByWarehouse',
        SHORTAGES: 'shortageOrders',
        REPLENISHMENT: 'replenishment',
        MIN_MAX: 'minMax',
        TOP_PRODUCTS: 'topProducts',
        HAMPER_REVENUE_STATUS: 'hamperRevenueByStatus'
      }[type];
      Object.keys(result).forEach(function(key) {
        if (key !== 'success' && key !== 'reportType' && key !== 'warehouse' &&
            key !== 'startDate' && key !== 'endDate' && key !== dataKey &&
            !(type === 'HAMPER_REVENUE_STATUS' && key === 'authorizedWarehouses')) delete result[key];
      });
    }
    return result;
  } catch (error) {
    Logger.log('getFestiveWarehouseAnalytics error: ' + String(error && error.message || error));
    var message = String(error && error.message || error);
    var match = message.match(/^([A-Z_]+):\s*(.*)$/);
    return {
      success: false,
      code: match ? match[1] : 'FESTIVE_REPORT_FAILED',
      message: match ? match[2] : message
    };
  }
}

function saveFestiveHamperOrder(token, orderData) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    if (!orderData || !orderData.customer) {
      throw new Error('VALIDATION: Vui lòng nhập đầy đủ Tên khách hàng.');
    }
    var items = Array.isArray(orderData.items) ? orderData.items : (Array.isArray(orderData.components) ? orderData.components : []);
    if (!items.length) {
      throw new Error('VALIDATION: Đơn hàng cần ít nhất 1 sản phẩm.');
    }

    var grossAmount = Math.round(Number(orderData.grossAmount));
    var discountAmount = Math.round(Number(orderData.discountAmount));
    if (!isFinite(grossAmount) || grossAmount <= 0) {
      grossAmount = Math.round(items.reduce(function(acc, it) {
        return acc + ((Number(it.qty) || 1) * Math.round(Number(it.unitPrice) || 0));
      }, 0));
    }
    if (!isFinite(discountAmount) || discountAmount < 0) {
      discountAmount = 0;
    }
    if (discountAmount > grossAmount && grossAmount > 0) {
      discountAmount = grossAmount;
    }
    var depositAmount = Math.round(Number(orderData.deposit) || 0);
    var netAmount = Math.round(Math.max(0, grossAmount - discountAmount));
    var balanceAmount = Math.round(Math.max(0, netAmount - depositAmount));

    var warehouseCode = String(orderData.festiveWarehouse || orderData.warehouse || actor.store || 'ALL').trim().toUpperCase();
    if (!warehouseCode || warehouseCode === 'ALL') {
      var authorizedMappings = warehouseFestiveMappingsOrEmpty_().filter(function(item) {
        return purchaseBranchAllowed_(actor, item.branch);
      });
      if (authorizedMappings.length > 0) {
        warehouseCode = authorizedMappings[0].code;
      }
    }
    warehouseCode = warehouseResolveAuthorizedFestiveWarehouse_(actor, warehouseCode).code;
    var nowStr = formatIsoUtc_(new Date());
    var dateStr = Utilities.formatDate(new Date(), getSystemTimeZone_(), 'yyyy-MM-dd');

    lock.waitLock(10000);
    lockAcquired = true;
    var sheet = getFestiveOrdersSheet_();

    var isNewOrder = Boolean(orderData.isNew);
    var existingRowIdx = -1;
    var existingOrderSet = {};
    if (sheet && sheet.getLastRow() > 1) {
      var existingOrders = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
      for (var r = 0; r < existingOrders.length; r++) {
        var rowOrderNorm = String(existingOrders[r][0] || '').trim().toUpperCase();
        if (!rowOrderNorm) continue;
        existingOrderSet[rowOrderNorm] = r + 2;
      }
    }

    var orderNum = String(orderData.orderNumber || '').trim();
    if (isNewOrder) {
      if (!orderNum || existingOrderSet[orderNum.toUpperCase()]) {
        orderNum = generateNextFestiveOrderNumberFromSheet_(sheet, warehouseCode);
      }
      var seqAttempt = 0;
      while (existingOrderSet[orderNum.toUpperCase()] && seqAttempt < 500) {
        seqAttempt++;
        var seqMatch = orderNum.match(/^(.*-)(\d+)$/);
        if (seqMatch) {
          var nextNum = parseInt(seqMatch[2], 10) + 1;
          orderNum = seqMatch[1] + ('000000' + nextNum).slice(-6);
        } else {
          orderNum = orderNum + '-' + seqAttempt;
        }
      }
      existingRowIdx = -1;
    } else {
      if (!orderNum) {
        orderNum = generateNextFestiveOrderNumberFromSheet_(sheet, warehouseCode);
      }
      if (existingOrderSet[orderNum.toUpperCase()]) {
        existingRowIdx = existingOrderSet[orderNum.toUpperCase()];
      }
    }
    
    // Determine stock availability & reservation status
    var stockAvailable = orderData.stockAvailable !== undefined ? Boolean(orderData.stockAvailable) : true;
    var status = stockAvailable ? 'RESERVED' : 'UNALLOCATED';
    if (orderData.status) status = String(orderData.status).toUpperCase();

    var enrichedItems = items.map(function(it, idx) {
      var qty = Number(it.qty) || 1;
      var unitPrice = Math.round(Number(it.unitPrice) || 0);
      var discPct = Number(it.discountPercent) || 0;
      var gross = Math.round(qty * unitPrice);
      var discAmt = it.discountAmount !== undefined ? Math.round(Number(it.discountAmount) || 0) : Math.round(gross * (discPct / 100));
      var totalAmt = it.totalAmount !== undefined ? Math.round(Number(it.totalAmount) || 0) : Math.round(Math.max(0, gross - discAmt));
      var stockTag = it.isEnough !== undefined ? (it.isEnough ? 'Đủ tồn' : 'Thiếu tồn') : (it.stockStatus || 'Đủ tồn');
      var optKey = String(it.optionKey || '').trim().toUpperCase();
      if (!optKey && it.optionCode) {
        var oc = String(it.optionCode).trim().toUpperCase();
        var ordUpper = orderNum.toUpperCase();
        if (oc.indexOf(ordUpper) === 0 && oc.length > ordUpper.length) {
          optKey = oc.substring(ordUpper.length);
        }
      }
      if (!optKey) optKey = 'A';
      var optCode = orderNum + optKey;
      var optName = String(it.optionName || ('Option ' + optKey)).trim();
      var lineId = String(it.lineId || ('L-' + (idx + 1))).trim();
      return {
        lineId: lineId,
        optionKey: optKey,
        optionCode: optCode,
        optionName: optName,
        code: String(it.code || '').trim(),
        name: String(it.name || '').trim(),
        unit: String(it.unit || 'Cái').trim(),
        qty: qty,
        unitPrice: unitPrice,
        discountPercent: discPct,
        discountAmount: discAmt,
        grossAmount: gross,
        totalAmount: totalAmt,
        onHand: it.onHand !== undefined ? it.onHand : 100,
        available: it.available !== undefined ? it.available : 100,
        diff: it.diff !== undefined ? it.diff : 0,
        isEnough: it.isEnough !== undefined ? it.isEnough : true,
        stockStatus: stockTag
      };
    });

    var itemsJsonStr = JSON.stringify(enrichedItems);
    var totalQty = Number(orderData.qty) || enrichedItems.reduce(function(acc, it) { return acc + (Number(it.qty) || 1); }, 0);

    var deliveryShift = String(orderData.deliveryShift || '').trim().toUpperCase();
    if (deliveryShift && ['MORNING', 'AFTERNOON', 'EVENING'].indexOf(deliveryShift) === -1) {
      throw new Error('VALIDATION: Ca giao dự kiến không hợp lệ.');
    }

    var newRow = [
      orderNum,
      orderData.date || dateStr,
      String(orderData.customer).trim(),
      String(orderData.phone || '').trim(),
      warehouseCode,
      totalQty,
      depositAmount,
      stockAvailable ? 'AVAILABLE' : 'SHORTAGE',
      status,
      itemsJsonStr,
      String(orderData.notes || '').trim(),
      nowStr,
      String(orderData.taxCode || '').trim(),
      String(orderData.email || '').trim(),
      String(orderData.address || '').trim(),
      grossAmount,
      discountAmount,
      netAmount,
      balanceAmount,
      String(orderData.deliveryDate || orderData.date || dateStr),
      deliveryShift
    ];

    if (existingRowIdx > 1) {
      sheet.getRange(existingRowIdx, 1, 1, newRow.length).setValues([newRow]);
    } else {
      sheet.appendRow(newRow);
    }

    // Lưu từng dòng chi tiết đơn hàng vào bảng FESTIVE_ORDER_ITEMS trong CSDL
    try {
      var itemsSheet = getFestiveOrderItemsSheet_();
      if (itemsSheet) {
        if (itemsSheet.getLastRow() > 1) {
          var itemData = itemsSheet.getRange(2, 1, itemsSheet.getLastRow() - 1, 1).getValues();
          for (var k = itemData.length - 1; k >= 0; k--) {
            if (String(itemData[k][0] || '').trim().toUpperCase() === orderNum.toUpperCase()) {
              itemsSheet.deleteRow(k + 2);
            }
          }
        }
        var itemRows = enrichedItems.map(function(it) {
          return [
            orderNum,
            orderData.date || dateStr,
            String(orderData.customer).trim(),
            String(orderData.phone || '').trim(),
            warehouseCode,
            it.code,
            it.name,
            it.unit,
            it.qty,
            it.unitPrice,
            it.discountPercent,
            it.discountAmount,
            it.totalAmount,
            it.stockStatus,
            String(orderData.notes || '').trim(),
            nowStr,
            it.optionCode || (orderNum + (it.optionKey || 'A'))
          ];
        });
        if (itemRows.length > 0) {
          itemsSheet.getRange(itemsSheet.getLastRow() + 1, 1, itemRows.length, itemRows[0].length).setValues(itemRows);
        }
      }
    } catch(errItems) {
      Logger.log('Lỗi ghi nhận bảng FESTIVE_ORDER_ITEMS: ' + errItems);
    }

    return {
      success: true,
      message: (existingRowIdx > 1 ? ('Đã cập nhật đơn hàng ' + orderNum + ' thành công!') : ('Đã lưu đơn hàng vào sheet FESTIVE_ORDERS thành công')) + (status === 'RESERVED' ? ' và tự động giữ chỗ (Allocated)!' : ' (Chưa đủ tồn kho để giữ chỗ).'),
      order: {
        id: 'DH-' + orderNum.replace(/[^a-zA-Z0-9]/g, ''),
        orderNumber: orderNum,
        customer: String(orderData.customer).trim(),
        phone: String(orderData.phone || '').trim(),
        taxCode: String(orderData.taxCode || '').trim(),
        email: String(orderData.email || '').trim(),
        address: String(orderData.address || '').trim(),
        qty: totalQty,
        deposit: depositAmount,
        grossAmount: grossAmount,
        discountAmount: discountAmount,
        netAmount: netAmount,
        balanceAmount: balanceAmount,
        deliveryDate: String(orderData.deliveryDate || orderData.date || dateStr),
        deliveryShift: deliveryShift,
        festiveWarehouse: warehouseCode,
        stockAvailable: stockAvailable,
        status: status,
        componentsCount: enrichedItems.length,
        components: enrichedItems,
        items: enrichedItems,
        notes: String(orderData.notes || '').trim()
      }
    };
  } catch (error) {
    Logger.log('saveFestiveHamperOrder error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}

function deleteFestiveHamperOrder(token, orderNumber) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var cleanNum = String(orderNumber || '').trim().toUpperCase();
    if (!cleanNum) {
      throw new Error('VALIDATION: Mã đơn hàng không hợp lệ.');
    }
    lock.waitLock(10000);
    lockAcquired = true;
    var sheet = getFestiveOrdersSheet_();
    var data = sheet.getDataRange().getValues();
    var deleted = false;
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][0] || '').trim().toUpperCase() === cleanNum) {
        sheet.deleteRow(i + 1);
        deleted = true;
        break;
      }
    }
    // Xóa các dòng trong FESTIVE_ORDER_ITEMS
    try {
      var itemsSheet = getFestiveOrderItemsSheet_();
      if (itemsSheet && itemsSheet.getLastRow() > 1) {
        var itemData = itemsSheet.getRange(2, 1, itemsSheet.getLastRow() - 1, 1).getValues();
        for (var k = itemData.length - 1; k >= 0; k--) {
          if (String(itemData[k][0] || '').trim().toUpperCase() === cleanNum) {
            itemsSheet.deleteRow(k + 2);
          }
        }
      }
    } catch(eItem) {
      Logger.log('Lỗi xóa items trong FESTIVE_ORDER_ITEMS: ' + eItem);
    }
    return {
      success: true,
      message: deleted ? ('Đã xóa đơn hàng ' + cleanNum + ' thành công!') : ('Không tìm thấy đơn hàng ' + cleanNum)
    };
  } catch(error) {
    Logger.log('deleteFestiveHamperOrder error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}

const FESTIVE_CONTRACTS_SHEET_NAME = 'FESTIVE_CONTRACTS';
const FESTIVE_CONTRACT_APPENDICES_SHEET_NAME = 'FESTIVE_CONTRACT_APPENDICES';
const FESTIVE_DOCUMENTS_SHEET_ = 'FESTIVE_CONTRACT_DOCUMENTS';
const FESTIVE_DOCUMENT_HEADERS_ = ['FileId', 'Format', 'Kind', 'ContractId', 'ContractNumber',
  'FestiveWarehouse', 'DocumentNumber', 'Amount', 'TransferNote', 'CreatedAt', 'CreatedBy', 'DraftJson'];

function festiveDocumentRows_() {
  var sheet = getPurchaseSpreadsheet_().getSheetByName(FESTIVE_DOCUMENTS_SHEET_);
  return sheet ? sheet.getDataRange().getValues().slice(1) : [];
}

function festiveBuildFileResponse_(file, fallbackName) {
  var fileId = String(file.getId());
  var url = String(file.getUrl() || '');
  var fileName = typeof file.getName === 'function' ? String(file.getName() || fallbackName || '') : String(fallbackName || '');
  var downloadUrl = /drive\.google\.com/i.test(url)
    ? ('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(fileId))
    : url;
  var res = {
    success: true,
    fileId: fileId,
    url: url,
    fileName: fileName,
    downloadUrl: downloadUrl
  };
  try {
    if (typeof file.getBlob === 'function') {
      var blob = file.getBlob();
      var bytes = blob && typeof blob.getBytes === 'function' ? blob.getBytes() : null;
      if (bytes && bytes.length <= 4 * 1024 * 1024) {
        res.mimeType = String(blob.getContentType() || '');
        res.contentBase64 = Utilities.base64Encode(bytes);
      }
    }
  } catch (eBlob) {}
  return res;
}

function festiveRecordExport_(file, format, kind, record, actor, number, amount, note) {
  var sheet = festiveContractEnsureSheet_(FESTIVE_DOCUMENTS_SHEET_, FESTIVE_DOCUMENT_HEADERS_);
  sheet.appendRow([file.getId(), format, kind, record.contractId || '', record.contractNumber || '',
    record.festiveWarehouse, number || record.contractNumber || '', amount, note || '',
    formatIsoUtc_(new Date()), String(actor.username || ''), kind === 'DRAFT' ? JSON.stringify(record) : '']);
  return festiveBuildFileResponse_(file, number || record.contractNumber || '');
}

function getFestiveDocumentFile(token, fileId) {
  try {
    var actor = purchaseRequireActor_(token);
    var row = festiveDocumentRows_().find(function(item) { return String(item[0]) === String(fileId); });
    if (!row) throw new Error('Không tìm thấy chứng từ.');
    var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, row[5]);
    if (warehouse.code !== row[5]) throw new Error('FORBIDDEN: Không có quyền truy cập kho.');
    var file = DriveApp.getFileById(row[0]);
    if (file.isTrashed()) throw new Error('Tệp đã được đưa vào thùng rác.');
    return festiveBuildFileResponse_(file, row[6] || row[4] || '');
  } catch (error) { return { success: false, message: String(error.message || error) }; }
}

const FESTIVE_CONTRACT_HEADERS_ = [
  'ContractId', 'ContractNumber', 'ContractDate', 'FestiveWarehouse', 'SourceOrderNumber',
  'Customer', 'Phone', 'TaxCode', 'Email', 'Address',
  'PartyAName', 'PartyARepresentative', 'PartyAPosition', 'PartyAAddress',
  'PartyBName', 'PartyBRepresentative', 'PartyBPosition', 'PartyBAddress',
  'OrderGrossAmount', 'OrderDiscountAmount', 'ContractAmount', 'AdvancePercent',
  'AdvanceAmount', 'BalanceAmount', 'PenaltyPercent', 'TermsJson', 'Status',
  'CreatedBy', 'CreatedAt', 'UpdatedAt', 'WordFileId', 'PdfFileId'
];
const FESTIVE_CONTRACT_APPENDIX_HEADERS_ = [
  'AppendixId', 'AppendixNumber', 'ContractId', 'FestiveWarehouse', 'AppendixDate',
  'RevisedAmount', 'TermsJson', 'CreatedBy', 'CreatedAt', 'UpdatedAt', 'WordFileId', 'PdfFileId'
];

function festiveContractEnsureSheet_(name, headers) {
  var spreadsheet = getPurchaseSpreadsheet_();
  var sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#5b21b6').setFontColor('white');
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    return sheet;
  }
  var actual = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  if (actual.every(function(value) { return !String(value || '').trim(); })) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#5b21b6').setFontColor('white');
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
    return sheet;
  }
  var mismatch = false;
  for (var i = 0; i < headers.length; i++) {
    if (String(actual[i] || '').trim() !== headers[i]) {
      mismatch = true;
      break;
    }
  }
  if (mismatch) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#5b21b6').setFontColor('white');
    if (typeof sheet.setFrozenRows === 'function') sheet.setFrozenRows(1);
  }
  return sheet;
}

function festiveContractAmountToWords_(value, language) {
  var amount = Math.round(Number(value));
  if (!isFinite(amount) || amount < 0 || amount > 999999999999999) {
    throw new Error('VALIDATION: Số tiền phải từ 0 đến 999.999.999.999.999 VNĐ.');
  }
  if (amount === 0) return language === 'en' ? 'Zero dong' : 'Không đồng';

  var onesEn = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  var teensEn = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  var tensEn = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  var onesVi = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  var unitsEn = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  var unitsVi = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ'];
  var groups = [];
  var remaining = amount;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  function readThreeEnglish(number) {
    var words = [];
    var hundred = Math.floor(number / 100);
    var rest = number % 100;
    if (hundred) words.push(onesEn[hundred] + ' Hundred');
    if (rest >= 20) {
      words.push(tensEn[Math.floor(rest / 10)] + (rest % 10 ? ' ' + onesEn[rest % 10] : ''));
    } else if (rest >= 10) {
      words.push(teensEn[rest - 10]);
    } else if (rest) {
      words.push(onesEn[rest]);
    }
    return words.join(' ');
  }

  function readThreeVietnamese(number, full) {
    var hundred = Math.floor(number / 100);
    var ten = Math.floor((number % 100) / 10);
    var one = number % 10;
    var words = [];
    if (hundred || full) words.push(onesVi[hundred] + ' trăm');
    if (ten > 1) {
      words.push(onesVi[ten] + ' mươi');
      if (one === 1) words.push('mốt');
      else if (one === 5) words.push('lăm');
      else if (one) words.push(onesVi[one]);
    } else if (ten === 1) {
      words.push('mười');
      if (one === 5) words.push('lăm');
      else if (one) words.push(onesVi[one]);
    } else if (one) {
      if (hundred || full) words.push('lẻ');
      words.push(onesVi[one]);
    }
    return words.join(' ');
  }

  var parts = [];
  for (var groupIndex = groups.length - 1; groupIndex >= 0; groupIndex--) {
    if (!groups[groupIndex]) continue;
    if (language === 'en') {
      parts.push(readThreeEnglish(groups[groupIndex]) + (unitsEn[groupIndex] ? ' ' + unitsEn[groupIndex] : ''));
    } else {
      var isPartialGroup = groupIndex < groups.length - 1 && groups[groupIndex] < 100;
      parts.push(readThreeVietnamese(groups[groupIndex], isPartialGroup) + (unitsVi[groupIndex] ? ' ' + unitsVi[groupIndex] : ''));
    }
  }
  return language === 'en' ? parts.join(' ') + ' dong' : parts.join(' ').replace(/^./, function(letter) { return letter.toUpperCase(); }) + ' đồng';
}

function festiveContractPercent_(value, label) {
  var percent = Number(value);
  if (!isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error('VALIDATION: ' + label + ' phải nằm trong khoảng 0–100%.');
  }
  return percent;
}

function festiveContractNormalizeTerms_(terms) {
  if (!Array.isArray(terms)) throw new Error('VALIDATION: Điều khoản hợp đồng không hợp lệ.');
  return terms.map(function(term) {
    var normalized = {
      titleVi: String(term && term.titleVi || '').trim(),
      titleEn: String(term && term.titleEn || '').trim(),
      textVi: String(term && term.textVi || '').trim(),
      textEn: String(term && term.textEn || '').trim()
    };
    if (!normalized.textVi && !normalized.textEn) {
      throw new Error('VALIDATION: Mỗi điều khoản cần có nội dung tiếng Việt hoặc tiếng Anh.');
    }
    return normalized;
  });
}

function festiveFormatIsoDate_(value) {
  if (value === null || value === undefined || value === '') return '';
  function formatLocalDateObj(d) {
    if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
      var formatted = String(Utilities.formatDate(d, getSystemTimeZone_(), 'yyyy-MM-dd') || '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
    }
    var yyyy = d.getFullYear();
    var mm = String(d.getMonth() + 1);
    if (mm.length < 2) mm = '0' + mm;
    var dd = String(d.getDate());
    if (dd.length < 2) dd = '0' + dd;
    return yyyy + '-' + mm + '-' + dd;
  }
  if (value instanceof Date || Object.prototype.toString.call(value) === '[object Date]') {
    return !isNaN(value.getTime()) ? formatLocalDateObj(value) : '';
  }
  var str = String(value).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return formatLocalDateObj(parsed);
  }
  return str;
}

function festiveNormalizeContractStatus_(status, fallback) {
  var allowed = ['DRAFT', 'PENDING', 'ACTIVE', 'DELIVERING', 'COMPLETED', 'LIQUIDATED'];
  var fb = String(fallback || 'ACTIVE').trim().toUpperCase();
  if (allowed.indexOf(fb) === -1) fb = 'ACTIVE';
  var norm = String(status || '').trim().toUpperCase();
  if (!norm || norm === 'SAVED') return fb;
  if (allowed.indexOf(norm) !== -1) return norm;
  return fb;
}

function festiveDeliveryItems_(text) {
  if (!String(text || '').trim()) return [];
  return String(text).trim().split(/\r?\n/).filter(function(line) { return line.trim(); }).map(function(line, index) {
    var fields = line.split(/[|\t]/).map(function(field) { return field.trim(); });
    var qty = Number(fields[3]), price = Number(fields[4]);
    if (fields.length !== 5 || !fields[0] || !fields[1] || !fields[2] ||
        !/^\d+(\.\d+)?$/.test(fields[3]) || !(qty > 0) || !/^\d+$/.test(fields[4]) || !isFinite(qty * price)) {
      throw new Error('Hàng giao dòng ' + (index + 1) + ': nhập Mã | Tên | ĐVT | SL dương | Đơn giá nguyên, không phân cách hàng nghìn.');
    }
    return { code: fields[0], name: fields[1], unit: fields[2], qty: qty, price: price };
  });
}

function festiveContractRead_(row) {
  var storedTerms;
  var terms;
  try {
    storedTerms = JSON.parse(String(row[25] || '[]'));
    terms = Array.isArray(storedTerms) ? storedTerms : storedTerms.terms;
    if (!Array.isArray(terms)) terms = [];
  } catch (error) {
    throw new Error('DATA_INVALID: Điều khoản của hợp đồng ' + String(row[1] || '') + ' không đọc được.');
  }
  var partyAExtras = Array.isArray(storedTerms) ? {} : storedTerms.partyA || {};
  var partyBExtras = Array.isArray(storedTerms) ? {} : storedTerms.partyB || {};
  var normalizedStatus = festiveNormalizeContractStatus_(row[26], storedTerms.contractStatus || 'ACTIVE');
  var normalizedContractStatus = festiveNormalizeContractStatus_(storedTerms.contractStatus || row[26], 'ACTIVE');
  return {
    contractId: String(row[0] || ''),
    contractNumber: String(row[1] || ''),
    contractDate: festiveFormatIsoDate_(row[2]),
    festiveWarehouse: String(row[3] || ''),
    sourceOrderNumber: String(row[4] || ''),
    customer: String(row[5] || ''),
    phone: String(row[6] || ''),
    taxCode: String(row[7] || ''),
    email: String(row[8] || ''),
    address: String(row[9] || ''),
    partyA: {
      name: String(row[10] || ''), representative: String(row[11] || ''), position: String(row[12] || ''), address: String(row[13] || ''),
      phone: String(partyAExtras.phone || ''), email: String(partyAExtras.email || ''), website: String(partyAExtras.website || ''),
      nameEn: String(partyAExtras.nameEn || ''),
      taxCode: String(partyAExtras.taxCode || ''), authorization: String(partyAExtras.authorization || ''),
      bankAccountHolder: String(partyAExtras.bankAccountHolder || ''), bankName: String(partyAExtras.bankName || ''),
      bankAccountNumber: String(partyAExtras.bankAccountNumber || '')
    },
    partyB: {
      name: String(row[14] || ''), representative: String(row[15] || ''), position: String(row[16] || ''), address: String(row[17] || ''),
      bankAccount: String(partyBExtras.bankAccount || ''),
      authorization: String(partyBExtras.authorization || ''),
      nameEn: String(partyBExtras.nameEn || ''),
      taxCode: String(partyBExtras.taxCode || row[7] || ''), buyerName: String(partyBExtras.buyerName || '')
    },
    orderGrossAmount: row[18] === '' ? null : Number(row[18]),
    orderDiscountAmount: row[19] === '' ? null : Number(row[19]),
    contractAmount: Number(row[20]) || 0,
    advancePercent: Number(row[21]) || 0,
    advanceAmount: Number(row[22]) || 0,
    balanceAmount: Number(row[23]) || 0,
    penaltyPercent: Number(row[24]) || 0,
    contractTitle: String(storedTerms.contractTitle || ''), validUntil: String(storedTerms.validUntil || ''),
    paymentNotes: String(storedTerms.paymentNotes || ''), termDays: String(storedTerms.termDays || ''), contractStatus: normalizedContractStatus,
    templateVersion: String(storedTerms.templateVersion || ''),
    terms: terms,
    deliveryItems: storedTerms.deliveryItems || [],
    status: normalizedStatus,
    createdBy: String(row[27] || ''),
    createdAt: String(row[28] || ''),
    updatedAt: String(row[29] || ''),
    wordFileId: String(row[30] || ''),
    pdfFileId: String(row[31] || '')
  };
}

function festiveContractResolveAuthorizedOrder_(actor, orderNumber, warehouseCode) {
  var sheet = getFestiveOrdersSheet_();
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() !== orderNumber) continue;
    var actualWarehouse = String(rows[i][4] || '').trim().toUpperCase();
    if (!actualWarehouse || actualWarehouse === 'ALL') {
      throw new Error('VALIDATION: Đơn hàng chưa được gán vào một kho Festive cụ thể.');
    }
    var authorizedWarehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, actualWarehouse);
    if (warehouseCode && String(warehouseCode).trim().toUpperCase() !== authorizedWarehouse.code) {
      throw new Error('FORBIDDEN: Đơn hàng không thuộc kho Festive đã chọn.');
    }
    return { sheet: sheet, row: rows[i], rowNumber: i + 1, warehouse: authorizedWarehouse };
  }
  throw new Error('NOT_FOUND: Không tìm thấy đơn hàng ' + orderNumber + '.');
}

const FESTIVE_HANOI_SHARED_PARTY_A_ = {
  taxCode: '0311187079',
  name: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
  nameEn: 'GOURMET DISTRIBUTION COMPANY LIMITED',
  representative: 'NGUYỄN SƠN BÌNH',
  position: 'QUẢN LÝ VẬN HÀNH',
  authorization: '1811/AGM-UQ ngày 18/11/2026',
  address: '41 Thảo Điền, Phường An Khánh, Thành phố Hồ Chí Minh, Việt Nam',
  bankAccountHolder: 'CÔNG TY TNHH PHÂN PHỐI SÀNH ĐIỆU',
  bankName: 'Ngân hàng TMCP Ngoại Thương Việt Nam',
  bankAccountNumber: '0071000912731'
};

function festiveIsHanoiWarehouse_(code, name) {
  var combined = (String(code || '') + ' ' + String(name || '')).toUpperCase();
  if (!combined.trim()) return false;
  if (/SGN|HCM|SAIGON|SÀI GÒN|ESTELLA|THẢO ĐIỀN|THAO DIEN|\bPMH\b/.test(combined)) {
    return false;
  }
  return /(^|[^A-Z0-9])(HN|HAN|HANOI|HÀ NỘI)/.test(combined) ||
    combined.indexOf('HANOI') >= 0 ||
    combined.indexOf('HÀ NỘI') >= 0;
}

function getFestiveContractWarehouses(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var warehouses = warehouseFestiveMappings_().filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    }).map(function(item) {
      return {
        code: item.code,
        name: item.name,
        branchCode: item.branch,
        isHanoi: festiveIsHanoiWarehouse_(item.code, item.name)
      };
    });
    return { success: true, warehouses: warehouses };
  } catch (error) {
    Logger.log('getFestiveContractWarehouses error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function getFestiveContracts(token, festiveWarehouse) {
  try {
    var actor = purchaseRequireActor_(token);
    var authorized = warehouseFestiveMappings_().filter(function(item) {
      return purchaseBranchAllowed_(actor, item.branch);
    });
    var requested = String(festiveWarehouse || '').trim().toUpperCase();
    if (requested && requested !== 'ALL') {
      warehouseResolveAuthorizedFestiveWarehouse_(actor, requested);
      authorized = authorized.filter(function(item) { return item.code === requested; });
    }
    var allowedCodes = authorized.map(function(item) { return item.code; });
    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var contracts = [];
    for (var i = 1; i < rows.length; i++) {
      if (allowedCodes.indexOf(String(rows[i][3] || '').trim().toUpperCase()) === -1) continue;
      contracts.push(festiveContractRead_(rows[i]));
    }
    var appendices = [];
    var appendicesByContract = {};
    try {
      var appSheet = festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
      var appRows = appSheet.getDataRange().getValues();
      for (var ai = 1; ai < appRows.length; ai++) {
        var appWh = String(appRows[ai][3] || '').trim().toUpperCase();
        if (allowedCodes.indexOf(appWh) === -1) continue;
        var parsedApp = festiveContractAppendixRead_(appRows[ai]);
        appendices.push(parsedApp);
        if (!appendicesByContract[parsedApp.contractId]) {
          appendicesByContract[parsedApp.contractId] = [];
        }
        appendicesByContract[parsedApp.contractId].push(parsedApp);
      }
    } catch (eApps) {
      Logger.log('getFestiveContracts appendices load note: ' + eApps);
    }
    contracts.forEach(function(contract) {
      var list = appendicesByContract[String(contract.contractId || '').trim()] || [];
      contract.appendices = list;
      contract.appendixCount = list.length;
    });
    var documents = festiveDocumentRows_().filter(function(row) {
      return allowedCodes.indexOf(String(row[5] || '').trim().toUpperCase()) >= 0;
    }).reverse().map(function(row) {
      return {
        fileId: String(row[0] || ''),
        format: String(row[1] || ''),
        kind: String(row[2] || ''),
        contractId: String(row[3] || ''),
        contractNumber: String(row[4] || ''),
        documentNumber: String(row[6] || ''),
        amount: Number(row[7]) || 0,
        transferNote: String(row[8] || ''),
        createdAt: String(row[9] || ''),
        createdBy: String(row[10] || '')
      };
    });
    return {
      success: true,
      contracts: contracts,
      appendices: appendices,
      documents: documents,
      warehouses: authorized.map(function(item) {
        return {
          code: item.code,
          name: item.name,
          isHanoi: festiveIsHanoiWarehouse_(item.code, item.name)
        };
      })
    };
  } catch (error) {
    Logger.log('getFestiveContracts error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function saveFestiveContract(token, payload) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    lock.waitLock(10000);
    acquired = true;
    if (!payload) {
      throw new Error('VALIDATION: Thiếu dữ liệu hợp đồng.');
    }
    var contractNumber = String(payload.contractNumber || payload.contractNo || '').trim();
    if (!contractNumber) {
      contractNumber = 'HD-HAMPER-' + Utilities.formatDate(new Date(), getSystemTimeZone_(), 'yyyyMMdd-HHmmss');
    }
    var contractDate = String(payload.contractDate || payload.signDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(contractDate) || isNaN(new Date(contractDate + 'T00:00:00').getTime())) {
      contractDate = Utilities.formatDate(new Date(), getSystemTimeZone_(), 'yyyy-MM-dd');
    }
    var warehouse;
    var orderRef = null;
    var grossAmount = null;
    var discountAmount = null;
    var pendingOrderAmountUpdate = null;
    var contractAmount;
    var sourceOrderNumber = String(payload.sourceOrderNumber || '').trim();
    if (sourceOrderNumber) {
      orderRef = festiveContractResolveAuthorizedOrder_(actor, sourceOrderNumber, payload.festiveWarehouse);
      var storedGross = orderRef.row[15];
      var storedDiscount = orderRef.row[16];
      if (storedGross === '' || storedGross === undefined) {
        grossAmount = Number(payload.orderGrossAmount || payload.contractAmount);
        discountAmount = Number(payload.orderDiscountAmount) || 0;
        if (!isFinite(grossAmount) || grossAmount <= 0 || !isFinite(discountAmount) || discountAmount < 0 || discountAmount > grossAmount) {
          throw new Error('VALIDATION: Đơn cũ chưa có tổng tiền hợp lệ. Hãy nhập tổng tiền và chiết khấu trước khi tạo hợp đồng.');
        }
        pendingOrderAmountUpdate = [grossAmount, discountAmount];
      } else {
        grossAmount = Number(storedGross);
        discountAmount = Number(storedDiscount) || 0;
        if (!isFinite(grossAmount) || grossAmount <= 0 || discountAmount < 0 || discountAmount > grossAmount) {
          throw new Error('DATA_INVALID: Tổng tiền hoặc chiết khấu của đơn hàng không hợp lệ.');
        }
      }
      contractAmount = grossAmount - discountAmount;
      warehouse = orderRef.warehouse;
    } else {
      warehouse = warehouseResolveAuthorizedFestiveWarehouse_(actor, payload.festiveWarehouse);
      contractAmount = Number(payload.contractAmount || payload.contractValue || payload.value);
    }
    if (!isFinite(contractAmount) || contractAmount <= 0) {
      throw new Error('VALIDATION: Giá trị hợp đồng phải lớn hơn 0.');
    }
    var advancePercent = 50;
    if (payload.advancePercent !== undefined && payload.advancePercent !== '' && payload.advancePercent !== null) {
      advancePercent = festiveContractPercent_(payload.advancePercent, 'Tỷ lệ thanh toán');
    }
    var penaltyPercent = 8;
    if (payload.penaltyPercent !== undefined && payload.penaltyPercent !== '' && payload.penaltyPercent !== null) {
      penaltyPercent = festiveContractPercent_(payload.penaltyPercent, 'Tỷ lệ phạt vi phạm');
    }
    var advanceAmount = payload.advanceAmount !== undefined && Number(payload.advanceAmount) > 0
      ? Math.round(Number(payload.advanceAmount))
      : Math.round(contractAmount * advancePercent / 100);
    var balanceAmount = contractAmount - advanceAmount;

    var sysCfg = {};
    try {
      var sysSs = getPurchaseSpreadsheet_();
      if (sysSs && sysSs.getSheetByName(SYSTEM_CONFIG_SHEET) && typeof getSystemConfig === 'function') {
        sysCfg = getSystemConfig() || {};
      }
    } catch (eCfg) {}
    var defaultPartyA = {
      name: String(sysCfg.companyName || ''),
      representative: String(sysCfg.legalRep || ''),
      position: String(sysCfg.repTitle || ''),
      address: String(sysCfg.address || ''),
      taxCode: String(sysCfg.taxCode || sysCfg.mst || ''),
      authorization: String(sysCfg.authorizationText || ''), nameEn: String(sysCfg.englishName || ''),
      phone: String(sysCfg.phone || sysCfg.hotline || ''), email: String(sysCfg.email || ''), website: String(sysCfg.website || ''),
      bankAccountHolder: String(sysCfg.accountHolder || sysCfg.companyName || ''),
      bankName: String(sysCfg.bankName || ''),
      bankAccountNumber: String(sysCfg.bankAccount || '')
    };
    if (warehouse && festiveIsHanoiWarehouse_(warehouse.code, warehouse.name)) {
      defaultPartyA = Object.assign({}, defaultPartyA, FESTIVE_HANOI_SHARED_PARTY_A_);
    }
    var partyA = Object.assign({}, defaultPartyA);
    if (payload.partyA && typeof payload.partyA === 'object') {
      Object.keys(payload.partyA).forEach(function(k) {
        var v = payload.partyA[k];
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          partyA[k] = v;
        }
      });
    }
    var partyB = payload.partyB || {};
    var customer = String(payload.customer || partyB.name || (orderRef && orderRef.row[2]) || '').trim();
    if (!customer) throw new Error('VALIDATION: Vui lòng nhập hoặc chọn tên khách hàng Bên B.');

    partyB.name = customer;
    partyB.representative = String(partyB.representative || payload.legalRep || (payload.templateVersion ? '' : customer)).trim();
    partyB.position = String(partyB.position || (payload.templateVersion ? '' : 'Đại diện theo pháp luật')).trim();
    partyB.address = String(partyB.address || payload.address || (payload.templateVersion ? '' : 'Việt Nam')).trim();
    partyB.taxCode = String(partyB.taxCode || payload.taxCode || '').trim();
    partyB.buyerName = String(partyB.buyerName || '').trim();

    var editContractId = String(payload.contractId || '').trim();
    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var existingRowIndex = -1;
    var existingRow = null;
    if (editContractId) {
      for (var ei = 1; ei < rows.length; ei++) {
        if (String(rows[ei][0] || '') === editContractId) {
          existingRowIndex = ei + 1;
          existingRow = rows[ei];
          break;
        }
      }
      if (!existingRow) {
        throw new Error('NOT_FOUND: Không tìm thấy hợp đồng cần cập nhật.');
      }
      warehouseResolveAuthorizedFestiveWarehouse_(actor, existingRow[3]);
    }

    var terms = festiveContractNormalizeTerms_(payload.terms || []);
    var normalizedStatus = festiveNormalizeContractStatus_(payload.contractStatus || payload.status, 'ACTIVE');
    var partyDetails = {
      deliveryItems: existingRow && payload.deliveryItemsText === undefined
        ? festiveContractRead_(existingRow).deliveryItems : festiveDeliveryItems_(payload.deliveryItemsText),
      contractTitle: String(payload.contractTitle || ''), validUntil: String(payload.validUntil || ''),
      paymentNotes: String(payload.paymentNotes || ''), termDays: String(payload.termDays || ''), contractStatus: normalizedStatus,
      templateVersion: String(payload.templateVersion || ''),
      terms: terms,
      partyA: {
        phone: String(partyA.phone || ''), email: String(partyA.email || ''), website: String(partyA.website || ''),
        nameEn: String(partyA.nameEn || '').trim(),
        taxCode: String(partyA.taxCode || '').trim(),
        authorization: String(partyA.authorization || '').trim(),
        bankAccountHolder: String(partyA.bankAccountHolder || '').trim(),
        bankName: String(partyA.bankName || '').trim(),
        bankAccountNumber: String(partyA.bankAccountNumber || '').trim()
      },
      partyB: {
        authorization: String(partyB.authorization || ''),
        nameEn: String(partyB.nameEn || '').trim(),
        taxCode: partyB.taxCode,
        bankAccount: String(partyB.bankAccount || payload.bankAccount || '').trim(),
        buyerName: partyB.buyerName
      }
    };

    for (var i = 1; i < rows.length; i++) {
      if (editContractId && String(rows[i][0] || '') === editContractId) continue;
      if (String(rows[i][1] || '').trim().toLowerCase() === contractNumber.toLowerCase() &&
          String(rows[i][3] || '').trim().toUpperCase() === warehouse.code) {
        throw new Error('DUPLICATE: Số hợp đồng đã tồn tại trong kho ' + warehouse.code + '.');
      }
    }
    if (pendingOrderAmountUpdate) {
      orderRef.sheet.getRange(orderRef.rowNumber, 16, 1, 2).setValues([pendingOrderAmountUpdate]);
    }
    var contractId = editContractId || Utilities.getUuid();
    var now = formatIsoUtc_(new Date());
    var createdBy = existingRow ? String(existingRow[27] || actor.username || '') : String(actor.username || '');
    var createdAt = existingRow ? String(existingRow[28] || now) : now;
    var rowValues = [
      contractId, contractNumber, contractDate, warehouse.code, sourceOrderNumber,
      customer, String(payload.phone || (orderRef && orderRef.row[3]) || '').trim(),
      partyB.taxCode,
      String(payload.email || (orderRef && orderRef.row[13]) || '').trim(),
      partyB.address,
      String(partyA.name).trim(), String(partyA.representative).trim(), String(partyA.position).trim(), String(partyA.address).trim(),
      partyB.name, partyB.representative, partyB.position, partyB.address,
      grossAmount === null ? '' : grossAmount, discountAmount === null ? '' : discountAmount,
      contractAmount, advancePercent, advanceAmount, balanceAmount, penaltyPercent,
      JSON.stringify(partyDetails), normalizedStatus, createdBy, createdAt, now, '', ''
    ];
    if (existingRowIndex > 1) {
      sheet.getRange(existingRowIndex, 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      sheet.appendRow(rowValues);
    }
    SpreadsheetApp.flush();
    return { success: true, contract: festiveContractRead_(rowValues) };
  } catch (error) {
    Logger.log('saveFestiveContract error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function updateFestiveContract(token, contractId, payload) {
  var merged = Object.assign({}, payload || {}, { contractId: String(contractId || '').trim() });
  return saveFestiveContract(token, merged);
}

function getFestiveContract(token, contractId) {
  try {
    var actor = purchaseRequireActor_(token);
    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || '') !== String(contractId || '')) continue;
      warehouseResolveAuthorizedFestiveWarehouse_(actor, rows[i][3]);
      return { success: true, contract: festiveContractRead_(rows[i]) };
    }
    throw new Error('NOT_FOUND: Không tìm thấy hợp đồng.');
  } catch (error) {
    Logger.log('getFestiveContract error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function deleteFestiveContract(token, contractId) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var cleanId = String(contractId || '').trim();
    if (!cleanId) {
      throw new Error('VALIDATION: Thiếu mã định danh hợp đồng để xóa.');
    }
    lock.waitLock(10000);
    acquired = true;

    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var targetRow = null;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || '') === cleanId) {
        if (targetRow) throw new Error('Trùng ID nội bộ. Không thể xác định bản cần xóa.');
        targetRowIndex = i + 1;
        targetRow = rows[i];
      }
    }
    if (!targetRow) {
      throw new Error('NOT_FOUND: Không tìm thấy hợp đồng để xóa.');
    }
    warehouseResolveAuthorizedFestiveWarehouse_(actor, targetRow[3]);
    var deletedContractNumber = String(targetRow[1] || cleanId);

    [targetRow[30], targetRow[31]].forEach(function(fid) {
      if (!fid) return;
      try {
        var f = DriveApp.getFileById(String(fid));
        if (f && typeof f.setTrashed === 'function') f.setTrashed(true);
      } catch (eTrash) {}
    });

    sheet.deleteRow(targetRowIndex);

    var deletedAppendices = 0;
    try {
      var appSheet = getPurchaseSpreadsheet_().getSheetByName(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME);
      if (appSheet && appSheet.getLastRow() > 1) {
        var appRows = appSheet.getDataRange().getValues();
        for (var k = appRows.length - 1; k >= 1; k--) {
          if (String(appRows[k][2] || '') === cleanId) {
            [appRows[k][10], appRows[k][11]].forEach(function(afid) {
              if (!afid) return;
              try {
                var af = DriveApp.getFileById(String(afid));
                if (af && typeof af.setTrashed === 'function') af.setTrashed(true);
              } catch (eAppTrash) {}
            });
            appSheet.deleteRow(k + 1);
            deletedAppendices++;
          }
        }
      }
    } catch (eApp) {
      Logger.log('deleteFestiveContract appendix cascade error: ' + eApp);
    }

    try {
      var docSheet = getPurchaseSpreadsheet_().getSheetByName(FESTIVE_DOCUMENTS_SHEET_);
      if (docSheet && docSheet.getLastRow() > 1) {
        var docRows = docSheet.getDataRange().getValues();
        for (var d = docRows.length - 1; d >= 1; d--) {
          if (String(docRows[d][3] || '') === cleanId) {
            var dfid = String(docRows[d][0] || '');
            if (dfid) {
              try {
                var df = DriveApp.getFileById(dfid);
                if (df && typeof df.setTrashed === 'function') df.setTrashed(true);
              } catch (eDocTrash) {}
            }
            docSheet.deleteRow(d + 1);
          }
        }
      }
    } catch (eDocs) {
      Logger.log('deleteFestiveContract documents cascade error: ' + eDocs);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      contractId: cleanId,
      contractNumber: deletedContractNumber,
      deletedAppendices: deletedAppendices,
      message: 'Đã xóa hợp đồng ' + deletedContractNumber + ' thành công.'
    };
  } catch (error) {
    Logger.log('deleteFestiveContract error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function saveFestiveContractAppendix(token, payload) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    lock.waitLock(10000);
    acquired = true;
    var editId = String((payload && payload.appendixId) || '').trim();
    if (!payload || !String(payload.appendixNumber || '').trim() || (!editId && !String(payload.contractId || '').trim())) {
      throw new Error('VALIDATION: Cần chọn hợp đồng gốc và nhập số phụ lục.');
    }
    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var existingRow = null;
    if (editId) {
      for (var ei = 1; ei < rows.length; ei++) {
        if (String(rows[ei][0] || '').trim() === editId) {
          targetRowIndex = ei + 1;
          existingRow = rows[ei];
          break;
        }
      }
      if (!existingRow) {
        throw new Error('NOT_FOUND: Không tìm thấy phụ lục hợp đồng để cập nhật.');
      }
      warehouseResolveAuthorizedFestiveWarehouse_(actor, existingRow[3]);
    }
    var contractId = existingRow ? existingRow[2] : payload.contractId;
    var contractResult = getFestiveContract(token, contractId);
    if (!contractResult.success) throw new Error(contractResult.message);
    var contract = contractResult.contract;
    var appendixDate = festiveFormatIsoDate_(payload.appendixDate);
    if (!appendixDate || !/^\d{4}-\d{2}-\d{2}$/.test(appendixDate) || isNaN(new Date(appendixDate + 'T00:00:00').getTime())) {
      appendixDate = Utilities.formatDate(new Date(), getSystemTimeZone_(), 'yyyy-MM-dd');
    }
    var rawRev = payload.revisedAmount;
    var parsedRev = (rawRev === '' || rawRev === null || rawRev === undefined || Number(rawRev) === 0)
      ? contract.contractAmount
      : Number(rawRev);
    var revisedAmount = parsedRev;
    if (!isFinite(revisedAmount) || revisedAmount <= 0) throw new Error('VALIDATION: Giá trị hợp đồng điều chỉnh phải lớn hơn 0.');
    var terms = festiveContractNormalizeTerms_(payload.terms || []);
    var cleanNumber = String(payload.appendixNumber).trim();
    var deliveryItems = existingRow && payload.deliveryItemsText === undefined
      ? festiveContractAppendixRead_(existingRow).deliveryItems : festiveDeliveryItems_(payload.deliveryItemsText);
    var termsJson = JSON.stringify(deliveryItems.length ? { terms: terms, deliveryItems: deliveryItems } : terms);
    for (var i = 1; i < rows.length; i++) {
      if (editId && String(rows[i][0] || '').trim() === editId) continue;
      if (String(rows[i][1] || '').trim().toLowerCase() === cleanNumber.toLowerCase() &&
          String(rows[i][3] || '').trim().toUpperCase() === contract.festiveWarehouse) {
        throw new Error('DUPLICATE: Số phụ lục đã tồn tại trong kho.');
      }
    }
    var now = formatIsoUtc_(new Date());
    if (existingRow) {
      [existingRow[10], existingRow[11]].forEach(function(fid) {
        if (!fid) return;
        try {
          var f = DriveApp.getFileById(String(fid));
          if (f && typeof f.setTrashed === 'function') f.setTrashed(true);
        } catch (eTrash) {}
      });
      var updatedRow = [
        editId,
        cleanNumber,
        contract.contractId,
        contract.festiveWarehouse,
        appendixDate,
        revisedAmount,
        termsJson,
        String(existingRow[7] || actor.username || ''),
        existingRow[8] || now,
        now,
        '',
        ''
      ];
      sheet.getRange(targetRowIndex, 1, 1, FESTIVE_CONTRACT_APPENDIX_HEADERS_.length).setValues([updatedRow]);
      SpreadsheetApp.flush();
      return { success: true, updated: true, appendix: festiveContractAppendixRead_(updatedRow), contract: contract };
    }
    var row = [
      Utilities.getUuid(), cleanNumber, contract.contractId, contract.festiveWarehouse,
      appendixDate, revisedAmount, termsJson, String(actor.username || ''), now, now, '', ''
    ];
    sheet.appendRow(row);
    SpreadsheetApp.flush();
    return { success: true, updated: false, appendix: festiveContractAppendixRead_(row), contract: contract };
  } catch (error) {
    Logger.log('saveFestiveContractAppendix error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function updateFestiveContractAppendix(token, appendixId, payload) {
  var cleanId = String(appendixId || '').trim();
  if (!cleanId) {
    return { success: false, message: 'VALIDATION: Thiếu mã định danh phụ lục để cập nhật.' };
  }
  return saveFestiveContractAppendix(token, Object.assign({}, payload || {}, { appendixId: cleanId }));
}

function deleteFestiveContractAppendix(token, appendixId) {
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var cleanId = String(appendixId || '').trim();
    if (!cleanId) {
      throw new Error('VALIDATION: Thiếu mã định danh phụ lục hợp đồng để xóa.');
    }
    lock.waitLock(10000);
    acquired = true;

    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var targetRowIndex = -1;
    var targetRow = null;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim() === cleanId) {
        targetRowIndex = i + 1;
        targetRow = rows[i];
        break;
      }
    }
    if (!targetRow) {
      throw new Error('NOT_FOUND: Không tìm thấy phụ lục hợp đồng để xóa.');
    }
    warehouseResolveAuthorizedFestiveWarehouse_(actor, targetRow[3]);
    var deletedAppendixNumber = String(targetRow[1] || cleanId).trim();
    var parentContractId = String(targetRow[2] || '').trim();

    [targetRow[10], targetRow[11]].forEach(function(fid) {
      if (!fid) return;
      try {
        var f = DriveApp.getFileById(String(fid));
        if (f && typeof f.setTrashed === 'function') f.setTrashed(true);
      } catch (eTrash) {}
    });

    sheet.deleteRow(targetRowIndex);

    try {
      var docSheet = getPurchaseSpreadsheet_().getSheetByName(FESTIVE_DOCUMENTS_SHEET_);
      if (docSheet && docSheet.getLastRow() > 1) {
        var docRows = docSheet.getDataRange().getValues();
        for (var d = docRows.length - 1; d >= 1; d--) {
          if (String(docRows[d][2] || '').trim().toUpperCase() === 'APPENDIX' &&
              String(docRows[d][3] || '').trim() === parentContractId &&
              String(docRows[d][6] || '').trim() === deletedAppendixNumber) {
            var dfid = String(docRows[d][0] || '');
            if (dfid) {
              try {
                var df = DriveApp.getFileById(dfid);
                if (df && typeof df.setTrashed === 'function') df.setTrashed(true);
              } catch (eDocTrash) {}
            }
            docSheet.deleteRow(d + 1);
          }
        }
      }
    } catch (eDocs) {
      Logger.log('deleteFestiveContractAppendix documents cleanup error: ' + eDocs);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      appendixId: cleanId,
      contractId: parentContractId,
      appendixNumber: deletedAppendixNumber,
      message: 'Đã xóa phụ lục ' + deletedAppendixNumber + ' thành công.'
    };
  } catch (error) {
    Logger.log('deleteFestiveContractAppendix error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (acquired) lock.releaseLock();
  }
}

function festiveContractAppendixRead_(row) {
  var terms = [];
  try {
    var parsedTerms = JSON.parse(String(row[6] || '[]'));
    if (Array.isArray(parsedTerms)) terms = parsedTerms;
    else if (parsedTerms && Array.isArray(parsedTerms.terms)) terms = parsedTerms.terms;
  } catch (error) {
    terms = [];
  }
  return {
    appendixId: String(row[0] || '').trim(),
    appendixNumber: String(row[1] || '').trim(),
    contractId: String(row[2] || '').trim(),
    festiveWarehouse: String(row[3] || '').trim().toUpperCase(),
    appendixDate: festiveFormatIsoDate_(row[4]),
    revisedAmount: Number(row[5]) || 0,
    deliveryItems: parsedTerms && parsedTerms.deliveryItems || [],
    terms: terms,
    createdBy: String(row[7] || ''),
    createdAt: String(row[8] || ''),
    wordFileId: String(row[10] || ''),
    pdfFileId: String(row[11] || '')
  };
}

function getFestiveContractAppendices(token, contractId) {
  try {
    var actor = purchaseRequireActor_(token);
    var targetId = String(contractId || '').trim();
    var contractResult = getFestiveContract(token, targetId);
    if (!contractResult.success) throw new Error(contractResult.message);
    var warehouseCode = contractResult.contract.festiveWarehouse;
    warehouseResolveAuthorizedFestiveWarehouse_(actor, warehouseCode);
    var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
    var rows = sheet.getDataRange().getValues();
    var appendices = [];
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][2] || '').trim() === targetId) appendices.push(festiveContractAppendixRead_(rows[i]));
    }
    return { success: true, contract: contractResult.contract, appendices: appendices };
  } catch (error) {
    Logger.log('getFestiveContractAppendices error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function festiveContractBuildDocument_(record, appendix, format, logo, payment, liquidation) {
  if (format !== 'PDF' && format !== 'DOCX') throw new Error('Chỉ hỗ trợ PDF hoặc Word.');
  var title = appendix ? 'Phu luc hop dong ' + appendix.appendixNumber : 'Hop dong mua ban ' + record.contractNumber;
  if (payment) title = 'De nghi thanh toan ' + record.contractNumber;
  if (liquidation) title = 'Bien ban thanh ly ' + record.contractNumber;
  var safeName = title.replace(/[\\/:*?"<>|]/g, '-');
  var document = DocumentApp.create(safeName);
  var body = document.getBody();
  body.clear();
  body.setMarginTop(42).setMarginBottom(42).setMarginLeft(54).setMarginRight(54);

  var H_ALIGN = (typeof DocumentApp !== 'undefined' && DocumentApp.HorizontalAlignment)
    ? DocumentApp.HorizontalAlignment
    : { LEFT: 'LEFT', CENTER: 'CENTER', RIGHT: 'RIGHT', JUSTIFY: 'JUSTIFY' };

  function decodePngLogoBlob_(dataUri) {
    if (!dataUri) return null;
    var imageData = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUri));
    if (!imageData || String(dataUri).length > 1500000) throw new Error('Logo không hợp lệ.');
    return Utilities.newBlob(Utilities.base64Decode(imageData[1]), 'image/png', 'logo.png');
  }

  var NORMAL_HEADING_ = (typeof DocumentApp !== 'undefined' && DocumentApp.ParagraphHeading && DocumentApp.ParagraphHeading.NORMAL) || 'NORMAL';

  function styleParagraph_(p, opts) {
    if (!p || !opts) return p;
    if (opts.heading && typeof p.setHeading === 'function') p.setHeading(opts.heading);
    if (opts.align && typeof p.setAlignment === 'function') p.setAlignment(opts.align);
    if (opts.before !== undefined && typeof p.setSpacingBefore === 'function') p.setSpacingBefore(opts.before);
    if (opts.after !== undefined && typeof p.setSpacingAfter === 'function') p.setSpacingAfter(opts.after);
    if (opts.indentStart !== undefined && typeof p.setIndentStart === 'function') p.setIndentStart(opts.indentStart);
    if (opts.indentFirstLine !== undefined && typeof p.setIndentFirstLine === 'function') p.setIndentFirstLine(opts.indentFirstLine);
    if (opts.lineSpacing !== undefined && typeof p.setLineSpacing === 'function') p.setLineSpacing(opts.lineSpacing);
    if (typeof p.editAsText === 'function') {
      var t = p.editAsText();
      if (t) {
        var defaultBold = opts.bold !== undefined ? Boolean(opts.bold) : Boolean(opts.heading && opts.heading !== NORMAL_HEADING_);
        if (typeof t.setFontFamily === 'function') t.setFontFamily('Times New Roman');
        if (opts.size !== undefined && typeof t.setFontSize === 'function') t.setFontSize(opts.size);
        if (typeof t.setBold === 'function') t.setBold(defaultBold);
        if (typeof t.setItalic === 'function') t.setItalic(Boolean(opts.italic));
        if (typeof t.setUnderline === 'function') t.setUnderline(Boolean(opts.underline));
        if (Array.isArray(opts.runs) && opts.runs.length && typeof t.setBold === 'function') {
          var offset = 0;
          opts.runs.forEach(function(run) {
            var rLen = String(run && run.text || '').length;
            if (rLen > 0) {
              var endIdx = offset + rLen - 1;
              if (run.bold !== undefined) t.setBold(offset, endIdx, Boolean(run.bold));
              if (run.italic !== undefined && typeof t.setItalic === 'function') t.setItalic(offset, endIdx, Boolean(run.italic));
              if (run.underline !== undefined && typeof t.setUnderline === 'function') t.setUnderline(offset, endIdx, Boolean(run.underline));
              if (run.size !== undefined && typeof t.setFontSize === 'function') t.setFontSize(offset, endIdx, run.size);
            }
            offset += rLen;
          });
        }
      }
    }
    return p;
  }

  function addParagraph(text, styleOrOpts) {
    var paragraph = body.appendParagraph(String(text || ''));
    if (typeof styleOrOpts === 'string') {
      if (typeof paragraph.setHeading === 'function') paragraph.setHeading(styleOrOpts);
    } else if (styleOrOpts && typeof styleOrOpts === 'object') {
      styleParagraph_(paragraph, styleOrOpts);
    }
    return paragraph;
  }

  function addRichTable_(rows, opts) {
    var cfg = opts || {};
    var table = body.appendTable(rows.map(function(row) {
      return row.map(function(cell) {
        return cell && typeof cell === 'object' && cell.text !== undefined ? String(cell.text) : String(cell == null ? '' : cell);
      });
    }));
    if (!table) return null;
    if (cfg.borderWidth !== undefined && typeof table.setBorderWidth === 'function') {
      table.setBorderWidth(cfg.borderWidth);
    }
    if (cfg.borderColor && typeof table.setBorderColor === 'function') {
      table.setBorderColor(cfg.borderColor);
    }
    if (cfg.boxOnly && typeof table.setBoxOnly === 'function') {
      table.setBoxOnly(true);
    }
    if (Array.isArray(cfg.colWidths) && typeof table.setColumnWidth === 'function') {
      cfg.colWidths.forEach(function(w, idx) { table.setColumnWidth(idx, w); });
    }
    if (typeof table.getRow === 'function') {
      rows.forEach(function(row, rIdx) {
        var rowHandle = table.getRow(rIdx);
        if (!rowHandle || typeof rowHandle.getCell !== 'function') return;
        row.forEach(function(cellDef, cIdx) {
          var cell = rowHandle.getCell(cIdx);
          if (!cell) return;
          if (typeof DocumentApp !== 'undefined' && DocumentApp.VerticalAlignment && typeof cell.setVerticalAlignment === 'function') {
            cell.setVerticalAlignment(DocumentApp.VerticalAlignment.TOP);
          }
          if (cfg.padding) {
            if (cfg.padding.top !== undefined && typeof cell.setPaddingTop === 'function') cell.setPaddingTop(cfg.padding.top);
            if (cfg.padding.bottom !== undefined && typeof cell.setPaddingBottom === 'function') cell.setPaddingBottom(cfg.padding.bottom);
            if (cfg.padding.left !== undefined && typeof cell.setPaddingLeft === 'function') cell.setPaddingLeft(cfg.padding.left);
            if (cfg.padding.right !== undefined && typeof cell.setPaddingRight === 'function') cell.setPaddingRight(cfg.padding.right);
          }
          if (cellDef && typeof cellDef === 'object' && cellDef.lines && typeof cell.clear === 'function' && typeof cell.appendParagraph === 'function') {
            cell.clear();
            var reuseFirst = typeof cell.getNumChildren === 'function' && cell.getNumChildren() > 0 && typeof cell.getChild === 'function';
            cellDef.lines.forEach(function(line, lIdx) {
              var p = (lIdx === 0 && reuseFirst) ? cell.getChild(0).asParagraph() : cell.appendParagraph(String(line.text || ''));
              if (lIdx === 0 && reuseFirst && typeof p.setText === 'function') {
                p.setText(String(line.text || ''));
              }
              styleParagraph_(p, line);
            });
          } else if (cellDef && typeof cellDef === 'object' && typeof cell.getChild === 'function') {
            var pChild = cell.getChild(0);
            if (pChild && typeof pChild.asParagraph === 'function') {
              styleParagraph_(pChild.asParagraph(), cellDef);
            }
          } else if (cfg.defaultSize !== undefined && typeof cell.getChild === 'function') {
            var pDef = cell.getChild(0);
            if (pDef && typeof pDef.asParagraph === 'function') {
              styleParagraph_(pDef.asParagraph(), { size: cfg.defaultSize, after: 2 });
            }
          }
        });
      });
    }
    return table;
  }

  function formatDate(date) {
    var iso = festiveFormatIsoDate_(date);
    var parts = String(iso || '').split('-');
    return parts.length === 3 ? parts[2] + '/' + parts[1] + '/' + parts[0] : String(date || '');
  }

  function formatDateViLong_(date) {
    var iso = festiveFormatIsoDate_(date);
    var parts = String(iso || '').split('-');
    return parts.length === 3
      ? ('ngày ' + parts[2] + ' tháng ' + parts[1] + ' năm ' + parts[0])
      : String(date || '');
  }

  function formatDateEnLong_(date) {
    var iso = festiveFormatIsoDate_(date);
    var parts = String(iso || '').split('-');
    if (parts.length !== 3) return String(date || '');
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var mIdx = parseInt(parts[1], 10) - 1;
    var day = parseInt(parts[2], 10);
    var suffix = (day % 10 === 1 && day !== 11) ? 'st' : (day % 10 === 2 && day !== 12) ? 'nd' : (day % 10 === 3 && day !== 13) ? 'rd' : 'th';
    return (months[mIdx] || parts[1]) + ' ' + day + suffix + ' ' + parts[0];
  }

  function addBilingualMotto_() {
    addParagraph('CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM', { heading: DocumentApp.ParagraphHeading.HEADING1, align: H_ALIGN.CENTER, bold: true, size: 11.5, before: 0, after: 1 });
    addParagraph('Độc Lập – Tự Do – Hạnh Phúc', { align: H_ALIGN.CENTER, bold: true, size: 11, before: 0, after: 1 });
    addParagraph('SOCIALIST REPUBLIC OF VIETNAM', { align: H_ALIGN.CENTER, italic: true, size: 11, before: 0, after: 1 });
    addParagraph('Independence – Freedom – Happiness', { align: H_ALIGN.CENTER, italic: true, size: 10.5, before: 0, after: 1 });
    addParagraph('---oOo---', { align: H_ALIGN.CENTER, size: 10.5, before: 0, after: 6 });
  }

  function bilingualRuns_(viText, enText, opts) {
    var cfg = opts || {};
    var sep = cfg.sep !== undefined ? cfg.sep : ' / ';
    var suffix = cfg.suffix || '';
    var runs = [];
    if (viText) {
      runs.push({
        text: viText + (enText ? sep : ''),
        bold: Boolean(cfg.viBold),
        italic: false,
        underline: Boolean(cfg.underline)
      });
    }
    if (enText) {
      runs.push({
        text: enText,
        bold: Boolean(cfg.enBold),
        italic: true,
        underline: Boolean(cfg.underline)
      });
    }
    if (suffix) {
      runs.push({
        text: suffix,
        bold: Boolean(cfg.suffixBold),
        italic: Boolean(cfg.suffixItalic),
        underline: Boolean(cfg.underline)
      });
    }
    return {
      text: (viText || '') + (enText ? (viText ? sep : '') + enText : '') + suffix,
      runs: runs
    };
  }

  function escapeRegExp_(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildEmphasisRuns_(text, isEn, extraBoldTerms) {
    var str = String(text || '');
    if (!str) return null;
    if (/^(?:\d+(?:\.\d+)+\t)?(?:Bên A|Bên B|Party A|Party B)\s*:\s*$/i.test(str.trim())) {
      return [{ text: str, bold: true, italic: Boolean(isEn) }];
    }
    var patterns = [
      '[“"](?:Bên A|Bên B|Bên|Các Bên|Party A|Party B|Party|Parties|Bất Khả Kháng|Force Majeure|Hợp đồng|Agreement)[”"]',
      '\\d{1,3}(?:[.,]\\d{3})+\\s*(?:VNĐ|VND|vnd|đồng)',
      '\\d+(?:[.,]\\d+)?%'
    ];
    if (Array.isArray(extraBoldTerms)) {
      extraBoldTerms.forEach(function(term) {
        var clean = String(term || '').trim();
        if (clean.length >= 2) patterns.push(escapeRegExp_(clean));
      });
    }
    var re = new RegExp('(' + patterns.join('|') + ')', 'g');
    var runs = [];
    var lastIdx = 0;
    var match;
    while ((match = re.exec(str)) !== null) {
      if (match.index > lastIdx) {
        runs.push({ text: str.slice(lastIdx, match.index), bold: false, italic: Boolean(isEn) });
      }
      runs.push({ text: match[0], bold: true, italic: Boolean(isEn) });
      lastIdx = match.index + match[0].length;
    }
    if (!runs.length) return null;
    if (lastIdx < str.length) {
      runs.push({ text: str.slice(lastIdx), bold: false, italic: Boolean(isEn) });
    }
    return runs;
  }

  function addEmphasizedParagraph_(text, opts) {
    var cfg = Object.assign({}, opts || {});
    if (!cfg.runs) {
      var runs = buildEmphasisRuns_(text, Boolean(cfg.italic), cfg.extraBoldTerms);
      if (runs) cfg.runs = runs;
    }
    return addParagraph(text, cfg);
  }

  function formatPositionCell_(positionText) {
    var pos = String(positionText || '').trim();
    var slashIdx = pos.indexOf('/');
    if (slashIdx > 0 && slashIdx < pos.length - 1) {
      var viPart = pos.slice(0, slashIdx + 1);
      var enPart = pos.slice(slashIdx + 1);
      return {
        text: pos,
        runs: [
          { text: viPart, bold: false, italic: false },
          { text: enPart, bold: false, italic: true }
        ],
        size: 10.5,
        after: 1
      };
    }
    return { text: pos, bold: false, italic: false, size: 10.5, after: 1 };
  }

  function normalizeViUpper_(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'D')
      .replace(/[^A-Za-z0-9\s]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  function translateBankBranchSuffix_(rawSuffix) {
    var s = String(rawSuffix || '').trim();
    if (!s) return '';
    var key = normalizeViUpper_(s);
    if (/^(?:CHI NHANH|CN)\s+/.test(key)) {
      var core = s.replace(/^\s*(?:Chi\s+nhánh|CN)\s+/i, '').trim();
      var coreKey = normalizeViUpper_(core);
      if (coreKey === 'HA NOI' || coreKey === 'TP HA NOI' || coreKey === 'THANH PHO HA NOI') return 'Hanoi Branch';
      if (coreKey === 'HO CHI MINH' || coreKey === 'TP HO CHI MINH' || coreKey === 'TP HCM' || coreKey === 'HCM') return 'Ho Chi Minh City Branch';
      if (coreKey === 'DA NANG' || coreKey === 'TP DA NANG') return 'Da Nang Branch';
      if (coreKey === 'SAI GON' || coreKey === 'SAIGON') return 'Saigon Branch';
      return core + ' Branch';
    }
    return s;
  }

  var BANK_NAME_EN_RULES_ = [
    { re: /NGOAI THUONG/, full: 'Joint Stock Commercial Bank for Foreign Trade of Vietnam (VIETCOMBANK)' },
    { shortRe: /^NGAN HANG\s+VIETCOMBANK$|^VCB$/, shortEn: 'VIETCOMBANK', re: /^VIETCOMBANK$/, full: 'Joint Stock Commercial Bank for Foreign Trade of Vietnam (VIETCOMBANK)' },
    { shortRe: /^NGAN HANG\s+TECHCOMBANK$/, shortEn: 'TECHCOMBANK', re: /KY THUONG|TECHCOMBANK/, full: 'Vietnam Technological and Commercial Joint Stock Bank (TECHCOMBANK)' },
    { shortRe: /^NGAN HANG\s+VIETINBANK$/, shortEn: 'VIETINBANK', re: /CONG THUONG|VIETINBANK/, full: 'Vietnam Joint Stock Commercial Bank for Industry and Trade (VIETINBANK)' },
    { shortRe: /^NGAN HANG\s+BIDV$/, shortEn: 'BIDV', re: /DAU TU VA PHAT TRIEN|BIDV/, full: 'Joint Stock Commercial Bank for Investment and Development of Vietnam (BIDV)' },
    { shortRe: /^NGAN HANG\s+AGRIBANK$/, shortEn: 'AGRIBANK', re: /NONG NGHIEP|AGRIBANK/, full: 'Vietnam Bank for Agriculture and Rural Development (AGRIBANK)' },
    { shortRe: /^NGAN HANG\s+ACB$/, shortEn: 'ACB', re: /A CHAU|\bACB\b/, full: 'Asia Commercial Joint Stock Bank (ACB)' },
    { shortRe: /^NGAN HANG\s+(?:MB|MBBANK)$/, shortEn: 'MBBANK', re: /QUAN DOI|\bMBBANK\b|\bMB\b/, full: 'Military Commercial Joint Stock Bank (MBBANK)' },
    { shortRe: /^NGAN HANG\s+VPBANK$/, shortEn: 'VPBANK', re: /VIET NAM THINH VUONG|VPBANK/, full: 'Vietnam Prosperity Joint Stock Commercial Bank (VPBANK)' },
    { shortRe: /^NGAN HANG\s+SACOMBANK$/, shortEn: 'SACOMBANK', re: /SAI GON THUONG TIN|SACOMBANK/, full: 'Saigon Thuong Tin Commercial Joint Stock Bank (SACOMBANK)' },
    { shortRe: /^NGAN HANG\s+TPBANK$/, shortEn: 'TPBANK', re: /TIEN PHONG|TPBANK/, full: 'Tien Phong Commercial Joint Stock Bank (TPBANK)' },
    { shortRe: /^NGAN HANG\s+HDBANK$/, shortEn: 'HDBANK', re: /PHAT TRIEN TP HO CHI MINH|HDBANK/, full: 'Ho Chi Minh City Development Joint Stock Commercial Bank (HDBANK)' },
    { shortRe: /^NGAN HANG\s+VIB$/, shortEn: 'VIB', re: /QUOC TE|\bVIB\b/, full: 'Vietnam International Commercial Joint Stock Bank (VIB)' },
    { re: /MIZUHO/, full: 'Mizuho Bank, Ltd.' },
    { re: /SHINHAN/, full: 'Shinhan Bank Vietnam' },
    { re: /HSBC/, full: 'HSBC Bank (Vietnam) Ltd.' },
    { re: /STANDARD CHARTERED/, full: 'Standard Chartered Bank (Vietnam) Ltd.' }
  ];

  function translateBankNameEn_(bankName) {
    var raw = String(bankName || '').trim();
    if (!raw) return { vi: '', en: '' };
    var slashIdx = raw.indexOf('/');
    if (slashIdx > 0 && slashIdx < raw.length - 1) {
      return { vi: raw.slice(0, slashIdx).trim(), en: raw.slice(slashIdx + 1).trim() };
    }
    var parts = raw.split(/\s+-\s+/);
    var baseRaw = parts[0].trim();
    var suffixRaw = parts.slice(1).join(' - ').trim();
    var key = normalizeViUpper_(baseRaw);
    var mappedBase = '';
    for (var i = 0; i < BANK_NAME_EN_RULES_.length; i++) {
      var rule = BANK_NAME_EN_RULES_[i];
      if (rule.shortRe && rule.shortRe.test(key)) {
        mappedBase = rule.shortEn;
        break;
      }
      if (rule.re && rule.re.test(key)) {
        mappedBase = rule.full;
        break;
      }
    }
    if (!mappedBase) {
      mappedBase = baseRaw
        .replace(/Ngân\s+hàng\s+TMCP/gi, 'Joint Stock Commercial Bank')
        .replace(/Ngân\s+hàng\s+TNHH\s+MTV/gi, 'One Member Limited Liability Bank')
        .replace(/Ngân\s+hàng\s+TNHH/gi, 'Limited Liability Bank')
        .replace(/Ngân\s+hàng/gi, 'Bank')
        .replace(/Việt\s+Nam/gi, 'Vietnam')
        .trim();
    }
    var enSuffix = translateBankBranchSuffix_(suffixRaw);
    return { vi: raw, en: enSuffix ? (mappedBase + ' - ' + enSuffix) : mappedBase };
  }

  function resolveBankHolderLines_(party) {
    var raw = String((party && party.bankAccountHolder) || '').trim();
    if (!raw) return { vi: '', en: '' };
    var slashIdx = raw.indexOf('/');
    if (slashIdx > 0 && slashIdx < raw.length - 1) {
      return { vi: raw.slice(0, slashIdx).trim(), en: raw.slice(slashIdx + 1).trim() };
    }
    var explicitEn = String((party && party.bankAccountHolderEn) || '').trim();
    if (explicitEn) return { vi: raw, en: explicitEn };
    var partyNameEn = String((party && party.nameEn) || '').trim();
    if (partyNameEn) {
      var holderKey = normalizeViUpper_(raw);
      var partyKey = normalizeViUpper_(party && party.name);
      if (!partyKey || holderKey === partyKey || holderKey.indexOf(partyKey) >= 0 || partyKey.indexOf(holderKey) >= 0) {
        return { vi: raw, en: partyNameEn };
      }
    }
    var genericEn = raw
      .replace(/(?:^|\s)(?:CÔNG|CONG)\s+TY\s+TNHH\s+MTV(?=\s|$)/gi, ' ONE MEMBER LIMITED LIABILITY COMPANY')
      .replace(/(?:^|\s)(?:CÔNG|CONG)\s+TY\s+TNHH(?=\s|$)/gi, ' CO., LTD')
      .replace(/(?:^|\s)(?:CÔNG|CONG)\s+TY\s+(?:CỔ|CO)\s+(?:PHẦN|PHAN)(?=\s|$)|(?:^|\s)CTCP(?=\s|$)/gi, ' JOINT STOCK COMPANY')
      .trim();
    return { vi: raw, en: genericEn !== raw ? genericEn : '' };
  }

  function addColonPartyTable_(viLabel, enLabel, party, fallbackTaxCode, options) {
    var cfg = options || {};
    var taxVal = party.taxCode || fallbackTaxCode || '';
    var nameLines = [];
    if (party.name) nameLines.push({ text: String(party.name).toUpperCase(), bold: true, italic: false, size: 10.5, after: 1 });
    if (party.nameEn) nameLines.push({ text: String(party.nameEn).toUpperCase(), bold: true, italic: true, size: 10.5, after: 1 });
    var headerLabel = bilingualRuns_(viLabel, enLabel, { viBold: true, enBold: true });
    var addressLabel = bilingualRuns_('Địa chỉ', 'Address');
    var taxLabel = bilingualRuns_(cfg.taxLabelVi || 'MST', cfg.taxLabelEn || 'Tax Code', {
      sep: cfg.taxSep || ' / ',
      suffix: cfg.taxSuffix || ''
    });
    var repLabel = bilingualRuns_('Đại diện', 'Represented by');
    var posLabel = bilingualRuns_(cfg.posLabelVi || 'Chức vụ', cfg.posLabelEn || 'Position');
    var rows = [
      [
        { text: headerLabel.text, runs: headerLabel.runs, size: 10.5, after: 1 },
        { text: ':', bold: true, italic: false, size: 10.5, after: 1 },
        nameLines.length ? { text: [party.name, party.nameEn].filter(Boolean).join('\n'), lines: nameLines } : { text: '', bold: false, italic: false, size: 10.5, after: 1 }
      ],
      [{ text: addressLabel.text, runs: addressLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, { text: party.address || '', bold: false, italic: false, size: 10.5, after: 1 }],
      [{ text: taxLabel.text, runs: taxLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, { text: taxVal, bold: false, italic: false, size: 10.5, after: 1 }],
      [{ text: repLabel.text, runs: repLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, { text: party.representative || '', bold: true, italic: false, size: 10.5, after: 1 }],
      [{ text: posLabel.text, runs: posLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, formatPositionCell_(party.position)]
    ];
    if (party.buyerName) {
      var buyerLabel = bilingualRuns_('Người mua hàng', 'Buyer');
      rows.push([{ text: buyerLabel.text, runs: buyerLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, { text: party.buyerName, bold: false, italic: false, size: 10.5, after: 1 }]);
    }
    if (party.bankAccount) {
      var shortBankLabel = bilingualRuns_('Tài khoản', 'Bank account');
      rows.push([{ text: shortBankLabel.text, runs: shortBankLabel.runs, size: 10.5, after: 1 }, { text: ':', bold: false, italic: false, size: 10.5, after: 1 }, { text: party.bankAccount, bold: false, italic: false, size: 10.5, after: 1 }]);
    }
    addRichTable_(rows, { borderWidth: 0, colWidths: [166, 12, 304], padding: { top: 1, bottom: 1, left: 1, right: 2 } });

    if (party.authorization) {
      addParagraph('Theo giấy ủy quyền ' + party.authorization, { bold: false, italic: false, size: 10.5, before: 2, after: 0 });
      addParagraph('Following Authorization ' + party.authorization, { bold: false, italic: true, size: 10.5, before: 0, after: 4 });
    }
    if (party.bankAccountHolder || party.bankName || party.bankAccountNumber) {
      var bankRows = [];
      if (party.bankAccountHolder) {
        var holderLinesData = resolveBankHolderLines_(party);
        var holderCellLines = [
          { text: holderLinesData.vi, bold: false, italic: false, size: 10.5, before: 0, after: holderLinesData.en ? 0 : 1 }
        ];
        if (holderLinesData.en) {
          holderCellLines.push({ text: holderLinesData.en, bold: false, italic: true, size: 10.5, before: 0, after: 1 });
        }
        bankRows.push([
          {
            text: 'Tài khoản Ngân hàng\nBank Account Holder Name',
            lines: [
              { text: 'Tài khoản Ngân hàng', bold: false, italic: false, size: 10.5, before: 0, after: 0 },
              { text: 'Bank Account Holder Name', bold: false, italic: true, size: 10.5, before: 0, after: 1 }
            ]
          },
          { text: ':', bold: false, italic: false, size: 10.5, after: 1 },
          { text: [holderLinesData.vi, holderLinesData.en].filter(Boolean).join('\n'), lines: holderCellLines }
        ]);
      }
      if (party.bankName) {
        var bankNameLinesData = translateBankNameEn_(party.bankName);
        var bankNameCellLines = [
          { text: bankNameLinesData.vi, bold: false, italic: false, size: 10.5, before: 0, after: bankNameLinesData.en ? 0 : 1 }
        ];
        if (bankNameLinesData.en) {
          bankNameCellLines.push({ text: bankNameLinesData.en, bold: false, italic: true, size: 10.5, before: 0, after: 1 });
        }
        bankRows.push([
          {
            text: 'Ngân hàng\nBank name',
            lines: [
              { text: 'Ngân hàng', bold: false, italic: false, size: 10.5, before: 0, after: 0 },
              { text: 'Bank name', bold: false, italic: true, size: 10.5, before: 0, after: 1 }
            ]
          },
          { text: ':', bold: false, italic: false, size: 10.5, after: 1 },
          { text: [bankNameLinesData.vi, bankNameLinesData.en].filter(Boolean).join('\n'), lines: bankNameCellLines }
        ]);
      }
      if (party.bankAccountNumber) {
        bankRows.push([
          {
            text: 'Tài khoản số\nBank Account Number',
            lines: [
              { text: 'Tài khoản số', bold: false, italic: false, size: 10.5, before: 0, after: 0 },
              { text: 'Bank Account Number', bold: false, italic: true, size: 10.5, before: 0, after: 1 }
            ]
          },
          { text: ':', bold: false, italic: false, size: 10.5, after: 1 },
          { text: party.bankAccountNumber, bold: true, italic: false, size: 10.5, after: 1 }
        ]);
      }
      if (bankRows.length) {
        addRichTable_(bankRows, { borderWidth: 0, colWidths: [166, 12, 304], padding: { top: 1, bottom: 1, left: 1, right: 2 } });
      }
    }
  }

  function addParties(options) {
    var cfg = options || {};
    addColonPartyTable_('Bên A', 'PARTY A', record.partyA || {}, '', cfg);
    addEmphasizedParagraph_('Sau đây gọi là “Bên A”', { bold: false, italic: false, size: 10.5, before: 2, after: 0 });
    addEmphasizedParagraph_('Hereunder is referred to as “Party A”', { bold: false, italic: true, size: 10.5, before: 0, after: 4 });
    addColonPartyTable_('Bên B', 'PARTY B', record.partyB || {}, record.taxCode, cfg);
    addEmphasizedParagraph_('Sau đây gọi là “Bên B”', { bold: false, italic: false, size: 10.5, before: 2, after: 0 });
    addEmphasizedParagraph_('Hereunder is referred to as “Party B”', { bold: false, italic: true, size: 10.5, before: 0, after: 4 });
  }

  function addAgreementPreamble() {
    addEmphasizedParagraph_('Bên A và Bên B sau đây được gọi riêng là một “Bên” và được gọi chung là “Các Bên”.', { bold: false, italic: false, size: 10.5, before: 2, after: 0 });
    addEmphasizedParagraph_('Party A and Party B hereinafter singularly referred to as a “Party” and collectively as the “Parties”.', { bold: false, italic: true, size: 10.5, before: 0, after: 4 });
    addParagraph('Hai bên đồng ý ký Hợp đồng với các điều khoản sau:', { bold: false, italic: false, size: 10.5, before: 0, after: 0 });
    addParagraph('Two Parties agree to sign this Agreement with the following terms and conditions:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });
  }

  function parseClauseMarker_(line) {
    var m = /^(\d+(?:\.\d+)+|[a-z]\.|[-–•])\s+(.*)$/.exec(String(line || '').trim());
    if (!m) return null;
    var marker = m[1];
    var isSub = /^[a-z]\.$|^[-–•]$/.test(marker);
    return { marker: marker, rest: m[2], isSub: isSub };
  }

  function addClauseParagraph_(line, opts) {
    var cfg = opts || {};
    var isEn = Boolean(cfg.italic);
    var parsed = parseClauseMarker_(line);
    var baseLeft = cfg.baseLeft != null ? cfg.baseLeft : 36;
    var subLeft = cfg.subLeft != null ? cfg.subLeft : 54;
    if (parsed) {
      var indentStart = parsed.isSub ? subLeft : baseLeft;
      var indentFirstLine = parsed.isSub ? baseLeft : 0;
      return addEmphasizedParagraph_(parsed.marker + '\t' + parsed.rest, {
        align: H_ALIGN.JUSTIFY,
        bold: false,
        italic: isEn,
        size: 10.5,
        indentStart: indentStart,
        indentFirstLine: indentFirstLine,
        before: cfg.before != null ? cfg.before : 2,
        after: cfg.after != null ? cfg.after : 1,
        extraBoldTerms: cfg.extraBoldTerms
      });
    }
    var plainIndent = cfg.inheritIndent != null ? cfg.inheritIndent : 0;
    return addEmphasizedParagraph_(line, {
      align: H_ALIGN.JUSTIFY,
      bold: false,
      italic: isEn,
      size: 10.5,
      indentStart: plainIndent,
      indentFirstLine: plainIndent,
      before: cfg.before != null ? cfg.before : (isEn ? 0 : 2),
      after: cfg.after != null ? cfg.after : (isEn ? 3 : 2),
      extraBoldTerms: cfg.extraBoldTerms
    });
  }

  function addBilingualClauseLines_(textVi, textEn, articleNum) {
    var viLines = String(textVi || '').split(/\r?\n/).map(function(s) { return s.trim(); }).filter(Boolean);
    var enLines = String(textEn || '').split(/\r?\n/).map(function(s) { return s.trim(); }).filter(Boolean);
    var hasNumericMarker = viLines.some(function(l) { return /^\d+(?:\.\d+)+\s+/.test(l); });
    if (articleNum && !hasNumericMarker) {
      var subCounter = 0;
      viLines = viLines.map(function(l) {
        if (parseClauseMarker_(l) || /^ĐỂ LÀM CHỨNG|^LỜI CAM KẾT|^IN WITNESS/i.test(l)) return l;
        subCounter += 1;
        return articleNum + '.' + subCounter + ' ' + l;
      });
    }
    if (viLines.length && enLines.length && viLines.length === enLines.length) {
      for (var i = 0; i < viLines.length; i++) {
        var viParsed = parseClauseMarker_(viLines[i]);
        var inheritIndent = viParsed ? (viParsed.isSub ? 54 : 36) : 0;
        addClauseParagraph_(viLines[i], { italic: false, before: 2, after: 1 });
        addClauseParagraph_(enLines[i], { italic: true, inheritIndent: inheritIndent, before: 0, after: 3 });
      }
      return;
    }
    viLines.forEach(function(line) {
      addClauseParagraph_(line, { italic: false, before: 2, after: 2 });
    });
    enLines.forEach(function(line) {
      var enParsed = parseClauseMarker_(line);
      addClauseParagraph_(line, { italic: true, inheritIndent: enParsed ? 0 : 36, before: 1, after: 2 });
    });
  }

  function addTerms(terms, opts) {
    var cfg = opts || {};
    (terms || []).forEach(function(term, index) {
      var titleVi = term.titleVi || term.titleEn || ('ĐIỀU KHOẢN BỔ SUNG ' + (index + 1));
      var artMatch = /ĐIỀU\s+(\d+)/i.exec(String(titleVi));
      var artNum = artMatch ? artMatch[1] : '';
      addParagraph(titleVi, {
        heading: DocumentApp.ParagraphHeading.HEADING2,
        bold: true,
        italic: false,
        underline: Boolean(cfg.underlineTitle),
        size: 11,
        before: 6,
        after: 1
      });
      if (term.titleVi && term.titleEn) {
        addParagraph(term.titleEn, {
          bold: true,
          italic: true,
          underline: Boolean(cfg.underlineTitle),
          size: 11,
          before: 0,
          after: 3
        });
      }
      addBilingualClauseLines_(term.textVi || '', term.textEn || '', artNum);
    });
  }

  function addSignatures(opts) {
    var cfg = opts || {};
    var repA = String((record.partyA && record.partyA.representative) || '').toUpperCase();
    var posA = String((record.partyA && record.partyA.position) || '').toUpperCase();
    var repB = String((record.partyB && record.partyB.representative) || '').toUpperCase();
    var posB = String((record.partyB && record.partyB.position) || '').toUpperCase();

    var leftHeader = [{ text: 'ĐẠI DIỆN BÊN A', align: H_ALIGN.CENTER, bold: true, italic: false, size: 10.5, after: 1 }];
    var rightHeader = [{ text: 'ĐẠI DIỆN BÊN B', align: H_ALIGN.CENTER, bold: true, italic: false, size: 10.5, after: 1 }];
    if (cfg.showPositionHeader) {
      leftHeader.push({ text: posA || 'TỔNG ĐIỀU HÀNH', align: H_ALIGN.CENTER, bold: true, italic: false, size: 10.5, after: 1 });
      rightHeader.push({ text: posB || '........................', align: H_ALIGN.CENTER, bold: true, italic: false, size: 10.5, after: 1 });
    } else {
      leftHeader.push({ text: 'FOR AND ON BEHALF OF PARTY A', align: H_ALIGN.CENTER, bold: false, italic: true, size: 10, after: 1 });
      rightHeader.push({ text: 'FOR AND ON BEHALF OF PARTY B', align: H_ALIGN.CENTER, bold: false, italic: true, size: 10, after: 1 });
    }

    addRichTable_([
      [{ text: leftHeader.map(function(l) { return l.text; }).join('\n'), lines: leftHeader }, { text: rightHeader.map(function(l) { return l.text; }).join('\n'), lines: rightHeader }],
      [{ text: '', after: 18 }, { text: '', after: 18 }],
      [{ text: '', after: 18 }, { text: '', after: 18 }],
      [
        { text: repA || (record.partyA.representative + ' / ' + record.partyA.position), align: H_ALIGN.CENTER, bold: true, size: 10.5, after: 2 },
        { text: repB || (record.partyB.representative + ' / ' + record.partyB.position), align: H_ALIGN.CENTER, bold: true, size: 10.5, after: 2 }
      ]
    ], { borderWidth: 0, colWidths: [241, 241], padding: { top: 3, bottom: 3, left: 4, right: 4 } });
  }

  if (payment) {
    var seller = record.partyA || {};
    var buyer = record.partyB || {};
    var sellerNameUpper = String(seller.name || '').toUpperCase();
    var buyerNameUpper = String(buyer.name || '').toUpperCase();
    var logoBlob = null;
    if (logo) {
      try { logoBlob = decodePngLogoBlob_(logo); } catch (eLogo) { logoBlob = null; }
    }

    var headerCompanyLines = [
      { text: sellerNameUpper, bold: true, size: 10, after: 1 }
    ];
    if (seller.address) {
      headerCompanyLines.push({ text: seller.address, bold: true, italic: true, size: 9.5, after: 1 });
    }
    var mottoLines = [
      { text: 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', align: H_ALIGN.CENTER, bold: true, size: 10, after: 1 },
      { text: 'Độc lập - Tự do - Hạnh phúc', align: H_ALIGN.CENTER, bold: true, size: 10, after: 1 }
    ];

    if (logoBlob) {
      var hdrTable = addRichTable_([
        [
          { text: '', after: 0 },
          { text: headerCompanyLines.map(function(l) { return l.text; }).join('\n'), lines: headerCompanyLines },
          { text: mottoLines.map(function(l) { return l.text; }).join('\n'), lines: mottoLines }
        ]
      ], { borderWidth: 0, colWidths: [58, 224, 200], padding: { top: 2, bottom: 2, left: 2, right: 2 } });
      if (hdrTable && typeof hdrTable.getRow === 'function') {
        var logoCell = hdrTable.getRow(0).getCell(0);
        if (logoCell && typeof logoCell.appendImage === 'function') {
          if (typeof logoCell.clear === 'function') logoCell.clear();
          var cImg = logoCell.appendImage(logoBlob);
          var cScale = Math.min(1, 52 / cImg.getWidth(), 52 / cImg.getHeight());
          cImg.setWidth(Math.max(1, Math.round(cImg.getWidth() * cScale))).setHeight(Math.max(1, Math.round(cImg.getHeight() * cScale)));
        } else {
          var bImg = body.appendImage(logoBlob);
          var bScale = Math.min(1, 120 / bImg.getWidth(), 56 / bImg.getHeight());
          bImg.setWidth(Math.max(1, Math.round(bImg.getWidth() * bScale))).setHeight(Math.max(1, Math.round(bImg.getHeight() * bScale)));
        }
      }
    } else {
      addRichTable_([
        [
          { text: headerCompanyLines.map(function(l) { return l.text; }).join('\n'), lines: headerCompanyLines },
          { text: mottoLines.map(function(l) { return l.text; }).join('\n'), lines: mottoLines }
        ]
      ], { borderWidth: 0, colWidths: [272, 210], padding: { top: 2, bottom: 2, left: 2, right: 2 } });
    }

    addParagraph('GIẤY ĐỀ NGHỊ THANH TOÁN', {
      heading: DocumentApp.ParagraphHeading.TITLE,
      align: H_ALIGN.CENTER,
      bold: true,
      size: 16,
      before: 14,
      after: 12
    });

    addRichTable_([
      [{ text: 'Kính gửi', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: buyerNameUpper, size: 11, after: 2 }],
      [{ text: 'MST', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: buyer.taxCode || record.taxCode || '', size: 11, after: 2 }],
      [{ text: 'Địa chỉ', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: buyer.address || record.address || '', size: 11, after: 2 }]
    ], { borderWidth: 0, colWidths: [72, 12, 398], padding: { top: 2, bottom: 2, left: 2, right: 2 } });

    addParagraph(
      'Căn cứ vào đơn đặt hàng / hợp đồng số ' + record.contractNumber + ' được lập ' + formatDateViLong_(record.contractDate) +
      ' giữa ' + buyerNameUpper + ' và ' + sellerNameUpper + ' về việc cung cấp ' + (payment.goodsDesc || 'mặt hàng quà tặng / rượu') +
      '. Chúng tôi đã hoàn tất việc chuẩn bị bàn giao hàng hóa theo đúng số lượng, chất lượng và chủng loại được quy định trong đơn đặt hàng.',
      { align: H_ALIGN.JUSTIFY, size: 11, before: 8, after: 6 }
    );
    addParagraph(
      'Để đảm bảo tiến độ thực hiện các cam kết giữa hai bên, ' + (seller.name || 'Công ty chúng tôi') +
      ' đề nghị Quý Công ty thanh toán tiền cho đơn hàng / hợp đồng trên:',
      { align: H_ALIGN.JUSTIFY, size: 11, before: 0, after: 8 }
    );

    addRichTable_([
      [
        { text: 'Số Tiền', bold: true, size: 11.5, after: 3 },
        { text: ':', bold: true, size: 11.5, after: 3 },
        { text: payment.amount.toLocaleString('vi-VN') + ' VNĐ', bold: true, size: 11.5, after: 3 }
      ],
      [
        { text: 'Bằng chữ', bold: true, size: 11, after: 2 },
        { text: ':', bold: true, size: 11, after: 2 },
        { text: festiveContractAmountToWords_(payment.amount, 'vi'), bold: true, size: 11, after: 2 }
      ]
    ], { borderWidth: 1, borderColor: '#000000', boxOnly: true, colWidths: [88, 12, 382], padding: { top: 5, bottom: 5, left: 8, right: 8 } });

    addParagraph('Đề nghị Quý công ty thanh toán vào tài khoản sau :', { size: 11, before: 10, after: 6 });

    addRichTable_([
      [{ text: 'Tên Tài Khoản', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: seller.bankAccountHolder || seller.name || '', size: 11, after: 2 }],
      [{ text: 'Số Tài Khoản (VND)', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: seller.bankAccountNumber || '', size: 11, after: 2 }],
      [{ text: 'Tên Ngân Hàng', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: seller.bankName || '', size: 11, after: 2 }],
      [{ text: 'Nội dung chuyển khoản', size: 11, after: 2 }, { text: ':', size: 11, after: 2 }, { text: payment.note || '', size: 11, after: 2 }]
    ], { borderWidth: 0, colWidths: [148, 12, 322], padding: { top: 2, bottom: 2, left: 16, right: 2 } });

    addParagraph('Rất mong tiếp tục nhận được sự hợp tác và hỗ trợ của Quý Công Ty.', { size: 11, indentFirstLine: 22, before: 4, after: 2 });
    addParagraph('Xin chân thành cảm ơn.', { size: 11, before: 0, after: 2 });
    addParagraph('Trân trọng!', { size: 11, before: 0, after: 10 });

    var sigRightTop = [{ text: sellerNameUpper, align: H_ALIGN.CENTER, bold: true, size: 11, after: 1 }];
    if (seller.nameEn) sigRightTop.push({ text: String(seller.nameEn).toUpperCase(), align: H_ALIGN.CENTER, bold: true, italic: true, size: 10.5, after: 2 });
    addRichTable_([
      [{ text: '', after: 2 }, { text: sigRightTop.map(function(l) { return l.text; }).join('\n'), lines: sigRightTop }],
      [{ text: '', after: 20 }, { text: '', after: 20 }],
      [{ text: '', after: 20 }, { text: '', after: 20 }],
      [{ text: '', after: 2 }, { text: String(seller.representative || '').toUpperCase(), align: H_ALIGN.CENTER, bold: true, size: 11, after: 2 }]
    ], { borderWidth: 0, colWidths: [215, 267], padding: { top: 2, bottom: 2, left: 2, right: 2 } });

  } else if (liquidation) {
    addBilingualMotto_();
    addParagraph('BIÊN BẢN NGHIỆM THU VÀ THANH LÝ', {
      heading: DocumentApp.ParagraphHeading.TITLE,
      align: H_ALIGN.CENTER,
      bold: true,
      italic: false,
      size: 13.5,
      before: 4,
      after: 2
    });
    addParagraph('MINUTES OF ACCEPTANCE AND SALE CONTRACT LIQUIDATION', {
      align: H_ALIGN.CENTER,
      bold: true,
      italic: true,
      size: 11,
      before: 0,
      after: 8
    });

    addEmphasizedParagraph_('Căn cứ hợp đồng số ' + record.contractNumber + ' ký ' + formatDateViLong_(record.contractDate), { size: 10.5, before: 2, after: 0, extraBoldTerms: [record.contractNumber] });
    addEmphasizedParagraph_('Pursuant to Agreement No. ' + record.contractNumber + ' signed on ' + formatDateEnLong_(record.contractDate), { bold: false, italic: true, size: 10.5, before: 0, after: 2, extraBoldTerms: [record.contractNumber] });
    addParagraph('Hôm nay, ' + formatDateViLong_(liquidation.date) + ', Chúng tôi gồm:', { size: 10.5, before: 2, after: 0 });
    addParagraph('This liquidation is made on ' + formatDateEnLong_(liquidation.date) + ' by and between:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

    var liqPartyA = record.partyA || {};
    var liqPartyB = record.partyB || {};
    addColonPartyTable_('BÊN A', 'PARTY A', {
      name: liqPartyA.name,
      address: liqPartyA.address,
      taxCode: liqPartyA.taxCode,
      representative: liqPartyA.representative,
      position: liqPartyA.position,
      bankAccountNumber: liqPartyA.bankAccountNumber,
      bankName: liqPartyA.bankName
    }, '', { taxLabelVi: 'MST', taxLabelEn: 'Tax Code', posLabelVi: 'Chức vụ', posLabelEn: 'Title' });

    addColonPartyTable_('BÊN B', 'PARTY B', {
      name: liqPartyB.name,
      address: liqPartyB.address,
      taxCode: liqPartyB.taxCode || record.taxCode,
      representative: liqPartyB.representative,
      position: liqPartyB.position
    }, record.taxCode, { taxLabelVi: 'MST', taxLabelEn: 'Tax Code', taxSep: ' (', taxSuffix: ')', posLabelVi: 'Chức vụ', posLabelEn: 'Title' });

    addParagraph('Hai bên cùng nhau thống nhất lập biên bản thanh lý hợp đồng với các nội dung như sau:', { size: 10.5, before: 4, after: 0 });
    addParagraph('We are coming to an agreement to liquidate the contract dated according to:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

    addParagraph('ĐIỀU 1. NỘI DUNG CÔNG VIỆC', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 4, after: 1 });
    addParagraph('Article 1: Scope of works', { bold: true, italic: true, size: 10.5, before: 0, after: 3 });
    addParagraph('Bên A thực hiện theo yêu cầu của Bên B cung cấp các mặt hàng quà tặng theo Hợp đồng số ' + record.contractNumber + '.', { size: 10.5, before: 0, after: 1 });
    addParagraph('Party A supplies Hamper / gift sets at the request of Party B under Agreement No. ' + record.contractNumber + '.', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

    addParagraph('ĐIỀU 2. THANH LÝ HỢP ĐỒNG NHƯ BẢNG KÊ ĐÍNH KÈM', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 4, after: 1 });
    addParagraph('Article 2: Liquidation as attached list', { bold: true, italic: true, size: 10.5, before: 0, after: 4 });

    var liqR1 = bilingualRuns_('Giá trị hợp đồng', 'Amount on contract', { sep: ' (', suffix: ')' });
    var liqR2 = bilingualRuns_('Tổng giá trị đơn hàng đã giao', 'Total Amount delivery', { sep: ' (', suffix: ')' });
    var liqR3 = bilingualRuns_('Tổng giá trị thanh lý', 'Total amount', { sep: ' (', suffix: ')' });
    var liqR4 = bilingualRuns_('Bên B đã thanh toán', 'Party B paid', { sep: ' (', suffix: ')' });
    var liqR5 = bilingualRuns_('Giá trị hợp đồng còn lại', 'The remaining', { viBold: true, enBold: true, sep: ' (', suffix: ')', suffixBold: true });
    addRichTable_([
      [{ text: liqR1.text, runs: liqR1.runs, size: 10.5, after: 2 }, { text: ':', size: 10.5, after: 2 }, { text: Number(record.contractAmount || 0).toLocaleString('en-US') + ' VND', size: 10.5, after: 2 }],
      [{ text: liqR2.text, runs: liqR2.runs, size: 10.5, after: 2 }, { text: ':', size: 10.5, after: 2 }, { text: Number(liquidation.deliveredAmount || 0).toLocaleString('en-US') + ' VND', size: 10.5, after: 2 }],
      [{ text: liqR3.text, runs: liqR3.runs, size: 10.5, after: 2 }, { text: ':', size: 10.5, after: 2 }, { text: Number(liquidation.liquidationAmount || 0).toLocaleString('en-US') + ' VND', size: 10.5, after: 2 }],
      [{ text: liqR4.text, runs: liqR4.runs, size: 10.5, after: 2 }, { text: ':', size: 10.5, after: 2 }, { text: Number(liquidation.paidAmount || 0).toLocaleString('en-US') + ' VND', size: 10.5, after: 2 }],
      [{ text: liqR5.text, runs: liqR5.runs, size: 10.5, after: 2 }, { text: ':', bold: true, size: 10.5, after: 2 }, { text: Number(liquidation.remainingAmount || 0).toLocaleString('en-US') + ' VND', bold: true, size: 10.5, after: 2 }]
    ], { borderWidth: 0, colWidths: [256, 12, 214], padding: { top: 2, bottom: 2, left: 2, right: 2 } });

    addParagraph('ĐIỀU 3. ĐIỀU KHOẢN CHUNG:', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 8, after: 1 });
    addParagraph('Article 3: General conditions', { bold: true, italic: true, size: 10.5, before: 0, after: 4 });
    addBilingualClauseLines_(
      '- Sau khi ký biên bản thanh lý này hợp đồng hai bên sẽ tự động chấm dứt.\n' +
      '- Hợp đồng xem như đã được thanh lý, hai bên không có gì khiếu nại lẫn nhau.\n' +
      '- Thanh lý hợp đồng này có hiệu lực kể từ ngày ký và được lập thành hai (02) bản song ngữ Tiếng Việt và Tiếng Anh, mỗi bên giữ một (01) bản và có giá trị pháp lý như nhau. Trong trường hợp có sự khác biệt giữa hai ngôn ngữ, chúng tôi đồng ý rằng bản Tiếng Việt sẽ chiếm ưu thế hơn.',
      'After signing this liquidation minutes, the contract of both parties will automatically terminate.\n' +
      'After the date when all payments settled, this Liquidation of contract shall be terminated. All complaints are invalid.\n' +
      'This Liquidation is made in two (02) in bilingual English and Vietnamese. Each Party keeps one (01) the original copy of the Contract and shall come into force from signing date. In case there are different in understanding of languages, we agree to accept that Vietnamese versions should take prevail.'
    );
    addParagraph('', { after: 8 });
    addSignatures({ showPositionHeader: true });

  } else {
    if (appendix) {
      addBilingualMotto_();
      var revisedAmount = Number(appendix.revisedAmount) || 0;
      var annexNoRuns = bilingualRuns_('Số', 'No', { suffix: ': ' + appendix.appendixNumber, suffixBold: true });
      addParagraph('PHỤ LỤC HỢP ĐỒNG', { heading: DocumentApp.ParagraphHeading.TITLE, align: H_ALIGN.CENTER, bold: true, italic: false, size: 13.5, before: 4, after: 1 });
      addParagraph('CONTRACT ANNEX', { align: H_ALIGN.CENTER, bold: true, italic: true, size: 12, before: 0, after: 2 });
      addParagraph(annexNoRuns.text, { align: H_ALIGN.CENTER, runs: annexNoRuns.runs, size: 10.5, before: 0, after: 6 });

      addEmphasizedParagraph_('Phụ lục Hợp đồng này được căn cứ theo Hợp đồng số ' + record.contractNumber + ' giữa ' + record.partyA.name + ' và ' + record.partyB.name + '.', { align: H_ALIGN.JUSTIFY, size: 10.5, before: 2, after: 0, extraBoldTerms: [record.contractNumber, record.partyA.name, record.partyB.name] });
      addEmphasizedParagraph_('This Annex is based on Agreement No. ' + record.contractNumber + ' between ' + (record.partyA.nameEn || record.partyA.name) + ' and ' + (record.partyB.nameEn || record.partyB.name) + '.', { align: H_ALIGN.JUSTIFY, bold: false, italic: true, size: 10.5, before: 0, after: 3, extraBoldTerms: [record.contractNumber, record.partyA.nameEn || record.partyA.name, record.partyB.nameEn || record.partyB.name] });
      addParagraph('Bản phụ lục hợp đồng này được lập vào ' + formatDateViLong_(appendix.appendixDate) + ', theo nhu cầu của 2 bên:', { size: 10.5, before: 2, after: 0 });
      addParagraph('This Annex is made on ' + formatDateEnLong_(appendix.appendixDate) + ', and entered into by and between:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

      addParties({ taxLabelVi: 'MST', taxLabelEn: 'VAT Code', italicPosition: false });
      addParagraph('Hai bên đã thống nhất bổ sung những điều khoản sau:', { size: 10.5, before: 2, after: 0 });
      addParagraph('Both parties have agreed as follows:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

      addParagraph('ĐIỀU 1: THAY ĐỔI MỘT PHẦN TRONG “NỘI DUNG HỢP ĐỒNG”', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, underline: true, size: 11, before: 4, after: 1 });
      addParagraph('ARTICLE 1: CHANGING A PART IN THE CONTENT OF “SCOPE OF THE AGREEMENT”', { bold: true, italic: true, underline: true, size: 11, before: 0, after: 4 });
      addClauseParagraph_('1.1 Bên B đồng ý điều chỉnh tổng giá trị hợp đồng do bên A cung cấp sản phẩm theo bảng giá chi tiết đính kèm và đã được hai bên thống nhất với tổng giá trị số tiền là: ' + revisedAmount.toLocaleString('en-US') + ' VNĐ (' + festiveContractAmountToWords_(revisedAmount, 'vi') + ') đã bao gồm thuế GTGT.', { italic: false, before: 2, after: 1 });
      addClauseParagraph_('Party B agrees to adjust total value of purchased products provided by Party A, based on attached document detail and mutually agreed upon by both parties with total value of ' + revisedAmount.toLocaleString('en-US') + ' VND (' + festiveContractAmountToWords_(revisedAmount, 'en') + ') including VAT.', { italic: true, inheritIndent: 36, before: 0, after: 4 });

      addTerms(appendix.terms, { underlineTitle: true });

      addClauseParagraph_('1.2 Những điều kiện khác không đổi dựa trên hợp đồng số ' + record.contractNumber + ' giữa ' + record.partyA.name + ' và ' + record.partyB.name + '.', { italic: false, before: 2, after: 1, extraBoldTerms: [record.contractNumber, record.partyA.name, record.partyB.name] });
      addClauseParagraph_('Other terms and conditions remain unchanged based on official contract No. ' + record.contractNumber + ' between ' + (record.partyA.nameEn || record.partyA.name) + ' and ' + (record.partyB.nameEn || record.partyB.name) + '.', { italic: true, inheritIndent: 36, before: 0, after: 6, extraBoldTerms: [record.contractNumber, record.partyA.nameEn || record.partyA.name, record.partyB.nameEn || record.partyB.name] });

      addParagraph('ĐIỀU 2: HIỆU LỰC CỦA PHỤ LỤC HỢP ĐỒNG', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, underline: true, size: 11, before: 4, after: 1 });
      addParagraph('ARTICLE 2: VALIDITY OF THE CONTRACT ANNEX', { bold: true, italic: true, underline: true, size: 11, before: 0, after: 4 });
      addBilingualClauseLines_(
        '2.1 Bản Phụ Lục Hợp Đồng này có hiệu lực kể từ ngày kí. Những nội dung khác của Hợp Đồng số ' + record.contractNumber + ' giữ nguyên không thay đổi. Phụ Lục Hợp Đồng này là một phần không tách rời của Hợp Đồng nêu trên.\n' +
        '2.2 Bản phụ lục hợp đồng này được lập thành 02 (hai) bản, mỗi bên giữ 01 (một) bản có giá trị ngang nhau.',
        '2.1 This Contract Annex valid from the date of signing. Other contents of the contract No. ' + record.contractNumber + ' remain unchanged. This Annex is an integral part of this Agreement.\n' +
        '2.2 This Annex is made into 02 (two) identical copies, each party keep 01 (one) copies that have the same value.'
      );
      addParagraph('', { after: 8 });
      addSignatures();
    } else {
      var rawTitle = String(record.contractTitle || '').trim();
      var isDefaultTitle = !rawTitle || /HỢP ĐỒNG MUA BÁN\s*\/\s*SALE AND PURCHASE AGREEMENT/i.test(rawTitle);
      if (isDefaultTitle) {
        addParagraph('HỢP ĐỒNG MUA BÁN', { heading: DocumentApp.ParagraphHeading.TITLE, align: H_ALIGN.CENTER, bold: true, italic: false, size: 13.5, before: 2, after: 1 });
        addParagraph('SALE AND PURCHASE AGREEMENT', { align: H_ALIGN.CENTER, bold: true, italic: true, size: 12.5, before: 0, after: 2 });
      } else {
        addParagraph(rawTitle, { heading: DocumentApp.ParagraphHeading.TITLE, align: H_ALIGN.CENTER, bold: true, italic: false, size: 13.5, before: 2, after: 2 });
      }
      var contractNoRuns = bilingualRuns_('Số', 'No', { sep: '/', suffix: ' : ' + record.contractNumber, suffixBold: true });
      addParagraph(contractNoRuns.text, { align: H_ALIGN.CENTER, runs: contractNoRuns.runs, size: 11, before: 0, after: 8 });

      addParagraph('Hợp đồng mua bán (“Hợp đồng”) này được lập vào ' + formatDateViLong_(record.contractDate) + ' và bởi:', { bold: false, italic: false, size: 10.5, before: 2, after: 0 });
      addParagraph('This sale and purchase Agreement (“Agreement”) is made on ' + formatDateEnLong_(record.contractDate) + ' by and between:', { bold: false, italic: true, size: 10.5, before: 0, after: 6 });

      addParties({ italicPosition: false });
      addAgreementPreamble();

      addParagraph('ĐIỀU 1: NỘI DUNG HỢP ĐỒNG', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 6, after: 1 });
      addParagraph('ARTICLE 1: SCOPE OF THE AGREEMENT', { bold: true, italic: true, size: 11, before: 0, after: 4 });
      addBilingualClauseLines_(
        '1.1 Bên A đồng ý cung cấp cho Bên B các mặt hàng quà tặng và các sản phẩm theo bảng chào giá chi tiết đính kèm đã được hai bên thống nhất với tổng giá trị đã bao gồm thuế GTGT là: ' + record.contractAmount.toLocaleString('en-US') + ' VNĐ (' + festiveContractAmountToWords_(record.contractAmount, 'vi') + ').\n' +
        '1.3 Bên A đảm bảo giao hàng hóa đúng theo đơn đặt hàng như trong bảng báo giá. Bên B có trách nhiệm ghi rõ các yêu cầu của mình về đơn đặt hàng (Ví dụ: xuất xứ, nguồn gốc, chất lượng, nhãn hàng, hạn sử dụng từ 6 tháng...).\n' +
        '1.4 Trong trường hợp do nhu cầu thị trường quá cao, một số mặt hàng có thể sẽ chưa có hàng hoặc hết hàng. Khi đó các mặt hàng không có sẽ được thay thế bằng các mặt hàng khác có giá trị tương đương hoặc cao hơn và việc này sẽ được Bên A thông báo chính thức bằng văn bản cho Bên B.',
        '1.2 Party A agrees to supply Party B/ Gift Sets/ Goods with details as follows attachments. Total value of ' + record.contractAmount.toLocaleString('en-US') + ' VND (' + festiveContractAmountToWords_(record.contractAmount, 'en') + ') including VAT.\n' +
        'As such, Party A must deliver the goods in compliance with the Purchase Orders. Party B responsible for any particular requirements of the Purchaser should, therefore, be clearly specified in the Purchase Order. (Ex: origin, quality, quantity, brand, packaging, exp date for 6 month.).\n' +
        'Due to high demand, some of the contents of goods may not be/ no longer available; should this happen party A will be happy to suggest a replacement of the Goods to an equal / greater value that suit Party B’s order and this will be informed by an official letter.'
      );

      addParagraph('ĐIỀU 2: GIÁ CẢ VÀ PHƯƠNG THỨC THANH TOÁN', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 6, after: 1 });
      addParagraph('ARTICLE 2: PRICE & PAYMENT', { bold: true, italic: true, size: 11, before: 0, after: 4 });
      addBilingualClauseLines_(
        '2.1 Giá cả hàng hóa dựa theo danh mục trong bảng chào giá chi tiết đính kèm đã được Các Bên thống nhất.\n' +
        '2.2 Bên B sẽ thanh toán ' + record.advancePercent + '% giá trị Hợp đồng số tiền là: ' + record.advanceAmount.toLocaleString('en-US') + ' VNĐ (' + festiveContractAmountToWords_(record.advanceAmount, 'vi') + ') ngay sau khi ký hợp đồng bằng tiền mặt hoặc chuyển khoản cho Bên A. Số tiền còn lại ' + record.balanceAmount.toLocaleString('en-US') + ' VNĐ (' + festiveContractAmountToWords_(record.balanceAmount, 'vi') + ') Bên B sẽ thanh toán cho Bên A trong vòng ' + (record.termDays || '7') + ' ngày kể từ ngày nhận được đầy đủ hàng hoá và hoá đơn VAT.\n' +
        '2.3 Đồng tiền thanh toán là tiền đồng Việt Nam.',
        'Prices of goods are discussed by both Parties in the quotation attached.\n' +
        'Party B will pay ' + record.advancePercent + '% of the Agreement value is: ' + record.advanceAmount.toLocaleString('en-US') + ' VND (' + festiveContractAmountToWords_(record.advanceAmount, 'en') + ') immediately after signing the Agreement in cash or bank transfer to Party A. The remaining of ' + (100 - Number(record.advancePercent || 0)) + '% is ' + record.balanceAmount.toLocaleString('en-US') + ' VND (' + festiveContractAmountToWords_(record.balanceAmount, 'en') + ') Party B will pay to Party A within ' + (record.termDays || '7') + ' days since receiving full of goods and the VAT invoice.\n' +
        'All the payment shall be done in Vietnam dong.'
      );

      if (record.sourceOrderNumber && record.orderGrossAmount != null) {
        var grossRuns = bilingualRuns_('Giá trị trước chiết khấu', 'Gross amount', { suffix: ': ' + Number(record.orderGrossAmount).toLocaleString('vi-VN') + ' VNĐ', suffixBold: true });
        var discRuns = bilingualRuns_('Chiết khấu', 'Discount', { suffix: ': ' + Number(record.orderDiscountAmount || 0).toLocaleString('vi-VN') + ' VNĐ', suffixBold: true });
        addParagraph(grossRuns.text, { runs: grossRuns.runs, size: 10.5, before: 2, after: 0 });
        addParagraph(discRuns.text, { runs: discRuns.runs, size: 10.5, before: 0, after: 2 });
      }
      if (record.paymentNotes) {
        addParagraph(record.paymentNotes, { size: 10.5, before: 2, after: 3 });
      }

      var terms = record.terms || [];
      if (record.templateVersion === 'hamper-2026') {
        addTerms(terms);
      } else {
        addTerms(terms.slice(0, Math.min(4, terms.length)));
        addParagraph('ĐIỀU 7: PHẠT VI PHẠM VÀ BỒI THƯỜNG THIỆT HẠI', { heading: DocumentApp.ParagraphHeading.HEADING2, bold: true, italic: false, size: 11, before: 6, after: 1 });
        addParagraph('ARTICLE 7: PENALTIES AND INDEMNIFICATION', { bold: true, italic: true, size: 11, before: 0, after: 4 });
        addBilingualClauseLines_(
          '7.1 Các Bên cam kết thực hiện đúng các điều khoản trong Hợp đồng này. Bên vi phạm bất kỳ quy định nào của Hợp đồng sẽ bị phạt ' + record.penaltyPercent + '% (hoặc mức phạt cao nhất khác theo quy định của pháp luật Việt Nam tại từng thời điểm) trên giá trị phần nghĩa vụ Hợp đồng bị vi phạm và có trách nhiệm bồi thường toàn bộ thiệt hại, tổn thất (nếu có) cho Bên còn lại.\n' +
          '7.2 Các Bên phải bồi hoàn và giữ cho Bên kia, các công ty con và bên liên kết của Bên kia không chịu thiệt hại bởi các chi phí, phí tổn, tiền phạt, tổn thất, thiệt hại và khoản nợ phát sinh từ khiếu nại, yêu cầu thanh toán hoặc vụ kiện liên quan đến thông tin không chính xác, không đầy đủ, bất hợp pháp hoặc Hợp đồng này.',
          '7.1 The Parties undertake to comply with this Agreement. A Party that violates any provision shall pay a penalty of ' + record.penaltyPercent + '% (or another maximum penalty permitted by Vietnamese law from time to time) of the value of the breached obligation and compensate the other Party for all damages and losses (if any).\n' +
          '7.2 Each Party shall indemnify and hold the other Party, its subsidiaries and affiliates harmless from costs, expenses, fines, penalties, losses, damages and liabilities arising from claims, demands or actions resulting from inaccurate, incomplete or illegal information or otherwise relating to this Agreement.'
        );
        addTerms(terms.slice(Math.min(4, terms.length)));
      }

      var hasWitnessText = terms.some(function(t) { return /ĐỂ LÀM CHỨNG|IN WITNESS WHEREOF/i.test(String(t.textVi || '') + ' ' + String(t.textEn || '')); });
      if (!hasWitnessText) {
        addParagraph('ĐỂ LÀM CHỨNG, Hợp đồng này đã được lập và ký bởi người đại diện có thẩm quyền của Các Bên vào ngày ghi trên.', { align: H_ALIGN.JUSTIFY, size: 10.5, before: 6, after: 2 });
        addParagraph('IN WITNESS WHEREOF, the Parties hereto have caused the Agreement to be signed in their respective names by their duly authorized representatives as of the date written above.', { align: H_ALIGN.JUSTIFY, bold: false, italic: true, size: 10.5, before: 0, after: 8 });
      } else {
        addParagraph('', { after: 6 });
      }
      addSignatures();
    }
  }
  document.saveAndClose();
  var source = DriveApp.getFileById(document.getId());
  try {
    var mimeType = format === 'PDF' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    var extension = format === 'PDF' ? '.pdf' : '.docx';
    var blob = format === 'DOCX' && typeof ScriptApp !== 'undefined' && typeof ScriptApp.getOAuthToken === 'function'
      ? UrlFetchApp.fetch('https://docs.google.com/document/d/' + document.getId() + '/export?format=docx', {
          headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
        }).getBlob()
      : source.getAs(mimeType);
    blob.setName(safeName + extension);
    return DriveApp.createFile(blob);
  } finally {
    source.setTrashed(true);
  }
}

function exportFestiveContractDraft(token, payload, format, logo) {
  try {
    var exportActor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var whKey = String(payload && payload.festiveWarehouse || '').trim().toUpperCase();
    return quickappWithScopedLock_('FESTIVE_CONTRACT_EXPORT', {
      spreadsheet: ss,
      subKey: whKey ? ('DRAFT_' + whKey) : 'DRAFT',
      timeoutMs: 30000,
      ttlSeconds: 120
    }, function() {
      var warehouse = warehouseResolveAuthorizedFestiveWarehouse_(exportActor, payload.festiveWarehouse);
      var amount = Number(payload.contractAmount);
      if (!isFinite(amount) || amount < 0) throw new Error('Giá trị hợp đồng không hợp lệ.');
      var advance = Number(payload.advanceAmount || Math.round(amount * Number(payload.advancePercent || 0) / 100));
      var record = Object.assign({}, payload, { festiveWarehouse: warehouse.code, contractAmount: amount, advanceAmount: advance, balanceAmount: amount - advance,
        terms: festiveContractNormalizeTerms_(payload.terms || []) });
      var output = festiveContractBuildDocument_(record, null, format, logo);
      var saved = festiveRecordExport_(output, format, 'DRAFT', record, exportActor, '', amount);
      SpreadsheetApp.flush();
      return saved;
    });
  } catch (error) { return { success: false, message: String(error.message || error) }; }
}

function exportFestivePaymentRequest(token, contractId, format, amount, note, logo, options) {
  try {
    var exportActor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    var opts = options && typeof options === 'object' ? options : null;
    var actualLogo = logo;
    if (logo && typeof logo === 'object') {
      opts = logo;
      actualLogo = undefined;
    }
    return quickappWithScopedLock_('FESTIVE_CONTRACT_EXPORT', {
      spreadsheet: ss,
      subKey: String(contractId || '').trim(),
      timeoutMs: 30000,
      ttlSeconds: 120
    }, function() {
      var result = getFestiveContract(token, contractId);
      if (!result.success) throw new Error(result.message);
      amount = Number(amount);
      if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Số tiền đề nghị phải là số nguyên dương.');
      var rawDate = opts && opts.paymentDate ? String(opts.paymentDate).trim() : '';
      var paymentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      var goodsDesc = opts && opts.goodsDesc ? String(opts.goodsDesc).trim() : 'mặt hàng quà tặng / rượu';
      var payment = {
        amount: amount,
        note: String(note || 'Thanh toán hợp đồng số ' + result.contract.contractNumber),
        date: paymentDate,
        goodsDesc: goodsDesc || 'mặt hàng quà tặng / rượu'
      };
      var output = festiveContractBuildDocument_(result.contract, null, format, actualLogo, payment);
      var saved = festiveRecordExport_(output, format, 'PAYMENT', result.contract, exportActor, '', amount, payment.note);
      SpreadsheetApp.flush();
      return saved;
    });
  } catch (error) { return { success: false, message: String(error.message || error) }; }
}

function exportFestiveLiquidation(token, contractId, format, liquidationData, logo) {
  try {
    var exportActor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('FESTIVE_CONTRACT_EXPORT', {
      spreadsheet: ss,
      subKey: String(contractId || '').trim(),
      timeoutMs: 30000,
      ttlSeconds: 120
    }, function() {
      var result = getFestiveContract(token, contractId);
      if (!result.success) throw new Error(result.message);
      var contract = result.contract;
      var type = String(format || '').toUpperCase();
      if (type !== 'PDF' && type !== 'DOCX') throw new Error('VALIDATION: Chỉ hỗ trợ xuất PDF hoặc Word.');
      var data = liquidationData && typeof liquidationData === 'object' ? liquidationData : {};
      var rawDate = String(data.date || '').trim();
      var liqDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
      var deliveredAmount = data.deliveredAmount !== undefined && data.deliveredAmount !== '' ? Number(data.deliveredAmount) : Number(contract.contractAmount || 0);
      if (!isFinite(deliveredAmount) || deliveredAmount < 0) deliveredAmount = Number(contract.contractAmount || 0);
      var liquidationAmount = data.liquidationAmount !== undefined && data.liquidationAmount !== '' ? Number(data.liquidationAmount) : deliveredAmount;
      if (!isFinite(liquidationAmount) || liquidationAmount < 0) liquidationAmount = deliveredAmount;
      var paidAmount = data.paidAmount !== undefined && data.paidAmount !== '' ? Number(data.paidAmount) : Number(contract.advanceAmount || 0);
      if (!isFinite(paidAmount) || paidAmount < 0) paidAmount = Number(contract.advanceAmount || 0);
      var remainingAmount = Math.max(0, liquidationAmount - paidAmount);
      var liquidation = {
        date: liqDate,
        deliveredAmount: Math.round(deliveredAmount),
        liquidationAmount: Math.round(liquidationAmount),
        paidAmount: Math.round(paidAmount),
        remainingAmount: Math.round(remainingAmount)
      };
      var output = festiveContractBuildDocument_(contract, null, type, logo, null, liquidation);
      var saved = festiveRecordExport_(output, type, 'LIQUIDATION', contract, exportActor, contract.contractNumber + '-TL', liquidation.liquidationAmount, 'Biên bản nghiệm thu và thanh lý');
      SpreadsheetApp.flush();
      return saved;
    });
  } catch (error) {
    Logger.log('exportFestiveLiquidation error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function exportFestiveContract(token, contractId, format, logo) {
  try {
    var exportActor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('FESTIVE_CONTRACT_EXPORT', {
      spreadsheet: ss,
      subKey: String(contractId || '').trim(),
      timeoutMs: 30000,
      ttlSeconds: 120
    }, function() {
      var result = getFestiveContract(token, contractId);
      if (!result.success) throw new Error(result.message);
      var contract = result.contract;
      var type = String(format || '').toUpperCase();
      if (type !== 'PDF' && type !== 'DOCX') throw new Error('VALIDATION: Chỉ hỗ trợ xuất PDF hoặc Word.');
      var ref = type === 'PDF' ? contract.pdfFileId : contract.wordFileId;
      if (ref && logo === undefined) {
        var existingFile = DriveApp.getFileById(ref);
        if (!existingFile.isTrashed()) return { success: true, url: existingFile.getUrl(), fileId: ref };
      }
      var output = festiveContractBuildDocument_(contract, null, type, logo);
      var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACTS_SHEET_NAME, FESTIVE_CONTRACT_HEADERS_);
      var rows = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) !== String(contractId)) continue;
        warehouseResolveAuthorizedFestiveWarehouse_(purchaseRequireActor_(token), rows[i][3]);
        sheet.getRange(i + 1, type === 'PDF' ? 32 : 31).setValue(output.getId());
        break;
      }
      var saved = festiveRecordExport_(output, type, 'CONTRACT', contract, exportActor, '', contract.contractAmount);
      SpreadsheetApp.flush();
      return saved;
    });
  } catch (error) {
    Logger.log('exportFestiveContract error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function exportFestiveContractAppendix(token, appendixId, format, logo) {
  try {
    var exportActor = purchaseRequireActor_(token);
    var ss = getPurchaseSpreadsheet_();
    return quickappWithScopedLock_('FESTIVE_CONTRACT_EXPORT', {
      spreadsheet: ss,
      subKey: String(appendixId || '').trim(),
      timeoutMs: 30000,
      ttlSeconds: 120
    }, function() {
      var actor = purchaseRequireActor_(token);
      var sheet = festiveContractEnsureSheet_(FESTIVE_CONTRACT_APPENDICES_SHEET_NAME, FESTIVE_CONTRACT_APPENDIX_HEADERS_);
      var rows = sheet.getDataRange().getValues();
      var row = null;
      var rowNumber = -1;
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) === String(appendixId)) {
          row = rows[i];
          rowNumber = i + 1;
          break;
        }
      }
      if (!row) throw new Error('NOT_FOUND: Không tìm thấy phụ lục.');
      var contractResult = getFestiveContract(token, row[2]);
      if (!contractResult.success) throw new Error(contractResult.message);
      warehouseResolveAuthorizedFestiveWarehouse_(actor, row[3]);
      var appendix = festiveContractAppendixRead_(row);
      var type = String(format || '').toUpperCase();
      if (type !== 'PDF' && type !== 'DOCX') throw new Error('VALIDATION: Chỉ hỗ trợ xuất PDF hoặc Word.');
      var ref = type === 'PDF' ? appendix.pdfFileId : appendix.wordFileId;
      if (ref && logo === undefined) {
        var existingFile = DriveApp.getFileById(ref);
        if (!existingFile.isTrashed()) return { success: true, url: existingFile.getUrl(), fileId: ref };
      }
      var output = festiveContractBuildDocument_(contractResult.contract, appendix, type, logo);
      sheet.getRange(rowNumber, type === 'PDF' ? 12 : 11).setValue(output.getId());
      var saved = festiveRecordExport_(output, type, 'APPENDIX', contractResult.contract, exportActor, appendix.appendixNumber, appendix.revisedAmount);
      SpreadsheetApp.flush();
      return saved;
    });
  } catch (error) {
    Logger.log('exportFestiveContractAppendix error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  }
}

function updateFestiveOrderStatus(token, payload) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    if (!payload || !payload.orderNumber || !payload.action) {
      throw new Error('VALIDATION: Thiếu thông tin mã đơn hàng hoặc hành động cần thực hiện.');
    }
    var action = String(payload.action).toUpperCase();
    var orderNumber = String(payload.orderNumber).trim();
    var nowStr = formatIsoUtc_(new Date());

    lock.waitLock(10000);
    lockAcquired = true;
    var sheet = getFestiveOrdersSheet_();
    var data = sheet.getDataRange().getValues();
    var targetRowIdx = -1;

    for (var i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === orderNumber &&
          (!payload.warehouse || String(data[i][4]).trim().toUpperCase() === String(payload.warehouse).trim().toUpperCase())) {
        targetRowIdx = i + 1;
        break;
      }
    }

    if (targetRowIdx < 0) {
      throw new Error('NOT_FOUND: Không tìm thấy đơn hàng ' + orderNumber + ' trong sheet FESTIVE_ORDERS.');
    }

    // Status is column index 8 (Column I, 9th column 1-based)
    var STATUS_COL = 9;
    var NOTES_COL = 11;
    var UPDATED_COL = 12;

    var newStatus = 'UNALLOCATED';
    var noteMsg = '';
    if (action === 'RESERVE') {
      newStatus = 'RESERVED';
      noteMsg = 'Đã giữ chỗ tồn (Allocated)';
    } else if (action === 'DEDUCT') {
      var scope = warehouseResolveAuthorizedFestiveWarehouse_(actor, data[targetRowIdx - 1][4]).code;
      var reconciled = festiveReadReconciledOrders_(actor, scope).find(function(order) {
        return order.orderNumber === orderNumber && order.festiveWarehouse === scope;
      });
      var lines = reconciled && Object.values(reconciled.fulfillment);
      if (!lines || !lines.some(function(line) { return line.posted > 0; })) {
        throw new Error('VALIDATION: Chưa có phiếu xuất đã ghi sổ liên kết với đơn.');
      }
      newStatus = lines.every(function(line) { return line.remaining === 0; }) ? 'DEDUCTED' : 'RESERVED';
      noteMsg = newStatus === 'DEDUCTED' ? 'Đã xuất đủ hàng' : 'Đã xuất một phần, giữ chỗ số còn lại';
    } else if (action === 'RELEASE' || action === 'CANCEL') {
      newStatus = 'UNALLOCATED';
      noteMsg = 'Khách bỏ đơn - Đã hoàn trả tồn khả dụng';
    } else if (action === 'TRANSFER') {
      newStatus = 'UNALLOCATED';
      var targetOrder = String(payload.targetOrderNumber || '').trim();
      noteMsg = 'Đã chuyển tồn sang đơn ' + targetOrder;
      
      // Also update target order to RESERVED if found
      if (targetOrder) {
        for (var j = 1; j < data.length; j++) {
          if (String(data[j][0]).trim() === targetOrder) {
            sheet.getRange(j + 1, STATUS_COL).setValue('RESERVED');
            sheet.getRange(j + 1, NOTES_COL).setValue('Nhận tồn chuyển từ đơn ' + orderNumber);
            sheet.getRange(j + 1, UPDATED_COL).setValue(nowStr);
            break;
          }
        }
      }
    }

    sheet.getRange(targetRowIdx, STATUS_COL).setValue(newStatus);
    if (noteMsg) {
      sheet.getRange(targetRowIdx, NOTES_COL).setValue(noteMsg);
    }
    sheet.getRange(targetRowIdx, UPDATED_COL).setValue(nowStr);

    return {
      success: true,
      orderNumber: orderNumber,
      status: newStatus,
      message: 'Cập nhật trạng thái đơn ' + orderNumber + ' thành công: ' + noteMsg
    };
  } catch (error) {
    Logger.log('updateFestiveOrderStatus error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}
// --- QUẢN LÝ CẤU HÌNH GIẢM GIÁ (DISCOUNT CONFIG) ---


/* ==========================================================================
   PROMOTIONS & DISCOUNT CONFIGURATION API (discountConfig Sheet)
   Quản lý chương trình khuyến mãi, chiết khấu, voucher và chính sách giá
   ========================================================================== */

const DISCOUNT_CONFIG_SHEET_NAME = 'discountConfig';

const DEFAULT_DISCOUNT_CONFIG_ROWS = [];

function getDiscountConfigSheet_() {
  const ss = getPurchaseSpreadsheet_();
  let sheet = ss.getSheetByName(DISCOUNT_CONFIG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(DISCOUNT_CONFIG_SHEET_NAME);
    sheet.appendRow(["STT", "Tên chương trình", "Loại (PERCENT/FIXED)", "Giá trị", "Danh mục áp dụng", "Từ ngày", "Đến ngày", "Trạng thái (OPEN/CLOSE)", "Đơn tối thiểu"]);
    sheet.getRange("A1:I1").setFontWeight("bold").setBackground("#fb923c").setFontColor("white");
  }
  return sheet;
}

function getDiscountConfig(token) {
  return promotionCampaignListLegacy_(token);
}

/**
 * Đọc toàn bộ danh sách chương trình khuyến mãi (cả OPEN và CLOSE) phục vụ quản trị phân hệ Promotions
 */
function getPromotionCampaigns(token) {
  try {
    var campaigns = promotionCampaignList_(token);
    return {
      success: true,
      data: campaigns,
      total: campaigns.length
    };
  } catch (err) {
    return promotionCampaignErrorResult_(err, 'PROMOTION_LIST_FAILED');
  }
}

/**
 * Thêm mới hoặc Cập nhật chương trình khuyến mãi vào Google Sheets (discountConfig)
 */
function savePromotionCampaignItem(token, promo) {
  try {
    return promotionCampaignSave_(token, promo);
  } catch (err) {
    return promotionCampaignErrorResult_(err, 'PROMOTION_SAVE_FAILED');
  }
}

/**
 * Xóa một chương trình khuyến mãi khỏi Google Sheets (discountConfig)
 */
function deletePromotionCampaignItem(token, promoId, promoName) {
  try {
    return promotionCampaignDelete_(token, promoId, promoName);
  } catch (err) {
    return promotionCampaignErrorResult_(err, 'PROMOTION_DELETE_FAILED');
  }
}

/**
 * Bật/Tắt nhanh trạng thái OPEN / CLOSE của chương trình
 */
function togglePromotionCampaignStatus(token, promoId, newStatus) {
  try {
    return promotionCampaignToggle_(token, promoId, newStatus);
  } catch (err) {
    return promotionCampaignErrorResult_(err, 'PROMOTION_STATUS_FAILED');
  }
}

/* ==========================================================================
   PROMOTION SUB-MODULES API: FLASH SALE, GIFT COMBOS, VIP TIERS, ROI
   Quản lý chi tiết Flash Sale giờ vàng, Combo quà tặng BOGO, Hạng thẻ VIP và ROI
   ========================================================================== */

const FLASH_SALE_SHEET = 'Promo_FlashSale';
const GIFT_COMBOS_SHEET = 'Promo_GiftCombos';
const VIP_TIERS_SHEET = 'Promo_VipTiers';
const ROI_SHEET = 'Promo_ROI';
const PROMOTION_SUBMODULE_MANAGERS_ = ['admin', 'superadmin', 'manager', 'storemanager', 'store_manager'];

function promotionSubmodulesRequireManager_(token) {
  return purchaseRequireActor_(token, PROMOTION_SUBMODULE_MANAGERS_);
}

function promotionSubmodulesErrorResult_(error, fallbackCode) {
  const raw = String(error && error.message || error);
  const separator = raw.indexOf(':');
  return {
    success: false,
    code: separator > 0 ? raw.substring(0, separator) : fallbackCode,
    message: separator > 0 ? raw.substring(separator + 1).trim() : raw
  };
}

function promotionSubmodulesSheet_(spreadsheet, name, token) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    const result = getPromotionSubmodulesData(token);
    if (!result.success) throw new Error(result.code + ': ' + result.message);
    sheet = spreadsheet.getSheetByName(name);
  }
  if (!sheet) throw new Error('PROMOTION_SCHEMA: Không thể khởi tạo bảng phân hệ khuyến mãi.');
  return sheet;
}

function promotionSubmodulesFindRows_(data, columnIndex, value) {
  const normalized = String(value || '').trim().toLowerCase();
  const matches = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][columnIndex] || '').trim().toLowerCase() === normalized) matches.push(i);
  }
  return matches;
}

function promotionSubmodulesWithLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return callback();
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseError) {
      console.error('Unable to release promotion submodule lock: ' + String(releaseError && releaseError.message || releaseError));
    }
  }
}

function getPromotionSubmodulesData(token) {
  try {
    purchaseRequireActor_(token);
    const ss = getPurchaseSpreadsheet_();

    // 1. Flash Sale Sheet
    let flashSheet = promotionFlashSaleEnsureSheet_(ss, true);
    const flashList = [];
    const fData = flashSheet.getDataRange().getValues();
    for (let i = 1; i < fData.length; i++) {
      if (fData[i][1]) {
        const flashItem = promotionFlashSaleMapRow_(fData[i]);
        flashItem.sold = flashItem.campaignId ? promotionFlashSaleConsumption_(ss, flashItem.campaignId) : 0;
        flashList.push(flashItem);
      }
    }

    // 2. Structured, transaction-backed Gift/BOGO rules
    const giftList = promotionGiftRead_(ss);

    const loyaltyResult = promotionLoyaltyGetTiers_(token, ss);
    if (!loyaltyResult.success) throw new Error(loyaltyResult.code + ': ' + loyaltyResult.message);
    const vipList = loyaltyResult.vipTiers;

    // 4. ROI Analytics Sheet
    let roiSheet = ss.getSheetByName(ROI_SHEET);
    const roiList = [];
    if (!roiSheet) {
      roiSheet = ss.insertSheet(ROI_SHEET);
      roiSheet.appendRow(["STT", "Chiến dịch khuyến mãi", "Số lượng đơn", "Doanh số mang lại", "Chi phí chiết khấu", "Doanh số gia tăng", "Tỷ số ROI (%)", "Đánh giá hiệu quả", "Ghi chú"]);
      roiSheet.getRange("A1:I1").setFontWeight("bold").setBackground("#0d9488").setFontColor("white");
    }
    const rData = roiSheet.getDataRange().getValues();
    for (let i = 1; i < rData.length; i++) {
      if (rData[i][1]) {
        roiList.push({
          id: rData[i][0] || i,
          name: String(rData[i][1]).trim(),
          orders: Number(rData[i][2]) || 0,
          revenue: Number(rData[i][3]) || 0,
          cost: Number(rData[i][4]) || 0,
          incremental: Number(rData[i][5]) || 0,
          roi: String(rData[i][6] || '200%').trim(),
          rating: String(rData[i][7] || 'Tốt ⭐').trim(),
          note: String(rData[i][8] || '').trim()
        });
      }
    }

    return {
      success: true,
      flashSale: flashList,
      giftCombos: giftList,
      vipTiers: vipList,
      roiReports: roiList
    };
  } catch (err) {
    Logger.log("getPromotionSubmodulesData error: " + err.toString());
    return promotionSubmodulesErrorResult_(err, 'PROMOTION_SUBMODULE_READ_FAILED');
  }
}

function saveFlashSaleItem(token, item) {
  return promotionFlashSaleSave_(token, item);
}

function deleteFlashSaleItem(token, campaignIdOrSku) {
  return promotionFlashSaleDelete_(token, campaignIdOrSku);
}

function saveGiftComboItem(token, item, originalName) {
  return promotionGiftSave_(token, item, originalName);
}

function deleteGiftComboItem(token, campaignId) {
  return promotionGiftDelete_(token, campaignId);
}

function saveVipTierItem(token, item) {
  return promotionLoyaltySaveTier_(token, item);
}

function deleteVipTierItem(token, tierId) {
  return promotionLoyaltyDeleteTier_(token, tierId);
}

function saveRoiCampaignItem(token, item, originalName) {
  try {
    promotionSubmodulesRequireManager_(token);
    if (!item || typeof item !== 'object') throw new Error('INVALID_PROMOTION_ROI: Thiếu dữ liệu báo cáo ROI.');
    const name = String(item.name || '').trim();
    const orders = Number(item.orders);
    const rev = Number(item.revenue);
    const cost = Number(item.cost);
    if (!name || name.length > 200 || !isFinite(orders) || Math.floor(orders) !== orders || orders < 0 ||
        !isFinite(rev) || rev <= 0 || !isFinite(cost) || cost <= 0) {
      throw new Error('INVALID_PROMOTION_ROI: Tên, số đơn, doanh số hoặc chi phí không hợp lệ.');
    }
    const cleanOriginalName = String(originalName || name).trim();
    const incremental = rev - cost;
    const roiPct = Math.round(((rev - cost) / cost) * 100) + '%';
    const ss = getPurchaseSpreadsheet_();
    return promotionSubmodulesWithLock_(function() {
      const sheet = promotionSubmodulesSheet_(ss, ROI_SHEET, token);
      const data = sheet.getDataRange().getValues();
      const matches = promotionSubmodulesFindRows_(data, 1, cleanOriginalName);
      if (matches.length > 1) throw new Error('AMBIGUOUS_PROMOTION_ROI: Tên báo cáo trùng lặp; cần xử lý dữ liệu trước khi lưu.');
      const matchIndex = matches.length ? matches[0] : -1;
      const duplicateName = promotionSubmodulesFindRows_(data, 1, name).some(function(index) { return index !== matchIndex; });
      if (duplicateName) throw new Error('DUPLICATE_PROMOTION_ROI: Tên báo cáo đã tồn tại.');
      const row = [
        matchIndex >= 0 ? data[matchIndex][0] || matchIndex : data.length,
        name,
        orders,
        rev,
        cost,
        incremental,
        roiPct,
        String(item.rating || 'Tốt').trim().substring(0, 100),
        String(item.note || '').trim().substring(0, 500)
      ];
      if (matchIndex >= 0) sheet.getRange(matchIndex + 1, 1, 1, row.length).setValues([row]);
      else sheet.appendRow(row);
      return {
        success: true,
        message: 'Đã lưu Báo cáo ROI lên Google Sheets.',
        item: {
          id: row[0],
          name: row[1],
          orders: row[2],
          revenue: row[3],
          cost: row[4],
          incremental: row[5],
          roi: row[6],
          rating: row[7],
          note: row[8]
        }
      };
    });
  } catch (err) {
    return promotionSubmodulesErrorResult_(err, 'PROMOTION_ROI_SAVE_FAILED');
  }
}

function deleteRoiCampaignItem(token, name) {
  try {
    promotionSubmodulesRequireManager_(token);
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('INVALID_PROMOTION_ROI_NAME: Tên báo cáo là bắt buộc.');
    const ss = getPurchaseSpreadsheet_();
    const sheet = ss.getSheetByName(ROI_SHEET);
    if (!sheet) throw new Error('PROMOTION_ROI_NOT_FOUND: Không tìm thấy báo cáo cần xóa.');
    return promotionSubmodulesWithLock_(function() {
      const matches = promotionSubmodulesFindRows_(sheet.getDataRange().getValues(), 1, cleanName);
      if (matches.length !== 1) {
        throw new Error(matches.length ? 'AMBIGUOUS_PROMOTION_ROI: Tên báo cáo trùng lặp; không thể xóa an toàn.' : 'PROMOTION_ROI_NOT_FOUND: Không tìm thấy báo cáo cần xóa.');
      }
      sheet.deleteRow(matches[0] + 1);
      return { success: true, message: 'Đã xóa Báo cáo ROI.' };
    });
  } catch (err) {
    return promotionSubmodulesErrorResult_(err, 'PROMOTION_ROI_DELETE_FAILED');
  }
}
// --- HÀM TÍNH TỒN KHO ĐƠN GIẢN (CHỈ DỰA VÀO NHẬP - XUẤT) ---
function getSimpleInventoryFromLog(token, requestUserStore) {
  var actor = purchaseRequireActor_(token);
  var requestedStore = String(requestUserStore || actor.store || '').trim().toUpperCase();
  if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
  var ss = getPurchaseSpreadsheet_();
  var sheetLog = warehouseLedgerSheetsForScope_(ss, requestedStore)[0];
  if (!sheetLog) throw new Error('SCHEMA_MISMATCH: Không tìm thấy WarehouseLog.');
  
  // Map lưu kết quả: { "Mã hàng": { tên, đvt, số_lượng } }
  var stockMap = {};

  if (sheetLog) {
    var logData = warehouseLedgerDataForScope_(ss, requestedStore);
    
    // Bỏ dòng tiêu đề (Dòng 1)
    if (logData.length > 1) {
      
      // === CẤU HÌNH CỘT (Theo ảnh WarehouseLog bạn gửi) ===
      const IDX_ACTION = 1; // Cột B: Action Type (IMPORT/EXPORT)
      const IDX_CODE   = 2; // Cột C: Item Code
      const IDX_NAME   = 3; // Cột D: Item Name
      const IDX_UNIT   = 4; // Cột E: Unit
      const IDX_QTY    = 5; // Cột F: Quantity
      const IDX_BRANCH = 7; // Cột H: Branch (Mã Kho)
      const IDX_STATUS = 11;

      for (var i = 1; i < logData.length; i++) {
        var row = logData[i];
        
        // 1. Lọc theo Kho (Branch)
        var rowBranch = String(row[IDX_BRANCH] || "").trim(); 
        if (requestedStore === 'ALL'
          ? warehouseActorCanAccessWarehouse_(actor, rowBranch)
          : rowBranch.toUpperCase() === requestedStore) {
           
           var code = String(row[IDX_CODE]).trim();
           var action = String(row[IDX_ACTION]).toUpperCase().trim();
           var qty = Number(row[IDX_QTY]) || 0;
           var status = String(row[IDX_STATUS] || '').toUpperCase().trim();

           if (code) {
             // Khởi tạo nếu chưa có trong danh sách
             if (!stockMap[code]) {
               stockMap[code] = {
                 code: code,
                 name: row[IDX_NAME],
                 unit: row[IDX_UNIT],
                 pendingExportQty: 0, qty: 0
               };
             }

             // 2. Tính toán cộng trừ
             if (action === 'IMPORT' || action === 'RETURN' || action === 'TRANSFER_IN') {
                stockMap[code].qty += qty; // Nhập kho -> Cộng
             } else if (['EXPORT', 'XUẤT', 'PXK'].includes(action) && !['CANCELLED','CANCELED','VOID'].includes(status)) {
                if (!['DONE','COMPLETED','HOÀN THÀNH','POSTED'].includes(status)) stockMap[code].pendingExportQty += qty;
                stockMap[code].qty -= qty; // Xuất kho -> Trừ
             } else if (action === 'TRANSFER_OUT' &&
                        (status === 'DONE' || status === 'COMPLETED' || status === 'HOÀN THÀNH' || status === 'POSTED')) {
                stockMap[code].qty -= qty; // Chuyển kho chỉ ghi tồn sau khi hoàn tất
             }
           }
        }
      }
    }
  }

  // Chuyển từ Object sang Array để trả về Client
  var stockList = [];
  for (var key in stockMap) {
    // Chỉ trả về các mã có phát sinh giao dịch (hoặc tồn != 0 nếu muốn)
    // Ở đây trả về hết để thấy cả âm/dương
    stockList.push(stockMap[key]);
  }

  // Sắp xếp theo tên A-Z
  stockList.sort(function(a, b) {
     return (a.name || "").localeCompare(b.name || "");
  });

  return stockList;
}


/**
 * Hàm lấy dữ liệu xuất Excel:
 * 1. Lọc các Hamper đang treo (EXPORT + PENDING).
 * 2. Sắp xếp thứ tự Hamper theo ngày giao (DeliveryDate).
 * 3. Lấy thông tin Nhà Cung Cấp trực tiếp từ cột M trong Log (Cache).
 */
function getExportDataWithSortingAndVendor(token, requestUserStore) {
  var actor = purchaseRequireActor_(token);
  var requestedStore = String(requestUserStore || actor.store || '').trim().toUpperCase();
  if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
  var festiveMappings = warehouseFestiveMappingsOrEmpty_();
  var ss = getPurchaseSpreadsheet_();
  var logData = warehouseLedgerDataForScope_(ss, requestedStore);
  var masterSheet = ss.getSheetByName("Export") || ss.getSheetByName("Query result"); 
  
  // -----------------------------------------------------------------------
  // BƯỚC 1: XÂY DỰNG BẢN ĐỒ NCC TỪ MASTER DATA (LÀM GỐC)
  // Đảm bảo mọi mã hàng tồn tại trong hệ thống đều có NCC
  // -----------------------------------------------------------------------
  var masterVendorMap = {};
  var vendorMap = {}; // Map: { "MÃ_HÀNG": "TÊN_NCC" }
  
  if (masterSheet) {
    var mData = masterSheet.getDataRange().getValues();
    // Cấu hình cột Master: A=0 (Mã), AL=37 (NCC)
    const M_SKU_IDX = 0;   
    const M_VEN_IDX = 37; 

    for (var m = 1; m < mData.length; m++) {
      var mSku = mData[m][M_SKU_IDX];
      var mVen = mData[m][M_VEN_IDX];
      if (mSku && mVen) {
        var key = mSku.toString().trim().toUpperCase();
        masterVendorMap[key] = mVen.toString().trim();
      }
    }
  }

  // -----------------------------------------------------------------------
  // BƯỚC 2: QUÉT LOG ĐỂ LẤY HAMPER VÀ CẬP NHẬT NCC MỚI NHẤT (NẾU CÓ)
  // -----------------------------------------------------------------------
  var hamperMeta = {}; // Lưu thông tin Hamper để sort
  var productMap = {}; // Lưu số lượng chi tiết

  {
    var data = logData;
    
    const COL_ACTION   = 1;  // B
    const COL_SKU      = 2;  // C
    const COL_QTY      = 5;  // F
    const COL_PARTNER  = 8;  // I
    const COL_DELIVERY = 10; // K
    const COL_STATUS   = 11; // L
    const COL_VENDOR   = 12; // M (Cột NCC bạn đã chèn thủ công)

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var rowBranch = String(row[7] || '').trim().toUpperCase();
      if (requestedStore === 'ALL' ? !warehouseActorCanAccessWarehouse_(actor, rowBranch, festiveMappings) : rowBranch !== requestedStore) continue;
      var skuRaw = row[COL_SKU];
      if (!skuRaw) continue;

      var sku = skuRaw.toString().trim().toUpperCase();

      // --- LOGIC 1: CẬP NHẬT NCC TỪ LOG (QUAN TRỌNG) ---
      // Bất kể là IMPORT hay EXPORT, nếu dòng log này có NCC thì ưu tiên dùng nó
      // Điều này đảm bảo những dòng bạn đã chèn thủ công sẽ được sử dụng
      var logVendor = row[COL_VENDOR];
      if (logVendor && logVendor.toString().trim() !== "") {
          vendorMap[sku] = logVendor.toString().trim();
      } else if (masterVendorMap[sku]) {
          vendorMap[sku] = masterVendorMap[sku];
      }

      // --- LOGIC 2: LẤY DỮ LIỆU HAMPER ĐANG TREO ---
      var action = row[COL_ACTION];
      var status = row[COL_STATUS] ? row[COL_STATUS].toString().toUpperCase().trim() : "";
      var hName  = row[COL_PARTNER];

      // Chỉ lấy EXPORT và trạng thái PENDING/Rỗng
      if (action === "EXPORT" && (status === "" || status === "PENDING") && hName) {
          hName = hName.toString().trim();
          var qty = Number(row[COL_QTY]) || 0;
          
          // Xử lý ngày giao để sắp xếp cột
          var dDate = row[COL_DELIVERY];
          var timeValue = (dDate instanceof Date) ? dDate.getTime() : 9999999999999;
          
          if (!hamperMeta[hName]) {
            hamperMeta[hName] = timeValue;
          } else if (timeValue < hamperMeta[hName]) {
            hamperMeta[hName] = timeValue; // Giữ ngày sớm nhất
          }

          // Cộng dồn số lượng Hamper
          if (!productMap[sku]) productMap[sku] = {};
          if (!productMap[sku][hName]) productMap[sku][hName] = 0;
          productMap[sku][hName] += qty;
      }
    }
  }

  // Sắp xếp tên cột Hamper
  var sortedNames = Object.keys(hamperMeta).sort(function(a, b) {
    return hamperMeta[a] - hamperMeta[b];
  });

  return {
    hamperNames: sortedNames,
    hamperDetails: productMap,
    vendorMap: vendorMap // Map này giờ chứa đầy đủ NCC của cả kho
  };
}

function getWarehouseLogHistory(token, filterStore, fromDateStr, toDateStr) {
  var actor = purchaseRequireActor_(token);
  var requestedBranch = String(filterStore || 'ALL').trim().toUpperCase();
  if (requestedBranch !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedBranch);
  try {
    var ss = getPurchaseSpreadsheet_();
    var data = warehouseLedgerDataForScope_(ss, requestedBranch);
    
    // Nếu chỉ có header (ít hơn 2 dòng) thì trả về rỗng
    if (data.length < 2) return [];

    // --- FIX: Parse Date thủ công (DD/MM/YYYY) để tránh lỗi Invalid Date ---
    var parseDate = function(str) {
      if (!str) return null;
      var parts = str.split('/');
      if (parts.length === 3) {
        // parts[0]=DD, parts[1]=MM, parts[2]=YYYY
        // Lưu ý: Tháng trong JS bắt đầu từ 0
        return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
      }
      return null;
    };

    var fromDate = parseDate(fromDateStr);
    if (fromDate) fromDate.setHours(0, 0, 0, 0);

    var toDate = parseDate(toDateStr);
    if (toDate) toDate.setHours(23, 59, 59, 999);
    
    // Check quyền Admin để trả về flag canEdit
    var isUserAdmin = actor.isGlobal === true;

    var result = [];

    // Duyệt ngược từ cuối lên đầu (bỏ dòng header index 0)
    for (var i = data.length - 1; i >= 1; i--) {
      var row = data[i];
      
      // 1. Lọc theo Kho (Cột H - Index 7)
      var rowBranch = String(row[7] || "").trim();
      if (!warehouseActorCanAccessWarehouse_(actor, rowBranch)) {
        continue;
      }
      if (requestedBranch !== 'ALL' && rowBranch.toUpperCase() !== requestedBranch) {
        continue;
      }

      // 2. Lọc theo Ngày (Cột A - Index 0)
      if (fromDate || toDate) {
        var rowTime = row[0];
        var rDate = (rowTime instanceof Date) ? rowTime : new Date(rowTime);
        
        // Kiểm tra ngày hợp lệ
        if (!isNaN(rDate.getTime())) {
           if (fromDate && rDate < fromDate) continue;
           if (toDate && rDate > toDate) continue;
        }
      }

      // 3. Mapping dữ liệu (Ép kiểu String/Number để tránh lỗi Null khi gửi về Client)
      result.push({
        timestamp: (row[0] instanceof Date) 
                   ? Utilities.formatDate(row[0], Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss") 
                   : String(row[0] || ""),
        action: String(row[1] || ""),         
        code: String(row[2] || ""),           
        name: String(row[3] || ""),           
        unit: String(row[4] || ""),           
        qty: Number(row[5]) || 0,            
        user: String(row[6] || ""),           
        branch: String(row[7] || ""),         
        partner: String(row[8] || ""),        
        note: String(row[9] || ""),           
        deliveryDate: (row[10] instanceof Date) 
                      ? Utilities.formatDate(row[10], Session.getScriptTimeZone(), "yyyy-MM-dd") 
                      : String(row[10] || ""),
        status: String(row[11] || ""),
        vendor: String(row[12] || ""),
        canEdit: isUserAdmin
      });
    }

    return result;

  } catch (e) {
    Logger.log("Lỗi tại getWarehouseLogHistory: " + e.toString());
    return []; // Trả về mảng rỗng nếu lỗi để không treo Client
  }
}

/**
 * Helper: return assigned store code for the currently active user (or empty string).
 */
function getStoreForActiveUser() {
  try {
    var info = getCurrentUserBranchDetails();
    if (info && info.code) return String(info.code).toString().trim();
    return "";
  } catch (e) {
    Logger.log('getStoreForActiveUser error: ' + e.toString());
    return "";
  }
}

/**
 * Ensure the given sheet has a header column named `Store`.
 * If a preferred header (e.g. 'Staff') exists, insert the Store column after it;
 * otherwise append a new column at the end and set header value.
 */
function ensureStoreColumn(sheet, preferredAfterHeader) {
  try {
    if (!sheet) return;
    const headerRange = sheet.getRange(1, 1, 1, sheet.getLastColumn());
    const headers = headerRange.getValues()[0].map(h => String(h || '').trim());
    // If already present, nothing to do. Also treat existing 'branch'/'warehouse' as an existing store column.
    const idxStore = headers.findIndex(h => h.toLowerCase() === 'store');
    const idxBranch = headers.findIndex(h => h.toLowerCase() === 'branch' || h.toLowerCase() === 'branch name');
    const idxWarehouse = headers.findIndex(h => h.toLowerCase() === 'warehouse');
    if (idxStore > -1) return;
    // If Branch or Warehouse column exists, do NOT insert a new Store column to avoid shifting existing columns.
    if (idxBranch > -1 || idxWarehouse > -1) return;

    // Try to find preferred header
    let insertAfter = -1;
    if (preferredAfterHeader) {
      insertAfter = headers.findIndex(h => h.toLowerCase() === String(preferredAfterHeader).toLowerCase());
    }

    if (insertAfter > -1) {
      // insert a column after (1-based index = insertAfter+1)
      sheet.insertColumnAfter(insertAfter + 1);
      sheet.getRange(1, insertAfter + 2).setValue('Store');
    } else {
      // Append at end
      const newCol = sheet.getLastColumn() + 1;
      sheet.getRange(1, newCol).setValue('Store');
    }
  } catch (e) {
    Logger.log('ensureStoreColumn error: ' + e.toString());
  }
}

/**
 * Diagnostic wrapper for WarehouseLog history.
 * Returns detailed info to help debug null/empty responses.
 */
function getWarehouseLogHistoryDiagnostic_() {
  try {
    var ss = getPurchaseSpreadsheet_();
    var sheet = ss.getSheetByName("WarehouseLog");

    var info = { sheetExists: !!sheet, success: true };
    if (!sheet) {
      info.data = [];
      info.message = "Sheet WarehouseLog not found";
      info.sheetNames = ss.getSheets().map(s => s.getName());
      return info;
    }

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    info.lastRow = lastRow;
    info.lastCol = lastCol;

    if (lastRow < 2) {
      info.data = [];
      info.message = "Sheet has no data rows";
      return info;
    }

    var data = warehouseLedgerDataForScope_(ss, 'ALL');
    // Prepare same mapping as getWarehouseLogHistory
    data.shift();
    data.reverse();
    var result = data.map(function(row) {
      return {
        timestamp: (row[0] instanceof Date) ? Utilities.formatDate(row[0], Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm:ss") : row[0],
        action: row[1], code: row[2], name: row[3], unit: row[4], qty: row[5], user: row[6], branch: row[7], partner: row[8], note: row[9],
        deliveryDate: (row[10] instanceof Date) ? Utilities.formatDate(row[10], Session.getScriptTimeZone(), "yyyy-MM-dd") : row[10],
        status: row[11], vendor: row[12]
      };
    });

    info.data = result;
    info.sample = result.slice(0,5);
    return info;
  } catch (e) {
    Logger.log("Error getWarehouseLogHistoryDiagnostic: " + e.toString());
    return { success: false, error: e.toString() };
  }
}
/**
 * Hàm lấy thông tin Kho của User đang đăng nhập
 * Logic: Email -> Sheet 'Users' -> Lấy Mã Kho -> Sheet 'Config_Warehouse' -> Lấy Chi tiết
 */
/* =========================================================
   SERVER: LẤY KHO THEO USER (PHIÊN BẢN CHỐNG LỖI KHOẢNG TRẮNG)
   ========================================================= */
/* =========================================================
   SERVER: LẤY KHO THEO USER (FIX LỖI CỘT CONFIG)
   ========================================================= */
function getCurrentUserBranchDetails(token) {
  const actor = purchaseRequireActor_(token);
  const branch = warehouseConfiguredBranches_().find(function(item) {
    return actor.isGlobal || actor.allowedStores.indexOf(item.code) !== -1;
  });
  if (!branch) throw new Error('BRANCH_CONFIGURATION: Không có chi nhánh được cấp quyền trong Config_Warehouse.');
  return {
    code: branch.code,
    name: branch.name,
    warehouse: branch.warehouse,
    site: branch.site,
    isAdmin: actor.isGlobal
  };
}
/* =========================================================
   BACKEND: CẬP NHẬT NGÀY GIAO HÀNG
   ========================================================= */
function updateOrderDeliveryDate(token, payload) {
  // payload: { customer: "Tên Khách", oldDate: "yyyy-MM-dd", newDate: "yyyy-MM-dd", storeCode: "MãKho" }
  var actor = purchaseRequireActor_(token, ['admin', 'superadmin', 'manager']);
  var branch = warehouseResolveAuthorizedWarehouse_(actor, payload && payload.storeCode);
  if (!payload || !String(payload.customer || '').trim()) throw new Error('VALIDATION: Thiếu khách hàng của đơn.');
  purchaseValidateDate_(payload.oldDate, 'Ngày giao cũ');
  purchaseValidateDate_(payload.newDate, 'Ngày giao mới');
  var ss = getPurchaseSpreadsheet_();
  var sheet = warehouseLedgerSheetForCode_(ss, branch.code);

  var data = sheet.getDataRange().getValues();
  var updatedCount = 0;
  
  // Cấu hình cột (Index tính từ 0)
  const IDX_BRANCH   = 7;  // Cột H: Mã kho
  const IDX_PARTNER  = 8;  // Cột I: Khách hàng
  const IDX_DELIVERY = 10; // Cột K: Ngày giao
  const IDX_ACTION   = 1;  // Cột B: Action (Chỉ sửa đơn EXPORT)

  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    if (String(row[13] || '').trim()) continue;
    
    // 1. Kiểm tra Kho
    var rowBranch = String(row[IDX_BRANCH] || "").trim();
    if (rowBranch.toUpperCase() !== branch.code) {
      continue;
    }

    // 2. Kiểm tra Action (Chỉ sửa lệnh Xuất)
    var action = String(row[IDX_ACTION]).toUpperCase();
    if (action !== 'EXPORT' && action !== 'XUẤT') continue;

    // 3. Kiểm tra Khách hàng
    var rowCustomer = String(row[IDX_PARTNER] || "").trim();
    if (rowCustomer !== payload.customer) continue;

    // 4. Kiểm tra Ngày cũ (So sánh String yyyy-MM-dd)
    var rowDate = row[IDX_DELIVERY];
    var rowDateStr = "";
    if (rowDate instanceof Date) {
      rowDateStr = Utilities.formatDate(rowDate, Session.getScriptTimeZone(), "yyyy-MM-dd");
    } else {
      rowDateStr = String(rowDate).substring(0, 10); // Cắt lấy yyyy-MM-dd nếu là text
    }

    if (rowDateStr === payload.oldDate) {
      // KHỚP -> CẬP NHẬT NGÀY MỚI
      // Cột K là cột thứ 11 (index 11 trong getRange, index 10 trong array)
      sheet.getRange(i + 1, 11).setValue(payload.newDate);
      updatedCount++;
    }
  }

  if (updatedCount > 0) {
    return { success: true, message: "Đã cập nhật " + updatedCount + " dòng sang ngày " + payload.newDate };
  } else {
    return { success: false, message: "Không tìm thấy đơn hàng phù hợp để sửa." };
  }
}
/* ==========================================================================
   TÍNH NĂNG: LỊCH GIAO HAMPER (MỚI)
   ========================================================================== */
function getHamperSchedule(token, requestUserStore) {
  var requestedWarehouse = String(requestUserStore || 'ALL').trim().toUpperCase();
  var response = getFestiveOrders(token, requestedWarehouse);
  if (!response || !response.success) {
    throw new Error(response && response.message || 'Không tải được danh sách đơn giỏ quà.');
  }

  function toDateValue(value) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return Utilities.formatDate(value, getSystemTimeZone_(), 'yyyy-MM-dd');
    }
    var text = String(value || '').trim();
    var iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
    var vn = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (vn) return vn[3] + '-' + ('0' + vn[2]).slice(-2) + '-' + ('0' + vn[1]).slice(-2);
    var parsed = new Date(text);
    return isNaN(parsed.getTime()) ? '' : Utilities.formatDate(parsed, getSystemTimeZone_(), 'yyyy-MM-dd');
  }

  var result = response.orders.map(function(order) {
    var items = Array.isArray(order.items) ? order.items : [];
    var status = String(order.status || '').trim().toUpperCase();
    if (['COMPLETED', 'DONE', 'DELIVERED'].indexOf(status) !== -1) status = 'COMPLETED';
    else if (['IN_TRANSIT', 'SHIPPING', 'DEDUCTED', 'SHIPPED'].indexOf(status) !== -1) status = 'IN_TRANSIT';
    else status = 'PENDING';
    var deliveryDate = toDateValue(order.deliveryDate || order.date);
    var dateParts = deliveryDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var dateDisplay = dateParts ? dateParts[3] + '/' + dateParts[2] + '/' + dateParts[1] : '—';
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      partner: order.customer,
      phone: order.phone,
      address: order.address,
      code: items.map(function(item) { return item.code; }).filter(Boolean).join(', '),
      name: items.map(function(item) { return item.name; }).filter(Boolean).join(', ') || 'Giỏ quà Festive',
      qty: Number(order.qty) || items.reduce(function(total, item) { return total + (Number(item.qty) || 0); }, 0),
      date: deliveryDate,
      dateDisplay: dateDisplay,
      shift: String(order.deliveryShift || ''),
      deliverer: String(order.deliverer || ''),
      branch: order.festiveWarehouse,
      festiveWarehouse: order.festiveWarehouse,
      status: status,
      items: items
    };
  });
  result.sort(function(a, b) {
    var dateA = a.date || '9999-12-31';
    var dateB = b.date || '9999-12-31';
    return dateA.localeCompare(dateB) || String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''));
  });
  return result;
}

function updateFestiveOrderDelivery(token, payload) {
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    var actor = purchaseRequireActor_(token);
    var orderNumber = String(payload && payload.orderNumber || '').trim();
    var action = String(payload && payload.action || '').trim().toUpperCase();
    if (!orderNumber || ['COMPLETE', 'RESCHEDULE'].indexOf(action) === -1) {
      throw new Error('VALIDATION: Thiếu mã đơn hàng hoặc thao tác giao hàng không hợp lệ.');
    }
    var deliveryDate = String(payload.deliveryDate || '').trim();
    if (action === 'RESCHEDULE' && !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
      throw new Error('VALIDATION: Ngày giao phải có định dạng YYYY-MM-DD.');
    }
    if (action === 'RESCHEDULE') {
      var dateParts = deliveryDate.split('-');
      var parsedDate = new Date(Number(dateParts[0]), Number(dateParts[1]) - 1, Number(dateParts[2]));
      if (parsedDate.getFullYear() !== Number(dateParts[0]) ||
          parsedDate.getMonth() !== Number(dateParts[1]) - 1 ||
          parsedDate.getDate() !== Number(dateParts[2])) {
        throw new Error('VALIDATION: Ngày giao không hợp lệ.');
      }
    }

    lock.waitLock(10000);
    lockAcquired = true;
    var sheet = getFestiveOrdersSheet_();
    var values = sheet.getDataRange().getValues();
    var rowNumber = -1;
    var orderWarehouse = '';
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][0] || '').trim().toUpperCase() === orderNumber.toUpperCase()) {
        rowNumber = i + 1;
        orderWarehouse = String(values[i][4] || '').trim().toUpperCase();
        break;
      }
    }
    if (rowNumber < 0) throw new Error('NOT_FOUND: Không tìm thấy đơn hàng ' + orderNumber + '.');
    if (orderWarehouse && orderWarehouse !== 'ALL') {
      warehouseResolveAuthorizedFestiveWarehouse_(actor, orderWarehouse);
    } else if (!actor.isGlobal) {
      throw new Error('FORBIDDEN: Chỉ quản trị viên toàn hệ thống được cập nhật đơn chưa gán kho Festive.');
    } else {
      warehouseResolveAuthorizedFestiveWarehouse_(actor, orderWarehouse || 'ALL');
    }

    var now = formatIsoUtc_(new Date());
    if (action === 'COMPLETE') {
      sheet.getRange(rowNumber, 9).setValue('COMPLETED');
    } else {
      sheet.getRange(rowNumber, 20).setValue(deliveryDate);
    }
    sheet.getRange(rowNumber, 12).setValue(now);
    return {
      success: true,
      orderNumber: orderNumber,
      status: action === 'COMPLETE' ? 'COMPLETED' : String(values[rowNumber - 1][8] || ''),
      deliveryDate: action === 'RESCHEDULE' ? deliveryDate : String(values[rowNumber - 1][19] || values[rowNumber - 1][1] || ''),
      message: action === 'COMPLETE' ? 'Đã hoàn tất giao đơn ' + orderNumber + '.' : 'Đã cập nhật ngày giao đơn ' + orderNumber + '.'
    };
  } catch (error) {
    Logger.log('updateFestiveOrderDelivery error: ' + error);
    return { success: false, message: String(error && error.message || error) };
  } finally {
    if (lockAcquired) lock.releaseLock();
  }
}

/* =========================================================
   TÍNH NĂNG: XỬ LÝ KIỂM KÊ (LOGIC MỚI - ATOMIC)
   Thay thế cho logic cũ bị chồng chéo giữa Client/Server
   ========================================================= */
function processStockTake(token, payload) {
  purchaseRequireActor_(token);
  return purchaseResult_(false, 'WORKFLOW_REQUIRED', 'Kiểm kê cần được tạo thành phiếu, chụp snapshot và gửi duyệt.');
}

/**
 * Lấy dữ liệu thống kê tổng quan cho Dashboard Hub
 */
function getDashboardStats(token, storeCode) {
  try {
    const actor = purchaseRequireActor_(token);
    const requestedStore = String(storeCode || actor.store || '').trim().toUpperCase();
    if (requestedStore !== 'ALL') warehouseResolveAuthorizedWarehouse_(actor, requestedStore);
    const festiveMappings = warehouseFestiveMappingsOrEmpty_();
    const branchAllowed = function(value) {
      const branch = String(value || '').trim().toUpperCase();
      return requestedStore === 'ALL'
        ? warehouseActorCanAccessWarehouse_(actor, branch, festiveMappings)
        : branch === requestedStore;
    };
    const ss = getPurchaseSpreadsheet_();
    let productCount = 0;
    try {
      const scriptCache = typeof CacheService !== 'undefined' && CacheService ? CacheService.getScriptCache() : null;
      const cachedCount = scriptCache ? scriptCache.get('DASHBOARD_PRODUCT_COUNT') : null;
      if (cachedCount !== null && cachedCount !== undefined && cachedCount !== '') {
        productCount = parseInt(cachedCount, 10) || 0;
      } else {
        const prodSheet = getMasterDataSheet_();
        if (prodSheet) {
          productCount = Math.max(0, prodSheet.getLastRow() - 1);
          if (scriptCache) scriptCache.put('DASHBOARD_PRODUCT_COUNT', String(productCount), 600);
        }
      }
    } catch (e) {}
    
    // Thống kê hóa đơn hôm nay (chỉ đọc tối đa 500 dòng cuối để tránh chậm)
    let todayInvoices = 0;
    const invSheet = ss.getSheetByName(INVOICE_SHEET);
    const activeTz = getSystemTimeZone_();
    const todayStr = Utilities.formatDate(new Date(), activeTz, "yyyy-MM-dd");
    if (invSheet && invSheet.getLastRow() > 1) {
      const lastRow = invSheet.getLastRow();
      const startRow = Math.max(2, lastRow - 499);
      const invoices = invSheet.getRange(startRow, 1, lastRow - startRow + 1, Math.min(6, invSheet.getLastColumn())).getValues();
      for (let i = 0; i < invoices.length; i++) {
        if (invoices[i][1] && branchAllowed(invoices[i][5])) {
          const dStr = Utilities.formatDate(new Date(invoices[i][1]), activeTz, "yyyy-MM-dd");
          if (dStr === todayStr) todayInvoices++;
        }
      }
    }
    
    // Thống kê warehouse logs hôm nay (chỉ đọc tối đa 500 dòng cuối)
    let todayWarehouseMoves = 0;
    const whSheet = ss.getSheetByName('WarehouseLogs');
    if (whSheet && whSheet.getLastRow() > 1) {
      const lastRow = whSheet.getLastRow();
      const startRow = Math.max(2, lastRow - 499);
      const moves = whSheet.getRange(startRow, 1, lastRow - startRow + 1, Math.min(8, whSheet.getLastColumn())).getValues();
      for (let i = 0; i < moves.length; i++) {
        if (moves[i][0] && branchAllowed(moves[i][7])) {
          const dStr = Utilities.formatDate(new Date(moves[i][0]), activeTz, "yyyy-MM-dd");
          if (dStr === todayStr) todayWarehouseMoves++;
        }
      }
    }

    return {
      success: true,
      productCount: productCount,
      todayInvoices: todayInvoices,
      todayWarehouseMoves: todayWarehouseMoves,
      store: requestedStore
    };
  } catch (err) {
    Logger.log("getDashboardStats error: " + err);
    return { success: false, error: err.toString(), productCount: 0, todayInvoices: 0, todayWarehouseMoves: 0 };
  }
}

/* ==========================================================================
   PHÂN HỆ TRỢ LÝ AI (ENTERPRISE AI ASSISTANT BACKEND)
   Hỗ trợ tra cứu Sheet "Query result", xử lý ngữ cảnh & Workflow Automation
   ========================================================================== */

/**
 * Server-side helper để trợ lý AI tìm kiếm sản phẩm trực tiếp từ Sheet "Query result"
 * @param {string} query Từ khoá tìm kiếm (Mã sản phẩm, tên, barcode, thương hiệu...)
 * @param {number} limit Giới hạn kết quả trả về
 * @return {Array<Object>} Danh sách sản phẩm phù hợp
 */
function aiSearchProducts(query, limit) {
  try {
    const lim = Number(limit) || 10;
    const all = getAllDataForCacheInternal_();
    if (!all || all.length === 0) return [];
    
    if (!query || String(query).trim() === '') {
      return all.slice(0, lim);
    }

    const q = String(query).toLowerCase().trim();
    const results = [];

    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      const pId = String(p.i || '').toLowerCase();
      const pRaw = String(p.rawId || '').toLowerCase();
      const pBar = String(p.b || '').toLowerCase();
      const pVn = String(p.v || '').toLowerCase();
      const pEn = String(p.e || '').toLowerCase();
      const pBr = String(p.br || '').toLowerCase();

      if (pId === q || pBar === q || pRaw === q) {
        results.unshift(p); // Ưu tiên hàng đầu nếu khớp chính xác
      } else if (pId.includes(q) || pBar.includes(q) || pVn.includes(q) || pEn.includes(q) || pBr.includes(q)) {
        results.push(p);
      }

      if (results.length >= lim * 2) break;
    }

    return results.slice(0, lim);
  } catch(err) {
    Logger.log("aiSearchProducts error: " + err);
    return [];
  }
}

/**
 * Cung cấp tổng hợp tri thức nghiệp vụ cho Trợ lý AI
 * @return {Object} Toàn bộ cấu hình cửa hàng, chính sách chiết khấu, định lượng và workflow
 */
function aiGetBusinessContext() {
  try {
    const ss = getMasterSpreadsheet();
    let stores = [];
    let discounts = [];
    let warehouses = [];

    if (ss) {
      // 1. Cấu hình cửa hàng
      const storeSheet = ss.getSheetByName('StoreConfigs');
      if (storeSheet && storeSheet.getLastRow() > 1) {
        const sData = storeSheet.getDataRange().getValues();
        for (let i = 1; i < sData.length; i++) {
          if (sData[i][0]) {
            stores.push({
              username: sData[i][0],
              company: sData[i][1],
              address: sData[i][2],
              branch: sData[i][3],
              hotline: sData[i][5]
            });
          }
        }
      }

      // 2. Chính sách chiết khấu cận date
      const discSheet = ss.getSheetByName('discountConfig');
      if (discSheet && discSheet.getLastRow() > 1) {
        const dData = discSheet.getDataRange().getValues();
        for (let i = 1; i < dData.length; i++) {
          if (dData[i][1]) {
            discounts.push({
              program: dData[i][1],
              type: dData[i][2],
              value: dData[i][3],
              status: dData[i][7]
            });
          }
        }
      }

      // 3. Cấu hình kho & mã lý do
      const whSheet = ss.getSheetByName('Config_Warehouse');
      if (whSheet && whSheet.getLastRow() > 1) {
        const wData = whSheet.getDataRange().getValues();
        for (let i = 1; i < wData.length; i++) {
          if (wData[i][0]) {
            warehouses.push({
              store: wData[i][0],
              dept: wData[i][1],
              warehouse: wData[i][2],
              site: wData[i][3],
              reasonCode: wData[i][5]
            });
          }
        }
      }
    }

    return {
      success: true,
      stores: stores,
      discounts: discounts,
      warehouses: warehouses,
      reasonCodes: [
        { code: "CO01", name: "Damaged - Hàng hỏng" },
        { code: "CO02", name: "Expired Date - Hàng hết hạn" },
        { code: "CO03", name: "Stock Correction - Điều chỉnh kiểm kê" },
        { code: "B120", name: "Others material - Vật tư khác" }
      ]
    };
  } catch(err) {
    Logger.log("aiGetBusinessContext error: " + err);
    return { success: false, error: err.toString() };
  }
}

/**
 * Server-side helper để truy vấn tri thức Enterprise RAG từ Supabase
 * @param {string} query Từ khoá tìm kiếm
 * @param {number} limit Số lượng tài liệu cần lấy
 * @return {Array<Object>} Kết quả từ bảng context_memory
 */
function aiQuerySupabaseRag(query, limit) {
  try {
    const lim = Number(limit) || 3;
    const supabaseUrl = "https://fhgzkztnaetjemcchvnk.supabase.co";
    const supabaseKey = "sb_publishable_SobMvvcr-xO9QgaavOvJBQ_ptX8QWq0";
    
    if (!query || String(query).trim() === '') return [];

    const encoded = encodeURIComponent(String(query).trim());
    const endpoint = supabaseUrl + "/rest/v1/context_memory?or=(domain_knowledge.ilike.*" + encoded + "*,topic.ilike.*" + encoded + "*)&limit=" + lim;
    
    const options = {
      method: "get",
      headers: {
        "apikey": supabaseKey,
        "Authorization": "Bearer " + supabaseKey
      },
      muteHttpExceptions: true
    };

    const response = UrlFetchApp.fetch(endpoint, options);
    if (response.getResponseCode() === 200) {
      return JSON.parse(response.getContentText());
    }
    return [];
  } catch(err) {
    Logger.log("aiQuerySupabaseRag error: " + err);
    return [];
  }
}

/**
 * Server-side helper truy vấn trực tiếp tri thức RAG từ các sheet trong Master Data
 * (FoodSafetyLog, Query result, BOM_Config, Config_Warehouse) thay vì truy vấn trong Supabase
 * @param {string} queryStr Từ khoá tìm kiếm
 * @param {number} limit Số lượng kết quả
 * @return {Array<Object>} Danh sách tài liệu tri thức RAG từ Google Sheets
 */
function querySheetsMasterDataRag(queryStr, limit) {
  try {
    const lim = Number(limit) || 5;
    const cleanQ = String(queryStr || '').toLowerCase().trim();
    if (!cleanQ) return [];

    const ss = getPurchaseSpreadsheet_() || getPurchaseSpreadsheet_();
    if (!ss) return [];

    const results = [];

    // 1. Quét Sheet FoodSafetyLog (Sổ kiểm thực 3 bước ATTP)
    const safetySheet = ss.getSheetByName(SAFETY_SHEET || "FoodSafetyLog");
    if (safetySheet && safetySheet.getLastRow() > 1) {
      const data = safetySheet.getDataRange().getValues();
      for (let i = 1; i < data.length && results.length < lim; i++) {
        const row = data[i];
        const rowStr = row.join(' ').toLowerCase();
        if (rowStr.includes(cleanQ) || cleanQ.includes('foodsafetylog') || cleanQ.includes('kiem thuc') || cleanQ.includes('so 3 buoc')) {
          results.push({
            sheet_source: "Sheet FoodSafetyLog",
            topic: "Nhật ký kiểm thực 3 bước ATTP: " + (row[3] || row[2] || 'Mặt hàng'),
            domain_knowledge: "Dòng kiểm thực ngày " + row[0] + " lúc " + row[1] + ": Mã " + row[2] + " - Tên: " + row[3] + " | ĐVT: " + row[4] + " | Số lượng: " + row[5] + " | Brand: " + row[8] + " | Xuất xứ: " + row[9] + " | Store: " + row[11],
            system_rules: ["Lưu mẫu thức ăn tối thiểu 24 giờ ở nhiệt độ dưới 5 độ C"]
          });
        }
      }
    }

    // 2. Quét Sheet Config_Warehouse nếu liên quan kho
    if (cleanQ.includes('kho') || cleanQ.includes('movement') || cleanQ.includes('co01') || cleanQ.includes('co02') || cleanQ.includes('site') || cleanQ.includes('dept')) {
      const whSheet = ss.getSheetByName(WAREHOUSE_CONFIG || "Config_Warehouse");
      if (whSheet && whSheet.getLastRow() > 1) {
        const whData = whSheet.getDataRange().getValues();
        for (let i = 1; i < whData.length && results.length < lim; i++) {
          const row = whData[i];
          const rowStr = row.join(' ').toLowerCase();
          if (rowStr.includes(cleanQ) || cleanQ.includes('kho')) {
            results.push({
              sheet_source: "Sheet Config_Warehouse",
              topic: "Cấu hình kho luân chuyển: " + row[0],
              domain_knowledge: "Chi nhánh " + row[0] + ": Dept " + row[1] + " | Warehouse " + row[2] + " | Site " + row[3],
              system_rules: ["Phiếu xuất kho bắt buộc đúng Site, Dept, Warehouse"]
            });
          }
        }
      }
    }

    return results;
  } catch(err) {
    Logger.log("querySheetsMasterDataRag error: " + err);
    return [];
  }
}

function aiQuerySheetsMasterDataRag(query, limit) {
  return querySheetsMasterDataRag(query, limit);
}

/**
 * Khởi tạo toàn bộ CSDL và cấu trúc bảng Google Sheets cho các phân hệ ERP:
 * - Bán hàng (Sales): SalesOrders, SalesOrderLines, SalesContracts, SalesReturns, SalesRebates, SalesConsignments, SalesBlanketOrders
 * - Mua hàng (Purchase): PurchaseOrders, PurchaseReceipts, PurchaseActionLog
 * - Kho vận (Warehouse): WarehouseVouchers, WarehouseVoucherLines, WarehouseLog
 * - Kế toán & Quỹ (Accounting & Cash): CashBook, AccountingReceipts, AccountingPayments, ShiftReconciliations, BankStatements, VatInvoices
 * - Báo cáo & BI (Reports): Đọc trực tiếp từ CSDL Sheets không dùng dữ liệu giả lập
 */
function setupErpMasterSheets(token) {
  try {
    const results = {};
    if (typeof partnersEnsureSheet_ === 'function') {
      const partnersSheet = partnersEnsureSheet_(true);
      results.partners = partnersSheet
        ? { success: true, message: 'Khởi tạo cấu trúc đối tác thành công.' }
        : { success: false, message: 'Không thể khởi tạo bảng Partners.' };
    }
    if (typeof setupSalesBackend === 'function') {
      results.sales = setupSalesBackend(token);
    }
    if (typeof setupPurchaseBackend === 'function') {
      results.purchase = setupPurchaseBackend(token);
    }
    if (typeof setupWarehouseVoucherBackend === 'function') {
      results.warehouse = setupWarehouseVoucherBackend(token);
    }
    if (typeof setupAccountingBackend === 'function') {
      results.accounting = setupAccountingBackend(token);
    }
    if (typeof setupReportsBackend === 'function') {
      results.reports = setupReportsBackend(token);
    }
    if (typeof setupRetailPosSheets === 'function') {
      results.pos = setupRetailPosSheets(token);
    }
    if (typeof setupProductionBackend === 'function') {
      results.production = setupProductionBackend(token);
    }
    if (typeof setupTaxBackend === 'function') {
      results.tax = setupTaxBackend(token);
    }
    if (typeof setupSystemBackend === 'function') {
      results.system = setupSystemBackend(token);
    }
    if (typeof setupSchemasBackend === 'function') {
      results.schemas = setupSchemasBackend(token);
    }

    var failedModules = Object.keys(results).filter(function(moduleName) {
      return results[moduleName] && results[moduleName].success === false;
    });
    if (failedModules.length) {
      return {
        success: false,
        message: 'Khởi tạo chưa hoàn tất: ' + failedModules.join(', ') + '.',
        results: results
      };
    }

    return {
      success: true,
      message: 'Đã hoàn tất cấu trúc dữ liệu toàn bộ phân hệ ERP trên Google Sheets.',
      results: results
    };
  } catch (error) {
    return {
      success: false,
      message: 'Lỗi thiết lập hệ thống bảng ERP: ' + (error && error.message ? error.message : String(error))
    };
  }
}


// ==========================================================================
// PHÂN HỆ QUẢN LÝ HẠN SỬ DỤNG & XUẤT KHO THEO CHUẨN FEFO (FIRST EXPIRED, FIRST OUT)
// Hỗ trợ tự động tạo sheet FEFO_Inventory, phân quyền theo kho và nhập lẻ / nhập hàng loạt
// ==========================================================================

function initOrGetFefoSheet_(ss) {
  const sheetName = "FEFO_Inventory";
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    const headers = [
      "ID",
      "Mã SKU",
      "Mã Barcode",
      "Tên Hàng Hóa",
      "Đơn Vị Tính",
      "Ngành Hàng",
      "Nhà Cung Cấp",
      "Số Lô (Lot/Batch)",
      "Mã Kho Lưu Trữ",
      "Vị Trí Kệ / Bin",
      "Ngày Sản Xuất (NSX)",
      "Hạn Sử Dụng (HSD)",
      "Số Lượng Tồn Lô",
      "Đơn Giá Tham Chiếu",
      "Thành Tiền Ước Tính",
      "Ghi Chú Kiểm Tra",
      "Ngày Kiểm Kê Gần Nhất",
      "Người Kiểm Kê",
      "Người Tạo",
      "Ngày Tạo",
      "Trạng Thái"
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setBackground("#064e3b")
      .setFontColor("#ffffff")
      .setFontWeight("bold")
      .setFontSize(10)
      .setHorizontalAlignment("center");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getFefoBatchesData(token, filterBranch) {
  try {
    const actor = purchaseRequireActor_(token);
    const requestedBranch = String(filterBranch || 'ALL').trim().toUpperCase();
    if (requestedBranch !== 'ALL') {
      warehouseResolveAuthorizedWarehouse_(actor, requestedBranch);
    }
    const ss = getPurchaseSpreadsheet_();
    const sheet = initOrGetFefoSheet_(ss);
    const data = sheet.getDataRange().getValues();
    const batches = [];
    const allocationsByBatch = fefoPostedAllocationTotals_(ss, true);

    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r[0] && !r[1]) continue;
      const branch = String(r[8] || '').trim().toUpperCase();

      // Phân quyền theo kho cho tài khoản được gán
      if (!branch || !warehouseActorCanAccessWarehouse_(actor, branch)) {
        continue;
      }
      if (requestedBranch !== 'ALL' && branch !== requestedBranch) {
        continue;
      }

      const quantity = Number(r[12]) || 0;
      batches.push({
        id: String(r[0] || ''),
        sku: String(r[1] || ''),
        barcode: String(r[2] || ''),
        name: String(r[3] || ''),
        unit: String(r[4] || 'Cái'),
        category: String(r[5] || 'Khác'),
        supplier: String(r[6] || ''),
        lot: String(r[7] || ''),
        branch: branch,
        location: String(r[9] || ''),
        mfgDate: r[10] instanceof Date ? Utilities.formatDate(r[10], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(r[10] || ''),
        expDate: r[11] instanceof Date ? Utilities.formatDate(r[11], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(r[11] || ''),
        quantity: quantity,
        availableQuantity: Math.max(0, quantity - (allocationsByBatch[String(r[0] || '').trim()] || 0)),
        price: Number(r[13]) || 0,
        totalVal: Number(r[14]) || 0,
        notes: String(r[15] || ''),
        lastAuditDate: r[16] instanceof Date ? Utilities.formatDate(r[16], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(r[16] || ''),
        lastAuditBy: String(r[17] || ''),
        createdBy: String(r[18] || ''),
        createdDate: r[19] instanceof Date ? Utilities.formatDate(r[19], Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') : String(r[19] || ''),
        status: String(r[20] || 'ACTIVE')
      });
    }

    const allowedStores = getStoreListFromConfig(token);

    return {
      success: true,
      batches: batches,
      stores: allowedStores,
      actor: {
        username: actor.username,
        role: actor.role,
        isGlobal: actor.isGlobal,
        allowedStores: actor.allowedStores
      }
    };
  } catch (err) {
    Logger.log("getFefoBatchesData error: " + err);
    return { success: false, message: err.toString(), batches: [], stores: [] };
  }
}

const FEFO_ALLOCATIONS_SHEET_NAME_ = 'FEFO_Allocations';
const FEFO_ALLOCATIONS_HEADERS_ = [
  'VoucherId', 'VoucherNumber', 'BatchId', 'Sku', 'Lot', 'Branch',
  'Quantity', 'OrderNumber', 'CreatedAt', 'CreatedBy'
];

function fefoAllocationsSheet_(spreadsheet, createMissing) {
  var sheet = spreadsheet.getSheetByName(FEFO_ALLOCATIONS_SHEET_NAME_);
  if (!sheet && createMissing) {
    sheet = spreadsheet.insertSheet(FEFO_ALLOCATIONS_SHEET_NAME_);
    sheet.getRange(1, 1, 1, FEFO_ALLOCATIONS_HEADERS_.length).setValues([FEFO_ALLOCATIONS_HEADERS_]);
    sheet.setFrozenRows(1);
  }
  if (!sheet) return null;

  if (sheet.getLastRow() === 0) {
    if (!createMissing) throw new Error('SCHEMA_MISMATCH: FEFO_Allocations chưa có tiêu đề.');
    sheet.getRange(1, 1, 1, FEFO_ALLOCATIONS_HEADERS_.length).setValues([FEFO_ALLOCATIONS_HEADERS_]);
    sheet.setFrozenRows(1);
  } else {
    var headers = sheet.getRange(1, 1, 1, FEFO_ALLOCATIONS_HEADERS_.length).getValues()[0];
    for (var i = 0; i < FEFO_ALLOCATIONS_HEADERS_.length; i++) {
      if (String(headers[i] || '').trim() !== FEFO_ALLOCATIONS_HEADERS_[i]) {
        throw new Error('SCHEMA_MISMATCH: FEFO_Allocations cột ' + (i + 1) + ' không khớp.');
      }
    }
  }
  return sheet;
}

function fefoPostedAllocationTotals_(spreadsheet, includePending, excludeVoucherId) {
  var allocationSheet = fefoAllocationsSheet_(spreadsheet, false);
  if (!allocationSheet || allocationSheet.getLastRow() < 2) return {};

  var voucherSheet = spreadsheet.getSheetByName('WarehouseVouchers');
  if (!voucherSheet || voucherSheet.getLastRow() < 1) {
    throw new Error('SCHEMA_NOT_INITIALIZED: Không thể đối soát phân bổ FEFO với WarehouseVouchers.');
  }
  var voucherHeaders = voucherSheet.getRange(1, 1, 1, voucherSheet.getLastColumn()).getValues()[0]
    .map(function(value) { return String(value || '').trim(); });
  var voucherIdIndex = voucherHeaders.indexOf('Id');
  var statusIndex = voucherHeaders.indexOf('Status');
  var reversedIndex = voucherHeaders.indexOf('ReversedFromVoucherId');
  if (voucherIdIndex < 0 || statusIndex < 0) {
    throw new Error('SCHEMA_MISMATCH: WarehouseVouchers thiếu cột Id hoặc Status.');
  }
  var voucherData = voucherSheet.getLastRow() > 1
    ? voucherSheet.getRange(2, 1, voucherSheet.getLastRow() - 1, voucherHeaders.length).getValues()
    : [];
  var posted = Object.create(null);
  var reversed = Object.create(null);
  voucherData.forEach(function(row) {
    var id = String(row[voucherIdIndex] || '').trim();
    var status = String(row[statusIndex] || '').trim().toUpperCase();
    if (!id || (status !== 'POSTED' &&
        !(includePending && ['POSTING', 'RECOVERY_REQUIRED'].includes(status)))) return;
    if (id !== String(excludeVoucherId || '')) posted[id] = true;
    if (status === 'POSTED' && reversedIndex > -1) {
      var originalId = String(row[reversedIndex] || '').trim();
      if (originalId) reversed[originalId] = true;
    }
  });

  var totals = Object.create(null);
  var allocationRows = allocationSheet.getRange(2, 1, allocationSheet.getLastRow() - 1, FEFO_ALLOCATIONS_HEADERS_.length).getValues();
  allocationRows.forEach(function(row) {
    var voucherId = String(row[0] || '').trim();
    var batchId = String(row[2] || '').trim();
    var quantity = Number(row[6]);
    if (!voucherId || !batchId || !posted[voucherId] || reversed[voucherId] ||
        !isFinite(quantity) || quantity <= 0) return;
    totals[batchId] = (totals[batchId] || 0) + quantity;
  });
  return totals;
}

function getFestiveFefoData(token, warehouseCode) {
  try {
    var actor = purchaseRequireActor_(token);
    var requestedWarehouse = String(warehouseCode || 'ALL').trim().toUpperCase();
    if (requestedWarehouse !== 'ALL') {
      var knownMapping = warehouseFestiveMappingsOrEmpty_().some(function(item) {
        return item.code === requestedWarehouse;
      });
      if (!knownMapping) throw new Error('INVALID_BRANCH: Không tìm thấy kho Festive đã chọn.');
      warehouseResolveAuthorizedFestiveWarehouse_(actor, requestedWarehouse);
    }

    var ordersResult = getFestiveOrders(token, requestedWarehouse);
    if (!ordersResult || !ordersResult.success || !Array.isArray(ordersResult.orders)) {
      throw new Error(ordersResult && ordersResult.message || 'Không tải được đơn hàng Festive.');
    }
    var batchesResult = getFefoBatchesData(token, requestedWarehouse);
    if (!batchesResult || !batchesResult.success || !Array.isArray(batchesResult.batches)) {
      throw new Error(batchesResult && batchesResult.message || 'Không tải được danh sách lô FEFO.');
    }
    if (typeof getReleasedProductsMaster !== 'function' || typeof getReleasedProductsVendorsList !== 'function') {
      throw new Error('SCHEMA_NOT_INITIALIZED: Thiếu API danh mục sản phẩm hoặc nhà cung cấp.');
    }
    var productsResult = getReleasedProductsMaster(token);
    if (!productsResult || !productsResult.success || !Array.isArray(productsResult.data)) {
      throw new Error(productsResult && productsResult.message || 'Không tải được danh mục sản phẩm chuẩn.');
    }
    var vendorsResult = getReleasedProductsVendorsList(token);
    if (!vendorsResult || !vendorsResult.success || !Array.isArray(vendorsResult.data)) {
      throw new Error(vendorsResult && vendorsResult.message || 'Không tải được danh mục nhà cung cấp chuẩn.');
    }

    var productMap = Object.create(null);
    productsResult.data.forEach(function(product) {
      var code = String(product.productId || product.code || product.rawId || '').trim().toUpperCase();
      if (code) productMap[code] = product;
    });
    var vendorMap = Object.create(null);
    vendorsResult.data.forEach(function(vendor) {
      var code = String(vendor.id || vendor.code || '').trim().toUpperCase();
      if (code) vendorMap[code] = vendor;
    });
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var closedStatuses = ['CANCELLED', 'CANCELED', 'DELIVERED', 'COMPLETED', 'DONE', 'CLOSED', 'SHIPPED', 'RETURNED'];
    var orders = ordersResult.orders.filter(function(order) {
      return closedStatuses.indexOf(String(order.status || '').trim().toUpperCase()) === -1;
    }).map(function(order) {
      var warehouse = String(order.festiveWarehouse || requestedWarehouse).trim().toUpperCase();
      var sourceItems = Array.isArray(order.items) ? order.items : (Array.isArray(order.components) ? order.components : []);
      var items = sourceItems.map(function(item) {
        var code = String(item.code || item.productSku || item.sku || item.productId || '').trim();
        var product = productMap[code.toUpperCase()] || {};
        var supplierId = String(product.vendorId || product.supplierId || item.vendorId || '').trim();
        var supplier = vendorMap[supplierId.toUpperCase()] || {};
        var supplierFallback = String(item.vendorName || product.vendorName || '').trim();
        var reqQty = Number(item.qty !== undefined ? item.qty :
          (item.reqQty !== undefined ? item.reqQty : item.quantity)) || 0;
        var lots = batchesResult.batches.filter(function(batch) {
          if (String(batch.sku || '').trim().toUpperCase() !== code.toUpperCase() ||
              String(batch.branch || '').trim().toUpperCase() !== warehouse) return false;
          var available = Number(batch.availableQuantity);
          if (!isFinite(available) || available <= 0) return false;
          var status = String(batch.status || '').trim().toUpperCase();
          if (status && !['ACTIVE', 'AVAILABLE', 'NORMAL'].includes(status)) return false;
          var expiry = new Date(String(batch.expDate || '').slice(0, 10) + 'T00:00:00');
          return !isNaN(expiry.getTime()) && expiry >= today;
        }).map(function(batch) {
          var expiry = new Date(String(batch.expDate || '').slice(0, 10) + 'T00:00:00');
          var daysLeft = Math.ceil((expiry.getTime() - today.getTime()) / 86400000);
          return {
            id: batch.id,
            lot: batch.lot,
            exp: batch.expDate,
            daysLeft: daysLeft,
            stock: Number(batch.availableQuantity) || 0,
            status: daysLeft <= 150 ? 'NEAR' : 'SAFE',
            branch: batch.branch
          };
        }).sort(function(a, b) {
          return a.daysLeft - b.daysLeft || String(a.lot).localeCompare(String(b.lot));
        });
        return {
          code: code,
          name: String(product.nameVn || product.name || item.name || item.nameVn || code),
          unit: String(product.unit || item.unit || 'Cái'),
          reqQty: reqQty,
          vendorId: supplierId,
          vendorName: String(supplier.name || supplier.partnerName || product.vendorName || supplierFallback || supplierId),
          lots: lots
        };
      }).filter(function(item) { return item.code && item.reqQty > 0; });
      return {
        id: String(order.id || order.orderNumber || ''),
        orderNumber: String(order.orderNumber || order.id || ''),
        customer: String(order.customer || ''),
        deliveryDate: String(order.deliveryDate || order.date || ''),
        comboName: String(order.hamperName || order.comboName || (items.length + ' sản phẩm')),
        warehouse: warehouse,
        status: String(order.status || ''),
        items: items
      };
    }).filter(function(order) { return order.id && order.items.length; });

    return { success: true, warehouse: requestedWarehouse, orders: orders };
  } catch (error) {
    Logger.log('getFestiveFefoData error: ' + error);
    return { success: false, message: String(error && error.message || error), orders: [] };
  }
}

function saveFefoBatchEntry(token, batchData) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!batchData) throw new Error('Dữ liệu lô hàng không hợp lệ.');
    
    const branch = String(batchData.branch || '').trim().toUpperCase();
    if (!branch) throw new Error('Vui lòng chọn Kho / Chi nhánh lưu trữ.');
    
    // Kiểm tra phân quyền kho
    if (!actor.isGlobal && actor.allowedStores.indexOf(branch) === -1) {
      throw new Error('FORBIDDEN: Tài khoản của bạn không có quyền lưu vào kho [' + branch + '].');
    }

    const sku = String(batchData.sku || '').trim().toUpperCase();
    const lot = String(batchData.lot || '').trim();
    const expDate = String(batchData.expDate || '').trim();
    if (!sku) throw new Error('Mã SKU không được để trống.');
    if (!lot) throw new Error('Số Lô (Lot/Batch) không được để trống.');
    if (!expDate) throw new Error('Hạn sử dụng (HSD) không được để trống.');

    const qty = Number(batchData.quantity) || 0;
    const price = Number(batchData.price) || 0;
    const totalVal = qty * price;

    const ss = getPurchaseSpreadsheet_();
    const sheet = initOrGetFefoSheet_(ss);
    const data = sheet.getDataRange().getValues();

    let targetRowIndex = -1;
    let batchId = String(batchData.id || '').trim();

    if (batchId) {
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0] || '').trim() === batchId) {
          targetRowIndex = i + 1;
          break;
        }
      }
    }

    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
    if (!batchId) {
      batchId = 'LOT-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyMM') + '-' + Math.floor(1000 + Math.random() * 9000);
    }

    const row = [
      batchId,                                                 // 0: ID
      sku,                                                     // 1: SKU
      String(batchData.barcode || sku).trim(),                 // 2: Barcode
      String(batchData.name || '').trim(),                     // 3: Tên hàng hóa
      String(batchData.unit || 'Cái').trim(),                  // 4: ĐVT
      String(batchData.category || 'Khác').trim(),             // 5: Ngành hàng
      String(batchData.supplier || '').trim(),                 // 6: Nhà cung cấp
      lot,                                                     // 7: Số Lô
      branch,                                                  // 8: Kho
      String(batchData.location || '').trim(),                 // 9: Kệ
      String(batchData.mfgDate || ''),                         // 10: NSX
      expDate,                                                 // 11: HSD
      qty,                                                     // 12: Số lượng
      price,                                                   // 13: Đơn giá
      totalVal,                                                // 14: Thành tiền
      String(batchData.notes || '').trim(),                    // 15: Ghi chú
      String(batchData.lastAuditDate || ''),                   // 16: Ngày kiểm kê
      String(batchData.lastAuditBy || ''),                     // 17: Người kiểm kê
      targetRowIndex > 0 ? (data[targetRowIndex - 1][18] || actor.username) : actor.username, // 18: Người tạo
      targetRowIndex > 0 ? (data[targetRowIndex - 1][19] || nowStr) : nowStr,                 // 19: Ngày tạo
      String(batchData.status || 'ACTIVE')                     // 20: Trạng thái
    ];

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, row.length).setValues([row]);
      return { success: true, message: 'Đã cập nhật số lô ' + lot + ' thành công!', id: batchId };
    } else {
      sheet.appendRow(row);
      return { success: true, message: 'Đã lưu mới số lô ' + lot + ' vào kho ' + branch + '!', id: batchId };
    }
  } catch (err) {
    Logger.log("saveFefoBatchEntry error: " + err);
    return { success: false, message: err.message || err.toString() };
  }
}

function saveFefoBatchList(token, batchList) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!Array.isArray(batchList) || batchList.length === 0) {
      throw new Error('Danh sách lô hàng trống.');
    }

    const ss = getPurchaseSpreadsheet_();
    const sheet = initOrGetFefoSheet_(ss);
    const nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
    const rowsToAppend = [];
    let savedCount = 0;

    batchList.forEach(function(item, idx) {
      const sku = String(item.sku || '').trim().toUpperCase();
      const lot = String(item.lot || '').trim();
      const expDate = String(item.expDate || '').trim();
      const branch = String(item.branch || '').trim().toUpperCase();
      if (!sku || !lot || !expDate || !branch) return;

      // Phân quyền kho
      if (!actor.isGlobal && actor.allowedStores.indexOf(branch) === -1) {
        return; // Bỏ qua dòng không có quyền
      }

      const qty = Number(item.quantity) || 0;
      const price = Number(item.price) || 0;
      const totalVal = qty * price;
      const batchId = String(item.id || '').trim() || ('LOT-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyMM') + '-' + Math.floor(1000 + Math.random() * 9000));

      rowsToAppend.push([
        batchId,
        sku,
        String(item.barcode || sku).trim(),
        String(item.name || '').trim(),
        String(item.unit || 'Cái').trim(),
        String(item.category || 'Khác').trim(),
        String(item.supplier || '').trim(),
        lot,
        branch,
        String(item.location || '').trim(),
        String(item.mfgDate || ''),
        expDate,
        qty,
        price,
        totalVal,
        String(item.notes || '').trim(),
        '',
        '',
        actor.username,
        nowStr,
        'ACTIVE'
      ]);
      savedCount++;
    });

    if (rowsToAppend.length === 0) {
      throw new Error('Không có dòng hợp lệ hoặc không có quyền lưu vào kho đã chọn.');
    }

    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, rowsToAppend[0].length).setValues(rowsToAppend);

    return {
      success: true,
      count: savedCount,
      message: 'Đã lưu thành công ' + savedCount + ' lô hàng vào hệ thống FEFO!'
    };
  } catch (err) {
    Logger.log("saveFefoBatchList error: " + err);
    return { success: false, message: err.message || err.toString() };
  }
}

function deleteFefoBatchEntry(token, batchId) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!batchId) throw new Error('Thiếu mã số lô cần xóa.');

    const ss = getPurchaseSpreadsheet_();
    const sheet = initOrGetFefoSheet_(ss);
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0] || '').trim() === String(batchId).trim()) {
        const branch = String(data[i][8] || '').trim().toUpperCase();
        if (!actor.isGlobal && actor.allowedStores.indexOf(branch) === -1) {
          throw new Error('FORBIDDEN: Không có quyền xóa lô hàng tại kho [' + branch + '].');
        }
        sheet.deleteRow(i + 1);
        return { success: true, message: 'Đã xóa số lô khỏi hệ thống!' };
      }
    }
    return { success: false, message: 'Không tìm thấy số lô cần xóa.' };
  } catch (err) {
    return { success: false, message: err.message || err.toString() };
  }
}

function auditFefoBatchEntry(token, payload) {
  try {
    const actor = purchaseRequireActor_(token);
    if (!payload || !payload.id) throw new Error('Thiếu thông tin kiểm kê.');

    const ss = getPurchaseSpreadsheet_();
    const sheet = initOrGetFefoSheet_(ss);
    const data = sheet.getDataRange().getValues();
    const todayStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0] || '').trim() === String(payload.id).trim()) {
        const branch = String(data[i][8] || '').trim().toUpperCase();
        if (!actor.isGlobal && actor.allowedStores.indexOf(branch) === -1) {
          throw new Error('FORBIDDEN: Không có quyền kiểm kê tại kho [' + branch + '].');
        }
        const rowIdx = i + 1;
        const actualQty = Number(payload.actualQty) || 0;
        const price = Number(data[i][13]) || 0;
        sheet.getRange(rowIdx, 13).setValue(actualQty); // Cột M: Số lượng
        sheet.getRange(rowIdx, 15).setValue(actualQty * price); // Cột O: Thành tiền
        sheet.getRange(rowIdx, 17).setValue(todayStr); // Cột Q: Ngày kiểm kê
        sheet.getRange(rowIdx, 18).setValue(actor.username); // Cột R: Người kiểm kê
        if (payload.notes) {
          sheet.getRange(rowIdx, 16).setValue(String(payload.notes).trim());
        }
        return { success: true, message: 'Đã hoàn tất đối soát kiểm kê lô hàng!' };
      }
    }
    return { success: false, message: 'Không tìm thấy lô hàng.' };
  } catch (err) {
    return { success: false, message: err.message || err.toString() };
  }
}
