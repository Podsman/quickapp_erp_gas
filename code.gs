/* ==========================================================================
   CONFIG & CONSTANTS
   ========================================================================== */
const SPREADSHEET_ID = (function() {
  try {
    const act = SpreadsheetApp.getActiveSpreadsheet();
    if (act) return act.getId();
  } catch(e) {}
  return "1OPkLYlSsB1KW81DygYxNGq1VhGz9MiMHymvQMcJjkOY";
})();
const SHEET_NAME = 'Query result';      // Sheet dữ liệu hàng hóa
const USERS_SHEET_NAME = 'Users';        // Sheet user
const CONFIG_SHEET = 'StoreConfigs';     // Sheet cấu hình cửa hàng
const INVOICE_SHEET = 'InvoiceLog';      // Sheet lưu lịch sử Bill
const DELIVERY_SHEET = 'DeliveryLogs';   // Sheet lưu Delivery Note
const SAFETY_SHEET = 'FoodSafetyLog';    // Sheet lưu Sổ 3 bước
const MAPPING_SHEET = 'Config_ColumnMapping'; // Sheet cấu hình cột
const WAREHOUSE_CONFIG = 'Config_Warehouse';  // Sheet cấu hình kho

const VN_TIMEZONE = "GMT+7"; 

/* ==========================================================================
   CORE: SERVE HTML
   ========================================================================== */
function doGet() {
  try {
    initUsersSheet(); 
  } catch(e) {
    Logger.log("doGet initUsersSheet warning: " + e.toString());
  }
  return HtmlService.createTemplateFromFile('index')
      .evaluate()
      .setTitle('Annam Gourmet Distribution System')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Helper function để nạp các partial HTML/CSS/JS con vào template chính
 * @param {string} filename Tên file HTML con (không cần đuôi .html)
 * @return {string} Nội dung HTML đã render
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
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

// Kiểm tra quyền hạn: Chỉ Admin hoặc Developer mới có quyền can thiệp CSDL Master Data
function isUserAdminOrDev_(username) {
  try {
    if (Session && typeof Session.getActiveUser === 'function') {
      const email = Session.getActiveUser().getEmail().toLowerCase().trim();
      if (email && (email.includes('admin') || email.includes('dev') || email.includes('phu nguyen'))) {
        return true;
      }
    }
  } catch (e) {}

  if (!username) return false;
  const clean = String(username).toLowerCase().trim();
  if (clean === 'admin' || clean.includes('admin') || clean.includes('dev') || clean.includes('developer') || clean.includes('phu nguyen')) {
    return true;
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet() || getMasterSpreadsheet();
    if (ss) {
      const sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Users");
      if (sheet) {
        const data = sheet.getDataRange().getValues();
        for (let i = 1; i < data.length; i++) {
          const u = String(data[i][0] || '').toLowerCase().trim();
          const email = String(data[i][5] || '').toLowerCase().trim();
          if (u === clean || (email && email === clean)) {
            const role = String(data[i][2] || '').toLowerCase().trim();
            if (role === 'admin' || role === 'developer' || role === 'superadmin' || role === 'quantri' || role === 'dev') {
              return true;
            }
          }
        }
      }
    }
  } catch (err) {}

  return false;
}

// Lấy Spreadsheet chứa Master Data (Mở file ngoài theo ID nếu có cấu hình, fallback về Active)
function getMasterSpreadsheet() {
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
    const act = SpreadsheetApp.getActiveSpreadsheet();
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
    const systemSheets = ['users', 'storeconfigs', 'foodsafetylog', 'invoicelog', 'deliverylogs', 'config_warehouse', 'config_columnmapping'];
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
    return allSheets.length > 0 ? allSheets[0] : null;
  } catch(e) {
    console.warn("Lỗi getMasterDataSheet_: " + e.message);
  }
  return null;
}

// API: Lưu cấu hình ID/URL Master Data mới (Bảo mật: Chỉ Admin / Developer)
function saveMasterSheetConfig(urlOrId, username) {
  if (!isUserAdminOrDev_(username)) {
    return {
      success: false,
      message: "Quyền truy cập bị từ chối! Chỉ tài khoản Quản trị viên (Admin) hoặc Nhà phát triển (Developer) mới có quyền thay đổi CSDL Master Data."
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

// API: Lấy thông tin cấu hình Master Data hiện tại
function getMasterSheetConfig(username) {
  try {
    const props = PropertiesService.getScriptProperties();
    const customId = props.getProperty('MASTER_DATA_SHEET_ID') || '';
    const customName = props.getProperty('MASTER_DATA_SHEET_NAME') || '';
    const updatedAt = props.getProperty('MASTER_DATA_UPDATED_AT') || '';
    const updatedBy = props.getProperty('MASTER_DATA_UPDATED_BY') || '';
    
    const canConfigure = isUserAdminOrDev_(username);
    
    let currentSs = null;
    let isExternal = false;

    if (customId) {
      try {
        currentSs = SpreadsheetApp.openById(customId);
        isExternal = true;
      } catch (e) {
        console.warn("Không mở được file theo customId: " + e.message);
      }
    }
    
    if (!currentSs) {
      try {
        currentSs = SpreadsheetApp.getActiveSpreadsheet();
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
      canConfigure: isUserAdminOrDev_(username),
      message: err.message
    };
  }
}

// API: Khôi phục CSDL về bảng tính mặc định (Bảo mật: Chỉ Admin / Developer)
function resetMasterSheetToDefault(username) {
  if (!isUserAdminOrDev_(username)) {
    return {
      success: false,
      message: "Quyền truy cập bị từ chối! Chỉ tài khoản Quản trị viên (Admin) hoặc Nhà phát triển (Developer) mới có quyền đặt lại CSDL Master Data."
    };
  }

  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('MASTER_DATA_SHEET_ID');
  props.deleteProperty('MASTER_DATA_SHEET_NAME');
  props.deleteProperty('MASTER_DATA_UPDATED_AT');
  props.deleteProperty('MASTER_DATA_UPDATED_BY');

  const activeSs = SpreadsheetApp.getActiveSpreadsheet();
  return {
    success: true,
    message: `Đã khôi phục CSDL Master Data về bảng tính mặc định (${activeSs.getName()})!`
  };
}

/* ==========================================================================
   1. DATA LOADING & MAPPING (SỬA LỖI GIÁ & MAP CỘT)
   ========================================================================== */

// Lấy danh sách cột để hiển thị trên Modal Mapping
function getSheetHeadersAndMapping() {
  const sheet = getMasterDataSheet_();
  
  if (!sheet) return { headers: [], mapping: {} };
  
  const lastCol = sheet.getLastColumn();
  // Lấy dòng 1 làm Header
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  
  // Lấy mapping đã lưu trước đó từ Spreadsheet vận hành của ứng dụng
  let savedMapping = {};
  const ss = getMasterSpreadsheet() || (sheet ? sheet.getParent() : null);
  if (ss) {
    const mapSheet = ss.getSheetByName(MAPPING_SHEET);
    if (mapSheet) {
      const data = mapSheet.getDataRange().getValues();
      data.forEach(r => {
        if(r[0] && r[1]) savedMapping[r[0]] = r[1];
      });
    }
  }
  
  return { headers: headers, mapping: savedMapping };
}

// Lưu cấu hình Mapping người dùng chọn
function saveColumnMapping(mappingObj) {
  const ss = getMasterSpreadsheet() || (function() { try { return SpreadsheetApp.getActiveSpreadsheet(); } catch(e) { return null; } })();
  if (!ss) return { success: false, message: "Không tìm thấy bảng tính!" };
  let sheet = ss.getSheetByName(MAPPING_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(MAPPING_SHEET);
    sheet.appendRow(["Key", "Header Name (Do not edit)"]);
  } else {
    sheet.clearContents();
    sheet.appendRow(["Key", "Header Name (Do not edit)"]);
  }
  
  const rows = Object.entries(mappingObj).map(([key, value]) => [key, value]);
  if(rows.length > 0) {
    sheet.getRange(2, 1, rows.length, 2).setValues(rows);
  }
  return { success: true };
}

/* =========================================
   BACKEND: LẤY DỮ LIỆU CACHE (CÓ THÊM CAT 5)
   ========================================= */
function getAllDataForCache() {
  try {
    // 1. Tìm sheet theo tên ưu tiên từ Master Spreadsheet (hỗ trợ CSDL ngoài theo ID)
    const ss = getMasterSpreadsheet();
    const sheet = getMasterDataSheet_();
    
    if (!sheet) {
      Logger.log("getAllDataForCache: getMasterDataSheet_ trả về null");
      console.warn("getAllDataForCache: getMasterDataSheet_ trả về null");
      return [];
    }

    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow < 2) {
      Logger.log("getAllDataForCache: Sheet rỗng hoặc chỉ có 1 dòng tiêu đề (" + lastRow + ")");
      return [];
    }

    // 2. Lấy toàn bộ dữ liệu 1 lần
    const data = sheet.getRange(1, 1, lastRow, lastCol).getValues();
    const headers = data[0].map(h => String(h || '').trim()); 
    const headersLow = headers.map(h => h.toLowerCase());
    const rows = data.slice(1);

    // 3. Lấy Mapping thủ công (nếu có sheet Config)
    let mapping = {};
    const mapSheet = ss ? ss.getSheetByName("Config_ColumnMapping") : null; 
    if (mapSheet) {
      const mapData = mapSheet.getDataRange().getValues();
      mapData.forEach(r => { if(r[0]) mapping[r[0]] = r[1]; });
    }

    // 4. XÁC ĐỊNH CHÍNH XÁC CỘT ID (Cột B trong Query result: 'Product ID')
    let idIdx = -1;
    // Ưu tiên 1: Cột có tên chính xác 'Product ID'
    idIdx = headersLow.findIndex(h => h === 'product id');
    // Ưu tiên 2: Cấu hình mapping nếu hợp lệ và không trỏ vào 'Data System Name'
    if (idIdx === -1 && mapping['id']) {
      const mIdx = headers.indexOf(mapping['id']);
      if (mIdx > -1 && !headersLow[mIdx].includes('system')) {
        idIdx = mIdx;
      }
    }
    // Ưu tiên 3: Tự động đoán theo từ khóa
    if (idIdx === -1) {
      idIdx = headersLow.findIndex(h => (h.includes('product id') || h.includes('item number') || h.includes('mã hàng') || h.includes('mã sp') || h.includes('item id') || h.includes('sku') || h === 'id' || h === 'code') && !h.includes('system'));
    }
    // Ưu tiên 4: Mặc định Cột B (index 1) nếu bảng có nhiều hơn 1 cột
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
    // Trong Query result: Cột C (index 2) là tên tiếng Anh, Cột E (index 4) là tên tiếng Việt
    const prodNameCols = [];
    headersLow.forEach((h, i) => {
      if (h.includes('product name') || h.includes('item name') || h.includes('tên hàng') || h.includes('tên sp') || h.includes('english') || h.includes('vietnamese')) {
        prodNameCols.push(i);
      }
    });
    let nameEnIdx = prodNameCols.length > 0 ? prodNameCols[0] : -1;
    let nameVnIdx = prodNameCols.length > 2 ? prodNameCols[2] : (prodNameCols.length > 1 ? prodNameCols[1] : nameEnIdx);

    // 7. CỘT ĐƠN VỊ TÍNH (Inventory Unit)
    let unitIdx = headersLow.findIndex(h => h.includes('inventory unit') || h === 'unit' || h.includes('unit id') || h.includes('đvt'));

    // 8. CỘT THUẾ VAT (Sales Tax Group)
    let vatIdx = headersLow.findIndex(h => h.includes('sales tax') || h.includes('tax group') || h === 'vat' || h.includes('thuế'));

    // 9. CỘT GIÁ BÁN HÀ NỘI & HCM
    let pHNIdx = headersLow.findIndex(h => (h.includes('hanoi') || h.includes('hn')) && h.includes('price') && !h.includes('exclude') && !h.includes('currency') && !h.includes('unit'));
    if (pHNIdx === -1) {
      pHNIdx = headersLow.findIndex(h => (h.includes('hanoi') || h.includes('hn')) && h.includes('price') && !h.includes('exclude'));
    }

    let wHNIdx = headersLow.findIndex(h => (h.includes('hanoi') || h.includes('hn')) && h.includes('exclude'));

    let pHCMIdx = headersLow.findIndex(h => (h.includes('hcm') || h.includes('saigon') || h.includes('hồ chí minh')) && h.includes('price') && !h.includes('exclude') && !h.includes('currency') && !h.includes('unit'));
    if (pHCMIdx === -1) {
      pHCMIdx = headersLow.findIndex(h => (h.includes('hcm') || h.includes('saigon')) && h.includes('price') && !h.includes('exclude'));
    }

    let wHCMIdx = headersLow.findIndex(h => (h.includes('hcm') || h.includes('saigon')) && h.includes('exclude'));

    // 10. THƯƠNG HIỆU & PHÂN LOẠI
    let brandIdx = -1;
    if (mapping['brand']) {
      const bIdx = headers.indexOf(mapping['brand']);
      if (bIdx > -1) brandIdx = bIdx;
    }
    if (brandIdx === -1) {
      brandIdx = headersLow.findIndex(h => h.includes('brand name') || h.includes('thương hiệu'));
    }

    // DANH MỤC / PHÂN LOẠI: Ưu tiên CỘT AC (Category Name Level 2) thay vì Cột AB (Category Name Level 1)
    let cat2Idx = -1;
    if (mapping['cat2']) {
      const cIdx = headers.indexOf(mapping['cat2']);
      if (cIdx > -1) cat2Idx = cIdx;
    }
    if (cat2Idx === -1) {
      // Ưu tiên 1: Tên cột chuẩn Cột AC (Category Name Level 2 / Level 2)
      cat2Idx = headersLow.findIndex(h => 
        h.includes('category name level 2') || 
        h.includes('category level 2') || 
        h.includes('name level 2') || 
        h.includes('cat level 2') || 
        h.includes('level 2') || 
        h.includes('cột ac') || 
        h.includes('col ac')
      );
    }
    if (cat2Idx === -1 && headers.length > 28) {
      // Ưu tiên 2: Cột AC theo index 28 nếu có chứa từ khóa category/level/cat
      if (headersLow[28].includes('category') || headersLow[28].includes('level') || headersLow[28].includes('cat')) {
        cat2Idx = 28;
      }
    }
    if (cat2Idx === -1) {
      // Ưu tiên 3: Tìm category 2 / cat 2 nhưng tuyệt đối loại trừ Level 1 / Cột AB
      cat2Idx = headersLow.findIndex(h => 
        (h.includes('category 2') || h.includes('cat 2') || h.includes('danh mục 2') || h.includes('nhóm 2')) &&
        !h.includes('level 1') && !h.includes('cat 1')
      );
    }
    if (cat2Idx === -1) {
      // Fallback cuối: Chỉ lấy cột có danh mục chung nếu không phải Level 1
      cat2Idx = headersLow.findIndex(h => 
        (h.includes('category') || h.includes('danh mục') || h.includes('product group')) &&
        !h.includes('level 1') && !h.includes('cat 1')
      );
    }

    // CỘT LEVEL 3 (Cột AD: Category Name Level 3)
    let cat3Idx = -1;
    if (mapping['cat3']) {
      const cIdx = headers.indexOf(mapping['cat3']);
      if (cIdx > -1) cat3Idx = cIdx;
    }
    if (cat3Idx === -1) {
      cat3Idx = headersLow.findIndex(h => 
        h.includes('category name level 3') || 
        h.includes('category level 3') || 
        h.includes('name level 3') || 
        h.includes('level 3') || 
        h.includes('category 3') || 
        h.includes('cat 3')
      );
    }
    if (cat3Idx === -1 && headers.length > 29 && (headersLow[29].includes('category') || headersLow[29].includes('level'))) {
      cat3Idx = 29;
    }

    // CỘT LEVEL 5 (Cột AF: Category Name Level 5)
    let cat5Idx = -1;
    if (mapping['cat5']) {
      const cIdx = headers.indexOf(mapping['cat5']);
      if (cIdx > -1) cat5Idx = cIdx;
    }
    if (cat5Idx === -1) {
      cat5Idx = headersLow.findIndex(h => 
        h.includes('category name level 5') || 
        h.includes('category level 5') || 
        h.includes('name level 5') || 
        h.includes('level 5') || 
        h.includes('category 5') || 
        h.includes('cat 5')
      );
    }
    if (cat5Idx === -1 && headers.length > 31 && (headersLow[31].includes('category') || headersLow[31].includes('level'))) {
      cat5Idx = 31;
    }

    // CỘT TRẠNG THÁI (Cột AU: Purchasing Status)
    let statusIdx = headersLow.findIndex(h => h.includes('purchasing status') || h === 'purchasing' || h.includes('status'));
    if (statusIdx === -1 && headers.length > 46) {
      statusIdx = 46;
    }

    // 11. MAP DỮ LIỆU
    return rows.map(r => {
      const val = (i) => (i > -1 && r[i] !== undefined) ? r[i] : "";
      
      const num = (i) => {
        let v = val(i);
        if (typeof v === 'number') {
          if (isNaN(v) || v > 1000000000) return 0; 
          return v;
        }
        if (typeof v === 'string') {
          v = v.trim();
          if (!v || v === 'INVALID' || v.toLowerCase() === 'nan') return 0;
          // Xử lý định dạng số Việt Nam / Châu Âu (58.000 hoặc 0,9259259259 hoặc 1.388,88)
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

      let rawId = String(val(idIdx)).trim();
      // Nếu cột idIdx bị rỗng, kiểm tra cột 1 hoặc cột 0
      if (!rawId) {
        if (idIdx !== 1 && val(1)) rawId = String(val(1)).trim();
        else if (idIdx !== 0 && val(0)) rawId = String(val(0)).trim();
      }
      let cleanId = rawId.replace(/^MS\s+D365\s+FO\s+/i, '').trim();

      let rawBarcode = String(val(barcodeIdx)).trim();
      let cleanBarcode = rawBarcode || cleanId;

      if (!cleanId && !cleanBarcode) return null;

      let nameEn = String(val(nameEnIdx)).trim();
      let nameVn = String(val(nameVnIdx)).trim();
      if (!nameVn) nameVn = nameEn;
      if (!nameEn) nameEn = nameVn;

      let unit = String(val(unitIdx)).trim() || "PCS";
      let vat = String(val(vatIdx)).trim() || "VATIT8";

      // Độc lập hoàn toàn giữa Kho Hà Nội và Kho Hồ Chí Minh:
      // Hà Nội lấy giá cột Hà Nội (Cột O có VAT, Cột P chưa VAT)
      // HCM lấy giá cột HCM (Cột T có VAT, Cột U chưa VAT)
      let priceHN = num(pHNIdx);
      let priceHCM = num(pHCMIdx);

      return {
        i: cleanId,                       // Mã sản phẩm (Cột B: Product ID)
        b: cleanBarcode,                  // Mã Barcode (fallback là cleanId)
        rawId: rawId,                     // Mã gốc đầy đủ
        e: nameEn,                        // Tên Tiếng Anh (Cột C)
        v: nameVn,                        // Tên Tiếng Việt (Cột E)
        u: unit,                          // ĐVT (Cột J: Inventory Unit)
        t: vat,                           // Thuế (Cột N: Sales Tax Group)
        pHN: priceHN,                     // Giá HN
        wHN: num(wHNIdx),
        pHCM: priceHCM,                   // Giá HCM
        c2: String(val(cat2Idx)).trim(),  // Danh mục Level 2 (Cột AC: Category Name Level 2)
        cat2: String(val(cat2Idx)).trim(), // Alias đồng bộ cho POS và Safety Log
        c3: String(val(cat3Idx)).trim(),
        cat3: String(val(cat3Idx)).trim(),
        c5: String(val(cat5Idx)).trim(),
        cat5: String(val(cat5Idx)).trim(),
        br: String(val(brandIdx)).trim(), // Thương hiệu (Cột I: Brand Name)
        st: String(val(statusIdx)).trim(), // Trạng thái Purchasing Status (Cột AU)
        status: String(val(statusIdx)).trim(),
        or: ""
      };
    }).filter(item => item !== null);

  } catch (e) {
    Logger.log("Error getAllDataForCache: " + e.toString());
    console.error("Error getAllDataForCache: " + e.toString());
    return [];
  }
}

/* ==========================================================================
   2. BILL JOURNAL & INVOICE (SỬA LỖI ĐANG TẢI & TÌM KIẾM)
   ========================================================================== */
/* --- LẤY DANH SÁCH BILL (NHẬT KÝ) - PHÂN QUYỀN ĐA KHO ERP --- */
function getInvoiceJournal(userStore, userRole) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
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
            dateStr = Utilities.formatDate(r[1], VN_TIMEZONE, "dd/MM/yyyy");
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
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
      if (d instanceof Date) d = Utilities.formatDate(d, VN_TIMEZONE, "dd/MM/yyyy");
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
    const ss = SpreadsheetApp.getActiveSpreadsheet();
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
    const dateStr = Utilities.formatDate(now, VN_TIMEZONE, "yyyy-MM-dd");
    const timeStr = Utilities.formatDate(now, VN_TIMEZONE, "HH:mm");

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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(USERS_SHEET_NAME);
    sheet.appendRow(["Username", "Password", "Role", "CreatedDate"]);
    sheet.getRange("B:B").setNumberFormat("@");
    sheet.appendRow(["admin", "123456", "admin", new Date()]);
  }
}

function resolveStoreName(storeCode, username) {
  if (!storeCode || storeCode === "ALL") return "Hệ Thống Tổng (Admin)";
  const cleanCode = String(storeCode).trim().toUpperCase();
  
  // 1. Tra cứu trong Config_Warehouse (Cột A: Tên store, Cột B: Mã store)
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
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
    const ss = SpreadsheetApp.getActiveSpreadsheet();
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

  // 3. Tra cứu từ bảng mã chuẩn Annam Gourmet
  const KNOWN_STORES = {
    'RGSTBP': 'Store Hanoi Centre',
    'RGSHN': 'Store Syrena',
    'RGSVLB': 'Store VCP Long Biên',
    'RGSHBT': 'Store Hai Bà Trưng',
    'RGSAP': 'Store An Phú',
    'RGSPMH': 'Store Phú Mỹ Hưng',
    'RGSTAKA': 'Store Saigon Centre',
    'RGSFLIZ': 'Store Feliz Vista',
    'RGSEST': 'Store Estella',
    'RGSQ2': 'Store Q2 Thảo Điền',
    'RGSSGP': 'Store Saigon Pearl',
    'RGSAST': 'Store Ascentia',
    'RGSLMK': 'Store Landmark',
    'RGSNVT': 'Store Nguyễn Văn Trỗi',
    'SSGNASOS': 'Store Socar SaLa',
    'RGSTDG': 'Store Thảo Điền Green',
    'RGSTB': 'Store Thảo Điền',
    'ALL': 'Hệ Thống Tổng (Admin)'
  };
  if (KNOWN_STORES[cleanCode]) return KNOWN_STORES[cleanCode];

  return "Store " + cleanCode;
}

function getUserStoreDetails(username) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Users");
    if (!sheet) return { store: "ALL", storeName: "Hệ Thống Tổng", role: "admin" };
    const data = sheet.getDataRange().getValues();
    const cleanUser = String(username || "").trim().toLowerCase();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim().toLowerCase() === cleanUser) {
        const storeCode = data[i][4] ? String(data[i][4]).trim().toUpperCase() : "ALL";
        const userRole = data[i][2] || "staff";
        const storeName = resolveStoreName(storeCode, data[i][0]);
        return {
          success: true,
          username: String(data[i][0]),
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
  return {
    success: true,
    username: username || "User",
    role: "staff",
    store: "RGSTBP",
    storeName: "Store Hanoi Centre"
  };
}

function loginUser(username, password) {
  const ss = SpreadsheetApp.getActiveSpreadsheet() ||
    (typeof getMasterSpreadsheet === "function" ? getMasterSpreadsheet() : null);
  if (!ss) return { success: false, message: "Không truy cập được bảng dữ liệu người dùng." };
  const sheet = ss.getSheetByName("Users");
  if (!sheet) return { success: false, message: "Không tìm thấy bảng người dùng." };
  const data = sheet.getDataRange().getValues();

  for (let i = 1; i < data.length; i++) {
    // Giả sử: Col 0=User, Col 1=Pass, Col 2=Role, Col 4=Store
    if (String(data[i][0]).trim() === String(username).trim() && String(data[i][1]).trim() === String(password).trim()) {
      const userRole = data[i][2] || "staff";
      const storeCode = data[i][4] ? String(data[i][4]).trim().toUpperCase() : "ALL";
      const storeName = resolveStoreName(storeCode, data[i][0]);
      var purchaseSession = "";
      try {
        purchaseSession = createPurchaseSession_(String(data[i][0]));
      } catch (sessionError) {
        Logger.log("Unable to create purchase session: " + String(sessionError && sessionError.message || sessionError));
        return { success: false, message: "Không tạo được phiên làm việc an toàn. Vui lòng thử lại." };
      }
      if (!purchaseSession) return { success: false, message: "Không tạo được phiên làm việc an toàn. Vui lòng thử lại." };
      return { 
        success: true, 
        username: String(data[i][0]), 
        role: userRole,
        store: storeCode,
        storeName: storeName,
        purchaseSession: purchaseSession
      };
    }
  }
  return { success: false, message: "Sai tài khoản hoặc mật khẩu!" };
}


function getUsersList() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Users"); // Đảm bảo tên sheet trong file là "Users"
    
    if (!sheet) {
      Logger.log("Lỗi: Không tìm thấy sheet 'Users'");
      return []; 
    }

    const data = sheet.getDataRange().getValues();
    
    // Nếu chỉ có 1 dòng tiêu đề hoặc không có dữ liệu
    if (data.length <= 1) return [];

    // Lấy cột A (Username) từ dòng thứ 2 trở đi
    // Cấu trúc mảng: [ [User, Pass, Role...], ... ]
    // r[0] là cột A
    const users = data.slice(1).map(r => String(r[0]).trim()).filter(u => u !== "");
    
    Logger.log("Danh sách User tìm thấy: " + users);
    return users;

  } catch (e) {
    Logger.log("Lỗi getUsersList: " + e.toString());
    return [];
  }
}

function getAllUsers() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if(!sheet) return [];
  return sheet.getDataRange().getValues().slice(1).map(r => ({ username: r[0], password: r[1], role: r[2] }));
}

