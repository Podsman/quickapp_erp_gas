/* ==========================================================================
   PARTNERS MASTER DATA BACKEND (CSDL NGUỒN ĐỐI TÁC: NCC & KHÁCH HÀNG)
   ========================================================================== */

const PARTNER_SCHEMA_VERSION_ = 1;
const PARTNER_SHEET_NAME_ = 'Partners';
const PARTNER_SHEET_HEADERS_ = [
  'SchemaVersion',      // 1
  'PartnerCode',        // Mã đối tác (e.g. NCC001, KH001, DT001)
  'PartnerName',        // Tên đối tác / đơn vị giao nhận
  'PartnerType',        // Loại: NCC (Nhà cung cấp) | KHACH_HANG (Khách hàng) | CA_HAI (Cả hai)
  'PartnerGroup',       // Nhóm đối tác: Nguyên liệu, Bơ sữa, Gia vị, Bán lẻ, Horeca, Logistics...
  'TaxId',              // Mã số thuế
  'ContactPerson',      // Người liên hệ / đại diện / giao nhận
  'Phone',              // Số điện thoại
  'Email',              // Email liên hệ
  'Address',            // Địa chỉ văn phòng / kho
  'City',               // Tỉnh / Thành phố
  'BankAccount',        // Số tài khoản ngân hàng
  'BankName',           // Tên ngân hàng & chi nhánh
  'PaymentTerms',       // Điều khoản thanh toán (COD, Net 15, Net 30, Net 60, Thanh toán ngay)
  'CreditLimit',        // Hạn mức công nợ (VNĐ)
  'DebtTermDays',       // Thời hạn nợ (ngày)
  'AccountCode',        // Tài khoản kế toán công nợ (331 cho NCC, 131 cho Khách hàng)
  'Status',             // Trạng thái: ACTIVE (Đang giao dịch) | INACTIVE (Tạm ngưng)
  'Note',               // Ghi chú nghiệp vụ
  'CreatedBy',          // Người tạo
  'CreatedAt',          // Ngày tạo
  'UpdatedAt'           // Cập nhật cuối
];

const SEED_DEFAULT_PARTNERS_ = [];

function partnersIsLegacySeedRow_(code, name, createdBy, address) {
  var c = String(code || '').trim().toUpperCase();
  var n = String(name || '').trim().toLowerCase();
  var cb = String(createdBy || '').trim().toLowerCase();
  var addr = String(address || '').trim().toLowerCase();
  var seedCodes = {
    'NCC001': true, 'NCC002': true, 'NCC003': true, 'NCC004': true, 'NCC005': true, 'NCC006': true,
    'KH001': true, 'KH002': true, 'KH003': true, 'DT001': true
  };
  if (seedCodes[c]) {
    if (!cb || cb === 'system') return true;
    if (n.indexOf('dalat gaps') !== -1 || n.indexOf('tân nam') !== -1 || n.indexOf('teisseire') !== -1 ||
        n.indexOf('fonterra') !== -1 || n.indexOf('barilla') !== -1 || n.indexOf('sành điệu') !== -1 ||
        n.indexOf('lactalis') !== -1 || n.indexOf('red apron') !== -1 || n.indexOf('vissan') !== -1 ||
        n.indexOf('maison marou') !== -1 || n.indexOf('pizza 4p') !== -1 || n.indexOf('metropole') !== -1 ||
        n.indexOf('giao hàng nhanh') !== -1 || n.indexOf('ghn logistics') !== -1 || n.indexOf('khách vãng lai') !== -1) {
      return true;
    }
    if (addr.indexOf('45 lê duẩn') !== -1 || addr.indexOf('bitexco') !== -1 || addr.indexOf('12 thảo điền') !== -1 ||
        addr.indexOf('kho tổng tân bình') !== -1) {
      return true;
    }
  }
  return false;
}

