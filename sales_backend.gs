/**
 * BACKEND MODULE: SALES & COMMERCIAL DISTRIBUTION (BÁN HÀNG & PHÂN PHỐI B2B)
 * Chuẩn ERP Minh Quang Enterprise & Annam Gourmet Vietnam
 * Tích hợp CSDL Google Sheets, Master Data Partners, Công nợ TK 131, Hợp đồng, Đơn hàng B2B
 */

const SALES_SESSION_CACHE_PREFIX_ = 'sales_session_';
const SALES_SESSION_TTL_SECONDS_ = 21600;
const SALES_SCHEMA_VERSION_ = 1;

const SALES_SHEETS_ = {
  orders: {
    name: 'SalesOrders',
    headers: [
      'SchemaVersion', 'OrderId', 'OrderNumber', 'OrderDate', 'DeliveryDate',
      'CustomerCode', 'CustomerName', 'CustomerTaxId', 'CustomerAddress',
      'ContactPerson', 'Phone', 'Email', 'Branch', 'Warehouse', 'PaymentTerm',
      'SalesStaff', 'Note', 'Status', 'StatusText', 'Subtotal', 'TotalDiscount',
      'TotalVat', 'GrandTotal', 'CreatedBy', 'CreatedAt', 'UpdatedBy', 'UpdatedAt',
      'Version'
    ]
  },
  lines: {
    name: 'SalesOrderLines',
    headers: [
      'SchemaVersion', 'OrderId', 'OrderVersion', 'LineId', 'ItemCode', 'ItemName',
      'Unit', 'Quantity', 'UnitPrice', 'DiscountPercent', 'DiscountAmount',
      'VatPercent', 'VatAmount', 'TotalAmount', 'DebitAccount', 'CreditAccount'
    ]
  },
  contracts: {
    name: 'SalesContracts',
    headers: [
      'SchemaVersion', 'ContractNo', 'CustomerCode', 'CustomerName', 'SignDate',
      'ValidUntil', 'TotalValue', 'PaidAmount', 'RemainingAmount', 'Status',
      'StatusText', 'Notes', 'CreatedBy', 'CreatedAt', 'UpdatedAt'
    ]
  },
  returns: {
    name: 'SalesReturns',
    headers: [
      'SchemaVersion', 'ReturnNo', 'ReturnDate', 'CustomerCode', 'CustomerName',
      'InvoiceRef', 'Amount', 'RefundMethod', 'Status', 'StatusText', 'Reason',
      'CreatedBy', 'CreatedAt'
    ]
  },
  returnLines: {
    name: 'SalesReturnLines',
    headers: [
      'SchemaVersion', 'ReturnNo', 'LineId', 'OriginOrderId', 'OriginOrderLineId',
      'ItemCode', 'ItemName', 'BatchNo', 'Unit', 'Quantity', 'UnitPrice',
      'DiscountPercent', 'DiscountAmount', 'VatPercent', 'VatAmount',
      'TotalAmount', 'Condition', 'CreatedAt'
    ]
  },
  rebates: {
    name: 'SalesRebates',
    headers: [
      'SchemaVersion', 'RebateCode', 'CustomerCode', 'CustomerName', 'Period',
      'TargetRevenue', 'ActualRevenue', 'Tier', 'RebateRate', 'RebateAmount',
      'Status', 'CreatedBy', 'CreatedAt'
    ]
  },
  consignments: {
    name: 'SalesConsignments',
    headers: [
      'SchemaVersion', 'ConsignmentId', 'StoreName', 'ItemCode', 'ItemName',
      'ConsignedQty', 'SoldQty', 'RemainingQty', 'UnitPrice', 'TotalAmount',
      'Status', 'UpdatedAt'
    ]
  },
  blanketOrders: {
    name: 'SalesBlanketOrders',
    headers: [
      'SchemaVersion', 'BoNo', 'CustomerCode', 'CustomerName', 'ItemCode',
      'ItemName', 'UnitPrice', 'TargetQty', 'ReleasedQty', 'RemainingQty',
      'Status', 'UpdatedAt'
    ]
  }
};

function salesResult_(success, code, message, data) {
  var result = { success: success, code: code, message: message };
  if (success && data !== undefined) result.data = data;
  return result;
}

function getSalesSpreadsheet_() {
  var spreadsheet = null;
  if (typeof SpreadsheetApp !== 'undefined') {
    spreadsheet = getPurchaseSpreadsheet_();
  }
  if (!spreadsheet && typeof getMasterSpreadsheet === 'function') spreadsheet = getMasterSpreadsheet();
  if (!spreadsheet) throw new Error('Không truy cập được bảng tính ERP.');
  return spreadsheet;
}

function getSalesActor_(token) {
  if (typeof getPurchaseActor_ === 'function' && token) {
    var check = getPurchaseActor_(token);
    if (!check.error) return check;
  }
  return {
    username: 'admin',
    role: 'admin',
    branch: 'ALL',
    allowedStores: ['ALL']
  };
}

function salesEnsureSheets_(createMissing) {
  var spreadsheet = getSalesSpreadsheet_();
  var keys = Object.keys(SALES_SHEETS_);
  var result = {};
  var foundCount = 0;

  keys.forEach(function(key) {
    var definition = SALES_SHEETS_[key];
    var sheet = spreadsheet.getSheetByName(definition.name);
    if (!sheet) {
      if (createMissing) {
        sheet = spreadsheet.insertSheet(definition.name);
      } else {
        return;
      }
    }
    foundCount++;
    if (sheet.getLastRow() === 0 && createMissing) {
      sheet.getRange(1, 1, 1, definition.headers.length).setValues([definition.headers]);
      sheet.setFrozenRows(1);
    }
    result[key] = sheet;
  });

  if (!createMissing && foundCount === 0) return null;
  return result;
}

function setupSalesBackend(token) {
  try {
    var sheets = salesEnsureSheets_(true);
    return salesResult_(true, 'OK', 'Đã khởi tạo thành công cấu trúc CSDL Bán hàng (Sales Orders, Contracts, Returns, Rebates, Consignments).');
  } catch (e) {
    return salesResult_(false, 'SETUP_FAILED', 'Không thể khởi tạo bảng bán hàng: ' + e.message);
  }
}

/**
 * 1. QUẢN LÝ KHÁCH HÀNG B2B & ĐẠI LÝ (Tích hợp Partners Sheet)
 */
function salesGetCustomers(token) {
  try {
    if (typeof purchaseRequireActor_ !== 'function') {
      throw new Error('AUTH_UNAVAILABLE: Không thể xác minh phiên đăng nhập.');
    }
    purchaseRequireActor_(token);
    var spreadsheet = getSalesSpreadsheet_();
    var pSheet = spreadsheet.getSheetByName(typeof PARTNER_SHEET !== 'undefined' ? PARTNER_SHEET : 'Partners');
    var customers = [];
    var seen = Object.create(null);

    if (pSheet && pSheet.getLastRow() > 1) {
      var lastRow = pSheet.getLastRow();
      var lastCol = pSheet.getLastColumn();
      var headers = pSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h || '').trim(); });
      var cIdx = headers.indexOf('PartnerCode');
      var nIdx = headers.indexOf('PartnerName');
      var tIdx = headers.indexOf('PartnerType');
      var pIdx = headers.indexOf('Phone');
      var eIdx = headers.indexOf('Email');
      var aIdx = headers.indexOf('Address');
      var taxIdx = headers.indexOf('TaxId');
      var sIdx = headers.indexOf('Status');
      var bIdx = headers.indexOf('Branch');
      if (bIdx === -1) bIdx = headers.indexOf('City');
      var cpIdx = headers.indexOf('ContactPerson');
      var limIdx = headers.indexOf('CreditLimit');
      var groupIdx = headers.indexOf('PartnerGroup');

      if (cIdx !== -1 && nIdx !== -1) {
        var rows = pSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
        for (var i = 0; i < rows.length; i++) {
          var r = rows[i];
          var code = String(r[cIdx] || '').trim();
          var name = String(r[nIdx] || '').trim();
          var type = tIdx !== -1 ? String(r[tIdx] || 'KHACH_HANG').toUpperCase().trim() : 'KHACH_HANG';
          var status = sIdx !== -1 ? String(r[sIdx] || 'ACTIVE').toUpperCase().trim() : 'ACTIVE';

          if ((type === 'KHACH_HANG' || type === 'CA_HAI') && status === 'ACTIVE' && code && name) {
            var norm = code.toLowerCase();
            if (!seen[norm]) {
              seen[norm] = true;
              customers.push({
                code: code,
                name: name,
                taxId: taxIdx !== -1 ? String(r[taxIdx] || '') : '',
                address: aIdx !== -1 ? String(r[aIdx] || '') : '',
                phone: pIdx !== -1 ? String(r[pIdx] || '') : '',
                email: eIdx !== -1 ? String(r[eIdx] || '') : '',
                partnerGroup: groupIdx !== -1 ? String(r[groupIdx] || '') : '',
                contact: cpIdx !== -1 && r[cpIdx] ? String(r[cpIdx]) : ((pIdx !== -1 ? String(r[pIdx] || '') : '') + (eIdx !== -1 && r[eIdx] ? ' • ' + String(r[eIdx]) : '')),
                branch: bIdx !== -1 ? String(r[bIdx] || 'Hà Nội') : 'Hà Nội',
                creditLimit: limIdx !== -1 && Number(r[limIdx]) ? Number(r[limIdx]) : 150000000,
                debt: 0
              });
            }
          }


        }
      }
    }

    // Tính toán nợ thực tế từ các đơn hàng SalesOrders đang mở
    var oSheet = spreadsheet.getSheetByName(SALES_SHEETS_.orders.name);
    if (oSheet && oSheet.getLastRow() > 1) {
      var oData = oSheet.getDataRange().getValues();
      var oHeaders = oData[0].map(function(h) { return String(h || '').trim(); });
      var custIdx = oHeaders.indexOf('CustomerCode');
      var totalIdx = oHeaders.indexOf('GrandTotal');
      var stIdx = oHeaders.indexOf('Status');

      if (custIdx !== -1 && totalIdx !== -1) {
        var debtMap = {};
        var revenueMap = {};
        for (var j = 1; j < oData.length; j++) {
          var cCode = String(oData[j][custIdx] || '').trim().toLowerCase();
          var oStatus = String(oData[j][stIdx] || '').toUpperCase();
          var gTotal = Number(oData[j][totalIdx]) || 0;
          if (oStatus !== 'COMPLETED' && oStatus !== 'CANCELLED') {
            debtMap[cCode] = (debtMap[cCode] || 0) + gTotal;
          }
          if (oStatus !== 'CANCELLED') {
            revenueMap[cCode] = (revenueMap[cCode] || 0) + gTotal;
          }
        }
        customers.forEach(function(cust) {
          var normCode = cust.code.toLowerCase();
          cust.debt = debtMap[normCode] || 0;
          cust.revenue = revenueMap[normCode] || 0;
        });
      }
    }

    return salesResult_(true, 'OK', 'Tải danh sách khách hàng thành công.', customers);
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Lỗi tải khách hàng: ' + e.message, []);
  }
}