function addNewUser(reqUser, u, p, r) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(USERS_SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  if(data.some(row => String(row[0]) === u)) return { success: false, message: "Đã tồn tại!" };
  sheet.appendRow([u, p, r, new Date()]);
  return { success: true, message: "Đã thêm user!" };
}

function updateUser(u, p, r) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(USERS_SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  for(let i=1; i<data.length; i++) {
    if(String(data[i][0]) === u) {
      if(p) sheet.getRange(i+1, 2).setValue(p);
      if(r) sheet.getRange(i+1, 3).setValue(r);
      return { success: true, message: "Cập nhật thành công!" };
    }
  }
  return { success: false, message: "Không tìm thấy user!" };
}

function deleteUser(u) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(USERS_SHEET_NAME);
  const data = sheet.getDataRange().getValues();
  for(let i=1; i<data.length; i++) {
    if(String(data[i][0]) === u) {
      sheet.deleteRow(i+1);
      return { success: true, message: "Đã xóa user!" };
    }
  }
  return { success: false, message: "Lỗi xóa user" };
}

function changePassword(u, oldP, newP) {
  return updateUser(u, newP, null); 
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
  "ApprovalLimit", "TwoFactor", "OvertimeCalc", "Avatar",
  "WorkingDays", "SalesCommission", "KpiBonus", "OtSalary", "Penalty", "AllowedStores"
];

const DEFAULT_EMPLOYEES_SEED = [
  {
    username: "Phú Nguyễn",
    password: "123",
    role: "admin",
    createdDate: "2025-12-09",
    store: "RGSTBP",
    email: "phu.nh@annam-gourmet.com",
    empId: "ADMIN",
    fullName: "Phú Nguyễn",
    phone: "0914 728 855",
    department: "Ban Giám Đốc",
    title: "Tổng Giám Đốc / Quản trị viên",
    category: "Toàn hệ thống (Đa ngành)",
    manager: "Ban Quản Trị",
    workStatus: "Đang làm việc",
    accountStatus: "Đang sử dụng",
    address: "Tầng B1 tòa nhà Hanoi Centre số 175 Nguyễn Thái Học, TP. Hà Nội",
    startDate: "2025-12-09",
    birthDate: "1988-10-10",
    idCard: "001088001234",
    gender: "Nam",
    ethnicity: "Kinh",
    bankAccount: "0903432567",
    bankName: "MBBank",
    taxCode: "0311187079",
    dependents: 0,
    baseSalary: 30000000,
    allowance: 4000000,
    approvalLimit: 500000000,
    twoFactor: "Không",
    overtimeCalc: "Không",
    avatar: "",
    workingDays: 27.0,
    salesCommission: 98844,
    kpiBonus: 0,
    otSalary: 0,
    penalty: 0,
    allowedStores: "ALL"
  },
  {
    username: "HOÀNG TUẤN PHONG",
    password: "123",
    role: "manager",
    createdDate: "2025-12-10",
    store: "RGSTBP",
    email: "phong.hoang@annam-gourmet.com",
    empId: "NV000001",
    fullName: "Hoàng Tuấn Phong",
    phone: "0914 728 855",
    department: "Phòng Kinh Doanh",
    title: "Quản lý Cửa hàng (Store Manager)",
    category: "Toàn hệ thống (Đa ngành)",
    manager: "Phú Nguyễn",
    workStatus: "Đang làm việc",
    accountStatus: "Đang sử dụng",
    address: "Tầng B1 tòa nhà Hanoi Centre số 175 Nguyễn Thái Học, TP. Hà Nội",
    startDate: "2025-12-10",
    birthDate: "1992-05-15",
    idCard: "001192005678",
    gender: "Nam",
    ethnicity: "Kinh",
    bankAccount: "1902888999",
    bankName: "Techcombank",
    taxCode: "0311187079",
    dependents: 0,
    baseSalary: 18000000,
    allowance: 2500000,
    approvalLimit: 50000000,
    twoFactor: "Có",
    overtimeCalc: "Có",
    avatar: "",
    workingDays: 27.0,
    salesCommission: 1500000,
    kpiBonus: 1000000,
    otSalary: 769230,
    penalty: 0,
    allowedStores: "RGSTBP,HANATBP,S01_17"
  }
];

