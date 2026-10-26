/**
 * =============================================================================
 * ENTERPRISE TAX MANAGEMENT ENGINE (THUẾ GTGT, TNDN, TNCN & HĐĐT TT80)
 * Tham chiếu thiết kế: minh-quang-enterprise/src/tax/taxService.js
 * Quản lý:
 * 1. Danh mục Tiểu mục nộp Ngân sách Nhà nước (Kho bạc TT 324/2016 & TT 80)
 * 2. Tờ khai thuế GTGT Mẫu 01/GTGT, Thuế TNDN tạm nộp, Thuế TNCN Mẫu 05/KK
 * 3. Giấy nộp tiền vào Ngân sách Nhà nước (Tax Payments)
 * 4. Tính toán bóc tách thuế GTGT Bán ra (0%, 5%, 8%, 10%, KCT) & Mua vào
 * 5. Tra cứu MST doanh nghiệp thực tế từ CSDL Partners & VatInvoices
 * =============================================================================
 */

const TAX_ROLES_ = ['admin', 'superadmin', 'manager', 'accounting', 'accountant'];

// Danh mục Tiểu mục nộp Ngân sách Nhà nước chuẩn Kho bạc (TT 324/2016/TT-BTC & TT 80)
const TAX_TREASURY_ITEMS_ = [
  { code: '1701', name: 'Thuế GTGT hàng SXKD trong nước', type: 'GTGT', chapter: '754' },
  { code: '1702', name: 'Thuế GTGT hàng nhập khẩu', type: 'GTGT', chapter: '754' },
  { code: '1052', name: 'Thuế TNDN từ hoạt động SXKD', type: 'TNDN', chapter: '754' },
  { code: '1053', name: 'Thuế TNDN từ chuyển nhượng BĐS', type: 'TNDN', chapter: '754' },
  { code: '1001', name: 'Thuế TNCN từ tiền lương, tiền công', type: 'TNCN', chapter: '754' },
  { code: '1003', name: 'Thuế TNCN từ đầu tư vốn, chuyển nhượng', type: 'TNCN', chapter: '754' },
  { code: '1004', name: 'Thuế TNCN từ hoạt động kinh doanh cá nhân', type: 'TNCN', chapter: '754' },
  { code: '2862', name: 'Lệ phí Môn bài bậc 1 (Vốn > 10 tỷ - 3.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 3000000 },
  { code: '2863', name: 'Lệ phí Môn bài bậc 2 (Vốn <= 10 tỷ - 2.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 2000000 },
  { code: '2864', name: 'Lệ phí Môn bài chi nhánh, VPĐD (1.000.000đ)', type: 'MON_BAI', chapter: '754', amount: 1000000 },
  { code: '1751', name: 'Thuế Tiêu thụ đặc biệt hàng trong nước', type: 'TTDB', chapter: '754' },
  { code: '4944', name: 'Tiền chậm nộp thuế GTGT', type: 'TIEN_PHAT', chapter: '754' },
  { code: '4918', name: 'Tiền chậm nộp thuế TNDN', type: 'TIEN_PHAT', chapter: '754' },
  { code: '4917', name: 'Tiền chậm nộp thuế TNCN', type: 'TIEN_PHAT', chapter: '754' }
];

function setupTaxBackend(token) {
  purchaseRequireActor_(token, ['admin', 'superadmin']);
  const ss = getPurchaseSpreadsheet_();
  const sheets = [
    {
      name: 'TaxDeclarations',
      headers: [
        'DeclarationCode', 'TaxType', 'Period', 'Year', 'QuarterOrMonth',
        'SubmissionDate', 'Status', 'RevenueKct', 'Revenue0', 'Revenue5',
        'Tax5', 'Revenue8', 'Tax8', 'Revenue10', 'Tax10', 'TotalTaxPayable',
        'Notes', 'CreatedBy', 'CreatedAt'
      ]
    },
    {
      name: 'TaxPayments',
      headers: [
        'PaymentCode', 'TreasuryItemCode', 'TreasuryItemName', 'Period', 'Amount',
        'PaymentDate', 'PaymentMethod', 'BankAccount', 'ReferenceNo', 'Status',
        'Notes', 'CreatedBy', 'CreatedAt'
      ]
    }
  ];

  const initialized = [];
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
    message: 'Khởi tạo cấu trúc phân hệ Quản lý Thuế & Tờ khai thành công.',
    initialized: initialized
  };
}

/**
 * 1. LẤY DANH MỤC TIỂU MỤC NỘP THUẾ KHO BẠC
 */
function taxGetTreasuryItems() {
  return {
    success: true,
    data: TAX_TREASURY_ITEMS_
  };
}

/**
 * 2. LẤY DANH SÁCH TỜ KHAI THUẾ (TAX DECLARATIONS)
 */
function taxGetDeclarations(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxDeclarations');
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const opts = options || {};
  const data = sheet.getDataRange().getValues();
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(row[0] || '').trim();
    if (!code) continue;

    const taxType = String(row[1] || '').trim().toUpperCase();
    const period = String(row[2] || '').trim();
    const year = Number(row[3] || 0);
    const status = String(row[6] || 'DRAFT').trim().toUpperCase();

    if (opts.taxType && opts.taxType.toUpperCase() !== taxType) continue;
    if (opts.period && opts.period !== period) continue;
    if (opts.year && opts.year !== year) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;

    list.push({
      declarationCode: code,
      taxType: taxType,
      period: period,
      year: year,
      quarterOrMonth: String(row[4] || '').trim(),
      submissionDate: row[5] ? String(row[5]).trim() : '',
      status: status,
      revenueKct: Number(row[7] || 0),
      revenue0: Number(row[8] || 0),
      revenue5: Number(row[9] || 0),
      tax5: Number(row[10] || 0),
      revenue8: Number(row[11] || 0),
      tax8: Number(row[12] || 0),
      revenue10: Number(row[13] || 0),
      tax10: Number(row[14] || 0),
      totalTaxPayable: Number(row[15] || 0),
      notes: String(row[16] || '').trim(),
      createdBy: String(row[17] || '').trim(),
      createdAt: String(row[18] || '').trim()
    });
  }

  return { success: true, data: list };
}