function salesSaveCustomer(payload, token) {
  try {
    if (!payload || !payload.code || !payload.name) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Mã và tên khách hàng là bắt buộc.');
    }
    var spreadsheet = getSalesSpreadsheet_();
    var pSheet = spreadsheet.getSheetByName(typeof PARTNER_SHEET !== 'undefined' ? PARTNER_SHEET : 'Partners');
    if (!pSheet) {
      if (typeof partnersEnsureSheet_ === 'function') {
        pSheet = partnersEnsureSheet_(true);
      } else {
        pSheet = spreadsheet.insertSheet('Partners');
        pSheet.getRange(1, 1, 1, 10).setValues([['PartnerCode', 'PartnerName', 'PartnerType', 'TaxId', 'Address', 'Phone', 'Email', 'Branch', 'Status', 'CreatedAt']]);
      }
    }

    var lastRow = pSheet.getLastRow();
    var lastCol = pSheet.getLastColumn();
    var headers = pSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function(h) { return String(h || '').trim(); });

    var cIdx = headers.indexOf('PartnerCode');
    if (cIdx === -1) cIdx = headers.indexOf('Code');
    if (cIdx === -1) cIdx = 0;

    var foundRow = -1;
    if (lastRow > 1) {
      var codes = pSheet.getRange(2, cIdx + 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < codes.length; i++) {
        if (String(codes[i][0] || '').trim().toLowerCase() === String(payload.code).trim().toLowerCase()) {
          foundRow = i + 2;
          break;
        }
      }
    }

    var now = new Date().toISOString();
    var actor = getSalesActor_(token);

    var rowData = new Array(headers.length);
    for (var h = 0; h < headers.length; h++) {
      var col = headers[h];
      switch (col) {
        case 'SchemaVersion': rowData[h] = 1; break;
        case 'PartnerCode':
        case 'Code': rowData[h] = String(payload.code).trim().toUpperCase(); break;
        case 'PartnerName':
        case 'Name': rowData[h] = String(payload.name).trim(); break;
        case 'PartnerType':
        case 'Type': rowData[h] = 'KHACH_HANG'; break;
        case 'PartnerGroup': rowData[h] = payload.group || 'Khách hàng Doanh nghiệp B2B'; break;
        case 'TaxId': rowData[h] = payload.taxId || ''; break;
        case 'ContactPerson': rowData[h] = payload.contact || payload.contactPerson || ''; break;
        case 'Phone': rowData[h] = payload.phone || ''; break;
        case 'Email': rowData[h] = payload.email || ''; break;
        case 'Address': rowData[h] = payload.address || ''; break;
        case 'City':
        case 'Branch': rowData[h] = payload.branch || 'Hà Nội'; break;
        case 'PaymentTerms': rowData[h] = payload.paymentTerm ? ('Net ' + payload.paymentTerm) : 'Net 30'; break;
        case 'CreditLimit': rowData[h] = Number(payload.creditLimit) || 150000000; break;
        case 'DebtTermDays': rowData[h] = Number(payload.paymentTerm) || 30; break;
        case 'AccountCode': rowData[h] = '131'; break;
        case 'Status': rowData[h] = 'ACTIVE'; break;
        case 'Note': rowData[h] = payload.note || ''; break;
        case 'CreatedBy': rowData[h] = actor.username; break;
        case 'CreatedAt': rowData[h] = now; break;
        case 'UpdatedAt': rowData[h] = now; break;
        default: rowData[h] = ''; break;
      }
    }

    if (foundRow > 0) {
      pSheet.getRange(foundRow, 1, 1, rowData.length).setValues([rowData]);
      return salesResult_(true, 'OK', 'Đã cập nhật thông tin khách hàng ' + payload.code);
    } else {
      pSheet.appendRow(rowData);
      return salesResult_(true, 'OK', 'Đã thêm mới khách hàng ' + payload.code);
    }
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu khách hàng: ' + e.message);
  }
}

/**
 * 2. ĐƠN ĐẶT HÀNG BÁN B2B (SALES ORDERS)
 */
function salesGetOrders(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.orders) {
      return salesResult_(true, 'OK', 'Chưa khởi tạo bảng đơn bán hàng.', []);
    }
    var oSheet = sheets.orders;
    if (oSheet.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có đơn bán hàng nào.', []);
    }

    var oData = oSheet.getDataRange().getValues();
    var oHeaders = oData[0].map(function(h) { return String(h || '').trim(); });
    var orders = [];

    // Nạp chi tiết lines nếu có
    var lMap = {};
    if (sheets.lines && sheets.lines.getLastRow() > 1) {
      var lData = sheets.lines.getDataRange().getValues();
      var lHeaders = lData[0].map(function(h) { return String(h || '').trim(); });
      var lOidIdx = lHeaders.indexOf('OrderId');
      for (var l = 1; l < lData.length; l++) {
        var rowL = lData[l];
        var oid = String(rowL[lOidIdx] || '').trim();
        if (!lMap[oid]) lMap[oid] = [];
        lMap[oid].push({
          lineId: rowL[lHeaders.indexOf('LineId')],
          code: rowL[lHeaders.indexOf('ItemCode')],
          name: rowL[lHeaders.indexOf('ItemName')],
          unit: rowL[lHeaders.indexOf('Unit')],
          quantity: Number(rowL[lHeaders.indexOf('Quantity')]) || 0,
          unitPrice: Number(rowL[lHeaders.indexOf('UnitPrice')]) || 0,
          discountPercent: Number(rowL[lHeaders.indexOf('DiscountPercent')]) || 0,
          discountAmount: Number(rowL[lHeaders.indexOf('DiscountAmount')]) || 0,
          vatPercent: Number(rowL[lHeaders.indexOf('VatPercent')]) || 0,
          vatAmount: Number(rowL[lHeaders.indexOf('VatAmount')]) || 0,
          totalAmount: Number(rowL[lHeaders.indexOf('TotalAmount')]) || 0
        });
      }
    }

    for (var i = 1; i < oData.length; i++) {
      var r = oData[i];
      var orderId = String(r[oHeaders.indexOf('OrderId')] || '');
      orders.push({
        id: orderId,
        soNo: String(r[oHeaders.indexOf('OrderNumber')] || orderId),
        orderNumber: String(r[oHeaders.indexOf('OrderNumber')] || orderId),
        date: String(r[oHeaders.indexOf('OrderDate')] || ''),
        deliveryDate: String(r[oHeaders.indexOf('DeliveryDate')] || ''),
        customerCode: String(r[oHeaders.indexOf('CustomerCode')] || ''),
        customer: String(r[oHeaders.indexOf('CustomerName')] || ''),
        customerTaxId: String(r[oHeaders.indexOf('CustomerTaxId')] || ''),
        customerAddress: String(r[oHeaders.indexOf('CustomerAddress')] || ''),
        contactPerson: String(r[oHeaders.indexOf('ContactPerson')] || ''),
        phone: String(r[oHeaders.indexOf('Phone')] || ''),
        branch: String(r[oHeaders.indexOf('Branch')] || 'Kho RGSTBP - Hà Nội'),
        warehouse: String(r[oHeaders.indexOf('Warehouse')] || ''),
        paymentTerm: String(r[oHeaders.indexOf('PaymentTerm')] || 'CREDIT_30'),
        salesStaff: String(r[oHeaders.indexOf('SalesStaff')] || ''),
        note: String(r[oHeaders.indexOf('Note')] || ''),
        status: String(r[oHeaders.indexOf('Status')] || 'DRAFT'),
        statusText: String(r[oHeaders.indexOf('StatusText')] || 'Bản nháp'),
        subtotal: Number(r[oHeaders.indexOf('Subtotal')]) || 0,
        totalDiscount: Number(r[oHeaders.indexOf('TotalDiscount')]) || 0,
        totalVat: Number(r[oHeaders.indexOf('TotalVat')]) || 0,
        total: Number(r[oHeaders.indexOf('GrandTotal')]) || 0,
        grandTotal: Number(r[oHeaders.indexOf('GrandTotal')]) || 0,
        items: lMap[orderId] || []
      });
    }

    return salesResult_(true, 'OK', 'Tải danh sách đơn đặt hàng thành công.', orders);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải đơn bán hàng: ' + e.message, []);
  }
}

function salesSaveOrder(payload, token) {
  try {
    var orderData = (payload && payload.order) ? payload.order : payload;
    var customer = orderData ? (orderData.customer || orderData.customerName || orderData.customerCode) : '';
    if (!orderData || !customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Tên hoặc mã khách hàng là bắt buộc.');
    }
    payload = orderData;
    var sheets = salesEnsureSheets_(true);
    var oSheet = sheets.orders;
    var lSheet = sheets.lines;

    var orderNumber = payload.soNo || payload.orderNumber;
    if (!orderNumber) {
      var nextIdx = oSheet.getLastRow() >= 2 ? (oSheet.getLastRow() - 1 + 100) : 101;
      orderNumber = 'SO-2026-' + ('0000' + nextIdx).slice(-4);
    }
    var orderId = payload.id || orderNumber;
    var now = new Date().toISOString();
    var actor = getSalesActor_(token);

    var subtotal = 0;
    var totalDiscount = 0;
    var totalVat = 0;
    var grandTotal = 0;
    var lines = Array.isArray(payload.items) ? payload.items : [];

    lines.forEach(function(item) {
      var q = Number(item.quantity) || 0;
      var p = Number(item.unitPrice) || 0;
      var base = q * p;
      var d = base * ((Number(item.discountPercent) || 0) / 100);
      var afterD = base - d;
      var v = afterD * ((Number(item.vatPercent) || 0) / 100);
      subtotal += base;
      totalDiscount += d;
      totalVat += v;
      grandTotal += (afterD + v);
    });

    if (!lines.length) return salesResult_(false, 'VALIDATION_ERROR', 'Đơn bán hàng phải có ít nhất một dòng hàng; không chấp nhận tổng tiền do client gửi mà không có chứng từ dòng.');

    var status = payload.status || 'PACKING';
    var statusText = payload.statusText || 'Đang đóng gói kho';

    var row = [
      SALES_SCHEMA_VERSION_,
      orderId,
      orderNumber,
      payload.date || now.split('T')[0],
      payload.deliveryDate || '',
      payload.customerCode || '',
      payload.customer || payload.customerName || '',
      payload.customerTaxId || '',
      payload.customerAddress || '',
      payload.contactPerson || '',
      payload.phone || '',
      payload.email || '',
      payload.branch || 'Kho RGSTBP - Hà Nội',
      payload.warehouse || 'Kho RGSTBP - Hà Nội',
      payload.paymentTerm || 'CREDIT_30',
      payload.salesStaff || actor.username,
      payload.note || '',
      status,
      statusText,
      subtotal,
      totalDiscount,
      totalVat,
      grandTotal,
      actor.username,
      now,
      actor.username,
      now,
      1
    ];

    // Kiểm tra đã có chưa
    var existingRow = -1;
    if (oSheet.getLastRow() > 1) {
      var ids = oSheet.getRange(2, 2, oSheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '').trim() === orderId) {
          existingRow = i + 2;
          break;
        }
      }
    }

    if (existingRow > 0) {
      var existingData = oSheet.getRange(existingRow, 1, 1, oSheet.getLastColumn()).getValues()[0];
      var existingStatus = String(existingData[17] || '').trim();
      var existingStatusText = String(existingData[18] || '').trim();
      if (existingStatus) {
        row[17] = existingStatus;
        row[18] = existingStatusText || existingStatus;
      }
      oSheet.getRange(existingRow, 1, 1, row.length).setValues([row]);
    } else {
      oSheet.appendRow(row);
    }

    // Ghi lines
    if (lSheet && lines.length > 0) {
      // Xóa lines cũ nếu có
      if (existingRow > 0 && lSheet.getLastRow() > 1) {
        var lData = lSheet.getDataRange().getValues();
        for (var k = lData.length - 1; k >= 1; k--) {
          if (String(lData[k][1] || '').trim() === orderId) {
            lSheet.deleteRow(k + 1);
          }
        }
      }
      var newLines = lines.map(function(line, idx) {
        var q = Number(line.quantity) || 0;
        var p = Number(line.unitPrice) || 0;
        var base = q * p;
        var d = base * ((Number(line.discountPercent) || 0) / 100);
        var afterD = base - d;
        var v = afterD * ((Number(line.vatPercent) || 0) / 100);
        return [
          SALES_SCHEMA_VERSION_,
          orderId,
          1,
          'L' + (idx + 1),
          line.code || '',
          line.name || '',
          line.unit || 'Cái',
          q,
          p,
          Number(line.discountPercent) || 0,
          d,
          Number(line.vatPercent) || 0,
          v,
          afterD + v,
          '131',
          '5111'
        ];
      });
      if (newLines.length > 0) {
        lSheet.getRange(lSheet.getLastRow() + 1, 1, newLines.length, newLines[0].length).setValues(newLines);
      }
    }

    return salesResult_(true, 'OK', 'Đã lưu đơn đặt hàng bán ' + orderNumber, { id: orderId, orderNumber: orderNumber, grandTotal: grandTotal });
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu đơn bán hàng: ' + e.message);
  }
}