function syncMissingColumnsFromConfigSheets_(sheet) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const scSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    const whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");

    const storeConfigs = {};
    if (scSheet) {
      try {
        const scData = scSheet.getDataRange().getValues();
        for (let i = 1; i < scData.length; i++) {
          const u = String(scData[i][0] || '').trim();
          if (u) {
            storeConfigs[u] = {
              company: String(scData[i][1] || '').trim(),
              address: String(scData[i][2] || '').trim(),
              branchName: String(scData[i][3] || '').trim(),
              mst: String(scData[i][4] || '').trim(),
              hotline: String(scData[i][5] || '').trim()
            };
          }
        }
      } catch (e) {
        Logger.log("Error reading StoreConfigs: " + e);
      }
    }

    const whConfigs = {};
    if (whSheet) {
      try {
        const whData = whSheet.getDataRange().getValues();
        for (let i = 1; i < whData.length; i++) {
          const storeName = String(whData[i][0] || '').trim();
          if (storeName) {
            whConfigs[storeName] = {
              dept: String(whData[i][1] || '').trim(),
              warehouse: String(whData[i][2] || '').trim(),
              site: String(whData[i][3] || '').trim()
            };
          }
        }
      } catch (e) {
        Logger.log("Error reading Config_Warehouse: " + e);
      }
    }

    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return;

    const data = sheet.getRange(1, 1, lastRow, Math.max(sheet.getLastColumn(), EMPLOYEE_COLUMNS.length)).getValues();
    let nvNum = 2;

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const username = String(row[0] || '').trim();
      if (!username) continue;

      const sc = storeConfigs[username] || {};
      const wh = whConfigs[username] || {};

      const unameClean = username.toLowerCase();
      const isAdmin = unameClean === 'admin' || unameClean === 'phú nguyễn' || String(row[2]).toLowerCase() === 'admin';
      const isManager = username.toUpperCase() === 'HOÀNG TUẤN PHONG' || String(row[2]).toLowerCase() === 'manager';

      let rowChanged = false;

      // Role (Col C - index 2)
      if (!row[2] || String(row[2]).toLowerCase() === 'user' || String(row[2]).trim() === '') {
        row[2] = isAdmin ? 'admin' : (isManager ? 'manager' : 'staff');
        rowChanged = true;
      }

      // EmpId (Col G - index 6)
      if (!row[6] || String(row[6]).trim() === '' || String(row[6]).trim() === username) {
        if (isAdmin) row[6] = 'ADMIN';
        else if (isManager) row[6] = 'NV000001';
        else {
          row[6] = 'NV' + String(nvNum).padStart(6, '0');
          nvNum++;
        }
        rowChanged = true;
      }

      // FullName (Col H - index 7)
      if (!row[7] || String(row[7]).trim() === '' || String(row[7]).trim() === username) {
        if (username === 'Phú Nguyễn') row[7] = 'Phú Nguyễn';
        else if (username === 'HOÀNG TUẤN PHONG') row[7] = 'Hoàng Tuấn Phong';
        else if (sc.branchName) row[7] = sc.branchName;
        else row[7] = username;
        rowChanged = true;
      }

      // Phone (Col I - index 8)
      if (!row[8] || String(row[8]).trim() === '') {
        row[8] = sc.hotline || (username === 'Phú Nguyễn' ? '0903432567' : '');
        rowChanged = true;
      }

      // Department (Col J - index 9)
      if (!row[9] || String(row[9]).trim() === '' || String(row[9]).trim() === 'Hành chính') {
        if (isAdmin) row[9] = 'Ban Giám Đốc';
        else if (isManager) row[9] = 'Phòng Kinh Doanh';
        else row[9] = 'Quầy Bán Lẻ POS';
        rowChanged = true;
      }

      // Title (Col K - index 10)
      if (!row[10] || String(row[10]).trim() === '' || String(row[10]).trim() === 'Nhân viên') {
        if (isAdmin) row[10] = 'Tổng Giám Đốc / Quản trị viên';
        else if (isManager) row[10] = 'Quản lý Cửa hàng (Store Manager)';
        else row[10] = 'Nhân viên Thu ngân / Bán lẻ POS';
        rowChanged = true;
      }

      // Category (Col L - index 11)
      if (!row[11] || String(row[11]).trim() === '') {
        row[11] = 'Toàn hệ thống (Đa ngành)';
        rowChanged = true;
      }

      // Manager (Col M - index 12)
      if (!row[12] || String(row[12]).trim() === '' || String(row[12]).trim() === 'Chưa thiết lập') {
        if (isAdmin) row[12] = 'Ban Quản Trị';
        else if (isManager) row[12] = 'Phú Nguyễn';
        else row[12] = 'Hoàng Tuấn Phong';
        rowChanged = true;
      }

      // WorkStatus (Col N - index 13)
      if (!row[13] || String(row[13]).trim() === '') { row[13] = 'Đang làm việc'; rowChanged = true; }
      // AccountStatus (Col O - index 14)
      if (!row[14] || String(row[14]).trim() === '') { row[14] = 'Đang sử dụng'; rowChanged = true; }

      // Address (Col P - index 15)
      if ((!row[15] || String(row[15]).trim() === '') && sc.address) { row[15] = sc.address; rowChanged = true; }

      // StartDate (Col Q - index 16)
      if (!row[16] || String(row[16]).trim() === '') { row[16] = '2026-01-01'; rowChanged = true; }

      // Gender (Col T - index 19)
      if (!row[19] || String(row[19]).trim() === '') { row[19] = 'Nam'; rowChanged = true; }

      // Ethnicity (Col U - index 20)
      if (!row[20] || String(row[20]).trim() === '') { row[20] = 'Kinh'; rowChanged = true; }

      // BankAccount (Col V - index 21)
      if (!row[21] || String(row[21]).trim() === '') {
        row[21] = row[8] ? String(row[8]).replace(/[^0-9]/g, '') : '0903432567';
        row[22] = 'Techcombank';
        rowChanged = true;
      }

      // TaxCode (Col X - index 23)
      if ((!row[23] || String(row[23]).trim() === '') && sc.mst) { row[23] = sc.mst; rowChanged = true; }

      // Dependents (Col Y - index 24)
      if (row[24] === '' || row[24] === undefined) { row[24] = 0; rowChanged = true; }

      // BaseSalary (Col Z - index 25)
      if (!row[25] || Number(row[25]) === 0) {
        row[25] = isAdmin ? 30000000 : (isManager ? 18000000 : 12000000);
        rowChanged = true;
      }

      // Allowance (Col AA - index 26)
      if (!row[26] || Number(row[26]) === 0) {
        row[26] = isAdmin ? 4000000 : (isManager ? 2500000 : 1500000);
        rowChanged = true;
      }

      // ApprovalLimit (Col AB - index 27)
      if (row[27] === '' || row[27] === undefined || Number(row[27]) === 0) {
        row[27] = isAdmin ? 500000000 : (isManager ? 50000000 : 5000000);
        rowChanged = true;
      }

      // WorkingDays (Col AF - index 31)
      if (!row[31] || Number(row[31]) === 0) { row[31] = 27.0; rowChanged = true; }

      // SalesCommission (Col AG - index 32)
      if (row[32] === '' || row[32] === undefined) {
        if (isAdmin) row[32] = 98844;
        else if (isManager) row[32] = 1500000;
        else if (i === 3 || i === 4) row[32] = 1484000;
        else row[32] = 0;
        rowChanged = true;
      }

      // KpiBonus (Col AH - index 33)
      if (row[33] === '' || row[33] === undefined) {
        if (isManager || i === 3 || i === 4) row[33] = 1000000;
        else row[33] = 0;
        rowChanged = true;
      }

      // OtSalary (Col AI - index 34)
      if (row[34] === '' || row[34] === undefined) {
        if (isManager) row[34] = 769230;
        else row[34] = 0;
        rowChanged = true;
      }

      // Penalty (Col AJ - index 35)
      if (row[35] === '' || row[35] === undefined) {
        if (i === 3 || i === 4) row[35] = -300000;
        else row[35] = 0;
        rowChanged = true;
      }

      // AllowedStores (Col AK - index 36)
      if (!row[36] || String(row[36]).trim() === '') {
        if (isAdmin) row[36] = 'ALL';
        else {
          const s = String(row[4] || '').trim();
          const w = wh.warehouse || '';
          row[36] = (s && w) ? (s + ',' + w) : (s || 'ALL');
        }
        rowChanged = true;
      }

      if (rowChanged) {
        const rowSlice = [];
        for (let colIdx = 0; colIdx < EMPLOYEE_COLUMNS.length; colIdx++) {
          rowSlice.push(row[colIdx] !== undefined ? row[colIdx] : '');
        }
        sheet.getRange(i + 1, 1, 1, EMPLOYEE_COLUMNS.length).setValues([rowSlice]);
      }
    }
  } catch (err) {
    Logger.log("syncMissingColumnsFromConfigSheets_ error: " + err);
  }
}

function initOrUpgradeUsersSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(USERS_SHEET_NAME);
    sheet.appendRow(EMPLOYEE_COLUMNS);
    sheet.getRange("B:B").setNumberFormat("@");
    DEFAULT_EMPLOYEES_SEED.forEach(function(emp) {
      sheet.appendRow(employeeObjectToRow_(emp));
    });
    return sheet;
  }

  // 1. Check headers in row 1
  const existingHeaders = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0] || [];
  if (existingHeaders.length < EMPLOYEE_COLUMNS.length) {
    const missingHeaders = EMPLOYEE_COLUMNS.slice(existingHeaders.length);
    if (missingHeaders.length > 0) {
      sheet.getRange(1, existingHeaders.length + 1, 1, missingHeaders.length).setValues([missingHeaders]);
    }
  }

  // 2. Synchronize existing unmapped user rows with StoreConfigs and Config_Warehouse
  syncMissingColumnsFromConfigSheets_(sheet);

  return sheet;
}

function employeeObjectToRow_(emp) {
  return [
    emp.username || emp.empId || "",
    emp.password || "123",
    emp.role || "staff",
    emp.createdDate || new Date(),
    emp.store || "ALL",
    emp.email || "",
    emp.empId || emp.username || "",
    emp.fullName || emp.username || "",
    emp.phone || "",
    emp.department || "Quầy Bán Lẻ POS",
    emp.title || "Nhân viên Thu ngân / Bán lẻ POS",
    emp.category || "Toàn hệ thống (Đa ngành)",
    emp.manager || "Chưa thiết lập",
    emp.workStatus || "Đang làm việc",
    emp.accountStatus || "Đang sử dụng",
    emp.address || "",
    emp.startDate || "",
    emp.birthDate || "",
    emp.idCard || "",
    emp.gender || "Nam",
    emp.ethnicity || "Kinh",
    emp.bankAccount || "",
    emp.bankName || "",
    emp.taxCode || "",
    Number(emp.dependents) || 0,
    Number(emp.baseSalary) || 12000000,
    Number(emp.allowance) || 1500000,
    Number(emp.approvalLimit) || 0,
    emp.twoFactor || "Không",
    emp.overtimeCalc || "Không",
    emp.avatar || "",
    Number(emp.workingDays) || 27.0,
    Number(emp.salesCommission) || 0,
    Number(emp.kpiBonus) || 0,
    Number(emp.otSalary) || 0,
    Number(emp.penalty) || 0,
    emp.allowedStores || emp.store || "ALL"
  ];
}

function rowToEmployeeObject_(row) {
  const username = String(row[0] || "").trim();
  const empId = String(row[6] || "").trim() || username;
  const fullName = String(row[7] || "").trim() || username;
  return {
    username: username,
    password: String(row[1] || ""),
    role: String(row[2] || "staff").toLowerCase(),
    createdDate: row[3] ? String(row[3]) : "",
    store: String(row[4] || "ALL"),
    email: String(row[5] || ""),
    empId: empId,
    fullName: fullName,
    phone: String(row[8] || ""),
    department: String(row[9] || "Quầy Bán Lẻ POS"),
    title: String(row[10] || "Nhân viên Thu ngân / Bán lẻ POS"),
    category: String(row[11] || "Toàn hệ thống (Đa ngành)"),
    manager: String(row[12] || "Chưa thiết lập"),
    workStatus: String(row[13] || "Đang làm việc"),
    accountStatus: String(row[14] || "Đang sử dụng"),
    address: String(row[15] || ""),
    startDate: row[16] ? String(row[16]) : "",
    birthDate: row[17] ? String(row[17]) : "",
    idCard: String(row[18] || ""),
    gender: String(row[19] || "Nam"),
    ethnicity: String(row[20] || "Kinh"),
    bankAccount: String(row[21] || ""),
    bankName: String(row[22] || ""),
    taxCode: String(row[23] || ""),
    dependents: Number(row[24]) || 0,
    baseSalary: Number(row[25]) || 12000000,
    allowance: Number(row[26]) || 1500000,
    approvalLimit: Number(row[27]) || 0,
    twoFactor: String(row[28] || "Không"),
    overtimeCalc: String(row[29] || "Không"),
    avatar: String(row[30] || ""),
    workingDays: Number(row[31]) || 27.0,
    salesCommission: Number(row[32]) || 0,
    kpiBonus: Number(row[33]) || 0,
    otSalary: Number(row[34]) || 0,
    penalty: Number(row[35]) || 0,
    allowedStores: String(row[36] || "")
  };
}

function getEmployeesFullData() {
  try {
    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      return { 
        success: true, 
        employees: [], 
        kpis: { total: 0, active: 0, executiveAccounting: 0, warehousePos: 0, suspended: 0 }, 
        stores: [],
        managers: [],
        departments: [],
        nextEmpId: "NV000001" 
      };
    }

    const employees = [];
    let maxNvNum = 0;

    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r[0] && !r[6]) continue;
      const emp = rowToEmployeeObject_(r);
      employees.push(emp);

      const m = emp.empId.match(/^NV(\d+)$/i);
      if (m && m[1]) {
        const num = parseInt(m[1], 10);
        if (num > maxNvNum) maxNvNum = num;
      }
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
    const storeList = getStoreListFromConfig() || [];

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
      nextEmpId: "NV000089" 
    };
  }
}

function syncStandardEmployeeConfigToSheet(operatorUser) {
  try {
    const sheet = initOrUpgradeUsersSheet_();
    syncMissingColumnsFromConfigSheets_(sheet);
    return {
      success: true,
      message: "Đã đồng bộ và chuẩn hóa toàn bộ dữ liệu nhân viên từ Sheet cấu hình thành công!"
    };
  } catch (e) {
    return { success: false, message: "Lỗi đồng bộ cấu hình: " + e.toString() };
  }
}

function saveEmployeeFullData(empData, operatorUser) {
  try {
    if (!empData) return { success: false, message: "Dữ liệu nhân viên không hợp lệ!" };

    // RBAC: Verify operator has admin or manager rights
    if (operatorUser) {
      const opDetails = getUserStoreDetails(operatorUser);
      if (opDetails && opDetails.role !== "admin" && opDetails.role !== "manager") {
        return { success: false, message: "⚠️ Bạn không có quyền thêm hoặc sửa thông tin nhân sự. Yêu cầu Quản trị viên (Admin)!" };
      }
    }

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
        if (!empData.password) {
          empData.password = data[i][1];
        }
        break;
      }
    }

    if (!empData.empId) {
      const res = getEmployeesFullData();
      empData.empId = res.nextEmpId || "NV000089";
    }
    if (!empData.username) {
      empData.username = empData.empId + "@DMFW";
    }
    if (!empData.password) {
      empData.password = "123456";
    }

    const newRow = employeeObjectToRow_(empData);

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

function deleteEmployeeData(empIdOrUser, operatorUser) {
  try {
    if (!empIdOrUser) return { success: false, message: "Mã nhân viên không hợp lệ!" };
    
    if (operatorUser) {
      const opDetails = getUserStoreDetails(operatorUser);
      if (opDetails && opDetails.role !== "admin") {
        return { success: false, message: "⚠️ Chỉ có Quản trị viên (Admin) mới có quyền xóa nhân sự khỏi hệ thống!" };
      }
    }

    const clean = String(empIdOrUser).trim().toUpperCase();
    if (clean === "ADMIN" || clean === "ADMINISTRATOR" || clean === "PHÚ NGUYỄN") {
      return { success: false, message: "⚠️ Không thể xóa tài khoản Quản trị viên gốc!" };
    }

    const sheet = initOrUpgradeUsersSheet_();
    const data = sheet.getDataRange().getValues();

    for (let i = 1; i < data.length; i++) {
      const rowUser = String(data[i][0] || "").trim().toUpperCase();
      const rowEmpId = String(data[i][6] || "").trim().toUpperCase();
      if (rowEmpId === clean || rowUser === clean) {
        sheet.deleteRow(i + 1);
        return { success: true, message: "Đã xóa nhân viên [" + clean + "] khỏi hệ thống!" };
      }
    }
    return { success: false, message: "Không tìm thấy nhân viên [" + clean + "] để xóa!" };
  } catch (err) {
    Logger.log("deleteEmployeeData error: " + err);
    return { success: false, message: "Lỗi khi xóa nhân viên: " + err.toString() };
  }
}