/**
 * 3. LƯU / CẬP NHẬT TỜ KHAI THUẾ
 */
function taxSaveDeclaration(token, declData) {
  const actor = purchaseRequireActor_(token, TAX_ROLES_);
  if (!declData || !declData.taxType || !declData.period) {
    throw new Error('Thiếu thông tin loại thuế hoặc kỳ kê khai.');
  }

  const ss = getPurchaseSpreadsheet_();
  setupTaxBackend(token);
  const sheet = ss.getSheetByName('TaxDeclarations');

  const now = new Date();
  const nowStr = now.toISOString();
  const taxType = String(declData.taxType).toUpperCase();
  const period = String(declData.period).trim();
  const year = declData.year || now.getFullYear();
  const code = String(declData.declarationCode || ('TK-' + taxType + '-' + period.replace(/\s+/g, '') + '-' + year)).trim();

  const data = sheet.getDataRange().getValues();
  let existingIndex = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0] || '').trim() === code) {
      existingIndex = i + 1;
      break;
    }
  }

  const row = [
    code,
    taxType,
    period,
    year,
    String(declData.quarterOrMonth || '').trim(),
    declData.submissionDate || now.toISOString().split('T')[0],
    String(declData.status || 'SUBMITTED').toUpperCase(),
    Number(declData.revenueKct || 0),
    Number(declData.revenue0 || 0),
    Number(declData.revenue5 || 0),
    Number(declData.tax5 || 0),
    Number(declData.revenue8 || 0),
    Number(declData.tax8 || 0),
    Number(declData.revenue10 || 0),
    Number(declData.tax10 || 0),
    Number(declData.totalTaxPayable || 0),
    String(declData.notes || '').trim(),
    actor.name || actor.email || 'Admin',
    existingIndex > 0 ? (data[existingIndex - 1][18] || nowStr) : nowStr
  ];

  if (existingIndex > 0) {
    sheet.getRange(existingIndex, 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }

  return {
    success: true,
    message: 'Đã lưu tờ khai thuế: ' + code,
    declarationCode: code
  };
}