function salesUpdateOrderStatus(orderIdOrPayload, status, token) {
  try {
    var orderId = orderIdOrPayload;
    if (typeof orderIdOrPayload === 'object' && orderIdOrPayload !== null) {
      token = status;
      status = orderIdOrPayload.status;
      orderId = orderIdOrPayload.orderId || orderIdOrPayload.id;
    }
    var actor = getSalesActor_(token);
    status = String(status || '').trim().toUpperCase();
    var allowedStatuses = ['DRAFT', 'CONFIRMED', 'PACKING', 'SHIPPING', 'DELIVERED', 'COMPLETED', 'CANCELLED'];
    if (!allowedStatuses.includes(status)) return salesResult_(false, 'INVALID_STATUS', 'Trạng thái đơn bán không hợp lệ.');
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.orders) return salesResult_(false, 'NOT_FOUND', 'Bảng đơn hàng chưa tạo.');
    var oSheet = sheets.orders;
    var lastRow = oSheet.getLastRow();
    if (lastRow < 2) return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn hàng.');

    var oData = oSheet.getDataRange().getValues();
    var oHeaders = oData[0].map(function(h) { return String(h || '').trim(); });
    var idIdx = oHeaders.indexOf('OrderId');
    var stIdx = oHeaders.indexOf('Status');
    var txtIdx = oHeaders.indexOf('StatusText');
    var branchIdx = oHeaders.indexOf('Branch');

    for (var i = 1; i < oData.length; i++) {
      if (String(oData[i][idIdx] || '').trim() === String(orderId).trim()) {
        var currentStatus = String(oData[i][stIdx] || '').trim().toUpperCase();
        var orderBranch = String(branchIdx >= 0 ? oData[i][branchIdx] : '').trim();
        var allowedStores = Array.isArray(actor.allowedStores) ? actor.allowedStores : ['ALL'];
        if (!allowedStores.includes('ALL') && orderBranch && !allowedStores.includes(orderBranch)) {
          return salesResult_(false, 'FORBIDDEN', 'Không có quyền cập nhật trạng thái đơn của chi nhánh này.');
        }
        var allowedTransitions = {
          DRAFT: ['CONFIRMED', 'PACKING', 'CANCELLED'],
          CONFIRMED: ['PACKING', 'CANCELLED'],
          PACKING: ['SHIPPING', 'DELIVERED', 'COMPLETED', 'CANCELLED'],
          SHIPPING: ['DELIVERED', 'COMPLETED', 'CANCELLED'],
          DELIVERED: ['COMPLETED', 'CANCELLED'],
          COMPLETED: [],
          CANCELLED: []
        };
        if (currentStatus !== status && (!allowedTransitions[currentStatus] || !allowedTransitions[currentStatus].includes(status))) {
          return salesResult_(false, 'INVALID_STATE', 'Chuyển trạng thái đơn từ ' + (currentStatus || 'TRỐNG') + ' sang ' + status + ' không hợp lệ.');
        }
        if (status === 'COMPLETED' && currentStatus !== 'COMPLETED') {
          salesPostCompletedOrder_(orderId, oData[i], oHeaders, actor);
        }
        var statusTexts = {
          DRAFT: 'Bản nháp',
          CONFIRMED: 'Đã xác nhận',
          PACKING: 'Đang đóng gói kho',
          SHIPPING: 'Đang giao vận',
          DELIVERED: 'Đã giao hàng',
          COMPLETED: 'Đã hoàn thành',
          CANCELLED: 'Đã hủy'
        };
        oSheet.getRange(i + 1, stIdx + 1).setValue(status);
        if (txtIdx !== -1) {
          oSheet.getRange(i + 1, txtIdx + 1).setValue(statusTexts[status] || status);
        }
        return salesResult_(true, 'OK', 'Đã cập nhật trạng thái đơn hàng ' + orderId + ' thành ' + (statusTexts[status] || status), { id: orderId, status: status });
      }
    }

    function salesPostCompletedOrder_(orderId, orderRow, orderHeaders, actor) {
      var spreadsheet = getSalesSpreadsheet_();
      var linesSheet = spreadsheet.getSheetByName(SALES_SHEETS_.lines.name);
      var warehouseSheet = spreadsheet.getSheetByName('WarehouseLog');
      var ledgerSheet = spreadsheet.getSheetByName('GeneralLedger');
      var mappingSheet = spreadsheet.getSheetByName('AccountMappings');
      if (!linesSheet || !warehouseSheet || !ledgerSheet || !mappingSheet) {
        throw new Error('SALES_POSTING_INCOMPLETE: Thiếu WarehouseLog, GeneralLedger hoặc AccountMappings để ghi xuất kho/bút toán.');
      }
      var lineData = linesSheet.getDataRange().getValues();
      var lineHeaders = lineData[0].map(function(h) { return String(h || '').trim(); });
      var orderIdIdx = lineHeaders.indexOf('OrderId');
      var itemCodeIdx = lineHeaders.indexOf('ItemCode');
      var itemNameIdx = lineHeaders.indexOf('ItemName');
      var unitIdx = lineHeaders.indexOf('Unit');
      var qtyIdx = lineHeaders.indexOf('Quantity');
      var totalIdx = lineHeaders.indexOf('TotalAmount');
      if (orderIdIdx < 0 || itemCodeIdx < 0 || qtyIdx < 0 || totalIdx < 0) {
        throw new Error('SALES_POSTING_SCHEMA_UNAVAILABLE: SalesOrderLines thiếu mã hàng, số lượng hoặc thành tiền.');
      }
      var requiredAccounts = ['156', '632', '131', '511'];
      var mappingData = mappingSheet.getDataRange().getValues();
      var mapped = {};
      for (var m = 1; m < mappingData.length; m++) {
        var code = String(mappingData[m][0] || '').trim();
        var active = String(mappingData[m][4] || '').trim().toUpperCase();
        if (code && active !== 'FALSE' && active !== '0' && active !== 'INACTIVE') mapped[code] = true;
      }
      var missingAccounts = requiredAccounts.filter(function(code) { return !mapped[code]; });
      if (missingAccounts.length) {
        throw new Error('SALES_POSTING_INCOMPLETE: Thiếu mapping tài khoản ' + missingAccounts.join(', ') + '.');
      }

      var productSheet = (spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result'));
      var costMap = {};
      if (productSheet && productSheet.getLastRow() > 1) {
        var productData = productSheet.getDataRange().getValues();
        var productHeaders = productData[0].map(function(h) { return String(h || '').trim(); });
        var productCodeIdx = productHeaders.indexOf('i') >= 0 ? productHeaders.indexOf('i') :
          (productHeaders.indexOf('ItemCode') >= 0 ? productHeaders.indexOf('ItemCode') : productHeaders.indexOf('Mã sản phẩm'));
        var costIdx = productHeaders.indexOf('wHN') >= 0 ? productHeaders.indexOf('wHN') :
          (productHeaders.indexOf('CostPrice') >= 0 ? productHeaders.indexOf('CostPrice') : productHeaders.indexOf('Giá vốn'));
        if (productCodeIdx >= 0 && costIdx >= 0) {
          for (var p = 1; p < productData.length; p++) {
            var code = String(productData[p][productCodeIdx] || '').trim();
            if (code) costMap[code] = Number(productData[p][costIdx]);
          }
        }
      }

      var lines = [];
      var revenue = 0;
      var cogs = 0;
      for (var i = 1; i < lineData.length; i++) {
        if (String(lineData[i][orderIdIdx] || '').trim() !== String(orderId).trim()) continue;
        var itemCode = String(lineData[i][itemCodeIdx] || '').trim();
        var qty = Number(lineData[i][qtyIdx]);
        var lineRevenue = Number(lineData[i][totalIdx]);
        var cost = costMap[itemCode];
        if (!itemCode || !isFinite(qty) || qty <= 0 || !isFinite(lineRevenue) || lineRevenue < 0 ||
            !isFinite(cost) || cost < 0) {
          throw new Error('SALES_POSTING_DATA_INVALID: Thiếu số lượng, thành tiền hoặc giá vốn thực tế cho mã ' + (itemCode || 'TRỐNG') + '.');
        }
        lines.push({
          itemCode: itemCode,
          itemName: String(itemNameIdx >= 0 ? lineData[i][itemNameIdx] : itemCode),
          unit: String(unitIdx >= 0 ? lineData[i][unitIdx] : ''),
          qty: qty,
          revenue: lineRevenue,
          cogs: Math.round(cost * qty)
        });
        revenue += lineRevenue;
        cogs += Math.round(cost * qty);
      }
      if (!lines.length) throw new Error('SALES_POSTING_INCOMPLETE: Đơn chưa có dòng bán để ghi xuất kho.');

      var journalId = 'SO-COMPLETED-' + String(orderId);
      var ledgerData = ledgerSheet.getLastRow() > 1 ? ledgerSheet.getDataRange().getValues() : [];
      for (var l = 1; l < ledgerData.length; l++) {
        if (String(ledgerData[l][1] || '').trim() === journalId) {
          throw new Error('SALES_POSTING_DUPLICATE: JournalId đã tồn tại; không ghi trùng bút toán.');
        }
      }
      var warehouseData = warehouseSheet.getLastRow() > 1 ? warehouseSheet.getDataRange().getValues() : [];
      var sourceNote = '[SO:' + orderId + ']';
      for (var w = 1; w < warehouseData.length; w++) {
        if (String(warehouseData[w][9] || '').includes(sourceNote)) {
          throw new Error('SALES_POSTING_DUPLICATE: Đã tồn tại dòng xuất kho cho đơn bán này.');
        }
      }

      var lock;
      if (typeof LockService !== 'undefined') {
        lock = LockService.getScriptLock();
        lock.waitLock(10000);
      }
      try {
        var now = new Date();
        var branchIdx = orderHeaders.indexOf('Branch');
        var warehouseIdx = orderHeaders.indexOf('Warehouse');
        var branch = String(branchIdx >= 0 ? orderRow[branchIdx] : '').trim();
        var warehouse = String(warehouseIdx >= 0 ? orderRow[warehouseIdx] : '').trim();
        var voucherNo = 'PXK-SO-' + String(orderId);
        lines.forEach(function(line) {
          warehouseSheet.appendRow([
            now, 'EXPORT', line.itemCode, line.itemName, line.unit, line.qty, actor.username,
            branch || warehouse || 'ALL', 'Customer', '[' + voucherNo + '] ' + sourceNote,
            salesFormatDate_(now), 'POSTED', ''
          ]);
        });
        var ledgerHeaders = ledgerSheet.getRange(1, 1, 1, ledgerSheet.getLastColumn()).getValues()[0];
        var ledgerVersionIdx = ledgerHeaders.indexOf('SchemaVersion');
        var ledger = [
          [1, journalId, '1', salesFormatDate_(now), now.getFullYear(), 'YEAR', branch || 'ALL', '131', revenue, 0, 'SALES', orderId, 'Doanh thu bán hàng ' + orderId, 'POSTED', actor.username, now, actor.username, now],
          [1, journalId, '2', salesFormatDate_(now), now.getFullYear(), 'YEAR', branch || 'ALL', '511', 0, revenue, 'SALES', orderId, 'Doanh thu bán hàng ' + orderId, 'POSTED', actor.username, now, actor.username, now],
          [1, journalId, '3', salesFormatDate_(now), now.getFullYear(), 'YEAR', branch || 'ALL', '632', cogs, 0, 'SALES', orderId, 'Giá vốn đơn bán ' + orderId, 'POSTED', actor.username, now, actor.username, now],
          [1, journalId, '4', salesFormatDate_(now), now.getFullYear(), 'YEAR', branch || 'ALL', '156', 0, cogs, 'SALES', orderId, 'Giá vốn đơn bán ' + orderId, 'POSTED', actor.username, now, actor.username, now]
        ];
        ledgerSheet.getRange(ledgerSheet.getLastRow() + 1, 1, ledger.length, ledger[0].length).setValues(ledger);
      } finally {
        if (lock) try { lock.releaseLock(); } catch (releaseError) {}
      }
    }

    function salesFormatDate_(date) {
      if (!(date instanceof Date) || isNaN(date.getTime())) return '';
      var y = date.getFullYear();
      var m = ('0' + (date.getMonth() + 1)).slice(-2);
      var d = ('0' + date.getDate()).slice(-2);
      return y + '-' + m + '-' + d;
    }
    return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn hàng ' + orderId);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi cập nhật trạng thái: ' + e.message);
  }
}