function partnersGetSpreadsheet_() {
  if (typeof getPurchaseSpreadsheet_ === 'function') {
    return getPurchaseSpreadsheet_();
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function partnersEnsureSheet_(createMissing) {
  var ss = partnersGetSpreadsheet_();
  if (!ss) return null;
  var sheet = ss.getSheetByName(PARTNER_SHEET_NAME_) || ss.getSheetByName('DM_DoiTac');
  if (!sheet && createMissing) {
    sheet = ss.insertSheet(PARTNER_SHEET_NAME_);
  }
  if (!sheet) return null;

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, PARTNER_SHEET_HEADERS_.length).setValues([PARTNER_SHEET_HEADERS_]);
    sheet.setFrozenRows(1);
    if (SEED_DEFAULT_PARTNERS_.length > 0) {
      sheet.getRange(2, 1, SEED_DEFAULT_PARTNERS_.length, PARTNER_SHEET_HEADERS_.length).setValues(SEED_DEFAULT_PARTNERS_);
    }
  } else if (sheet.getLastRow() === 1) {
    sheet.getRange(1, 1, 1, PARTNER_SHEET_HEADERS_.length).setValues([PARTNER_SHEET_HEADERS_]);
  } else if (sheet.getLastColumn() < PARTNER_SHEET_HEADERS_.length) {
    var existingCols = sheet.getLastColumn();
    var missingHeaders = PARTNER_SHEET_HEADERS_.slice(existingCols);
    if (missingHeaders.length > 0) {
      sheet.getRange(1, existingCols + 1, 1, missingHeaders.length).setValues([missingHeaders]);
    }
  }
  return sheet;
}

function partnersExtractMasterVendors_() {
  var vendors = [];
  try {
    var sheet = null;
    if (typeof getMasterSpreadsheet === 'function') {
      var masterSs = getMasterSpreadsheet();
      if (masterSs) {
        var sheetName = (typeof SHEET_DATA !== 'undefined' && SHEET_DATA) ? SHEET_DATA : 'Query result';
        sheet = masterSs.getSheetByName(sheetName) || masterSs.getSheetByName('Query result') || masterSs.getSheetByName('query result');
      }
    }
    if (!sheet && typeof getMasterDataSheet_ === 'function') {
      sheet = getMasterDataSheet_();
    }
    if (!sheet) {
      var ss = partnersGetSpreadsheet_();
      if (ss) {
        var sheetName2 = (typeof SHEET_DATA !== 'undefined' && SHEET_DATA) ? SHEET_DATA : 'Query result';
        sheet = ss.getSheetByName(sheetName2) || ss.getSheetByName('Query result') || ss.getSheetByName('query result');
      }
    }
    if (!sheet || sheet.getLastRow() < 2) return vendors;

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) {
      return String(h || '').trim().toLowerCase();
    });

    var vidIdx = headers.indexOf('vendor id');
    if (vidIdx === -1) vidIdx = headers.indexOf('mã ncc');
    if (vidIdx === -1) vidIdx = headers.indexOf('vendor code');
    if (vidIdx === -1 && lastCol > 37) vidIdx = 37; // Cột AL (0-based 37)

    var vnameIdx = headers.indexOf('vendor name');
    if (vnameIdx === -1) vnameIdx = headers.indexOf('tên ncc');
    if (vnameIdx === -1) vnameIdx = headers.indexOf('nhà cung cấp');
    if (vnameIdx === -1 && lastCol > 38) vnameIdx = 38; // Cột AM (0-based 38)

    var vgrpCodeIdx = headers.indexOf('vendor group');
    if (vgrpCodeIdx === -1 && lastCol > 39) vgrpCodeIdx = 39; // Cột AN (0-based 39)
    var vgrpNameIdx = headers.lastIndexOf('vendor group');
    if (vgrpNameIdx === vgrpCodeIdx && lastCol > 40) vgrpNameIdx = 40; // Cột AO (0-based 40)

    if (vidIdx === -1 && vnameIdx === -1) return vendors;

    var isInvalidToken = function(val) {
      var s = String(val || '').trim().toLowerCase();
      return !s || s === 'undefined' || s === 'null' || s === 'na' || s === 'n/a' || s === '#n/a' || s === '-';
    };

    var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var seen = {};
    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      var vid = vidIdx >= 0 ? String(row[vidIdx] || '').trim() : '';
      var vname = vnameIdx >= 0 ? String(row[vnameIdx] || '').trim() : '';
      var vgrpCode = vgrpCodeIdx >= 0 ? String(row[vgrpCodeIdx] || '').trim() : '';
      var vgrpName = vgrpNameIdx >= 0 ? String(row[vgrpNameIdx] || '').trim() : '';
      if (isInvalidToken(vid)) vid = '';
      if (isInvalidToken(vname)) vname = '';
      if (isInvalidToken(vgrpCode)) vgrpCode = '';
      if (isInvalidToken(vgrpName)) vgrpName = '';
      if (!vid && !vname) continue;
      if (!vid) vid = vname;
      if (!vname) vname = vid;
      var key = vid.toUpperCase();
      if (seen[key]) continue;
      seen[key] = true;
      var groupLabel = (vgrpCode && vgrpName && vgrpCode !== vgrpName)
        ? (vgrpCode + ' - ' + vgrpName)
        : (vgrpName || vgrpCode || 'Nhà cung cấp (Query result)');
      vendors.push({
        code: vid,
        name: vname,
        type: 'NCC',
        group: groupLabel,
        taxId: '',
        contactPerson: '',
        phone: '',
        email: '',
        address: '',
        city: '',
        bankAccount: '',
        bankName: '',
        paymentTerms: 'NET30',
        creditLimit: 0,
        debtTermDays: 30,
        accountCode: '331',
        status: 'ACTIVE',
        note: 'Đồng bộ từ Danh mục sản phẩm (Query result)'
      });
    }
  } catch (e) {}
  return vendors;
}