/**
 * 4. LẤY DANH SÁCH GIẤY NỘP TIỀN THUẾ (TAX PAYMENTS)
 */
function taxGetPayments(token, options) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const sheet = ss.getSheetByName('TaxPayments');
  if (!sheet || sheet.getLastRow() <= 1) {
    return { success: true, data: [] };
  }

  const opts = options || {};
  const data = sheet.getDataRange().getValues();
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const code = String(row[0] || '').trim();
    if (!code) continue;

    const itemCode = String(row[1] || '').trim();
    const period = String(row[3] || '').trim();
    const status = String(row[9] || 'COMPLETED').trim().toUpperCase();

    if (opts.treasuryItemCode && opts.treasuryItemCode !== itemCode) continue;
    if (opts.period && opts.period !== period) continue;
    if (opts.status && opts.status.toUpperCase() !== status) continue;

    list.push({
      paymentCode: code,
      treasuryItemCode: itemCode,
      treasuryItemName: String(row[2] || '').trim(),
      period: period,
      amount: Number(row[4] || 0),
      paymentDate: row[5] ? String(row[5]).trim() : '',
      paymentMethod: String(row[6] || 'BANK_TRANSFER').trim(),
      bankAccount: String(row[7] || '').trim(),
      referenceNo: String(row[8] || '').trim(),
      status: status,
      notes: String(row[10] || '').trim(),
      createdBy: String(row[11] || '').trim(),
      createdAt: String(row[12] || '').trim()
    });
  }

  return { success: true, data: list };
}

/**
 * 5. LƯU CHỨNG TỪ NỘP THUẾ (GIẤY NỘP TIỀN KHO BẠC)
 */
function taxSavePayment(token, paymentData) {
  const actor = purchaseRequireActor_(token, TAX_ROLES_);
  if (!paymentData || !paymentData.treasuryItemCode || !paymentData.amount) {
    throw new Error('Thiếu thông tin tiểu mục nộp ngân sách hoặc số tiền.');
  }

  const ss = getPurchaseSpreadsheet_();
  setupTaxBackend(token);
  const sheet = ss.getSheetByName('TaxPayments');

  const now = new Date();
  const code = String(paymentData.paymentCode || ('GNT-' + Date.now().toString().slice(-6))).trim();
  const item = TAX_TREASURY_ITEMS_.find(t => t.code === paymentData.treasuryItemCode);
  const itemName = item ? item.name : (paymentData.treasuryItemName || 'Tiểu mục ' + paymentData.treasuryItemCode);

  const row = [
    code,
    String(paymentData.treasuryItemCode).trim(),
    itemName,
    String(paymentData.period || '').trim(),
    Number(paymentData.amount || 0),
    paymentData.paymentDate || now.toISOString().split('T')[0],
    String(paymentData.paymentMethod || 'BANK_TRANSFER').trim(),
    String(paymentData.bankAccount || '').trim(),
    String(paymentData.referenceNo || '').trim(),
    String(paymentData.status || 'COMPLETED').toUpperCase(),
    String(paymentData.notes || '').trim(),
    actor.name || actor.email || 'Admin',
    now.toISOString()
  ];

  sheet.appendRow(row);

  return {
    success: true,
    message: 'Đã ghi nhận giấy nộp tiền thuế: ' + code,
    paymentCode: code
  };
}

/**
 * 6. TÍNH TOÁN BÓC TÁCH THUẾ GTGT ĐẦU RA (OUTPUT VAT THEO THÔNG TƯ 80)
 * Bóc tách theo thuế suất: KCT, 0%, 5%, 8%, 10% từ bảng VatInvoices & SalesOrders
 */