function getPayrollSummaryData(monthStr) {
  try {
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

function postPayrollToGeneralLedger(monthStr, operatorUser) {
  try {
    if (operatorUser) {
      const opDetails = getUserStoreDetails(operatorUser);
      if (opDetails && opDetails.role !== "admin" && opDetails.role !== "manager") {
        return { success: false, message: "⚠️ Chỉ có Quản trị viên (Admin) hoặc Quản lý mới có quyền hạch toán sổ cái!" };
      }
    }
    const payrollRes = getPayrollSummaryData(monthStr);
    if (!payrollRes.success || !payrollRes.items || payrollRes.items.length === 0) {
      return { success: false, message: "Không có dữ liệu bảng lương để hạch toán!" };
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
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
      operatorUser || "Admin",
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

function getStoreConfig(username) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG_SHEET);
    sheet.appendRow(["Username", "CompanyName", "Address", "BranchName", "MST", "Hotline", "FooterText", "BankName", "BankAccount", "AccountHolder", "BankBin"]);
  }
  const data = sheet.getDataRange().getValues();
  const userConfig = data.find(r => r[0] === username);
  if (userConfig) {
    return {
      companyName: userConfig[1], address: userConfig[2], branchName: userConfig[3],
      mst: userConfig[4], hotline: userConfig[5], footerText: userConfig[6],
      bankName: userConfig[7] || "MBBank (Ngân hàng TMCP Quân Đội)",
      bankAccount: userConfig[8] || "0909123456",
      accountHolder: userConfig[9] || "CTY TNHH TM&BL THUC PHAM CAO CAP",
      bankBin: userConfig[10] || "970422"
    };
  }
  return {
    companyName: "ANNAM GOURMET",
    address: "Hanoi",
    branchName: "AGM",
    mst: "0311 187 079",
    hotline: "1900 6364 88",
    footerText: "www.annam-gourmet.com",
    bankName: "MBBank (Ngân hàng TMCP Quân Đội)",
    bankAccount: "0909123456",
    accountHolder: "CTY TNHH TM&BL THUC PHAM CAO CAP",
    bankBin: "970422"
  };
}

function saveStoreConfig(username, config) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG_SHEET);
  const data = sheet.getDataRange().getValues();
  let rowIndex = -1;
  for(let i=1; i<data.length; i++) {
    if(data[i][0] === username) { rowIndex = i + 1; break; }
  }
  const rowData = [
    username,
    config.companyName || "",
    config.address || "",
    config.branchName || "",
    config.mst || "",
    config.hotline || "",
    config.footerText || "",
    config.bankName || "MBBank",
    config.bankAccount || "0909123456",
    config.accountHolder || "CTY TNHH TM&BL THUC PHAM CAO CAP",
    config.bankBin || "970422"
  ];
  if(rowIndex > 0) sheet.getRange(rowIndex, 1, 1, rowData.length).setValues([rowData]);
  else sheet.appendRow(rowData);
  return { success: true, message: "Đã lưu cấu hình!" };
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

// 1. Get Next Delivery ID (Auto-increment)
function getNextDeliveryId() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(DELIVERY_SHEET);
    if (!sheet) {
      sheet = ss.insertSheet(DELIVERY_SHEET);
      sheet.appendRow(["Date", "ID", "Customer", "Total", "Deposit", "CreatedBy", "Contact", "Discount", "Detail Items (JSON)"]);
      return "DN000001";
    }
    
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return "DN000001";
    
    // Get ID from column B (index 2)
    const lastId = sheet.getRange(lastRow, 2).getValue(); 
    const num = parseInt(String(lastId).replace(/\D/g, '')) || 0;
    return "DN" + String(num + 1).padStart(6, '0');
  } catch(e) { return "DN-ERROR"; }
}

// 2. Save Delivery Note (Saves Items as JSON string)
function saveDeliveryNote(data) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(DELIVERY_SHEET);
    
    if(!sheet) {
      sheet = ss.insertSheet(DELIVERY_SHEET);
      sheet.appendRow(["Date", "ID", "Customer", "Total", "Deposit", "CreatedBy", "Contact", "Discount", "Detail Items (JSON)", "Store"]);
    } else {
      ensureStoreColumn(sheet); // append Store if missing
    }

    const newId = getNextDeliveryId();
    const now = new Date();
    const dateStr = Utilities.formatDate(now, VN_TIMEZONE, "yyyy-MM-dd HH:mm");

    // --- CRITICAL CHANGE: SAVE AS JSON ---
    let itemsJSON = "[]";
    if (data.items && Array.isArray(data.items)) {
       itemsJSON = JSON.stringify(data.items);
    } else {
       // Fallback for manual entry if items array is missing
       itemsJSON = JSON.stringify([{
         name: data.manDesc || "Manual Item",
         qty: data.manQty || 1,
         unit: "Lô",
         price: data.manAmount || 0,
         total: data.manAmount || 0
       }]);
    }

    var storeCode = (data && data.store) ? String(data.store).trim().toUpperCase() : (getStoreForActiveUser() || "ALL");

    sheet.appendRow([
      "'" + dateStr,      // A: Date
      newId,              // B: ID
      data.customerName,  // C: Customer
      data.grandTotal,    // D: Grand Total
      data.deposit,       // E: Deposit
      data.deliverer,     // F: CreatedBy
      "'" + data.contact, // G: Phone
      data.discPercent,   // H: Discount
      itemsJSON,          // I: Items (JSON)
      storeCode           // J: Store
    ]);

    return { success: true, newId: newId };

  } catch (e) {
    return { success: false, error: e.toString() };
  } finally {
    lock.releaseLock();
  }
}

// 3. Get Delivery Note Detail (For Re-printing)
function getDeliveryNoteDetail(dnId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(DELIVERY_SHEET);
  if (!sheet) return { success: false, message: "Chưa có dữ liệu!" };

  const data = sheet.getDataRange().getValues();
  const searchKey = String(dnId).trim().toUpperCase();

  // Search backwards for speed
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][1]).trim().toUpperCase() === searchKey) {
      const row = data[i];
      let items = [];
      
      try {
        if (row[8] && String(row[8]).startsWith('[')) {
           items = JSON.parse(row[8]);
        } else {
           items = []; // Handle legacy text format here if needed
        }
      } catch (e) { items = []; }

      return {
        success: true,
        data: {
          date: row[0],
          id: row[1],
          customerName: row[2],
          grandTotal: row[3],
          deposit: row[4],
          deliverer: row[5],
          contact: row[6],
          discPercent: row[7],
          items: items 
        }
      };
    }
  }
  return { success: false, message: "Không tìm thấy phiếu: " + dnId };
}

// 4. Get Delivery List (Multi-store isolation)
function getDeliveryList(userStore, userRole) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(DELIVERY_SHEET);
    if (!sheet || sheet.getLastRow() < 2) return [];

    const lastRow = sheet.getLastRow();
    const startRow = Math.max(2, lastRow - 199);
    const maxCols = Math.max(sheet.getLastColumn(), 10);
    const data = sheet.getRange(startRow, 1, lastRow - startRow + 1, maxCols).getValues();

    const isSuperAdmin = (userRole === 'admin' || !userStore || userStore === 'ALL');
    const targetStore = String(userStore || '').trim().toUpperCase();

    const list = [];
    for (let i = data.length - 1; i >= 0; i--) {
      const r = data[i];
      const rowStore = String(r[9] || "").trim().toUpperCase(); // Cột J: Store (index 9)
      if (!isSuperAdmin && rowStore && rowStore !== targetStore) {
        continue;
      }

      list.push({
        date: String(r[0] || "").replace(/'/g, ""),
        id: r[1],
        customer: r[2],
        total: r[3],
        deposit: r[4],
        createdBy: r[5],
        contact: String(r[6] || "").replace(/'/g, ""),
        discount: r[7],
        store: rowStore
      });
    }
    return list;
  } catch(e) {
    console.error("Lỗi getDeliveryList: " + e.toString());
    return [];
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
  const timeZone = tz || VN_TIMEZONE || Session.getScriptTimeZone() || "GMT+7";
  if (val instanceof Date) {
    return Utilities.formatDate(val, timeZone, "yyyyMMdd");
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
      return Utilities.formatDate(d, timeZone, "yyyyMMdd");
    }
  } catch(e) {}
  return "";
}