function partnersGetMasterData(token, filterType) {
  try {
    var sheet = partnersEnsureSheet_(true);
    var filter = String(filterType || 'ALL').toUpperCase().trim();
    var result = [];
    var seenCodes = {};

    // 1. Nạp danh sách Nhà cung cấp thực tế từ Master Data (Query result)
    var masterVendors = (filter === 'ALL' || filter === 'NCC' || filter === 'CA_HAI') ? partnersExtractMasterVendors_() : [];

    // Ưu tiên đưa danh sách Nhà cung cấp thực tế từ Query result lên trước
    for (var m = 0; m < masterVendors.length; m++) {
      var mv = masterVendors[m];
      var mvKey = String(mv.code || '').toUpperCase();
      if (!mvKey || seenCodes[mvKey]) continue;
      seenCodes[mvKey] = true;
      result.push(mv);
    }

    if (sheet && sheet.getLastRow() >= 2) {
      var lastRow = sheet.getLastRow();
      var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) {
        return String(h || '').trim();
      });

      var rows = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
      var createdByIdx = headers.indexOf('CreatedBy');
      var addressIdx = headers.indexOf('Address');

      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var code = String(r[headers.indexOf('PartnerCode')] || '').trim();
        var name = String(r[headers.indexOf('PartnerName')] || '').trim();
        if (!code && !name) continue;

        var type = String(r[headers.indexOf('PartnerType')] || 'CA_HAI').toUpperCase().trim();
        var status = String(r[headers.indexOf('Status')] || 'ACTIVE').toUpperCase().trim();
        var createdBy = createdByIdx >= 0 ? String(r[createdByIdx] || '').trim() : '';
        var addressVal = addressIdx >= 0 ? String(r[addressIdx] || '').trim() : '';

        // Loại bỏ toàn bộ các dòng dữ liệu giả lập / mẫu cũ (NCC001..NCC006, KH001..KH003, DT001)
        if (partnersIsLegacySeedRow_(code, name, createdBy, addressVal)) {
          continue;
        }

        // Filter by type: NCC, KHACH_HANG, or ALL
        if (filter === 'NCC' && type !== 'NCC' && type !== 'CA_HAI') continue;
        if ((filter === 'KHACH_HANG' || filter === 'CUSTOMER') && type !== 'KHACH_HANG' && type !== 'CA_HAI') continue;

        var codeKey = code.toUpperCase();
        if (codeKey && seenCodes[codeKey]) {
          // Bổ sung thông tin liên hệ/địa chỉ/MST cho NCC đã có từ Query result
          for (var k = 0; k < result.length; k++) {
            if (String(result[k].code || '').toUpperCase() === codeKey) {
              result[k].taxId = String(r[headers.indexOf('TaxId')] || result[k].taxId || '').trim();
              result[k].contactPerson = String(r[headers.indexOf('ContactPerson')] || result[k].contactPerson || '').trim();
              result[k].phone = String(r[headers.indexOf('Phone')] || result[k].phone || '').trim();
              result[k].email = String(r[headers.indexOf('Email')] || result[k].email || '').trim();
              result[k].address = addressVal || result[k].address || '';
              break;
            }
          }
          continue;
        }
        if (codeKey) seenCodes[codeKey] = true;

        result.push({
          code: code,
          name: name,
          type: type,
          group: String(r[headers.indexOf('PartnerGroup')] || '').trim(),
          taxId: String(r[headers.indexOf('TaxId')] || '').trim(),
          contactPerson: String(r[headers.indexOf('ContactPerson')] || '').trim(),
          phone: String(r[headers.indexOf('Phone')] || '').trim(),
          email: String(r[headers.indexOf('Email')] || '').trim(),
          address: addressVal,
          city: String(r[headers.indexOf('City')] || '').trim(),
          bankAccount: String(r[headers.indexOf('BankAccount')] || '').trim(),
          bankName: String(r[headers.indexOf('BankName')] || '').trim(),
          paymentTerms: String(r[headers.indexOf('PaymentTerms')] || 'COD').trim(),
          creditLimit: Number(r[headers.indexOf('CreditLimit')] || 0) || 0,
          debtTermDays: Number(r[headers.indexOf('DebtTermDays')] || 0) || 0,
          accountCode: String(r[headers.indexOf('AccountCode')] || (type === 'NCC' ? '331' : '131')).trim(),
          status: status,
          note: String(r[headers.indexOf('Note')] || '').trim()
        });
      }
    }

    return {
      success: true,
      message: 'Đã nạp ' + result.length + ' nhà cung cấp / đối tác từ Query result.',
      data: result
    };
  } catch (err) {
    return {
      success: false,
      code: 'PARTNERS_GET_FAILED',
      message: 'Lỗi nạp đối tác: ' + (err && err.message ? err.message : String(err))
    };
  }
}