function taxComputeOutputVat(token, period) {
  purchaseRequireActor_(token);
  const ss = getPurchaseSpreadsheet_();
  const vatSheet = ss.getSheetByName('VatInvoices');

  let kctDoanhThu = 0;
  let vat0DoanhThu = 0;
  let vat5DoanhThu = 0;
  let vat5Thue = 0;
  let vat8DoanhThu = 0;
  let vat8Thue = 0;
  let vat10DoanhThu = 0;
  let vat10Thue = 0;

  if (vatSheet && vatSheet.getLastRow() > 1) {
    const data = vatSheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const invDate = String(row[2] || '');
      const subtotal = Number(row[12] || 0);
      const taxRateStr = String(row[13] || '').trim();
      const taxAmt = Number(row[14] || 0);

      // Lọc kỳ tính thuế nếu có
      if (period && period !== 'ALL') {
        if (!invDate.includes(period)) continue;
      }

      if (taxRateStr === '0%' || taxRateStr === '0') {
        vat0DoanhThu += subtotal;
      } else if (taxRateStr === '5%' || taxRateStr === '5' || taxRateStr === '0.05') {
        vat5DoanhThu += subtotal;
        vat5Thue += taxAmt || Math.round(subtotal * 0.05);
      } else if (taxRateStr === '8%' || taxRateStr === '8' || taxRateStr === '0.08') {
        vat8DoanhThu += subtotal;
        vat8Thue += taxAmt || Math.round(subtotal * 0.08);
      } else if (taxRateStr === '10%' || taxRateStr === '10' || taxRateStr === '0.1') {
        vat10DoanhThu += subtotal;
        vat10Thue += taxAmt || Math.round(subtotal * 0.1);
      } else if (taxRateStr.toUpperCase() === 'KCT' || taxRateStr.toLowerCase().includes('khong')) {
        kctDoanhThu += subtotal;
      } else {
        // Mặc định 8% nếu không ghi rõ
        vat8DoanhThu += subtotal;
        vat8Thue += taxAmt || Math.round(subtotal * 0.08);
      }
    }
  }

  const tongDoanhThu = kctDoanhThu + vat0DoanhThu + vat5DoanhThu + vat8DoanhThu + vat10DoanhThu;
  const tongThueBanRa = vat5Thue + vat8Thue + vat10Thue;

  return {
    success: true,
    period: period || 'ALL',
    kctDoanhThu: kctDoanhThu,
    vat0DoanhThu: vat0DoanhThu,
    vat5DoanhThu: vat5DoanhThu,
    vat5Thue: vat5Thue,
    vat8DoanhThu: vat8DoanhThu,
    vat8Thue: vat8Thue,
    vat10DoanhThu: vat10DoanhThu,
    vat10Thue: vat10Thue,
    tongDoanhThu: tongDoanhThu,
    tongThueBanRa: tongThueBanRa
  };
}

/**
 * 7. TRA CỨU DOANH NGHIỆP QUA MST THẬT TRONG CSDL (PARTNERS & VAT INVOICES)
 * Tuyệt đối không dùng dữ liệu mock / hardcoded
 */