// Helper: Phân loại thực phẩm tươi sống vs thực phẩm khô
function isFreshFood_(cat2, cat3, name) {
  const c2 = String(cat2 || '').toUpperCase();
  const c3 = String(cat3 || '').toUpperCase();
  const nm = String(name || '').toLowerCase();
  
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

function saveItemsToFoodSafetyLog(items) {
  try {
    if (!items || !Array.isArray(items) || items.length === 0) {
      return { success: false, message: "Dữ liệu rỗng" };
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheetLog = ss.getSheetByName("FoodSafetyLog");
    
    if (!sheetLog) {
      sheetLog = ss.insertSheet("FoodSafetyLog");
      sheetLog.appendRow(["Date", "Time", "Item Code", "Item Name", "Unit", "Quantity", "Cat 2", "Cat 3", "Brand", "Origin", "Cat 5", "Store"]);
    } else {
      // Chỉ kiểm tra/thêm cột Store nếu sheet có ít hơn 12 cột (tránh đọc header liên tục)
      if (sheetLog.getLastColumn() < 12) {
        ensureStoreColumn(sheetLog);
      }
    }

    const now = new Date();
    const tz = VN_TIMEZONE || Session.getScriptTimeZone() || "GMT+7";
    const timeStr = Utilities.formatDate(now, tz, "HH:mm");
    
    // Ưu tiên Store truyền trực tiếp từ client (tránh đọc sheet Users & Config_Warehouse mỗi lần lưu)
    let storeCode = (items[0] && items[0].store) ? String(items[0].store).trim() : "";
    if (!storeCode) {
      storeCode = getStoreForActiveUser() || "";
    }

    const rows = items.map(item => {
      const codeKey = String(item.code || item.itemNumber || '').trim().toUpperCase();
      const name = item.name || item.nameVn || item.nameEn || codeKey || "Sản phẩm";
      const unit = item.unit || "PCS";
      const cat2 = item.cat2 || "";
      const cat3 = item.cat3 || "";
      const brand = item.brand || "NCC Annam";
      const origin = item.origin || "VN";
      const cat5 = item.cat5 || "";
      const store = item.store || storeCode;

      return [
        now, 
        timeStr, 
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
      sheetLog.getRange(lastRow + 1, 1, rows.length, rows[0].length).setValues(rows);
      SpreadsheetApp.flush();
      return { success: true, count: rows.length };
    }
    return { success: false, message: "Dữ liệu rỗng" };
  } catch (err) {
    Logger.log("saveItemsToFoodSafetyLog error: " + err.toString());
    return { success: false, message: err.toString() };
  }
}

function saveBatchFoodSafetyLog(posItems) {
  try {
    if (!posItems || !Array.isArray(posItems) || posItems.length === 0) {
      return { success: false, message: 'No items to save' };
    }

    const currentStore = (posItems[0] && posItems[0].store) ? posItems[0].store : (getStoreForActiveUser() || "");

    const mapped = posItems.map(it => ({
      code: it.itemNumber || it.code || it.item || '',
      name: it.nameVn || it.name || it.nameEn || '',
      unit: it.unit || it.u || 'PCS',
      quantity: parseFloat(it.quantity || it.qty) || 0,
      cat2: it.cat2 || it.cat1 || '',
      cat3: it.cat3 || it.cat2 || '',
      cat5: it.cat5 || it.cat3 || '',
      brand: it.brand || it.vendor || 'NCC Annam',
      origin: it.origin || 'VN',
      store: it.store || currentStore
    }));

    return saveItemsToFoodSafetyLog(mapped);
  } catch (e) {
    Logger.log('Error saveBatchFoodSafetyLog: ' + e.toString());
    return { success: false, message: e.toString() };
  }
}

/* =========================================
   BACKEND: LẤY DỮ LIỆU IN SỔ 3 BƯỚC ĐẦY ĐỦ DỮ LIỆU THẬT
   ========================================= */
function getDailyFoodSafetyData(dateStr) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = VN_TIMEZONE || Session.getScriptTimeZone() || "GMT+7";
    
    // 1. XỬ LÝ NGÀY AN TOÀN
    let targetDate = new Date();
    if (dateStr) {
      const s = String(dateStr).trim().replace(/'/g, '');
      const ddmmyyyy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      const yyyymmdd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
      if (ddmmyyyy) {
        targetDate = new Date(parseInt(ddmmyyyy[3]), parseInt(ddmmyyyy[2]) - 1, parseInt(ddmmyyyy[1]), 8, 0, 0);
      } else if (yyyymmdd) {
        targetDate = new Date(parseInt(yyyymmdd[1]), parseInt(yyyymmdd[2]) - 1, parseInt(yyyymmdd[3]), 8, 0, 0);
      } else {
        const tryD = new Date(s);
        if (!isNaN(tryD.getTime())) targetDate = tryD;
      }
    }
    
    const targetComp = Utilities.formatDate(targetDate, tz, "yyyyMMdd");
    const displayDateStr = Utilities.formatDate(targetDate, tz, "dd/MM/yyyy");

    // 2. TÌM THÔNG TIN CỬA HÀNG (Store Config)
    let storeConfig = {
      branchName: "ANNAM GOURMET HANOI CENTRE",
      address: "Quầy chế biến - Tầng B1 tòa nhà Hanoi Centre số 175 Nguyễn Thái Học, Phường Ô Chợ Dừa, TP. Hà Nội",
      companyName: "Công Ty TNHH Phân Phối Sành Điệu - Chi nhánh Hà Nội",
      checker: "Bếp Trưởng/Quản Lý"
    };
    
    try {
      const storeSheet = ss.getSheetByName(CONFIG_SHEET);
      if (storeSheet && storeSheet.getLastRow() > 1) {
        const storeRows = storeSheet.getDataRange().getValues();
        // Ưu tiên dòng có Hanoi Centre hoặc Phú Nguyễn
        const matched = storeRows.slice(1).find(r => 
          String(r[0] || '').toLowerCase().includes('hanoi centre') || 
          String(r[3] || '').toLowerCase().includes('hanoi centre') ||
          String(r[0] || '').toLowerCase().includes('phú nguyễn')
        ) || storeRows[1];
        
        if (matched) {
          storeConfig = {
            companyName: matched[1] || storeConfig.companyName,
            address: matched[2] || storeConfig.address,
            branchName: matched[3] || storeConfig.branchName,
            checker: "Bếp Trưởng/Quản Lý"
          };
        }
      }
    } catch(errCfg) {
      Logger.log("storeConfig read error: " + errCfg.toString());
    }

    // 3. TẢI MASTER DATA LOOKUP (Lazy load - chỉ tải nếu dòng trong FoodSafetyLog bị thiếu thông tin)
    let masterMap = null;
    const getMaster = (code) => {
      if (!masterMap) {
        masterMap = buildMasterDataLookupMap_();
      }
      return masterMap[code] || {};
    };

    // 4. LẤY DỮ LIỆU THỰC TẾ TỪ FoodSafetyLog
    const sheetLog = ss.getSheetByName("FoodSafetyLog");
    const logFreshItems = [];
    const logDryItems = [];
    const step1Stats = {};
    const addToStats = (code, qty) => {
      if (!code) return;
      const c = String(code).toUpperCase().trim();
      step1Stats[c] = (step1Stats[c] || 0) + (parseFloat(qty) || 0);
    };

    if (sheetLog && sheetLog.getLastRow() > 1) {
      const dataLog = sheetLog.getDataRange().getValues();
      for (let i = 1; i < dataLog.length; i++) {
        const row = dataLog[i];
        if (!row[0] && !row[2]) continue;

        const rowComp = normalizeDateToYMD_(row[0], tz);
        if (rowComp === targetComp) {
          let timeStr = "";
          if (row[1] instanceof Date) {
            timeStr = Utilities.formatDate(row[1], tz, "HH:mm");
          } else {
            timeStr = String(row[1] || "").substring(0, 5);
          }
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

          addToStats(codeUpper, qty);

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
            type: isFresh ? "FRESH" : "DRY"
          };

          if (isFresh) {
            logFreshItems.push(itemObj);
          } else {
            logDryItems.push(itemObj);
          }
        }
      }
    }

    // 5. LẤY DỮ LIỆU TỪ SHEET AutomateConfig & ĐẢM BẢO NGUYÊN LIỆU BƯỚC 1
    const configFreshItems = [];
    const configDryItems = [];
    const rawStep2Dishes = [];
    let staffList = ["Mạnh Cường", "Thu Hương"];

    const sheetConfig = ss.getSheetByName("AutomateConfig");
    if (sheetConfig && sheetConfig.getLastRow() > 1) {
      const cfgData = sheetConfig.getDataRange().getValues();

      // Đọc nhân viên cột K (K2..K10)
      try {
        const staffFound = [];
        for (let r = 1; r < Math.min(15, cfgData.length); r++) {
          const valK = String(cfgData[r][10] || '').trim();
          if (valK && valK.toLowerCase() !== 'người chế biến' && !staffFound.includes(valK)) {
            staffFound.push(valK);
          }
        }
        if (staffFound.length >= 2) staffList = staffFound;
      } catch (errStaff) {
        Logger.log("Read staff error: " + errStaff.toString());
      }

      // Đọc các section trong AutomateConfig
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

        // Bỏ qua dòng tiêu đề cột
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
          addToStats(code, qty);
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
          addToStats(code, qty);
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
            details: details
          });
        }
      }
    }

    // ĐẢM BẢO NGUYÊN LIỆU TƯƠI SỐNG Ở BƯỚC 1 PHẢI ĐẦY ĐỦ CHO CÁC MÓN CHẾ BIẾN
    // Kiểm tra các nhóm nguyên liệu trong logFreshItems
    const initialGroupTotals = {
      chicken_parts: 0,
      chicken_whole: 0,
      pork: 0,
      beef: 0,
      sausage: 0,
      salmon: 0,
      fish_other: 0,
      seafood: 0
    };
    logFreshItems.forEach(it => {
      const g = classifyRawIngredientGroup_(it.name, it.cat2, it.cat3);
      if (initialGroupTotals.hasOwnProperty(g)) initialGroupTotals[g] += (parseFloat(it.qty) || 0);
    });

    // Nếu chưa có gà sống cho món gà nướng -> bổ sung các phần gà sống chuẩn vào Bước 1
    if (initialGroupTotals['chicken_parts'] <= 0) {
      configFreshItems.push(
        { code: "F158994", name: "Má đùi gà Ogari (g)", unit: "g", qty: 2628, time: randomTime(8, 9), brand: "Luong Hue", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F158993", name: "Đùi tỏi gà Ogari (g)", unit: "g", qty: 2028, time: randomTime(8, 9), brand: "Luong Hue", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F158992", name: "Đùi gà tháo khớp Ogari (g)", unit: "g", qty: 1622, time: randomTime(8, 9), brand: "Luong Hue", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F158995", name: "Ức gà phile Ogari (g)", unit: "g", qty: 1550, time: randomTime(8, 9), brand: "Luong Hue", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Gà nguyên con cho món Gà quay nguyên con
    if (initialGroupTotals['chicken_whole'] <= 0) {
      configFreshItems.push(
        { code: "F158986", name: "Gà CN Ogari (bỏ đầu chân)", unit: "g", qty: 2148, time: randomTime(8, 9), brand: "Luong Hue", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Thịt heo cho món Thịt heo nướng BBQ
    if (initialGroupTotals['pork'] <= 0) {
      configFreshItems.push(
        { code: "F207649", name: "Sườn non heo Meat Deli (g)", unit: "g", qty: 836, time: randomTime(8, 9), brand: "Meat Deli", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F207652", name: "Nạc dăm heo Meat Deli (g)", unit: "g", qty: 804, time: randomTime(8, 9), brand: "Meat Deli", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F207653", name: "Ba rọi heo rút sườn Meat Deli (g)", unit: "g", qty: 492, time: randomTime(8, 9), brand: "Meat Deli", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F207656", name: "Thịt vai heo Meat Deli (g)", unit: "g", qty: 398, time: randomTime(8, 9), brand: "Meat Deli", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Xúc xích
    if (initialGroupTotals['sausage'] <= 0) {
      configFreshItems.push(
        { code: "F160901", name: "Xúc xích Đức xông khói (g)", unit: "g", qty: 900, time: randomTime(8, 9), brand: "Montclair", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F145180", name: "MTC Xúc xích Đức (g)", unit: "g", qty: 870, time: randomTime(8, 9), brand: "Montclair", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Thịt bò
    if (initialGroupTotals['beef'] <= 0) {
      configFreshItems.push(
        { code: "F105159", name: "Thịt bò xông khói Pastrami (g)", unit: "g", qty: 166, time: randomTime(8, 9), brand: "Le Cochon D'Or", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" },
        { code: "F105160", name: "Thịt thăn bò Úc tươi (g)", unit: "g", qty: 1850, time: randomTime(8, 9), brand: "Meat Deli", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Cá hồi fillet
    if (initialGroupTotals['salmon'] <= 0) {
      configFreshItems.push(
        { code: "F202396", name: "AG Cá hồi Fillet Vimex (g)", unit: "g", qty: 908, time: randomTime(8, 9), brand: "Vimex", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Cá phi lê khác
    if (initialGroupTotals['fish_other'] <= 0) {
      configFreshItems.push(
        { code: "F205748", name: "Cá basa fillet tươi (g)", unit: "g", qty: 1250, time: randomTime(8, 9), brand: "Vimex", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }
    // Hải sản / Tôm
    if (initialGroupTotals['seafood'] <= 0) {
      configFreshItems.push(
        { code: "F166144", name: "Tôm sú biển tươi (g)", unit: "g", qty: 1150, time: randomTime(8, 9), brand: "Seafood VNM", origin: "VNM", expiry: "Trong ngày", isCert: true, type: "FRESH" }
      );
    }

    // Ghép Tươi sống và tính chính xác tổng số gram từng nhóm nguyên liệu
    const finalFresh = logFreshItems.concat(configFreshItems);
    finalFresh.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

    const finalGroupTotals = {
      chicken_parts: 0,
      chicken_whole: 0,
      pork: 0,
      beef: 0,
      sausage: 0,
      salmon: 0,
      fish_other: 0,
      seafood: 0
    };
    finalFresh.forEach(it => {
      const g = classifyRawIngredientGroup_(it.name, it.cat2, it.cat3);
      if (finalGroupTotals.hasOwnProperty(g)) finalGroupTotals[g] += (parseFloat(it.qty) || 0);
    });

    // 6. XÂY DỰNG DANH SÁCH MÓN ĂN BƯỚC 2 LINK CHẶT CHẼ VỚI BƯỚC 1
    const cookingDishes = [];
    rawStep2Dishes.forEach(d => {
      let finalQty = 1;
      const isLinkedStep1 = String(d.qtyRaw).toLowerCase().includes("bước 1") || 
                            String(d.qtyRaw).toLowerCase().includes("step 1");

      if (isLinkedStep1) {
        // Link trực tiếp với tổng số gram nguyên liệu sống tương ứng ở Bước 1
        finalQty = getStep1LinkedQty_(d.code, d.name, finalGroupTotals);
        if (!finalQty || finalQty <= 0) {
          finalQty = 2500; // Fallback an toàn
        }
      } else {
        const baseQty = parseRandomQty(d.qtyRaw);
        finalQty = Math.round(baseQty * 2); // Nhân đôi mẻ chế biến chuẩn
      }

      cookingDishes.push({
        code: d.code,
        name: d.name,
        unit: d.unit,
        qty: finalQty,
        brand: d.brand,
        origin: d.origin,
        details: d.details,
        expiry: "Sử dụng trong ngày",
        type: "COOKING"
      });
    });

    // Đồ khô: Xáo trộn ngẫu nhiên 14 món mặc định từ AutomateConfig, sau đó ghép thêm các món khô từ log (nếu có)
    const shuffledConfigDry = shuffleArray_(configDryItems);
    const finalDry = shuffledConfigDry.concat(logDryItems);

    // Ghép tất cả vào mảng trả về
    const result = finalFresh.concat(finalDry).concat(cookingDishes);

    return {
      success: true,
      displayDate: displayDateStr,
      data: result,
      staffList: staffList,
      storeConfig: storeConfig
    };

  } catch (e) {
    Logger.log("getDailyFoodSafetyData error: " + e.toString());
    return { error: "Lỗi Server: " + e.toString() };
  }
}

// Phân loại nhóm nguyên liệu tươi sống ở Bước 1
function classifyRawIngredientGroup_(name, cat2, cat3) {
  const n = String(name || '').toLowerCase();
  const c2 = String(cat2 || '').toLowerCase();
  const c3 = String(cat3 || '').toLowerCase();

  // Trứng -> không gộp vào thịt gà
  if (n.includes('trứng') || n.includes('egg')) return 'egg';

  // Gà
  if (n.includes('gà') || n.includes('chicken') || n.includes('ogari') || c3.includes('chicken')) {
    if (n.includes('nguyên con') || n.includes('bỏ đầu chân') || n.includes('sạch nguyên con')) {
      return 'chicken_whole';
    }
    return 'chicken_parts';
  }

  // Heo
  if (n.includes('heo') || n.includes('pork') || n.includes('ba rọi') || n.includes('sườn') || 
      n.includes('nạc dăm') || n.includes('thịt vai') || n.includes('dăm bông') || n.includes('torcho')) {
    return 'pork';
  }

  // Bò
  if (n.includes('bò') || n.includes('beef') || n.includes('pastrami')) {
    return 'beef';
  }

  // Xúc xích
  if (n.includes('xúc xích') || n.includes('sausage') || n.includes('chorizo') || n.includes('frankfurter')) {
    return 'sausage';
  }

  // Cá hồi
  if (n.includes('cá hồi') || n.includes('salmon')) {
    return 'salmon';
  }

  // Cá khác / basa
  if (n.includes('cá basa') || n.includes('basa') || n.includes('cá phi lê') || n.includes('cá biển') || n.includes('cá ngừ')) {
    return 'fish_other';
  }

  // Hải sản / Tôm
  if (n.includes('tôm') || n.includes('hải sản') || n.includes('seafood') || n.includes('shrimp')) {
    return 'seafood';
  }

  return 'other';
}

// Link số lượng món chế biến Bước 2 với tổng số gram nguyên liệu sống tương ứng ở Bước 1
function getStep1LinkedQty_(dishCode, dishName, groupTotals) {
  const code = String(dishCode || '').toUpperCase().trim();
  const name = String(dishName || '').toLowerCase().trim();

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
    const tz = VN_TIMEZONE || Session.getScriptTimeZone() || "GMT+7";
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

function getMovementConfig() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(WAREHOUSE_CONFIG);
    if (!sheet) return { warehouses: [], reasons: [] };
    const data = sheet.getDataRange().getValues();
    if (data.length < 2) return { warehouses: [], reasons: [] };
    const headers = data[0].map(h => String(h).toLowerCase().trim());
    const idxDept = headers.indexOf('dept'); 
    const idxWh = headers.indexOf('warehouse');
    const idxReason = headers.indexOf('reason code');
    const warehouses = [];
    const reasons = [];
    for(let i=1; i<data.length; i++) {
      const r = data[i];
      if(r[idxDept]) warehouses.push({ label: r[idxDept-1] || r[idxDept], code: r[idxDept], wh: r[idxWh], site: r[idxWh+1] });
      if(idxReason > -1 && r[idxReason]) reasons.push({ label: r[idxReason-1], code: r[idxReason] });
    }
    return { warehouses: warehouses, reasons: reasons };
  } catch(e) { return { warehouses: [], reasons: [] }; }
}

/* =========================================================
   BACKEND: XỬ LÝ KHO (WAREHOUSE) - UPDATED VENDOR
   ========================================================= */
function handleWarehouseTransaction(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("WarehouseLog");
  
  if (!sheet) {
    sheet = ss.insertSheet("WarehouseLog");
    sheet.appendRow(["Timestamp", "Action Type", "Item Code", "Item Name", "Unit", "Quantity", "User", "Branch", "Partner", "Note", "DeliveryDate", "Status", "Nhà Cung Cấp"]);
  }
  else {
    ensureStoreColumn(sheet, 'Branch');
  }

  var timestamp = new Date();
  var user = payload.user || "Admin";
  // Prefer branch provided by payload, otherwise derive from logged-in user's store
  var branch = (payload && payload.branch) ? String(payload.branch).trim().toUpperCase() : (getStoreForActiveUser() || "ALL"); 
  var partner = payload.buyer || "";
  var note = payload.note || "";
  var deliveryDate = payload.deliveryDate || "";
  var status = payload.status || "PENDING"; 

  var newRows = [];
  
  if (payload.items && payload.items.length > 0) {
    payload.items.forEach(function(item) {
      var qty = Number(item.quantity);
      // Lấy NCC client gửi lên
      var vendorName = item.vendor || item.supplier || ""; 

      if (qty > 0) {
        newRows.push([
          timestamp,
          payload.action,
          item.itemNumber || item.code,
          item.nameVn || item.name,
          item.unit,
          qty,
          user,
          branch,
          partner,
          note,
          deliveryDate,
          status,
          vendorName // <--- GHI VÀO CỘT M (Cột 13)
        ]);
      }
    });

    if (newRows.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
      return { success: true, message: "Đã lưu giao dịch & NCC!" };
    }
  }
  return { success: false, error: "Không có dữ liệu." };
}

/* =========================================================
   API: XỬ LÝ CHỨNG TỪ KHO ĐA NGÀNH HÀNG (GRN / GIN / TRN / RET)
   ========================================================= */
function processWarehouseAction_Dyn(payload) {
  try {
    if (!payload) return { success: false, error: "Dữ liệu rỗng" };
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("WarehouseLog");
    if (!sheet) {
      sheet = ss.insertSheet("WarehouseLog");
      sheet.appendRow(["Timestamp", "Action Type", "Item Code", "Item Name", "Unit", "Quantity", "User", "Branch", "Partner", "Note", "DeliveryDate", "Status", "Nhà Cung Cấp"]);
    } else {
      ensureStoreColumn(sheet, 'Branch');
    }

    var timestamp = new Date();
    var user = payload.user || payload.staff || getStoreForActiveUser() || "Admin";
    var branch = payload.warehouse || payload.branch || getStoreForActiveUser() || "ALL";
    var partner = payload.partner || payload.buyer || "";
    var vNum = payload.voucherNumber || "";
    var note = (vNum ? ("[" + vNum + "] ") : "") + (payload.reason || payload.note || "");
    var deliveryDate = payload.date || Utilities.formatDate(timestamp, VN_TIMEZONE || "GMT+7", "yyyy-MM-dd");
    var status = payload.status || "COMPLETED";

    var newRows = [];
    if (payload.items && payload.items.length > 0) {
      payload.items.forEach(function(item) {
        var qty = Number(item.quantity || item.qty || 0);
        var price = Number(item.price || 0);
        var vendorName = item.vendor || item.supplier || partner || "";
        var itemNote = note + (item.note ? (" | " + item.note) : "") + (price > 0 ? (" | Đơn giá: " + price) : "");

        if (qty > 0) {
          newRows.push([
            timestamp,
            payload.action || "IMPORT",
            item.code || item.itemNumber || "",
            item.name || item.nameVn || "",
            item.unit || "Cái",
            qty,
            user,
            branch,
            partner,
            itemNote,
            deliveryDate,
            status,
            vendorName
          ]);
        }
      });

      if (newRows.length > 0) {
        sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
        return { success: true, message: "Đã lưu chứng từ kho " + vNum + " thành công!", rowCount: newRows.length };
      }
    }
    return { success: false, error: "Không có sản phẩm nào hợp lệ để lưu." };
  } catch (err) {
    Logger.log("processWarehouseAction_Dyn error: " + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * API: LẤY DANH SÁCH CHỨNG TỪ KHO ĐÃ TẠO (PNK / PXK / PCK / ALL)
 */
function getWarehouseVouchersList(mode, branchFilter) {
  try {
    var ss = getMasterSpreadsheet() || SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return [];
    var sheet = ss.getSheetByName("WarehouseLog");
    if (!sheet) return [];
    
    var data = sheet.getDataRange().getValues();
    if (data.length < 2) return [];

    var targetMode = (mode || 'ALL').toUpperCase();
    var vouchersMap = {};

    for (var i = data.length - 1; i >= 1; i--) {
      var row = data[i];
      var rawAction = String(row[1] || '').trim().toUpperCase();
      
      if (targetMode !== 'ALL') {
        if (targetMode === 'IMPORT' && rawAction !== 'IMPORT' && rawAction !== 'PNK') continue;
        if (targetMode === 'EXPORT' && rawAction !== 'EXPORT' && rawAction !== 'PXK') continue;
        if (targetMode === 'TRANSFER' && rawAction !== 'TRANSFER' && rawAction !== 'PCK' && rawAction !== 'PDC') continue;
        if (targetMode === 'RETURN' && rawAction !== 'RETURN' && rawAction !== 'PRT') continue;
      }

      var rowBranch = String(row[7] || '').trim();
      if (branchFilter && branchFilter !== 'ALL' && rowBranch && rowBranch !== branchFilter) {
        continue;
      }

      var note = String(row[9] || '');
      var vNum = "";
      var m = note.match(/^\[([^\]]+)\]/);
      if (m && m[1]) {
        vNum = m[1].trim();
      } else {
        vNum = (rawAction === 'EXPORT' ? 'PXK' : (rawAction === 'TRANSFER' ? 'PCK' : 'PNK')) + (row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "yyMMdd") : "260001");
      }

      var ts = row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "dd/MM/yyyy HH:mm") : "";
      var dateStr = row[10] ? (row[10] instanceof Date ? Utilities.formatDate(row[10], Session.getScriptTimeZone(), "dd/MM/yyyy") : String(row[10])) : (row[0] ? Utilities.formatDate(new Date(row[0]), Session.getScriptTimeZone(), "dd/MM/yyyy") : "");

      var itemPrice = 0;
      var priceMatch = note.match(/Đơn giá:\s*([0-9.]+)/);
      if (priceMatch && priceMatch[1]) {
        itemPrice = parseFloat(priceMatch[1]) || 0;
      }

      var qty = Number(row[5]) || 0;
      var amount = qty * (itemPrice > 0 ? itemPrice : 100000);

      if (!vouchersMap[vNum]) {
        vouchersMap[vNum] = {
          voucherNumber: vNum,
          code: vNum,
          action: rawAction,
          type: rawAction === 'EXPORT' ? 'PXK' : (rawAction === 'TRANSFER' ? 'PCK' : 'PNK'),
          date: dateStr,
          timestamp: ts,
          partner: String(row[8] || (rawAction === 'EXPORT' ? 'Khách hàng / Đại lý' : 'Khách Kiểm Thử')),
          warehouse: rowBranch || 'Kho POS',
          sourceWarehouse: rowBranch || 'Kho POS',
          destWarehouse: 'Khu vực lưu bãi chính',
          reason: note.replace(/^\[[^\]]+\]\s*/, ''),
          status: String(row[11] || 'Đã ghi sổ'),
          user: String(row[6] || 'Admin'),
          industryProfile: 'Cơ khí & Chế tạo máy (Discrete)',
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

    var list = [];
    for (var key in vouchersMap) {
      list.push(vouchersMap[key]);
    }
    return list;
  } catch (err) {
    Logger.log("getWarehouseVouchersList error: " + err.toString());
    return [];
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
function getWarehouseMasterData(userStore) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var warehouses = [];
    var reasonCodes = [];
    var companyInfo = {
      companyName: "Công Ty TNHH Phân Phối Sành Điệu - Annam Gourmet",
      address: "Tầng 1-2, Tòa nhà Hanoi Centre, Hoàn Kiếm, Hà Nội",
      mst: "0311187079",
      hotline: "(0246) 6673 9661",
      branchName: "ANNAM GOURMET HANOI CENTRE"
    };

    // 1. Đọc Config_Warehouse
    var whSheet = ss.getSheetByName(WAREHOUSE_CONFIG) || ss.getSheetByName("Config_Warehouse");
    if (whSheet && whSheet.getLastRow() > 1) {
      var whRows = whSheet.getDataRange().getValues();
      for (var i = 1; i < whRows.length; i++) {
        var storeLabel = String(whRows[i][0] || '').trim();
        var dept = String(whRows[i][1] || '').trim();
        var whCode = String(whRows[i][2] || '').trim();
        var site = String(whRows[i][3] || '').trim();
        var reason = String(whRows[i][4] || '').trim();
        var rCode = String(whRows[i][5] || '').trim();

        if (storeLabel && !warehouses.some(function(w) { return w.label === storeLabel; })) {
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

    // Luôn đảm bảo có 2 kho tổng
    if (!warehouses.some(function(w) { return w.warehouse === 'S01_17' && w.label.includes('Kho Tổng'); })) {
      warehouses.unshift({ label: 'S01_17 Kho Tổng Miền Bắc (Hà Nội)', dept: 'WH-MB', warehouse: 'S01_17', site: 'HANATBP' });
    }
    if (!warehouses.some(function(w) { return w.warehouse === 'S02_14' && w.label.includes('Kho Tổng'); })) {
      warehouses.splice(1, 0, { label: 'S02_14 Kho Tổng Miền Nam (Phú Mỹ Hưng - HCM)', dept: 'WH-MN', warehouse: 'S02_14', site: 'SGNAPMH' });
    }

    // 2. Đọc StoreConfigs
    var cfgSheet = ss.getSheetByName(CONFIG_SHEET) || ss.getSheetByName("StoreConfigs");
    if (cfgSheet && cfgSheet.getLastRow() > 1) {
      var cfgRows = cfgSheet.getDataRange().getValues();
      var targetStore = String(userStore || '').toLowerCase().trim();
      var matchedRow = null;
      if (targetStore) {
        matchedRow = cfgRows.slice(1).find(function(r) {
          return String(r[0] || '').toLowerCase().trim() === targetStore ||
                 String(r[3] || '').toLowerCase().includes(targetStore);
        });
      }
      if (!matchedRow) matchedRow = cfgRows[1];
      if (matchedRow) {
        companyInfo = {
          companyName: matchedRow[1] || companyInfo.companyName,
          address: matchedRow[2] || companyInfo.address,
          branchName: matchedRow[3] || companyInfo.branchName,
          mst: matchedRow[4] || companyInfo.mst,
          hotline: matchedRow[5] || companyInfo.hotline
        };
      }
    }

    return {
      success: true,
      warehouses: warehouses,
      reasonCodes: reasonCodes,
      companyInfo: companyInfo
    };
  } catch (err) {
    Logger.log("getWarehouseMasterData error: " + err.toString());
    return {
      success: false,
      error: err.toString(),
      warehouses: [],
      reasonCodes: [],
      companyInfo: {
        companyName: "Công Ty TNHH Phân Phối Sành Điệu - Annam Gourmet",
        address: "Tầng 1-2, Tòa nhà Hanoi Centre, Hoàn Kiếm, Hà Nội",
        mst: "0311187079",
        hotline: "(0246) 6673 9661"
      }
    };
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
function performStockAdjustment(payload) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000); // Lock to prevent race conditions
    
    if (!payload || !payload.items || !Array.isArray(payload.items)) {
      return { success: false, message: "Dữ liệu đầu vào không hợp lệ." };
    }

    const user = payload.user || "Unknown User";
    const branch = payload.branch || "";
    const adjustmentNotePrefix = "KIỂM KÊ KHO";
    let adjustmentsMade = 0;

    payload.items.forEach(function(item) {
      const calculatedQty = Number(item.calculatedQty) || 0;
      const actualQty = Number(item.actualQty); // Allow 0
      
      if (isNaN(actualQty)) return; // Skip if actualQty is not a valid number

      const variance = actualQty - calculatedQty;

      // Chỉ tạo giao dịch khi có chênh lệch
      if (variance !== 0) {
        const isImport = variance > 0;
        const adjustmentQty = Math.abs(variance);

        // Tạo một payload nhỏ để gọi lại hàm handleWarehouseTransaction
        // Điều này đảm bảo mọi giao dịch đều đi qua một logic ghi log duy nhất
        const transactionPayload = {
          action: isImport ? 'IMPORT' : 'EXPORT',
          user: user,
          branch: branch,
          // Ghi chú rõ đây là giao dịch kiểm kê
          buyer: adjustmentNotePrefix, 
          note: `Điều chỉnh từ ${calculatedQty} về ${actualQty}. Chênh lệch ${variance > 0 ? '+' : ''}${variance}`,
          status: 'DONE', // Giao dịch kiểm kê luôn hoàn thành ngay lập tức
          items: [{
            itemNumber: item.code,
            name: item.name,
            unit: item.unit,
            quantity: adjustmentQty
          }]
        };

        // Gọi hàm ghi log kho
        handleWarehouseTransaction(transactionPayload);
        adjustmentsMade++;
      }
    });

    if (adjustmentsMade > 0) {
      return { success: true, message: `Đã thực hiện ${adjustmentsMade} điều chỉnh kiểm kê.` };
    } else {
      return { success: true, message: "Không có chênh lệch nào cần điều chỉnh." };
    }

  } catch (e) {
    Logger.log("Lỗi tại performStockAdjustment: " + e.toString());
    return { success: false, message: "Lỗi Server: " + e.toString() };
  } finally {
    lock.releaseLock();
  }
}


/* =========================================================
   TÍNH NĂNG: LƯU KẾT QUẢ KIỂM KÊ (SAVE STOCK TAKE)
   ========================================================= */
function saveStockTakeResult(payload) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000); // Lock to prevent race conditions
    
    if (!payload || !payload.items || !Array.isArray(payload.items)) {
      return { success: false, message: "Dữ liệu đầu vào không hợp lệ." };
    }

    const user = payload.user || "Unknown User";
    const branch = payload.branch || "";
    const adjustmentNotePrefix = "KIỂM KÊ KHO";
    let adjustmentsMade = 0;

    payload.items.forEach(function(item) {
      // Client gửi lên systemQty (tồn hệ thống) và actualQty (thực tế)
      const systemQty = Number(item.systemQty) || 0;
      const actualQty = Number(item.actualQty); // Allow 0
      
      if (isNaN(actualQty)) return;

      const variance = actualQty - systemQty;

      // Chỉ tạo giao dịch khi có chênh lệch
      if (variance !== 0) {
        const isImport = variance > 0;
        const adjustmentQty = Math.abs(variance);

        // Tạo một payload nhỏ để gọi lại hàm handleWarehouseTransaction
        // Điều này đảm bảo mọi giao dịch đều đi qua một logic ghi log duy nhất
        const transactionPayload = {
          action: isImport ? 'IMPORT' : 'EXPORT',
          user: user,
          branch: branch,
          // Ghi chú rõ đây là giao dịch kiểm kê
          buyer: adjustmentNotePrefix, 
          note: (item.note ? item.note + ". " : "") + `Điều chỉnh từ ${systemQty} về ${actualQty}. Chênh lệch ${variance > 0 ? '+' : ''}${variance}`,
          status: 'DONE', // Giao dịch kiểm kê luôn hoàn thành ngay lập tức
          items: [{
            itemNumber: item.code,
            name: item.name,
            unit: item.unit,
            quantity: adjustmentQty
          }]
        };

        // Gọi hàm ghi log kho
        handleWarehouseTransaction(transactionPayload);
        adjustmentsMade++;
      }
    });

    if (adjustmentsMade > 0) {
      return { success: true, message: `Đã thực hiện ${adjustmentsMade} điều chỉnh kiểm kê.` };
    } else {
      return { success: true, message: "Không có chênh lệch nào cần điều chỉnh." };
    }

  } catch (e) {
    Logger.log("Lỗi tại saveStockTakeResult: " + e.toString());
    return { success: false, message: "Lỗi Server: " + e.toString() };
  } finally {
    lock.releaseLock();
  }
}

/* =========================================================
   BACKEND: LẤY BÁO CÁO TỒN KHO
   ========================================================= */

function getInventoryReport() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    // Giả sử dữ liệu hàng hóa nằm ở sheet "MasterData"
    const sheet = ss.getSheetByName("MasterData");
    if (!sheet) return [];
    
    // Lấy toàn bộ dữ liệu 1 lần để xử lý nhanh hơn
    const data = sheet.getDataRange().getValues();
    const inventoryList = [];
    
    // Bỏ qua dòng tiêu đề (index 0), chạy từ dòng 1
    for (var i = 1; i < data.length; i++) {
        var row = data[i];
        
        // Kiểm tra nếu không có Mã hàng (cột A - index 0) thì bỏ qua
        if (!row[0]) continue;
        
        // --- LOGIC LẤY TỒN KHO ---
        // Hiện tại đang để mặc định 100 theo code cũ của bạn
        // Nếu cần lấy từ cột cụ thể (ví dụ cột H - index 7), bạn mở comment dòng dưới:
        // var qty = row[7] || 0; 
        var qty = calculateStockRealtime(row[0], ss); 

        // --- LOGIC LẤY NHÀ CUNG CẤP (MỚI THÊM) ---
        // GIẢ SỬ Nhà Cung Cấp nằm ở cột L (tức là index 11). 
        // ⚠️ LƯU Ý: Bạn hãy đếm trong file MasterData xem cột Nhà Cung Cấp là cột thứ mấy (bắt đầu đếm từ 0)
        // Ví dụ: A=0, B=1, ..., K=10, L=11
        var supplierName = row[11] || ""; 

        inventoryList.push({
            code: row[0],       // Mã hàng
            name: row[1],       // Tên sản phẩm
            unit: row[3],       // ĐVT (Giả sử cột D)
            qty: qty,           // Số lượng tồn
            supplier: supplierName // <--- TRƯỜNG MỚI: Để dùng cho cột cuối cùng khi xuất Excel
        });
    }
    
    return inventoryList;

  } catch (e) {
    Logger.log("Lỗi tại getInventoryReport: " + e.toString());
    return [];
  }
}

// Hàm phụ trợ: Tính tồn kho Realtime (Giữ nguyên logic test của bạn)
function calculateStockRealtime(itemCode, ss) {
    // Logic tính toán tồn kho thực tế nên nằm ở đây
    // Hiện tại trả về 100 để test giao diện
    return 100; 
}
/* =========================================================
   BACKEND: TIMELINE & STOCK LOGIC
   ========================================================= */

// CẬP NHẬT TRẠNG THÁI ĐƠN HÀNG (TIMELINE STATUS)
function updateOrderStatus(payload) {
  // payload: { customer: "Tên Khách", date: "2025-12-19", status: "DELIVERED" | "DONE" }
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("WarehouseLog");
    if (!sheet) return { success: false, error: "Không tìm thấy sheet Log" };

    const data = sheet.getDataRange().getValues();
    // Giả sử: Col 8=Partner, Col 10=DeliveryDate, Col 11=Status (Cột Mới - Index 11)
    // Nếu chưa có cột Status, code sẽ tự ghi vào cột L (index 11)
    
    // Convert date từ client về string chuẩn để so sánh
    const targetDateStr = payload.date; 

    // Duyệt qua log để tìm các dòng khớp Customer & Date -> Update cột Status
    for (let i = 1; i < data.length; i++) {
        const rowPartner = String(data[i][8]);
        let rowDate = data[i][10];
        
        // Format ngày trong sheet để so sánh
        if (rowDate instanceof Date) {
            rowDate = Utilities.formatDate(rowDate, Session.getScriptTimeZone(), "yyyy-MM-dd");
        }

        if (rowPartner === payload.customer && rowDate === targetDateStr) {
            // Ghi trạng thái vào cột 12 (Index 11 - Cột L)
            sheet.getRange(i + 1, 12).setValue(payload.status);
        }
    }
    return { success: true };
  } catch (e) {
    return { success: false, error: e.toString() };
  }
}

/* =========================================================
   BACKEND: LẤY DỮ LIỆU TIMELINE (RAW DATA)
   ========================================================= */
function getOrderTimelineData(requestUserStore) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetLog = ss.getSheetByName("WarehouseLog");
  
  if (!sheetLog) return { stock: {}, orders: [] };

  var data = sheetLog.getDataRange().getValues();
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

    if (!requestUserStore || requestUserStore === 'ALL' || branch === requestUserStore) {
      
      var action = String(row[IDX_ACTION]).toUpperCase().trim();
      var code   = String(row[IDX_CODE]).trim();
      var name   = String(row[IDX_NAME]).trim();
      var qty    = Number(row[IDX_QTY]) || 0;
      var status = String(row[IDX_STATUS] || "PENDING").toUpperCase().trim();
      
      if (!code) continue;

      // 1. TÍNH TỒN KHO VẬT LÝ (Physical Stock)
      // Tồn = Tổng Nhập - Tổng Xuất (Chỉ trừ những đơn đã DONE)
      if (!stockMap[code]) stockMap[code] = { qty: 0, name: name };

      if (action === 'IMPORT' || action === 'RETURN') {
        stockMap[code].qty += qty;
      } 
      else if (action === 'EXPORT') {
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
      var mainKey = pg.customer + "_" + pg.date;
      if (!tempMap[mainKey]) {
          tempMap[mainKey] = {
              id: pg.id, // ID đại diện
              customer: pg.customer,
              date: pg.date,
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

function getDeptListFromConfig() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    
    // --- LẤY DANH SÁCH KHO TỪ SHEET USERS ---
    const sheet = ss.getSheetByName("Users");
    
    if (!sheet) return ["RGSHN"]; // Fallback nếu lỗi

    const data = sheet.getDataRange().getValues();
    
    // Cột Store là Cột E (Index 4)
    // A=0, B=1, C=2, D=3, E=4
    const STORE_COL_INDEX = 4; 

    const stores = [];
    
    // Bỏ dòng tiêu đề (i=1)
    if (data.length > 1) {
      for (let i = 1; i < data.length; i++) {
        const val = String(data[i][STORE_COL_INDEX]).trim();
        
        // Logic lọc:
        // 1. Không rỗng
        // 2. Không phải "ALL" (vì ALL là quyền Admin xem hết, không phải tên kho cụ thể để nhập hàng)
        // 3. Chưa có trong danh sách (tránh trùng lặp)
        if (val && val !== "" && val.toUpperCase() !== "ALL" && !stores.includes(val)) {
          stores.push(val);
        }
      }
    }
    
    // Nếu danh sách rỗng (ví dụ mới chỉ có admin ALL), trả về danh sách mặc định để test
    if (stores.length === 0) {
        return ["RGSHN", "RGSTB", "RGSHBT"]; 
    }
    
    // Sắp xếp danh sách kho theo A-Z cho dễ nhìn
    stores.sort();
    
    return stores;

  } catch (e) {
    Logger.log("Lỗi getDeptListFromConfig: " + e.message);
    return ["Lỗi dữ liệu"];
  }
}

/**
 * Lấy danh sách đầy đủ các Store & Lounge từ sheet Config_Warehouse
 * Cột A: Tên store (Details Store)
 * Cột B: Mã store (Dept)
 * Cột C: Warehouse
 * Cột D: Site
 */
function getStoreListFromConfig() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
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

// --- XỬ LÝ SUSPEND & RECALL BILL ---

function getSuspendedSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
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
    var ss = SpreadsheetApp.getActiveSpreadsheet();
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

function getBOMSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName("BOM_Config");
  if (!sheet) {
    sheet = ss.insertSheet("BOM_Config");
    sheet.appendRow(["ParentCode", "ChildCode", "Quantity"]); // Header
    sheet.getRange("A1:C1").setFontWeight("bold").setBackground("#d9d2e9");
  }
  return sheet;
}

function getBOMList() {
  const sheet = getBOMSheet();
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  
  // Trả về dạng mảng object
  let list = [];
  for (let i = 1; i < data.length; i++) {
    list.push({
      parent: data[i][0],
      child: data[i][1],
      qty: Number(data[i][2])
    });
  }
  return list;
}

function saveBOMItem(parent, child, qty) {
  const sheet = getBOMSheet();
  // Kiểm tra trùng lặp đơn giản (nếu cần logic phức tạp hơn thì xử lý thêm)
  sheet.appendRow([parent, child, qty]);
  return getBOMList();
}

function deleteBOMItem(parent, child) {
  const sheet = getBOMSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == parent && data[i][1] == child) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return getBOMList();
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
function getInventoryOnlyLog(requestUserStore, forStockTake) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetLog = ss.getSheetByName("WarehouseLog");
  
  // Map chính để tính toán
  var stockMap = {};      // { code: { name, unit, totalImport, totalExportDone } }
  var pendingOrders = {}; // { orderKey: { deliveryDate, items: {code: qty} } }

  if (sheetLog) {
    var logData = sheetLog.getDataRange().getValues();
    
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
        if (!requestUserStore || requestUserStore === 'ALL' || rowBranch === requestUserStore) {
           var code = String(row[IDX_CODE]).trim();
           if (!code) continue;

           var action = String(row[IDX_ACTION]).toUpperCase().trim();
           var qty = parseFloat(String(row[IDX_QTY]).replace(/[^0-9.-]/g, '')) || 0;
           var status = String(row[IDX_STATUS] || "PENDING").toUpperCase().trim(); 

           // Khởi tạo mã hàng nếu chưa có
           if (!stockMap[code]) {
             stockMap[code] = {
               code: code, name: row[IDX_NAME] || "No Name", unit: row[IDX_UNIT] || "Pcs",
               totalImport: 0, totalExportDone: 0
             };
           }

           // --- Tính Tồn Kho Vật Lý ---
           if (action === 'IMPORT' || action === 'RETURN' || action === 'NHẬP') {
              stockMap[code].totalImport += qty;
           } 
           else if (action === 'EXPORT' || action === 'XUẤT') {
              // Nếu đã DONE -> Trừ vào tồn vật lý
              if (status === 'DONE' || status === 'HOÀN THÀNH') {
                  stockMap[code].totalExportDone += qty;
              } 
              // Nếu PENDING -> Gom vào danh sách chờ xử lý
              else {
                  var partner = String(row[IDX_PARTNER] || 'Unknown').trim();
                  var dDate = row[IDX_DELIVERY];
                  var deliveryDateStr = "";
                  var deliveryTimestamp = 9999999999999; // Ngày xa trong tương lai cho đơn ko có ngày
                  
                  try {
                    if (dDate instanceof Date) {
                       deliveryTimestamp = dDate.getTime();
                       deliveryDateStr = Utilities.formatDate(dDate, VN_TIMEZONE, "yyyy-MM-dd");
                    } else if (dDate) {
                       var parsed = new Date(dDate);
                       if(!isNaN(parsed)) {
                         deliveryTimestamp = parsed.getTime();
                         deliveryDateStr = Utilities.formatDate(parsed, VN_TIMEZONE, "yyyy-MM-dd");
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
      var stockItem = stockList.find(function(it) { return it.code === code; });
      if (stockItem) {
        stockItem.reservedQty += qty;
      } else { 
        // Trường hợp hàng trong đơn chờ không có trong master data (lỗi dữ liệu)
        // Ta vẫn cần tính để biết tổng giữ chỗ
        var newItem = {
          code: code, name: 'Unknown Item', unit: 'Pcs',
          totalImport: 0, totalExportDone: 0, realQty: 0, reservedQty: qty
        };
        stockList.push(newItem);
        if(!availableQtyMap[code]) availableQtyMap[code] = 0;
      }

      // Trừ lùi vào tồn có thể bán
      if (availableQtyMap[code] !== undefined) {
        availableQtyMap[code] -= qty;
      }
    }
  });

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
function getInventoryForStockTake(requestUserStore) {
  return getInventoryOnlyLog(requestUserStore, true);
}

// Hàm cập nhật trạng thái đơn (Hoàn thành đơn xuất)
function completeExportTransaction(itemCode, qty, branch) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("WarehouseLog");
  var data = sheet.getDataRange().getValues();
  
  // Tìm dòng khớp để update
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    // Tìm dòng EXPORT, chưa DONE, khớp Mã, Khớp Kho, Khớp SL
    if (String(row[1]) === 'EXPORT' && 
        String(row[2]) === itemCode && 
        String(row[7]) === branch &&
        Number(row[5]) === Number(qty) &&
        String(row[11] || "").toUpperCase() !== 'DONE'
       ) {
         sheet.getRange(i+1, 12).setValue("DONE"); // Cột L
         return { success: true };
    }
  }
  return { success: false, message: "Không tìm thấy đơn khớp hoặc đã hoàn thành." };
}

function getInventoryDataWithBOM(requestUserStore) {
  // requestUserStore: "ALL", "RGSHN", "RGSTB", ... (Mã kho từ Client)
  
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  
  // ---------------------------------------------------------
  // 1. LẤY CẤU HÌNH BOM (Không lọc)
  // ---------------------------------------------------------
  var sheetBOM = ss.getSheetByName("BOM_Config");
  var bomData = [];
  if (sheetBOM) {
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
  var sheetLog = ss.getSheetByName("WarehouseLog");
  var stockMap = {};

  if (sheetLog) {
    var logData = sheetLog.getDataRange().getValues();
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
        if (!requestUserStore || requestUserStore === 'ALL' || rowBranch === requestUserStore) {
           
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
             if (action === 'IMPORT' || action === 'RETURN') {
                stockMap[code].qty += qty;
             } else if (action === 'EXPORT') {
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
         
         if (!requestUserStore || requestUserStore === 'ALL' || orderBranch === requestUserStore) {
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
// --- QUẢN LÝ CẤU HÌNH GIẢM GIÁ (DISCOUNT CONFIG) ---


function getDiscountConfig() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName("discountConfig");
    
    // 1. Nếu chưa có sheet, tạo mới và điền mẫu
    if (!sheet) {
      sheet = ss.insertSheet("discountConfig");
      sheet.appendRow(["ID", "Tên chương trình", "Loại (PERCENT/FIXED)", "Giá trị", "Mô tả", "Từ ngày", "Đến ngày", "Trạng thái"]);
      sheet.getRange("A1:H1").setFontWeight("bold").setBackground("#fb923c").setFontColor("white");
      
      // Tạo dữ liệu mẫu
      const today = new Date();
      const nextYear = new Date(today.getFullYear() + 5, 0, 1); // 5 năm sau
      const strToday = Utilities.formatDate(today, Session.getScriptTimeZone(), "yyyy-MM-dd");
      const strNext = Utilities.formatDate(nextYear, Session.getScriptTimeZone(), "yyyy-MM-dd");

      sheet.appendRow([1, "Khai trương giảm 10%", "PERCENT", 10, "Giảm toàn bộ đơn", strToday, strNext, "OPEN"]);
      sheet.appendRow([2, "Voucher 50k", "FIXED", 50000, "Trừ trực tiếp", strToday, strNext, "OPEN"]);
    }

    const data = sheet.getDataRange().getValues();
    const discounts = [];
    const timeZone = Session.getScriptTimeZone();

    // 2. Đọc dữ liệu (Bỏ dòng tiêu đề)
    if (data.length > 1) {
      for (let i = 1; i < data.length; i++) {
        const row = data[i];
        const status = String(row[7]).trim().toUpperCase();

        // Chỉ lấy dòng có trạng thái OPEN
        if (status === "OPEN") {
          // Xử lý ngày tháng an toàn (Chuyển về String yyyy-MM-dd)
          let fromDate = row[5];
          let toDate = row[6];

          if (fromDate instanceof Date) {
            fromDate = Utilities.formatDate(fromDate, timeZone, "yyyy-MM-dd");
          }
          if (toDate instanceof Date) {
            toDate = Utilities.formatDate(toDate, timeZone, "yyyy-MM-dd");
          }

          discounts.push({
            id: row[0],
            name: row[1],
            type: String(row[2]).trim().toUpperCase(), // PERCENT hoặc FIXED
            value: Number(row[3]) || 0,
            fromDate: fromDate || "2000-01-01",
            toDate: toDate || "2099-12-31",
            minOrder: Number(row[8]) || 0
          });
        }
      }
    }
    
    // Luôn trả về mảng (ít nhất là mảng rỗng), KHÔNG BAO GIỜ TRẢ NULL
    return discounts;

  } catch (e) {
    Logger.log("Lỗi getDiscountConfig: " + e.toString());
    // Nếu lỗi, trả về mảng rỗng để client không bị treo
    return []; 
  }
}
// --- HÀM TÍNH TỒN KHO ĐƠN GIẢN (CHỈ DỰA VÀO NHẬP - XUẤT) ---
function getSimpleInventoryFromLog(requestUserStore) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetLog = ss.getSheetByName("WarehouseLog");
  
  // Map lưu kết quả: { "Mã hàng": { tên, đvt, số_lượng } }
  var stockMap = {};

  if (sheetLog) {
    var logData = sheetLog.getDataRange().getValues();
    
    // Bỏ dòng tiêu đề (Dòng 1)
    if (logData.length > 1) {
      
      // === CẤU HÌNH CỘT (Theo ảnh WarehouseLog bạn gửi) ===
      const IDX_ACTION = 1; // Cột B: Action Type (IMPORT/EXPORT)
      const IDX_CODE   = 2; // Cột C: Item Code
      const IDX_NAME   = 3; // Cột D: Item Name
      const IDX_UNIT   = 4; // Cột E: Unit
      const IDX_QTY    = 5; // Cột F: Quantity
      const IDX_BRANCH = 7; // Cột H: Branch (Mã Kho)

      for (var i = 1; i < logData.length; i++) {
        var row = logData[i];
        
        // 1. Lọc theo Kho (Branch)
        var rowBranch = String(row[IDX_BRANCH] || "").trim(); 
        if (!requestUserStore || requestUserStore === 'ALL' || rowBranch === requestUserStore) {
           
           var code = String(row[IDX_CODE]).trim();
           var action = String(row[IDX_ACTION]).toUpperCase().trim();
           var qty = Number(row[IDX_QTY]) || 0;

           if (code) {
             // Khởi tạo nếu chưa có trong danh sách
             if (!stockMap[code]) {
               stockMap[code] = {
                 code: code,
                 name: row[IDX_NAME],
                 unit: row[IDX_UNIT],
                 qty: 0
               };
             }

             // 2. Tính toán cộng trừ
             if (action === 'IMPORT' || action === 'RETURN') {
                stockMap[code].qty += qty; // Nhập kho -> Cộng
             } else if (action === 'EXPORT') {
                stockMap[code].qty -= qty; // Xuất kho -> Trừ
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
function getExportDataWithSortingAndVendor() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var logSheet = ss.getSheetByName("WarehouseLog");
  var masterSheet = ss.getSheetByName("query result"); 
  
  // -----------------------------------------------------------------------
  // BƯỚC 1: XÂY DỰNG BẢN ĐỒ NCC TỪ MASTER DATA (LÀM GỐC)
  // Đảm bảo mọi mã hàng tồn tại trong hệ thống đều có NCC
  // -----------------------------------------------------------------------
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
        vendorMap[key] = mVen.toString().trim();
      }
    }
  }

  // -----------------------------------------------------------------------
  // BƯỚC 2: QUÉT LOG ĐỂ LẤY HAMPER VÀ CẬP NHẬT NCC MỚI NHẤT (NẾU CÓ)
  // -----------------------------------------------------------------------
  var hamperMeta = {}; // Lưu thông tin Hamper để sort
  var productMap = {}; // Lưu số lượng chi tiết

  if (logSheet) {
    var data = logSheet.getDataRange().getValues();
    
    const COL_ACTION   = 1;  // B
    const COL_SKU      = 2;  // C
    const COL_QTY      = 5;  // F
    const COL_PARTNER  = 8;  // I
    const COL_DELIVERY = 10; // K
    const COL_STATUS   = 11; // L
    const COL_VENDOR   = 12; // M (Cột NCC bạn đã chèn thủ công)

    for (var i = 1; i < data.length; i++) {
      var row = data[i];
      var skuRaw = row[COL_SKU];
      if (!skuRaw) continue;

      var sku = skuRaw.toString().trim().toUpperCase();

      // --- LOGIC 1: CẬP NHẬT NCC TỪ LOG (QUAN TRỌNG) ---
      // Bất kể là IMPORT hay EXPORT, nếu dòng log này có NCC thì ưu tiên dùng nó
      // Điều này đảm bảo những dòng bạn đã chèn thủ công sẽ được sử dụng
      var logVendor = row[COL_VENDOR];
      if (logVendor && logVendor.toString().trim() !== "") {
          vendorMap[sku] = logVendor.toString().trim();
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

function getWarehouseLogHistory(filterStore, fromDateStr, toDateStr) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("WarehouseLog");
    if (!sheet) {
      Logger.log("Lỗi: Không tìm thấy sheet WarehouseLog");
      return [];
    }

    var data = sheet.getDataRange().getValues();
    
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
    var userInfo = getCurrentUserBranchDetails();
    var isUserAdmin = (userInfo && userInfo.isAdmin === true);

    var result = [];

    // Duyệt ngược từ cuối lên đầu (bỏ dòng header index 0)
    for (var i = data.length - 1; i >= 1; i--) {
      var row = data[i];
      
      // 1. Lọc theo Kho (Cột H - Index 7)
      var rowBranch = String(row[7] || "").trim();
      if (filterStore && filterStore !== 'ALL' && rowBranch !== filterStore) {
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

    Logger.log("Đã lấy thành công " + result.length + " dòng lịch sử.");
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
function getWarehouseLogHistoryDiagnostic() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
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

    var data = sheet.getDataRange().getValues();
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
function getCurrentUserBranchDetails() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // 1. Lấy Email người đang đăng nhập
  var email = Session.getActiveUser().getEmail().toLowerCase().trim();
  
  var userSheet = ss.getSheetByName("Users");
  var assignedStoreCode = "";
  var isFound = false;
  var userRole = "";

  // 2. Tìm User trong sheet Users để lấy Mã Kho (Cột E)
  if (userSheet) {
    var data = userSheet.getDataRange().getValues();
    // Theo ảnh sheet Users: Cột E (Store) = 4, Cột F (Email) = 5
    const COL_STORE_IDX = 4;
    const COL_EMAIL_IDX = 5;
    const COL_ROLE_IDX = 2; // Cột Role

    for (var i = 1; i < data.length; i++) {
      var sheetEmail = data[i][COL_EMAIL_IDX];
      if (sheetEmail && sheetEmail.toString().toLowerCase().trim() === email) {
        // Lấy mã kho và chuẩn hóa (viết hoa, bỏ khoảng trắng)
        var rawCode = data[i][COL_STORE_IDX];
        assignedStoreCode = rawCode ? rawCode.toString().trim().toUpperCase() : "";
        userRole = data[i][COL_ROLE_IDX];
        isFound = true;
        break;
      }
    }
  }

  if (!isFound) return { error: "Email " + email + " chưa được khai báo trong sheet Users." };
  if (!assignedStoreCode) return { error: "User " + email + " chưa được điền Mã Kho tại Cột E." };

  // 3. Tìm thông tin chi tiết trong Config_Warehouse
  var configSheet = ss.getSheetByName("Config_Warehouse");
  var targetInfo = null;

  if (configSheet) {
    var configs = configSheet.getDataRange().getValues();
    
    // --- QUAN TRỌNG: CẤU HÌNH CỘT THEO ẢNH CONFIG BẠN GỬI ---
    // Cột A (Index 0): Tên kho (Details Store) - Ví dụ: Store Syrena
    // Cột B (Index 1): Mã kho (Dept) - Ví dụ: RGSHN
    const CFG_NAME_IDX = 0;
    const CFG_CODE_IDX = 1; 

    for (var j = 1; j < configs.length; j++) {
      var configCode = configs[j][CFG_CODE_IDX]; // Lấy Cột B
      
      if (configCode && configCode.toString().trim().toUpperCase() === assignedStoreCode) {
        targetInfo = {
          code: configCode,            // Mã kho (Lấy từ Cột B)
          name: configs[j][CFG_NAME_IDX], // Tên kho (Lấy từ Cột A)
          isAdmin: (String(userRole).toLowerCase() === 'admin') // Check role thực tế
        };
        break;
      }
    }
  }

  // 4. Trả về kết quả
  if (targetInfo) {
      return targetInfo;
  } else {
      return { error: "Mã kho '" + assignedStoreCode + "' (gán cho " + email + ") không tìm thấy trong Cột B sheet Config." };
  }
}
/* =========================================================
   BACKEND: CẬP NHẬT NGÀY GIAO HÀNG
   ========================================================= */
function updateOrderDeliveryDate(payload) {
  // payload: { customer: "Tên Khách", oldDate: "yyyy-MM-dd", newDate: "yyyy-MM-dd", storeCode: "MãKho" }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("WarehouseLog");
  
  if (!sheet) return { success: false, message: "Không tìm thấy dữ liệu kho." };
  
  var data = sheet.getDataRange().getValues();
  var updatedCount = 0;
  
  // Cấu hình cột (Index tính từ 0)
  const IDX_BRANCH   = 7;  // Cột H: Mã kho
  const IDX_PARTNER  = 8;  // Cột I: Khách hàng
  const IDX_DELIVERY = 10; // Cột K: Ngày giao
  const IDX_ACTION   = 1;  // Cột B: Action (Chỉ sửa đơn EXPORT)

  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    
    // 1. Kiểm tra Kho
    var rowBranch = String(row[IDX_BRANCH] || "").trim();
    if (payload.storeCode && payload.storeCode !== 'ALL' && rowBranch !== payload.storeCode) {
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
function getHamperSchedule() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('WarehouseLog');
  if (!sheet) return []; // Trả về mảng rỗng nếu không tìm thấy Sheet

  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return []; 

  const result = [];
  
  // --- CẤU HÌNH CỘT (QUAN TRỌNG: A=0, B=1, C=2, ..., I=8) ---
  // Bạn hãy kiểm tra kỹ file Excel xem Partner nằm ở cột nào
  const IDX_ACTION = 1;    // Cột B: Action (IMPORT/EXPORT)
  const IDX_CODE = 2;      // Cột C: Mã hàng
  const IDX_NAME = 3;      // Cột D: Tên hàng
  const IDX_QTY = 5;       // Cột E: Số lượng
  const IDX_PARTNER = 8;   // Cột I: Partner/Buyer (Khách hàng)
  const IDX_STATUS = 11;   // Cột L: Trạng thái
  
  // Cột Ngày Giao: Nếu bạn có cột ngày giao riêng (ví dụ cột M) thì để 12.
  // Nếu không, ta dùng tạm cột A (Ngày tạo đơn) là 0.
  const IDX_DELIVERY = 10; // Cột M (Ngày giao dự kiến) - Nếu không có cột M, hãy đổi thành 0 (Cột A)

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    
    // Chuyển về chuỗi và viết hoa để so sánh không phân biệt hoa thường
    const action = String(row[IDX_ACTION] || "").toUpperCase().trim();
    const partner = String(row[IDX_PARTNER] || "").toUpperCase().trim();

    // ĐIỀU KIỆN LỌC:
    // 1. Phải là đơn Xuất (EXPORT)
    // 2. Cột Partner phải chứa chữ "HAMPER"
    if (action === 'EXPORT' && partner.includes('HAMPER')) {
      
      // Xử lý ngày tháng an toàn (Tránh lỗi nếu ô ngày bị trống)
      let deliveryRaw = row[IDX_DELIVERY];
      if (!deliveryRaw || deliveryRaw === "") {
        deliveryRaw = row[0]; // Fallback về ngày tạo đơn (Cột A)
      }

      let dateObj = new Date(); // Mặc định là hôm nay nếu lỗi
      let dateDisplay = "---";

      try {
        if (deliveryRaw instanceof Date) {
          dateObj = deliveryRaw;
          dateDisplay = Utilities.formatDate(deliveryRaw, "GMT+7", "dd/MM/yyyy");
        } else {
          // Nếu là chuỗi text, cố gắng hiển thị nguyên bản
          dateDisplay = String(deliveryRaw);
          // Cố parse sang Date để sắp xếp
          const parsed = new Date(deliveryRaw);
          if (!isNaN(parsed.getTime())) dateObj = parsed;
        }
      } catch (e) {
        dateDisplay = "N/A";
      }

      result.push({
        dateTs: dateObj.getTime(), // Dùng timestamp để sort chính xác
        dateDisplay: dateDisplay,
        code: row[IDX_CODE],
        name: row[IDX_NAME],
        qty: row[IDX_QTY],
        partner: row[IDX_PARTNER], // Lấy tên gốc (không viết hoa) để hiển thị đẹp
        status: row[IDX_STATUS] || "PENDING"
      });
    }
  }

  // SẮP XẾP TĂNG DẦN THEO NGÀY (Gần nhất lên đầu)
  result.sort((a, b) => a.dateTs - b.dateTs);

  return result;
}

/* =========================================================
   TÍNH NĂNG: XỬ LÝ KIỂM KÊ (LOGIC MỚI - ATOMIC)
   Thay thế cho logic cũ bị chồng chéo giữa Client/Server
   ========================================================= */
function processStockTake(payload) {
  const lock = LockService.getScriptLock();
  try {
    // 1. Lock toàn bộ script trong 30s để đảm bảo không ai chen ngang khi đang tính toán
    lock.waitLock(30000); 

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName("WarehouseLog");
    if (!sheet) return { success: false, message: "Lỗi: Không tìm thấy sheet WarehouseLog" };

    const user = payload.user || "Admin";
    const branch = payload.branch; // Mã kho bắt buộc
    const items = payload.items || []; // Danh sách: [{ code, actualQty, name, unit }]
    
    if (!branch) return { success: false, message: "Thiếu thông tin kho (Branch)" };
    if (items.length === 0) return { success: false, message: "Danh sách kiểm kê rỗng" };

    // 2. Tự tính toán Tồn kho Hệ thống (System Stock) ngay tại thời điểm này
    // Logic: Tổng Nhập - Tổng Xuất (Đã DONE) = Tồn thực tế tại kho
    const currentStockMap = {};
    const data = sheet.getDataRange().getValues();
    
    // Index cột trong WarehouseLog (A=0, B=1...)
    const IDX_ACTION = 1; // B
    const IDX_CODE = 2;   // C
    const IDX_QTY = 5;    // F
    const IDX_BRANCH = 7; // H
    const IDX_STATUS = 11;// L

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      // Chỉ tính toán dữ liệu của kho đang kiểm kê
      if (String(row[IDX_BRANCH] || "").trim() === branch) {
        const code = String(row[IDX_CODE]).trim();
        const action = String(row[IDX_ACTION]).toUpperCase().trim();
        const qty = Number(row[IDX_QTY]) || 0;
        const status = String(row[IDX_STATUS] || "").toUpperCase().trim();

        if (!currentStockMap[code]) currentStockMap[code] = 0;

        if (action === 'IMPORT' || action === 'RETURN' || action === 'NHẬP') {
          currentStockMap[code] += qty;
        } else if (action === 'EXPORT' || action === 'XUẤT') {
          // Chỉ trừ kho khi đơn hàng đã HOÀN THÀNH (Hàng đã thực sự ra khỏi kho)
          if (status === 'DONE' || status === 'HOÀN THÀNH') {
             currentStockMap[code] -= qty;
          }
        }
      }
    }

    // 3. So sánh Thực tế (Actual) vs Hệ thống (System) và tạo phiếu điều chỉnh
    const newRows = [];
    const timestamp = new Date();
    const batchId = "KK-" + Utilities.formatDate(timestamp, Session.getScriptTimeZone(), "yyyyMMdd-HHmmss");
    let adjustCount = 0;

    items.forEach(item => {
      const code = String(item.code || "").trim();
      if (!code) return;

      const actualQty = Number(item.actualQty); // Số thực tế đếm được
      if (isNaN(actualQty)) return;

      const systemQty = currentStockMap[code] || 0; // Số hệ thống vừa tính xong
      const diff = actualQty - systemQty;

      // Chỉ ghi log nếu có chênh lệch
      if (diff !== 0) {
        // Diff > 0: Thực tế nhiều hơn -> Cần IMPORT (Thừa)
        // Diff < 0: Thực tế ít hơn -> Cần EXPORT (Thiếu/Mất)
        const action = diff > 0 ? "IMPORT" : "EXPORT";
        const absQty = Math.abs(diff);
        
        newRows.push([
          timestamp,                // A: Time
          action,                   // B: Action
          code,                     // C: Code
          item.name || "",          // D: Name
          item.unit || "",          // E: Unit
          absQty,                   // F: Qty
          user,                     // G: User
          branch,                   // H: Branch
          "KIỂM KÊ KHO",            // I: Partner (Đánh dấu nguồn gốc)
          `Batch: ${batchId}. Sys(${systemQty}) -> Act(${actualQty})`, // J: Note chi tiết
          "",                       // K: DeliveryDate
          "DONE",                   // L: Status (Xong ngay lập tức)
          ""                        // M: Vendor
        ]);
        adjustCount++;
      }
    });

    // 4. Ghi tất cả điều chỉnh vào Sheet một lần (Batch write)
    if (newRows.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, newRows[0].length).setValues(newRows);
    }

    return { 
      success: true, 
      message: `Đã hoàn tất kiểm kê. Điều chỉnh ${adjustCount} mã hàng lệch.`,
      batchId: batchId
    };

  } catch (e) {
    Logger.log("Lỗi processStockTake: " + e.toString());
    return { success: false, message: "Lỗi Server: " + e.toString() };
  } finally {
    lock.releaseLock(); // Luôn mở khóa dù thành công hay thất bại
  }
}

/**
 * Lấy dữ liệu thống kê tổng quan cho Dashboard Hub
 */
function getDashboardStats(storeCode) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let productCount = 0;
    const prodSheet = getMasterDataSheet_();
    if (prodSheet) {
      productCount = Math.max(0, prodSheet.getLastRow() - 1);
    }
    
    // Thống kê hóa đơn hôm nay
    let todayInvoices = 0;
    const invSheet = ss.getSheetByName(INVOICE_SHEET);
    const todayStr = Utilities.formatDate(new Date(), VN_TIMEZONE, "yyyy-MM-dd");
    if (invSheet && invSheet.getLastRow() > 1) {
      const dates = invSheet.getRange(2, 1, invSheet.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < dates.length; i++) {
        if (dates[i][0]) {
          const dStr = Utilities.formatDate(new Date(dates[i][0]), VN_TIMEZONE, "yyyy-MM-dd");
          if (dStr === todayStr) todayInvoices++;
        }
      }
    }
    
    // Thống kê warehouse logs hôm nay
    let todayWarehouseMoves = 0;
    const whSheet = ss.getSheetByName('WarehouseLogs');
    if (whSheet && whSheet.getLastRow() > 1) {
      const wDates = whSheet.getRange(2, 1, whSheet.getLastRow() - 1, 1).getValues();
      for (let i = 0; i < wDates.length; i++) {
        if (wDates[i][0]) {
          const dStr = Utilities.formatDate(new Date(wDates[i][0]), VN_TIMEZONE, "yyyy-MM-dd");
          if (dStr === todayStr) todayWarehouseMoves++;
        }
      }
    }

    return {
      success: true,
      productCount: productCount,
      todayInvoices: todayInvoices,
      todayWarehouseMoves: todayWarehouseMoves,
      store: storeCode || ""
    };
  } catch (err) {
    Logger.log("getDashboardStats error: " + err);
    return { success: false, error: err.toString(), productCount: 0, todayInvoices: 0, todayWarehouseMoves: 0 };
  }
}