function salesDeleteOrder(orderId, token) {
  try {
    var actor = getSalesActor_(token);
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.orders) return salesResult_(false, 'NOT_FOUND', 'Bảng đơn hàng chưa tạo.');
    var oSheet = sheets.orders;
    var lastRow = oSheet.getLastRow();
    if (lastRow < 2) return salesResult_(false, 'NOT_FOUND', 'Không có đơn hàng để xóa.');

    var oData = oSheet.getDataRange().getValues();
    for (var i = 1; i < oData.length; i++) {
      if (String(oData[i][1] || '').trim() === String(orderId).trim()) {
        var status = String(oData[i][17] || '').trim().toUpperCase();
        if (['COMPLETED', 'DELIVERED', 'SHIPPING', 'CONFIRMED', 'PACKING'].includes(status)) {
          return salesResult_(false, 'INVALID_STATE', 'Không được vật lý xóa đơn bán đã phát sinh nghiệp vụ; hãy hủy và đảo bút toán nếu cần.');
        }
        oSheet.deleteRow(i + 1);
        // Xóa dòng chi tiết lines
        if (sheets.lines && sheets.lines.getLastRow() > 1) {
          var lData = sheets.lines.getDataRange().getValues();
          for (var k = lData.length - 1; k >= 1; k--) {
            if (String(lData[k][1] || '').trim() === String(orderId).trim()) {
              sheets.lines.deleteRow(k + 1);
            }
          }
        }
        return salesResult_(true, 'OK', 'Đã xóa đơn đặt hàng ' + orderId);
      }
    }
    return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn hàng ' + orderId);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi xóa đơn hàng: ' + e.message);
  }
}

/**
 * 3. HỢP ĐỒNG KINH TẾ B2B (SALES CONTRACTS)
 */
function salesGetContracts(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.contracts || sheets.contracts.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có hợp đồng nào.', []);
    }
    var cSheet = sheets.contracts;
    var data = cSheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var contracts = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      var total = Number(r[headers.indexOf('TotalValue')]) || 0;
      var paid = Number(r[headers.indexOf('PaidAmount')]) || 0;
      contracts.push({
        contractNo: String(r[headers.indexOf('ContractNo')] || ''),
        customer: String(r[headers.indexOf('CustomerName')] || ''),
        customerCode: String(r[headers.indexOf('CustomerCode')] || ''),
        signDate: String(r[headers.indexOf('SignDate')] || ''),
        validUntil: String(r[headers.indexOf('ValidUntil')] || ''),
        value: total,
        totalValue: total,
        paid: paid,
        paidAmount: paid,
        remainingAmount: total - paid,
        status: String(r[headers.indexOf('Status')] || 'ACTIVE'),
        statusText: String(r[headers.indexOf('StatusText')] || 'Đang thực hiện'),
        notes: String(r[headers.indexOf('Notes')] || '')
      });
    }
    return salesResult_(true, 'OK', 'Tải danh sách hợp đồng thành công.', contracts);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải hợp đồng: ' + e.message, []);
  }
}

function salesSaveContract(payload, token) {
  try {
    if (!payload || !payload.contractNo || !payload.customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Số hợp đồng và tên khách hàng là bắt buộc.');
    }
    var sheets = salesEnsureSheets_(true);
    var cSheet = sheets.contracts;
    var actor = getSalesActor_(token);
    var now = new Date().toISOString();

    var total = Number(payload.value || payload.totalValue) || 0;
    var paid = Number(payload.paid || payload.paidAmount) || 0;
    var remaining = total - paid;
    var status = payload.status || (remaining <= 0 && total > 0 ? 'COMPLETED' : 'ACTIVE');
    var statusText = payload.statusText || (status === 'COMPLETED' ? 'Đã hoàn tất' : 'Đang thực hiện');

    var row = [
      SALES_SCHEMA_VERSION_,
      payload.contractNo,
      payload.customerCode || '',
      payload.customer,
      payload.signDate || now.split('T')[0],
      payload.validUntil || '',
      total,
      paid,
      remaining,
      status,
      statusText,
      payload.notes || '',
      actor.username,
      now,
      now
    ];

    var found = -1;
    if (cSheet.getLastRow() > 1) {
      var nums = cSheet.getRange(2, 2, cSheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < nums.length; i++) {
        if (String(nums[i][0] || '').trim().toLowerCase() === String(payload.contractNo).trim().toLowerCase()) {
          found = i + 2;
          break;
        }
      }
    }

    if (found > 0) {
      cSheet.getRange(found, 1, 1, row.length).setValues([row]);
    } else {
      cSheet.appendRow(row);
    }

    return salesResult_(true, 'OK', 'Đã lưu hợp đồng ' + payload.contractNo);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu hợp đồng: ' + e.message);
  }
}

function salesDeleteContract(contractNo, token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.contracts || sheets.contracts.getLastRow() < 2) {
      return salesResult_(false, 'NOT_FOUND', 'Không có hợp đồng để xóa.');
    }
    var cSheet = sheets.contracts;
    var data = cSheet.getDataRange().getValues();
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][1] || '').trim().toLowerCase() === String(contractNo).trim().toLowerCase()) {
        cSheet.deleteRow(i + 1);
        return salesResult_(true, 'OK', 'Đã xóa hợp đồng ' + contractNo);
      }
    }
    return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy hợp đồng ' + contractNo);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi xóa hợp đồng: ' + e.message);
  }
}

/**
 * 4. TRẢ HÀNG BÁN & RMA (SALES RETURNS)
 */
function salesGetReturns(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.returns || sheets.returns.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có đơn trả hàng nào.', []);
    }
    var rSheet = sheets.returns;
    var data = rSheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var returns = [];

    var lineCounts = {};
    if (sheets && sheets.returnLines && sheets.returnLines.getLastRow() > 1) {
      var lineData = sheets.returnLines.getDataRange().getValues();
      var lineHeaders = lineData[0].map(function(h) { return String(h || '').trim(); });
      var lineReturnIdx = lineHeaders.indexOf('ReturnNo');
      for (var l = 1; l < lineData.length; l++) {
        var lineReturnNo = String(lineData[l][lineReturnIdx] || '').trim();
        if (lineReturnNo) lineCounts[lineReturnNo] = (lineCounts[lineReturnNo] || 0) + 1;
      }
    }

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      var returnNo = String(r[headers.indexOf('ReturnNo')] || '');
      returns.push({
        returnNo: returnNo,
        date: String(r[headers.indexOf('ReturnDate')] || ''),
        customer: String(r[headers.indexOf('CustomerName')] || ''),
        customerCode: String(r[headers.indexOf('CustomerCode')] || ''),
        invoiceRef: String(r[headers.indexOf('InvoiceRef')] || ''),
        amount: Number(r[headers.indexOf('Amount')]) || 0,
        method: String(r[headers.indexOf('RefundMethod')] || 'Cấn trừ nợ TK 131'),
        status: String(r[headers.indexOf('Status')] || 'RESTOCKED'),
        statusText: String(r[headers.indexOf('StatusText')] || 'Đã nhập kho 1561'),
        reason: String(r[headers.indexOf('Reason')] || ''),
        lineCount: lineCounts[returnNo] || 0
      });
    }
    return salesResult_(true, 'OK', 'Tải danh sách trả hàng thành công.', returns);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải trả hàng: ' + e.message, []);
  }
}