function partnersSaveMasterData(token, payload) {
  try {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Thiếu dữ liệu đối tác.');
    }
    var sheet = partnersEnsureSheet_(true);
    if (!sheet) throw new Error('Không thể khởi tạo sheet Partners.');

    var name = String(payload.name || payload.partnerName || '').trim();
    if (!name) throw new Error('Tên đối tác không được để trống.');

    var type = String(payload.type || payload.partnerType || 'NCC').toUpperCase().trim();
    if (['NCC', 'KHACH_HANG', 'CA_HAI', 'CUSTOMER'].indexOf(type) === -1) {
      type = 'NCC';
    }
    if (type === 'CUSTOMER') type = 'KHACH_HANG';

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) {
      return String(h || '').trim();
    });

    var codeIdx = headers.indexOf('PartnerCode');
    var lastRow = sheet.getLastRow();
    var code = String(payload.code || payload.partnerCode || '').trim();
    var targetRowIndex = -1;

    if (code && lastRow >= 2) {
      var existingCodes = sheet.getRange(2, codeIdx + 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < existingCodes.length; i++) {
        if (String(existingCodes[i][0] || '').trim().toLowerCase() === code.toLowerCase()) {
          targetRowIndex = i + 2;
          break;
        }
      }
    }

    // Auto-generate code if missing
    if (!code) {
      var prefix = type === 'KHACH_HANG' ? 'KH' : (type === 'CA_HAI' ? 'DT' : 'NCC');
      var maxNum = 0;
      if (lastRow >= 2) {
        var existingCodes = sheet.getRange(2, codeIdx + 1, lastRow - 1, 1).getValues();
        for (var j = 0; j < existingCodes.length; j++) {
          var cStr = String(existingCodes[j][0] || '').trim();
          if (cStr.indexOf(prefix) === 0) {
            var n = parseInt(cStr.substring(prefix.length), 10);
            if (!isNaN(n) && n > maxNum) maxNum = n;
          }
        }
      }
      code = prefix + ('000' + (maxNum + 1)).slice(-3);
    }

    var nowStr = Utilities.formatDate(new Date(), VN_TIMEZONE || 'GMT+7', 'yyyy-MM-dd HH:mm:ss');
    var actor = 'Admin';
    if (token) {
      try {
        if (typeof warehouseResolveActor_ === 'function') {
          var a = warehouseResolveActor_(token);
          if (a && a.username) actor = a.username;
        }
      } catch(e) {}
    }

    var rowData = [];
    for (var h = 0; h < headers.length; h++) {
      var col = headers[h];
      switch (col) {
        case 'SchemaVersion': rowData.push(PARTNER_SCHEMA_VERSION_); break;
        case 'PartnerCode': rowData.push(code); break;
        case 'PartnerName': rowData.push(name); break;
        case 'PartnerType': rowData.push(type); break;
        case 'PartnerGroup': rowData.push(String(payload.group || payload.partnerGroup || 'Chung').trim()); break;
        case 'TaxId': rowData.push(String(payload.taxId || '').trim()); break;
        case 'ContactPerson': rowData.push(String(payload.contactPerson || payload.deliverer || '').trim()); break;
        case 'Phone': rowData.push(String(payload.phone || '').trim()); break;
        case 'Email': rowData.push(String(payload.email || '').trim()); break;
        case 'Address': rowData.push(String(payload.address || payload.partnerAddress || '').trim()); break;
        case 'City': rowData.push(String(payload.city || '').trim()); break;
        case 'BankAccount': rowData.push(String(payload.bankAccount || '').trim()); break;
        case 'BankName': rowData.push(String(payload.bankName || '').trim()); break;
        case 'PaymentTerms': rowData.push(String(payload.paymentTerms || 'COD').trim()); break;
        case 'CreditLimit': rowData.push(Number(payload.creditLimit || 0) || 0); break;
        case 'DebtTermDays': rowData.push(Number(payload.debtTermDays || 0) || 0); break;
        case 'AccountCode': rowData.push(String(payload.accountCode || (type === 'NCC' ? '331' : '131')).trim()); break;
        case 'Status': rowData.push(String(payload.status || 'ACTIVE').toUpperCase().trim()); break;
        case 'Note': rowData.push(String(payload.note || '').trim()); break;
        case 'CreatedBy': rowData.push(targetRowIndex > 0 ? sheet.getRange(targetRowIndex, h + 1).getValue() || actor : actor); break;
        case 'CreatedAt': rowData.push(targetRowIndex > 0 ? sheet.getRange(targetRowIndex, h + 1).getValue() || nowStr : nowStr); break;
        case 'UpdatedAt': rowData.push(nowStr); break;
        default: rowData.push(''); break;
      }
    }

    if (targetRowIndex > 0) {
      sheet.getRange(targetRowIndex, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    return {
      success: true,
      message: (targetRowIndex > 0 ? 'Đã cập nhật đối tác ' : 'Đã thêm đối tác mới ') + code + ' - ' + name,
      data: {
        code: code,
        name: name,
        type: type,
        taxId: String(payload.taxId || '').trim(),
        contactPerson: String(payload.contactPerson || payload.deliverer || '').trim(),
        address: String(payload.address || payload.partnerAddress || '').trim()
      }
    };
  } catch (err) {
    return {
      success: false,
      code: 'PARTNERS_SAVE_FAILED',
      message: 'Lỗi lưu đối tác: ' + (err && err.message ? err.message : String(err))
    };
  }
}