function taxLookupCompanyByMst(token, taxCode) {
  purchaseRequireActor_(token);
  if (!taxCode) throw new Error('Vui lòng cung cấp mã số thuế cần tra cứu.');

  const mstClean = String(taxCode).trim().replace(/\D/g, '');
  if (mstClean.length < 10) {
    throw new Error('Mã số thuế không hợp lệ (yêu cầu từ 10 đến 13 chữ số).');
  }

  const ss = getPurchaseSpreadsheet_();

  // 1. Tra cứu trong bảng Partners
  const pSheet = ss.getSheetByName('Partners');
  if (pSheet && pSheet.getLastRow() > 1) {
    const pData = pSheet.getDataRange().getValues();
    const headers = pData[0].map(h => String(h || '').trim().toLowerCase());
    let taxCol = headers.indexOf('taxid');
    if (taxCol === -1) taxCol = headers.indexOf('tax_id');
    if (taxCol === -1) taxCol = headers.indexOf('taxcode');
    if (taxCol === -1) taxCol = headers.indexOf('mã số thuế');
    if (taxCol === -1) taxCol = headers.indexOf('mst');
    if (taxCol === -1) taxCol = 5;

    let nameCol = headers.indexOf('partnername');
    if (nameCol === -1) nameCol = headers.indexOf('name');
    if (nameCol === -1) nameCol = headers.indexOf('tên đối tác');
    if (nameCol === -1) nameCol = (headers.indexOf('partnercode') !== -1 ? headers.indexOf('partnercode') + 1 : 2);

    let addrCol = headers.indexOf('address');
    if (addrCol === -1) addrCol = headers.indexOf('địa chỉ');

    let phoneCol = headers.indexOf('phone');
    if (phoneCol === -1) phoneCol = headers.indexOf('số điện thoại');

    let mailCol = headers.indexOf('email');

    for (let i = 1; i < pData.length; i++) {
      const rowTax = String(pData[i][taxCol] || '').trim().replace(/\D/g, '');
      if (rowTax && (rowTax === mstClean || rowTax.startsWith(mstClean))) {
        return {
          success: true,
          found: true,
          source: 'Partners',
          taxCode: String(pData[i][taxCol]).trim(),
          name: String(pData[i][nameCol]).trim(),
          address: addrCol !== -1 ? String(pData[i][addrCol] || '').trim() : '',
          phone: phoneCol !== -1 ? String(pData[i][phoneCol] || '').trim() : '',
          email: mailCol !== -1 ? String(pData[i][mailCol] || '').trim() : ''
        };
      }
    }
  }

  // 2. Tra cứu trong bảng VatInvoices (lịch sử hóa đơn đã lập)
  const vSheet = ss.getSheetByName('VatInvoices');
  if (vSheet && vSheet.getLastRow() > 1) {
    const vData = vSheet.getDataRange().getValues();
    const vHeaders = vData[0].map(h => String(h || '').trim().toLowerCase());
    let vTaxCol = vHeaders.indexOf('taxcode');
    if (vTaxCol === -1) vTaxCol = 8;
    let vCompCol = vHeaders.indexOf('companyname');
    if (vCompCol === -1) vCompCol = 7;
    let vBuyerCol = vHeaders.indexOf('customername');
    if (vBuyerCol === -1) vBuyerCol = 6;
    let vAddrCol = vHeaders.indexOf('address');
    if (vAddrCol === -1) vAddrCol = 9;
    let vMailCol = vHeaders.indexOf('email');
    if (vMailCol === -1) vMailCol = 10;
    let vPhoneCol = vHeaders.indexOf('phone');
    if (vPhoneCol === -1) vPhoneCol = 11;

    for (let j = 1; j < vData.length; j++) {
      const rowTax = String(vData[j][vTaxCol] || '').trim().replace(/\D/g, '');
      if (rowTax && (rowTax === mstClean || rowTax.startsWith(mstClean))) {
        return {
          success: true,
          found: true,
          source: 'VatInvoices',
          taxCode: String(vData[j][vTaxCol]).trim(),
          name: String(vData[j][vCompCol] || vData[j][vBuyerCol]).trim(),
          address: String(vData[j][vAddrCol] || '').trim(),
          phone: String(vData[j][vPhoneCol] || '').trim(),
          email: String(vData[j][vMailCol] || '').trim()
        };
      }
    }
  }

  // Không tìm thấy trong CSDL
  return {
    success: true,
    found: false,
    taxCode: mstClean,
    message: 'Không tìm thấy doanh nghiệp có MST ' + mstClean + ' trong CSDL Đối tác. Vui lòng điền thông tin để hệ thống ghi nhớ.'
  };
}