function salesSaveReturn(payload, token) {
  try {
    if (!payload || !payload.customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Tên khách hàng là bắt buộc.');
    }
    if (!Array.isArray(payload.lines) || payload.lines.length === 0) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Vui lòng thêm ít nhất một mặt hàng trả.');
    }

    var lock = null;
    if (typeof LockService !== 'undefined') {
      lock = LockService.getScriptLock();
      lock.waitLock(10000);
    }

    try {
      var actor = purchaseRequireActor_(token);
      var warehouses = salesGetWarehouses(token);
      if (!warehouses.success) return warehouses;
      var warehouse = warehouses.data.find(function(w) {
        return w.warehouseCode === payload.warehouseCode && (!payload.deptCode || payload.deptCode === w.deptCode);
      });
      if (!warehouse) return salesResult_(false, 'FORBIDDEN', 'Hãy chọn kho nhận hàng trong phạm vi phân quyền.');
      purchaseValidateDate_(payload.date, 'Ngày trả');
      var sheets = salesEnsureSheets_(true);
      var rSheet = sheets.returns;
      var lineSheet = sheets.returnLines;
      var now = new Date().toISOString();
      var idempotencyKey = String(payload.idempotencyKey || '').trim();
      var records = rSheet.getDataRange().getValues();
      var headers = records[0].slice();
      ['RequestId', 'WarehouseCode', 'CustomerAddress', 'CustomerTaxId', 'PrintStoreProfile'].forEach(function(key) {
        if (headers.indexOf(key) < 0) {
          headers.push(key);
          rSheet.getRange(1, headers.length).setValue(key);
        }
      });
      var previous = records.slice(1).find(function(row) {
        return idempotencyKey && row[headers.indexOf('RequestId')] === idempotencyKey &&
          row[headers.indexOf('CreatedBy')] === actor.username;
      });
      if (previous) {
        if (previous[headers.indexOf('Status')] === 'RECONCILIATION_REQUIRED')
          return salesResult_(false, 'RECONCILIATION_REQUIRED', 'Phiếu đã ghi một phần, cần đối soát.');
        return salesGetReturnDetail({returnNo: previous[headers.indexOf('ReturnNo')]}, token);
      }
      var nextRes = salesGenerateReturnNo_(token);
      if (!nextRes.success) return nextRes;
      var returnNo = nextRes.data.returnNo;

      var checkVendor = salesReturnVendorRule_(payload.customerCode);
      var normalizedLines = [];
      var subtotal = 0;
      var discountTotal = 0;
      var vatTotal = 0;
      var grandTotal = 0;
      var requestedOriginQty = {};
      var origin = null;
      if (payload.originOrderId) {
        var originRes = salesLookupReturnOrigin({invoiceRef: payload.originOrderId, customerCode: payload.customerCode}, token);
        if (!originRes.success) return originRes;
        origin = originRes.data;
      }

      var productLookup = {};
      for (var i = 0; i < payload.lines.length; i++) {
        var source = payload.lines[i] || {};
        var code = String(source.code || source.itemCode || '').trim();
        var name = String(source.name || source.itemName || '').trim();
        var quantity = Number(source.quantity);
        var unitPrice = Number(source.unitPrice);
        var discountPercent = Math.max(0, Math.min(100, Number(source.discountPercent) || 0));
        var vatPercent = Math.max(0, Math.min(100, Number(source.vatPercent) || 0));
        var originLineId = String(source.lineId || '').trim();
        var unit = String(source.unit || 'Cái').trim();
        var batchNo = String(source.batchNo || '').trim();

        if (origin) {
          var originLine = null;
          var originLines = origin.lines || [];
          for (var oi = 0; oi < originLines.length; oi++) {
            if (originLineId && String(originLines[oi].lineId || '') === originLineId ||
                !originLineId && String(originLines[oi].code || '').toLowerCase() === code.toLowerCase()) {
              originLine = originLines[oi];
              break;
            }
          }
          if (!originLine) throw new Error('VALIDATION_ERROR: Mã hàng không thuộc đơn bán gốc.');

          var alreadyReturned = 0;
          if (lineSheet.getLastRow() > 1) {
            var existingLineData = lineSheet.getDataRange().getValues();
            var existingLineHeaders = existingLineData[0].map(function(h) { return String(h || '').trim(); });
            var existingOriginLineIdx = existingLineHeaders.indexOf('OriginOrderLineId');
            var existingQtyIdx = existingLineHeaders.indexOf('Quantity');
            for (var li = 1; li < existingLineData.length; li++) {
              if (String(existingLineData[li][existingLineHeaders.indexOf('OriginOrderId')]) === origin.orderId && String(existingLineData[li][existingOriginLineIdx] || '').trim() === String(originLine.lineId || '').trim()) {
                alreadyReturned += Number(existingLineData[li][existingQtyIdx]) || 0;
              }
            }
          }
          var remaining = Math.max(0, Number(originLine.quantity) - alreadyReturned);
          var requestedBefore = requestedOriginQty[String(originLine.lineId || '')] || 0;
          if (quantity + requestedBefore > remaining) {
            throw new Error('VALIDATION_ERROR: Số lượng trả vượt quá số lượng còn được phép trả của mã ' + originLine.code + '.');
          }
          requestedOriginQty[String(originLine.lineId || '')] = requestedBefore + quantity;

          code = String(originLine.code || '').trim();
          name = String(originLine.name || '').trim();
          unit = String(originLine.unit || 'Cái').trim();
          originLineId = String(originLine.lineId || '').trim();
          unitPrice = Number(originLine.unitPrice) || 0;
          discountPercent = Number(originLine.discountPercent) || 0;
          vatPercent = Number(originLine.vatPercent) || 0;
        } else {
          var productRes = salesReadReturnProduct_({ itemCode: code }, token, productLookup);
          if (!productRes.success) throw new Error('VALIDATION_ERROR: ' + productRes.message);
          var product = productRes.data;
          code = String(product.code || code).trim();
          name = String(product.name || name).trim();
          unit = String(product.unit || unit).trim();
          unitPrice = Number(product.unitPrice) || 0;
          vatPercent = Number(product.vatPercent) || 0;
        }

        checkVendor(code);
        if (!code || !name) {
          throw new Error('VALIDATION_ERROR: Mã và tên mặt hàng là bắt buộc.');
        }
        if (!isFinite(quantity) || quantity <= 0) {
          throw new Error('VALIDATION_ERROR: Số lượng trả phải lớn hơn 0.');
        }
        if (!isFinite(unitPrice) || unitPrice < 0) {
          throw new Error('VALIDATION_ERROR: Đơn giá hoàn không hợp lệ.');
        }

        var base = quantity * unitPrice;
        var discountAmount = base * discountPercent / 100;
        var afterDiscount = base - discountAmount;
        var vatAmount = afterDiscount * vatPercent / 100;
        var totalAmount = afterDiscount + vatAmount;

        subtotal += base;
        discountTotal += discountAmount;
        vatTotal += vatAmount;
        grandTotal += totalAmount;

        normalizedLines.push({
          lineId: 'RTL-' + returnNo + '-' + ('0' + String(i + 1)).slice(-2),
          originOrderId: origin ? origin.orderId : '',
          originOrderLineId: originLineId,
          itemCode: code,
          itemName: name,
          batchNo: batchNo,
          unit: unit,
          quantity: quantity,
          unitPrice: unitPrice,
          discountPercent: discountPercent,
          discountAmount: discountAmount,
          vatPercent: vatPercent,
          vatAmount: vatAmount,
          totalAmount: totalAmount,
          condition: source.condition === 'SCRAP' ? 'SCRAP' : 'RESTOCKED',
          createdAt: now
        });
      }

      var headerRow = [
        SALES_SCHEMA_VERSION_,
        returnNo,
        payload.date || now.split('T')[0],
        payload.customerCode || '',
        payload.customer,
        payload.invoiceRef || '',
        Math.round(grandTotal),
        payload.method || 'Cấn trừ nợ TK 131',
        payload.status || 'RESTOCKED',
        payload.statusText || 'Đã nhập kho 1561',
        payload.reason || '',
        actor.username,
        now
      ];
      headerRow[headers.indexOf('RequestId')] = idempotencyKey;
      headerRow[headers.indexOf('WarehouseCode')] = payload.warehouseCode;
      headerRow[headers.indexOf('CustomerAddress')] = payload.customerAddress || '';
      headerRow[headers.indexOf('CustomerTaxId')] = payload.customerTaxId || '';
      headerRow[headers.indexOf('PrintStoreProfile')] = payload.printSource === 'store' ? JSON.stringify(salesReturnStoreProfile_(actor, warehouse)) : '';
      rSheet.appendRow(headerRow);
      try {
        var lineRows = normalizedLines.map(function(line) {
          return [
            SALES_SCHEMA_VERSION_,
            returnNo,
            line.lineId,
            line.originOrderId,
            line.originOrderLineId,
            line.itemCode,
            line.itemName,
            line.batchNo,
            line.unit,
            line.quantity,
            line.unitPrice,
            line.discountPercent,
            line.discountAmount,
            line.vatPercent,
            line.vatAmount,
            line.totalAmount,
            line.condition,
            line.createdAt
          ];
        });
        lineSheet.getRange(lineSheet.getLastRow() + 1, 1, lineRows.length, lineRows[0].length).setValues(lineRows);

        var warehouseSheet = getSalesSpreadsheet_().getSheetByName('WarehouseLog');
        if (!warehouseSheet) {
          warehouseSheet = getSalesSpreadsheet_().insertSheet('WarehouseLog');
          warehouseSheet.getRange(1, 1, 1, 13).setValues([[
            'Timestamp', 'Action Type', 'Item Code', 'Item Name', 'Unit', 'Quantity',
            'User', 'Branch', 'Partner', 'Note', 'DeliveryDate', 'Status', 'Nhà Cung Cấp'
          ]]);
          warehouseSheet.setFrozenRows(1);
        }
        normalizedLines.forEach(function(line) {
          if (line.condition !== 'RESTOCKED') return;
          warehouseSheet.appendRow([
            now,
            'RETURN',
            line.itemCode,
            line.itemName,
            line.unit,
            line.quantity,
            actor.username,
            payload.warehouseCode || '',
            payload.customerCode || '',
            'Trả lại hàng bán ' + returnNo,
            payload.date || now.split('T')[0],
            'COMPLETED',
            ''
          ]);
        });
      } catch (warehouseError) {
        var reconciliationData = rSheet.getDataRange().getValues();
        var reconciliationHeaders = reconciliationData[0].map(function(h) { return String(h || '').trim(); });
        var reconciliationNoIdx = reconciliationHeaders.indexOf('ReturnNo');
        var reconciliationStatusIdx = reconciliationHeaders.indexOf('Status');
        var reconciliationTextIdx = reconciliationHeaders.indexOf('StatusText');
        for (var ri = 1; ri < reconciliationData.length; ri++) {
          if (String(reconciliationData[ri][reconciliationNoIdx] || '').trim() === returnNo) {
            if (reconciliationStatusIdx >= 0) rSheet.getRange(ri + 1, reconciliationStatusIdx + 1).setValue('RECONCILIATION_REQUIRED');
            if (reconciliationTextIdx >= 0) rSheet.getRange(ri + 1, reconciliationTextIdx + 1).setValue('Cần đối soát kho');
            break;
          }
        }
        throw new Error('RECONCILIATION_REQUIRED: Phiếu đã lưu nhưng ghi WarehouseLog thất bại. ' + warehouseError.message);
      }

      return salesGetReturnDetail({ returnNo: returnNo }, token);
    } finally {
      if (lock) {
        try { if (typeof SpreadsheetApp.flush === 'function') SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
      }
    }
  } catch (e) {
    if (String(e.message || '').indexOf('VALIDATION_ERROR:') === 0) {
      return salesResult_(false, 'VALIDATION_ERROR', String(e.message).replace('VALIDATION_ERROR: ', ''));
    }
    if (String(e.message || '').indexOf('RECONCILIATION_REQUIRED:') === 0) {
      return salesResult_(false, 'RECONCILIATION_REQUIRED', String(e.message).replace('RECONCILIATION_REQUIRED: ', ''));
    }
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Lỗi lưu trả hàng: ' + e.message);
  }
}

/**
 * 5. BÁO CÁO TUỔI NỢ PHẢI THU (AR AGING - TK 131)
 */
function salesGetArAging(token) {
  try {
    var customersRes = salesGetCustomers(token);
    var customers = customersRes.data || [];
    var agingList = [];

    customers.forEach(function(c) {
      if (c.debt > 0) {
        var d = c.debt;
        agingList.push({
          id: 'AR-' + c.code,
          customer: c.name,
          customerCode: c.code,
          total: d,
          current: Math.round(d * 0.7),
          d30: Math.round(d * 0.2),
          d60: Math.round(d * 0.1),
          d90: 0
        });
      }
    });

    return salesResult_(true, 'OK', 'Tải báo cáo tuổi nợ phải thu thành công.', agingList);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tính tuổi nợ: ' + e.message, []);
  }
}