function partnersDeleteMasterData(token, code) {
  try {
    if (!code) throw new Error('Cần cung cấp mã đối tác.');
    var sheet = partnersEnsureSheet_(true);
    if (!sheet) throw new Error('Bảng Partners chưa được khởi tạo.');

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) {
      return String(h || '').trim();
    });
    var codeIdx = headers.indexOf('PartnerCode');
    var statusIdx = headers.indexOf('Status');
    var updatedIdx = headers.indexOf('UpdatedAt');
    var lastRow = sheet.getLastRow();

    if (lastRow < 2 || codeIdx === -1) {
      throw new Error('Không tìm thấy đối tác ' + code);
    }

    var existingCodes = sheet.getRange(2, codeIdx + 1, lastRow - 1, 1).getValues();
    var targetRow = -1;
    for (var i = 0; i < existingCodes.length; i++) {
      if (String(existingCodes[i][0] || '').trim().toLowerCase() === String(code).trim().toLowerCase()) {
        targetRow = i + 2;
        break;
      }
    }

    if (targetRow === -1) {
      throw new Error('Không tìm thấy đối tác có mã: ' + code);
    }

    var nowStr = Utilities.formatDate(new Date(), VN_TIMEZONE || 'GMT+7', 'yyyy-MM-dd HH:mm:ss');
    if (statusIdx !== -1) {
      sheet.getRange(targetRow, statusIdx + 1).setValue('INACTIVE');
    }
    if (updatedIdx !== -1) {
      sheet.getRange(targetRow, updatedIdx + 1).setValue(nowStr);
    }

    return {
      success: true,
      message: 'Đã tạm ngưng giao dịch (INACTIVE) đối tác: ' + code
    };
  } catch (err) {
    return {
      success: false,
      code: 'PARTNERS_DELETE_FAILED',
      message: 'Lỗi ngừng đối tác: ' + (err && err.message ? err.message : String(err))
    };
  }
}
