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

const SEED_DEFAULT_PARTNERS_ = [
  [
    1, 'NCC001', 'Công ty TNHH Thực Phẩm Tân Nam (Teisseire France)', 'NCC',
    'Syrup & Đồ uống pha chế', '0302821199', 'Mr. Jean-Luc / Anh Tuấn',
    '02838234567', 'order@tannamfood.vn', '45 Lê Duẩn, P. Bến Nghé, Quận 1',
    'TP. Hồ Chí Minh', '0071001234567', 'Vietcombank - CN TP.HCM',
    'Net 30', 500000000, 30, '331', 'ACTIVE', 'Nhà phân phối độc quyền Teisseire tại VN',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'NCC002', 'Công ty Fonterra Brands Việt Nam (Anchor NZ)', 'NCC',
    'Bơ sữa & Phô mai tươi', '0304958123', 'Chị Lan Phương',
    '02839101234', 'sales@fonterra.vn', 'Tòa nhà Bitexco, 2 Hải Triều, Bến Nghé, Q1',
    'TP. Hồ Chí Minh', '0011009876543', 'Vietcombank - Sở Giao Dịch',
    'Net 15', 300000000, 15, '331', 'ACTIVE', 'Cung cấp bơ Anchor & whipping cream',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'NCC003', 'Công ty TNHH Phân Phối Sành Điệu (Barilla & Gourmet)', 'NCC',
    'Mì Ý, Sốt & Đồ hộp Âu', '0305889922', 'Anh Minh',
    '02837401122', 'contact@sanhdieu.com.vn', '12 Thảo Điền, TP. Thủ Đức',
    'TP. Hồ Chí Minh', '19033456789012', 'Techcombank - CN Thảo Điền',
    'COD', 100000000, 0, '331', 'ACTIVE', 'Nhập khẩu trực tiếp Barilla Ý',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'KH001', 'Khách Vãng Lai / Bán Lẻ', 'KHACH_HANG',
    'Khách lẻ quầy', '', 'Khách lẻ',
    '', '', 'Tại quầy thu ngân các chi nhánh Annam',
    'Toàn quốc', '', '',
    'Thanh toán ngay', 0, 0, '131', 'ACTIVE', 'Khách hàng cá nhân mua trực tiếp',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'KH002', 'Nhà Hàng Pizza 4P\'s - CN Hai Bà Trưng', 'KHACH_HANG',
    'Khách buôn Horeca F&B', '0105829144', 'Bếp trưởng Pierre',
    '02439361111', 'kitchen@pizza4ps.com', '24 Lý Quốc Sư, Hoàn Kiếm',
    'Hà Nội', '0021004567890', 'Vietcombank - CN Hà Nội',
    'Net 30', 150000000, 30, '131', 'ACTIVE', 'Hợp đồng cung cấp phô mai & rượu vang cao cấp',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'KH003', 'Khách Sạn Sofitel Legend Metropole Hanoi', 'KHACH_HANG',
    'Khách sạn 5 sao cao cấp', '0100108922', 'Ms. Thu Hà (Purchasing Manager)',
    '02438266919', 'purchase@metropole.com', '15 Ngô Quyền, Tràng Tiền, Hoàn Kiếm',
    'Hà Nội', '0011001122334', 'Vietcombank - Sở Giao Dịch',
    'Net 60', 300000000, 60, '131', 'ACTIVE', 'Hợp đồng cung ứng thực phẩm nhập khẩu năm 2026',
    'System', '2026-01-01', '2026-01-01'
  ],
  [
    1, 'DT001', 'Công ty CP Giao Hàng Nhanh (GHN Logistics)', 'CA_HAI',
    'Đối tác Vận chuyển & Giao nhận', '0312527294', 'Điều phối viên Kho Vận',
    '1900636677', 'ops@ghn.vn', 'Kho tổng Tân Bình, TP. Hồ Chí Minh',
    'TP. Hồ Chí Minh', '110002837465', 'VietinBank - CN TP.HCM',
    'Net 15', 50000000, 15, '331', 'ACTIVE', 'Đối tác vận chuyển điều chuyển kho & giao hàng đại lý',
    'System', '2026-01-01', '2026-01-01'
  ]
];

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
  } else if (sheet.getLastColumn() < PARTNER_SHEET_HEADERS_.length) {
    var existingCols = sheet.getLastColumn();
    var missingHeaders = PARTNER_SHEET_HEADERS_.slice(existingCols);
    if (missingHeaders.length > 0) {
      sheet.getRange(1, existingCols + 1, 1, missingHeaders.length).setValues([missingHeaders]);
    }
  }
  return sheet;
}

function partnersGetMasterData(token, filterType) {
  try {
    var sheet = partnersEnsureSheet_(true);
    if (!sheet) {
      return { success: false, code: 'NO_SHEET', message: 'Không thể truy cập bảng Partners.' };
    }
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      return { success: true, message: 'Danh sách đối tác trống.', data: [] };
    }

    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) {
      return String(h || '').trim();
    });

    var rows = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
    var filter = String(filterType || 'ALL').toUpperCase().trim();
    var result = [];

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var code = String(r[headers.indexOf('PartnerCode')] || '').trim();
      var name = String(r[headers.indexOf('PartnerName')] || '').trim();
      if (!code && !name) continue;

      var type = String(r[headers.indexOf('PartnerType')] || 'CA_HAI').toUpperCase().trim();
      var status = String(r[headers.indexOf('Status')] || 'ACTIVE').toUpperCase().trim();

      // Filter by type: NCC, KHACH_HANG, or ALL
      if (filter === 'NCC' && type !== 'NCC' && type !== 'CA_HAI') continue;
      if ((filter === 'KHACH_HANG' || filter === 'CUSTOMER') && type !== 'KHACH_HANG' && type !== 'CA_HAI') continue;

      result.push({
        code: code,
        name: name,
        type: type,
        group: String(r[headers.indexOf('PartnerGroup')] || '').trim(),
        taxId: String(r[headers.indexOf('TaxId')] || '').trim(),
        contactPerson: String(r[headers.indexOf('ContactPerson')] || '').trim(),
        phone: String(r[headers.indexOf('Phone')] || '').trim(),
        email: String(r[headers.indexOf('Email')] || '').trim(),
        address: String(r[headers.indexOf('Address')] || '').trim(),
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

    return {
      success: true,
      message: 'Đã nạp ' + result.length + ' đối tác từ CSDL nguồn Partners.',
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