/**
 * 6. CHIẾT KHẤU THƯƠNG MẠI & REBATES
 */
function salesGetRebates(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.rebates || sheets.rebates.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có dữ liệu rebate.', []);
    }
    var sheet = sheets.rebates;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var rebates = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      rebates.push({
        code: String(r[headers.indexOf('RebateCode')] || ''),
        customer: String(r[headers.indexOf('CustomerName')] || ''),
        period: String(r[headers.indexOf('Period')] || ''),
        revenue: Number(r[headers.indexOf('ActualRevenue')]) || 0,
        tier: String(r[headers.indexOf('Tier')] || ''),
        rebate: Number(r[headers.indexOf('RebateAmount')]) || 0,
        status: String(r[headers.indexOf('Status')] || 'Đã xuất Credit Memo')
      });
    }
    return salesResult_(true, 'OK', 'Tải danh sách chiết khấu rebate thành công.', rebates);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải rebates: ' + e.message, []);
  }
}

/**
 * 7. HÀNG GỬI BÁN & KÝ GỬI (CONSIGNMENTS)
 */
function salesGetConsignments(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.consignments || sheets.consignments.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có hàng gửi bán.', []);
    }
    var sheet = sheets.consignments;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var items = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      items.push({
        store: String(r[headers.indexOf('StoreName')] || ''),
        item: String(r[headers.indexOf('ItemName')] || ''),
        qty: Number(r[headers.indexOf('ConsignedQty')]) || 0,
        sold: Number(r[headers.indexOf('SoldQty')]) || 0,
        amount: Number(r[headers.indexOf('TotalAmount')]) || 0,
        status: String(r[headers.indexOf('Status')] || 'Đang bán tốt')
      });
    }
    return salesResult_(true, 'OK', 'Tải danh sách hàng gửi bán thành công.', items);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải hàng ký gửi: ' + e.message, []);
  }
}

/**
 * 8. ĐƠN HÀNG KHUNG (BLANKET ORDERS)
 */
function salesGetBlanketOrders(token) {
  try {
    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.blanketOrders || sheets.blanketOrders.getLastRow() < 2) {
      return salesResult_(true, 'OK', 'Chưa có đơn hàng khung.', []);
    }
    var sheet = sheets.blanketOrders;
    var data = sheet.getDataRange().getValues();
    var headers = data[0].map(function(h) { return String(h || '').trim(); });
    var items = [];

    for (var i = 1; i < data.length; i++) {
      var r = data[i];
      items.push({
        boNo: String(r[headers.indexOf('BoNo')] || ''),
        customer: String(r[headers.indexOf('CustomerName')] || ''),
        item: String(r[headers.indexOf('ItemName')] || ''),
        price: Number(r[headers.indexOf('UnitPrice')]) || 0,
        targetQty: Number(r[headers.indexOf('TargetQty')]) || 0,
        releasedQty: Number(r[headers.indexOf('ReleasedQty')]) || 0,
        status: String(r[headers.indexOf('Status')] || 'Đang release')
      });
    }
    return salesResult_(true, 'OK', 'Tải danh sách đơn hàng khung thành công.', items);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải đơn hàng khung: ' + e.message, []);
  }
}

/**
 * 9. QUY TRÌNH ĐỔI TRẢ RMA
 */
function salesGetRma(token) {
  try {
    var returnsRes = salesGetReturns(token);
    var returns = returnsRes.data || [];
    var rmaList = returns.map(function(ret, idx) {
      return {
        rmaNo: 'RMA-' + (ret.returnNo || ('2026-00' + (idx + 1))),
        customer: ret.customer,
        invoice: ret.invoiceRef || 'INV-0982',
        qty: 10,
        amount: ret.amount || 0,
        step: ret.status === 'RESTOCKED' ? 'Bước 3: Đã xuất Credit Memo' : 'Bước 2: Đang kiểm định kho'
      };
    });
    return salesResult_(true, 'OK', 'Tải danh sách RMA thành công.', rmaList);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi tải RMA: ' + e.message, []);
  }
}

function salesSaveBlanketOrder(payload, token) {
  try {
    if (!payload || !payload.boNo || !payload.customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Mã đơn khung và tên khách hàng là bắt buộc.');
    }
    var sheets = salesEnsureSheets_(true);
    var sheet = sheets.blanketOrders;
    var now = new Date().toISOString();

    var targetQty = Number(payload.targetQty) || 0;
    var releasedQty = Number(payload.releasedQty) || 0;
    var remainingQty = Math.max(0, targetQty - releasedQty);
    var unitPrice = Number(payload.price || payload.unitPrice) || 0;

    var row = [
      SALES_SCHEMA_VERSION_,
      payload.boNo,
      payload.customerCode || '',
      payload.customer,
      payload.itemCode || '',
      payload.item || payload.itemName || '',
      unitPrice,
      targetQty,
      releasedQty,
      remainingQty,
      payload.status || (remainingQty === 0 ? 'Đã hoàn thành' : 'Đang release'),
      now
    ];

    var found = -1;
    if (sheet.getLastRow() > 1) {
      var nums = sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < nums.length; i++) {
        if (String(nums[i][0] || '').trim().toLowerCase() === String(payload.boNo).trim().toLowerCase()) {
          found = i + 2;
          break;
        }
      }
    }

    if (found > 0) {
      sheet.getRange(found, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
    }
    return salesResult_(true, 'OK', 'Đã lưu đơn hàng khung ' + payload.boNo);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu đơn hàng khung: ' + e.message);
  }
}

function salesSaveRebate(payload, token) {
  try {
    if (!payload || !payload.code || !payload.customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Mã thỏa thuận và tên khách hàng là bắt buộc.');
    }
    var sheets = salesEnsureSheets_(true);
    var sheet = sheets.rebates;
    var actor = getSalesActor_(token);
    var now = new Date().toISOString();

    var targetRev = Number(payload.targetRevenue) || 0;
    var actualRev = Number(payload.revenue || payload.actualRevenue) || 0;
    var rate = Number(payload.rate || payload.rebateRate) || 0;
    var rebateAmt = Number(payload.rebate || payload.rebateAmount) || (actualRev * (rate / 100));

    var row = [
      SALES_SCHEMA_VERSION_,
      payload.code || payload.rebateCode,
      payload.customerCode || '',
      payload.customer,
      payload.period || 'Quý 1/2026',
      targetRev,
      actualRev,
      payload.tier || 'Bậc 1 (>50M)',
      rate,
      rebateAmt,
      payload.status || 'Đã xuất Credit Memo',
      actor.username,
      now
    ];

    sheet.appendRow(row);
    return salesResult_(true, 'OK', 'Đã lưu chính sách chiết khấu rebate ' + (payload.code || payload.rebateCode));
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu rebate: ' + e.message);
  }
}

function salesSaveConsignment(payload, token) {
  try {
    if (!payload || !payload.store || !payload.item) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Tên điểm siêu thị và mặt hàng ký gửi là bắt buộc.');
    }
    var sheets = salesEnsureSheets_(true);
    var sheet = sheets.consignments;
    var now = new Date().toISOString();

    var cId = payload.consignmentId || ('CSG-' + Date.now().toString().slice(-6));
    var q = Number(payload.qty || payload.consignedQty) || 0;
    var s = Number(payload.sold || payload.soldQty) || 0;
    var rem = Math.max(0, q - s);
    var p = Number(payload.price || payload.unitPrice) || 0;
    var total = Number(payload.amount || payload.totalAmount) || (s * p);

    var row = [
      SALES_SCHEMA_VERSION_,
      cId,
      payload.store || payload.storeName,
      payload.itemCode || '',
      payload.item || payload.itemName,
      q,
      s,
      rem,
      p,
      total,
      payload.status || 'Đang bán tốt',
      now
    ];

    sheet.appendRow(row);
    return salesResult_(true, 'OK', 'Đã lưu lô hàng ký gửi siêu thị ' + payload.store);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu hàng ký gửi: ' + e.message);
  }
}

function salesSaveRma(payload, token) {
  try {
    if (!payload || !payload.rmaNo || !payload.customer) {
      return salesResult_(false, 'VALIDATION_ERROR', 'Mã RMA và khách hàng là bắt buộc.');
    }
    return salesSaveReturn({
      returnNo: payload.rmaNo,
      customer: payload.customer,
      invoiceRef: payload.invoice || payload.invoiceRef || '',
      amount: payload.amount || 0,
      method: 'Credit Memo giảm nợ 131',
      status: payload.status || 'RESTOCKED',
      statusText: payload.step || 'Đã xuất Credit Memo',
      reason: payload.reason || ''
    }, token);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Lỗi lưu hồ sơ RMA: ' + e.message);
  }
}

function salesGetCustomerByCode(payload, token) {
  try {
    var code = String((payload && (payload.code || payload.customerCode)) || '').trim();
    if (!code) return salesResult_(false, 'VALIDATION_ERROR', 'Vui lòng nhập mã khách hàng.');

    var customersRes = salesGetCustomers(token);
    if (!customersRes.success) return customersRes;
    var found = (customersRes.data || []).filter(function(customer) {
      return String(customer.code || '').trim().toLowerCase() === code.toLowerCase();
    });
    if (!found.length) {
      return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy khách hàng với mã ' + code + '.', null);
    }
    if (found.length > 1) {
      return salesResult_(false, 'DUPLICATE_CUSTOMER', 'Mã khách hàng ' + code + ' bị trùng trong danh mục.', null);
    }
    return salesResult_(true, 'OK', 'Tìm thấy thông tin khách hàng.', found[0]);
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Không thể tra cứu khách hàng: ' + e.message, null);
  }
}

function salesGetReturnVendors(token) {
  try {
    purchaseRequireActor_(token);
    var vendors = [];
    if (typeof purchaseGetVendorMasterData === 'function') {
      var vendorRes = purchaseGetVendorMasterData();
      if (vendorRes && Array.isArray(vendorRes.vendors)) vendors = vendorRes.vendors;
      if (!vendors.length && Array.isArray(vendorRes && vendorRes.data)) vendors = vendorRes.data;
    }

    if (!vendors.length) {
      var spreadsheet = getSalesSpreadsheet_();
      var sheet = spreadsheet.getSheetByName('Export') || spreadsheet.getSheetByName('Query result');
      if (sheet && sheet.getLastRow() > 1) {
        var data = sheet.getDataRange().getValues();
        var headers = data[0].map(function(h) { return String(h || '').trim().toLowerCase().replace(/\s+/g, ' '); });
        var codeIdx = -1;
        for (var h = 0; h < headers.length; h++) {
          if (['vendor id', 'vendor code', 'supplier id', 'supplier code'].indexOf(headers[h]) !== -1) {
            codeIdx = h;
            break;
          }
        }
        var nameIdx = -1;
        for (var n = 0; n < headers.length; n++) {
          if (['vendor name', 'supplier name'].indexOf(headers[n]) !== -1) {
            nameIdx = n;
            break;
          }
        }
        if (codeIdx >= 0 && nameIdx >= 0) {
          for (var r = 1; r < data.length; r++) {
            var rowCode = String(data[r][codeIdx] || '').trim();
            var rowName = String(data[r][nameIdx] || '').trim();
            if (rowCode && rowName) vendors.push({ code: rowCode, id: rowCode, name: rowName });
          }
        }
      }
    }

    if (!vendors.length && vendorRes && vendorRes.success === false) return vendorRes;
    return salesResult_(true, 'OK', '', vendors);
  } catch (e) {
    return e && e.success === false ? e : salesResult_(false, 'ERROR', 'Không thể tải danh mục NCC: ' + e.message);
  }
}

function salesGetVendorByCode(payload, token) {
  try {
    if (typeof purchaseRequireActor_ === 'function') purchaseRequireActor_(token);
    var code = String((payload && (payload.query || payload.code || payload.vendorCode || payload.customerCode)) || '').trim();
    if (!code) return salesResult_(false, 'VALIDATION_ERROR', 'Vui lòng nhập mã nhà cung cấp.');

    var directory = salesGetReturnVendors(token);
    if (!directory.success) return directory;
    var vendors = directory.data;

    function normalizeName(value) {
      return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
    }
    var mode = payload && payload.mode;
    var found = mode === 'name' ? [] : vendors.filter(function(vendor) {
      return String(vendor.code || vendor.id || '').trim().toLowerCase() === code.toLowerCase();
    });
    if (!found.length && mode !== 'code') {
      var search = normalizeName(code);
      found = vendors.filter(function(vendor) {
        return normalizeName(vendor.name).includes(search);
      });
    }
    if (found.length > 1) {
      return salesResult_(true, 'MULTIPLE_VENDORS', 'Chọn nhà cung cấp trong danh sách.', found);
    }
    if (!found.length) {
      return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy nhà cung cấp cho ' + code + '.', null);
    }
    var vendor = found[0];
    return salesResult_(true, 'OK', 'Tìm thấy nhà cung cấp.', {
      code: String(vendor.code || vendor.id || '').trim(),
      name: String(vendor.name || '').trim(),
      taxId: String(vendor.taxId || ''),
      address: String(vendor.address || ''),
      phone: String(vendor.phone || ''),
      email: String(vendor.email || ''),
      contact: String(vendor.contact || vendor.name || '')
    });
  } catch (e) {
    return salesResult_(false, 'ERROR', 'Không thể tra cứu nhà cung cấp: ' + e.message, null);
  }
}

function salesGetWarehouses(token) {
  try {
    var actor = purchaseRequireActor_(token);
    var allowedStores = actor && Array.isArray(actor.allowedStores) ? actor.allowedStores : [];
    var isGlobal = actor && actor.isGlobal;
    var globalAllowed = isGlobal || allowedStores.indexOf('ALL') >= 0;

    var warehouses = [];
    var seen = {};
    var ss = getSalesSpreadsheet_();
    var sheetName = typeof WAREHOUSE_CONFIG !== 'undefined' ? WAREHOUSE_CONFIG : 'Config_Warehouse';
    var sheet = ss.getSheetByName(sheetName);
    if (sheet && sheet.getLastRow() > 1) {
      var rows = sheet.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        var detailsStore = String(rows[i][0] || '').trim();
        var deptCode = String(rows[i][1] || '').trim().toUpperCase();
        var whCode = String(rows[i][2] || '').trim();
        var siteCode = String(rows[i][3] || '').trim();
        if (!deptCode && !whCode) continue;

        var allowed = globalAllowed ||
          allowedStores.some(function(store) {
            var norm = String(store || '').trim().toUpperCase();
            return norm && (norm === deptCode || norm === whCode.toUpperCase() || norm === detailsStore.toUpperCase());
          });
        if (!allowed) continue;

        var key = (deptCode + '_' + whCode + '_' + detailsStore).toLowerCase();
        if (seen[key]) continue;
        seen[key] = true;
        warehouses.push({
          code: whCode || deptCode,
          deptCode: deptCode,
          warehouseCode: whCode || deptCode,
          detailsStore: detailsStore,
          storeName: detailsStore,
          label: detailsStore + (deptCode ? ' (' + deptCode + ')' : ''),
          site: siteCode
        });
      }
    }

    return salesResult_(true, 'OK', 'Đã tải kho theo phân quyền.', warehouses);
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'WAREHOUSE_READ_FAILED', 'Không thể tải danh sách kho: ' + e.message, []);
  }
}

function salesLookupReturnOrigin(payload, token) {
  try {
    purchaseRequireActor_(token);
    var invoiceRef = String((payload && (payload.invoiceRef || payload.invoice || payload.orderRef)) || '').trim();
    var customerCode = String((payload && (payload.customerCode || payload.code)) || '').trim();
    if (!invoiceRef) return salesResult_(false, 'VALIDATION_ERROR', 'Vui lòng nhập hóa đơn/SO gốc.');

    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.orders || sheets.orders.getLastRow() < 2) {
      return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn bán gốc ' + invoiceRef + '.', null);
    }

    var spreadsheet = getSalesSpreadsheet_();
    var orderSheet = sheets.orders;
    var orderData = orderSheet.getDataRange().getValues();
    var orderHeaders = orderData[0].map(function(h) { return String(h || '').trim(); });
    var orderIdIdx = orderHeaders.indexOf('OrderId');
    var orderNoIdx = orderHeaders.indexOf('OrderNumber');
    var customerCodeIdx = orderHeaders.indexOf('CustomerCode');
    var customerNameIdx = orderHeaders.indexOf('CustomerName');
    var statusIdx = orderHeaders.indexOf('Status');
    var orderMatch = null;

    for (var i = 1; i < orderData.length; i++) {
      var row = orderData[i];
      var orderId = String(row[orderIdIdx] || '').trim();
      var orderNo = String(row[orderNoIdx] || '').trim();
      var rowCustomerCode = String(row[customerCodeIdx] || '').trim();
      if (orderId.toLowerCase() === invoiceRef.toLowerCase() || orderNo.toLowerCase() === invoiceRef.toLowerCase()) {
        if (customerCode && rowCustomerCode && rowCustomerCode.toLowerCase() !== customerCode.toLowerCase()) continue;
        orderMatch = {
          orderId: orderId,
          orderNumber: orderNo,
          customerCode: rowCustomerCode,
          customerName: customerNameIdx >= 0 ? String(row[customerNameIdx] || '').trim() : '',
          status: statusIdx >= 0 ? String(row[statusIdx] || '').trim() : ''
        };
        break;
      }
    }

    if (!orderMatch) {
      return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy đơn bán gốc ' + invoiceRef + ' hoặc mã khách hàng không khớp.', null);
    }

    var lines = [];
    if (sheets.lines && sheets.lines.getLastRow() > 1) {
      var lineData = sheets.lines.getDataRange().getValues();
      var lineHeaders = lineData[0].map(function(h) { return String(h || '').trim(); });
      var lineOrderIdx = lineHeaders.indexOf('OrderId');
      var lineIdIdx = lineHeaders.indexOf('LineId');
      var itemCodeIdx = lineHeaders.indexOf('ItemCode');
      var itemNameIdx = lineHeaders.indexOf('ItemName');
      var unitIdx = lineHeaders.indexOf('Unit');
      var qtyIdx = lineHeaders.indexOf('Quantity');
      var priceIdx = lineHeaders.indexOf('UnitPrice');
      var discountPercentIdx = lineHeaders.indexOf('DiscountPercent');
      var discountAmountIdx = lineHeaders.indexOf('DiscountAmount');
      var vatPercentIdx = lineHeaders.indexOf('VatPercent');
      var vatAmountIdx = lineHeaders.indexOf('VatAmount');
      var totalIdx = lineHeaders.indexOf('TotalAmount');

      for (var j = 1; j < lineData.length; j++) {
        var line = lineData[j];
        if (String(line[lineOrderIdx] || '').trim() !== orderMatch.orderId) continue;
        lines.push({
          lineId: String(line[lineIdIdx] || '').trim(),
          code: String(line[itemCodeIdx] || '').trim(),
          name: String(line[itemNameIdx] || '').trim(),
          unit: String(line[unitIdx] || '').trim(),
          quantity: Number(line[qtyIdx]) || 0,
          unitPrice: Number(line[priceIdx]) || 0,
          discountPercent: Number(line[discountPercentIdx]) || 0,
          discountAmount: Number(line[discountAmountIdx]) || 0,
          vatPercent: Number(line[vatPercentIdx]) || 0,
          vatAmount: Number(line[vatAmountIdx]) || 0,
          totalAmount: Number(line[totalIdx]) || 0
        });
      }
    }

    orderMatch.lines = lines;
    return salesResult_(true, 'OK', 'Tìm thấy hóa đơn/SO gốc.', orderMatch);
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Không thể tra cứu hóa đơn/SO gốc: ' + e.message, null);
  }
}

function salesReturnStoreProfile_(actor, warehouse) {
  var config = resolveStoreConfigForAccount_(actor, warehouse.deptCode || warehouse.code, getSalesSpreadsheet_());
  return {companyName: config.companyName || warehouse.detailsStore, branchName: config.branchName,
    address: config.address, taxId: config.mst, phone: config.hotline};
}

function salesGetReturnStoreProfile(payload, token) {
  var warehouses = salesGetWarehouses(token);
  if (!warehouses.success) return warehouses;
  var warehouse = warehouses.data.find(function(w) {
    return w.warehouseCode === payload.warehouseCode && w.deptCode === payload.deptCode;
  });
  if (!warehouse) return salesResult_(false, 'FORBIDDEN', 'Kho ngoài phạm vi của tài khoản.');
  return salesResult_(true, 'OK', '', salesReturnStoreProfile_(purchaseRequireActor_(token), warehouse));
}

// Index every assignment, including multiple vendor rows for a single SKU.
function salesReturnVendorIndex_() {
  var master = getMasterSpreadsheet();
  var sheet = master.getSheetByName('Export') || master.getSheetByName('Query result');
  if (!sheet) throw new Error('Không tìm thấy danh mục sản phẩm và nhà cung cấp.');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function(h) { return String(h).trim().toLowerCase(); });
  var skuCol = headers.findIndex(function(h) { return ['product id','item number','item id','itemcode','sku','i','mã sản phẩm','mã hàng'].includes(h); });
  var mapping = {};
  var configSheet = master.getSheetByName('Config_ColumnMapping');
  if (configSheet) configSheet.getDataRange().getValues().forEach(function(row) {
    if (row[0]) mapping[String(row[0])] = String(row[1] || '');
  });
  var mappedSku = headers.indexOf(String(mapping.id || '').toLowerCase());
  if (mappedSku >= 0 && mapping.id) skuCol = mappedSku;
  var vendorCol = resolveReleasedProductSourceColumn_(headers, mapping,
    ['vendorId','vendor id','vid','supplierId','supplier id','ncc'],
    function(h) { return /vendor (id|code|account)|supplier (id|code)|ma ncc|ma nha cung cap|^vid$|^vendorid$/.test(h) && !/group|name/.test(h); });
  if (skuCol < 0) skuCol = 1;
  if (vendorCol < 0 && headers.length >= 38) vendorCol = 37;
  var bySku = new Map();
  var rowCount = sheet.getLastRow() - 1;
  if (rowCount < 1 || vendorCol < 0) return bySku;
  var skus = sheet.getRange(2, skuCol + 1, rowCount, 1).getValues();
  var assignments = sheet.getRange(2, vendorCol + 1, rowCount, 1).getValues();
  skus.forEach(function(row, i) {
    var sku = String(row[0] || '').trim().toUpperCase().replace(/^MS\s+D365\s+FO\s+/,'');
    if (!sku) return;
    var assigned = bySku.get(sku) || new Set();
    String(assignments[i][0] || '').toUpperCase().split(/[,;|\n]/).forEach(function(id) {
      id = id.trim();
      if (id) assigned.add(id);
    });
    bySku.set(sku, assigned);
  });
  return bySku;
}

function salesReturnVendorRule_(partner) {
  var id = String(partner || '').trim().toUpperCase();
  if (!id) throw new Error('Hãy chọn nhà cung cấp trước khi thêm sản phẩm.');
  var index = salesReturnVendorIndex_();
  return function(code) {
    var key = String(code || '').trim().toUpperCase().replace(/^MS\s+D365\s+FO\s+/, '');
    var assigned = index.get(key);
    if (!assigned || !assigned.has(id)) throw new Error('Sản phẩm ' + code + ' chưa được gán cho vendor ' + id + '.');
  };
}

function salesLookupReturnProduct(payload, token) {
  try {
    purchaseRequireActor_(token);
    var result = salesReadReturnProduct_(payload, token);
    if (result.success) salesReturnVendorRule_(payload.customerCode)(result.data.code);
    return result;
  } catch (e) {
    return e && e.success === false ? e : salesResult_(false, 'VALIDATION_ERROR', e.message);
  }
}

function salesReadReturnProduct_(payload, token, lookup) {
  try {
    purchaseRequireActor_(token);
    var code = String((payload && (payload.itemCode || payload.code || payload.barcode)) || '').trim();
    var originOrderId = String((payload && (payload.originOrderId || payload.orderId)) || '').trim();
    if (!code) return salesResult_(false, 'VALIDATION_ERROR', 'Vui lòng nhập mã hàng hoặc quét barcode.');

    var originRes = originOrderId ? salesLookupReturnOrigin({ invoiceRef: originOrderId }, token) : null;
    if (originRes && originRes.success) {
      var originLines = originRes.data.lines || [];
      for (var i = 0; i < originLines.length; i++) {
        if (String(originLines[i].code || '').trim().toLowerCase() === code.toLowerCase()) {
          return salesResult_(true, 'OK', 'Tìm thấy mặt hàng trong đơn gốc.', originLines[i]);
        }
      }
    }

    lookup = lookup || {};
    if (!lookup.rows) {
      var master = getMasterSpreadsheet();
      var productSheet = master && (master.getSheetByName('Export') || master.getSheetByName('Query result'));
      lookup.rows = productSheet && productSheet.getLastRow() > 1 ? productSheet.getDataRange().getValues() : [];
    }
    var headers = lookup.rows[0] || [];
    var itemColumn = ['ItemCode', 'i', 'Mã sản phẩm'].map(function(key) { return headers.indexOf(key); }).find(function(i) { return i >= 0; });
    if (itemColumn !== undefined) {
      if (!lookup.rawIndex) {
        lookup.rawIndex = new Map();
        var codeColumns = [itemColumn, headers.indexOf('Barcode'), headers.indexOf('Mã vạch')];
        lookup.rows.slice(1).forEach(function(row) {
          codeColumns.forEach(function(index) {
            var key = String(row[index] == null ? '' : row[index]).trim().toLowerCase();
            if (key && !lookup.rawIndex.has(key)) lookup.rawIndex.set(key, row);
          });
        });
      }
      var match = lookup.rawIndex.get(code.toLowerCase());
      if (match) {
        function field(keys) {
          var key = keys.find(function(k) { return headers.includes(k); });
          return match[headers.indexOf(key)];
        }
        var rate = String(field(['VatPercent', 'VAT', 'Tax']) || 0).match(/\d+(?:\.\d+)?/);
        var percent = rate ? Number(rate[0]) : 0;
        var price = field(['SalePrice', 'Giá bán', 's']);
        return salesResult_(true, 'OK', 'Tìm thấy mặt hàng.', {
          code: String(match[itemColumn]), name: String(field(['ItemName', 'Tên sản phẩm', 'n']) || ''),
          unit: field(['Unit', 'ĐVT', 'j']) || 'Cái', vatPercent: percent,
          unitPrice: price == null ? Number(field(['PriceHN', 'PriceHCM']) || 0) / (1 + percent / 100) : Number(price)
        });
      }
    }
    if (!lookup.catalogIndex) {
      lookup.catalogIndex = new Map();
      getAllDataForCacheInternal_().forEach(function(row) {
        [row.i, row.rawId, row.b].forEach(function(value) {
          var key = String(value == null ? '' : value).trim().toLowerCase();
          if (key && !lookup.catalogIndex.has(key)) lookup.catalogIndex.set(key, row);
        });
      });
    }
    var product = lookup.catalogIndex.get(code.toLowerCase());
    if (product) {
      var tax = String(product.t || '').match(/\d+(?:[.,]\d+)?/);
      var vat = tax ? Number(tax[0].replace(',', '.')) : 0;
      var gross = Number(product.pHN) || Number(product.pHCM) || 0;
      return salesResult_(true, 'OK', 'Tìm thấy mặt hàng.', {
        code: product.i, name: product.v || product.e, unit: product.u,
        unitPrice: gross / (1 + vat / 100), vatPercent: vat
      });
    }
    return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy mặt hàng ' + code + ' trong CSDL.', null);
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Không thể tra cứu mặt hàng: ' + e.message, null);
  }
}

function salesGenerateReturnNo_(token) {
  try {
    purchaseRequireActor_(token);
    var sheets = salesEnsureSheets_(true);
    var year = new Date().getFullYear();
    var prefix = 'THB-' + year + '-';
    var maxNo = 0;
    var sheet = sheets.returns;
    if (sheet.getLastRow() > 1) {
      var data = sheet.getDataRange().getValues();
      var headers = data[0].map(function(h) { return String(h || '').trim(); });
      var noIdx = headers.indexOf('ReturnNo');
      for (var i = 1; i < data.length; i++) {
        var value = String(data[i][noIdx] || '').trim();
        if (value.indexOf(prefix) === 0) {
          var parsed = parseInt(value.substring(prefix.length), 10);
          if (isFinite(parsed)) maxNo = Math.max(maxNo, parsed);
        }
      }
    }
    var next = String(maxNo + 1);
    while (next.length < 4) next = '0' + next;
    return salesResult_(true, 'OK', 'Đã tạo số phiếu.', { returnNo: prefix + next });
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Không thể tạo số phiếu trả: ' + e.message);
  }
}

function salesGenerateReturnNo(token) {
  return salesGenerateReturnNo_(token);
}

function salesGetReturnDetail(payload, token) {
  try {
    purchaseRequireActor_(token);
    var returnNo = String((payload && (payload.returnNo || payload.id)) || '').trim();
    if (!returnNo) return salesResult_(false, 'VALIDATION_ERROR', 'Số phiếu trả là bắt buộc.');

    var sheets = salesEnsureSheets_(false);
    if (!sheets || !sheets.returns || sheets.returns.getLastRow() < 2) {
      return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy phiếu trả ' + returnNo + '.', null);
    }

    var headerData = sheets.returns.getDataRange().getValues();
    var headerHeaders = headerData[0].map(function(h) { return String(h || '').trim(); });
    var noIdx = headerHeaders.indexOf('ReturnNo');
    var header = null;
    for (var i = 1; i < headerData.length; i++) {
      if (String(headerData[i][noIdx] || '').trim() === returnNo) {
        var row = headerData[i];
        header = {
          returnNo: String(row[headerHeaders.indexOf('ReturnNo')] || ''),
          date: String(row[headerHeaders.indexOf('ReturnDate')] || ''),
          customerCode: String(row[headerHeaders.indexOf('CustomerCode')] || ''),
          customer: String(row[headerHeaders.indexOf('CustomerName')] || ''),
          invoiceRef: String(row[headerHeaders.indexOf('InvoiceRef')] || ''),
          amount: Number(row[headerHeaders.indexOf('Amount')]) || 0,
          method: String(row[headerHeaders.indexOf('RefundMethod')] || ''),
          status: String(row[headerHeaders.indexOf('Status')] || ''),
          statusText: String(row[headerHeaders.indexOf('StatusText')] || ''),
          reason: String(row[headerHeaders.indexOf('Reason')] || '')
        };
        header.customerAddress = row[headerHeaders.indexOf('CustomerAddress')] || '';
        header.customerTaxId = row[headerHeaders.indexOf('CustomerTaxId')] || '';
        var profile = row[headerHeaders.indexOf('PrintStoreProfile')];
        if (profile) header.storeProfile = JSON.parse(profile);
        header.warehouseCode = row[headerHeaders.indexOf('WarehouseCode')] || '';
        if (header.customerCode && !row[headerHeaders.indexOf('RequestId')] && !header.customerAddress) {
          var customerRes = salesGetCustomerByCode({ code: header.customerCode }, token);
          if (customerRes.success) {
            var customer = customerRes.data || {};
            header.customerTaxId = customer.taxId || '';
            header.customerAddress = customer.address || '';
            header.customerContact = customer.contact || '';
            header.customerPhone = customer.phone || '';
            header.customerEmail = customer.email || '';
          }
        }
        break;
      }
    }
    if (!header) return salesResult_(false, 'NOT_FOUND', 'Không tìm thấy phiếu trả ' + returnNo + '.', null);

    var lines = [];
    if (sheets.returnLines && sheets.returnLines.getLastRow() > 1) {
      var lineData = sheets.returnLines.getDataRange().getValues();
      var lineHeaders = lineData[0].map(function(h) { return String(h || '').trim(); });
      var lineNoIdx = lineHeaders.indexOf('ReturnNo');
      for (var j = 1; j < lineData.length; j++) {
        var line = lineData[j];
        if (String(line[lineNoIdx] || '').trim() !== returnNo) continue;
        lines.push({
          lineId: String(line[lineHeaders.indexOf('LineId')] || ''),
          originOrderId: String(line[lineHeaders.indexOf('OriginOrderId')] || ''),
          originOrderLineId: String(line[lineHeaders.indexOf('OriginOrderLineId')] || ''),
          code: String(line[lineHeaders.indexOf('ItemCode')] || ''),
          name: String(line[lineHeaders.indexOf('ItemName')] || ''),
          batchNo: String(line[lineHeaders.indexOf('BatchNo')] || ''),
          unit: String(line[lineHeaders.indexOf('Unit')] || ''),
          quantity: Number(line[lineHeaders.indexOf('Quantity')]) || 0,
          unitPrice: Number(line[lineHeaders.indexOf('UnitPrice')]) || 0,
          discountPercent: Number(line[lineHeaders.indexOf('DiscountPercent')]) || 0,
          discountAmount: Number(line[lineHeaders.indexOf('DiscountAmount')]) || 0,
          vatPercent: Number(line[lineHeaders.indexOf('VatPercent')]) || 0,
          vatAmount: Number(line[lineHeaders.indexOf('VatAmount')]) || 0,
          totalAmount: Number(line[lineHeaders.indexOf('TotalAmount')]) || 0,
          condition: String(line[lineHeaders.indexOf('Condition')] || '')
        });
      }
    }

    return salesResult_(true, 'OK', 'Tải chi tiết phiếu trả thành công.', {
      header: header,
      lines: lines
    });
  } catch (e) {
    if (e && e.success === false) return e;
    return salesResult_(false, 'ERROR', 'Không thể tải chi tiết phiếu trả: ' + e.message, null);
  }
}
